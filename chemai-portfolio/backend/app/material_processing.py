"""Bounded local extraction and leased jobs; cloud work requires a bound permit."""

import hashlib
import io
import json
import uuid
import warnings
from pathlib import Path

import pymupdf
from PIL import Image
from sqlalchemy import select, text

from app.ai_services import ProviderError
from app.errors import ApiError
from app.material_models import MaterialFile, MaterialJob, MaterialPage
from app.models import Account

MAX_BYTES = 5 * 1024 * 1024
MAX_PAGES = 10
MAX_PIXELS = 20_000_000
MAX_TEXT = 100_000


def uid():
    return uuid.uuid4().hex


def digest(data):
    return hashlib.sha256(data).hexdigest()


def storage(settings, identifier, suffix=".blob"):
    if len(identifier) != 32 or any(x not in "0123456789abcdef" for x in identifier):
        raise ApiError(404, "MATERIAL_NOT_FOUND", "没有可访问的资料")
    directory = (settings.state_dir / "materials").resolve()
    if directory.parent != settings.state_dir.resolve():
        raise ApiError(409, "STORAGE_INVALID", "私有资料目录位置异常")
    directory.mkdir(parents=True, exist_ok=True)
    path = (directory / (identifier + suffix)).resolve()
    if path.parent != directory:
        raise ApiError(404, "MATERIAL_NOT_FOUND", "没有可访问的资料")
    return path


