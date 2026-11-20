"""Independent provider protocols. Configuration checks never make network calls."""

import base64
import json
import logging
import math
import re
from dataclasses import dataclass, field
from decimal import Decimal
from urllib.parse import urlsplit

import httpx
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.config import ROOT


class _TokenLogFilter(logging.Filter):
    def filter(self, record):
        # Baidu's documented OCR protocol carries the token in the query string.
        message = record.getMessage()
        record.msg = re.sub(r"(access_token=)[^&\s\"]+", r"\1[redacted]", message)
        record.args = ()
        return True


logging.getLogger("httpx").addFilter(_TokenLogFilter())


class AISettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="CHEMAI_", env_file=ROOT / ".local/ai-services.env", extra="ignore"
    )
    external_calls_enabled: bool = False
    test_budget_cny: Decimal = Decimal("0")
    llm_provider: str = "deepseek"
    llm_base_url: str = "https://api.deepseek.com"
    llm_api_key: SecretStr = SecretStr("")
    llm_model: str = "deepseek-flash"
    embedding_provider: str = "dashscope"
    embedding_region: str = "cn-beijing"
    embedding_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    embedding_api_key: SecretStr = SecretStr("")
    embedding_model: str = "text-embedding-v4"
    ocr_provider: str = "baidu"
    baidu_ocr_app_id: str = ""
    baidu_ocr_api_key: SecretStr = SecretStr("")
    baidu_ocr_secret_key: SecretStr = SecretStr("")
    baidu_ocr_mode: str = "handwriting"


def base_allowed(url: str, provider: str) -> bool:
    try:
        u = urlsplit(url.rstrip("/"))
        if (
            u.scheme != "https"
            or u.username
            or u.password
            or u.query
            or u.fragment
            or u.port not in (None, 443)
        ):
            return False
        if provider == "deepseek":
            return u.hostname == "api.deepseek.com" and u.path in ("", "/v1")
        return (
            u.hostname == "dashscope.aliyuncs.com"
            or bool(
                re.fullmatch(
                    r"[a-zA-Z0-9_-]+\.cn-beijing\.maas\.aliyuncs\.com", u.hostname or ""
                )
            )
        ) and u.path == "/compatible-mode/v1"
    except ValueError:
        return False


def readiness(s: AISettings) -> dict:
    """Only allowlisted metadata is returned, including on invalid input."""
    ocr_pair = bool(s.baidu_ocr_api_key.get_secret_value().strip()) and bool(
        s.baidu_ocr_secret_key.get_secret_value().strip()
    )
    checks = {
        "deepseek": {
            "credentials_present": bool(s.llm_api_key.get_secret_value().strip()),
            "configuration_valid": s.llm_provider == "deepseek"
            and bool(s.llm_model.strip())
            and base_allowed(s.llm_base_url, "deepseek"),
        },
        "baidu_ocr": {
            "credentials_present": ocr_pair,
            "configuration_valid": s.ocr_provider == "baidu"
            and s.baidu_ocr_api_key != s.baidu_ocr_secret_key,
        },
        "embedding": {
            "credentials_present": bool(s.embedding_api_key.get_secret_value().strip()),
            "configuration_valid": s.embedding_provider == "dashscope"
            and s.embedding_region == "cn-beijing"
            and bool(s.embedding_model.strip())
            and base_allowed(s.embedding_base_url, "dashscope"),
        },
    }
    return {
        "checks": checks,
        "configuration_complete": all(
            v["credentials_present"] and v["configuration_valid"]
            for v in checks.values()
        ),
        "external_calls_enabled": s.external_calls_enabled,
        "positive_budget": s.test_budget_cny.is_finite() and s.test_budget_cny > 0,
        "verification": "configuration_only_not_remote_verification",
    }


class ProviderError(Exception):
    """Safe errors contain no provider body, token, credential or request URL."""

    def __init__(self, code: str, *, status: int | None = None, unknown: bool = False):
        self.code, self.status, self.unknown = code, status, unknown
        super().__init__(code)


