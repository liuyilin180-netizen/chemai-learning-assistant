"""Read-only existing course evidence. No graph expansion or private work import."""

import hashlib
import json
from typing import Annotated, Literal

from fastapi import Depends, Query
from sqlalchemy.orm import Session

from app.config import ROOT
from app.errors import ApiError
from app.models import Account

SOURCE_PATH = ".runtime/ChemAI-源码-20260922/chemai-backend/data/knowledge_graph/knowledge_points.json"
SOURCE = ROOT.parent / SOURCE_PATH
SOURCE_SHA256 = "ed7eddab8771ba9f65ccb4fa871236cbd1f3b7c56232577cd9f491ded2314032"


def load_course():
    try:
        data = SOURCE.read_bytes()
        if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
            raise ValueError()
        entries = json.loads(data)
        if not isinstance(entries, dict) or len(entries) != 21:
            raise ValueError()
        links = [
            {
                "source": key,
                "target": target,
                "type": "related",
                "resolved": target in entries,
                "meaning": "原素材列出的相关条目；未声明前置或因果方向",
            }
            for key, entry in entries.items()
            for target in entry["related_kps"]
        ]
    except (OSError, ValueError, TypeError, KeyError):
        raise ApiError(
            409,
            "KNOWLEDGE_SOURCE_CHANGED",
            "课程知识素材缺失或版本已变化，需核对来源后再使用",
        ) from None
    return entries, links


def source_info(links):
    return {
        "path": SOURCE_PATH,
        "sha256": SOURCE_SHA256,
        "version": SOURCE_SHA256,
        "label": "已有课程知识素材；未逐条权威核验",
        "entry_count": 21,
        "related_link_count": len(links),
        "unresolved_link_count": sum(not x["resolved"] for x in links),
        "unresolved_targets": sorted({x["target"] for x in links if not x["resolved"]}),
        "unresolved_links": [x for x in links if not x["resolved"]],
        "prerequisite_evidence": "not_supplied",
        "private_material_indexed": False,
    }


def entry_view(key, entry, links):
    return {
        "key": key,
        "content": entry,
        "citation": {"source_sha256": SOURCE_SHA256, "entry_key": key},
        "relations": [x for x in links if x["source"] == key],
    }


def install_knowledge(app, database, current):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]

    @app.get("/api/knowledge/entries")
    def entries(
        user: USER,
        db: DB,
        query: str = Query(default="", max_length=200),
        limit: int = Query(default=21, ge=1, le=21),
        mode: Literal["keyword"] = "keyword",
    ):
        if user.role not in ("teacher", "student"):
            raise ApiError(403, "FORBIDDEN", "当前身份无权访问课程知识素材")
        data, links = load_course()
        q = query.strip().casefold()
        matches = [
            (k, v)
            for k, v in data.items()
            if not q
            or q in k.casefold()
            or q in v["description"].casefold()
            or q in v["category"].casefold()
        ]
        # Exact/title matches precede description matches; stable source order breaks ties.
        if q:
            matches.sort(key=lambda x: (x[0].casefold() != q, q not in x[0].casefold()))
        return {
            "mode": mode,
            "source": source_info(links),
            "total": len(matches),
            "items": [entry_view(k, v, links) for k, v in matches[:limit]],
        }

    @app.get("/api/knowledge/relationships")
    def relationships(
        user: USER,
        db: DB,
        entry: str = Query(min_length=1, max_length=200),
        relation: Literal["related", "prerequisite"] = "related",
    ):
        if user.role not in ("teacher", "student"):
            raise ApiError(403, "FORBIDDEN", "当前身份无权访问课程知识素材")
        data, links = load_course()
        if entry not in data:
            raise ApiError(
                404,
                "KNOWLEDGE_ENTRY_NOT_FOUND",
                "原素材中没有该知识条目，不补造缺失目标",
            )
        supported = relation == "related"
        return {
            "source": source_info(links),
            "entry": entry,
            "relation": relation,
            "state": "provided_related_links"
            if supported
            else "insufficient_relationship_evidence",
            "items": [x for x in links if x["source"] == entry] if supported else [],
            "explanation": "仅返回原素材显式列出的相关条目，不添加反向链接。"
            if supported
            else "原素材只有相关条目，未提供前置关系及其方向，不能据此建立前置链。",
        }
