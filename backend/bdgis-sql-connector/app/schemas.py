"""Modelos Pydantic estritos (extra='forbid' bloqueia campos arbitrários como SQL livre)."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, ConfigDict, Field, field_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AuthMeResponse(StrictModel):
    authenticated: bool
    userIdentity: Optional[str] = None
    displayName: Optional[str] = None
    permissions: List[str] = Field(default_factory=list)
    accessModel: Literal["delegated-windows-identity", "read-only-service-account"]
    authScheme: Literal["iis-windows-proxy", "negotiate-kerberos", "none"] = (
        "iis-windows-proxy"
    )
    sessionExpiresAt: Optional[str] = None


class SourceInfo(StrictModel):
    id: str
    label: str
    kind: str
    readOnly: bool = True


class SourcesResponse(StrictModel):
    sources: List[SourceInfo]


class FieldMetadata(StrictModel):
    name: str
    dataType: str
    description: Optional[str] = None
    nullable: bool = True


class AuthorizedLayerInfo(StrictModel):
    id: str
    label: str
    geometryType: str = "Polygon"
    crs: str = "EPSG:4326"
    updatedAt: Optional[str] = None
    rowLimit: int = 500
    fields: List[FieldMetadata] = Field(default_factory=list)


class LayersResponse(StrictModel):
    layers: List[AuthorizedLayerInfo]


class LayerSchemaResponse(StrictModel):
    layerId: str
    updatedAt: Optional[str] = None
    fields: List[FieldMetadata]


class SpatialQueryRequest(StrictModel):
    layerId: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")
    bbox: Tuple[float, float, float, float]
    page: int = Field(default=1, ge=1, le=10000)
    pageSize: int = Field(default=250, ge=1, le=500)

    @field_validator("bbox")
    @classmethod
    def validate_bbox(cls, v: Tuple[float, float, float, float]) -> Tuple[float, float, float, float]:
        min_lon, min_lat, max_lon, max_lat = v
        if not (-180.0 <= min_lon < max_lon <= 180.0):
            raise ValueError("bbox longitudinal inválido (exigido -180 <= minLon < maxLon <= 180).")
        if not (-90.0 <= min_lat < max_lat <= 90.0):
            raise ValueError("bbox latitudinal inválido (exigido -90 <= minLat < maxLat <= 90).")
        return v


class CadastralQueryRequest(StrictModel):
    layerId: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")
    cadastralCodes: List[str] = Field(min_length=1, max_length=200)
    page: int = Field(default=1, ge=1, le=10000)
    pageSize: int = Field(default=250, ge=1, le=500)

    @field_validator("cadastralCodes")
    @classmethod
    def validate_codes(cls, codes: List[str]) -> List[str]:
        cleaned: List[str] = []
        for raw in codes:
            code = raw.strip()
            if not code:
                continue
            if len(code) > 64:
                raise ValueError("Inscrição cadastral excede o tamanho máximo permitido.")
            if any(ch in code for ch in (";", "'", '"', "--", "/*", "*/")):
                raise ValueError("Caracteres não permitidos em inscrição cadastral.")
            cleaned.append(code)
        if not cleaned:
            raise ValueError("Informe ao menos uma inscrição cadastral válida.")
        return cleaned


class QueryResponse(StrictModel):
    layerId: str
    crs: str = "EPSG:4326"
    page: int
    pageSize: int
    totalEstimate: Optional[int] = None
    hasMore: bool = False
    updatedAt: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)
    featureCollection: Dict[str, Any]
