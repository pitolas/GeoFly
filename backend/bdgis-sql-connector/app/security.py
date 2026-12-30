"""Autenticação fail-closed via proxy Windows confiável, RBAC, sanitização e auditoria."""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, List

from fastapi import HTTPException, Request, status

from .config import IDENTIFIER_RE, Settings

audit_logger = logging.getLogger("bdgis.audit")
if not audit_logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    audit_logger.addHandler(handler)
    audit_logger.setLevel(logging.INFO)


@dataclass(frozen=True)
class AuthenticatedUser:
    identity: str
    display_name: str
    groups: List[str] = field(default_factory=list)
    permissions: List[str] = field(default_factory=list)
    auth_scheme: str = "iis-windows-proxy"


def quote_sql_identifier(identifier: str) -> str:
    """Valida contra allowlist de identificador e aplica colchetes SQL Server."""
    if not IDENTIFIER_RE.match(identifier):
        raise ValueError(f"Identificador SQL rejeitado: {identifier!r}")
    return f"[{identifier}]"


def _compute_permissions(groups: List[str], settings: Settings) -> List[str]:
    if not settings.authorized_groups:
        return []
    authorized_set = {g.lower() for g in settings.authorized_groups}
    user_set = {g.lower() for g in groups}
    if authorized_set.intersection(user_set):
        return [settings.required_permission]
    return []


def authenticate_request(request: Request, settings: Settings) -> AuthenticatedUser:
    """
    Lê a identidade Windows SOMENTE quando o IP TCP imediato pertence a
    `BDGIS_TRUSTED_PROXY_IPS`. Qualquer cabeçalho de identidade enviado
    diretamente pelo cliente é ignorado (fail-closed com HTTP 401).
    """
    client_host = request.client.host if request.client else None
    if not client_host or client_host not in settings.trusted_proxy_ips:
        log_audit_event(
            "auth_denied_untrusted_peer",
            user=None,
            path=request.url.path,
            outcome="denied",
            reason="peer_ip_not_trusted_proxy",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticação Windows não validada pelo proxy institucional confiável.",
        )

    raw_user = request.headers.get(settings.trusted_proxy_user_header, "").strip()
    if not raw_user or len(raw_user) > 256 or not re.match(r"^[A-Za-z0-9_.\\@\-]+$", raw_user):
        log_audit_event(
            "auth_denied_missing_identity",
            user=None,
            path=request.url.path,
            outcome="denied",
            reason="missing_or_invalid_identity_header",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticação Windows necessária para acessar a API institucional.",
        )

    raw_groups = request.headers.get(settings.trusted_proxy_groups_header, "")
    groups = [g.strip() for g in raw_groups.split(",") if g.strip()][:64]
    display_name = (
        request.headers.get(settings.trusted_proxy_display_name_header, "").strip()
        or raw_user
    )[:128]
    permissions = _compute_permissions(groups, settings)

    return AuthenticatedUser(
        identity=raw_user,
        display_name=display_name,
        groups=groups,
        permissions=permissions,
        auth_scheme="iis-windows-proxy",
    )


def require_permission(user: AuthenticatedUser, required_permission: str, path: str) -> None:
    if required_permission not in user.permissions:
        log_audit_event(
            "authz_denied",
            user=user.identity,
            path=path,
            outcome="forbidden",
            reason="missing_required_permission",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Usuário autenticado sem permissão para acessar esta camada institucional.",
        )


def log_audit_event(
    event: str,
    *,
    user: str | None,
    path: str,
    outcome: str,
    layer_id: str | None = None,
    record_count: int | None = None,
    reason: str | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """Registra log estruturado em JSON sem credenciais, tokens ou strings de conexão."""
    payload: dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "event": event,
        "user": user,
        "path": path,
        "outcome": outcome,
    }
    if layer_id is not None:
        payload["layerId"] = layer_id
    if record_count is not None:
        payload["recordCount"] = record_count
    if reason is not None:
        payload["reason"] = reason
    if extra:
        payload["meta"] = extra
    audit_logger.info(json.dumps(payload, ensure_ascii=False))
