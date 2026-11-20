"""Owned uploads and explicit destinations; extracted text never submits answers."""

import base64
import binascii
import json
import os
from typing import Annotated, Literal

from fastapi import Depends, Request
from fastapi.responses import FileResponse
from pydantic import Field
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import ROOT
from app.content import Input, Operation, QuestionData
from app.content_models import PublishedTask, Question, StudentAssignment
from app.content_seed import dump
from app.errors import ApiError
from app.learning_models import Attempt
from app.material_models import (
    MaterialCorrection,
    MaterialFile,
    MaterialJob,
    MaterialLink,
    MaterialOperation,
    MaterialPage,
    SheetMapping,
    PaperSubmission,
)
from app.material_processing import (
    MAX_TEXT,
    approved_cache,
    digest,
    run_job,
    storage,
    uid,
    valid_owner,
    validate_file,
)
from app.models import Account, StudentEnrollment
from app.scope import require, require_class


class Upload(Operation):
    filename: str = Field(min_length=1, max_length=160)
    purpose: Literal["question_material", "answer_sheet"]
    data_base64: str = Field(min_length=1, max_length=7_000_000)


class NewJob(Operation):
    expected_file_version: int = Field(ge=1)
    kind: Literal["extract", "reuse_ocr"] = "extract"


class Correction(Operation):
    expected_file_version: int = Field(ge=1)
    expected_version: int = Field(ge=0)
    content: str = Field(max_length=MAX_TEXT)


class ImportQuestion(Operation):
    expected_file_version: int = Field(ge=1)
    correction_version: int = Field(ge=1)
    content: QuestionData


class SheetItem(Input):
    question_index: int = Field(ge=0, le=99)
    page_id: str = Field(min_length=1, max_length=80)
    correction_version: int = Field(ge=1)
    answer_text: str = Field(max_length=10000)


class MatchSheet(Operation):
    expected_file_version: int = Field(ge=1)
    expected_version: int = Field(ge=0)
    task_id: str = Field(min_length=1, max_length=80)
    student_id: str = Field(min_length=1, max_length=80)
    attempt_id: str | None = Field(default=None, max_length=80)
    items: list[SheetItem] = Field(min_length=1, max_length=100)


def fail(message, code="MATERIAL_INVALID", status=422):
    raise ApiError(status, code, message)


