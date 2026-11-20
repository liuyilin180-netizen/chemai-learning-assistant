"""Explicit corrected-paper confirmation reuses the existing assessment flow."""

import hashlib
import json
from typing import Annotated

from fastapi import Depends, Request
from pydantic import Field
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.content import Operation, fail, uid
from app.content_seed import dump
from app.learning_common import LearningContext
from app.learning_models import Attempt
from app.material_models import (
    MaterialCorrection,
    MaterialFile,
    MaterialJob,
    MaterialOperation,
    MaterialPage,
    PaperSubmission,
    SheetMapping,
)
from app.material_processing import valid_owner
from app.models import Account
from app.scope import require


class ConfirmPaper(Operation):
    expected_file_version: int = Field(ge=1)
    mapping_version: int = Field(ge=1)
    preview_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirm_complete: bool = False


def paper_origin(db, attempt_id):
    row = db.get(PaperSubmission, attempt_id)
    if not row:
        return None
    return {
        "kind": "paper",
        "label": "纸质答卷 · 教师确认录入",
        "file_id": row.file_id,
        "mapping_version": row.mapping_version,
        "input_version": row.input_version,
        "recorded_at": row.created_at,
        "provenance": json.loads(row.provenance_json),
    }


def install_paper_submissions(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]

    def owned(db, user, identifier):
        require(user, "teacher")
        file = db.get(MaterialFile, identifier)
        if not file or file.owner_id != user.id or not valid_owner(db, file):
            fail("没有可访问的答题卡", "MATERIAL_NOT_FOUND", 404)
        if file.purpose != "answer_sheet":
            fail("只有学生答题卡可以确认录入")
        return file

    def preview(db, user, file):
        mapping = db.scalar(
            select(SheetMapping)
            .where(SheetMapping.file_id == file.id)
            .order_by(SheetMapping.version.desc())
        )
        if not mapping or mapping.input_version != file.version:
            fail(
                "请先保存当前答题卡的学生、任务与全部题号匹配", "MAPPING_REQUIRED", 409
            )
        ctx = LearningContext(db, user, now())
        task = ctx.task(mapping.task_id, mapping.student_id)
        if mapping.attempt_id:
            fail(
                "纸质录入不替换已有线上轮次，请使用未开始作答的学生任务",
                "SUBMISSION_EXISTS",
                409,
            )
        existing = db.scalar(
            select(Attempt.id).where(
                Attempt.task_id == task.id, Attempt.student_id == mapping.student_id
            )
        )
        if existing:
            fail(
                "该学生已有线上草稿或提交，纸质答卷不能覆盖；原文件保留",
                "SUBMISSION_EXISTS",
                409,
            )
        snapshot = json.loads(task.snapshot_json)
        rows = json.loads(mapping.mapping_json)
        if sorted(x["question_index"] for x in rows) != list(
            range(len(snapshot["items"]))
        ):
            fail(
                "请逐题保存全卷匹配，未作答题也需明确保留空白",
                "INCOMPLETE_MAPPING",
                409,
            )
        answers, provenance = [], []
        for item in sorted(rows, key=lambda x: x["question_index"]):
            page = db.get(MaterialPage, item["page_id"])
            job = db.get(MaterialJob, page.job_id) if page else None
            correction = db.scalar(
                select(MaterialCorrection)
                .where(MaterialCorrection.page_id == item["page_id"])
                .order_by(MaterialCorrection.version.desc())
            )
            if (
                not page
                or not job
                or job.file_id != file.id
                or job.input_version != file.version
                or job.id != file.latest_job_id
                or not correction
                or correction.version != item["correction_version"]
            ):
                fail(
                    "原图校正或处理版本已变化，请重新核对匹配",
                    "SOURCE_VERSION_CHANGED",
                    409,
                )
            answers.append(item["answer_text"])
            provenance.append(
                {
                    **item,
                    "page_no": page.page_no,
                    "original_text": page.original_text,
                    "corrected_text": correction.content,
                    "engine": page.engine,
                }
            )
        from app.learning import validate_answers

        validate_answers(snapshot, answers)
        student = db.get(Account, mapping.student_id)
        scope = {
            "file_id": file.id,
            "file_version": file.version,
            "file_digest": file.digest,
            "mapping_version": mapping.version,
            "task_id": task.id,
            "student_id": student.id,
            "snapshot": snapshot,
            "answers": answers,
            "pages": provenance,
        }
        digest = hashlib.sha256(dump(scope).encode()).hexdigest()
        return {
            "file_id": file.id,
            "file_version": file.version,
            "mapping_version": mapping.version,
            "preview_digest": digest,
            "task_title": snapshot["title"],
            "student_name": student.display_name,
            "items": [
                {
                    "index": i,
                    "title": x["content"]["title"],
                    "answer": answers[i],
                    "reference": x["content"]["answer"],
                    "maximum": x["score"],
                }
                for i, x in enumerate(snapshot["items"])
            ],
            "source": scope,
        }

    @app.get("/api/teacher/materials/{identifier}/paper-preview")
    def paper_preview(identifier: str, user: USER, db: DB):
        file = owned(db, user, identifier)
        imported = db.scalar(
            select(PaperSubmission).where(PaperSubmission.file_id == file.id)
        )
        if imported:
            LearningContext(db, user, now()).attempt(imported.attempt_id)
            return {
                "file_id": file.id,
                "attempt_id": imported.attempt_id,
                "recorded": True,
            }
        return preview(db, user, file)

    @app.post("/api/teacher/materials/{identifier}/paper-confirm")
    def confirm(
        identifier: str, body: ConfirmPaper, request: Request, user: USER, db: DB
    ):
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        file = owned(db, user, identifier)
        fingerprint = hashlib.sha256(
            dump({"paper": identifier, **body.model_dump()}).encode()
        ).hexdigest()
        old = db.get(MaterialOperation, (user.id, body.request_key))
        if old:
            if old.fingerprint != fingerprint:
                fail("同一操作标识不能用于不同内容", "REQUEST_CONFLICT", 409)
            result = json.loads(old.result_json)
            LearningContext(db, user, now()).attempt(result["attempt_id"])
            return result
        imported = db.scalar(
            select(PaperSubmission).where(PaperSubmission.file_id == file.id)
        )
        if imported:
            LearningContext(db, user, now()).attempt(imported.attempt_id)
            fail("这份答题卡已录入，请查看原判卷记录", "PAPER_ALREADY_RECORDED", 409)
        view = preview(db, user, file)
        if (
            not body.confirm_complete
            or body.expected_file_version != file.version
            or body.mapping_version != view["mapping_version"]
            or body.preview_digest != view["preview_digest"]
        ):
            fail("请重新预览并确认当前全卷答案及匹配信息", "VERSION_CONFLICT", 409)
        source = view["source"]
        stamp, identifier = now(), uid()
        row = Attempt(
            id=identifier,
            task_id=source["task_id"],
            student_id=source["student_id"],
            round_no=0,
            grant_id=None,
            state="submitted",
            version=1,
            draft_json=dump(source["answers"]),
            submitted_json=dump(source["answers"]),
            submitted_at=stamp,
            submit_seq=0,
            grade_version=0,
            created_at=stamp,
        )
        db.add(row)
        db.flush()
        ctx = LearningContext(db, user, stamp)
        row.submit_seq = ctx.event(
            "paper-recorded",
            row.id,
            {"file_id": file.id, "mapping_version": source["mapping_version"]},
        )
        db.add(
            PaperSubmission(
                attempt_id=row.id,
                file_id=file.id,
                mapping_version=source["mapping_version"],
                input_version=file.version,
                recorded_by=user.id,
                provenance_json=dump(source),
                created_at=stamp,
            )
        )
        result = {
            "file_id": file.id,
            "attempt_id": row.id,
            "source_kind": "paper",
            "state": "recorded_for_grading",
        }
        db.add(
            MaterialOperation(
                owner_id=user.id,
                request_key=body.request_key,
                fingerprint=fingerprint,
                result_json=dump(result),
            )
        )
        try:
            db.commit()
        except (SQLAlchemyError, OSError):
            db.rollback()
            fail(
                "录入结果尚未确认，请查询同一次操作，不要另建答卷",
                "PAPER_SAVE_UNKNOWN",
                503,
            )
        return result
