#!/usr/bin/env python3
"""
GeoVix — Rotina reproduzível de pré-processamento oficial IBGE Censo Demográfico 2022
Município alvo: Vitória (ES) — Código IBGE 3205309

Fontes oficiais utilizadas (FTP IBGE):
1. Malha de setores censitários com atributos básicos (UF ES, 2024-11-13):
   https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/malha_com_atributos/setores/gpkg/UF/ES/ES_setores_CD2022.gpkg
2. Agregados por setores censitários — Tabela Básica Brasil (revisão 2026-05-20):
   https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/Agregados_por_Setor_csv/Agregados_por_setores_basico_BR_20260520.zip
3. Dicionários oficiais de dados (IBGE):
   - Dicionario_de_dados_malha_agregados.xlsx (2024-11-13)
   - dicionario_de_dados_agregados_por_setores_censitarios_20261113.xlsx (2026-11-09)

Operações executadas:
- Filtra estritamente CD_MUN = '3205309' (Vitória / ES).
- Dissolve geometrias duplicadas por CD_SETOR em MultiPolygon único (o GeoPackage oficial
  desmembra 6 setores em múltiplas linhas mantendo o mesmo v0001/v0002; a dissolução evita dupla contagem).
- Concilia v0001..v0009 a partir do CSV básico oficial mais recente, preservando sigilo ('X', '..', '-') como null.
- Gera GeoJSON RFC 7946 (WGS84 / SIRGAS 2000 equivalente) e manifesto JSON com metadados e dicionário.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import sqlite3
import struct
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

VITORIA_CD_MUN = "3205309"

URLS = {
    "gpkg_es": "https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/malha_com_atributos/setores/gpkg/UF/ES/ES_setores_CD2022.gpkg",
    "csv_basico_br": "https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/Agregados_por_Setor_csv/Agregados_por_setores_basico_BR_20260520.zip",
    "dict_malha": "https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/malha_com_atributos/Dicionario_de_dados_malha_agregados.xlsx",
    "dict_agregados": "https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/dicionario_de_dados_agregados_por_setores_censitarios_20261113.xlsx",
}


def fetch_or_cache(url: str, cache_path: Path, force_download: bool = False) -> bytes:
    if cache_path.exists() and not force_download:
        return cache_path.read_bytes()
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "GeoVix-IBGE-Preprocessor/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = resp.read()
    cache_path.write_bytes(data)
    return data


def parse_wkb(buf: bytes, pos: int) -> tuple[dict[str, Any], int]:
    bo = buf[pos]
    endian = "<" if bo == 1 else ">"
    gtype = struct.unpack_from(endian + "I", buf, pos + 1)[0]
    pos += 5
    has_z = bool((gtype & 0x80000000) or (1000 <= gtype < 2000) or (3000 <= gtype < 4000))
    has_m = bool((gtype & 0x40000000) or (2000 <= gtype < 4000))
    base_type = (gtype & 0xFF) if gtype > 10000 else (gtype % 1000)
    dims = 2 + (1 if has_z else 0) + (1 if has_m else 0)
    coord_fmt = endian + ("d" * dims)
    coord_sz = 8 * dims

    def read_ring(p: int) -> tuple[list[list[float]], int]:
        n = struct.unpack_from(endian + "I", buf, p)[0]
        p += 4
        pts: list[list[float]] = []
        for _ in range(n):
            vals = struct.unpack_from(coord_fmt, buf, p)
            pts.append([round(vals[0], 6), round(vals[1], 6)])
            p += coord_sz
        if pts and pts[0] != pts[-1]:
            pts.append(pts[0])
        return pts, p

    if base_type == 3:  # Polygon
        nrings = struct.unpack_from(endian + "I", buf, pos)[0]
        pos += 4
        rings: list[list[list[float]]] = []
        for _ in range(nrings):
            ring, pos = read_ring(pos)
            rings.append(ring)
        return {"type": "Polygon", "coordinates": rings}, pos

    if base_type == 6:  # MultiPolygon
        npolys = struct.unpack_from(endian + "I", buf, pos)[0]
        pos += 4
        polys: list[list[list[list[float]]]] = []
        for _ in range(npolys):
            poly, pos = parse_wkb(buf, pos)
            polys.append(poly["coordinates"])
        return {"type": "MultiPolygon", "coordinates": polys}, pos

    raise ValueError(f"Tipo WKB não suportado: {gtype}")


def parse_gpkg_geom(blob: bytes) -> dict[str, Any]:
    if not blob or blob[:2] != b"GP":
        raise ValueError("Cabeçalho GeoPackage inválido")
    flags = blob[3]
    env_type = (flags >> 1) & 0x07
    env_sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
    offset = 8 + env_sizes.get(env_type, 0)
    geom, _ = parse_wkb(blob, offset)
    return geom


def parse_census_num(raw: Any, as_int: bool = False) -> int | float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        if val < 0:
            return None
        return int(round(val)) if as_int else round(val, 4)
    s = str(raw).strip()
    if not s or s in {".", "X", "x", "..", "...", "-"}:
        return None
    normalized = s.replace(" ", "")
    if "," in normalized and "." in normalized:
        normalized = normalized.replace(".", "").replace(",", ".")
    elif "," in normalized:
        normalized = normalized.replace(",", ".")
    try:
        val = float(normalized)
    except ValueError:
        return None
    if val < 0:
        return None
    return int(round(val)) if as_int else round(val, 4)


def parse_xlsx_dictionary(xlsx_bytes: bytes) -> list[dict[str, str]]:
    entries: list[dict[str, str]] = []
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as zf:
        strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root:
                strings.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))
        if "xl/worksheets/sheet1.xml" not in zf.namelist():
            return entries
        sheet = ET.fromstring(zf.read("xl/worksheets/sheet1.xml"))
        for row in sheet.iter():
            if not row.tag.endswith("}row"):
                continue
            vals: list[str] = []
            for cell in row:
                t = cell.attrib.get("t")
                v_el = next((ch for ch in cell if ch.tag.endswith("}v")), None)
                if v_el is not None and v_el.text is not None:
                    vals.append(strings[int(v_el.text)] if t == "s" else v_el.text)
            if len(vals) >= 3 and vals[0] == "Básico" and vals[1].upper().startswith("V"):
                entries.append(
                    {
                        "code": vals[1].strip(),
                        "theme": vals[0].strip(),
                        "description": vals[2].strip(),
                    }
                )
    return entries


def clean_optional_str(val: Any) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s == ".":
        return None
    return s


def main() -> None:
    parser = argparse.ArgumentParser(description="Pré-processamento oficial IBGE Censo 2022 — Vitória (3205309)")
    parser.add_argument("--cache-dir", default="/tmp/geovix_ibge_cache", help="Diretório de cache para os arquivos baixados")
    parser.add_argument("--out-dir", default="public/data", help="Diretório de saída dos arquivos otimizados")
    parser.add_argument("--force-download", action="store_true", help="Força novo download dos arquivos oficiais do IBGE")
    args = parser.parse_args()

    cache_dir = Path(args.cache_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    gpkg_path = cache_dir / "ES_setores_CD2022.gpkg"
    csv_zip_path = cache_dir / "Agregados_por_setores_basico_BR_20260520.zip"
    dict_agreg_path = cache_dir / "dicionario_de_dados_agregados_por_setores_censitarios_20261113.xlsx"

    print("[1/5] Obtendo arquivos oficiais IBGE Censo 2022...")
    gpkg_bytes = fetch_or_cache(URLS["gpkg_es"], gpkg_path, args.force_download)
    csv_zip_bytes = fetch_or_cache(URLS["csv_basico_br"], csv_zip_path, args.force_download)
    dict_agreg_bytes = fetch_or_cache(URLS["dict_agregados"], dict_agreg_path, args.force_download)

    print("[2/5] Extraindo dicionário de variáveis IBGE...")
    variable_dictionary = parse_xlsx_dictionary(dict_agreg_bytes)

    print("[3/5] Lendo CSV básico oficial (2026-05-20) para CD_MUN = 3205309...")
    csv_by_setor: dict[str, dict[str, str]] = {}
    with zipfile.ZipFile(io.BytesIO(csv_zip_bytes)) as zf:
        csv_name = next(n for n in zf.namelist() if n.lower().endswith(".csv"))
        raw_csv = zf.read(csv_name).decode("latin1")
    reader = csv.DictReader(io.StringIO(raw_csv), delimiter=";")
    for row in reader:
        cd_setor = (row.get("CD_SETOR") or "").strip()
        cd_mun = (row.get("CD_MUN") or "").strip()
        if cd_mun == VITORIA_CD_MUN or cd_setor.startswith(VITORIA_CD_MUN):
            csv_by_setor[cd_setor] = row

    print(f"    -> Registros tabulares de Vitória: {len(csv_by_setor)}")

    print("[4/5] Lendo malha GeoPackage (ES_setores_CD2022.gpkg) e dissolvendo multipartes por CD_SETOR...")
    conn = sqlite3.connect(str(gpkg_path))
    cols = [r[1] for r in conn.execute("PRAGMA table_info(ES_setores_CD2022)").fetchall()]
    rows = conn.execute(
        "SELECT * FROM ES_setores_CD2022 WHERE CD_MUN = ?", (VITORIA_CD_MUN,)
    ).fetchall()
    conn.close()

    grouped: dict[str, dict[str, Any]] = {}
    for row in rows:
        rec = {cols[i]: row[i] for i in range(len(cols)) if cols[i] not in ("id", "geom")}
        cd_setor = str(rec["CD_SETOR"]).strip()
        geom = parse_gpkg_geom(row[cols.index("geom")])
        if cd_setor not in grouped:
            grouped[cd_setor] = {"rec": rec, "polys": [], "raw_parts": 0}
        grouped[cd_setor]["raw_parts"] += 1
        if geom["type"] == "Polygon":
            grouped[cd_setor]["polys"].append(geom["coordinates"])
        else:
            grouped[cd_setor]["polys"].extend(geom["coordinates"])

    features: list[dict[str, Any]] = []
    sum_v0001 = 0
    sum_v0002 = 0
    sum_v0007 = 0
    tracts_with_pop = 0
    tracts_suppressed = 0
    dissolved_multipart_count = 0

    for cd_setor in sorted(grouped.keys()):
        entry = grouped[cd_setor]
        rec = entry["rec"]
        csv_row = csv_by_setor.get(cd_setor, {})
        if entry["raw_parts"] > 1:
            dissolved_multipart_count += 1

        v0001 = parse_census_num(csv_row.get("v0001", rec.get("v0001")), as_int=True)
        v0002 = parse_census_num(csv_row.get("v0002", rec.get("v0002")), as_int=True)
        v0003 = parse_census_num(csv_row.get("v0003", rec.get("v0003")), as_int=True)
        v0004 = parse_census_num(csv_row.get("v0004", rec.get("v0004")), as_int=True)
        v0005 = parse_census_num(csv_row.get("v0005", rec.get("v0005")), as_int=False)
        v0006 = parse_census_num(csv_row.get("v0006", rec.get("v0006")), as_int=False)
        v0007 = parse_census_num(csv_row.get("v0007", rec.get("v0007")), as_int=True)
        v0008 = parse_census_num(csv_row.get("v0008"), as_int=True)
        v0009 = parse_census_num(csv_row.get("v0009"), as_int=True)

        if v0001 is not None:
            tracts_with_pop += 1
            sum_v0001 += int(v0001)
        else:
            tracts_suppressed += 1

        if v0002 is not None:
            sum_v0002 += int(v0002)
        if v0007 is not None:
            sum_v0007 += int(v0007)

        props = {
            "CD_SETOR": cd_setor,
            "CD_MUN": VITORIA_CD_MUN,
            "NM_MUN": clean_optional_str(rec.get("NM_MUN")) or "Vitória",
            "CD_UF": clean_optional_str(rec.get("CD_UF")) or "32",
            "NM_UF": clean_optional_str(rec.get("NM_UF")) or "Espírito Santo",
            "CD_DIST": clean_optional_str(rec.get("CD_DIST")),
            "NM_DIST": clean_optional_str(rec.get("NM_DIST")),
            "CD_SUBDIST": clean_optional_str(rec.get("CD_SUBDIST")),
            "NM_SUBDIST": clean_optional_str(rec.get("NM_SUBDIST")),
            "CD_BAIRRO": clean_optional_str(rec.get("CD_BAIRRO")),
            "NM_BAIRRO": clean_optional_str(rec.get("NM_BAIRRO")),
            "SITUACAO": clean_optional_str(rec.get("SITUACAO")),
            "CD_SIT": clean_optional_str(rec.get("CD_SIT")),
            "CD_TIPO": clean_optional_str(rec.get("CD_TIPO")),
            "CD_FCU": clean_optional_str(rec.get("CD_FCU")),
            "NM_FCU": clean_optional_str(rec.get("NM_FCU")),
            "AREA_KM2": round(float(rec.get("AREA_KM2") or 0.0), 7),
            "v0001": v0001,
            "v0002": v0002,
            "v0003": v0003,
            "v0004": v0004,
            "v0005": v0005,
            "v0006": v0006,
            "v0007": v0007,
            "v0008": v0008,
            "v0009": v0009,
        }

        polys = entry["polys"]
        geom_out = (
            {"type": "Polygon", "coordinates": polys[0]}
            if len(polys) == 1
            else {"type": "MultiPolygon", "coordinates": polys}
        )
        features.append({"type": "Feature", "properties": props, "geometry": geom_out})

    geojson_obj = {
        "type": "FeatureCollection",
        "name": "IBGE_Censo_2022_Setores_Censitarios_Vitoria_3205309",
        "features": features,
    }
    geojson_text = json.dumps(geojson_obj, ensure_ascii=False, separators=(",", ":"))
    geojson_path = out_dir / "ibge_censo2022_vitoria_setores.geojson"
    geojson_path.write_text(geojson_text, encoding="utf-8")

    metadata_obj = {
        "schemaVersion": "geovix-ibge-censo2022-v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "municipalityCode": VITORIA_CD_MUN,
        "municipalityName": "Vitória",
        "stateUf": "ES",
        "referenceYear": 2022,
        "sourceCrs": "EPSG:4674 (SIRGAS 2000 — coordenadas geográficas equivalentes a WGS84)",
        "sources": {
            "geometryMesh": {
                "label": "IBGE Malha de Setores Censitários com Atributos (ES_setores_CD2022.gpkg)",
                "versionDate": "2024-11-13",
                "url": URLS["gpkg_es"],
                "sha256": hashlib.sha256(gpkg_bytes).hexdigest(),
            },
            "statisticalAggregates": {
                "label": "IBGE Agregados por Setores Censitários — Tabela Básica (Agregados_por_setores_basico_BR_20260520.zip)",
                "versionDate": "2026-05-20",
                "url": URLS["csv_basico_br"],
                "sha256": hashlib.sha256(csv_zip_bytes).hexdigest(),
            },
            "variableDictionary": {
                "label": "IBGE Dicionário de Dados — Agregados por Setores Censitários",
                "versionDate": "2026-11-09",
                "url": URLS["dict_agregados"],
                "sha256": hashlib.sha256(dict_agreg_bytes).hexdigest(),
            },
        },
        "processingNotes": [
            f"Filtragem estrita por CD_MUN = '{VITORIA_CD_MUN}'.",
            f"Dissolução geométrica por CD_SETOR: {len(rows)} feições brutas no GeoPackage consolidadas em {len(features)} setores únicos ({dissolved_multipart_count} setores multipartes unificados sem duplicar população).",
            "Preservação de células sigilosas ('X', '..', '-') como null (nunca convertidas em zero).",
        ],
        "summary": {
            "totalRawGpkgRows": len(rows),
            "uniqueTractsCount": len(features),
            "dissolvedMultipartTractsCount": dissolved_multipart_count,
            "tractsWithPopulationCount": tracts_with_pop,
            "tractsSuppressedOrNullCount": tracts_suppressed,
            "totalPopulationV0001": sum_v0001,
            "totalHouseholdsV0002": sum_v0002,
            "totalOccupiedHouseholdsV0007": sum_v0007,
        },
        "variableDictionary": variable_dictionary,
    }
    metadata_path = out_dir / "ibge_censo2022_vitoria_metadata.json"
    metadata_path.write_text(json.dumps(metadata_obj, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[5/5] Concluído:")
    print(f"    -> GeoJSON: {geojson_path} ({len(geojson_text) / 1024:.1f} KB)")
    print(f"    -> Metadados: {metadata_path}")
    print(f"    -> Setores únicos: {len(features)} | Com população: {tracts_with_pop} | Pop total (v0001): {sum_v0001} | Dom total (v0002): {sum_v0002} | Dom ocupados (v0007): {sum_v0007}")


if __name__ == "__main__":
    main()