def install_materials(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]
    app.state.material_ocr_cache = approved_cache(app.state.settings.state_dir)
    course_dir = (
        ROOT.parent
        / ".runtime/ChemAI-源码-20260922/chemai-backend/data/exam_questions/01_全国卷/2020/figures"
    )
    app.state.material_sample_paths = {
        "page_" + number: course_dir / ("page_" + number + ".png")
        for number in ("05", "06", "10")
    }

    def write(db, request):
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        require(user, "teacher")
        return user

    def owned(db, identifier, user):
        require(user, "teacher")
        row = db.get(MaterialFile, identifier)
        if not row or row.owner_id != user.id or not valid_owner(db, row):
            fail("没有可访问的资料", "MATERIAL_NOT_FOUND", 404)
        return row

    def page_owned(db, identifier, user):
        row = db.get(MaterialPage, identifier)
        if not row:
            fail("没有可访问的页", "MATERIAL_NOT_FOUND", 404)
        job = db.get(MaterialJob, row.job_id)
        return row, job, owned(db, job.file_id, user)

    def version(file, expected):
        if file.version != expected:
            fail(
                "资料处理版本已变化；当前输入已保留，请先读取最新版本",
                "VERSION_CONFLICT",
                409,
            )

    def latest_correction(db, page):
        return db.scalar(
            select(MaterialCorrection)
            .where(MaterialCorrection.page_id == page.id)
            .order_by(MaterialCorrection.version.desc())
        )

    def page_view(db, page):
        correction = latest_correction(db, page)
        return {
            "id": page.id,
            "page_no": page.page_no,
            "state": page.state,
            "engine": page.engine,
            "original_text": page.original_text,
            "provenance": json.loads(page.provenance_json),
            "error_code": page.error_code,
            "image_url": "/api/teacher/material-pages/" + page.id + "/image",
            "correction_version": correction.version if correction else 0,
            "corrected_text": correction.content if correction else "",
            "correction_history": [
                {"version": r.version, "content": r.content, "created_at": r.created_at}
                for r in db.scalars(
                    select(MaterialCorrection)
                    .where(MaterialCorrection.page_id == page.id)
                    .order_by(MaterialCorrection.version.desc())
                    .limit(100)
                )
            ],
        }

    def job_view(db, job):
        return {
            "id": job.id,
            "file_id": job.file_id,
            "input_version": job.input_version,
            "kind": job.kind,
            "state": job.state,
            "error_code": job.error_code,
            "external_started": job.external_started,
            "pages": [
                page_view(db, p)
                for p in db.scalars(
                    select(MaterialPage)
                    .where(MaterialPage.job_id == job.id)
                    .order_by(MaterialPage.page_no)
                )
            ],
        }

    def file_view(db, file, details=False):
        job = db.get(MaterialJob, file.latest_job_id) if file.latest_job_id else None
        paper = db.scalar(select(PaperSubmission).where(PaperSubmission.file_id == file.id))
        result = {
            "paper_attempt_id": paper.attempt_id if paper else None,
            "id": file.id,
            "name": file.name,
            "purpose": file.purpose,
            "media_type": file.media_type,
            "digest": file.digest,
            "byte_count": file.byte_count,
            "page_count": file.page_count,
            "version": file.version,
            "created_at": file.created_at,
            "state": job.state if job else "uploaded",
            "error_code": job.error_code if job else None,
            "corrected_pages": db.scalar(
                select(func.count(func.distinct(MaterialCorrection.page_id)))
                .join(MaterialPage, MaterialCorrection.page_id == MaterialPage.id)
                .where(MaterialPage.job_id == job.id)
            ) if job else 0,
            "reusable_ocr": file.digest in app.state.material_ocr_cache,
            "original_url": "/api/teacher/materials/" + file.id + "/original",
        }
        if details:
            result["job"] = job_view(db, job) if job else None
            result["job_history"] = [
                {"id": x.id, "input_version": x.input_version, "state": x.state}
                for x in db.scalars(
                    select(MaterialJob)
                    .where(MaterialJob.file_id == file.id)
                    .order_by(
                        MaterialJob.created_at.desc(), MaterialJob.input_version.desc()
                    )
                )
            ]
            result["mappings"] = [
                {
                    "version": x.version,
                    "input_version": x.input_version,
                    "task_id": x.task_id,
                    "student_id": x.student_id,
                    "attempt_id": x.attempt_id,
                    "items": json.loads(x.mapping_json),
                    "state": "matched_source_not_submission",
                }
                for x in db.scalars(
                    select(SheetMapping)
                    .where(SheetMapping.file_id == file.id)
                    .order_by(SheetMapping.version.desc())
                )
            ]
        return result

    def replay(db, user, key, target, payload):
        fingerprint = digest(dump({"target": target, "payload": payload}).encode())
        old = db.get(MaterialOperation, (user.id, key))
        if old:
            if old.fingerprint != fingerprint:
                fail("同一操作标识不能用于不同内容", "REQUEST_CONFLICT", 409)
            result = json.loads(old.result_json)
            owned(db, result["file_id"], user)
            return result, fingerprint
        return None, fingerprint

    def record(db, user, key, fingerprint, result):
        db.add(
            MaterialOperation(
                owner_id=user.id,
                request_key=key,
                fingerprint=fingerprint,
                result_json=dump(result),
            )
        )
        try:
            db.commit()
        except (SQLAlchemyError, OSError):
            db.rollback()
            fail(
                "保存结果尚未确认；输入和原文件保留，请用同一操作查询或重试",
                "MATERIAL_SAVE_UNKNOWN",
                503,
            )
        return result

    def create_job(db, file, kind):
        job = MaterialJob(
            id=uid(),
            file_id=file.id,
            input_version=file.version,
            kind=kind,
            state="queued",
            lease_token=None,
            lease_until=None,
            external_started=False,
            error_code=None,
            created_at=now(),
            finished_at=None,
        )
        db.add(job)
        db.flush()
        for number in range(1, file.page_count + 1):
            db.add(
                MaterialPage(
                    id=uid(),
                    job_id=job.id,
                    page_no=number,
                    state="pending",
                    engine="not_run",
                    original_text="",
                    provenance_json="{}",
                    image_digest=None,
                    error_code=None,
                )
            )
        file.latest_job_id = job.id
        return job

    from app.material_ocr import install_material_ocr

    install_material_ocr(app, database, current, now, owned, write, version, record, replay, create_job)

    @app.get("/api/teacher/materials")
    def files(user: USER, db: DB):
        require(user, "teacher")
        return {
            "items": [
                file_view(db, f)
                for f in db.scalars(
                    select(MaterialFile)
                    .where(
                        MaterialFile.owner_id == user.id, MaterialFile.active.is_(True)
                    )
                    .order_by(MaterialFile.created_at.desc())
                    .limit(100)
                )
                if valid_owner(db, f)
            ]
        }

    @app.post("/api/teacher/materials")
    def upload(body: Upload, request: Request, user: USER, db: DB):
        require(user, "teacher")
        if any(x in body.filename for x in ("/", "\\", "\x00")):
            fail("文件名不能包含路径")
        try:
            data = base64.b64decode(body.data_base64, validate=True)
        except (binascii.Error, ValueError):
            fail("上传内容不完整，请重新选择文件")
        media_type, count = validate_file(data, body.filename)
        user = write(db, request)
        payload = {
            "filename": body.filename,
            "purpose": body.purpose,
            "digest": digest(data),
        }
        old, fingerprint = replay(db, user, body.request_key, "upload", payload)
        if old is not None:
            return old
        file = MaterialFile(
            id=uid(),
            owner_id=user.id,
            name=body.filename,
            purpose=body.purpose,
            media_type=media_type,
            digest=digest(data),
            byte_count=len(data),
            page_count=count,
            version=1,
            active=True,
            latest_job_id=None,
            created_at=now(),
        )
        path = storage(app.state.settings, file.id)
        with path.open("xb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        try:
            db.add(file)
            db.flush()
            job = create_job(db, file, "extract")
            return record(
                db,
                user,
                body.request_key,
                fingerprint,
                {"file_id": file.id, "job_id": job.id},
            )
        except Exception:
            db.rollback()
            # A commit acknowledgement can be lost after the database committed.
            # Preserve the private blob; never delete a possibly committed original.
            raise

    @app.get("/api/teacher/materials/operations/{key}")
    def operation(key: str, user: USER, db: DB):
        require(user, "teacher")
        old = db.get(MaterialOperation, (user.id, key))
        if not old:
            fail(
                "尚未发现该操作，先保留输入，再使用同一操作重试",
                "OPERATION_NOT_FOUND",
                404,
            )
        result = json.loads(old.result_json)
        owned(db, result["file_id"], user)
        return result

    @app.get("/api/teacher/materials/{identifier}")
    def detail(identifier: str, user: USER, db: DB):
        return file_view(db, owned(db, identifier, user), True)

    @app.get("/api/teacher/materials/{identifier}/original")
    def original(identifier: str, user: USER, db: DB):
        file = owned(db, identifier, user)
        path = storage(app.state.settings, file.id)
        if not path.is_file() or digest(path.read_bytes()) != file.digest:
            fail("原文件不存在或已变化", "SOURCE_CHANGED", 409)
        return FileResponse(
            path,
            media_type=file.media_type,
            headers={
                "Content-Disposition": "inline",
                "Content-Security-Policy": "sandbox",
            },
        )

    @app.get("/api/teacher/material-jobs/{identifier}")
    def job_detail(identifier: str, user: USER, db: DB):
        job = db.get(MaterialJob, identifier)
        if not job:
            fail("任务不存在或无权查看", "MATERIAL_NOT_FOUND", 404)
        owned(db, job.file_id, user)
        return job_view(db, job)

    @app.post("/api/teacher/materials/{identifier}/jobs")
    def start(identifier: str, body: NewJob, request: Request, user: USER, db: DB):
        user = write(db, request)
        file = owned(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "job:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        version(file, body.expected_file_version)
        current_job = db.get(MaterialJob, file.latest_job_id)
        if current_job and current_job.state in ("running", "queued"):
            fail("当前处理尚未结束，请先读取任务状态", "JOB_BUSY", 409)
        if body.kind == "reuse_ocr" and file.digest not in app.state.material_ocr_cache:
            fail("这份文件没有可复用的已授权OCR结果")
        file.version += 1
        job = create_job(db, file, body.kind)
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {"file_id": file.id, "job_id": job.id},
        )

    @app.post("/api/teacher/material-jobs/{identifier}/process")
    def process(identifier: str, request: Request, user: USER, db: DB):
        job = db.get(MaterialJob, identifier)
        if not job:
            fail("任务不存在或无权处理", "MATERIAL_NOT_FOUND", 404)
        owned(db, job.file_id, user)
        if job.kind == "cloud_ocr":
            fail("请通过已确认的云识别记录查询或执行", "OCR_CONFIRMED_ROUTE_REQUIRED", 409)
        db.rollback()
        # Browser routes never construct a cloud gateway or enable costs.
        run_job(
            app.state.settings,
            app.state.sessions,
            identifier,
            now,
            app.state.material_ocr_cache,
        )
        db.expire_all()
        user = current(request, db)
        return job_detail(identifier, user, db)

    @app.get("/api/teacher/material-pages/{identifier}/image")
    def image(identifier: str, user: USER, db: DB):
        page, _, file = page_owned(db, identifier, user)
        path = (
            storage(app.state.settings, file.id)
            if file.media_type.startswith("image/")
            else storage(app.state.settings, page.id, ".png")
        )
        if not path.is_file() or digest(path.read_bytes()) != (
            file.digest if file.media_type.startswith("image/") else page.image_digest
        ):
            fail("页面原图尚未提取或已变化", "PAGE_IMAGE_UNAVAILABLE", 409)
        return FileResponse(
            path,
            media_type=file.media_type
            if file.media_type.startswith("image/")
            else "image/png",
        )

    @app.post("/api/teacher/material-pages/{identifier}/corrections")
    def correct(
        identifier: str, body: Correction, request: Request, user: USER, db: DB
    ):
        user = write(db, request)
        page, job, file = page_owned(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "correction:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        version(file, body.expected_file_version)
        if job.input_version != file.version or page.state in ("pending", "processing"):
            fail("请在当前提取版本处理结束后校正", "SOURCE_VERSION_CHANGED", 409)
        latest = latest_correction(db, page)
        number = latest.version if latest else 0
        if number != body.expected_version:
            fail(
                "校正已被另一处修改；你的输入已保留，请读取最新版本",
                "VERSION_CONFLICT",
                409,
            )
        db.add(
            MaterialCorrection(
                page_id=page.id,
                version=number + 1,
                content=body.content,
                created_by=user.id,
                created_at=now(),
            )
        )
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {"file_id": file.id, "page_id": page.id, "version": number + 1},
        )

    @app.post("/api/teacher/material-pages/{identifier}/question-draft")
    def import_question(
        identifier: str, body: ImportQuestion, request: Request, user: USER, db: DB
    ):
        user = write(db, request)
        page, job, file = page_owned(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "question:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        version(file, body.expected_file_version)
        if file.purpose != "question_material" or job.input_version != file.version:
            fail("仅当前题库资料版本可创建题目候选")
        correction = latest_correction(db, page)
        if not correction or correction.version != body.correction_version:
            fail("请使用当前已保存的校正版本", "SOURCE_VERSION_CHANGED", 409)
        content = body.content.model_dump()
        if len(dump(content)) > 100000:
            fail("题目内容过大，请精简后保存")
        content["reviewed_materials"] = False
        # Question/answer boundaries are explicitly supplied by the teacher.
        source = {
            "label": file.name + " · 第" + str(page.page_no) + "页",
            "adaptations": [
                "来自私有上传资料；原始识别与校正独立保留；候选未经确认不发布"
            ],
            "material_file_id": file.id,
            "material_page_id": page.id,
            "original": {
                "file_digest": file.digest,
                "input_version": job.input_version,
                "correction_version": correction.version,
                "corrected_snapshot": correction.content,
            },
        }
        q = Question(
            id=uid(),
            owner_id=user.id,
            source_key=None,
            source_json=dump(source),
            draft_json=dump(content),
            version=1,
        )
        db.add(q)
        db.flush()
        db.add(
            MaterialLink(
                id=uid(),
                page_id=page.id,
                correction_version=correction.version,
                question_id=q.id,
                created_at=now(),
            )
        )
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {"file_id": file.id, "question_id": q.id},
        )

    @app.post("/api/teacher/materials/{identifier}/sheet-mapping")
    def map_sheet(
        identifier: str, body: MatchSheet, request: Request, user: USER, db: DB
    ):
        user = write(db, request)
        file = owned(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "mapping:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        version(file, body.expected_file_version)
        if file.purpose != "answer_sheet":
            fail("题库资料不能映射为学生答题卡")
        task = db.get(PublishedTask, body.task_id)
        if not task or task.owner_id != user.id:
            fail("没有可访问的任务", "TASK_FORBIDDEN", 404)
        require_class(db, user.id, task.class_id)
        account = db.get(Account, body.student_id)
        enrollment = db.get(StudentEnrollment, (body.student_id, task.class_id))
        if (
            not account
            or not account.active
            or account.role != "student"
            or not enrollment
            or not enrollment.active
            or not db.get(StudentAssignment, (task.id, body.student_id))
        ):
            fail("学生不在当前任务的有效接收范围", "TARGET_CHANGED", 409)
        if body.attempt_id:
            attempt = db.get(Attempt, body.attempt_id)
            if (
                not attempt
                or attempt.task_id != task.id
                or attempt.student_id != body.student_id
            ):
                fail("作答轮次与任务或学生不匹配")
            attempts = [attempt]
        else:
            attempts = db.scalars(
                select(Attempt).where(
                    Attempt.task_id == task.id, Attempt.student_id == body.student_id
                )
            ).all()
        if any(a.state == "submitted" for a in attempts):
            fail(
                "该轮已有正式提交；答题卡保留为独立来源，不覆盖原答，请先核对轮次",
                "SUBMISSION_EXISTS",
                409,
            )
        snap = json.loads(task.snapshot_json)
        indices = [x.question_index for x in body.items]
        if len(set(indices)) != len(indices) or any(
            i >= len(snap["items"]) for i in indices
        ):
            fail("题号重复或超出已发布题序")
        for item in body.items:
            page, job, linked = page_owned(db, item.page_id, user)
            correction = latest_correction(db, page)
            if (
                linked.id != file.id
                or job.input_version != file.version
                or not correction
                or correction.version != item.correction_version
            ):
                fail("页面校正或资料版本已变化", "SOURCE_VERSION_CHANGED", 409)
        latest = db.scalar(
            select(SheetMapping)
            .where(SheetMapping.file_id == file.id)
            .order_by(SheetMapping.version.desc())
        )
        number = latest.version if latest else 0
        if body.expected_version != number:
            fail("匹配记录已更新，请重新核对", "VERSION_CONFLICT", 409)
        db.add(
            SheetMapping(
                file_id=file.id,
                version=number + 1,
                input_version=file.version,
                task_id=task.id,
                student_id=body.student_id,
                attempt_id=body.attempt_id,
                mapping_json=dump([x.model_dump() for x in body.items]),
                created_at=now(),
            )
        )
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {
                "file_id": file.id,
                "version": number + 1,
                "state": "matched_source_not_submission",
            },
        )

    @app.get("/api/teacher/materials/{identifier}/matching-options")
    def matching_options(identifier: str, task_id: str, user: USER, db: DB):
        file = owned(db, identifier, user)
        task = db.get(PublishedTask, task_id)
        if file.purpose != "answer_sheet" or not task or task.owner_id != user.id:
            fail("没有可匹配的任务", "TASK_FORBIDDEN", 404)
        require_class(db, user.id, task.class_id)
        students = []
        for sid in db.scalars(
            select(StudentAssignment.student_id).where(
                StudentAssignment.task_id == task.id
            )
        ):
            account = db.get(Account, sid)
            enrollment = db.get(StudentEnrollment, (sid, task.class_id))
            if account and account.active and enrollment and enrollment.active:
                students.append(
                    {
                        "id": sid,
                        "display_name": account.display_name,
                        "attempts": [
                            {"id": a.id, "round_no": a.round_no, "state": a.state}
                            for a in db.scalars(
                                select(Attempt)
                                .where(
                                    Attempt.task_id == task.id,
                                    Attempt.student_id == sid,
                                )
                                .order_by(Attempt.round_no)
                            )
                        ],
                    }
                )
        return {
            "students": students,
            "questions": [
                {"index": i, "title": x["content"]["title"]}
                for i, x in enumerate(json.loads(task.snapshot_json)["items"])
            ],
        }

    def sample_paths():
        return {
            key: path
            for key, path in app.state.material_sample_paths.items()
            if path.is_file()
            and digest(path.read_bytes()) in app.state.material_ocr_cache
        }

    @app.get("/api/teacher/material-samples")
    def samples(user: USER):
        require(user, "teacher")
        return {
            "items": [
                {
                    "id": key,
                    "label": "全国卷2020 · 第" + str(int(key.split("_")[-1])) + "页",
                }
                for key in sample_paths()
            ]
        }

    @app.post("/api/teacher/material-samples/{identifier}")
    def import_sample(
        identifier: str, body: Operation, request: Request, user: USER, db: DB
    ):
        require(user, "teacher")
        path = sample_paths().get(identifier)
        if path is None:
            fail("没有可复用的已验证课程原页", "SAMPLE_NOT_AVAILABLE", 404)
        result = upload(
            Upload(
                request_key=body.request_key,
                filename=path.name,
                purpose="question_material",
                data_base64=base64.b64encode(path.read_bytes()).decode(),
            ),
            request,
            user,
            db,
        )
        user = write(db, request)
        owned(db, result["file_id"], user)
        job = db.get(MaterialJob, result["job_id"])
        if job.state == "queued":
            job.kind = "reuse_ocr"
        try:
            db.commit()
        except (SQLAlchemyError, OSError):
            db.rollback()
            fail(
                "资料已保存，处理状态尚未确认；请先查询记录",
                "MATERIAL_SAVE_UNKNOWN",
                503,
            )
        run_job(
            app.state.settings,
            app.state.sessions,
            job.id,
            now,
            app.state.material_ocr_cache,
        )
        db.expire_all()
        user = current(request, db)
        owned(db, result["file_id"], user)
        return result
