"""Independent attempts, official grades, evidence and review history."""

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from app.models import Base


class RedoGrant(Base):
    __tablename__ = "learning_redo_grants"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    task_id: Mapped[str] = mapped_column(ForeignKey("published_tasks.id"))
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.account_id"))
    deadline: Mapped[str | None] = mapped_column(String, nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[int] = mapped_column(Integer)
    used_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class Attempt(Base):
    __tablename__ = "learning_attempts"
    __table_args__ = (
        UniqueConstraint("task_id", "student_id", "round_no"),
        UniqueConstraint("grant_id"),
        CheckConstraint("state IN ('draft','submitted')"),
    )
    id: Mapped[str] = mapped_column(String, primary_key=True)
    task_id: Mapped[str] = mapped_column(ForeignKey("published_tasks.id"))
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.account_id"))
    round_no: Mapped[int] = mapped_column(Integer)
    grant_id: Mapped[str | None] = mapped_column(
        ForeignKey("learning_redo_grants.id"), nullable=True
    )
    state: Mapped[str] = mapped_column(String, default="draft")
    version: Mapped[int] = mapped_column(Integer, default=1)
    draft_json: Mapped[str] = mapped_column(Text)
    submitted_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    submit_seq: Mapped[int] = mapped_column(Integer, default=0)
    grade_version: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[int] = mapped_column(Integer)


class GradingDraft(Base):
    __tablename__ = "learning_grading_drafts"
    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("learning_attempts.id"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer)
    base_grade_version: Mapped[int] = mapped_column(Integer)
    items_json: Mapped[str] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(String, nullable=True)
    note: Mapped[str] = mapped_column(Text, default="")


class GradeVersion(Base):
    __tablename__ = "learning_grade_versions"
    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("learning_attempts.id"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    items_json: Mapped[str] = mapped_column(Text)
    summary_json: Mapped[str] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(String, nullable=True)
    note: Mapped[str] = mapped_column(Text)
    published_by: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    published_at: Mapped[int] = mapped_column(Integer)


class WrongQuestion(Base):
    __tablename__ = "learning_wrong_questions"
    __table_args__ = (UniqueConstraint("student_id", "question_id"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.account_id"))
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    mastered: Mapped[bool] = mapped_column(Boolean, default=False)
    mastery_source: Mapped[str | None] = mapped_column(String, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    mastery_seq: Mapped[int] = mapped_column(Integer, default=0)
    archive_seq: Mapped[int] = mapped_column(Integer, default=0)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[int] = mapped_column(Integer)


class WrongEvidence(Base):
    __tablename__ = "learning_wrong_evidence"
    __table_args__ = (
        ForeignKeyConstraint(
            ["attempt_id", "grade_version"],
            ["learning_grade_versions.attempt_id", "learning_grade_versions.version"],
        ),
    )
    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("learning_attempts.id"), primary_key=True
    )
    item_index: Mapped[int] = mapped_column(Integer, primary_key=True)
    wrong_id: Mapped[str] = mapped_column(ForeignKey("learning_wrong_questions.id"))
    grade_version: Mapped[int] = mapped_column(Integer)
    active: Mapped[bool] = mapped_column(Boolean)


class ReviewTask(Base):
    __tablename__ = "learning_reviews"
    __table_args__ = (
        CheckConstraint("state IN ('pending','paused','completed','invalidated')"),
        Index(
            "uq_learning_open_review",
            "wrong_id",
            unique=True,
            sqlite_where=text("state IN ('pending','paused')"),
        ),
    )
    id: Mapped[str] = mapped_column(String, primary_key=True)
    wrong_id: Mapped[str] = mapped_column(ForeignKey("learning_wrong_questions.id"))
    due_at: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String)
    level: Mapped[int] = mapped_column(Integer, default=0)
    consecutive_correct: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[int] = mapped_column(Integer)
    policy: Mapped[str] = mapped_column(String, default="course-review-v1")


class ReviewCompletion(Base):
    __tablename__ = "learning_review_completions"
    review_id: Mapped[str] = mapped_column(
        ForeignKey("learning_reviews.id"), primary_key=True
    )
    self_correct: Mapped[bool] = mapped_column(Boolean)
    completed_at: Mapped[int] = mapped_column(Integer)
    next_review_id: Mapped[str | None] = mapped_column(
        ForeignKey("learning_reviews.id"), nullable=True
    )


class LearningEvent(Base):
    __tablename__ = "learning_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    kind: Mapped[str] = mapped_column(String)
    entity_id: Mapped[str] = mapped_column(String)
    payload_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[int] = mapped_column(Integer)


class LearningOperation(Base):
    __tablename__ = "learning_operations"
    actor_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    request_key: Mapped[str] = mapped_column(String, primary_key=True)
    kind: Mapped[str] = mapped_column(String)
    target_id: Mapped[str] = mapped_column(String)
    fingerprint: Mapped[str] = mapped_column(String)
    result_json: Mapped[str] = mapped_column(Text)
