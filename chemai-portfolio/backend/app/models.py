from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (CheckConstraint("role IN ('teacher','student','parent')"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    identifier: Mapped[str] = mapped_column(String, unique=True)
    role: Mapped[str] = mapped_column(String)
    display_name: Mapped[str] = mapped_column(String)
    password_hash: Mapped[str | None] = mapped_column(String, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class TeacherProfile(Base):
    __tablename__ = "teacher_profiles"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)


class StudentProfile(Base):
    __tablename__ = "student_profiles"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    onboarding_completed_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class ParentProfile(Base):
    __tablename__ = "parent_profiles"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), primary_key=True)


class Classroom(Base):
    __tablename__ = "classrooms"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)


class TeachingAssignment(Base):
    __tablename__ = "teaching_assignments"
    teacher_id: Mapped[str] = mapped_column(
        ForeignKey("teacher_profiles.account_id"), primary_key=True
    )
    class_id: Mapped[str] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class StudentEnrollment(Base):
    __tablename__ = "student_enrollments"
    student_id: Mapped[str] = mapped_column(
        ForeignKey("student_profiles.account_id"), primary_key=True
    )
    class_id: Mapped[str] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class ParentChildBinding(Base):
    __tablename__ = "parent_child_bindings"
    parent_id: Mapped[str] = mapped_column(
        ForeignKey("parent_profiles.account_id"), primary_key=True
    )
    student_id: Mapped[str] = mapped_column(
        ForeignKey("student_profiles.account_id"), primary_key=True
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"))
    expires_at: Mapped[int] = mapped_column(Integer)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class VerificationChallenge(Base):
    __tablename__ = "verification_challenges"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    phone: Mapped[str] = mapped_column(String, index=True)
    digest: Mapped[str] = mapped_column(String)
    created_at: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[int] = mapped_column(Integer)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    consumed: Mapped[bool] = mapped_column(Boolean, default=False)


class AttemptLimit(Base):
    __tablename__ = "attempt_limits"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)
    window_start: Mapped[int] = mapped_column(Integer)


class ClassEnrollmentPermit(Base):
    __tablename__ = "class_enrollment_permits"
    class_id: Mapped[str] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    student_id: Mapped[str] = mapped_column(
        ForeignKey("student_profiles.account_id"), primary_key=True
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class RosterImport(Base):
    __tablename__ = "roster_imports"
    __table_args__ = (
        UniqueConstraint("owner_id", "request_key"),
        CheckConstraint("state IN ('preview','finished')"),
    )
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("teacher_profiles.account_id"))
    class_id: Mapped[str] = mapped_column(ForeignKey("classrooms.id"))
    request_key: Mapped[str] = mapped_column(String)
    fingerprint: Mapped[str] = mapped_column(String)
    filename: Mapped[str] = mapped_column(String)
    created_at: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String, default="preview")
    result_json: Mapped[str | None] = mapped_column(Text, nullable=True)


class RosterImportRow(Base):
    __tablename__ = "roster_import_rows"
    import_id: Mapped[str] = mapped_column(
        ForeignKey("roster_imports.id"), primary_key=True
    )
    row_number: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[str | None] = mapped_column(
        ForeignKey("student_profiles.account_id"), nullable=True
    )
    input_number: Mapped[str] = mapped_column(String)
    input_name: Mapped[str] = mapped_column(String)
    preview_status: Mapped[str] = mapped_column(String)
    reason: Mapped[str] = mapped_column(String)
