"""Default: local checks only. Explicit execution needs a scoped allowance file."""

import argparse
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time

from app.ai_services import AISettings, AIGateway, CallPermit, ProviderError, readiness
from app.config import ROOT

REFERENCE = ROOT.parent / ".runtime/ChemAI-源码-20260922/chemai-backend/data"


def samples():
    image_path = REFERENCE / "exam_questions/01_全国卷/2020/figures/page_05.png"
    knowledge_path = REFERENCE / "knowledge_graph/knowledge_points.json"
    image = image_path.read_bytes()
    knowledge_bytes = knowledge_path.read_bytes()
    source = json.loads(knowledge_bytes.decode("utf-8-sig"))
    names = ["电解质溶液", "氧化还原反应"]
    texts = [(name + "：" + source[name]["description"])[:2000] for name in names]
    texts.append("氧化反应和还原反应中的电子转移")
    return {
        "image": image,
        "image_path": image_path,
        "knowledge_path": knowledge_path,
        "knowledge_bytes": knowledge_bytes,
        "entry_keys": names,
        "embedding_texts": texts,
        "prompt": "请用不超过100字中文解释高中化学中氧化还原反应与电子转移的关系。不要生成试题，不要声称已执行任何操作。",
    }


def probe_plan(s: AISettings, data: dict) -> dict:
    redactor = AIGateway(s)
    plan = {
        "purpose": "bounded_connectivity_probe_not_full_quality_evaluation",
        "deepseek": {
            "model": redactor.redact(s.llm_model),
            "requests": 1,
            "max_output_tokens": 256,
            "prompt": data["prompt"],
        },
        "embedding": {
            "model": redactor.redact(s.embedding_model),
            "requests": 1,
            "entry_keys": data["entry_keys"],
            "texts": data["embedding_texts"],
            "source_sha256": hashlib.sha256(data["knowledge_bytes"]).hexdigest(),
        },
        "baidu_ocr": {
            "auth_requests": 1,
            "inference_requests": 2,
            "interfaces": ["accurate_basic", "handwriting"],
            "source_file": str(data["image_path"].relative_to(ROOT.parent)),
            "source_sha256": hashlib.sha256(data["image"]).hexdigest(),
            "bytes": len(data["image"]),
            "sample_kind": "existing_printed_course_page_not_handwriting_quality_proof",
        },
        "max_http_requests": 5,
        "max_inference_requests": 4,
        "automatic_retries": 0,
        "personal_student_data": False,
        "formal_data_writes": False,
        "known_limitations": [
            "not_a_full_evaluation",
            "no_handwriting_quality_claim",
            "exam_analysis_not_in_this_probe_scope",
        ],
    }
    encoded = json.dumps(plan, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return {**plan, "scope_sha256": hashlib.sha256(encoded).hexdigest()}


def _write(path: Path, value: dict):
    temp = path.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    temp.replace(path)


def execute_probe(
    s: AISettings,
    data: dict,
    plan: dict,
    approval: dict,
    output_dir: Path,
    *,
    transport=None,
) -> dict:
    # All approval/configuration validation precedes client construction or I/O.
    if not s.external_calls_enabled or s.test_budget_cny <= 0:
        raise ProviderError("EXTERNAL_CALLS_DISABLED")
    if not readiness(s)["configuration_complete"]:
        raise ProviderError("CONFIGURATION_INCOMPLETE")
    identifier = approval.get("id", "")
    if not isinstance(identifier, str) or not re.fullmatch(
        r"[A-Za-z0-9_-]{1,64}", identifier
    ):
        raise ProviderError("INVALID_APPROVAL")
    if (
        approval.get("scope_sha256") != plan["scope_sha256"]
        or approval.get("max_http_requests") != 5
    ):
        raise ProviderError("APPROVAL_SCOPE_MISMATCH")
    if (
        approval.get("fee_sources_checked") is not True
        or not isinstance(approval.get("fee_sources"), list)
        or not approval["fee_sources"]
    ):
        raise ProviderError("FEE_ESTIMATE_NOT_VERIFIED")
    try:
        amount = Decimal(str(approval["budget_cny"]))
        estimates = {
            k: Decimal(str(approval["estimated_max_cost_cny"][k]))
            for k in ["deepseek", "embedding", "baidu_auth", "baidu_ocr"]
        }
        worst = (
            estimates["deepseek"]
            + estimates["embedding"]
            + estimates["baidu_auth"]
            + estimates["baidu_ocr"] * 2
        )
        if (
            not amount.is_finite()
            or amount <= 0
            or amount > s.test_budget_cny
            or any(not e.is_finite() or e < 0 for e in estimates.values())
            or worst > amount
        ):
            raise ProviderError("INVALID_TEST_ALLOWANCE")
    except (KeyError, InvalidOperation, TypeError, ValueError):
        raise ProviderError("INVALID_TEST_ALLOWANCE") from None
    output_dir.mkdir(parents=True, exist_ok=True)
    path = output_dir / (identifier + ".json")
    report = {
        "id": identifier,
        "state": "started",
        "scope_sha256": plan["scope_sha256"],
        "plan": plan,
        "results": {},
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    # A durable exclusive marker prevents re-running the same allowance after an
    # unknown result or process crash. A new id requires a new explicit allowance.
    try:
        with path.open("x", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
    except FileExistsError:
        raise ProviderError("PROBE_ALREADY_STARTED_CHECK_EXISTING_REPORT") from None
    permit = CallPermit(5, amount, estimates)
    g = AIGateway(s, permit=permit, transport=transport)
    steps = [
        ("deepseek", lambda: g.text(data["prompt"])),
        ("embedding", lambda: g.embeddings(data["embedding_texts"])),
        ("ocr_accurate_basic", lambda: g.ocr(data["image"], "accurate_basic")),
        ("ocr_handwriting", lambda: g.ocr(data["image"], "handwriting")),
    ]
    try:
        for name, action in steps:
            report["active_step"] = name
            _write(path, report)
            start = time.monotonic()
            result = action()
            report["results"][name] = {
                "elapsed_seconds": round(time.monotonic() - start, 3),
                **result,
            }
            _write(path, report)
        report["state"] = "completed_connectivity_not_full_evaluation"
    except ProviderError as e:
        report["state"] = "unknown" if e.unknown else "failed"
        report["error"] = {"code": e.code, "http_status": e.status}
    report["attempted_http_requests"] = permit.requests
    report["reserved_estimate_cny_not_actual_bill"] = str(permit.reserved_cost_cny)
    report["finished_at"] = datetime.now(timezone.utc).isoformat()
    _write(path, report)
    return {
        "report_file": str(path),
        "state": report["state"],
        "attempted_http_requests": permit.requests,
    }


def main():
    parser = argparse.ArgumentParser(
        description="Local preparation by default; no remote validation implied."
    )
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--approval-file", type=Path)
    args = parser.parse_args()
    try:
        s = AISettings()
        data = samples()
        plan = probe_plan(s, data)
        if args.execute:
            if not args.approval_file:
                raise ProviderError("EXPLICIT_SCOPE_ALLOWANCE_REQUIRED")
            approval = json.loads(args.approval_file.read_text(encoding="utf-8-sig"))
            result = execute_probe(s, data, plan, approval, ROOT / ".local/ai-probes")
        else:
            result = {
                "configuration": readiness(s),
                "proposed_probe": plan,
                "network_requests_made": 0,
            }
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except ProviderError as e:
        print(json.dumps({"error": e.code, "network_calls_not_implied": True}))
        return 2
    except Exception:
        # Validation errors may contain raw input values. Never print them.
        print(json.dumps({"error": "LOCAL_PREPARATION_FAILED_NO_RAW_CONFIG_PRINTED"}))
        return 2
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
