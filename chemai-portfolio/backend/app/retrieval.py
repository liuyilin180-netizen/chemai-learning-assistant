"""Source-bound semantic search; uncached queries require explicit scoped consent."""

import json
import time
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import Depends, Query, Request
from pydantic import Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.ai_budget import allocated
from app.ai_services import AIGateway, AISettings, ProviderError, readiness
from app.content import Input, Operation
from app.content_seed import dump
from app.errors import ApiError
from app.knowledge import entry_view, load_course, source_info
from app.material_processing import uid
from app.models import Account
from app.retrieval_index import (
    current_index,
    search_result,
    semantic_ranking,
    sha,
    vector,
)
from app.retrieval_models import KnowledgeQuery

QUERY_RESERVE = 1000  # micro-CNY; <=200 characters/800 UTF-8 bytes, one v4 request.
FEE_SOURCE = "https://help.aliyun.com/zh/model-studio/embedding-interfaces-compatible-with-openai"


def require_reader(user):
    if user.role not in ("teacher", "student"):
        raise ApiError(403, "FORBIDDEN", "当前身份无权访问课程知识检索")


def query_policy(settings, now):
    try:
        raw = (settings.state_dir / "knowledge-query-policy.json").read_bytes()
        p = json.loads(raw)
        if (
            p["enabled"] is not True
            or p["pricing_version"] != "embedding-v4-20261106"
            or type(p["ceiling_micro_cny"]) is not int
            or not 1 <= p["ceiling_micro_cny"] <= 738_000
            or type(p["valid_until"]) is not int
            or p["valid_until"] <= now
        ):
            raise ValueError()
        return p, sha(raw)
    except (OSError, KeyError, ValueError, TypeError):
        raise ApiError(
            409,
            "SEMANTIC_POLICY_DISABLED",
            "新的云端语义查询尚未开放或额度已过期，可使用普通搜索或已有示例",
        ) from None


class Search(Input):
    query: str = Field(min_length=1, max_length=200)
    mode: Literal["keyword", "semantic"] = "keyword"
    limit: int = Field(default=3, ge=1, le=10)


class Plan(Operation):
    query: str = Field(min_length=1, max_length=200)


class Confirm(Input):
    scope_digest: str = Field(min_length=64, max_length=64)
    accept_query_and_limit: Literal[True]
    acknowledge_unknown_previous: bool = False


def recover_queries(sessions, now):
    with sessions.begin() as db:
        db.execute(text("BEGIN IMMEDIATE"))
        for row in db.scalars(
            select(KnowledgeQuery).where(
                KnowledgeQuery.state.in_(("running", "authorized"))
            )
        ):
            if row.state == "running" and row.lease_until <= now():
                row.state = "unknown" if row.external_started else "authorized"
                row.error_code = (
                    "INTERRUPTED_UNKNOWN" if row.external_started else "NOT_SENT"
                )
                row.lease_token = None
            if row.state == "authorized" and row.expires_at <= now():
                row.state, row.error_code = "cancelled", "ALLOWANCE_EXPIRED"


class QueryPermit:
    def __init__(self, app, identifier, token, now, current, request):
        self.app, self.identifier, self.token, self.now = app, identifier, token, now
        self.current, self.request = current, request
        self.max_cost_cny = Decimal(QUERY_RESERVE) / 1_000_000

    def valid(self, db, network=True):
        row = db.get(KnowledgeQuery, self.identifier)
        user = self.current(self.request, db)
        require_reader(user)
        index, _ = current_index(db, self.app.state.retrieval_settings)
        if (
            not row
            or row.owner_id != user.id
            or row.index_id != index.id
            or row.lease_token != self.token
            or row.state != "running"
            or row.lease_until <= self.now()
        ):
            raise ProviderError("QUERY_PERMISSION_OR_VERSION_CHANGED")
        scope = json.loads(row.scope_json)
        if (
            sha(dump(scope).encode()) != row.scope_digest
            or scope["index_version"] != index.id
        ):
            raise ProviderError("QUERY_INPUT_CHANGED")
        if network:
            p, signature = query_policy(self.app.state.settings, self.now())
            if (
                row.policy_digest != signature
                or row.approved_at is None
                or row.expires_at <= self.now()
                or allocated(db) > p["ceiling_micro_cny"]
            ):
                raise ProviderError("QUERY_ALLOWANCE_CHANGED")
        return row, index

    def reserve(self, kind):
        with self.app.state.sessions.begin() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            row, _ = self.valid(db)
            if kind != "embedding" or row.external_started:
                raise ProviderError("QUERY_REQUEST_LIMIT")
            row.external_started, row.http_state = True, "unknown"


