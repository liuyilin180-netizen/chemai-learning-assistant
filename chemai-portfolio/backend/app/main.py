import hashlib
import hmac
import secrets
import time
from contextlib import asynccontextmanager
from typing import Annotated, Literal

import jwt
from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from pwdlib import PasswordHash
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import make_engine, session_factory
from app.errors import ApiError
from app.roster import install_roster
from app.content import install_content
from app.learning import install_learning
from app.materials import install_materials
from app.paper_submissions import install_paper_submissions
from app.knowledge import install_knowledge
from app.retrieval import install_retrieval
from app.generation import install_generation
from app.assistance import install_assistance
from app.scope import require, student_summary, teaching_scope
from app.models import (
    Account,
    AttemptLimit,
    AuthSession,
    Classroom,
    ParentChildBinding,
    StudentEnrollment,
    StudentProfile,
    TeachingAssignment,
    VerificationChallenge,
)

HASH = PasswordHash.recommended()
DUMMY_HASH = HASH.hash(secrets.token_urlsafe(20))
COOKIE = "chemai_session"


class PasswordLogin(BaseModel):
    role: Literal["teacher", "student"]
    identifier: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=6, max_length=256)


class PhoneRequest(BaseModel):
    phone: str = Field(pattern=r"^1[0-9]{10}$")


class CodeLogin(PhoneRequest):
    challenge_id: str = Field(min_length=1, max_length=128)
    code: str = Field(pattern=r"^[0-9]{6}$")


