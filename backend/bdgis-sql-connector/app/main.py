"""API institucional de referência GeoVix ↔ BDGIS (SQL Server)."""

from __future__ import annotations

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import Settings, load_settings_from_env
from .schemas import (
    AuthorizedLayerInfo,
    AuthMeResponse,
    CadastralQueryRequest,
    FieldMetadata,
    LayerSchemaResponse,
    LayersResponse,
    QueryResponse,
    SourceInfo,
    SourcesResponse,
    SpatialQueryRequest,
)
from .security import (
    AuthenticatedUser,
    authenticate_request,
    log_audit_event,
    require_permission,
)
from .sql_adapter import (
    BdgisAdapterError,
    BdgisBuildingAdapter,
    SqlServerBdgisAdapter,
    TestMockBdgisAdapter,
)


def create_app(
    settings: Settings | None = None,
    adapter: BdgisBuildingAdapter | None = None,
) -> FastAPI:
    cfg = settings or load_settings_from_env()
    db_adapter: BdgisBuildingAdapter = adapter or (
        TestMockBdgisAdapter() if cfg.adapter_mode == "test-mock" else SqlServerBdgisAdapter(cfg)
    )

    app = FastAPI(
        title="GeoVix — Conector Institucional BDGIS (Referência)",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    # CORS restrito às origens explicitamente listadas (nunca curinga '*' com credenciais)
    if cfg.allowed_cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=cfg.allowed_cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Accept", "Content-Type"],
            max_age=300,
        )

    @app.exception_handler(Exception)
    async def safe_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        log_audit_event(
            "unhandled_error",
            user=None,
            path=request.url.path,
            outcome="error",
            reason=type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Erro interno ao processar a solicitação institucional."},
        )

    def get_current_user(request: Request) -> AuthenticatedUser:
        return authenticate_request(request, cfg)

    @app.get("/api/v1/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/v1/auth/me", response_model=AuthMeResponse)
    def auth_me(
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> AuthMeResponse:
        log_audit_event(
            "auth_me",
            user=user.identity,
            path=request.url.path,
            outcome="ok",
        )
        return AuthMeResponse(
            authenticated=True,
            userIdentity=user.identity,
            displayName=user.display_name,
            permissions=user.permissions,
            accessModel=cfg.access_model,
            authScheme="iis-windows-proxy",
        )

    @app.post("/api/v1/auth/logout")
    def logout(request: Request) -> dict[str, bool]:
        log_audit_event("auth_logout", user=None, path=request.url.path, outcome="ok")
        return {"ok": True}

    @app.get("/api/v1/sources", response_model=SourcesResponse)
    def list_sources(
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> SourcesResponse:
        require_permission(user, cfg.required_permission, request.url.path)
        return SourcesResponse(
            sources=[
                SourceInfo(
                    id="bdgis-sqlserver",
                    label="BDGIS Institucional (SQL Server)",
                    kind="sqlserver-readonly",
                    readOnly=True,
                )
            ]
        )

    @app.get("/api/v1/layers", response_model=LayersResponse)
    def list_layers(
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> LayersResponse:
        require_permission(user, cfg.required_permission, request.url.path)
        allowed_layers = [
            AuthorizedLayerInfo(
                id=layer.id,
                label=layer.label,
                geometryType="Polygon",
                crs=layer.crs,
                updatedAt=layer.updated_at,
                rowLimit=cfg.max_page_size,
                fields=[
                    FieldMetadata(
                        name=f.name,
                        dataType=f.type,
                        description=f.description,
                        nullable=f.nullable,
                    )
                    for f in layer.fields
                ],
            )
            for layer in cfg.layer_allowlist
            if layer.required_permission in user.permissions
        ]
        log_audit_event(
            "list_layers",
            user=user.identity,
            path=request.url.path,
            outcome="ok",
            record_count=len(allowed_layers),
        )
        return LayersResponse(layers=allowed_layers)

    @app.get("/api/v1/layers/{layer_id}/schema", response_model=LayerSchemaResponse)
    def get_layer_schema(
        layer_id: str,
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> LayerSchemaResponse:
        require_permission(user, cfg.required_permission, request.url.path)
        layer = cfg.get_layer(layer_id)
        if layer is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Camada não encontrada ou fora da allowlist institucional.",
            )
        require_permission(user, layer.required_permission, request.url.path)
        return LayerSchemaResponse(
            layerId=layer.id,
            updatedAt=layer.updated_at,
            fields=[
                FieldMetadata(
                    name=f.name,
                    dataType=f.type,
                    description=f.description,
                    nullable=f.nullable,
                )
                for f in layer.fields
            ],
        )

    @app.post("/api/v1/buildings/query/spatial", response_model=QueryResponse)
    def query_buildings_spatial(
        payload: SpatialQueryRequest,
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> QueryResponse:
        require_permission(user, cfg.required_permission, request.url.path)
        layer = cfg.get_layer(payload.layerId)
        if layer is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Camada não encontrada ou fora da allowlist institucional.",
            )
        require_permission(user, layer.required_permission, request.url.path)

        min_lon, min_lat, max_lon, max_lat = payload.bbox
        if (
            (max_lon - min_lon) > cfg.max_bbox_span_deg
            or (max_lat - min_lat) > cfg.max_bbox_span_deg
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Área de consulta excede o limite institucional permitido.",
            )

        page_size = min(payload.pageSize, cfg.max_page_size)
        try:
            features, total_estimate, has_more, warnings = db_adapter.query_by_bbox(
                layer=layer,
                bbox=payload.bbox,
                page=payload.page,
                page_size=page_size,
            )
        except BdgisAdapterError as exc:
            log_audit_event(
                "query_spatial_error",
                user=user.identity,
                path=request.url.path,
                outcome="error",
                layer_id=layer.id,
                reason=type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Repositório BDGIS temporariamente indisponível.",
            ) from exc

        log_audit_event(
            "query_spatial",
            user=user.identity,
            path=request.url.path,
            outcome="ok",
            layer_id=layer.id,
            record_count=len(features),
        )
        return QueryResponse(
            layerId=layer.id,
            crs=layer.crs,
            page=payload.page,
            pageSize=page_size,
            totalEstimate=total_estimate,
            hasMore=has_more,
            updatedAt=layer.updated_at,
            warnings=warnings,
            featureCollection={"type": "FeatureCollection", "features": features},
        )

    @app.post("/api/v1/buildings/query/cadastral", response_model=QueryResponse)
    def query_buildings_cadastral(
        payload: CadastralQueryRequest,
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> QueryResponse:
        require_permission(user, cfg.required_permission, request.url.path)
        layer = cfg.get_layer(payload.layerId)
        if layer is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Camada não encontrada ou fora da allowlist institucional.",
            )
        require_permission(user, layer.required_permission, request.url.path)

        if len(payload.cadastralCodes) > cfg.max_cadastral_codes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Quantidade de inscrições cadastrais excede o limite institucional.",
            )

        page_size = min(payload.pageSize, cfg.max_page_size)
        try:
            features, total_estimate, has_more, warnings = (
                db_adapter.query_by_cadastral_codes(
                    layer=layer,
                    cadastral_codes=payload.cadastralCodes,
                    page=payload.page,
                    page_size=page_size,
                )
            )
        except BdgisAdapterError as exc:
            log_audit_event(
                "query_cadastral_error",
                user=user.identity,
                path=request.url.path,
                outcome="error",
                layer_id=layer.id,
                reason=type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Repositório BDGIS temporariamente indisponível.",
            ) from exc

        log_audit_event(
            "query_cadastral",
            user=user.identity,
            path=request.url.path,
            outcome="ok",
            layer_id=layer.id,
            record_count=len(features),
        )
        return QueryResponse(
            layerId=layer.id,
            crs=layer.crs,
            page=payload.page,
            pageSize=page_size,
            totalEstimate=total_estimate,
            hasMore=has_more,
            updatedAt=layer.updated_at,
            warnings=warnings,
            featureCollection={"type": "FeatureCollection", "features": features},
        )

    return app


app = create_app()