class QueryGateway(AIGateway):
    def _send(self, kind, url, **kwargs):
        started = time.monotonic()
        try:
            result = super()._send(kind, url, **kwargs)
        except ProviderError as exc:
            self.finish("unknown" if exc.unknown else "failed", exc.status, started)
            raise
        else:
            self.finish("responded", 200, started)
            return result

    def finish(self, state, status, started):
        with self.permit.app.state.sessions.begin() as db:
            row = db.get(KnowledgeQuery, self.permit.identifier)
            if row.lease_token == self.permit.token and row.external_started:
                row.http_state, row.http_status, row.elapsed_ms = (
                    state,
                    status,
                    int((time.monotonic() - started) * 1000),
                )


def install_retrieval(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]
    app.state.retrieval_settings = AISettings()
    app.state.retrieval_transport = None

    def owned(db, identifier, user):
        require_reader(user)
        row = db.get(KnowledgeQuery, identifier)
        if not row or row.owner_id != user.id:
            raise ApiError(404, "KNOWLEDGE_QUERY_NOT_FOUND", "没有可访问的查询记录")
        return row

    def compatible(db, row):
        index, _ = current_index(db, app.state.retrieval_settings)
        if row.index_id != index.id:
            raise ApiError(
                409, "QUERY_INDEX_CHANGED", "这次查询属于旧索引，不能作为当前结果"
            )
        return index

    def view(db, row, limit=3):
        index = compatible(db, row)
        scope = json.loads(row.scope_json)
        result = None
        if row.state == "succeeded":
            ranked = json.loads(row.result_json)
            data, _ = load_course()
            if (
                len(ranked) != len(data)
                or len({x[0] for x in ranked}) != len(data)
                or any(
                    x[0] not in data
                    or type(x[1]) not in (int, float)
                    or not -1 <= x[1] <= 1
                    for x in ranked
                )
            ):
                raise ApiError(
                    409, "QUERY_RESULT_INVALID", "查询记录不完整，请核对原记录"
                )
            result = search_result(index, ranked, limit, "reused_private_query_result")
        return {
            "id": row.id,
            "state": row.state,
            "scope": scope,
            "scope_digest": row.scope_digest,
            "approved": row.approved_at is not None,
            "expires_at": row.expires_at,
            "error_code": row.error_code,
            "external_started": row.external_started,
            "http_state": row.http_state,
            "http_status": row.http_status,
            "elapsed_ms": row.elapsed_ms,
            "usage": json.loads(row.usage_json),
            "result": result,
        }

    @app.get("/api/knowledge/retrieval")
    def status(user: USER, db: DB):
        require_reader(user)
        try:
            index, rows = current_index(db, app.state.retrieval_settings)
            meta = {
                "version": index.id,
                "model": index.model,
                "dimension": index.dimension,
                "source_digest": index.source_digest,
                "entries": 21,
            }
            samples = [
                {"id": v.key, "query": v.text}
                for v in sorted(rows, key=lambda x: x.key)
                if v.kind == "query"
            ]
            reason = ""
        except ApiError as exc:
            meta, samples, reason = None, [], exc.message
        try:
            p, _ = query_policy(app.state.settings, now())
            check = readiness(app.state.retrieval_settings)["checks"]["embedding"]
            available = bool(
                meta
                and check["credentials_present"]
                and check["configuration_valid"]
                and allocated(db) + QUERY_RESERVE <= p["ceiling_micro_cny"]
            )
        except ApiError:
            available = False
        return {
            "index": meta,
            "examples": samples,
            "reason": reason,
            "new_queries_available": available,
            "query_cost_cap_cny": "0.001",
            "new_cloud_requests": 0,
        }

    @app.post("/api/knowledge/search")
    def search(body: Search, user: USER, db: DB):
        require_reader(user)
        data, links = load_course()
        if body.mode == "keyword":
            q = body.query.casefold()
            keys = [
                k
                for k, v in data.items()
                if q in k.casefold()
                or q in v["description"].casefold()
                or q in v["category"].casefold()
            ]
            keys.sort(key=lambda k: (k.casefold() != q, q not in k.casefold()))
            return {
                "mode": "keyword",
                "vector_origin": "none",
                "new_cloud_request": False,
                "source": source_info(links),
                "items": [entry_view(k, data[k], links) for k in keys[: body.limit]],
                "total": len(keys),
            }
        index, rows = current_index(db, app.state.retrieval_settings)
        existing = next(
            (x for x in rows if x.kind == "query" and x.text == body.query), None
        )
        if existing:
            return search_result(
                index,
                semantic_ranking(db, index, json.loads(existing.vector_json)),
                body.limit,
                "reused_approved_course_query",
            )
        for row in db.scalars(
            select(KnowledgeQuery)
            .where(
                KnowledgeQuery.owner_id == user.id,
                KnowledgeQuery.index_id == index.id,
                KnowledgeQuery.state == "succeeded",
            )
            .order_by(KnowledgeQuery.created_at.desc())
        ):
            if json.loads(row.scope_json)["query"] == body.query:
                return view(db, row, body.limit)["result"]
        raise ApiError(
            409,
            "SEMANTIC_QUERY_ALLOWANCE_REQUIRED",
            "这条新查询需要1次Embedding；请先预览并确认查询内容及费用上限",
        )

    @app.post("/api/knowledge/query-plans")
    def plan(body: Plan, request: Request, user: USER, db: DB):
        require_reader(user)
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        require_reader(user)
        old = db.scalar(
            select(KnowledgeQuery).where(
                KnowledgeQuery.owner_id == user.id,
                KnowledgeQuery.request_key == body.request_key,
            )
        )
        if old:
            if json.loads(old.scope_json)["query"] != body.query:
                raise ApiError(409, "REQUEST_CONFLICT", "同一操作不能用于不同查询")
            return view(db, old)
        index, _ = current_index(db, app.state.retrieval_settings)
        p, signature = query_policy(app.state.settings, now())
        check = readiness(app.state.retrieval_settings)["checks"]["embedding"]
        if not check["credentials_present"] or not check["configuration_valid"]:
            raise ApiError(
                409,
                "EMBEDDING_CONFIGURATION_MISSING",
                "Embedding凭据或供应商配置不完整",
            )
        if allocated(db) + QUERY_RESERVE > p["ceiling_micro_cny"]:
            raise ApiError(409, "AI_BUDGET_EXHAUSTED", "项目共享额度不足，未调用云服务")
        if (
            len(body.query.encode()) > 800
            or AIGateway(app.state.retrieval_settings).redact(body.query) != body.query
        ):
            raise ApiError(
                422, "QUERY_INVALID", "查询内容过长或包含服务密钥，请只输入课程问题"
            )
        scope = {
            "query": body.query,
            "destination": "阿里云百炼Embedding（北京）",
            "model": index.model,
            "dimension": index.dimension,
            "index_version": index.id,
            "source_digest": index.source_digest,
            "max_http_requests": 1,
            "max_cost_cny": "0.001",
            "fee_source": FEE_SOURCE,
            "no_automatic_retry": True,
            "previous_unknown": any(
                json.loads(r.scope_json)["query"] == body.query and r.external_started
                for r in db.scalars(
                    select(KnowledgeQuery).where(
                        KnowledgeQuery.owner_id == user.id,
                        KnowledgeQuery.state.in_(("unknown", "running")),
                    )
                )
            ),
        }
        row = KnowledgeQuery(
            id=uid(),
            owner_id=user.id,
            index_id=index.id,
            request_key=body.request_key,
            scope_json=dump(scope),
            scope_digest=sha(dump(scope).encode()),
            policy_digest=signature,
            state="planned",
            max_cost_micro=QUERY_RESERVE,
            approved_at=None,
            created_at=now(),
            expires_at=now() + 900,
            lease_token=None,
            lease_until=None,
            external_started=False,
            http_state=None,
            http_status=None,
            elapsed_ms=None,
            usage_json='{"reported": false}',
            result_json="[]",
            error_code=None,
        )
        db.add(row)
        db.commit()
        return view(db, row)

    @app.get("/api/knowledge/operations/{key}")
    def operation(key: str, user: USER, db: DB):
        require_reader(user)
        row = db.scalar(
            select(KnowledgeQuery).where(
                KnowledgeQuery.owner_id == user.id, KnowledgeQuery.request_key == key
            )
        )
        if not row:
            raise ApiError(
                404, "OPERATION_NOT_FOUND", "尚未发现查询计划，可保留同一操作标识重试"
            )
        return view(db, row)

    @app.get("/api/knowledge/query-history")
    def history(user: USER, db: DB):
        require_reader(user)
        return {
            "items": [
                {
                    "id": r.id,
                    "query": json.loads(r.scope_json)["query"],
                    "state": r.state,
                }
                for r in db.scalars(
                    select(KnowledgeQuery)
                    .where(KnowledgeQuery.owner_id == user.id)
                    .order_by(
                        KnowledgeQuery.created_at.desc(), KnowledgeQuery.id.desc()
                    )
                    .limit(30)
                )
            ]
        }

    @app.get("/api/knowledge/query-runs/{identifier}")
    def detail(
        identifier: str, user: USER, db: DB, limit: int = Query(default=3, ge=1, le=10)
    ):
        owned(db, identifier, user)
        db.rollback()
        recover_queries(app.state.sessions, now)
        return view(db, owned(db, identifier, user), limit)

    @app.post("/api/knowledge/query-runs/{identifier}/confirm")
    def confirm(identifier: str, body: Confirm, request: Request, user: USER, db: DB):
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        row = owned(db, identifier, user)
        compatible(db, row)
        p, signature = query_policy(app.state.settings, now())
        if (
            row.scope_digest != body.scope_digest
            or sha(row.scope_json.encode()) != row.scope_digest
        ):
            raise ApiError(409, "QUERY_SCOPE_CHANGED", "查询范围已变化，请重新预览")
        if row.approved_at is not None:
            return view(db, row)
        if (
            row.state != "planned"
            or row.policy_digest != signature
            or row.expires_at <= now()
        ):
            raise ApiError(
                409, "QUERY_PLAN_EXPIRED", "查询计划或额度已过期，请重新预览"
            )
        if (
            json.loads(row.scope_json).get("previous_unknown")
            and not body.acknowledge_unknown_previous
        ):
            raise ApiError(
                409,
                "QUERY_PREVIOUS_UNKNOWN",
                "此前相同查询结果未知，可能已产生费用；请明确确认本次为新调用",
            )
        if allocated(db) + row.max_cost_micro > p["ceiling_micro_cny"]:
            raise ApiError(409, "AI_BUDGET_EXHAUSTED", "共享额度不足，未确认或调用")
        row.approved_at, row.state, row.expires_at = now(), "authorized", now() + 900
        db.commit()
        return view(db, row)

    @app.post("/api/knowledge/query-runs/{identifier}/process")
    def process(identifier: str, request: Request, user: USER, db: DB):
        owned(db, identifier, user)
        db.rollback()
        recover_queries(app.state.sessions, now)
        db.execute(text("BEGIN IMMEDIATE"))
        user = current(request, db)
        row = owned(db, identifier, user)
        compatible(db, row)
        if row.state != "authorized":
            if row.state == "planned":
                raise ApiError(
                    409, "QUERY_NOT_CONFIRMED", "请先确认本次查询范围和费用上限"
                )
            return view(db, row)
        p, signature = query_policy(app.state.settings, now())
        if (
            row.policy_digest != signature
            or row.expires_at <= now()
            or allocated(db) > p["ceiling_micro_cny"]
        ):
            row.state, row.error_code = "cancelled", "QUERY_ALLOWANCE_CHANGED"
            db.commit()
            return view(db, row)
        token = uid()
        row.state, row.lease_token, row.lease_until = "running", token, now() + 120
        scope = json.loads(row.scope_json)
        db.commit()
        db.close()
        permit = QueryPermit(app, identifier, token, now, current, request)
        settings = app.state.retrieval_settings.model_copy(
            update={
                "external_calls_enabled": True,
                "test_budget_cny": permit.max_cost_cny,
            }
        )
        gateway = QueryGateway(
            settings, permit=permit, transport=app.state.retrieval_transport
        )
        try:
            output = gateway.embeddings([scope["query"]])
            with app.state.sessions.begin() as save:
                save.execute(text("BEGIN IMMEDIATE"))
                row, index = permit.valid(save)
                if (
                    output["model"] != index.model
                    or output["dimension"] != index.dimension
                ):
                    raise ProviderError("QUERY_MODEL_OR_DIMENSION_MISMATCH")
                vector(output["vectors"][0], index.dimension)
                ranked = semantic_ranking(save, index, output["vectors"][0])
                row.result_json, row.usage_json, row.state, row.lease_token = (
                    dump(ranked),
                    dump(output["usage"]),
                    "succeeded",
                    None,
                )
        except (ProviderError, ApiError) as exc:
            with app.state.sessions.begin() as save:
                row = save.get(KnowledgeQuery, identifier)
                if row.lease_token == token:
                    row.state = (
                        "unknown"
                        if isinstance(exc, ProviderError) and exc.unknown
                        else "failed"
                    )
                    row.error_code, row.lease_token = exc.code, None
        db.expire_all()
        user = current(request, db)
        return view(db, owned(db, identifier, user))
