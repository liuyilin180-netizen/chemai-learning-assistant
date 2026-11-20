"""Teaching content: mutable drafts, immutable revisions and allocated snapshots."""
from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.models import Base


class Question(Base):
    __tablename__ = "questions"
    __table_args__ = (UniqueConstraint("owner_id", "source_key"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    source_key: Mapped[str | None] = mapped_column(String, nullable=True)
    source_json: Mapped[str] = mapped_column(Text)
    draft_json: Mapped[str] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)


class QuestionRevision(Base):
    __tablename__ = "question_revisions"
    __table_args__ = (UniqueConstraint("question_id", "draft_version"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"))
    draft_version: Mapped[int] = mapped_column(Integer)
    content_json: Mapped[str] = mapped_column(Text)
    confirmed_at: Mapped[int] = mapped_column(Integer)
    confirmed_by: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))


class QuestionAsset(Base):
    __tablename__ = "question_assets"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"))
    filename: Mapped[str] = mapped_column(String)
    kind: Mapped[str] = mapped_column(String)
    digest: Mapped[str] = mapped_column(String)


class Paper(Base):
    __tablename__ = "paper_drafts"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    version: Mapped[int] = mapped_column(Integer, default=1)
    content_json: Mapped[str] = mapped_column(Text)


class PublicationPreview(Base):
    __tablename__ = "publication_previews"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    paper_id: Mapped[str] = mapped_column(ForeignKey("paper_drafts.id"))
    paper_version: Mapped[int] = mapped_column(Integer)
    snapshot_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[int] = mapped_column(Integer)


class PublishedTask(Base):
    __tablename__ = "published_tasks"
    __table_args__ = (UniqueConstraint("paper_id", "paper_version"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    paper_id: Mapped[str] = mapped_column(ForeignKey("paper_drafts.id"))
    paper_version: Mapped[int] = mapped_column(Integer)
    class_id: Mapped[str] = mapped_column(ForeignKey("classrooms.id"))
    snapshot_json: Mapped[str] = mapped_column(Text)
    policy_version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[int] = mapped_column(Integer)


class TaskPolicy(Base):
    __tablename__ = "task_policies"
    task_id: Mapped[str] = mapped_column(ForeignKey("published_tasks.id"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    policy_json: Mapped[str] = mapped_column(Text)
    changed_by: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    changed_at: Mapped[int] = mapped_column(Integer)


class StudentAssignment(Base):
    __tablename__ = "student_assignments"
    task_id: Mapped[str] = mapped_column(ForeignKey("published_tasks.id"), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.account_id"), primary_key=True)


class ContentOperation(Base):
    __tablename__ = "content_operations"
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"), primary_key=True)
    request_key: Mapped[str] = mapped_column(String, primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String)
    kind: Mapped[str] = mapped_column(String)
    target_id: Mapped[str] = mapped_column(String)
    result_json: Mapped[str] = mapped_column(Text)
