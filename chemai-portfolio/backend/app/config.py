from pathlib import Path
from typing import Literal
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="CHEMAI_", env_file=ROOT / ".local/settings.env", extra="ignore"
    )
    mode: Literal["local", "production"] = "local"
    state_dir: Path = ROOT / ".local"
    jwt_secret: str = ""
    local_codes: bool = False
    session_seconds: int = 8 * 3600
    otp_seconds: int = 300
    resend_seconds: int = 60
    max_attempts: int = 10
    attempt_window: int = 300
    origins: list[str] = ["http://127.0.0.1:4185", "http://localhost:4185"]

    @model_validator(mode="after")
    def validate_configuration(self):
        if self.mode != "local" and self.local_codes:
            raise ValueError("本地测试验证码仅能在local模式开启")
        if (
            min(
                self.session_seconds,
                self.otp_seconds,
                self.max_attempts,
                self.attempt_window,
            )
            <= 0
            or self.resend_seconds < 0
        ):
            raise ValueError("会话、验证码和限流参数无效")
        if not self.origins or any(
            not x.startswith(("http://", "https://")) or "*" in x for x in self.origins
        ):
            raise ValueError("必须配置明确的允许Origin")
        if not self.jwt_secret:
            if self.mode != "local":
                raise ValueError("非本地环境须显式配置JWT签名密钥")
            key_path = self.state_dir / "signing.key"
            if not key_path.is_file():
                raise ValueError(
                    "尚未初始化签名密钥，请先运行 python -m app.initialize"
                )
            self.jwt_secret = key_path.read_text(encoding="utf-8").strip()
        if len(self.jwt_secret) < 48 or "change-in-production" in self.jwt_secret:
            raise ValueError("签名密钥长度不足或使用公共默认值")
        return self

    @property
    def database_url(self):
        return "sqlite:///" + (self.state_dir / "foundation.db").resolve().as_posix()
