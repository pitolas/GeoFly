# Guia de Implantação Institucional — Motor Valhalla em Produção (PMV / GeoVix)

Este documento descreve a arquitetura de referência para implantação de uma instância própria do **Valhalla Routing Engine** em servidor da Prefeitura Municipal de Vitória (PMV), utilizando **Docker**, recorte da malha viária do OpenStreetMap para Vitória e Região Metropolitana da Grande Vitória (RMGV) e proxy reverso HTTPS com Nginx.

> **Importante:** Este repositório **não realiza instalações automáticas** nos servidores da PMV. Os arquivos em `deploy/valhalla/` servem como especificação técnica pronta para uso pela equipe de infraestrutura institucional.

---

## 1. Arquitetura Híbrida do GeoVix

O módulo **Isócronas** do GeoVix suporta dois ambientes configuráveis sem alteração de código-fonte:

| Ambiente | Variável `VITE_VALHALLA_ENV` | Motor / Endpoint | Comportamento |
| :--- | :--- | :--- | :--- |
| **Ambiente 1 — Desenvolvimento e Testes** | `development` | `https://valhalla1.openstreetmap.de` (FOSSGIS) | Cache local (15 min), controle de taxa no cliente (`>= 1,1 s`), cabeçalho `X-Client-Id` e respeito estrito a HTTP `429`. |
| **Ambiente 2 — Produção Institucional (PMV)** | `production` | `VITE_VALHALLA_URL` (ex.: `https://valhalla.vitoria.es.gov.br`) | **Não realiza fallback silencioso** para o servidor público FOSSGIS caso o servidor institucional esteja ausente ou indisponível, salvo se `VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK=true` for explicitamente autorizado. |

### Variáveis de Ambiente para Build de Produção

Configure no pipeline de build do GeoVix (`.env.production`):

```bash
VITE_VALHALLA_ENV="production"
VITE_VALHALLA_URL="https://valhalla.vitoria.es.gov.br"
VITE_VALHALLA_PUBLIC_URL="https://valhalla1.openstreetmap.de"
VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK="false"
VITE_VALHALLA_TIMEOUT_MS="18000"
VITE_VALHALLA_CLIENT_ID="geovix-pmv-prod"
```

---

## 2. Preparação do Recorte OSM (Vitória e RMGV)

Embora a imagem `ghcr.io/gis-ops/docker-valhalla/valhalla` aceite baixar o `.osm.pbf` da região Sudeste do Brasil (`sudeste-latest.osm.pbf` da Geofabrik), em produção recomenda-se gerar previamente um recorte compacto contendo **Vitória e municípios limítrofes** (Serra, Vila Velha, Cariacica, Viana) para acelerar a compilação de *tiles* para poucos segundos e reduzir o consumo de RAM/disco:

```bash
# 1. Baixar o extrato Sudeste (ou Espírito Santo, se disponível no espelho interno)
curl -L -o sudeste-latest.osm.pbf \
  https://download.geofabrik.de/south-america/brazil/sudeste-latest.osm.pbf

# 2. Recortar a área da Grande Vitória com osmium-tool (-40.55,-20.48,-40.20,-20.12)
osmium extract -b -40.55,-20.48,-40.20,-20.12 \
  sudeste-latest.osm.pbf \
  -o deploy/valhalla/custom_files/vitoria-rmgv.osm.pbf --overwrite
```

Com o arquivo `vitoria-rmgv.osm.pbf` presente em `deploy/valhalla/custom_files/`, remova ou deixe vazia a variável `tile_urls` no `docker-compose.yml` para operação 100% *offline* na rede da PMV.

---

## 3. Persistência dos Tiles e Docker Compose

O arquivo [`deploy/valhalla/docker-compose.yml`](../deploy/valhalla/docker-compose.yml) monta `./custom_files:/custom_files`, garantindo que:

1. Na primeira subida, o Valhalla gera `valhalla_tiles.tar`, `admins.sqlite`, `timezones.sqlite` e `valhalla.json`.
2. Nas reinicializações seguintes (`use_tiles_ignore_pbf=True` e `force_rebuild=False`), o serviço reutiliza diretamente o pacote `valhalla_tiles.tar` em disco e fica operacional em segundos.
3. O container escuta somente em `127.0.0.1:8002`, isolado da rede externa, sendo exposto apenas pelo proxy reverso TLS.

Subida inicial em servidor Linux com Docker Compose v2:

