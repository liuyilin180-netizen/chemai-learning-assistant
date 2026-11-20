"""Owned question revisions and atomic, recoverable publication."""
import hashlib
import json
import math
import re
import uuid
from datetime import datetime, timezone
from typing import Annotated, Literal
from fastapi import Depends, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from app.errors import ApiError
from app.models import Account, StudentEnrollment
from app.scope import require, require_class
from app.content_models import (ContentOperation, Paper, PublicationPreview, PublishedTask,
    Question, QuestionAsset, QuestionRevision, StudentAssignment, TaskPolicy)
from app.content_seed import dump
from app.learning_models import Attempt


def uid():
    return uuid.uuid4().hex


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Operation(Input):
    request_key: str = Field(min_length=16, max_length=80, pattern=r"^[a-zA-Z0-9_-]+$")


class QuestionData(Input):
    title: str = Field(min_length=1, max_length=120)
    question_type: Literal["single_choice", "multiple_choice", "fill_blank", "short_answer", "calculation"]
    stem: str = Field(max_length=20000)
    choices: list[str] = Field(default_factory=list, max_length=8)
    answer: str = Field(max_length=10000)
    analysis: str = Field(max_length=20000)
    issues: list[str] = Field(default_factory=list, max_length=30)
    reviewed_materials: bool = False
    assets: list[str] = Field(default_factory=list, max_length=20)
    tables: list[list[list[str]]] = Field(default_factory=list, max_length=10)


class SaveQuestion(Operation):
    expected_version: int = Field(ge=0)
    content: QuestionData


class ConfirmQuestion(Operation):
    expected_version: int = Field(ge=1)


class Item(Input):
    revision_id: str = Field(max_length=80)
    score: float | None = Field(default=None, ge=0, le=1000, allow_inf_nan=False)


class PaperData(Input):
    title: str = Field(min_length=1, max_length=120)
    kind: Literal["practice", "exam"] = "practice"
    items: list[Item] = Field(default_factory=list, max_length=100)


class SavePaper(Operation):
    expected_version: int = Field(ge=0)
    content: PaperData


class Policy(Input):
    deadline: str | None = Field(default=None, max_length=50)
    answers_at: str | None = Field(default=None, max_length=50)


class Preview(Input):
    expected_version: int = Field(ge=1)
    class_id: str = Field(max_length=80)
    student_ids: list[str] = Field(min_length=1, max_length=200)
    policy: Policy


class Publish(Operation):
    preview_id: str = Field(max_length=80)


class ChangePolicy(Operation):
    expected_version: int = Field(ge=1)
    policy: Policy


def fail(message, code="CONTENT_INVALID", status=422):
    raise ApiError(status, code, message)


def parse_time(value):
    if value is None:
        return None
    try:
        d = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if d.tzinfo is None:
            raise ValueError()
        stamp = d.timestamp()
        if not math.isfinite(stamp) or not 0 <= stamp < 4102444800:
            raise ValueError()
        return stamp
    except (ValueError, OverflowError):
        fail("时间须含明确时区，且在1970—2099年范围内")


def policy_data(data, kind, now, initial=False):
    deadline, answers = parse_time(data.deadline), parse_time(data.answers_at)
    if initial and deadline is not None and deadline <= now:
        fail("新发布的截止时间须晚于当前时间")
    if kind != "exam" and answers is not None:
        fail("平时练习提交后开放答案，不设置考试开放时间")
    def iso(x):
        return datetime.fromtimestamp(x, timezone.utc).isoformat() if x is not None else None
    return {"deadline": iso(deadline), "answers_at": iso(answers), "business_timezone": "Asia/Shanghai"}


