"""Configurações orientadas por variáveis de ambiente (sem valores internos reais)."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from typing import List, Literal

AccessModel = Literal["delegated-windows-identity", "read-only-service-account"]
AdapterMode = Literal["sqlserver", "test-mock"]

IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
LAYER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def _split_csv(raw: str | None) -> List[str]:
    if not raw:
        return []
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class FieldAllowlistEntry:
    name: str
    type: str = "string"
    description: str | None = None
    nullable: bool = True

    def validate(self) -> None:
        if not IDENTIFIER_RE.match(self.name):
            raise ValueError(f"Identificador de campo inválido na allowlist: {self.name!r}")


@dataclass(frozen=True)
class LayerAllowlistEntry:
    id: str
    label: str
    schema: str
    table: str
    geometry_column: str
    geometry_srid: int = 31984
    crs: str = "EPSG:4326"
    required_permission: str = "bdgis:buildings:read"
    updated_at: str | None = None
    fields: List[FieldAllowlistEntry] = field(default_factory=list)

    def validate(self) -> None:
        if not LAYER_ID_RE.match(self.id):
            raise ValueError(f"ID de camada inválido na allowlist: {self.id!r}")
        for ident in (self.schema, self.table, self.geometry_column):
            if not IDENTIFIER_RE.match(ident):
                raise ValueError(f"Identificador SQL inválido na allowlist: {ident!r}")
        if not isinstance(self.geometry_srid, int) or self.geometry_srid <= 0:
            raise ValueError(f"SRID inválido na allowlist: {self.geometry_srid!r}")
        if not self.fields:
            raise ValueError(f"Camada {self.id!r} deve declarar ao menos um campo permitido.")
        for entry in self.fields:
            entry.validate()


def _parse_allowlist(raw_json: str | None) -> List[LayerAllowlistEntry]:
    if not raw_json or not raw_json.strip():
        return []
    data = json.loads(raw_json)
    if not isinstance(data, list):
        raise ValueError("BDGIS_LAYER_ALLOWLIST_JSON deve ser uma lista JSON.")
    entries: List[LayerAllowlistEntry] = []
    for item in data:
        if not isinstance(item, dict):
            raise ValueError("Cada camada na allowlist deve ser um objeto JSON.")
        fields_raw = item.get("fields") or []
        fields = [
            FieldAllowlistEntry(
                name=str(f["name"]),
                type=str(f.get("type", "string")),
                description=f.get("description"),
                nullable=bool(f.get("nullable", True)),
            )
            for f in fields_raw
        ]
        entry = LayerAllowlistEntry(
            id=str(item["id"]),
            label=str(item["label"]),
            schema=str(item["schema"]),
            table=str(item["table"]),
            geometry_column=str(item["geometryColumn"]),
            geometry_srid=int(item.get("geometrySrid", 31984)),
            crs=str(item.get("crs", "EPSG:4326")),
            required_permission=str(item.get("requiredPermission", "bdgis:buildings:read")),
            updated_at=item.get("updatedAt"),
            fields=fields,
        )
        entry.validate()
        entries.append(entry)
    return entries


@dataclass(frozen=True)
class Settings:
    access_model: AccessModel = "delegated-windows-identity"
    adapter_mode: AdapterMode = "sqlserver"
    sql_server_driver: str = "ODBC Driver 18 for SQL Server"
    sql_server_host: str = ""
    sql_server_database: str = ""
    sql_server_encrypt: bool = True
    sql_trust_server_cert: bool = False
    sql_query_timeout_seconds: int = 20
    trusted_proxy_ips: List[str] = field(default_factory=list)
    trusted_proxy_user_header: str = "X-Authenticated-User"
    trusted_proxy_groups_header: str = "X-Authenticated-Groups"
    trusted_proxy_display_name_header: str = "X-Authenticated-Display-Name"
    authorized_groups: List[str] = field(default_factory=list)
    required_permission: str = "bdgis:buildings:read"
    allowed_cors_origins: List[str] = field(default_factory=list)
    max_page_size: int = 500
    max_bbox_span_deg: float = 0.25
    max_cadastral_codes: int = 200
    layer_allowlist: List[LayerAllowlistEntry] = field(default_factory=list)

    def get_layer(self, layer_id: str) -> LayerAllowlistEntry | None:
        for layer in self.layer_allowlist:
            if layer.id == layer_id:
                return layer
        return None


def load_settings_from_env() -> Settings:
    raw_model = os.getenv("BDGIS_ACCESS_MODEL", "delegated-windows-identity").strip()
    access_model: AccessModel = (
        "read-only-service-account"
        if raw_model == "read-only-service-account"
        else "delegated-windows-identity"
    )
    raw_adapter = os.getenv("BDGIS_ADAPTER_MODE", "sqlserver").strip()
    adapter_mode: AdapterMode = "test-mock" if raw_adapter == "test-mock" else "sqlserver"

    cors_origins = [
        o for o in _split_csv(os.getenv("BDGIS_ALLOWED_CORS_ORIGINS")) if o != "*"
    ]

    return Settings(
        access_model=access_model,
        adapter_mode=adapter_mode,
        sql_server_driver=os.getenv(
            "BDGIS_SQL_SERVER_DRIVER", "ODBC Driver 18 for SQL Server"
        ).strip(),
        sql_server_host=os.getenv("BDGIS_SQL_SERVER_HOST", "").strip(),
        sql_server_database=os.getenv("BDGIS_SQL_SERVER_DATABASE", "").strip(),
        sql_server_encrypt=os.getenv("BDGIS_SQL_SERVER_ENCRYPT", "yes").lower()
        in ("1", "true", "yes"),
        sql_trust_server_cert=os.getenv("BDGIS_SQL_TRUST_SERVER_CERT", "no").lower()
        in ("1", "true", "yes"),
        sql_query_timeout_seconds=max(
            5, min(60, int(os.getenv("BDGIS_SQL_QUERY_TIMEOUT_SECONDS", "20")))
        ),
        trusted_proxy_ips=_split_csv(os.getenv("BDGIS_TRUSTED_PROXY_IPS")),
        trusted_proxy_user_header=os.getenv(
            "BDGIS_TRUSTED_PROXY_USER_HEADER", "X-Authenticated-User"
        ).strip(),
        trusted_proxy_groups_header=os.getenv(
            "BDGIS_TRUSTED_PROXY_GROUPS_HEADER", "X-Authenticated-Groups"
        ).strip(),
        trusted_proxy_display_name_header=os.getenv(
            "BDGIS_TRUSTED_PROXY_DISPLAY_NAME_HEADER", "X-Authenticated-Display-Name"
        ).strip(),
        authorized_groups=_split_csv(os.getenv("BDGIS_AUTHORIZED_GROUPS")),
        required_permission=os.getenv(
            "BDGIS_REQUIRED_PERMISSION", "bdgis:buildings:read"
        ).strip(),
        allowed_cors_origins=cors_origins,
        max_page_size=max(1, min(1000, int(os.getenv("BDGIS_MAX_PAGE_SIZE", "500")))),
        max_bbox_span_deg=max(
            0.001, min(1.0, float(os.getenv("BDGIS_MAX_BBOX_SPAN_DEG", "0.25")))
        ),
        max_cadastral_codes=max(
            1, min(500, int(os.getenv("BDGIS_MAX_CADASTRAL_CODES", "200")))
        ),
        layer_allowlist=_parse_allowlist(os.getenv("BDGIS_LAYER_ALLOWLIST_JSON")),
    )
