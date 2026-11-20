"""Import only the pinned real provider record; no network or graph extension."""

import hashlib
import json
import math

from sqlalchemy import select, text

from app.config import ROOT
from app.content_seed import dump
from app.errors import ApiError
from app.knowledge import SOURCE_SHA256, entry_view, load_course, source_info
from app.retrieval_models import KnowledgeIndex, KnowledgeVector

PLAN_DIGEST = "1233c951f25426c924ac9e660e9842b78abd7e1582520ea5a5f0ecd1653bc099"
RECORD_DIGEST = "918c4683d71d735e3ada102f0783ca3dfb5cf75e6858ef58292eb768792bc384"
MODEL = "text-embedding-v4"
BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DIMENSION = 1024


def sha(data):
    return hashlib.sha256(data).hexdigest()


def vector(raw, dimension=DIMENSION):
    try:
        if (
            not isinstance(raw, list)
            or len(raw) != dimension
            or any(type(x) not in (int, float) or not math.isfinite(x) for x in raw)
        ):
            raise ValueError()
        norm = math.hypot(*raw)
        if not math.isfinite(norm) or not norm > 0:
            raise ValueError()
        return [x / norm for x in raw]
    except (ValueError, OverflowError, TypeError):
        raise ApiError(
            409, "SEMANTIC_VECTOR_INVALID", "索引或查询向量无效，未生成替代向量"
        ) from None


def approved_index_data(state_dir):
    data, _ = load_course()
    try:
        plan = json.loads(
            (
                ROOT.parent / ".scratch/chemai-portfolio/ai-pilot-quality-plan-v1.json"
            ).read_text(encoding="utf-8")
        )
        claimed = plan.pop("scope_sha256")
        if (
            claimed != PLAN_DIGEST
            or sha(json.dumps(plan, ensure_ascii=False, sort_keys=True).encode())
            != PLAN_DIGEST
        ):
            raise ValueError()
        raw = (state_dir / "ai-probes/pilot-quality-v1-20261106-01.json").read_bytes()
        if sha(raw) != RECORD_DIGEST:
            raise ValueError()
        run = json.loads(raw)
        if (
            run["scope_sha256"] != PLAN_DIGEST
            or run["state"] != "completed_provider_runs_pending_content_review"
        ):
            raise ValueError()
        corpus, queries = plan["embedding"]["corpus"], plan["embedding"]["queries"]
        if [x["source_key"] for x in corpus] != list(data) or len(queries) != 6:
            raise ValueError()
        if any(
            item["text"]
            != f"{key}。类别：{data[key]['category']}。{data[key]['description']}"
            for item, key in zip(corpus, data, strict=True)
        ):
            raise ValueError()
        entries = []
        for kind, items, prefix in (
            ("entry", corpus, "corpus"),
            ("query", queries, "query"),
        ):
            for batch in range(0, len(items), 3):
                result = run["results"][f"{prefix}_{batch // 3 + 1}"]
                if (
                    result["model"] != MODEL
                    or result["dimension"] != DIMENSION
                    or len(result["vectors"]) != len(items[batch : batch + 3])
                ):
                    raise ValueError()
                for item, values in zip(
                    items[batch : batch + 3], result["vectors"], strict=True
                ):
                    vector(values)
                    entries.append(
                        {
                            "kind": kind,
                            "key": item.get("source_key", item.get("id")),
                            "text": item["text"],
                            "text_digest": sha(item["text"].encode()),
                            "vector_json": dump(values),
                            "vector_digest": sha(dump(values).encode()),
                        }
                    )
        manifest = {
            "source_digest": SOURCE_SHA256,
            "record_digest": RECORD_DIGEST,
            "plan_digest": PLAN_DIGEST,
            "model": MODEL,
            "base_url": BASE_URL,
            "dimension": DIMENSION,
            "format": "course-evidence-v1",
            "vectors": [
                {k: e[k] for k in ("kind", "key", "text_digest", "vector_digest")}
                for e in entries
            ],
        }
        return manifest, entries
    except (OSError, KeyError, TypeError, ValueError):
        raise ApiError(
            409,
            "SEMANTIC_APPROVED_RECORD_UNAVAILABLE",
            "此前真实向量记录缺失或校验不符；未生成伪向量或重新调用",
        ) from None


def import_approved_index(settings, sessions, now, rebuild=False):
    manifest, entries = approved_index_data(settings.state_dir)
    if rebuild:
        import uuid

        manifest["controlled_rebuild"] = uuid.uuid4().hex
    identifier = sha(dump(manifest).encode())
    with sessions.begin() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        row = db.get(KnowledgeIndex, identifier)
        if row:
            validate_index(db, row)
            return row.id
        if rebuild:
            for old in db.scalars(
                select(KnowledgeIndex).where(KnowledgeIndex.active.is_(True))
            ):
                old.active = False
        row = KnowledgeIndex(
            id=identifier,
            source_digest=SOURCE_SHA256,
            record_digest=RECORD_DIGEST,
            plan_digest=PLAN_DIGEST,
            model=MODEL,
            base_url=BASE_URL,
            dimension=DIMENSION,
            manifest_json=dump(manifest),
            active=True,
            created_at=now(),
        )
        db.add(row)
        db.flush()
        for item in entries:
            db.add(KnowledgeVector(index_id=identifier, **item))
    return identifier


