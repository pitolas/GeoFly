import {openDB} from 'idb';
import type {LocalMdtLayerConfig, LocalMdtMetadata} from '../types/geoarch';
import type {LocalMdtRuntimeDataset} from './localMdtRaster';

const DB_NAME = 'geovix-local-mdt-db';
const DB_VERSION = 1;
const STORE_NAME = 'local-mdts';

interface StoredLocalMdtRecord {
  id: string;
  metadata: LocalMdtMetadata;
  projCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857';
  dataBuffer: ArrayBuffer;
  config: Omit<LocalMdtLayerConfig, 'metadata'>;
}

async function getDb() {
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'id'});
      }
    },
  });
}

export async function saveLocalMdtToIdb(
  dataset: LocalMdtRuntimeDataset,
  config: LocalMdtLayerConfig,
): Promise<{saved: boolean; warning?: string}> {
  if (typeof indexedDB === 'undefined') {
    return {
      saved: false,
      warning: 'IndexedDB indisponível neste ambiente — MDT mantido apenas em memória na sessão.',
    };
  }
  try {
    const db = await getDb();
    // Copia o slice exato para garantir ArrayBuffer isolado e compatível com structured clone
    const copyBuf = dataset.data.buffer.slice(
      dataset.data.byteOffset,
      dataset.data.byteOffset + dataset.data.byteLength,
    ) as ArrayBuffer;

    const record: StoredLocalMdtRecord = {
      id: dataset.id,
      metadata: {...dataset.metadata, persistedInIndexedDb: true},
      projCrs: dataset.projCrs,
      dataBuffer: copyBuf,
      config: {
        id: config.id,
        visible: config.visible,
        opacity: config.opacity,
        palette: config.palette,
        useAsTerrain3d: config.useAsTerrain3d,
      },
    };
    await db.put(STORE_NAME, record);
    return {saved: true};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      saved: false,
      warning: `Não foi possível salvar no IndexedDB (limite de armazenamento do navegador): ${msg}. O MDT permanece ativo apenas nesta sessão.`,
    };
  }
}

export async function loadAllLocalMdtsFromIdb(): Promise<
  Array<{dataset: LocalMdtRuntimeDataset; config: LocalMdtLayerConfig}>
> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await getDb();
    const records = (await db.getAll(STORE_NAME)) as StoredLocalMdtRecord[];
    return records.map((rec) => ({
      dataset: {
        id: rec.id,
        projCrs: rec.projCrs,
        metadata: {...rec.metadata, persistedInIndexedDb: true},
        data: new Float32Array(rec.dataBuffer),
      },
      config: {
        ...rec.config,
        metadata: {...rec.metadata, persistedInIndexedDb: true},
      },
    }));
  } catch {
    return [];
  }
}

export async function updateLocalMdtConfigInIdb(
  config: LocalMdtLayerConfig,
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await getDb();
    const existing = (await db.get(STORE_NAME, config.id)) as StoredLocalMdtRecord | undefined;
    if (!existing) return;
    existing.config = {
      id: config.id,
      visible: config.visible,
      opacity: config.opacity,
      palette: config.palette,
      useAsTerrain3d: config.useAsTerrain3d,
    };
    await db.put(STORE_NAME, existing);
  } catch {
    // falha silenciosa (sessão continua funcionando)
  }
}

export async function deleteLocalMdtFromIdb(id: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await getDb();
    await db.delete(STORE_NAME, id);
  } catch {
    // ignora
  }
}
