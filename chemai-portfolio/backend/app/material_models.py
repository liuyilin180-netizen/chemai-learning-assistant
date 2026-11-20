"""Private originals, durable jobs and append-only correction/source versions."""

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class MaterialFile(Base):
    __tablename__ = "material_files"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(
        ForeignKey("teacher_profiles.account_id"), index=True
    )
    name: Mapped[str] = mapped_column(String)
    purpose: Mapped[str] = mapped_column(String)
    media_type: Mapped[str] = mapped_column(String)
    digest: Mapped[str] = mapped_column(String)
    byte_count: Mapped[int] = mapped_column(Integer)
    page_count: Mapped[int] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer)
    latest_job_id: Mapped[str | None] = mapped_column(String, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[int] = mapped_column(Integer)


class MaterialJob(Base):
    __tablename__ = "material_jobs"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("material_files.id"), index=True)
    input_version: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String)
    state: Mapped[str] = mapped_column(String, index=True)
    lease_token: Mapped[str | None] = mapped_column(String, nullable=True)
    lease_until: Mapped[int | None] = mapped_column(Integer, nullable=True)
    external_started: Mapped[bool] = mapped_column(Boolean)
    error_code: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer)
    finished_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class MaterialPage(Base):
    __tablename__ = "material_pages"
    __table_args__ = (UniqueConstraint("job_id", "page_no"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("material_jobs.id"))
    page_no: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String)
    engine: Mapped[str] = mapped_column(String)
    original_text: Mapped[str] = mapped_column(Text)
    provenance_json: Mapped[str] = mapped_column(Text)
    image_digest: Mapped[str | None] = mapped_column(String, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String, nullable=True)


class MaterialCorrection(Base):
    __tablename__ = "material_corrections"
    page_id: Mapped[str] = mapped_column(
        ForeignKey("material_pages.id"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    content: Mapped[str] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    created_at: Mapped[int] = mapped_column(Integer)


class MaterialLink(Base):
    __tablename__ = "material_links"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    page_id: Mapped[str] = mapped_column(ForeignKey("material_pages.id"))
    correction_version: Mapped[int] = mapped_column(Integer)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"))
    created_at: Mapped[int] = mapped_column(Integer)


class SheetMapping(Base):
    __tablename__ = "material_sheet_mappings"
    file_id: Mapped[str] = mapped_column(
        ForeignKey("material_files.id"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    input_version: Mapped[int] = mapped_column(Integer)
    task_id: Mapped[str] = mapped_column(ForeignKey("published_tasks.id"))
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.account_id"))
    attempt_id: Mapped[str | None] = mapped_column(
        ForeignKey("learning_attempts.id"), nullable=True
    )
    mapping_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[int] = mapped_column(Integer)


class PaperSubmission(Base):
    """Immutable teacher-recorded paper origin, separate from online submission."""

    __tablename__ = "paper_submissions"
    __table_args__ = (UniqueConstraint("file_id", "mapping_version"),)
    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("learning_attempts.id"), primary_key=True
    )
    file_id: Mapped[str] = mapped_column(ForeignKey("material_files.id"))
    mapping_version: Mapped[int] = mapped_column(Integer)
    input_version: Mapped[int] = mapped_column(Integer)
    recorded_by: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    provenance_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[int] = mapped_column(Integer)


class MaterialOperation(Base):
    __tablename__ = "material_operations"
    owner_id: Mapped[str] = mapped_column(
        ForeignKey("teacher_profiles.account_id"), primary_key=True
    )
    request_key: Mapped[str] = mapped_column(String, primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String)
    result_json: Mapped[str] = mapped_column(Text)


class MaterialOCRRun(Base):
    __tablename__ = "material_ocr_runs"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(
        ForeignKey("teacher_profiles.account_id"), index=True
    )
    file_id: Mapped[str] = mapped_column(ForeignKey("material_files.id"))
    input_version: Mapped[int] = mapped_column(Integer)
    job_id: Mapped[str | None] = mapped_column(
        ForeignKey("material_jobs.id"), nullable=True
    )
    scope_json: Mapped[str] = mapped_column(Text)
    scope_digest: Mapped[str] = mapped_column(String)
    policy_digest: Mapped[str] = mapped_column(String)
    state: Mapped[str] = mapped_column(String)
    max_cost_micro: Mapped[int] = mapped_column(Integer)
    max_requests: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[int] = mapped_column(Integer)
    approved_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class MaterialOCRCall(Base):
    __tablename__ = "material_ocr_calls"
    run_id: Mapped[str] = mapped_column(
        ForeignKey("material_ocr_runs.id"), primary_key=True
    )
    sequence: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String)
    page_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reserved_micro: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String)
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    elapsed_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
