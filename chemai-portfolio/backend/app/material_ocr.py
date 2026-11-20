"""Explicit per-document OCR consent. Preview/reads never contact the provider."""

import json
import time
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import Depends, Request
from pydantic import Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.ai_budget import allocated as project_allocated
from app.ai_services import AIGateway, AISettings, ProviderError, readiness
from app.content import Operation
from app.content_seed import dump
from app.errors import ApiError
from app.material_models import (
    MaterialCorrection,
    MaterialFile,
    MaterialJob,
    MaterialOCRCall,
    MaterialOCRRun,
    MaterialPage,
)
from app.material_processing import (
    digest,
    recover_jobs,
    run_job,
    storage,
    uid,
    valid_owner,
)
from app.models import Account
from app.scope import require

# Verified against https://cloud.baidu.com/product-price/ocr.html on 2026-11-06.
# Worst first-tier public per-page prices; never assume a free resource applies.
RATES = {"accurate_basic": 30_000, "handwriting": 10_000}
FEE_SOURCE = "https://cloud.baidu.com/product-price/ocr.html"
POLICY_VERSION = "baidu-20261106"


class OCRPlan(Operation):
    expected_file_version: int = Field(ge=1)
    page_ids: list[str] = Field(min_length=1, max_length=10)
    mode: Literal["accurate_basic", "handwriting"]


class OCRConfirm(Operation):
    scope_digest: str = Field(min_length=64, max_length=64)
    accept_external_upload_and_limit: Literal[True]
    acknowledge_unknown_previous: bool = False


def policy(settings, now):
    try:
        raw = (settings.state_dir / "material-ocr-policy.json").read_bytes()
        p = json.loads(raw)
        if (
            p["enabled"] is not True
            or p["pricing_version"] != POLICY_VERSION
            or type(p["ceiling_micro_cny"]) is not int
            or not 1 <= p["ceiling_micro_cny"] <= 1_000_000
            or type(p["valid_until"]) is not int
            or p["valid_until"] <= now
        ):
            raise ValueError()
        return p, digest(raw)
    except (OSError, KeyError, ValueError, TypeError):
        raise ApiError(
            409, "OCR_POLICY_DISABLED", "云识别尚未开放或价格核对已过期，可先手动校正"
        ) from None


def micro_cny(value):
    return format(Decimal(value) / Decimal(1_000_000), ".6f")


def page_image(settings, file, page, for_ocr=True):
    path = (
        storage(settings, file.id)
        if file.media_type.startswith("image/")
        else storage(settings, page.id, ".png")
    )
    data = path.read_bytes()
    if digest(data) != page.image_digest or (
        for_ocr and not 1 <= len(data) <= 3_000_000
    ):
        raise ApiError(
            409,
            "OCR_IMAGE_UNAVAILABLE",
            "页面预览已变化或超过OCR的3MB上限，请重新核对文件",
        )
    return data


