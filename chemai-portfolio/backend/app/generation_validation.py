"""Deterministic blueprints and separate applicable chemistry checks.

Generic model assertions never establish scientific correctness. Autonomous
practice requires an exact server-rendered, input-bound calculation blueprint.
"""

import re
from collections import Counter
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

MASSES = {
    "H": Decimal(1),
    "C": Decimal(12),
    "N": Decimal(14),
    "O": Decimal(16),
    "Na": Decimal(23),
    "S": Decimal(32),
    "Cl": Decimal("35.5"),
}
FORMULAS = ("H2O", "CO2", "NaCl", "NaOH", "H2SO4")
DIMENSIONS = ("balance", "conditions", "products", "structure")


class Blueprint(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    family: Literal["isotope_conservation", "mole_mass"]
    product_mass: int = Field(default=30, ge=12, le=100)
    product_charge: int = Field(default=15, ge=3, le=30)
    formula: str = "H2O"
    amount_hundredths: int = Field(default=25, ge=1, le=1000)
    choice_position: int = Field(default=0, ge=0, le=3)


def infer_family(stem):
    if re.search(r"核反应|核素|质子数|质量数|居里", stem):
        return "isotope_conservation"
    if re.search(
        r"摩尔质量|物质的量|阿伏伽德罗|mol.*(?:质量|多少g)|质量.*mol", stem, re.DOTALL
    ):
        return "mole_mass"
    return None


def atoms(formula):
    """Bounded neutral molecular formula parser, including nested parentheses."""
    if not isinstance(formula, str) or len(formula) > 100:
        raise ValueError()
    tokens = re.findall(r"[A-Z][a-z]?|[0-9]+|[()]", formula)
    if "".join(tokens) != formula:
        raise ValueError()
    stack = [Counter()]
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if token == "(":
            if len(stack) > 5:
                raise ValueError()
            stack.append(Counter())
            i += 1
            continue
        if token == ")":
            if len(stack) == 1:
                raise ValueError()
            group = stack.pop()
            i += 1
        elif re.fullmatch(r"[A-Z][a-z]?", token):
            group = Counter({token: 1})
            i += 1
        else:
            raise ValueError()
        multiplier = 1
        if i < len(tokens) and tokens[i].isdigit():
            multiplier = int(tokens[i])
            i += 1
        if not 1 <= multiplier <= 1000:
            raise ValueError()
        stack[-1].update({k: v * multiplier for k, v in group.items()})
    if len(stack) != 1 or not stack[0]:
        raise ValueError()
    return stack[0]


def format_number(value):
    return (
        format(value, "f").rstrip("0").rstrip(".")
        if "." in format(value, "f")
        else str(value)
    )


def render_blueprint(raw, question_type="single_choice"):
    b = Blueprint.model_validate(raw)
    needed = (
        {"product_mass", "product_charge"}
        if b.family == "isotope_conservation"
        else {"formula", "amount_hundredths"}
    )
    if question_type == "single_choice":
        needed.add("choice_position")
    if not needed.issubset(raw):
        raise ValueError("模型未提供完整计算参数，不补固定示例")
    if question_type not in ("single_choice", "calculation"):
        raise ValueError("蓝图题型暂不能确定性验证")
    if b.family == "isotope_conservation":
        a, z = b.product_mass - 3, b.product_charge - 2
        if b.product_mass < b.product_charge or a < z:
            raise ValueError("核反应参数不满足核子数量约束")
        stem = f"在仅考查质量数与电荷数守恒的形式核反应中：$^{{A}}_{{Z}}X+^{{4}}_{{2}}He\\rightarrow^{{{b.product_mass}}}_{{{b.product_charge}}}Y+^{{1}}_{{0}}n$。求X的质量数A与电荷数Z。"
        correct = f"A={a}，Z={z}"
        values = [
            correct,
            f"A={a + 1}，Z={z}",
            f"A={a}，Z={z + 1}",
            f"A={a + 1}，Z={z + 1}",
        ]
        analysis = f"质量数守恒：A+4={b.product_mass}+1，得A={a}；电荷数守恒：Z+2={b.product_charge}，得Z={z}。"
        title = "核反应守恒变式"
    else:
        if b.formula not in FORMULAS:
            raise ValueError("所选分子式尚无此蓝图的确定性校验")
        composition = atoms(b.formula)
        m = sum(MASSES[e] * n for e, n in composition.items())
        amount = Decimal(b.amount_hundredths) / 100
        mass = m * amount
        correct = format_number(mass)
        values = [
            correct,
            format_number(mass + 1),
            format_number(mass + 2),
            format_number(mass + 3),
        ]
        weights = "，".join(e + "=" + format_number(MASSES[e]) for e in composition)
        stem = f"已知相对原子质量：{weights}。{format_number(amount)} mol {b.formula}的质量为多少g？"
        analysis = f"按给定相对原子质量，M({b.formula})={format_number(m)} g/mol；m=nM={format_number(amount)}×{format_number(m)}={correct} g。"
        title = "物质的量与质量变式"
    choices = values if question_type == "single_choice" else []
    if choices:
        choices = values[1:]
        choices.insert(b.choice_position, correct)
    return {
        "title": title,
        "question_type": question_type,
        "stem": stem,
        "choices": choices,
        "answer": "ABCD"[b.choice_position] if choices else correct,
        "analysis": analysis,
        "issues": [],
        "reviewed_materials": True,
        "assets": [],
        "tables": [],
    }


def checks(content, blueprint=None):
    records = {
        d: {
            "dimension": d,
            "status": "needs_review",
            "reason": "自动规则不足，请结合题目与来源核对",
        }
        for d in DIMENSIONS
    }
    proof = False
    if blueprint:
        try:
            expected = render_blueprint(blueprint, content["question_type"])
            proof = all(
                content.get(k) == expected[k]
                for k in (
                    "stem",
                    "choices",
                    "answer",
                    "analysis",
                    "question_type",
                    "assets",
                    "tables",
                )
            )
        except (ValidationError, ValueError, KeyError):
            pass
    if proof:
        for d in DIMENSIONS:
            records[d].update(
                status="not_applicable", reason="此计算蓝图不提出对应反应/结构主张"
            )
        records["balance"].update(
            status="verified",
            reason="给定参数与守恒/物质的量计算已由独立确定性规则核对",
        )
        records["conditions"].update(
            status="verified", reason="题干明确给定计算条件，数值已绑定到当前题干"
        )
    choices = content.get("choices", [])
    if content.get("question_type") in ("single_choice", "multiple_choice"):
        normalized = [re.sub(r"\s+", "", x).casefold() for x in choices]
        if len(set(normalized)) != len(normalized) or len(choices) < 2:
            records["products"].update(
                status="failed", reason="选项重复或不足，答案存在歧义"
            )
        answer = content.get("answer", "").strip().upper()
        if (
            not answer
            or any(x not in "ABCDEFGH"[: len(choices)] for x in answer)
            or (content["question_type"] == "single_choice" and len(answer) != 1)
        ):
            records["products"].update(status="failed", reason="参考答案与选项不匹配")
    text = content.get("stem", "") + "\n" + content.get("analysis", "")
    if re.search(r"如图|下图|图示|结构示意|![\[]|<img", text) and not content.get(
        "assets"
    ):
        records["structure"].update(
            status="blocked", reason="题目依赖缺失图片，不能按完整题目放行"
        )
    if re.search(r"<[^>]+>|【(?:答案|解答)】", content.get("stem", "")):
        records["structure"].update(
            status="blocked", reason="题干含未适配标记或答案标记"
        )
    # Neutral equations are checked only when the entire extracted expression
    # parses; charged/unsupported notation remains needs_review, never guessed.
    pattern = r"((?:\d*[A-Z][A-Za-z0-9()]*\s*\+\s*)*\d*[A-Z][A-Za-z0-9()]*)\s*(?:->|→)\s*((?:\d*[A-Z][A-Za-z0-9()]*\s*\+\s*)*\d*[A-Z][A-Za-z0-9()]*)"
    for match in re.finditer(pattern, text):
        try:
            sides = []
            for side in match.groups():
                total = Counter()
                for term in side.split("+"):
                    parsed = re.fullmatch(r"\s*(\d*)([A-Z][A-Za-z0-9()]*)\s*", term)
                    coefficient = int(parsed[1] or 1)
                    if not 1 <= coefficient <= 1000:
                        raise ValueError()
                    total.update(
                        {k: v * coefficient for k, v in atoms(parsed[2]).items()}
                    )
                sides.append(total)
            if sides[0] != sides[1]:
                records["balance"].update(
                    status="failed", reason="式中原子数量不守恒，请修正配平"
                )
        except (ValueError, TypeError):
            pass
    return list(records.values()), proof
