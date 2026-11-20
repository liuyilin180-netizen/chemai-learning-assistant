"""The owned attempt -> official assessment -> error/review loop."""

import json
import math
from datetime import datetime, timezone, timedelta
from typing import Annotated, Literal
from fastapi import Depends, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, func, text
from sqlalchemy.orm import Session
from app.content import fail, uid, parse_time
from app.content_seed import dump
from app.content_models import PublishedTask, QuestionAsset
from app.models import Account
from app.material_models import PaperSubmission
from app.paper_submissions import paper_origin
from app.scope import require
from app.errors import ApiError
from app.learning_models import (
    Attempt,
    RedoGrant,
    GradingDraft,
    GradeVersion,
    WrongQuestion,
    ReviewTask,
    ReviewCompletion,
    LearningOperation,
    LearningEvent,
)
from app.learning_common import (
    LearningContext,
    policy,
    deadline,
    reached,
    student_question,
    answer_allowed,
)
from app.learning_review import (
    synchronize_evidence,
    ensure_review,
    wrong_view,
    review_view,
    REVIEW_DAYS,
)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Op(Input):
    request_key: str = Field(min_length=16, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")


class Start(Op):
    redo: bool = False


class DraftSave(Op):
    expected_version: int = Field(ge=1)
    answers: list[Annotated[str, Field(max_length=10000)]] = Field(max_length=100)


class Submit(Op):
    expected_version: int = Field(ge=1)
    confirm_unanswered: bool = False


class Grant(Op):
    student_id: str = Field(max_length=80)
    deadline: str | None = Field(default=None, max_length=50)


class GrantExtend(Op):
    expected_version: int = Field(ge=1)
    deadline: str = Field(max_length=50)


class GradeItem(Input):
    status: Literal["correct", "partial", "wrong", "pending"]
    score: float | None = Field(default=None, ge=0, le=1000, allow_inf_nan=False)
    confirmed: bool = False


Reason = Literal["decision", "score", "basis", "other"]


class GradeSave(Op):
    expected_version: int = Field(ge=0)
    base_grade_version: int = Field(ge=0)
    items: list[GradeItem] = Field(max_length=100)
    reason: Reason | None = None
    note: str = Field(default="", max_length=2000)


class GradePublish(Op):
    expected_version: int = Field(ge=1)
    base_grade_version: int = Field(ge=0)


class WrongState(Op):
    expected_version: int = Field(ge=1)
    action: Literal["master", "unmaster", "archive", "unarchive"]


class Complete(Op):
    self_correct: bool


def attempt_meta(row, db=None):
    return {
        "id": row.id,
        "task_id": row.task_id,
        "round_no": row.round_no,
        "state": row.state,
        "version": row.version,
        "submitted_at": row.submitted_at,
        "grade_version": row.grade_version,
        "source_kind": "paper" if db is not None and db.get(PaperSubmission, row.id) else "online",
    }


def snapshot(db, attempt):
    return json.loads(db.get(PublishedTask, attempt.task_id).snapshot_json)


def attempt_view(ctx, row):
    limit = deadline(ctx.db, row)
    return {
        **attempt_meta(row, ctx.db),
        "answers": json.loads(
            row.submitted_json if row.state == "submitted" else row.draft_json
        ),
        "deadline": limit,
        "read_only": row.state != "draft" or reached(limit, ctx.now),
        "server_time": ctx.now,
    }


def check_version(actual, expected):
    if actual != expected:
        fail(
            "版本已变化，当前输入已保留，请核对最新内容后再保存",
            "VERSION_CONFLICT",
            409,
        )


def validate_answers(snap, answers):
    if len(answers) != len(snap["items"]):
        fail("作答题数与发布内容不一致")
    for i, (item, value) in enumerate(zip(snap["items"], answers)):
        kind = item["content"]["question_type"]
        if kind in ("single_choice", "multiple_choice"):
            normalized = value.strip().upper()
            labels = "ABCDEFGH"[: len(item["content"]["choices"])]
            if (
                any(x not in labels for x in normalized)
                or len(set(normalized)) != len(normalized)
                or (kind == "single_choice" and len(normalized) > 1)
            ):
                fail(f"第{i + 1}题选项无效，请核对")


def suggestions(snap, answers):
    items = []
    for item, value in zip(snap["items"], answers):
        kind, maximum = item["content"]["question_type"], item["score"]
        status = "wrong" if not value.strip() else "pending"
        if value.strip() and kind in ("single_choice", "multiple_choice"):
            status = (
                "correct"
                if sorted(value.strip().upper())
                == sorted(item["content"]["answer"].strip().upper())
                else "wrong"
            )
        score = (
            None
            if maximum is None or status == "pending"
            else maximum
            if status == "correct"
            else 0
        )
        items.append({"status": status, "score": score, "confirmed": False})
    return items


def validate_grades(snap, answers, items, complete=False):
    if len(items) != len(snap["items"]):
        fail("评分题数与发布内容不一致")
    for i, (item, value, grade) in enumerate(zip(snap["items"], answers, items)):
        status, score, maximum = grade["status"], grade["score"], item["score"]
        if (
            not item["content"]["stem"].strip()
            or not item["content"]["answer"].strip()
            or not item["content"]["analysis"].strip()
        ):
            fail(f"第{i + 1}题缺少原题、答案或依据，暂不能评分发布")
        if not value.strip() and (
            status != "wrong" or score != (0 if maximum is not None else None)
        ):
            fail(f"第{i + 1}题未作答，须保留错误及零分/无分值事实")
        if maximum is None and score is not None:
            fail(f"第{i + 1}题未设分值，不能临时赋分")
        if score is not None and (
            not math.isfinite(score) or score < 0 or score > maximum
        ):
            fail(f"第{i + 1}题得分超出范围")
        if status == "pending" and score is not None:
            fail(f"第{i + 1}题仍待核对，不能给出确定得分")
        if complete:
            if status == "pending" or not grade["confirmed"]:
                fail(f"第{i + 1}题尚未完成核对，整卷暂不能发布", "GRADING_INCOMPLETE")
            if maximum is not None:
                if (
                    score is None
                    or (status == "correct" and score != maximum)
                    or (status == "wrong" and score != 0)
                    or (status == "partial" and not 0 < score < maximum)
                ):
                    fail(f"第{i + 1}题分类与得分不一致")


def summary(snap, items):
    counts = {
        name: sum(x["status"] == name for x in items)
        for name in ("correct", "partial", "wrong", "pending")
    }
    graded = len(items) - counts["pending"]
    numeric = all(x["score"] is not None for x in snap["items"])
    return {
        **counts,
        "graded": graded,
        "correct_rate": counts["correct"] / graded if graded else None,
        "score": sum(x["score"] for x in items) if numeric else None,
        "maximum": sum(x["score"] for x in snap["items"]) if numeric else None,
        "score_state": snap["score_state"],
    }


def grade_view(row):
    return {
        "version": row.version,
        "items": json.loads(row.items_json),
        "summary": json.loads(row.summary_json),
        "reason": row.reason,
        "note": row.note,
        "published_at": row.published_at,
    }


def teacher_grade(ctx, row):
    snap = snapshot(ctx.db, row)
    formal = (
        ctx.db.get(GradeVersion, (row.id, row.grade_version))
        if row.grade_version
        else None
    )
    draft = ctx.db.get(GradingDraft, row.id)
    current = draft is not None and draft.base_grade_version == row.grade_version
    draft_data = {
        "saved_for_current_base": current,
        "version": draft.version if draft else 0,
        "base_grade_version": row.grade_version,
        "items": json.loads(draft.items_json)
        if current
        else json.loads(formal.items_json)
        if formal
        else suggestions(snap, json.loads(row.submitted_json)),
        "reason": draft.reason if current else None,
        "note": draft.note if current else "",
    }
    student = ctx.db.get(Account, row.student_id)
    return {
        "attempt": attempt_meta(row, ctx.db),
        "student": {
            "id": student.id,
            "name": student.display_name,
            "number": student.identifier,
        },
        "snapshot": snap,
        "original_answers": json.loads(row.submitted_json),
        "paper_source": paper_origin(ctx.db, row.id),
        "draft": draft_data,
        "official": grade_view(formal) if formal else None,
        "history": [
            grade_view(g)
            for g in ctx.db.scalars(
                select(GradeVersion)
                .where(GradeVersion.attempt_id == row.id)
                .order_by(GradeVersion.version)
            )
        ],
        "reason_categories": [
            {"id": "decision", "label": "判定修正"},
            {"id": "score", "label": "分值修正"},
            {"id": "basis", "label": "依据修正"},
            {"id": "other", "label": "其他"},
        ],
    }


def student_result(ctx, row):
    snap = snapshot(ctx.db, row)
    formal = (
        ctx.db.get(GradeVersion, (row.id, row.grade_version))
        if row.grade_version
        else None
    )
    items = []
    answers = json.loads(row.submitted_json) if row.state == "submitted" else None
    official_items = json.loads(formal.items_json) if formal else None
    for i, item in enumerate(snap["items"]):
        entry = {
            "index": i,
            "question": student_question(ctx.db, item),
            "original_answer": answers[i] if answers else None,
            "answer_available": answer_allowed(ctx.db, row, item, ctx.now),
        }
        if formal:
            entry["grade"] = official_items[i]
        if entry["answer_available"]:
            entry["reference"] = {
                "answer": item["content"]["answer"],
                "analysis": item["content"]["analysis"],
            }
        items.append(entry)
    result = {
        "attempt": attempt_meta(row, ctx.db),
        "title": snap["title"],
        "kind": snap["kind"],
        "items": items,
        "status": "published"
        if formal
        else "awaiting_teacher"
        if answers is not None
        else "not_submitted",
        "official": {
            "version": formal.version,
            "summary": json.loads(formal.summary_json),
            "reason": formal.reason,
            "published_at": formal.published_at,
        }
        if formal
        else None,
    }
    first = ctx.db.scalar(
        select(Attempt).where(
            Attempt.task_id == row.task_id,
            Attempt.student_id == row.student_id,
            Attempt.round_no == 0,
        )
    )
    if row.round_no > 0 and first and first.grade_version:
        first_grade = ctx.db.get(GradeVersion, (first.id, first.grade_version))
        result["first_attempt_main"] = {
            "attempt_id": first.id,
            "version": first_grade.version,
            "summary": json.loads(first_grade.summary_json),
        }
    return result


def install_learning(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]

    def read(db, user):
        return LearningContext(db, user, now())

    def write(db, request, role):
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        require(user, role)
        return read(db, user)

    @app.get("/api/learning/operations")
    def operation(user: USER, db: DB, request_key: str = Query(max_length=80)):
        op = db.get(LearningOperation, (user.id, request_key))
        if not op:
            fail(
                "原操作尚无已提交结果，请保留输入并核对同一次操作",
                "OPERATION_NOT_FOUND",
                404,
            )
        ctx = read(db, user)
        ctx.authorize_operation(op)
        return {
            "kind": op.kind,
            "target_id": op.target_id,
            "result": json.loads(op.result_json),
        }

    @app.get("/api/student/learning-summary")
    def learning_summary(user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        attempts, total, correct, graded, dates = 0, 0, 0, 0, set()
        for row in db.scalars(select(Attempt).where(Attempt.student_id == user.id, Attempt.state == "submitted")):
            try:
                ctx.attempt(row.id)
            except ApiError:
                continue
            attempts += 1
            total += len(json.loads(row.submitted_json))
            if row.grade_version:
                formal = db.get(GradeVersion, (row.id, row.grade_version))
                if formal:
                    summary = json.loads(formal.summary_json)
                    correct += summary["correct"]
                    graded += summary["graded"]
            if row.submitted_at and not db.get(PaperSubmission, row.id):
                dates.add(datetime.fromtimestamp(row.submitted_at, timezone(timedelta(hours=8))).date())
        today = datetime.fromtimestamp(ctx.now, timezone(timedelta(hours=8))).date()
        day = today if today in dates else today - timedelta(days=1)
        streak = 0
        while day in dates:
            streak += 1
            day -= timedelta(days=1)
        return {"attempts": attempts, "questions": total, "correct_rate": round(100 * correct / graded, 1) if graded else None,
                "graded": graded, "streak": streak, "scope": "current_authorized_submissions"}

    @app.get("/api/student/tasks/{id_}")
    def task_detail(id_: str, user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        task = ctx.task(id_)
        snap = json.loads(task.snapshot_json)
        attempts = list(
            db.scalars(
                select(Attempt)
                .where(Attempt.task_id == id_, Attempt.student_id == user.id)
                .order_by(Attempt.round_no)
            )
        )
        grants = list(
            db.scalars(
                select(RedoGrant)
                .where(RedoGrant.task_id == id_, RedoGrant.student_id == user.id)
                .order_by(RedoGrant.created_at, RedoGrant.id)
            )
        )
        return {
            "id": id_,
            "title": snap["title"],
            "kind": snap["kind"],
            "questions": [student_question(db, item) for item in snap["items"]],
            "deadline": policy(db, task)["deadline"],
            "server_time": now(),
            "attempts": [attempt_meta(a, db) for a in attempts],
            "grants": [
                {
                    "id": g.id,
                    "deadline": g.deadline,
                    "used": g.used_at is not None,
                    "version": g.version,
                    "expired": reached(g.deadline, now()),
                }
                for g in grants
            ],
        }

    @app.post("/api/student/tasks/{id_}/start")
    def start(id_: str, body: Start, request: Request, user: USER, db: DB):
        ctx = write(db, request, "student")
        ctx.task(id_)
        old, fingerprint = ctx.replay(body, "start", id_)
        if old is not None:
            return old
        rows = list(
            db.scalars(
                select(Attempt)
                .where(Attempt.task_id == id_, Attempt.student_id == ctx.user.id)
                .order_by(Attempt.round_no)
            )
        )
        grant = None
        if not body.redo:
            row = next((x for x in rows if x.round_no == 0), None)
            if row:
                return ctx.done(body, "start", id_, fingerprint, attempt_meta(row))
            if reached(policy(db, db.get(PublishedTask, id_))["deadline"], ctx.now):
                fail("已到截止时间，教师延长后才能开始", "DEADLINE_REACHED", 409)
            round_no = 0
        else:
            if not rows or rows[0].state != "submitted":
                fail("请先提交首次作答")
            row = next(
                (
                    x
                    for x in reversed(rows)
                    if x.round_no > 0
                    and x.state == "draft"
                    and not reached(deadline(db, x), ctx.now)
                ),
                None,
            )
            if row:
                return ctx.done(body, "start", id_, fingerprint, attempt_meta(row))
            grants = db.scalars(
                select(RedoGrant)
                .where(
                    RedoGrant.task_id == id_,
                    RedoGrant.student_id == ctx.user.id,
                    RedoGrant.used_at.is_(None),
                )
                .order_by(RedoGrant.created_at, RedoGrant.id)
            )
            assigned = {x.grant_id for x in rows}
            grant = next(
                (
                    g
                    for g in grants
                    if g.id not in assigned and not reached(g.deadline, ctx.now)
                ),
                None,
            )
            if not grant:
                fail("暂无有效重做机会，请等待教师重新开放", "REDO_NOT_OPEN", 409)
            round_no = max(x.round_no for x in rows) + 1
        snap = json.loads(db.get(PublishedTask, id_).snapshot_json)
        row = Attempt(
            id=uid(),
            task_id=id_,
            student_id=ctx.user.id,
            round_no=round_no,
            grant_id=grant.id if grant else None,
            state="draft",
            version=1,
            draft_json=dump([""] * len(snap["items"])),
            submit_seq=0,
            grade_version=0,
            created_at=ctx.now,
        )
        db.add(row)
        db.flush()
        return ctx.done(body, "start", id_, fingerprint, attempt_meta(row))

    @app.get("/api/student/attempts/{id_}")
    def get_attempt(id_: str, user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        return attempt_view(ctx, ctx.attempt(id_))

    @app.post("/api/student/attempts/{id_}/draft")
    def save_attempt(id_: str, body: DraftSave, request: Request, user: USER, db: DB):
        ctx = write(db, request, "student")
        old, fingerprint = ctx.replay(body, "draft", id_)
        if old is not None:
            return old
        row = ctx.attempt(id_)
        check_version(row.version, body.expected_version)
        if row.state != "draft":
            fail("原作答已提交，不能覆盖", "ALREADY_SUBMITTED", 409)
        if reached(deadline(db, row), ctx.now):
            fail("已到截止时间，草稿保留为只读", "DEADLINE_REACHED", 409)
        validate_answers(snapshot(db, row), body.answers)
        row.draft_json, row.version = dump(body.answers), row.version + 1
        return ctx.done(body, "draft", id_, fingerprint, attempt_meta(row))

    @app.post("/api/student/attempts/{id_}/submit")
    def submit(id_: str, body: Submit, request: Request, user: USER, db: DB):
        ctx = write(db, request, "student")
        old, fingerprint = ctx.replay(body, "submit", id_)
        if old is not None:
            return old
        row = ctx.attempt(id_)
        if row.state != "draft":
            fail("本轮已成功交卷，请查看原结果", "ALREADY_SUBMITTED", 409)
        check_version(row.version, body.expected_version)
        if reached(deadline(db, row), ctx.now):
            fail("已到截止时间，不能交卷，草稿已保留", "DEADLINE_REACHED", 409)
        answers = json.loads(row.draft_json)
        validate_answers(snapshot(db, row), answers)
        missing = [i + 1 for i, x in enumerate(answers) if not x.strip()]
        if missing and not body.confirm_unanswered:
            return {
                "requires_confirmation": True,
                "unanswered": missing,
                "version": row.version,
            }
        row.submitted_json, row.state, row.submitted_at = (
            row.draft_json,
            "submitted",
            ctx.now,
        )
        row.submit_seq = ctx.event(
            "attempt_submitted",
            row.id,
            {"task_id": row.task_id, "round_no": row.round_no},
        )
        if row.grant_id:
            grant = db.get(RedoGrant, row.grant_id)
            if grant.used_at is not None:
                fail("本次重做机会已用", "GRANT_USED", 409)
            grant.used_at, grant.version = ctx.now, grant.version + 1
        return ctx.done(body, "submit", id_, fingerprint, attempt_meta(row))

    @app.get("/api/student/attempts/{id_}/result")
    def result(id_: str, user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        return student_result(ctx, ctx.attempt(id_))

    @app.get("/api/student/question-assets/{id_}")
    def image(id_: str, user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        asset = db.get(QuestionAsset, id_)
        if not asset or asset.kind != "question_image":
            fail("图片不可访问", "NOT_FOUND", 404)
        permitted = False
        from app.content_models import StudentAssignment

        for task in db.scalars(
            select(PublishedTask)
            .join(StudentAssignment)
            .where(StudentAssignment.student_id == user.id)
        ):
            try:
                ctx.task(task.id)
            except ApiError:
                continue
            for item in json.loads(task.snapshot_json)["items"]:
                if (
                    item["question_id"] == asset.question_id
                    and id_ in item["content"]["assets"]
                ):
                    permitted = True
        path = (
            app.state.settings.state_dir / "content-assets" / asset.filename
        ).resolve()
        root = (app.state.settings.state_dir / "content-assets").resolve()
        import hashlib

        if (
            not permitted
            or path.parent != root
            or path.suffix.lower() not in (".png", ".jpg", ".jpeg")
            or not path.is_file()
            or hashlib.sha256(path.read_bytes()).hexdigest() != asset.digest
        ):
            fail("图片不可访问", "NOT_FOUND", 404)
        return FileResponse(path)

    @app.get("/api/teacher/grading")
    def grading_list(user: USER, db: DB):
        require(user, "teacher")
        ctx = read(db, user)
        items = []
        for row in db.scalars(
            select(Attempt)
            .join(PublishedTask)
            .where(PublishedTask.owner_id == user.id, Attempt.state == "submitted")
            .order_by(Attempt.submit_seq.desc())
        ):
            try:
                ctx.attempt(row.id)
            except ApiError:
                continue
            student = db.get(Account, row.student_id)
            grade = teacher_grade(ctx, row)
            draft = grade["draft"]
            unresolved_count = sum(x["status"] == "pending" or not x["confirmed"] for x in draft["items"])
            stage = "published" if row.grade_version and not draft["saved_for_current_base"] else "review" if unresolved_count else "publish"
            if not row.grade_version and not draft["saved_for_current_base"] and unresolved_count:
                stage = "grading"
            items.append(
                {
                    **attempt_meta(row, ctx.db),
                    "title": snapshot(db, row)["title"],
                    "student_name": student.display_name,
                    "student_number": student.identifier,
                    "student_id": student.id,
                    "processing_stage": stage,
                    "unresolved_count": unresolved_count,
                    "question_count": len(draft["items"]),
                    "processing_reason": "成绩已发布" if stage == "published" else "判定已齐，等待整卷发布" if stage == "publish" else f"{unresolved_count}题待核对或尚未确认" if stage == "review" else "尚有未完成的初判，请先批改",
                }
            )
        return {"items": items}

    @app.get("/api/teacher/grading/{id_}")
    def grading(id_: str, user: USER, db: DB):
        require(user, "teacher")
        ctx = read(db, user)
        row = ctx.attempt(id_)
        if row.state != "submitted":
            fail("作答尚未交卷，暂不能评分")
        return teacher_grade(ctx, row)

    @app.post("/api/teacher/grading/{id_}/draft")
    def save_grading(id_: str, body: GradeSave, request: Request, user: USER, db: DB):
        ctx = write(db, request, "teacher")
        old, fingerprint = ctx.replay(body, "grading-save", id_)
        if old is not None:
            return old
        row = ctx.attempt(id_)
        if row.state != "submitted":
            fail("尚未交卷")
        check_version(row.grade_version, body.base_grade_version)
        draft = db.get(GradingDraft, id_)
        check_version(draft.version if draft else 0, body.expected_version)
        if row.grade_version and body.reason is None:
            fail("更正须选择原因类别，不自动代填")
        items = [x.model_dump() for x in body.items]
        validate_grades(snapshot(db, row), json.loads(row.submitted_json), items)
        if draft is None:
            draft = GradingDraft(
                attempt_id=id_,
                version=0,
                base_grade_version=row.grade_version,
                items_json="[]",
                reason=None,
                note="",
            )
            db.add(draft)
        draft.version += 1
        draft.base_grade_version = row.grade_version
        draft.items_json, draft.reason, draft.note = dump(items), body.reason, body.note
        return ctx.done(
            body,
            "grading-save",
            id_,
            fingerprint,
            {
                "attempt_id": id_,
                "draft_version": draft.version,
                "base_grade_version": row.grade_version,
            },
        )

    @app.post("/api/teacher/grading/{id_}/publish")
    def publish_grade(
        id_: str, body: GradePublish, request: Request, user: USER, db: DB
    ):
        ctx = write(db, request, "teacher")
        old, fingerprint = ctx.replay(body, "grade-publish", id_)
        if old is not None:
            return old
        row = ctx.attempt(id_)
        draft = db.get(GradingDraft, id_)
        if not draft:
            fail("请先保存评分草稿")
        check_version(draft.version, body.expected_version)
        check_version(row.grade_version, body.base_grade_version)
        check_version(draft.base_grade_version, row.grade_version)
        if row.grade_version and draft.reason is None:
            fail("更正须选择原因类别")
        grades, snap = json.loads(draft.items_json), snapshot(db, row)
        validate_grades(snap, json.loads(row.submitted_json), grades, True)
        row.grade_version += 1
        grade = GradeVersion(
            attempt_id=id_,
            version=row.grade_version,
            items_json=draft.items_json,
            summary_json=dump(summary(snap, grades)),
            reason=draft.reason,
            note=draft.note,
            published_by=ctx.user.id,
            published_at=ctx.now,
        )
        db.add(grade)
        db.flush()
        ctx.event(
            "grade_corrected" if row.grade_version > 1 else "grade_published",
            id_,
            {"grade_version": row.grade_version, "first_attempt": row.round_no == 0},
        )
        synchronize_evidence(ctx, row, snap, grades)
        return ctx.done(
            body,
            "grade-publish",
            id_,
            fingerprint,
            {"attempt_id": id_, "grade_version": row.grade_version},
        )

    @app.post("/api/teacher/tasks/{id_}/redo-grants")
    def grant_redo(id_: str, body: Grant, request: Request, user: USER, db: DB):
        ctx = write(db, request, "teacher")
        ctx.task(id_, body.student_id)
        old, fingerprint = ctx.replay(body, "grant", id_)
        if old is not None:
            return old
        first = db.scalar(
            select(Attempt).where(
                Attempt.task_id == id_,
                Attempt.student_id == body.student_id,
                Attempt.round_no == 0,
                Attempt.state == "submitted",
            )
        )
        if not first:
            fail("学生首次交卷后才能重新开放重做")
        if body.deadline is not None and parse_time(body.deadline) <= ctx.now:
            fail("本次重做截止须为未来时间")
        normalized = (
            datetime.fromtimestamp(parse_time(body.deadline), timezone.utc).isoformat()
            if body.deadline is not None
            else None
        )
        g = RedoGrant(
            id=uid(),
            task_id=id_,
            student_id=body.student_id,
            deadline=normalized,
            version=1,
            created_at=ctx.now,
        )
        db.add(g)
        db.flush()
        ctx.event("redo_granted", id_, {"grant_id": g.id, "student_id": g.student_id})
        return ctx.done(
            body,
            "grant",
            id_,
            fingerprint,
            {"grant_id": g.id, "student_id": g.student_id, "version": g.version},
        )

    @app.post("/api/teacher/redo-grants/{id_}/extend")
    def extend_grant(id_: str, body: GrantExtend, request: Request, user: USER, db: DB):
        ctx = write(db, request, "teacher")
        old, fingerprint = ctx.replay(body, "grant-extend", id_)
        if old is not None:
            return old
        g = db.get(RedoGrant, id_)
        if not g:
            fail("没有可访问的开放记录", "NOT_FOUND", 404)
        ctx.task(g.task_id, g.student_id)
        check_version(g.version, body.expected_version)
        if g.used_at is not None:
            fail("已使用的机会不能延长")
        stamp = parse_time(body.deadline)
        if g.deadline is None or stamp <= max(ctx.now, parse_time(g.deadline)):
            fail("只能将已设置截止延长到更晚的未来时间")
        g.deadline, g.version = (
            datetime.fromtimestamp(stamp, timezone.utc).isoformat(),
            g.version + 1,
        )
        return ctx.done(
            body,
            "grant-extend",
            id_,
            fingerprint,
            {"grant_id": id_, "version": g.version},
        )

    @app.get("/api/teacher/tasks/{id_}/redo-grants")
    def list_grants(
        id_: str, user: USER, db: DB, student_id: str = Query(max_length=80)
    ):
        require(user, "teacher")
        ctx = read(db, user)
        ctx.task(id_, student_id)
        return {
            "items": [
                {
                    "id": g.id,
                    "deadline": g.deadline,
                    "used": g.used_at is not None,
                    "version": g.version,
                }
                for g in db.scalars(
                    select(RedoGrant)
                    .where(RedoGrant.task_id == id_, RedoGrant.student_id == student_id)
                    .order_by(RedoGrant.created_at)
                )
            ]
        }

    @app.get("/api/student/wrong")
    def wrongs(
        user: USER,
        db: DB,
        archived: bool = False,
        q: str = Query("", max_length=100),
        mastery: str = "all",
    ):
        require(user, "student")
        ctx = read(db, user)
        all_items = []
        local_now = datetime.fromtimestamp(ctx.now, timezone(timedelta(hours=8)))
        week_start = (local_now - timedelta(days=local_now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        week_new = 0
        for row in db.scalars(
            select(WrongQuestion)
            .where(WrongQuestion.student_id == user.id, WrongQuestion.active.is_(True))
            .order_by(WrongQuestion.created_at.desc())
        ):
            try:
                _, evidence = ctx.wrong(row.id, True)
            except ApiError:
                continue
            all_items.append(wrong_view(ctx, row, evidence))
            if row.created_at >= week_start:
                week_new += 1
        items = [
            x
            for x in all_items
            if x["archived"] == archived
            and (mastery == "all" or x["mastered"] == (mastery == "mastered"))
            and q.strip().lower()
            in (x["question"]["title"] + x["question"]["stem"]).lower()
        ]
        return {
            "items": items,
            "counts": {
                "total": len(all_items),
                "week_new": week_new,
                "archived": sum(x["archived"] for x in all_items),
                "mastered": sum(x["mastered"] for x in all_items),
            },
        }

    @app.get("/api/student/wrong/{id_}")
    def wrong_detail(id_: str, user: USER, db: DB):
        ctx = read(db, user)
        row, evidence = ctx.wrong(id_)
        view = wrong_view(ctx, row, evidence)
        view["history"] = [
            {"kind": e.kind, "at": e.created_at, "data": json.loads(e.payload_json)}
            for e in db.scalars(
                select(LearningEvent)
                .where(LearningEvent.entity_id == id_)
                .order_by(LearningEvent.id)
            )
        ]
        return view

    @app.post("/api/student/wrong/{id_}/state")
    def state(id_: str, body: WrongState, request: Request, user: USER, db: DB):
        ctx = write(db, request, "student")
        old, fingerprint = ctx.replay(body, "wrong-state", id_)
        if old is not None:
            return old
        row, _ = ctx.wrong(id_, True)
        check_version(row.version, body.expected_version)
        seq = ctx.event("manual_" + body.action, id_, {"source": "student_manual"})
        if body.action in ("master", "unmaster"):
            row.mastered = body.action == "master"
            row.mastery_source = "student_manual" if row.mastered else None
            row.auto_enabled, row.mastery_seq = not row.mastered, seq
        else:
            row.archived, row.archive_seq = body.action == "archive", seq
        row.version += 1
        ensure_review(ctx, row)
        return ctx.done(
            body,
            "wrong-state",
            id_,
            fingerprint,
            {"wrong_id": id_, "version": row.version},
        )

    @app.get("/api/student/reviews")
    def reviews(user: USER, db: DB):
        require(user, "student")
        ctx = read(db, user)
        items = []
        for row in db.scalars(
            select(ReviewTask)
            .join(WrongQuestion)
            .where(WrongQuestion.student_id == user.id)
            .order_by(ReviewTask.due_at)
        ):
            try:
                _, wrong, evidence = ctx.review(row.id)
            except ApiError:
                continue
            if row.state == "pending" and not wrong.active:
                continue
            items.append(
                {
                    **review_view(ctx, row, wrong),
                    "wrong": wrong_view(ctx, wrong, evidence),
                }
            )
        mastered = 0
        for wrong in db.scalars(select(WrongQuestion).where(WrongQuestion.student_id == user.id, WrongQuestion.mastered.is_(True))):
            try:
                ctx.wrong(wrong.id, active_only=True)
            except ApiError:
                continue
            mastered += 1
        today = datetime.fromtimestamp(ctx.now, timezone(timedelta(hours=8))).date()
        return {"items": items, "server_time": ctx.now, "counts": {
            "due": sum(row["can_complete"] for row in items),
            "completed_today": sum(row["state"] == "completed" and bool(row["completion"]) and datetime.fromtimestamp(row["completion"]["completed_at"], timezone(timedelta(hours=8))).date() == today for row in items),
            "mastered": mastered,
        }}

    @app.post("/api/student/reviews/{id_}/complete")
    def complete_review(id_: str, body: Complete, request: Request, user: USER, db: DB):
        ctx = write(db, request, "student")
        old, fingerprint = ctx.replay(body, "review-complete", id_)
        if old is not None:
            return old
        row, wrong, _ = ctx.review(id_)
        completion = db.get(ReviewCompletion, id_)
        if completion:
            if completion.self_correct != body.self_correct:
                fail("本次复习已有记录，不能改写自评", "REVIEW_FINISHED", 409)
            return ctx.done(
                body,
                "review-complete",
                id_,
                fingerprint,
                {"review_id": id_, "next_review_id": completion.next_review_id},
            )
        if row.state != "pending" or row.due_at > ctx.now or not wrong.active:
            fail("本次复习尚未到期、已暂停或依据已撤销", "REVIEW_NOT_DUE", 409)
        row.state = "completed"
        db.flush()
        next_id = None
        if wrong.auto_enabled:
            good = row.consecutive_correct + 1 if body.self_correct else 0
            level = (
                min(4, row.level + 1)
                if good >= 2
                else row.level
                if body.self_correct
                else max(0, row.level - 1)
            )
            if good >= 2:
                good = 0
            next_row = ReviewTask(
                id=uid(),
                wrong_id=wrong.id,
                due_at=ctx.now + REVIEW_DAYS[level] * 86400,
                state="pending",
                level=level,
                consecutive_correct=good,
                created_at=ctx.now,
                policy="course-review-v1",
            )
            db.add(next_row)
            db.flush()
            next_id = next_row.id
        db.add(
            ReviewCompletion(
                review_id=id_,
                self_correct=body.self_correct,
                completed_at=ctx.now,
                next_review_id=next_id,
            )
        )
        ctx.event(
            "review_self_assessed",
            wrong.id,
            {
                "review_id": id_,
                "self_correct": body.self_correct,
                "source": "student_self_report",
            },
        )
        return ctx.done(
            body,
            "review-complete",
            id_,
            fingerprint,
            {"review_id": id_, "next_review_id": next_id},
        )
