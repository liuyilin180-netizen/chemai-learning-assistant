"""Shared live authorization, answer gates and recoverable writes."""

import hashlib
import json
from sqlalchemy import select
from app.content import fail, parse_time, uid
from app.content_seed import dump
from app.content_models import (
    PublishedTask,
    StudentAssignment,
    TaskPolicy,
    QuestionAsset,
)
from app.models import Account, StudentEnrollment
from app.scope import require, require_class
from app.learning_models import (
    Attempt,
    LearningEvent,
    LearningOperation,
    RedoGrant,
    ReviewTask,
    WrongEvidence,
    WrongQuestion,
)


def task_access(db, user, task_id, student_id=None):
    if user.role not in ("teacher", "student"):
        fail("当前身份无权访问教学记录", "FORBIDDEN", 403)
    task = db.get(PublishedTask, task_id)
    if not task:
        fail("没有可访问的任务", "NOT_FOUND", 404)
    if user.role == "teacher" and task.owner_id != user.id:
        fail("没有可访问的任务", "NOT_FOUND", 404)
    if user.role == "student":
        student_id = user.id
    teacher = db.get(Account, task.owner_id)
    if not teacher or not teacher.active or teacher.role != "teacher":
        fail("任务当前不可访问", "SCOPE_CHANGED", 403)
    require_class(db, task.owner_id, task.class_id)
    if student_id:
        student = db.get(Account, student_id)
        relation = db.get(StudentEnrollment, (student_id, task.class_id))
        allocation = db.get(StudentAssignment, (task.id, student_id))
        if (
            not student
            or not student.active
            or student.role != "student"
            or not relation
            or not relation.active
            or not allocation
        ):
            fail("没有可访问的学生任务", "NOT_FOUND", 404)
    return task


def policy(db, task):
    return json.loads(db.get(TaskPolicy, (task.id, task.policy_version)).policy_json)


def deadline(db, attempt):
    if attempt.grant_id:
        return db.get(RedoGrant, attempt.grant_id).deadline
    return policy(db, db.get(PublishedTask, attempt.task_id))["deadline"]


def reached(value, stamp):
    return value is not None and stamp >= parse_time(value)


def exam_gate_closed(db, student_id, question_id, stamp):
    student = db.get(Account, student_id)
    for task in db.scalars(
        select(PublishedTask)
        .join(StudentAssignment)
        .where(StudentAssignment.student_id == student_id)
    ):
        snap = json.loads(task.snapshot_json)
        if snap["kind"] != "exam" or not any(
            x["question_id"] == question_id for x in snap["items"]
        ):
            continue
        try:
            task_access(db, student, task.id)
        except Exception as exc:
            from app.errors import ApiError

            if isinstance(exc, ApiError):
                continue
            raise
        release = policy(db, task)["answers_at"]
        submitted = db.scalar(
            select(Attempt.id).where(
                Attempt.task_id == task.id,
                Attempt.student_id == student_id,
                Attempt.state == "submitted",
            )
        )
        if release is None or not reached(release, stamp) or not submitted:
            return True
    return False


def answer_allowed(db, attempt, item, stamp):
    if attempt.state != "submitted":
        return False
    task = db.get(PublishedTask, attempt.task_id)
    snap = json.loads(task.snapshot_json)
    release = policy(db, task)["answers_at"]
    if snap["kind"] == "exam" and (release is None or not reached(release, stamp)):
        return False
    return not exam_gate_closed(db, attempt.student_id, item["question_id"], stamp)


def student_question(db, item):
    c = item["content"]
    images = []
    for id_ in c.get("assets", []):
        a = db.get(QuestionAsset, id_)
        if a and a.question_id == item["question_id"] and a.kind == "question_image":
            images.append(id_)
    return {
        "question_id": item["question_id"],
        "revision_id": item["revision_id"],
        "version": item["version"],
        "title": c["title"],
        "question_type": c["question_type"],
        "stem": c["stem"],
        "choices": c["choices"],
        "tables": c.get("tables", []),
        "assets": images,
        "max_score": item["score"],
    }


class LearningContext:
    def __init__(self, db, user, stamp):
        self.db, self.user, self.now = db, user, stamp

    def task(self, id_, student_id=None):
        return task_access(self.db, self.user, id_, student_id)

    def attempt(self, id_):
        row = self.db.get(Attempt, id_)
        if not row or (self.user.role == "student" and row.student_id != self.user.id):
            fail("没有可访问的作答", "NOT_FOUND", 404)
        self.task(row.task_id, row.student_id)
        return row

    def wrong(self, id_, active_only=False):
        require(self.user, "student")
        row = self.db.get(WrongQuestion, id_)
        if not row or row.student_id != self.user.id:
            fail("没有可访问的错题", "NOT_FOUND", 404)
        visible = []
        for ev in self.db.scalars(
            select(WrongEvidence).where(WrongEvidence.wrong_id == id_)
        ):
            try:
                a = self.attempt(ev.attempt_id)
                visible.append((ev, a))
            except Exception as exc:
                from app.errors import ApiError

                if not isinstance(exc, ApiError):
                    raise
        if not visible or (
            active_only and (not row.active or not any(ev.active for ev, _ in visible))
        ):
            fail("当前没有可访问的有效错题依据", "NOT_FOUND", 404)
        return row, visible

    def review(self, id_):
        row = self.db.get(ReviewTask, id_)
        if not row:
            fail("没有可访问的复习任务", "NOT_FOUND", 404)
        wrong, evidence = self.wrong(row.wrong_id)
        return row, wrong, evidence

    def event(self, kind, entity, payload):
        row = LearningEvent(
            actor_id=self.user.id,
            kind=kind,
            entity_id=entity,
            payload_json=dump(payload),
            created_at=self.now,
        )
        self.db.add(row)
        self.db.flush()
        return row.id

    def authorize_operation(self, op):
        if op.kind == "start":
            require(self.user, "student")
            self.task(op.target_id)
        elif op.kind == "grant":
            require(self.user, "teacher")
            self.task(op.target_id, json.loads(op.result_json)["student_id"])
        elif op.kind == "grant-extend":
            require(self.user, "teacher")
            row = self.db.get(RedoGrant, op.target_id)
            if not row:
                fail("原开放记录不可访问", "NOT_FOUND", 404)
            self.task(row.task_id, row.student_id)
        elif op.kind in ("draft", "submit", "grading-save", "grade-publish"):
            require(self.user, "teacher" if op.kind.startswith("grad") else "student")
            self.attempt(op.target_id)
        elif op.kind == "wrong-state":
            self.wrong(op.target_id)
        elif op.kind == "review-complete":
            self.review(op.target_id)
        else:
            fail("原操作不可访问", "NOT_FOUND", 404)

    def replay(self, body, kind, target):
        fingerprint = hashlib.sha256(
            dump({"kind": kind, "target": target, "body": body.model_dump()}).encode()
        ).hexdigest()
        op = self.db.get(LearningOperation, (self.user.id, body.request_key))
        if op:
            if op.fingerprint != fingerprint:
                fail("同一操作标识不能用于不同内容", "REQUEST_CONFLICT", 409)
            self.authorize_operation(op)
            return json.loads(op.result_json), fingerprint
        return None, fingerprint

    def done(self, body, kind, target, fingerprint, result):
        self.db.add(
            LearningOperation(
                actor_id=self.user.id,
                request_key=body.request_key,
                kind=kind,
                target_id=target,
                fingerprint=fingerprint,
                result_json=dump(result),
            )
        )
        self.db.commit()
        return result
