# Manual de Utilização — GeoVix

## 1. Visão Geral da Interface

- **Barra Superior**: Controles de projeto (*Novo*, *Abrir*, *Salvar*), *Importar*, *Exportar*, *Configurações*, *Ajuda* e alternância **2D / 3D**. Clique no nome do projeto para renomeá-lo.
- **Painel Esquerdo**:
  - **Camadas**: Ativa/desativa visibilidade, reordena desenho (para cima/baixo), enquadra a extensão da camada, cria grupos e conecta fontes às camadas municipais pré-estruturadas de Vitória (ES).
  - **Desenho**: Selecionar/inspecionar feições, desenhar Polígono, Retângulo, Linha, Ponto, Medir Distância/Área, Consultar Altitude e Delimitar Área de Estudo + **CARREGAR DADOS DA ÁREA** (OpenStreetMap).
  - **Fontes**: Alterna entre mapas base abertos (OpenFreeMap Positron/Liberty/Dark, OpenStreetMap, OpenTopoMap, MapLibre Demo Tiles) ou URL XYZ própria, além de conectar serviços externos (GeoJSON, WFS, WMS, ArcGIS FeatureServer).
- **Mapa Central**: Navegação por arraste e roda do mouse. Use **botão direito + arraste** (ou `Ctrl + arraste`) para inclinar e rotacionar em 3D. Use a barra de busca no canto superior esquerdo para localizar qualquer endereço via Nominatim.
- **Painel Direito**:
  - **Propriedades**: Transparência, cores, espessura, simbologia (Simples, Categorizada, Graduada), configuração de extrusão 3D (`height` / `building:levels`), filtros por atributos e estilos salvos.
  - **Inspeção & Dados**: Atributos reais da feição clicada, área/perímetro/comprimento/centroide, criação de *Buffer* e estatísticas quantitativas da camada ativa.
- **Barra Inferior**: Coordenadas em tempo real (clique no código EPSG para alternar entre **WGS 84** e **SIRGAS 2000 UTM Zona 24S**), escala gráfica e numérica, leitura de medição/altitude e status das consultas.

## 2. Como Delimitar uma Área e Carregar Dados Reais

1. No Painel Esquerdo, acesse a aba **Desenho**.
2. Escolha **Polígono** ou **Retângulo** e trace a área desejada no mapa (ou clique em **Por coordenadas**).
3. Marque as categorias desejadas (Edificações, Sistema viário, Áreas verdes, Hidrografia, Equipamentos).
4. Clique em **CARREGAR DADOS DA ÁREA**. Os dados reais serão baixados da API Overpass do OpenStreetMap e organizados automaticamente como camadas vetoriais.

## 3. Como Salvar e Exportar

- Clique em **Salvar** na barra superior para gravar o projeto no banco local **IndexedDB** do navegador.
- Clique em **Exportar** para baixar a prancha do mapa em **PNG**, exportar camadas em **GeoJSON**, tabelas de atributos com métricas calculadas em **CSV** (compatível com Excel) ou o projeto completo em **`.geovix.json`** (mantendo compatibilidade para abrir arquivos `.geoarch.json` salvos anteriormente).