class DurablePermit:
    """Reserve in SQLite before each HTTP. Unknown reservations are never refunded."""

    def __init__(self, app, run_id, now, current, request):
        self.app, self.run_id, self.now = app, run_id, now
        self.current, self.request = current, request
        self.sequence, self.page_no = 0, None
        with app.state.sessions() as db:
            row = db.get(MaterialOCRRun, run_id)
            self.max_cost_cny = Decimal(row.max_cost_micro) / 1_000_000

    def valid(self, db):
        try:
            p, signature = policy(self.app.state.settings, self.now())
            row = db.get(MaterialOCRRun, self.run_id)
            file = db.get(MaterialFile, row.file_id)
            user = self.current(self.request, db)
            require(user, "teacher")
            return bool(
                row.approved_at is not None
                and row.expires_at > self.now()
                and row.owner_id == user.id
                and row.policy_digest == signature
                and row.state in ("authorized", "running")
                and file.latest_job_id == row.job_id
                and file.version == row.input_version + 1
                and valid_owner(db, file)
                and file.digest == json.loads(row.scope_json)["file_digest"]
                and project_allocated(db) <= p["ceiling_micro_cny"]
            )
        except (ApiError, AttributeError, KeyError, ValueError, TypeError):
            return False

    def reserve(self, kind):
        with self.app.state.sessions.begin() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            if not self.valid(db):
                raise ProviderError("OCR_ALLOWANCE_CHANGED")
            row = db.get(MaterialOCRRun, self.run_id)
            scope = json.loads(row.scope_json)
            calls = list(
                db.scalars(
                    select(MaterialOCRCall).where(MaterialOCRCall.run_id == row.id)
                )
            )
            cost = 0 if kind == "baidu_auth" else RATES[scope["mode"]]
            page_no = None if kind == "baidu_auth" else self.page_no
            if (
                kind not in ("baidu_auth", "baidu_ocr")
                or len(calls) >= row.max_requests
                or sum(c.reserved_micro for c in calls) + cost > row.max_cost_micro
                or (
                    kind == "baidu_ocr"
                    and page_no not in [x["page_no"] for x in scope["pages"]]
                )
                or any(c.kind == kind and c.page_no == page_no for c in calls)
            ):
                raise ProviderError("OCR_LIMIT_REACHED")
            self.sequence = len(calls) + 1
            db.add(
                MaterialOCRCall(
                    run_id=row.id,
                    sequence=self.sequence,
                    kind=kind,
                    page_no=page_no,
                    reserved_micro=cost,
                    state="unknown",
                    http_status=None,
                    elapsed_ms=None,
                )
            )
            row.state = "running"

    def finish(self, state, status, elapsed_ms):
        with self.app.state.sessions.begin() as db:
            call = db.get(MaterialOCRCall, (self.run_id, self.sequence))
            call.state, call.http_status, call.elapsed_ms = state, status, elapsed_ms


class AuditedOCRGateway(AIGateway):
    def is_current(self, db):
        return self.permit.valid(db)

    def bind_page(self, page_id, image):
        with self.permit.app.state.sessions() as db:
            page = db.get(MaterialPage, page_id)
            row = db.get(MaterialOCRRun, self.permit.run_id)
            scope = json.loads(row.scope_json)
            if (
                not page
                or page.job_id != row.job_id
                or not any(
                    x["page_no"] == page.page_no and x["image_digest"] == digest(image)
                    for x in scope["pages"]
                )
            ):
                raise ProviderError("OCR_INPUT_CHANGED")
            self.permit.page_no = page.page_no

    def _send(self, kind, url, **kwargs):
        before, started = self.permit.sequence, time.monotonic()
        try:
            result = super()._send(kind, url, **kwargs)
        except ProviderError as exc:
            if self.permit.sequence != before:
                self.permit.finish(
                    "unknown" if exc.unknown else "failed",
                    exc.status,
                    int((time.monotonic() - started) * 1000),
                )
            raise
        else:
            self.permit.finish(
                "responded", 200, int((time.monotonic() - started) * 1000)
            )
            return result


