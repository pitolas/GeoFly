"""Testes automatizados do backend de referência BDGIS (usam TestMockBdgisAdapter)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.config import FieldAllowlistEntry, LayerAllowlistEntry, Settings
from app.main import create_app
from app.sql_adapter import TestMockBdgisAdapter


def _build_test_client(trusted_proxy_ips: list[str] | None = None) -> TestClient:
    settings = Settings(
        access_model="delegated-windows-identity",
        adapter_mode="test-mock",
        trusted_proxy_ips=["testclient"] if trusted_proxy_ips is None else trusted_proxy_ips,
        authorized_groups=["GRP_BDGIS_LEITURA"],
        required_permission="bdgis:buildings:read",
        allowed_cors_origins=["https://geovix.example.gov.br"],
        max_page_size=2,
        max_bbox_span_deg=0.25,
        layer_allowlist=[
            LayerAllowlistEntry(
                id="edificacoes-teste",
                label="Edificações (Mock de Teste)",
                schema="dbo",
                table="TEST_ONLY_TABLE",
                geometry_column="SHAPE",
                geometry_srid=4326,
                crs="EPSG:4326",
                required_permission="bdgis:buildings:read",
                updated_at="2026-01-01T00:00:00Z",
                fields=[
                    FieldAllowlistEntry(name="OBJECTID", type="integer"),
                    FieldAllowlistEntry(name="inscricao_cadastral", type="string"),
                    FieldAllowlistEntry(name="area_construida_total", type="number"),
                    FieldAllowlistEntry(name="area_computavel", type="number"),
                ],
            )
        ],
    )
    app = create_app(settings=settings, adapter=TestMockBdgisAdapter())
    return TestClient(app)


def test_untrusted_proxy_header_spoof_rejected_with_401() -> None:
    client = _build_test_client(trusted_proxy_ips=[])
    resp = client.get(
        "/api/v1/auth/me",
        headers={
            "X-Authenticated-User": "DOMINIO\\atacante",
            "X-Authenticated-Groups": "GRP_BDGIS_LEITURA",
        },
    )
    assert resp.status_code == 401


def test_missing_identity_header_returns_401() -> None:
    client = _build_test_client()
    resp = client.get("/api/v1/auth/me")
    assert resp.status_code == 401


def test_authenticated_user_without_authorized_group_returns_403() -> None:
    client = _build_test_client()
    resp = client.get(
        "/api/v1/layers",
        headers={
            "X-Authenticated-User": "DOMINIO\\servidor_sem_acesso",
            "X-Authenticated-Groups": "OUTRO_GRUPO",
        },
    )
    assert resp.status_code == 403


def test_authorized_user_can_authenticate_and_list_layers() -> None:
    client = _build_test_client()
    headers = {
        "X-Authenticated-User": "DOMINIO\\servidor_ok",
        "X-Authenticated-Groups": "GRP_BDGIS_LEITURA",
    }
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["authenticated"] is True
    assert "bdgis:buildings:read" in me.json()["permissions"]

    layers = client.get("/api/v1/layers", headers=headers)
    assert layers.status_code == 200
    assert len(layers.json()["layers"]) == 1
    assert layers.json()["layers"][0]["id"] == "edificacoes-teste"


def test_spatial_query_and_pagination() -> None:
    client = _build_test_client()
    headers = {
        "X-Authenticated-User": "DOMINIO\\servidor_ok",
        "X-Authenticated-Groups": "GRP_BDGIS_LEITURA",
    }
    resp = client.post(
        "/api/v1/buildings/query/spatial",
        headers=headers,
        json={
            "layerId": "edificacoes-teste",
            "bbox": [-40.32, -20.32, -40.30, -20.30],
            "page": 1,
            "pageSize": 2,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["page"] == 1
    assert body["pageSize"] == 2
    assert body["hasMore"] is True
    assert len(body["featureCollection"]["features"]) == 2


def test_arbitrary_sql_payload_rejected_with_422() -> None:
    client = _build_test_client()
    headers = {
        "X-Authenticated-User": "DOMINIO\\servidor_ok",
        "X-Authenticated-Groups": "GRP_BDGIS_LEITURA",
    }
    resp = client.post(
        "/api/v1/buildings/query/spatial",
        headers=headers,
        json={
            "layerId": "edificacoes-teste",
            "bbox": [-40.32, -20.32, -40.30, -20.30],
            "sql": "SELECT * FROM sys.tables",
        },
    )
    assert resp.status_code == 422


def test_non_allowlisted_layer_returns_404() -> None:
    client = _build_test_client()
    headers = {
        "X-Authenticated-User": "DOMINIO\\servidor_ok",
        "X-Authenticated-Groups": "GRP_BDGIS_LEITURA",
    }
    resp = client.get("/api/v1/layers/outra-camada/schema", headers=headers)
    assert resp.status_code == 404
