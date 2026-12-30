"""Adaptadores somente leitura para consulta ao BDGIS (SQL Server) e mock exclusivo de teste."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Tuple

from .config import LayerAllowlistEntry, Settings
from .security import quote_sql_identifier


class BdgisAdapterError(RuntimeError):
    """Erro seguro para falha de comunicação com o repositório institucional."""


class BdgisBuildingAdapter(ABC):
    @abstractmethod
    def query_by_bbox(
        self,
        layer: LayerAllowlistEntry,
        bbox: Tuple[float, float, float, float],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        """Retorna (features_geojson, total_estimado, has_more, warnings)."""

    @abstractmethod
    def query_by_cadastral_codes(
        self,
        layer: LayerAllowlistEntry,
        cadastral_codes: List[str],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        """Retorna (features_geojson, total_estimado, has_more, warnings)."""


def _wkt_to_geojson_geometry(wkt: str | None) -> Dict[str, Any] | None:
    if not wkt:
        return None
    try:
        from shapely import wkt as shapely_wkt
        from shapely.geometry import mapping

        geom = shapely_wkt.loads(wkt)
        return mapping(geom)
    except Exception:
        return None


class SqlServerBdgisAdapter(BdgisBuildingAdapter):
    """
    Adaptador real para Microsoft SQL Server / BDGIS via pyodbc.
    - Exclusivamente somente leitura (ApplicationIntent=ReadOnly).
    - Modelo A: Trusted_Connection=yes (identidade Windows delegada via Kerberos).
    - Modelo B: identidade Windows/gMSA dedicada da conta de serviço do processo.
    - Queries 100% parametrizadas com allowlist de schema/tabela/colunas.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def _build_connection_string(self) -> str:
        if not self._settings.sql_server_host or not self._settings.sql_server_database:
            raise BdgisAdapterError(
                "Parâmetros SQL Server não configurados pela equipe de TI."
            )
        encrypt = "yes" if self._settings.sql_server_encrypt else "no"
        trust_cert = "yes" if self._settings.sql_trust_server_cert else "no"
        return (
            f"DRIVER={{{self._settings.sql_server_driver}}};"
            f"SERVER={self._settings.sql_server_host};"
            f"DATABASE={self._settings.sql_server_database};"
            "Trusted_Connection=yes;"
            "ApplicationIntent=ReadOnly;"
            f"Encrypt={encrypt};"
            f"TrustServerCertificate={trust_cert};"
        )

    def _connect(self):
        try:
            import pyodbc
        except ImportError as exc:
            raise BdgisAdapterError("Driver pyodbc não disponível neste ambiente.") from exc
        return pyodbc.connect(
            self._build_connection_string(),
            timeout=self._settings.sql_query_timeout_seconds,
            readonly=True,
        )

    def _select_clause(self, layer: LayerAllowlistEntry) -> Tuple[str, List[str]]:
        field_names = [f.name for f in layer.fields]
        quoted_fields = ", ".join(quote_sql_identifier(n) for n in field_names)
        geom_col = quote_sql_identifier(layer.geometry_column)
        return f"{quoted_fields}, {geom_col}.STAsText() AS __geom_wkt", field_names

    def _rows_to_features(
        self, rows: List[Any], field_names: List[str]
    ) -> List[Dict[str, Any]]:
        features: List[Dict[str, Any]] = []
        for row in rows:
            props: Dict[str, Any] = {}
            for idx, name in enumerate(field_names):
                val = row[idx]
                props[name] = val.isoformat() if hasattr(val, "isoformat") else val
            geom_wkt = row[len(field_names)]
            geom = _wkt_to_geojson_geometry(geom_wkt)
            if geom is None:
                continue
            features.append({"type": "Feature", "properties": props, "geometry": geom})
        return features

    def query_by_bbox(
        self,
        layer: LayerAllowlistEntry,
        bbox: Tuple[float, float, float, float],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        select_sql, field_names = self._select_clause(layer)
        table_ref = f"{quote_sql_identifier(layer.schema)}.{quote_sql_identifier(layer.table)}"
        geom_col = quote_sql_identifier(layer.geometry_column)
        order_col = quote_sql_identifier(field_names[0])

        min_lon, min_lat, max_lon, max_lat = bbox
        envelope_wkt = (
            f"POLYGON(({min_lon} {min_lat}, {max_lon} {min_lat}, "
            f"{max_lon} {max_lat}, {min_lon} {max_lat}, {min_lon} {min_lat}))"
        )
        offset = (page - 1) * page_size
        fetch_limit = page_size + 1

        sql = (
            f"SELECT {select_sql} "
            f"FROM {table_ref} WITH (NOLOCK) "
            f"WHERE {geom_col}.STIntersects(geometry::STGeomFromText(?, ?)) = 1 "
            f"ORDER BY {order_col} "
            f"OFFSET ? ROWS FETCH NEXT ? ROWS ONLY"
        )
        params = (envelope_wkt, layer.geometry_srid, offset, fetch_limit)

        with self._connect() as conn:
            conn.timeout = self._settings.sql_query_timeout_seconds
            cursor = conn.cursor()
            cursor.execute(sql, params)
            rows = cursor.fetchall()

        has_more = len(rows) > page_size
        trimmed = rows[:page_size]
        features = self._rows_to_features(trimmed, field_names)
        warnings = [
            "Consulta SQL Server parametrizada e executada em modo somente leitura.",
            "Confirme com a TI a reprojeção de envelope WGS84 para o SRID nativo da camada antes de produção.",
        ]
        return features, None, has_more, warnings

    def query_by_cadastral_codes(
        self,
        layer: LayerAllowlistEntry,
        cadastral_codes: List[str],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        cadastral_field = next(
            (
                f.name
                for f in layer.fields
                if "insc" in f.name.lower() or "cadastr" in f.name.lower()
            ),
            None,
        )
        if not cadastral_field:
            raise BdgisAdapterError(
                "A camada autorizada não possui campo de inscrição cadastral declarado na allowlist."
            )

        select_sql, field_names = self._select_clause(layer)
        table_ref = f"{quote_sql_identifier(layer.schema)}.{quote_sql_identifier(layer.table)}"
        order_col = quote_sql_identifier(field_names[0])
        code_col = quote_sql_identifier(cadastral_field)

        placeholders = ", ".join("?" for _ in cadastral_codes)
        offset = (page - 1) * page_size
        fetch_limit = page_size + 1

        sql = (
            f"SELECT {select_sql} "
            f"FROM {table_ref} WITH (NOLOCK) "
            f"WHERE {code_col} IN ({placeholders}) "
            f"ORDER BY {order_col} "
            f"OFFSET ? ROWS FETCH NEXT ? ROWS ONLY"
        )
        params = (*cadastral_codes, offset, fetch_limit)

        with self._connect() as conn:
            conn.timeout = self._settings.sql_query_timeout_seconds
            cursor = conn.cursor()
            cursor.execute(sql, params)
            rows = cursor.fetchall()

        has_more = len(rows) > page_size
        trimmed = rows[:page_size]
        features = self._rows_to_features(trimmed, field_names)
        return features, None, has_more, [
            "Consulta cadastral SQL Server parametrizada e somente leitura."
        ]


class TestMockBdgisAdapter(BdgisBuildingAdapter):
    """
    EXCLUSIVO PARA TESTES AUTOMATIZADOS.
    Fornece feições sintéticas claramente identificadas — NÃO representa dados reais do BDGIS.
    """

    def __init__(self, features: List[Dict[str, Any]] | None = None) -> None:
        self._features = features if features is not None else [
            {
                "type": "Feature",
                "properties": {
                    "OBJECTID": i,
                    "inscricao_cadastral": f"00.00.000.{i:04d}",
                    "area_construida_total": 300.0 + i * 25.0,
                    "area_computavel": 240.0 + i * 20.0,
                    "area_projecao": 120.0,
                    "pavimentos": 3,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [-40.310 + i * 0.0002, -20.310],
                            [-40.30985 + i * 0.0002, -20.310],
                            [-40.30985 + i * 0.0002, -20.30985],
                            [-40.310 + i * 0.0002, -20.30985],
                            [-40.310 + i * 0.0002, -20.310],
                        ]
                    ],
                },
            }
            for i in range(1, 6)
        ]

    @staticmethod
    def _intersects_bbox(feature: Dict[str, Any], bbox: Tuple[float, float, float, float]) -> bool:
        min_lon, min_lat, max_lon, max_lat = bbox
        ring = feature["geometry"]["coordinates"][0]
        lons = [pt[0] for pt in ring]
        lats = [pt[1] for pt in ring]
        return not (
            max(lons) < min_lon
            or min(lons) > max_lon
            or max(lats) < min_lat
            or min(lats) > max_lat
        )

    def query_by_bbox(
        self,
        layer: LayerAllowlistEntry,
        bbox: Tuple[float, float, float, float],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        matched = [f for f in self._features if self._intersects_bbox(f, bbox)]
        start = (page - 1) * page_size
        end = start + page_size
        page_items = matched[start:end]
        return (
            page_items,
            len(matched),
            end < len(matched),
            ["EXCLUSIVO PARA TESTES — dados sintéticos (TestMockBdgisAdapter)."],
        )

    def query_by_cadastral_codes(
        self,
        layer: LayerAllowlistEntry,
        cadastral_codes: List[str],
        page: int,
        page_size: int,
    ) -> Tuple[List[Dict[str, Any]], int | None, bool, List[str]]:
        wanted = set(cadastral_codes)
        matched = [
            f
            for f in self._features
            if str(f["properties"].get("inscricao_cadastral", "")) in wanted
        ]
        start = (page - 1) * page_size
        end = start + page_size
        page_items = matched[start:end]
        return (
            page_items,
            len(matched),
            end < len(matched),
            ["EXCLUSIVO PARA TESTES — dados sintéticos (TestMockBdgisAdapter)."],
        )