def install_material_ocr(
    app, database, current, now, owned, write, version, record, replay, create_job
):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]
    app.state.material_ai_settings = AISettings()
    app.state.material_ocr_transport = (
        None  # Tests inject MockTransport; no browser override.
    )

    def cancel_unstarted(identifier):
        with app.state.sessions.begin() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            row = db.get(MaterialOCRRun, identifier)
            job = db.get(MaterialJob, row.job_id) if row and row.job_id else None
            if job and job.state == "queued" and not job.external_started:
                row.state, job.state, job.error_code = (
                    "cancelled",
                    "cancelled",
                    "OCR_ALLOWANCE_CHANGED",
                )
                for page in db.scalars(
                    select(MaterialPage).where(
                        MaterialPage.job_id == job.id, MaterialPage.state == "pending"
                    )
                ):
                    page.state, page.error_code = "waiting_ocr", "NOT_SENT"

    def view(db, row):
        job = db.get(MaterialJob, row.job_id) if row.job_id else None
        return {
            "id": row.id,
            "file_id": row.file_id,
            "input_version": row.input_version,
            "job_id": row.job_id,
            "state": job.state if job else row.state,
            "scope_digest": row.scope_digest,
            "scope": json.loads(row.scope_json),
            "expires_at": row.expires_at,
            "approved": row.approved_at is not None,
            "max_requests": row.max_requests,
            "max_cost_cny": micro_cny(row.max_cost_micro),
            "error_code": job.error_code if job else None,
            "calls": [
                {
                    "sequence": c.sequence,
                    "kind": c.kind,
                    "page_no": c.page_no,
                    "state": c.state,
                    "http_status": c.http_status,
                    "elapsed_ms": c.elapsed_ms,
                    "reserved_cny": micro_cny(c.reserved_micro),
                }
                for c in db.scalars(
                    select(MaterialOCRCall)
                    .where(MaterialOCRCall.run_id == row.id)
                    .order_by(MaterialOCRCall.sequence)
                )
            ],
        }

    def owned_run(db, identifier, user):
        row = db.get(MaterialOCRRun, identifier)
        if not row or row.owner_id != user.id:
            raise ApiError(404, "OCR_RUN_NOT_FOUND", "没有可访问的识别记录")
        owned(db, row.file_id, user)
        return row

    @app.get("/api/teacher/materials/{identifier}/ocr")
    def history(identifier: str, user: USER, db: DB):
        owned(db, identifier, user)
        try:
            p, _ = policy(app.state.settings, now())
            check = readiness(app.state.material_ai_settings)["checks"]["baidu_ocr"]
            available = check["credentials_present"] and check["configuration_valid"]
            allocated = project_allocated(db)
            ceiling = max(0, p["ceiling_micro_cny"] - allocated)
            reason = "" if available else "OCR凭据尚未配置完整"
        except ApiError as exc:
            available, ceiling, reason = False, 0, exc.message
        return {
            "available": available,
            "reason": reason,
            "remaining_reservation_cny": micro_cny(ceiling),
            "items": [
                view(db, r)
                for r in db.scalars(
                    select(MaterialOCRRun)
                    .where(MaterialOCRRun.file_id == identifier)
                    .order_by(
                        MaterialOCRRun.created_at.desc(), MaterialOCRRun.id.desc()
                    )
                    .limit(30)
                )
            ],
        }

    @app.post("/api/teacher/materials/{identifier}/ocr-plans")
    def plan(identifier: str, body: OCRPlan, request: Request, user: USER, db: DB):
        user = write(db, request)
        file = owned(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "ocr-plan:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        p, signature = policy(app.state.settings, now())
        version(file, body.expected_file_version)
        check = readiness(app.state.material_ai_settings)["checks"]["baidu_ocr"]
        if not (check["credentials_present"] and check["configuration_valid"]):
            raise ApiError(409, "OCR_CONFIGURATION_MISSING", "OCR凭据尚未配置完整")
        job = db.get(MaterialJob, file.latest_job_id)
        if (
            not job
            or job.state in ("queued", "running")
            or len(set(body.page_ids)) != len(body.page_ids)
        ):
            raise ApiError(
                409, "OCR_SOURCE_NOT_READY", "请先完成本地提取，并选择未识别页面"
            )
        pages = []
        try:
            if digest(storage(app.state.settings, file.id).read_bytes()) != file.digest:
                raise OSError()
            for pid in body.page_ids:
                page = db.get(MaterialPage, pid)
                if (
                    not page
                    or page.job_id != job.id
                    or page.state not in ("waiting_ocr", "failed", "unknown")
                    or page.original_text
                    or page.engine.startswith("baidu_")
                ):
                    raise ApiError(
                        409,
                        "OCR_PAGE_ALREADY_RECOGNIZED",
                        "仅可选择当前版本尚无识别结果的页面，已有原始结果不覆盖",
                    )
                image = page_image(app.state.settings, file, page)
                pages.append(
                    {
                        "page_no": page.page_no,
                        "image_digest": digest(image),
                        "bytes": len(image),
                        "previous_unknown": page.state == "unknown",
                    }
                )
        except OSError:
            raise ApiError(
                409, "OCR_IMAGE_UNAVAILABLE", "请先重新提取原图预览"
            ) from None
        pages.sort(key=lambda x: x["page_no"])
        cost = RATES[body.mode] * len(pages)
        allocated = project_allocated(db)
        if allocated + cost > p["ceiling_micro_cny"]:
            raise ApiError(
                409,
                "OCR_BUDGET_EXHAUSTED",
                "本项目识别额度不足，未发起调用；可先手动校正",
            )
        scope = {
            "filename": file.name,
            "purpose": file.purpose,
            "file_digest": file.digest,
            "input_version": file.version,
            "source_job_id": job.id,
            "mode": body.mode,
            "pages": pages,
            "max_requests": len(pages) + 1,
            "max_cost_cny": micro_cny(cost),
            "fee_source": FEE_SOURCE,
            "pricing_version": POLICY_VERSION,
            "destination": "百度智能云OCR",
            "no_automatic_retry": True,
        }
        row = MaterialOCRRun(
            id=uid(),
            owner_id=user.id,
            file_id=file.id,
            input_version=file.version,
            job_id=None,
            scope_json=dump(scope),
            scope_digest=digest(dump(scope).encode()),
            policy_digest=signature,
            state="planned",
            max_cost_micro=cost,
            max_requests=len(pages) + 1,
            created_at=now(),
            expires_at=now() + 900,
            approved_at=None,
        )
        db.add(row)
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {"file_id": file.id, "ocr_run_id": row.id},
        )

    @app.get("/api/teacher/material-ocr-runs/{identifier}")
    def detail(identifier: str, user: USER, db: DB):
        owned_run(db, identifier, user)
        db.rollback()
        recover_jobs(app.state.sessions, now)
        return view(db, owned_run(db, identifier, user))

    @app.post("/api/teacher/material-ocr-runs/{identifier}/confirm")
    def confirm(
        identifier: str, body: OCRConfirm, request: Request, user: USER, db: DB
    ):
        user = write(db, request)
        row = owned_run(db, identifier, user)
        old, fingerprint = replay(
            db, user, body.request_key, "ocr-confirm:" + identifier, body.model_dump()
        )
        if old is not None:
            return old
        file = owned(db, row.file_id, user)
        p, signature = policy(app.state.settings, now())
        if (
            row.scope_digest != body.scope_digest
            or row.policy_digest != signature
            or row.expires_at <= now()
        ):
            raise ApiError(
                409, "OCR_PLAN_EXPIRED", "识别范围或价格核对已变化，请重新预览"
            )
        if row.approved_at is not None:
            raise ApiError(
                409, "OCR_ALREADY_CONFIRMED", "这次识别已确认，请查询已有任务"
            )
        version(file, row.input_version)
        scope = json.loads(row.scope_json)
        if file.latest_job_id != scope["source_job_id"]:
            raise ApiError(409, "OCR_INPUT_CHANGED", "资料处理版本已变化，请重新预览")
        if (
            any(x["previous_unknown"] for x in scope["pages"])
            and not body.acknowledge_unknown_previous
        ):
            raise ApiError(
                409,
                "OCR_PREVIOUS_UNKNOWN",
                "上一次可能已产生费用；需明确确认后才能新建识别",
            )
        allocated = project_allocated(db)
        if allocated + row.max_cost_micro > p["ceiling_micro_cny"]:
            raise ApiError(409, "OCR_BUDGET_EXHAUSTED", "项目额度不足，未确认或调用")
        old_pages = list(
            db.scalars(
                select(MaterialPage).where(MaterialPage.job_id == file.latest_job_id)
            )
        )
        targets = {x["page_no"]: x for x in scope["pages"]}
        for page in old_pages:
            if (
                page.page_no in targets
                and digest(page_image(app.state.settings, file, page))
                != targets[page.page_no]["image_digest"]
            ):
                raise ApiError(409, "OCR_INPUT_CHANGED", "页面原图已变化，请重新预览")
        file.version += 1
        job = create_job(db, file, "cloud_ocr")
        db.flush()
        new_pages = {
            x.page_no: x
            for x in db.scalars(
                select(MaterialPage).where(MaterialPage.job_id == job.id)
            )
        }
        for old_page in old_pages:
            page = new_pages[old_page.page_no]
            page.state = "pending" if page.page_no in targets else old_page.state
            page.engine, page.original_text, page.provenance_json, page.image_digest = (
                old_page.engine,
                old_page.original_text,
                old_page.provenance_json,
                old_page.image_digest,
            )
            page.error_code = None if page.page_no in targets else old_page.error_code
            # Preserve manual text in this generation as well as the original history.
            for correction in db.scalars(
                select(MaterialCorrection).where(
                    MaterialCorrection.page_id == old_page.id
                )
            ):
                db.add(
                    MaterialCorrection(
                        page_id=page.id,
                        version=correction.version,
                        content=correction.content,
                        created_by=correction.created_by,
                        created_at=correction.created_at,
                    )
                )
            if file.media_type == "application/pdf" and old_page.image_digest:
                storage(app.state.settings, page.id, ".png").write_bytes(
                    page_image(app.state.settings, file, old_page, for_ocr=False)
                )
        row.approved_at, row.job_id, row.state, row.expires_at = (
            now(),
            job.id,
            "authorized",
            now() + 900,
        )
        return record(
            db,
            user,
            body.request_key,
            fingerprint,
            {"file_id": file.id, "job_id": job.id, "ocr_run_id": row.id},
        )

    @app.post("/api/teacher/material-ocr-runs/{identifier}/process")
    def process(identifier: str, request: Request, user: USER, db: DB):
        row = owned_run(db, identifier, user)
        if row.approved_at is None or not row.job_id:
            raise ApiError(
                409, "OCR_NOT_CONFIRMED", "请先确认这份文件的识别范围及费用上限"
            )
        scope, job_id, file_id = json.loads(row.scope_json), row.job_id, row.file_id
        permit = DurablePermit(app, row.id, now, current, request)
        if not permit.valid(db):
            db.rollback()
            cancel_unstarted(identifier)
            raise ApiError(
                409,
                "OCR_ALLOWANCE_CHANGED",
                "识别许可已过期或资料/权限已变化，请查询记录",
            )
        selected = {
            x.id
            for x in db.scalars(
                select(MaterialPage).where(MaterialPage.job_id == job_id)
            )
            if x.page_no in {p["page_no"] for p in scope["pages"]}
        }
        db.rollback()
        # This dedicated setting copy is bound to one confirmed run, not a global switch.
        settings = app.state.material_ai_settings.model_copy(
            update={
                "external_calls_enabled": True,
                "test_budget_cny": permit.max_cost_cny,
            }
        )
        gateway = AuditedOCRGateway(
            settings, permit=permit, transport=app.state.material_ocr_transport
        )
        run_job(
            app.state.settings,
            app.state.sessions,
            job_id,
            now,
            gateway=gateway,
            approval_digest=scope["file_digest"],
            approval_version=scope["input_version"] + 1,
            cloud_page_ids=selected,
            ocr_mode=scope["mode"],
        )
        with app.state.sessions.begin() as update_db:
            run = update_db.get(MaterialOCRRun, identifier)
            job = update_db.get(MaterialJob, job_id)
            run.state = job.state
        db.expire_all()
        user = current(request, db)
        owned(db, file_id, user)
        return view(db, owned_run(db, identifier, user))