def validate_file(data, name):
    if not data or len(data) > MAX_BYTES:
        raise ApiError(422, "FILE_SIZE", "文件须为1字节至5MiB")
    suffix = Path(name).suffix.lower()
    try:
        if suffix == ".pdf" and data.startswith(b"%PDF-"):
            with pymupdf.open(stream=data, filetype="pdf") as doc:
                if doc.needs_pass or not 1 <= doc.page_count <= MAX_PAGES:
                    raise ValueError()
                for page in doc:
                    if (
                        not 1
                        <= page.rect.width * page.rect.height * (120 / 72) ** 2
                        <= MAX_PIXELS
                    ):
                        raise ValueError()
                return "application/pdf", doc.page_count
        if suffix not in (".png", ".jpg", ".jpeg"):
            raise ValueError()
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                expected = "PNG" if suffix == ".png" else "JPEG"
                if image.format != expected or image.width * image.height > MAX_PIXELS:
                    raise ValueError()
                image.verify()
            with Image.open(io.BytesIO(data)) as image:
                image.load()
        return ("image/png" if suffix == ".png" else "image/jpeg"), 1
    except (
        OSError,
        ValueError,
        RuntimeError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise ApiError(
            422,
            "FILE_INVALID",
            "文件内容与格式不符，或超过10页/图片尺寸上限；不支持加密PDF",
        ) from None


def approved_cache(state_dir):
    """Only allowlisted course results, explicitly requested by hash; no inference."""
    cache = {}
    directory = state_dir / "ai-probes"
    try:
        first = json.loads(
            (directory / "baidu-fixed-probe-20261106-01.json").read_text(
                encoding="utf-8"
            )
        )
        if first["state"] == "completed_connectivity_not_full_evaluation":
            cache[first["sample"]["source_sha256"]] = {
                "text": first["results"]["accurate_basic"]["text"],
                "source_record": first["id"],
                "interface": "accurate_basic",
            }
    except (OSError, KeyError, ValueError, TypeError):
        pass
    try:
        run = json.loads(
            (directory / "pilot-quality-v1-20261106-01.json").read_text(
                encoding="utf-8"
            )
        )
        from app.config import ROOT

        plan = json.loads(
            (
                ROOT.parent / ".scratch/chemai-portfolio/ai-pilot-quality-plan-v1.json"
            ).read_text(encoding="utf-8")
        )
        signature = plan.pop("scope_sha256")
        valid = digest(json.dumps(plan, ensure_ascii=False, sort_keys=True).encode())
        if (
            run["state"] == "completed_provider_runs_pending_content_review"
            and signature
            == valid
            == run["scope_sha256"]
            == "1233c951f25426c924ac9e660e9842b78abd7e1582520ea5a5f0ecd1653bc099"
        ):
            for item in plan["ocr"]["items"]:
                cache[item["source_sha256"]] = {
                    "text": run["results"][
                        Path(item["source_path"]).stem + "_accurate_basic"
                    ]["text"],
                    "source_record": run["id"],
                    "interface": "accurate_basic",
                }
    except (OSError, KeyError, ValueError, TypeError):
        pass
    return {
        k: v
        for k, v in cache.items()
        if isinstance(v["text"], str) and len(v["text"]) <= MAX_TEXT
    }


def valid_owner(db, file):
    account = db.get(Account, file.owner_id)
    if not (file.active and account and account.active and account.role == "teacher"):
        return False
    if file.purpose == "answer_sheet":
        from app.content_models import PublishedTask, StudentAssignment
        from app.material_models import SheetMapping
        from app.models import StudentEnrollment
        from app.scope import require_class

        for mapping in db.scalars(
            select(SheetMapping).where(SheetMapping.file_id == file.id)
        ):
            task = db.get(PublishedTask, mapping.task_id)
            student = db.get(Account, mapping.student_id)
            enrollment = (
                db.get(StudentEnrollment, (mapping.student_id, task.class_id))
                if task
                else None
            )
            if (
                not task
                or task.owner_id != file.owner_id
                or not student
                or not student.active
                or not enrollment
                or not enrollment.active
                or not db.get(StudentAssignment, (task.id, mapping.student_id))
            ):
                return False
            try:
                require_class(db, file.owner_id, task.class_id)
            except ApiError:
                return False
    return True


def recover_jobs(sessions, clock):
    with sessions.begin() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        for job in db.scalars(
            select(MaterialJob).where(
                MaterialJob.state == "running", MaterialJob.lease_until <= clock()
            )
        ):
            file = db.get(MaterialFile, job.file_id)
            if not valid_owner(db, file) or file.version != job.input_version:
                job.state = "cancelled" if not valid_owner(db, file) else "stale"
            else:
                job.state = "unknown" if job.external_started else "queued"
            job.error_code = (
                "INTERRUPTED_UNKNOWN" if job.external_started else "LOCAL_INTERRUPTED"
            )
            job.lease_token = None
            for page in db.scalars(
                select(MaterialPage).where(
                    MaterialPage.job_id == job.id, MaterialPage.state == "processing"
                )
            ):
                page.state = "unknown" if job.external_started else "pending"


def run_job(
    settings,
    sessions,
    job_id,
    clock,
    cache=None,
    gateway=None,
    approval_digest=None,
    approval_version=None,
    cloud_page_ids=None,
    ocr_mode="accurate_basic",
):
    """API passes no gateway. Explicit operators must bind a permit to this input."""
    recover_jobs(sessions, clock)
    token = uid()
    with sessions.begin() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        job = db.get(MaterialJob, job_id)
        if not job or job.state != "queued":
            return
        file = db.get(MaterialFile, job.file_id)
        if not valid_owner(db, file) or file.version != job.input_version:
            job.state = "cancelled" if not valid_owner(db, file) else "stale"
            return
        if gateway is not None and (
            approval_digest != file.digest or approval_version != file.version
        ):
            raise ProviderError("JOB_ALLOWANCE_SCOPE_MISMATCH")
        job.state, job.lease_token, job.lease_until = "running", token, clock() + 600
        file_id, version, media_type, source_digest, kind = (
            file.id,
            file.version,
            file.media_type,
            file.digest,
            job.kind,
        )
        pages = [
            (p.id, p.page_no, p.state)
            for p in db.scalars(
                select(MaterialPage)
                .where(MaterialPage.job_id == job_id)
                .order_by(MaterialPage.page_no)
            )
        ]

    def live(db):
        job = db.get(MaterialJob, job_id)
        file = db.get(MaterialFile, file_id)
        if job.state != "running" or job.lease_token != token:
            return False
        if not valid_owner(db, file) or file.version != version:
            job.state = "cancelled" if not valid_owner(db, file) else "stale"
            for page in db.scalars(
                select(MaterialPage).where(
                    MaterialPage.job_id == job_id, MaterialPage.state == "processing"
                )
            ):
                page.state = job.state
            return False
        if (
            gateway is not None
            and hasattr(gateway, "is_current")
            and not gateway.is_current(db)
        ):
            job.state, job.lease_token = "cancelled", None
            for page in db.scalars(
                select(MaterialPage).where(
                    MaterialPage.job_id == job_id, MaterialPage.state == "processing"
                )
            ):
                page.state, page.error_code = "cancelled", "OCR_PERMISSION_CHANGED"
            return False
        if job.lease_until <= clock():
            job.state = "unknown" if job.external_started else "queued"
            job.lease_token = None
            for page in db.scalars(
                select(MaterialPage).where(
                    MaterialPage.job_id == job_id, MaterialPage.state == "processing"
                )
            ):
                page.state = "unknown" if job.external_started else "pending"
            return False
        return True

    document = None
    try:
        data = storage(settings, file_id).read_bytes()
        if digest(data) != source_digest:
            raise ProviderError("SOURCE_CHANGED")
        if media_type == "application/pdf":
            document = pymupdf.open(stream=data, filetype="pdf")
        for pid, number, state in pages:
            if state == "ready":
                continue
            if cloud_page_ids is not None and pid not in cloud_page_ids:
                continue
            with sessions.begin() as db:
                db.execute(text("BEGIN IMMEDIATE"))
                if not live(db):
                    return
                db.get(MaterialPage, pid).state = "processing"
            try:
                extracted = ""
                image = data
                if document is not None:
                    pdf_page = document[number - 1]
                    extracted = pdf_page.get_text(sort=True)
                    image = pdf_page.get_pixmap(dpi=120, alpha=False).tobytes("png")
                    storage(settings, pid, ".png").write_bytes(image)
                if len(extracted) > MAX_TEXT:
                    raise ValueError("PAGE_TEXT_LIMIT")
                engine, status = "pdf_text", "ready"
                provenance = {
                    "input_digest": source_digest,
                    "input_version": version,
                    "new_cloud_request": False,
                }
                if not extracted.strip():
                    if kind == "reuse_ocr":
                        item = (cache or {}).get(source_digest)
                        if document is not None or item is None:
                            raise ProviderError("APPROVED_RESULT_NOT_AVAILABLE")
                        extracted, engine = item["text"], "baidu_accurate_basic_reused"
                        provenance.update(
                            {
                                "source_record": item["source_record"],
                                "interface": item["interface"],
                                "reused": True,
                            }
                        )
                    elif gateway is not None:
                        with sessions.begin() as db:
                            db.execute(text("BEGIN IMMEDIATE"))
                            if not live(db):
                                return
                            db.get(MaterialJob, job_id).external_started = True
                        if hasattr(gateway, "bind_page"):
                            gateway.bind_page(pid, image)
                        output = gateway.ocr(image, ocr_mode)
                        extracted, engine = output["text"], "baidu_" + ocr_mode
                        if not isinstance(extracted, str) or len(extracted) > MAX_TEXT:
                            raise ProviderError("OCR_TEXT_LIMIT")
                        provenance.update(
                            {
                                "new_cloud_request": True,
                                "interface": output["interface"],
                                "usage": output["usage"],
                            }
                        )
                    else:
                        engine, status = "not_recognized", "waiting_ocr"
                with sessions.begin() as db:
                    db.execute(text("BEGIN IMMEDIATE"))
                    if not live(db):
                        return
                    page = db.get(MaterialPage, pid)
                    page.original_text, page.state, page.engine = (
                        extracted,
                        status,
                        engine,
                    )
                    page.provenance_json, page.image_digest = (
                        json.dumps(provenance, ensure_ascii=False),
                        digest(image),
                    )
            except (ValueError, RuntimeError):
                with sessions.begin() as db:
                    db.execute(text("BEGIN IMMEDIATE"))
                    if not live(db):
                        return
                    page = db.get(MaterialPage, pid)
                    page.state, page.error_code = "failed", "PAGE_EXTRACTION_FAILED"
        with sessions.begin() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            if not live(db):
                return
            job = db.get(MaterialJob, job_id)
            states = db.scalars(
                select(MaterialPage.state).where(MaterialPage.job_id == job_id)
            ).all()
            job.state = (
                "succeeded"
                if all(x == "ready" for x in states)
                else (
                    "partial"
                    if "ready" in states
                    else "waiting_ocr"
                    if "waiting_ocr" in states
                    else "failed"
                )
            )
            job.finished_at, job.lease_token = clock(), None
    except (ProviderError, OSError, RuntimeError, ValueError) as exc:
        with sessions.begin() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            if live(db):
                job = db.get(MaterialJob, job_id)
                unknown = isinstance(exc, ProviderError) and exc.unknown
                job.state = "unknown" if unknown else "failed"
                job.error_code = (
                    exc.code if isinstance(exc, ProviderError) else "SOURCE_UNREADABLE"
                )
                job.finished_at, job.lease_token = clock(), None
                for page in db.scalars(
                    select(MaterialPage).where(
                        MaterialPage.job_id == job_id,
                        MaterialPage.state == "processing",
                    )
                ):
                    page.state, page.error_code = job.state, job.error_code
                for page in db.scalars(
                    select(MaterialPage).where(
                        MaterialPage.job_id == job_id, MaterialPage.state == "pending"
                    )
                ):
                    page.state, page.error_code = "waiting_ocr", "NOT_SENT"
    finally:
        if document is not None:
            document.close()