def create_app(settings: Settings | None = None, clock=None):
    settings = settings or Settings()
    engine = make_engine(settings.database_url)
    sessions = session_factory(engine)

    @asynccontextmanager
    async def lifespan(_app):
        # Do not silently create or replace an uninitialized/mismatched database.
        with engine.connect() as conn:
            revision = conn.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar()
            if revision != "0010_paper_submission":
                raise RuntimeError("数据库版本不匹配，请先运行初始化/迁移")
        yield
        engine.dispose()

    app = FastAPI(title="ChemAI Foundation", lifespan=lifespan)
    app.state.settings, app.state.sessions, app.state.engine = (
        settings,
        sessions,
        engine,
    )
    app.state.clock = clock or (lambda: int(time.time()))

    @app.exception_handler(ApiError)
    async def api_error(_, exc):
        body = {"code": exc.code, "message": exc.message}
        headers = {"Cache-Control": "no-store"}
        if exc.retry_after is not None:
            body["retry_after"] = exc.retry_after
            headers["Retry-After"] = str(exc.retry_after)
        return JSONResponse(body, status_code=exc.status, headers=headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_, exc):
        messages = {
            "identifier": "请输入有效账号",
            "password": "密码须为6—256个字符",
            "phone": "手机号须为以1开头的11位数字",
            "code": "验证码须为6位数字",
            "role": "登录入口无效",
            "challenge_id": "请重新获取验证码",
        }
        fields = {
            str(e["loc"][-1]): messages.get(str(e["loc"][-1]), "请检查输入格式")
            for e in exc.errors()
        }
        return JSONResponse(
            {
                "code": "INVALID_INPUT",
                "message": "请检查输入格式",
                "field_errors": fields,
            },
            status_code=422,
        )

    @app.middleware("http")
    async def protect_mutations(request, call_next):
        if request.url.path.startswith("/api/") and request.method not in (
            "GET",
            "HEAD",
            "OPTIONS",
        ):
            if request.headers.get("origin") not in settings.origins:
                return JSONResponse(
                    {"code": "INVALID_ORIGIN", "message": "请求来源不受信任"},
                    status_code=403,
                )
            if (
                request.headers.get("content-type", "").split(";")[0]
                != "application/json"
            ):
                return JSONResponse(
                    {"code": "JSON_REQUIRED", "message": "请使用JSON请求"},
                    status_code=415,
                )
        if request.method == "POST" and request.url.path.startswith(("/api/teacher/material", "/api/knowledge/", "/api/generation/", "/api/assistance/")):
            limit = 16 * 1024 if request.url.path.startswith(("/api/knowledge/", "/api/generation/", "/api/assistance/")) else 8 * 1024 * 1024
            body, total = bytearray(), 0
            async for chunk in request.stream():
                total += len(chunk)
                if total > limit:
                    return JSONResponse({"code": "BODY_TOO_LARGE", "message": "提交内容过大，请缩小后再试"}, status_code=413)
                body.extend(chunk)
            request._body = bytes(body)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def database():
        with sessions() as db:
            yield db

    DB = Annotated[Session, Depends(database)]

    def now():
        return int(app.state.clock())

    def current(request: Request, db: DB):
        token = request.cookies.get(COOKIE, "")
        try:
            payload = jwt.decode(
                token,
                settings.jwt_secret,
                algorithms=["HS256"],
                audience="browser",
                issuer="chemai-foundation",
                options={
                    "require": ["sub", "sid", "iat", "exp"],
                    "verify_exp": False,
                    "verify_iat": False,
                },
            )
            if (
                not isinstance(payload["exp"], int)
                or payload["exp"] <= now()
                or not isinstance(payload["iat"], int)
                or payload["iat"] > now()
            ):
                raise ValueError("expired/future")
            session = db.get(AuthSession, payload["sid"])
            account = db.get(Account, payload["sub"])
            if (
                not session
                or session.revoked
                or session.expires_at <= now()
                or session.account_id != payload["sub"]
                or not account
                or not account.active
            ):
                raise ValueError("inactive")
            return account
        except (jwt.InvalidTokenError, ValueError, TypeError, KeyError):
            raise ApiError(401, "UNAUTHENTICATED", "登录已失效，请重新登录")

    USER = Annotated[Account, Depends(current)]

    def identity(db, account):
        result = {
            "id": account.id,
            "role": account.role,
            "display_name": account.display_name,
        }
        if account.role == "student":
            student = db.get(StudentProfile, account.id)
            result["onboarding_completed"] = bool(
                student and student.onboarding_completed_at is not None
            )
        return result

    def count_attempt(db, category, identifier, request):
        # An immediate SQLite transaction serializes this short local mutation.
        for scope in (
            "account:" + identifier,
            "ip:" + (request.client.host if request.client else "unknown"),
        ):
            key = category + ":" + hashlib.sha256(scope.encode()).hexdigest()
            entry = db.get(AttemptLimit, key)
            if not entry:
                entry = AttemptLimit(key=key, count=0, window_start=now())
                db.add(entry)
            if now() - entry.window_start >= settings.attempt_window:
                entry.count, entry.window_start = 0, now()
            if entry.count >= settings.max_attempts:
                raise ApiError(
                    429,
                    "TOO_MANY_ATTEMPTS",
                    "尝试过于频繁，请稍后重试",
                    max(1, settings.attempt_window - (now() - entry.window_start)),
                )
            entry.count += 1
        db.flush()

    def start_session(db, account, response):
        sid = secrets.token_urlsafe(32)
        expires = now() + settings.session_seconds
        db.add(
            AuthSession(
                id=sid, account_id=account.id, expires_at=expires, revoked=False
            )
        )
        token = jwt.encode(
            {
                "sub": account.id,
                "sid": sid,
                "iat": now(),
                "exp": expires,
                "iss": "chemai-foundation",
                "aud": "browser",
            },
            settings.jwt_secret,
            algorithm="HS256",
        )
        response.set_cookie(
            COOKIE,
            token,
            httponly=True,
            secure=settings.mode != "local",
            samesite="strict",
            max_age=settings.session_seconds,
            path="/api",
        )
        return identity(db, account)

    def digest(challenge_id, phone, code):
        return hmac.new(
            settings.jwt_secret.encode(),
            f"{challenge_id}:{phone}:{code}".encode(),
            hashlib.sha256,
        ).hexdigest()

    @app.get("/api/health")
    def health():
        return {
            "status": "ok",
            "mode": settings.mode,
            "capabilities": {
                "ai": False,
                "ocr": False,
                "sms": False,
                "local_test_code": settings.local_codes,
            },
        }

    @app.post("/api/auth/login")
    def login(body: PasswordLogin, request: Request, response: Response, db: DB):
        identifier = body.identifier.strip()
        if body.role == "student" and (
            not identifier.isascii()
            or not identifier.isdigit()
            or not 4 <= len(identifier) <= 12
        ):
            raise ApiError(422, "INVALID_STUDENT_NUMBER", "学号须为4—12位数字")
        db.execute(text("BEGIN IMMEDIATE"))
        count_attempt(db, "password", identifier, request)
        account = db.scalar(select(Account).where(Account.identifier == identifier))
        valid = HASH.verify(
            body.password,
            account.password_hash if account and account.password_hash else DUMMY_HASH,
        )
        if not valid or not account or not account.active or account.role != body.role:
            db.commit()  # failed attempts must persist too
            raise ApiError(401, "INVALID_CREDENTIALS", "账号或密码不正确，请重新核对")
        result = start_session(db, account, response)
        db.commit()
        return result

    @app.post("/api/auth/parent/challenges")
    def prepare_code(body: PhoneRequest, request: Request, db: DB):
        if not settings.local_codes:
            raise ApiError(
                503, "CHANNEL_UNAVAILABLE", "短信通道尚未接入，本地测试验证码未开启"
            )
        db.execute(text("BEGIN IMMEDIATE"))
        count_attempt(db, "challenge", body.phone, request)
        account = db.scalar(
            select(Account).where(
                Account.identifier == body.phone,
                Account.role == "parent",
                Account.active.is_(True),
            )
        )
        if not account:
            db.commit()
            raise ApiError(
                400, "LOCAL_ACCOUNT_ONLY", "本地测试仅支持已初始化的测试家长标识"
            )
        latest = db.scalar(
            select(VerificationChallenge)
            .where(VerificationChallenge.phone == body.phone)
            .order_by(VerificationChallenge.created_at.desc())
        )
        if latest and now() - latest.created_at < settings.resend_seconds:
            db.commit()
            raise ApiError(
                429,
                "RESEND_COOLDOWN",
                "请稍后重新获取验证码",
                settings.resend_seconds - (now() - latest.created_at),
            )
        db.execute(
            update(VerificationChallenge)
            .where(VerificationChallenge.phone == body.phone)
            .values(consumed=True)
        )
        code, cid = f"{secrets.randbelow(1000000):06d}", secrets.token_urlsafe(24)
        db.add(
            VerificationChallenge(
                id=cid,
                phone=body.phone,
                digest=digest(cid, body.phone, code),
                created_at=now(),
                expires_at=now() + settings.otp_seconds,
                attempts=0,
                consumed=False,
            )
        )
        db.commit()
        return {
            "challenge_id": cid,
            "expires_at": now() + settings.otp_seconds,
            "retry_after": settings.resend_seconds,
            "local_test_code": code,
            "message": "本地测试验证码，未发送短信",
        }

    @app.post("/api/auth/parent/login")
    def parent_login(body: CodeLogin, request: Request, response: Response, db: DB):
        if not settings.local_codes:
            raise ApiError(
                503, "CHANNEL_UNAVAILABLE", "短信通道尚未接入，本地测试验证码未开启"
            )
        db.execute(text("BEGIN IMMEDIATE"))
        count_attempt(db, "otp", body.phone, request)
        challenge = db.get(VerificationChallenge, body.challenge_id)
        eligible = (
            challenge
            and challenge.phone == body.phone
            and not challenge.consumed
            and challenge.expires_at > now()
            and challenge.attempts < 5
        )
        correct = eligible and hmac.compare_digest(
            challenge.digest, digest(body.challenge_id, body.phone, body.code)
        )
        if not correct:
            if challenge and eligible:
                challenge.attempts += 1
            db.commit()
            raise ApiError(
                401, "INVALID_CODE", "验证码错误、已失效或已使用，请核对或重新获取"
            )
        account = db.scalar(
            select(Account).where(
                Account.identifier == body.phone,
                Account.role == "parent",
                Account.active.is_(True),
            )
        )
        if not account:
            db.commit()
            raise ApiError(401, "INVALID_CODE", "当前身份不可用，请重新核对")
        updated = db.execute(
            update(VerificationChallenge)
            .where(
                VerificationChallenge.id == challenge.id,
                VerificationChallenge.consumed.is_(False),
                VerificationChallenge.attempts < 5,
                VerificationChallenge.expires_at > now(),
            )
            .values(consumed=True)
        )
        if updated.rowcount != 1:
            raise ApiError(401, "INVALID_CODE", "验证码已被使用，请重新获取")
        result = start_session(db, account, response)
        db.commit()
        return result

    @app.get("/api/auth/me")
    def me(account: USER, db: DB):
        return identity(db, account)

    @app.post("/api/auth/logout", status_code=204)
    def logout(request: Request, db: DB):
        try:
            payload = jwt.decode(
                request.cookies.get(COOKIE, ""),
                settings.jwt_secret,
                algorithms=["HS256"],
                audience="browser",
                issuer="chemai-foundation",
                options={"verify_exp": False},
            )
            db.execute(
                update(AuthSession)
                .where(
                    AuthSession.id == payload.get("sid"),
                    AuthSession.account_id == payload.get("sub"),
                )
                .values(revoked=True)
            )
            db.commit()
        except (jwt.InvalidTokenError, TypeError):
            pass
        response = Response(status_code=204)
        response.delete_cookie(
            COOKIE,
            path="/api",
            httponly=True,
            samesite="strict",
            secure=settings.mode != "local",
        )
        return response

    @app.post("/api/student/onboarding/complete")
    def complete_guide(account: USER, db: DB):
        require(account, "student")
        db.execute(
            update(StudentProfile)
            .where(
                StudentProfile.account_id == account.id,
                StudentProfile.onboarding_completed_at.is_(None),
            )
            .values(onboarding_completed_at=now())
        )
        db.commit()
        return identity(db, account)

    @app.get("/api/student/profile")
    def own_profile(request: Request, account: USER, db: DB):
        require(account, "student")
        if request.query_params.get("student_id", account.id) != account.id:
            raise ApiError(404, "NOT_FOUND", "没有可访问的学生记录")
        classes = db.scalars(select(Classroom).join(StudentEnrollment, StudentEnrollment.class_id == Classroom.id).where(StudentEnrollment.student_id == account.id, StudentEnrollment.active.is_(True)).order_by(Classroom.name, Classroom.id)).all()
        return {**student_summary(db, account.id), "student_number": account.identifier, "classes": [{"id": row.id, "name": row.name} for row in classes]}

    @app.get("/api/teacher/students")
    def teacher_students(account: USER, db: DB):
        require(account, "teacher")
        ids = db.scalars(teaching_scope(db, account.id)).unique().all()
        return {
            "items": [
                student_summary(db, sid) for sid in ids if db.get(Account, sid).active
            ]
        }

    @app.get("/api/teacher/students/{student_id}/profile")
    def teacher_profile(student_id: str, account: USER, db: DB):
        require(account, "teacher")
        if student_id not in db.scalars(teaching_scope(db, account.id)).all():
            raise ApiError(404, "NOT_FOUND", "没有可访问的学生记录")
        return student_summary(db, student_id)

    def bound_ids(db, pid):
        return db.scalars(
            select(ParentChildBinding.student_id).where(
                ParentChildBinding.parent_id == pid, ParentChildBinding.active.is_(True)
            )
        ).all()

    @app.get("/api/parent/children")
    def parent_children(account: USER, db: DB):
        require(account, "parent")
        return {
            "items": [
                student_summary(db, sid)
                for sid in bound_ids(db, account.id)
                if db.get(Account, sid).active
            ]
        }

    @app.get("/api/parent/children/{student_id}/summary")
    def parent_summary(student_id: str, account: USER, db: DB):
        require(account, "parent")
        if student_id not in bound_ids(db, account.id):
            raise ApiError(404, "NOT_FOUND", "没有可访问的学生记录")
        return student_summary(db, student_id)

    install_roster(app, database, current, now)
    install_content(app, database, current, now)
    install_learning(app, database, current, now)
    install_materials(app, database, current, now)
    install_paper_submissions(app, database, current, now)
    install_knowledge(app, database, current)
    install_retrieval(app, database, current, now)
    install_generation(app, database, current, now)
    install_assistance(app, database, current, now)
    return app