def validate_index(db, index):
    load_course()
    try:
        manifest = json.loads(index.manifest_json)
        if (
            sha(dump(manifest).encode()) != index.id
            or index.source_digest != SOURCE_SHA256
            or index.record_digest != RECORD_DIGEST
            or index.plan_digest != PLAN_DIGEST
            or index.model != MODEL
            or index.base_url != BASE_URL
            or index.dimension != DIMENSION
            or any(
                manifest[k] != getattr(index, k)
                for k in (
                    "source_digest",
                    "record_digest",
                    "plan_digest",
                    "model",
                    "base_url",
                    "dimension",
                )
            )
        ):
            raise ValueError()
        rows = {
            (v.kind, v.key): v
            for v in db.scalars(
                select(KnowledgeVector).where(KnowledgeVector.index_id == index.id)
            )
        }
        if len(rows) != 27 or len(manifest["vectors"]) != 27:
            raise ValueError()
        for item in manifest["vectors"]:
            row = rows[(item["kind"], item["key"])]
            if (
                row.text_digest != item["text_digest"]
                or row.vector_digest != item["vector_digest"]
                or sha(row.text.encode()) != row.text_digest
                or sha(row.vector_json.encode()) != row.vector_digest
            ):
                raise ValueError()
            vector(json.loads(row.vector_json), index.dimension)
        return list(rows.values())
    except (ValueError, KeyError, TypeError):
        raise ApiError(
            409,
            "SEMANTIC_INDEX_INVALID",
            "索引版本或向量校验失败，需受控重建；不会混用维度或来源",
        ) from None


def current_index(db, settings):
    rows = list(
        db.scalars(select(KnowledgeIndex).where(KnowledgeIndex.active.is_(True)))
    )
    if len(rows) != 1:
        raise ApiError(
            409,
            "SEMANTIC_INDEX_UNAVAILABLE",
            "没有可用的真实语义索引，可自行选择普通搜索",
        )
    row = rows[0]
    if (
        row.model != settings.embedding_model
        or row.base_url != settings.embedding_base_url.rstrip("/")
        or settings.embedding_provider != "dashscope"
        or settings.embedding_region != "cn-beijing"
    ):
        raise ApiError(
            409, "SEMANTIC_MODEL_CHANGED", "当前模型或向量空间已变化，需受控重建索引"
        )
    return row, validate_index(db, row)


def semantic_ranking(db, index, query_vector):
    q = vector(query_vector, index.dimension)
    rows = [v for v in validate_index(db, index) if v.kind == "entry"]
    data, _ = load_course()
    rank = {key: i for i, key in enumerate(data)}
    scored = [
        (
            row.key,
            max(
                -1.0,
                min(
                    1.0,
                    math.fsum(
                        a * b
                        for a, b in zip(
                            q,
                            vector(json.loads(row.vector_json), index.dimension),
                            strict=True,
                        )
                    ),
                ),
            ),
        )
        for row in rows
    ]
    return sorted(scored, key=lambda x: (-x[1], rank[x[0]]))


def search_result(index, ranked, limit, origin):
    data, links = load_course()
    return {
        "mode": "semantic",
        "vector_origin": origin,
        "new_cloud_request": origin == "new_query_embedding",
        "index": {
            "version": index.id,
            "model": index.model,
            "dimension": index.dimension,
            "source_digest": index.source_digest,
            "record_digest": index.record_digest,
        },
        "source": source_info(links),
        "total": len(ranked),
        "items": [
            {**entry_view(k, data[k], links), "similarity": score}
            for k, score in ranked[:limit]
        ],
        "notice": "语义相近程度用于找资料，不代表化学事实正确或前置关系成立。",
    }


def main():
    import argparse
    import time

    from app.config import Settings
    from app.database import make_engine, session_factory

    parser = argparse.ArgumentParser(
        description="仅本地导入已获准的真实课程向量，不访问供应商"
    )
    parser.add_argument("--import-approved", action="store_true")
    parser.add_argument(
        "--rebuild-approved",
        action="store_true",
        help="本地建立新索引版本，保留旧向量和历史；不调用云服务",
    )
    args = parser.parse_args()
    if not args.import_approved and not args.rebuild_approved:
        print(
            "未执行导入；使用--import-approved可校验并导入此前真实记录，无新增云请求。"
        )
        return
    settings = Settings()
    engine = make_engine(settings.database_url)
    try:
        identifier = import_approved_index(
            settings,
            session_factory(engine),
            lambda: int(time.time()),
            rebuild=args.rebuild_approved,
        )
        print(
            "已导入/核对真实索引 "
            + identifier[:12]
            + "：21条课程及6条已批准查询，0新HTTP。"
        )
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
