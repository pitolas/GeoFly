"""Proxy FastAPI opcional para ambientes em que o navegador bloqueie CORS em serviços ArcGIS REST.

Uso em desenvolvimento/implantação própria:
    pip install fastapi uvicorn httpx
    uvicorn optional_backend.fastapi_arcgis_proxy:app --host 0.0.0.0 --port 8000

Segurança:
- Lista explícita de domínios permitidos (allowlist) — nunca funciona como proxy aberto genérico.
- Não armazena nem expõe credenciais.
"""

from urllib.parse import urlparse
import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

ALLOWED_HOSTS = {
    "gis.vitoria.es.gov.br",
}

app = FastAPI(title="GeoVix — Proxy GIS Opcional", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/api/arcgis-proxy")
async def proxy_arcgis(url: str = Query(..., description="URL completa do serviço ArcGIS REST permitido")):
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in ALLOWED_HOSTS:
        raise HTTPException(
            status_code=403,
            detail="Host não autorizado na allowlist do proxy GeoVix.",
        )

    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.get(url)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=resp.text[:400])
        return JSONResponse(content=resp.json())
