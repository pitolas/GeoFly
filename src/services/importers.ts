import * as toGeoJSON from '@tmcw/togeojson';
import JSZip from 'jszip';
import type {Feature, FeatureCollection, Geometry} from 'geojson';
import type {GeoArchProject, LayerStyle} from '../types/geoarch';

export interface ImportedVectorResult {
  name: string;
  format: 'geojson' | 'kml' | 'kmz' | 'gpx';
  data: FeatureCollection<Geometry>;
  warnings: string[];
}

function normalizeToFeatureCollection(parsed: unknown): FeatureCollection<Geometry> {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('O conteúdo do arquivo não é um objeto geográfico válido.');
  }
  const obj = parsed as {type?: string; features?: unknown[]; geometry?: Geometry; properties?: Record<string, unknown>};

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    const valid = (obj.features as Feature<Geometry>[]).filter(
      (f) => f && f.type === 'Feature' && f.geometry && typeof f.geometry.type === 'string',
    );
    return {type: 'FeatureCollection', features: valid};
  }
  if (obj.type === 'Feature' && obj.geometry) {
    return {
      type: 'FeatureCollection',
      features: [obj as Feature<Geometry>],
    };
  }
  if (typeof obj.type === 'string' && 'coordinates' in obj) {
    return {
      type: 'FeatureCollection',
      features: [{type: 'Feature', properties: {}, geometry: obj as Geometry}],
    };
  }
  throw new Error('Estrutura GeoJSON não reconhecida. Esperado FeatureCollection, Feature ou Geometry.');
}

export async function importVectorFile(file: File): Promise<ImportedVectorResult> {
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const warnings: string[] = [];

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Não foi possível interpretar o JSON. Verifique a sintaxe do arquivo.');
    }
    const fc = normalizeToFeatureCollection(parsed);
    if (fc.features.length === 0) {
      warnings.push('O arquivo foi carregado, mas não contém feições geométricas válidas.');
    }
    return {name: baseName, format: 'geojson', data: fc, warnings};
  }

  if (lower.endsWith('.kml')) {
    const text = await file.text();
    const xml = new DOMParser().parseFromString(text, 'text/xml');
    const parseError = xml.querySelector('parsererror');
    if (parseError) {
      throw new Error('Arquivo KML inválido ou malformado.');
    }
    const fc = normalizeToFeatureCollection(toGeoJSON.kml(xml));
    return {name: baseName, format: 'kml', data: fc, warnings};
  }

  if (lower.endsWith('.kmz')) {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlEntry = Object.values(zip.files).find(
      (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.kml'),
    );
    if (!kmlEntry) {
      throw new Error('Nenhum arquivo .kml encontrado dentro do pacote KMZ.');
    }
    const kmlText = await kmlEntry.async('text');
    const xml = new DOMParser().parseFromString(kmlText, 'text/xml');
    const fc = normalizeToFeatureCollection(toGeoJSON.kml(xml));
    return {name: baseName, format: 'kmz', data: fc, warnings};
  }

  if (lower.endsWith('.gpx')) {
    const text = await file.text();
    const xml = new DOMParser().parseFromString(text, 'text/xml');
    const parseError = xml.querySelector('parsererror');
    if (parseError) {
      throw new Error('Arquivo GPX inválido ou malformado.');
    }
    const fc = normalizeToFeatureCollection(toGeoJSON.gpx(xml));
    return {name: baseName, format: 'gpx', data: fc, warnings};
  }

  throw new Error(
    'Formato não suportado na Fase 1. Utilize arquivos GeoJSON (.geojson, .json), KML (.kml), KMZ (.kmz) ou GPX (.gpx).',
  );
}

export async function importProjectFile(file: File): Promise<GeoArchProject> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Arquivo de projeto inválido (JSON corrompido).');
  }
  const proj = parsed as Partial<GeoArchProject>;
  if (!proj || !proj.id || !Array.isArray(proj.layers) || !proj.camera) {
    throw new Error('O arquivo selecionado não corresponde a um projeto válido do GeoVix.');
  }
  return proj as GeoArchProject;
}

export async function importStyleFile(file: File): Promise<LayerStyle> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Arquivo de estilo JSON inválido.');
  }
  const style = parsed as Partial<LayerStyle>;
  if (!style || typeof style.fillColor !== 'string' || typeof style.opacity !== 'number') {
    throw new Error('O arquivo JSON não possui as propriedades esperadas de estilo do GeoVix.');
  }
  return style as LayerStyle;
}
