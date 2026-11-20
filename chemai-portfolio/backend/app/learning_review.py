"""Official error evidence and explicitly student-reported spaced review."""

import json
from sqlalchemy import select, func
from app.content import uid
from app.content_seed import dump
from app.content_models import PublishedTask
from app.learning_common import student_question, answer_allowed
from app.learning_models import (
    WrongQuestion,
    WrongEvidence,
    ReviewTask,
    ReviewCompletion,
    GradeVersion,
    LearningEvent,
)

REVIEW_DAYS = [1, 3, 7, 14, 30]


def ensure_review(ctx, wrong):
    open_row = ctx.db.scalar(
        select(ReviewTask).where(
            ReviewTask.wrong_id == wrong.id, ReviewTask.state.in_(["pending", "paused"])
        )
    )
    if not wrong.active:
        if open_row:
            open_row.state = "invalidated"
        return None
    if not wrong.auto_enabled:
        if open_row and open_row.due_at > ctx.now:
            open_row.state = "paused"
        return open_row
    if open_row:
        open_row.state = "pending"
        return open_row
    row = ReviewTask(
        id=uid(),
        wrong_id=wrong.id,
        due_at=ctx.now,
        state="pending",
        level=0,
        consecutive_correct=0,
        created_at=ctx.now,
        policy="course-review-v1",
    )
    ctx.db.add(row)
    ctx.db.flush()
    return row


def synchronize_evidence(ctx, attempt, snapshot, grades):
    touched = {}
    for i, (item, grade) in enumerate(zip(snapshot["items"], grades)):
        ev = ctx.db.get(WrongEvidence, (attempt.id, i))
        wrong = (
            ctx.db.get(WrongQuestion, ev.wrong_id)
            if ev
            else ctx.db.scalar(
                select(WrongQuestion).where(
                    WrongQuestion.student_id == attempt.student_id,
                    WrongQuestion.question_id == item["question_id"],
                )
            )
        )
        is_wrong = grade["status"] == "wrong"
        if is_wrong and wrong is None:
            wrong = WrongQuestion(
                id=uid(),
                student_id=attempt.student_id,
                question_id=item["question_id"],
                active=True,
                mastered=False,
                mastery_source=None,
                archived=False,
                auto_enabled=True,
                mastery_seq=0,
                archive_seq=0,
                version=1,
                created_at=ctx.now,
            )
            ctx.db.add(wrong)
            ctx.db.flush()
        if wrong is None:
            continue
        if ev is None:
            ev = WrongEvidence(
                attempt_id=attempt.id,
                item_index=i,
                wrong_id=wrong.id,
                grade_version=attempt.grade_version,
                active=is_wrong,
            )
            ctx.db.add(ev)
        else:
            ev.active, ev.grade_version = is_wrong, attempt.grade_version
        if is_wrong:
            seq = ctx.event(
                "wrong_evidence",
                wrong.id,
                {"attempt_id": attempt.id, "grade_version": attempt.grade_version},
            )
            if attempt.submit_seq > wrong.mastery_seq:
                wrong.mastered, wrong.mastery_source, wrong.auto_enabled = (
                    False,
                    None,
                    True,
                )
                wrong.mastery_seq = seq
            if attempt.submit_seq > wrong.archive_seq:
                wrong.archived, wrong.archive_seq = False, seq
        touched[wrong.id] = wrong
    ctx.db.flush()
    for wrong in touched.values():
        wrong.active = bool(
            ctx.db.scalar(
                select(func.count())
                .select_from(WrongEvidence)
                .where(
                    WrongEvidence.wrong_id == wrong.id, WrongEvidence.active.is_(True)
                )
            )
        )
        wrong.version += 1
        ensure_review(ctx, wrong)
        ctx.event(
            "wrong_basis_updated",
            wrong.id,
            {
                "active": wrong.active,
                "attempt_id": attempt.id,
                "grade_version": attempt.grade_version,
            },
        )


def wrong_view(ctx, row, visible):
    valid = [(ev, a) for ev, a in visible if ev.active]
    candidates = valid or visible
    ev, attempt = max(candidates, key=lambda pair: pair[1].submit_seq)
    task = ctx.db.get(PublishedTask, attempt.task_id)
    item = json.loads(task.snapshot_json)["items"][ev.item_index]
    question = student_question(ctx.db, item)
    allowed = answer_allowed(ctx.db, attempt, item, ctx.now)
    answer = json.loads(attempt.submitted_json)[ev.item_index]
    result = {
        "id": row.id,
        "version": row.version,
        "question": question,
        "active": row.active and bool(valid),
        "mastered": row.mastered,
        "mastery_source": row.mastery_source,
        "archived": row.archived,
        "auto_enabled": row.auto_enabled,
        "created_at": row.created_at,
        # One erroneous answer item remains one error after grade corrections.
        "error_count": len({(e.attempt_id, e.item_index) for e, _ in valid}),
        "sources": list({a.task_id: {
            "task_id": a.task_id,
            "title": json.loads(ctx.db.get(PublishedTask, a.task_id).snapshot_json)["title"],
        } for _, a in candidates}.values()),
        "original_answer": answer,
        "was_blank": not answer.strip(),
        "answer_available": allowed,
        "evidence": [
            {
                "attempt_id": a.id,
                "round_no": a.round_no,
                "grade_version": e.grade_version,
                "active": e.active,
                "task_title": json.loads(ctx.db.get(PublishedTask, a.task_id).snapshot_json)["title"],
            }
            for e, a in visible
        ],
    }
    if allowed:
        result["reference"] = {
            "answer": item["content"]["answer"],
            "analysis": item["content"]["analysis"],
        }
    return result


def review_view(ctx, row, wrong):
    completion = ctx.db.get(ReviewCompletion, row.id)
    next_row = ctx.db.get(ReviewTask, completion.next_review_id) if completion and completion.next_review_id else None
    if next_row and next_row.wrong_id != row.wrong_id:
        next_row = None
    return {
        "id": row.id,
        "wrong_id": wrong.id,
        "due_at": row.due_at,
        "state": row.state,
        "overdue": row.state == "pending" and row.due_at < ctx.now,
        "can_complete": row.state == "pending"
        and row.due_at <= ctx.now
        and wrong.active,
        "level": row.level,
        "policy": row.policy,
        "source": "学生自评复习",
        "completion": {
            "self_correct": completion.self_correct,
            "completed_at": completion.completed_at,
            "next_review_id": completion.next_review_id,
            "old_level": row.level,
            "new_level": next_row.level if next_row else None,
            "next_due_at": next_row.due_at if next_row else None,
            "next_state": next_row.state if next_row else None,
        }
        if completion
        else None,
    }
