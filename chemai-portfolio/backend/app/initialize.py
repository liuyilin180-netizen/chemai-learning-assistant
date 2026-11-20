"""Only local configuration creation is automatic; seeding never resets accounts."""

import json
import secrets
from pathlib import Path
from alembic import command
from alembic.config import Config
from pwdlib import PasswordHash
from app.config import ROOT, Settings
from app.database import make_engine, session_factory
from app.models import (
    Account,
    TeacherProfile,
    StudentProfile,
    ParentProfile,
    Classroom,
    TeachingAssignment,
    StudentEnrollment,
    ClassEnrollmentPermit,
)
from app.local_accounts import windows_protect, read_accounts

PASSWORD = PasswordHash.recommended()


def migrate(settings, revision="head"):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    config = Config(str(ROOT / "backend/alembic.ini"))
    config.attributes["database_url"] = settings.database_url
    command.upgrade(config, revision)


def seed(settings, teacher_password: str, student_password: str):
    engine = make_engine(settings.database_url)
    with session_factory(engine).begin() as db:
        for id_, identifier, role, name, password, profile in [
            (
                "teacher-demo",
                "teacher_demo01",
                "teacher",
                "陈老师（测试）",
                teacher_password,
                TeacherProfile,
            ),
            (
                "student-demo",
                "20260001",
                "student",
                "小林（测试）",
                student_password,
                StudentProfile,
            ),
            (
                "parent-demo",
                "19900000001",
                "parent",
                "林家长（测试）",
                None,
                ParentProfile,
            ),
        ]:
            if db.get(Account, id_) is None:
                db.add(
                    Account(
                        id=id_,
                        identifier=identifier,
                        role=role,
                        display_name=name,
                        password_hash=PASSWORD.hash(password) if password else None,
                        active=True,
                    )
                )
                db.flush()
            if db.get(profile, id_) is None:
                db.add(profile(account_id=id_))
        db.flush()
        if db.get(Classroom, "class-demo") is None:
            db.add(Classroom(id="class-demo", name="高三化学体验班"))
            db.flush()
        if db.get(TeachingAssignment, ("teacher-demo", "class-demo")) is None:
            db.add(
                TeachingAssignment(
                    teacher_id="teacher-demo", class_id="class-demo", active=True
                )
            )
        if db.get(StudentEnrollment, ("student-demo", "class-demo")) is None:
            db.add(
                StudentEnrollment(
                    student_id="student-demo", class_id="class-demo", active=True
                )
            )
    engine.dispose()


def initialize():
    state = ROOT / ".local"
    state.mkdir(parents=True, exist_ok=True)
    for name, contents in [
        ("signing.key", secrets.token_urlsafe(64)),
        ("settings.env", "CHEMAI_MODE=local\nCHEMAI_LOCAL_CODES=true\n"),
    ]:
        try:
            with (state / name).open("x", encoding="utf-8") as f:
                f.write(contents)
        except FileExistsError:
            pass
    credentials_path = state / "test-accounts.dpapi"
    if not credentials_path.exists():
        # Preserve credentials from an interrupted early setup without resetting accounts.
        legacy = state / "test-accounts.json"
        contents = (
            legacy.read_bytes()
            if legacy.exists()
            else json.dumps(
                {
                    "teacher": {
                        "identifier": "teacher_demo01",
                        "password": secrets.token_urlsafe(12),
                    },
                    "student": {
                        "identifier": "20260001",
                        "password": secrets.token_urlsafe(12),
                    },
                    "parent": {
                        "identifier": "19900000001",
                        "method": "local_test_code",
                    },
                }
            ).encode()
        )
        credentials_path.write_bytes(windows_protect(contents))
        if legacy.exists():
            legacy.unlink()  # only the setup's own now-encrypted handoff; never the database
    credentials = read_accounts()
    settings = Settings()
    if settings.mode != "local":
        raise ValueError("虚构测试账号初始化仅用于本机local环境")
    migrate(settings)
    seed(
        settings, credentials["teacher"]["password"], credentials["student"]["password"]
    )
    if "candidate" not in credentials:
        credentials["candidate"] = {
            "identifier": "20260002",
            "password": secrets.token_urlsafe(12),
        }
        temporary = credentials_path.with_suffix(".dpapi.new")
        temporary.write_bytes(
            windows_protect(json.dumps(credentials, ensure_ascii=False).encode())
        )
        temporary.replace(credentials_path)
    seed_roster(settings, credentials["candidate"]["password"])
    from app.content_seed import seed_content
    seed_content(settings)
    print("Initialized. Local test identities: " + str(credentials_path))


def seed_roster(settings, candidate_password: str):
    """Only add one fictional eligible identity; never auto-enroll the candidate."""
    engine = make_engine(settings.database_url)
    with session_factory(engine).begin() as db:
        if db.get(Account, "student-candidate") is None:
            db.add(
                Account(
                    id="student-candidate",
                    identifier="20260002",
                    role="student",
                    display_name="小周（测试）",
                    password_hash=PASSWORD.hash(candidate_password),
                    active=True,
                )
            )
            db.flush()
        if db.get(StudentProfile, "student-candidate") is None:
            db.add(StudentProfile(account_id="student-candidate"))
            db.flush()
        for student in ("student-demo", "student-candidate"):
            if db.get(ClassEnrollmentPermit, ("class-demo", student)) is None:
                db.add(
                    ClassEnrollmentPermit(
                        class_id="class-demo", student_id=student, active=True
                    )
                )
    engine.dispose()


if __name__ == "__main__":
    initialize()