def install_content(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]

    def write(db, request):
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        require(user, "teacher")
        return user

    def owned(db, model, id_, user):
        require(user, "teacher")
        row = db.get(model, id_)
        if not row or row.owner_id != user.id:
            fail("没有可访问的内容记录", "CONTENT_NOT_FOUND", 404)
        return row

    def question(db, id_, user):
        return owned(db, Question, id_, user)

    def revision(db, id_, user):
        rev = db.get(QuestionRevision, id_)
        if not rev:
            fail("题目版本不存在或尚未确认")
        q = question(db, rev.question_id, user)
        return rev, q

    def check_version(row, version):
        if row.version != version:
            fail("内容已发生变化，请核对最新版本；当前编辑已保留", "VERSION_CONFLICT", 409)

    def asset_path(asset):
        directory = (app.state.settings.state_dir / "content-assets").resolve()
        path = (directory / asset.filename).resolve()
        if path.parent != directory or path.suffix.lower() not in (".jpg", ".jpeg", ".png") or not path.is_file():
            fail("来源图片不可读取，请核对资料")
        if hashlib.sha256(path.read_bytes()).hexdigest() != asset.digest:
            fail("来源图片已变化，请重新核对")
        return path

    def issues(db, q, content):
        found = list(content["issues"])
        origin=json.loads(q.source_json).get('generation')
        if origin:
            from app.generation_validation import checks
            verification,_=checks(content,origin.get('blueprint'))
            found.extend(x['reason'] for x in verification if x['status'] in ('failed','blocked'))
        if not content["reviewed_materials"]:
            found.append("请对照来源并勾选已核对题干、选项、答案和依据")
        for field, name in [("stem", "题干"), ("answer", "参考答案"), ("analysis", "答案依据")]:
            if not content[field].strip():
                found.append(name + "不能为空")
        if re.search(r"【(?:分析|解答|答案)】|<[^>]+>|!\[", content["stem"]):
            found.append("题干仍有解析标记或未适配的图文标记")
        choices = content["choices"]
        if content["question_type"] in ("single_choice", "multiple_choice"):
            if not 2 <= len(choices) <= 8 or any(not x.strip() or len(x) > 5000 for x in choices):
                found.append("选择题须有2—8个完整选项")
            allowed = "ABCDEFGH"[:len(choices)]
            answer = content["answer"].strip().upper()
            if not answer or any(x not in allowed for x in answer) or len(set(answer)) != len(answer) or (content["question_type"] == "single_choice" and len(answer) != 1):
                found.append("选择题答案与选项不匹配")
        for aid in content["assets"]:
            a = db.get(QuestionAsset, aid)
            if not a or a.question_id != q.id:
                found.append("必要题图未关联到本题")
            elif a.kind != "question_image":
                found.append("来源原页含答案解析，不能用作学生题图")
            else:
                asset_path(a)
        if json.loads(q.source_json).get("material_file_id") and not content["assets"] and re.search(r"如图|下图|图示|结构示意", content["stem"]):
            found.append("这道资料题需要独立题图；含答案的原页不能直接提供给学生")
        return found

    def qview(db, q):
        revs = list(db.scalars(select(QuestionRevision).where(QuestionRevision.question_id == q.id).order_by(QuestionRevision.draft_version.desc())))
        content = json.loads(q.draft_json)
        from app.generation_validation import checks
        origin=json.loads(q.source_json).get('generation')
        verification=checks(content,origin.get('blueprint'))[0] if origin else []
        for check in verification:
            if check['status']=='needs_review' and content['reviewed_materials']:check.update(status='teacher_reviewed',reason='教师在当前题目版本明确核对')
        return {"id": q.id, "version": q.version, "content": content, "source": json.loads(q.source_json),"generation_checks":verification,
                "issues": issues(db, q, content), "confirmed_current": any(r.draft_version == q.version for r in revs),
                "revisions": [{"id": r.id, "version": r.draft_version, "confirmed_at": r.confirmed_at, "content": json.loads(r.content_json)} for r in revs],
                "source_assets": [{"id": a.id, "url": "/api/teacher/question-assets/" + a.id} for a in db.scalars(select(QuestionAsset).where(QuestionAsset.question_id == q.id))]}

    def targets(db, user, class_id, ids):
        require_class(db, user.id, class_id)
        if len(set(ids)) != len(ids):
            fail("接收学生重复，请重新选择")
        items = []
        for sid in sorted(ids):
            s = db.get(Account, sid)
            rel = db.get(StudentEnrollment, (sid, class_id))
            if not s or not s.active or s.role != "student" or not rel or not rel.active:
                fail("接收名单或权限已变化，请重新预览", "TARGET_CHANGED", 409)
            items.append({"id": sid, "display_name": s.display_name, "student_number": s.identifier})
        return items

    def task(db, id_, user):
        row = owned(db, PublishedTask, id_, user)
        snap = json.loads(row.snapshot_json)
        targets(db, user, row.class_id, [s["id"] for s in snap["recipients"]])
        return row

    def taskview(db, row):
        pol = db.get(TaskPolicy, (row.id, row.policy_version))
        return {"id": row.id, "created_at": row.created_at, "snapshot": json.loads(row.snapshot_json), "policy_version": row.policy_version, "policy": json.loads(pol.policy_json)}

    def replay(db, user, key, kind, target, payload):
        fingerprint = hashlib.sha256(dump({"kind": kind, "target": target, "payload": payload}).encode()).hexdigest()
        op = db.get(ContentOperation, (user.id, key))
        if op:
            if op.fingerprint != fingerprint:
                fail("同一操作标识不能用于不同内容", "REQUEST_CONFLICT", 409)
            authorize_operation(db, user, op)
            return json.loads(op.result_json), fingerprint
        return None, fingerprint

    def record(db, user, body, kind, target, fingerprint, result):
        db.add(ContentOperation(owner_id=user.id, request_key=body.request_key, kind=kind, target_id=target, fingerprint=fingerprint, result_json=dump(result)))
        db.commit()
        return result

    def authorize_operation(db, user, op):
        if op.kind in ("publish", "policy"):
            task(db, op.target_id, user)
        elif op.kind.startswith("question"):
            question(db, op.target_id, user)
        else:
            owned(db, Paper, op.target_id, user)

    @app.get("/api/teacher/operations")
    def operation(user: USER, db: DB, request_key: str = Query(max_length=80)):
        require(user, "teacher")
        op = db.get(ContentOperation, (user.id, request_key))
        if not op:
            fail("原操作尚未提交成功，可保留当前内容后重试同一操作", "OPERATION_NOT_FOUND", 404)
        authorize_operation(db, user, op)
        return {"kind": op.kind, "target_id": op.target_id, "result": json.loads(op.result_json)}

    @app.get("/api/teacher/questions")
    def questions(user: USER, db: DB, q: str = Query("", max_length=100), state: str = "all", page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=50)):
        require(user, "teacher")
        rows = list(db.scalars(select(Question).where(Question.owner_id == user.id).order_by(Question.id)))
        results = [qview(db, x) for x in rows if q.strip().lower() in (json.loads(x.draft_json)["title"] + json.loads(x.draft_json)["stem"]).lower()]
        if state in ("confirmed", "pending"):
            results = [x for x in results if x["confirmed_current"] == (state == "confirmed")]
        return {"items": results[(page-1)*page_size:page*page_size], "total": len(results)}

    @app.get("/api/teacher/questions/{id_}")
    def get_question(id_: str, user: USER, db: DB):
        return qview(db, question(db, id_, user))

    @app.get("/api/teacher/question-assets/{id_}")
    def get_asset(id_: str, user: USER, db: DB):
        require(user, "teacher")
        a = db.get(QuestionAsset, id_)
        if not a:
            fail("图片不存在", "NOT_FOUND", 404)
        question(db, a.question_id, user)
        return FileResponse(asset_path(a))

    def save_question(id_, body, request, db):
        user = write(db, request)
        old, fingerprint = replay(db, user, body.request_key, "question-save", id_ or "new", body.model_dump())
        if old is not None:
            return old
        content = body.content.model_dump()
        if len(dump(content)) > 100000:
            fail("题目内容过大，请精简后保存")
        if id_:
            row = question(db, id_, user)
            check_version(row, body.expected_version)
            if json.loads(row.source_json).get('generation'):
                before=json.loads(row.draft_json)
                if any(content.get(k)!=before.get(k) for k in ('stem','choices','answer','analysis','question_type','assets','tables')):content['reviewed_materials']=False
            row.version += 1
            row.draft_json = dump(content)
        else:
            if body.expected_version != 0:
                fail("新题的起始版本须为0")
            row = Question(id=uid(), owner_id=user.id, source_key=None, source_json=dump({"label": "教师录入", "adaptations": []}), draft_json=dump(content), version=1)
            db.add(row)
        db.flush()
        result = qview(db, row)
        return record(db, user, body, "question-save", row.id, fingerprint, result)

    @app.post("/api/teacher/questions")
    def create_question(body: SaveQuestion, request: Request, user: USER, db: DB):
        return save_question(None, body, request, db)

    @app.post("/api/teacher/questions/{id_}/draft")
    def edit_question(id_: str, body: SaveQuestion, request: Request, user: USER, db: DB):
        return save_question(id_, body, request, db)

    @app.post("/api/teacher/questions/{id_}/confirm")
    def confirm_question(id_: str, body: ConfirmQuestion, request: Request, user: USER, db: DB):
        user = write(db, request)
        old, fingerprint = replay(db, user, body.request_key, "question-confirm", id_, body.model_dump())
        if old is not None:
            return old
        row = question(db, id_, user)
        check_version(row, body.expected_version)
        problems = issues(db, row, json.loads(row.draft_json))
        if problems:
            fail("；".join(problems))
        existing = db.scalar(select(QuestionRevision).where(QuestionRevision.question_id == id_, QuestionRevision.draft_version == row.version))
        if not existing:
            db.add(QuestionRevision(id=uid(), question_id=id_, draft_version=row.version, content_json=row.draft_json, confirmed_at=now(), confirmed_by=user.id))
            db.flush()
        result = qview(db, row)
        return record(db, user, body, "question-confirm", id_, fingerprint, result)

    def paper_view(row):
        return {"id": row.id, "version": row.version, "content": json.loads(row.content_json)}

    @app.get("/api/teacher/papers")
    def papers(user: USER, db: DB):
        require(user, "teacher")
        return {"items": [paper_view(p) for p in db.scalars(select(Paper).where(Paper.owner_id == user.id).order_by(Paper.id))]}

    @app.get("/api/teacher/papers/{id_}")
    def get_paper(id_: str, user: USER, db: DB):
        return paper_view(owned(db, Paper, id_, user))

    def save_paper(id_, body, request, db):
        user = write(db, request)
        old, fingerprint = replay(db, user, body.request_key, "paper-save", id_ or "new", body.model_dump())
        if old is not None:
            return old
        if len({x.revision_id for x in body.content.items}) != len(body.content.items):
            fail("同一版本不能重复加入组卷")
        for item in body.content.items:
            revision(db, item.revision_id, user)
        if id_:
            row = owned(db, Paper, id_, user)
            check_version(row, body.expected_version)
            row.version += 1
            row.content_json = dump(body.content.model_dump())
        else:
            if body.expected_version != 0:
                fail("新组卷的起始版本须为0")
            row = Paper(id=uid(), owner_id=user.id, version=1, content_json=dump(body.content.model_dump()))
            db.add(row)
        db.flush()
        return record(db, user, body, "paper-save", row.id, fingerprint, paper_view(row))

    @app.post("/api/teacher/papers")
    def create_paper(body: SavePaper, request: Request, user: USER, db: DB):
        return save_paper(None, body, request, db)

    @app.post("/api/teacher/papers/{id_}/draft")
    def edit_paper(id_: str, body: SavePaper, request: Request, user: USER, db: DB):
        return save_paper(id_, body, request, db)

    def paper_snapshot(db, row, user):
        content = json.loads(row.content_json)
        if not content["items"]:
            fail("请先加入已确认题目，空卷不能发布")
        items = []
        for item in content["items"]:
            rev, q = revision(db, item["revision_id"], user)
            fixed = json.loads(rev.content_json)
            problems = issues(db, q, fixed)
            if problems:
                fail("题目资料不完整：" + "；".join(problems))
            items.append({**item, "content": fixed, "source": json.loads(q.source_json), "question_id": q.id, "version": rev.draft_version})
        scores = [x["score"] for x in items]
        return {"title": content["title"], "kind": content["kind"], "items": items,
                "total_score": sum(scores) if all(x is not None for x in scores) else None,
                "score_state": "complete" if all(x is not None for x in scores) else "none" if all(x is None for x in scores) else "partial"}

    @app.post("/api/teacher/papers/{id_}/publication-preview")
    def preview(id_: str, body: Preview, request: Request, user: USER, db: DB):
        user = write(db, request)
        row = owned(db, Paper, id_, user)
        check_version(row, body.expected_version)
        snap = paper_snapshot(db, row, user)
        snap.update({"class_id": body.class_id, "recipients": targets(db, user, body.class_id, body.student_ids), "policy": policy_data(body.policy, snap["kind"], now(), True)})
        p = PublicationPreview(id=uid(), owner_id=user.id, paper_id=id_, paper_version=row.version, snapshot_json=dump(snap), created_at=now())
        db.add(p)
        db.commit()
        return {"id": p.id, "snapshot": snap, "expires_at": p.created_at + 1800}

    @app.post("/api/teacher/publications")
    def publish(body: Publish, request: Request, user: USER, db: DB):
        user = write(db, request)
        old, fingerprint = replay(db, user, body.request_key, "publish", body.preview_id, body.model_dump())
        if old is not None:
            return old
        prev = owned(db, PublicationPreview, body.preview_id, user)
        if prev.created_at + 1800 <= now():
            fail("预览已过期，请重新核对后发布", "PREVIEW_EXPIRED", 409)
        paper = owned(db, Paper, prev.paper_id, user)
        check_version(paper, prev.paper_version)
        snap = json.loads(prev.snapshot_json)
        targets(db, user, snap["class_id"], [x["id"] for x in snap["recipients"]])
        # Revalidate the exact referenced revisions, not mutable bank drafts.
        fresh = paper_snapshot(db, paper, user)
        if any(fresh[k] != snap[k] for k in fresh):
            fail("内容已变化，请重新预览", "PREVIEW_CHANGED", 409)
        policy_data(Policy(**{k: snap["policy"][k] for k in ("deadline", "answers_at")}), snap["kind"], now(), True)
        if db.scalar(select(PublishedTask).where(PublishedTask.paper_id == paper.id, PublishedTask.paper_version == paper.version)):
            fail("这版组卷已发布，请查看已发布任务", "ALREADY_PUBLISHED", 409)
        row = PublishedTask(id=uid(), owner_id=user.id, paper_id=paper.id, paper_version=paper.version, class_id=snap["class_id"], snapshot_json=dump(snap), policy_version=1, created_at=now())
        db.add(row)
        db.flush()
        db.add(TaskPolicy(task_id=row.id, version=1, policy_json=dump(snap["policy"]), changed_by=user.id, changed_at=now()))
        for recipient in snap["recipients"]:
            db.add(StudentAssignment(task_id=row.id, student_id=recipient["id"]))
        db.flush()
        return record(db, user, body, "publish", row.id, fingerprint, taskview(db, row))

    @app.get("/api/teacher/publications")
    def publications(user: USER, db: DB, request_key: str | None = None):
        require(user, "teacher")
        if request_key:
            return operation(user, db, request_key)
        rows = list(db.scalars(select(PublishedTask).where(PublishedTask.owner_id == user.id).order_by(PublishedTask.created_at.desc())))
        result = []
        for row in rows:
            try:
                task(db, row.id, user)
                result.append(taskview(db, row))
            except ApiError:
                continue
        return {"items": result}

    @app.get("/api/teacher/publications/{id_}")
    def publication(id_: str, user: USER, db: DB):
        return taskview(db, task(db, id_, user))

    @app.post("/api/teacher/publications/{id_}/policy")
    def change_policy(id_: str, body: ChangePolicy, request: Request, user: USER, db: DB):
        user = write(db, request)
        old_result, fingerprint = replay(db, user, body.request_key, "policy", id_, body.model_dump())
        if old_result is not None:
            return old_result
        row = task(db, id_, user)
        if row.policy_version != body.expected_version:
            fail("设置已更新，请读取最新版本后核对", "VERSION_CONFLICT", 409)
        old = json.loads(db.get(TaskPolicy, (id_, row.policy_version)).policy_json)
        new = policy_data(body.policy, json.loads(row.snapshot_json)["kind"], now())
        if new["deadline"] != old["deadline"]:
            if old["deadline"] is None or new["deadline"] is None or parse_time(new["deadline"]) <= max(parse_time(old["deadline"]), now()):
                fail("本批仅支持将已设置截止延长到更晚的未来时间")
        if new["answers_at"] != old["answers_at"] and old["answers_at"] is not None and parse_time(old["answers_at"]) <= now():
            fail("答案开放时间已生效，不能撤回或重新封闭")
        row.policy_version += 1
        db.add(TaskPolicy(task_id=id_, version=row.policy_version, policy_json=dump(new), changed_by=user.id, changed_at=now()))
        db.flush()
        return record(db, user, body, "policy", id_, fingerprint, taskview(db, row))

    @app.get("/api/student/tasks")
    def student_tasks(user: USER, db: DB):
        # Runtime import avoids the shared authorization module's content dependency.
        from app.learning_common import deadline as attempt_deadline
        require(user, "student")
        rows = db.scalars(select(PublishedTask).join(StudentAssignment).where(StudentAssignment.student_id == user.id).order_by(PublishedTask.created_at.desc()))
        items = []
        for row in rows:
            rel = db.get(StudentEnrollment, (user.id, row.class_id))
            teacher = db.get(Account, row.owner_id)
            if not rel or not rel.active or not teacher or not teacher.active:
                continue
            try:
                require_class(db, row.owner_id, row.class_id)
            except ApiError:
                continue
            snap = json.loads(row.snapshot_json)
            pol = json.loads(db.get(TaskPolicy, (row.id, row.policy_version)).policy_json)
            attempt = db.scalar(select(Attempt).where(Attempt.task_id == row.id, Attempt.student_id == user.id).order_by(Attempt.round_no.desc()).limit(1))
            answers = json.loads((attempt.submitted_json if attempt.state == "submitted" else attempt.draft_json) or "[]") if attempt else []
            limit = attempt_deadline(db, attempt) if attempt else pol["deadline"]
            items.append({"id": row.id, "title": snap["title"], "kind": snap["kind"], "question_count": len(snap["items"]), "deadline": limit, "first_deadline": pol["deadline"], "round_no": attempt.round_no if attempt else 0, "business_timezone": pol["business_timezone"], "deadline_reached": limit is not None and now() >= parse_time(limit), "answering_available": True,
                          "learning_state": "completed" if attempt and attempt.state == "submitted" else "in_progress" if attempt else "not_started",
                          "answered_count": sum(bool(a.strip()) for a in answers), "attempt_id": attempt.id if attempt else None,
                          "grade_version": attempt.grade_version if attempt else None, "source": "teacher"})
        return {"items": items, "server_time": now()}
