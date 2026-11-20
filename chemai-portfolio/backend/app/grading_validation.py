"""Model suggestions never establish reliability without independent evidence."""

import json
import math
import re
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.generation_validation import checks


class ModelGrade(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    position: int = Field(ge=0, le=99)
    status: Literal["correct", "partial", "wrong", "pending"]
    score: float | None = Field(default=None, ge=0, le=1000, allow_inf_nan=False)
    confidence: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)
    reason: str = Field(min_length=1, max_length=1000)


def unresolved(position, reason, suggestion=None):
    return {
        "position": position,
        "status": "pending",
        "score": None,
        "confirmed": False,
        "reliable": False,
        "reason": reason,
        "suggestion": suggestion,
    }


def local_items(snapshot, answers):
    result, eligible = {}, []
    for position, (item, answer) in enumerate(
        zip(snapshot["items"], answers, strict=True)
    ):
        c = item["content"]
        if (
            not c["stem"].strip()
            or not c["answer"].strip()
            or not c["analysis"].strip()
        ):
            result[position] = unresolved(position, "缺少题目、参考答案或评分依据")
        elif not answer.strip():
            result[position] = {
                "position": position,
                "status": "wrong",
                "score": 0 if item["score"] is not None else None,
                "confirmed": True,
                "reliable": True,
                "reason": "原记录未作答，按既有规则保留零分/无分值事实；未推断概念错因",
                "suggestion": None,
            }
        elif c.get("assets") or re.search(r"如图|下图|图示|结构示意", c["stem"]):
            result[position] = unresolved(
                position, "需要图片或结构信息，当前文本模型不能核清，请教师复核"
            )
        else:
            eligible.append(position)
    return result, eligible


def evaluate(item, answer, proposal):
    p = proposal.model_dump()
    position, status, score, maximum = (
        p["position"],
        p["status"],
        p["score"],
        item["score"],
    )
    if maximum is None and score is not None:
        return unresolved(position, "未设分值，模型不能临时赋分", p)
    if maximum is not None and (
        score is not None and (not math.isfinite(score) or score > maximum)
    ):
        return unresolved(position, "模型得分超出题目分值", p)
    if status == "pending" or (
        maximum is not None
        and (
            score is None
            or (status == "correct" and score != maximum)
            or (status == "wrong" and score != 0)
            or (status == "partial" and not 0 < score < maximum)
        )
    ):
        return unresolved(position, "模型分类和分数不一致或仍待核对", p)
    c = item["content"]
    blueprint = item.get("source", {}).get("generation", {}).get("blueprint")
    mass_answer = (
        re.fullmatch(r"\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:g|克)?\s*", answer)
        if len(answer) <= 80
        else None
    )
    if (
        c["question_type"] == "calculation"
        and blueprint
        and blueprint.get("family") == "mole_mass"
        and mass_answer
        and checks(c, blueprint)[1]
    ):
        expected = (
            "correct" if Decimal(mass_answer[1]) == Decimal(c["answer"]) else "wrong"
        )
        independent = status == expected
        conflict = not independent
    elif c["question_type"] in ("single_choice", "multiple_choice"):
        expected = (
            "correct"
            if sorted(answer.strip().upper()) == sorted(c["answer"].strip().upper())
            else "wrong"
        )
        independent = status == expected
        conflict = not independent
    else:
        # Whitespace normalization preserves chemical case, charge and subscripts.
        exact = re.sub(r"\s+", "", answer) == re.sub(r"\s+", "", c["answer"])
        independent = exact and status == "correct"
        conflict = exact and status != "correct"
    if conflict:
        return unresolved(
            position, "模型判定与已确认参考/独立规则冲突，不能自动放行", p
        )
    reliable = independent and p["confidence"] is not None and p["confidence"] >= 0.9
    reason = (
        "独立参考匹配与模型判定一致。"
        if reliable
        else "缺少独立核验或模型置信不足，须教师复核。"
    )
    return {
        "position": position,
        "status": status,
        "score": score,
        "confirmed": reliable,
        "reliable": reliable,
        "reason": reason + p["reason"],
        "suggestion": p,
    }


def parse_batch(raw, snapshot, answers, positions):
    try:
        rows = json.loads(raw)["items"]
        if not isinstance(rows, list):
            raise TypeError()
    except (ValueError, KeyError, TypeError):
        return {i: unresolved(i, "模型未返回合法判卷JSON") for i in positions}
    result, seen = {}, set()
    for value in rows:
        try:
            p = ModelGrade.model_validate(value)
        except (ValueError, TypeError):
            continue
        if p.position not in positions:
            continue
        if p.position in seen:
            result[p.position] = unresolved(
                p.position, "模型重复返回同一题号，存在歧义"
            )
        else:
            result[p.position] = evaluate(
                snapshot["items"][p.position], answers[p.position], p
            )
        seen.add(p.position)
    return {
        i: result.get(i, unresolved(i, "模型未返回该题有效判定")) for i in positions
    }
