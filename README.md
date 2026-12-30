# GeoVix

Plataforma web open source de análise geoespacial, planejamento urbano, arquitetura, modelagem 3D e análise ambiental, desenvolvida integralmente em português brasileiro e centralizada inicialmente em **Vitória, Espírito Santo (Brasil)**.

## Tecnologias Utilizadas (Código Aberto)

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Cartografia Web 2D/3D**: MapLibre GL JS
- **Geoprocessamento no Navegador**: Turf.js
- **Sistemas de Referência Espacial**: Proj4 (`EPSG:4326` WGS 84 e `EPSG:31984` SIRGAS 2000 / UTM zona 24S)
- **Conversão de Formatos Vetoriais**: `@tmcw/togeojson` e JSZip (GeoJSON, KML, KMZ, GPX)
- **Persistência Local**: IndexedDB (`idb`)
- **Fontes de Dados Abertas**: OpenStreetMap (Tiles, Nominatim, Overpass API), OpenFreeMap (Positron/Liberty/Dark), OpenTopoMap, MapLibre Demo Tiles e Open-Meteo Elevation

## Execução Local (Windows 11 e Linux)

### Pré-requisitos

- **Node.js** 20 LTS ou superior (`node -v`)
- **npm** 10 ou superior (`npm -v`)

### Passos de Instalação

1. Clone ou extraia o código-fonte do projeto em uma pasta local (ex.: `C:\Projetos\geovix`).
2. Abra o PowerShell ou Terminal na raiz do projeto e instale as dependências:

```bash
npm install
```

3. (Opcional) Copie `.env.example` para `.env` caso queira definir variáveis de ambiente locais. A aplicação funciona sem chaves pagas ou dependências externas obrigatórias de IA.
4. Inicie o servidor de desenvolvimento na porta `3000`:

```bash
npm run dev
```

5. Acesse no navegador: `http://localhost:3000`

### Build de Produção

```bash
npm run build
npm run preview
```

Os arquivos estáticos gerados em `dist/` podem ser servidos por Nginx, Caddy, Apache ou empacotados em contêiner Docker.

## Estrutura de Pastas

```text
├── config/
│   └── sources.example.json    # Exemplo de fontes cartográficas configuráveis
├── src/
│   ├── components/             # Barra superior, painéis laterais, mapa e modais
│   ├── constants/              # Configurações iniciais (Vitória-ES) e mapas base
│   ├── services/               # Importadores, exportadores, IndexedDB e APIs abertas
│   ├── types/                  # Contratos TypeScript da plataforma
│   ├── utils/                  # Conversões CRS (Proj4) e cálculos Turf.js
│   ├── App.tsx                 # Orquestração principal da aplicação
│   ├── index.css               # Estilos Tailwind v4 e tema claro/escuro
│   └── main.tsx                # Ponto de entrada React + MapLibre CSS
├── index.html
├── LICENSE                     # Licença MIT
├── MANUAL.md                   # Manual de utilização (Fase 1)
├── package.json
└── README.md
```

## Roteiro de Desenvolvimento por Fases

- **Fase 1 (Concluída)**: Interface completa, mapa MapLibre 2D/3D em Vitória-ES, gerenciador de camadas e grupos, busca Nominatim, desenho e medição, delimitação de área de estudo, carregamento real do OpenStreetMap via Overpass API, conexão OGC/ArcGIS básica, importação GeoJSON/KML/KMZ/GPX, simbologia simples/categorizada/graduada, CRS WGS84/SIRGAS 2000 UTM 24S, persistência IndexedDB e exportação PNG/GeoJSON/CSV.
- **Fase 2 (Planejada)**: Operações de interseção avançada, perfis topográficos por MDE GeoTIFF e backend FastAPI/PostGIS.
- **Fase 3 (Planejada)**: Modelagem 3D com Three.js, importação GLB/glTF/OBJ sobre terreno e exportação GLB.
- **Fase 4 (Planejada)**: Análise solar e sombras (SunCalc), visibilidade/isovistas, clima histórico (Open-Meteo) e acessibilidade por rede.
- **Fase 5 (Planejada)**: Diagramas explodidos, cortes/seções arquitetônicas e relatórios automáticos PDF em A4.

## Licença

Distribuído sob a licença **MIT**. Veja o arquivo `LICENSE` para mais detalhes.