```bash
cd deploy/valhalla
mkdir -p custom_files
docker compose up -d
docker compose logs -f valhalla
```

---

## 4. Estratégia de Atualização Semanal / Mensal da Malha Viária (Zero Downtime)

Para atualizar a malha viária do OpenStreetMap sem interromper o atendimento aos usuários do GeoVix:

1. **Construção em diretório *staging***: execute um container temporário apontando para `./custom_files_next/` com o novo `.osm.pbf` e `serve_tiles=False` para compilar `valhalla_tiles.tar` fora de produção.
2. **Validação prévia**: suba uma instância de homologação na porta `8003` e teste `/status` e `/isochrone`.
3. **Troca atômica (*blue-green* simples)**:
   ```bash
   mv custom_files/valhalla_tiles.tar custom_files/valhalla_tiles.tar.bak
   mv custom_files_next/valhalla_tiles.tar custom_files/valhalla_tiles.tar
   docker compose restart valhalla
   ```
4. **Rollback imediato**: caso haja anomalia no grafo, restaure `valhalla_tiles.tar.bak` e reinicie o serviço.

---

## 5. Proxy Reverso HTTPS, CORS e Controle de Acesso

O arquivo [`deploy/valhalla/nginx-valhalla.conf`](../deploy/valhalla/nginx-valhalla.conf) define:

- **TLS 1.2 / 1.3** obrigatório com redirecionamento HTTP → HTTPS;
- **CORS restrito** aos domínios institucionais da PMV (`https://geovix.vitoria.es.gov.br` e `https://sig.vitoria.es.gov.br`), permitindo apenas os cabeçalhos `Content-Type` e `X-Client-Id` utilizados pelo GeoVix;
- **Superfície reduzida**: apenas `GET /status` e `POST /isochrone` são publicados; rotas pesadas (`/sources_to_targets`, `/optimized_route`) respondem HTTP `403`;
- **Rate-limiting por IP**: `10 req/s` (`burst=20`) para `/isochrone` retornando HTTP `429` explícito, além de `client_max_body_size 32k`.

Se o servidor ficar restrito à intranet/VPN da PMV, adicione diretivas `allow 10.0.0.0/8; deny all;` nos blocos `location` do Nginx.

---

## 6. Monitoramento e Saúde do Serviço

- **Healthcheck Docker**: executa `curl -sf http://localhost:8002/status` a cada 30s.
- **Monitoramento externo (Zabbix / Prometheus Blackbox Exporter)**:
  - Consultar `GET https://valhalla.vitoria.es.gov.br/status` esperando HTTP `200` e JSON contendo `"isochrone"` em `available_actions` e timestamp `tileset_last_modified` atualizado.
- **Métricas de proxy**: monitorar códigos HTTP `429`, `400`, `502`/`504` e latência `p95` em `/var/log/nginx/valhalla_access.log`.

---

## 7. Comandos de Validação (`curl`) Pós-Implantação

### Verificar status e versão do motor

```bash
curl -sS https://valhalla.vitoria.es.gov.br/status | jq '{version, tileset_last_modified, available_actions}'
```

### Testar cálculo de isócrona (5, 10 e 15 min — Caminhada padrão 4,8 km/h no Centro de Vitória)

```bash
curl -sS -X POST https://valhalla.vitoria.es.gov.br/isochrone \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: geovix-ops-check" \
  -d '{
    "locations": [{"lat": -20.3155, "lon": -40.3128}],
    "costing": "pedestrian",
    "costing_options": {"pedestrian": {"walking_speed": 4.8}},
    "contours": [{"time": 5}, {"time": 10}, {"time": 15}],
    "polygons": true,
    "denoise": 0.3,
    "generalize": 25
  }' | jq '{type, contours: [.features[].properties.contour]}'
```

### Testar mobilidade reduzida (3,0 km/h)

```bash
curl -sS -X POST https://valhalla.vitoria.es.gov.br/isochrone \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: geovix-ops-check" \
  -d '{
    "locations": [{"lat": -20.3155, "lon": -40.3128}],
    "costing": "pedestrian",
    "costing_options": {"pedestrian": {"walking_speed": 3.0}},
    "contours": [{"time": 5}, {"time": 10}, {"time": 15}],
    "polygons": true,
    "denoise": 0.3,
    "generalize": 25
  }' | jq '{type, contours: [.features[].properties.contour]}'
```