@dataclass
class CallPermit:
    """Explicit per-run limits, with independently checked worst-case estimates.

    Creating this object is not consent. The operator must obtain the user's
    concrete scope/allowance first. An absent estimate blocks the request.
    Reservations are not reported as actual billed costs.
    """

    max_requests: int
    max_cost_cny: Decimal
    estimates: dict[str, Decimal]
    requests: int = field(default=0, init=False)
    reserved_cost_cny: Decimal = field(default=Decimal("0"), init=False)

    def reserve(self, kind: str):
        estimate = self.estimates.get(kind)
        if estimate is None or not estimate.is_finite() or estimate < 0:
            raise ProviderError("COST_ESTIMATE_MISSING")
        if (
            self.requests >= self.max_requests
            or self.reserved_cost_cny + estimate > self.max_cost_cny
        ):
            raise ProviderError("TEST_LIMIT_REACHED")
        self.requests += 1
        self.reserved_cost_cny += estimate


class AIGateway:
    def __init__(
        self, settings: AISettings, *, permit: CallPermit | None = None, transport=None
    ):
        self.s, self.permit, self.transport = settings, permit, transport
        self._baidu_token = None

    def _send(self, kind: str, url: str, **kwargs) -> dict:
        s = self.s
        if (
            not s.external_calls_enabled
            or not s.test_budget_cny.is_finite()
            or s.test_budget_cny <= 0
            or self.permit is None
        ):
            raise ProviderError("EXTERNAL_CALLS_DISABLED")
        if (
            not self.permit.max_cost_cny.is_finite()
            or self.permit.max_cost_cny <= 0
            or self.permit.max_cost_cny > s.test_budget_cny
        ):
            raise ProviderError("INVALID_TEST_ALLOWANCE")
        self.permit.reserve(kind)
        # No automatic retries or redirects; proxy credentials are not inherited.
        try:
            with httpx.Client(
                transport=self.transport,
                timeout=30,
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = client.post(url, **kwargs)
        except httpx.RequestError:
            raise ProviderError("NETWORK_RESULT_UNKNOWN", unknown=True) from None
        if response.status_code != 200:
            raise ProviderError(
                "PROVIDER_HTTP_ERROR",
                status=response.status_code,
                unknown=response.status_code >= 500,
            )
        try:
            data = response.json()
        except ValueError:
            raise ProviderError("INVALID_PROVIDER_RESPONSE") from None
        if not isinstance(data, dict) or data.get("error") or data.get("error_code"):
            raise ProviderError("PROVIDER_REJECTED_REQUEST")
        return data

    @staticmethod
    def _usage(data: dict) -> dict:
        raw = data.get("usage")
        if not isinstance(raw, dict):
            return {"reported": False}
        return {
            "reported": True,
            **{
                k: v
                for k, v in raw.items()
                if k in {"prompt_tokens", "completion_tokens", "total_tokens"}
                and type(v) is int
                and v >= 0
            },
        }

    def text(self, prompt: str) -> dict:
        s = self.s
        if (
            not readiness(s)["checks"]["deepseek"]["credentials_present"]
            or not readiness(s)["checks"]["deepseek"]["configuration_valid"]
        ):
            raise ProviderError("DEEPSEEK_CONFIGURATION_MISSING")
        if not isinstance(prompt, str) or not 1 <= len(prompt) <= 2000:
            raise ProviderError("INVALID_TEXT_INPUT")
        data = self._send(
            "deepseek",
            s.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": "Bearer " + s.llm_api_key.get_secret_value()},
            json={
                "model": s.llm_model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 256,
                "thinking": {"type": "disabled"},
                "stream": False,
            },
        )
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError("INVALID_TEXT_RESULT") from None
        if (
            not isinstance(content, str)
            or not content.strip()
            or data["choices"][0].get("finish_reason") != "stop"
        ):
            raise ProviderError("INCOMPLETE_TEXT_RESULT")
        return {
            "content": self.redact(content),
            "model": self.redact(str(data.get("model", s.llm_model))),
            "usage": self._usage(data),
        }

    def generate(self,prompt:str)->dict:
        c=readiness(self.s)["checks"]["deepseek"]
        if not c["credentials_present"] or not c["configuration_valid"]:raise ProviderError("DEEPSEEK_CONFIGURATION_MISSING")
        if not isinstance(prompt,str) or not 1<=len(prompt.encode())<=12000:raise ProviderError("GENERATION_INPUT_LIMIT")
        data=self._send("deepseek",self.s.llm_base_url.rstrip('/')+'/chat/completions',headers={"Authorization":"Bearer "+self.s.llm_api_key.get_secret_value()},json={"model":self.s.llm_model,"messages":[{"role":"user","content":prompt}],"response_format":{"type":"json_object"},"max_tokens":1536,"thinking":{"type":"disabled"},"stream":False})
        try:message=data['choices'][0]['message']['content'];finish=data['choices'][0]['finish_reason']
        except (KeyError,IndexError,TypeError):raise ProviderError("INVALID_GENERATION_RESULT") from None
        if finish!='stop' or not isinstance(message,str) or not message.strip() or len(message)>30000:raise ProviderError("INCOMPLETE_GENERATION_RESULT")
        return {"content":self.redact(message),"model":self.redact(str(data.get('model',self.s.llm_model))),"usage":self._usage(data)}

    def chat(self, messages: list[dict]) -> dict:
        check = readiness(self.s)["checks"]["deepseek"]
        if not check["credentials_present"] or not check["configuration_valid"]:
            raise ProviderError("DEEPSEEK_CONFIGURATION_MISSING")
        if not 1 <= len(messages) <= 12 or any(
            m.get("role") not in ("user", "assistant") or not isinstance(m.get("content"), str)
            or not m["content"].strip() for m in messages
        ) or len(json.dumps(messages, ensure_ascii=False).encode()) > 12000:
            raise ProviderError("CHAT_INPUT_LIMIT")
        data = self._send(
            "deepseek", self.s.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": "Bearer " + self.s.llm_api_key.get_secret_value()},
            json={"model": self.s.llm_model, "messages": [{"role": "system", "content":
                "你是ChemAI化学学习助教，围绕学生主动提供的问题逐步提示，可询问思路。证据不足应说明并请求补充；不要编造来源、成绩或已执行操作。没有其他页面的作答、分数或资料访问能力。"}, *messages],
                "max_tokens": 768, "thinking": {"type": "disabled"}, "stream": False},
        )
        try:
            content = data["choices"][0]["message"]["content"]
            finish = data["choices"][0]["finish_reason"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError("INVALID_CHAT_RESULT") from None
        if finish != "stop" or not isinstance(content, str) or not content.strip() or len(content) > 30000:
            raise ProviderError("INCOMPLETE_CHAT_RESULT")
        return {"content": self.redact(content), "model": self.redact(str(data.get("model", self.s.llm_model))),
                "usage": self._usage(data)}

    def embeddings(self, texts: list[str]) -> dict:
        s = self.s
        c = readiness(s)["checks"]["embedding"]
        if not c["credentials_present"] or not c["configuration_valid"]:
            raise ProviderError("EMBEDDING_CONFIGURATION_MISSING")
        if not 1 <= len(texts) <= 3 or any(
            not isinstance(t, str) or not 1 <= len(t) <= 2000 for t in texts
        ):
            raise ProviderError("INVALID_EMBEDDING_INPUT")
        data = self._send(
            "embedding",
            s.embedding_base_url.rstrip("/") + "/embeddings",
            headers={
                "Authorization": "Bearer " + s.embedding_api_key.get_secret_value()
            },
            json={
                "model": s.embedding_model,
                "input": texts,
                "encoding_format": "float",
            },
        )
        entries = data.get("data")
        if not isinstance(entries, list) or len(entries) != len(texts):
            raise ProviderError("INVALID_EMBEDDING_RESULT")
        by_index = {}
        for entry in entries:
            if not isinstance(entry, dict):
                raise ProviderError("INVALID_EMBEDDING_RESULT")
            i, vec = entry.get("index"), entry.get("embedding")
            if (
                type(i) is not int
                or i in by_index
                or not 0 <= i < len(texts)
                or not isinstance(vec, list)
                or not 1 <= len(vec) <= 8192
            ):
                raise ProviderError("INVALID_EMBEDDING_RESULT")
            try:
                valid = all(
                    type(x) in (int, float) and math.isfinite(x) for x in vec
                ) and any(x != 0 for x in vec)
            except OverflowError:
                valid = False
            if not valid:
                raise ProviderError("INVALID_EMBEDDING_RESULT")
            by_index[i] = vec
        vectors = [by_index[i] for i in range(len(texts))]
        if len({len(v) for v in vectors}) != 1:
            raise ProviderError("EMBEDDING_DIMENSION_MISMATCH")
        return {
            "vectors": vectors,
            "dimension": len(vectors[0]),
            "model": self.redact(str(data.get("model", s.embedding_model))),
            "usage": self._usage(data),
        }

    def _token(self):
        if self._baidu_token:
            return self._baidu_token
        data = self._send(
            "baidu_auth",
            "https://aip.baidubce.com/oauth/2.0/token",
            data={
                "grant_type": "client_credentials",
                "client_id": self.s.baidu_ocr_api_key.get_secret_value(),
                "client_secret": self.s.baidu_ocr_secret_key.get_secret_value(),
            },
        )
        token = data.get("access_token")
        if not isinstance(token, str) or not token or any(c.isspace() for c in token):
            raise ProviderError("INVALID_BAIDU_AUTH_RESULT")
        self._baidu_token = token
        return token

    def ocr(self, image: bytes, mode: str) -> dict:
        s = self.s
        c = readiness(s)["checks"]["baidu_ocr"]
        if not c["credentials_present"] or not c["configuration_valid"]:
            raise ProviderError("OCR_CONFIGURATION_MISSING")
        if mode not in ("handwriting", "accurate_basic"):
            raise ProviderError("OCR_ENDPOINT_NOT_IN_PROBE_SCOPE")
        if (
            not isinstance(image, bytes)
            or not 1 <= len(image) <= 3_000_000
            or not (
                image.startswith(b"\x89PNG\r\n\x1a\n")
                or image.startswith(b"\xff\xd8\xff")
            )
        ):
            raise ProviderError("INVALID_OCR_IMAGE")
        token = self._token()
        data = self._send(
            "baidu_ocr",
            "https://aip.baidubce.com/rest/2.0/ocr/v1/" + mode,
            params={"access_token": token},
            data={"image": base64.b64encode(image).decode("ascii")},
        )
        words = data.get("words_result")
        if not isinstance(words, list) or any(
            not isinstance(x, dict) or not isinstance(x.get("words"), str)
            for x in words
        ):
            raise ProviderError("INVALID_OCR_RESULT")
        return {
            "text": self.redact("\n".join(x["words"] for x in words)),
            "line_count": len(words),
            "interface": mode,
            "usage": {"reported": False},
        }

    def redact(self, value: str) -> str:
        for secret in (
            self.s.llm_api_key,
            self.s.embedding_api_key,
            self.s.baidu_ocr_api_key,
            self.s.baidu_ocr_secret_key,
        ):
            raw = secret.get_secret_value()
            if raw:
                value = value.replace(raw, "[redacted]")
        if self._baidu_token:
            value = value.replace(self._baidu_token, "[redacted]")
        return value
