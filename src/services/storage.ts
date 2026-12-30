import {openDB, type DBSchema} from 'idb';
import type {GeoArchProject, SavedStylePreset} from '../types/geoarch';

interface GeoArchDB extends DBSchema {
  projects: {
    key: string;
    value: GeoArchProject;
    indexes: {'by-updated': string};
  };
  styles: {
    key: string;
    value: SavedStylePreset;
  };
  meta: {
    key: string;
    value: {key: string; value: string};
  };
}

const DB_NAME = 'geoarch-open-db';
const DB_VERSION = 1;

async function getDb() {
  return openDB<GeoArchDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('projects')) {
        const projectStore = db.createObjectStore('projects', {keyPath: 'id'});
        projectStore.createIndex('by-updated', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('styles')) {
        db.createObjectStore('styles', {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', {keyPath: 'key'});
      }
    },
  });
}

export async function saveProjectToDb(project: GeoArchProject): Promise<GeoArchProject> {
  const db = await getDb();
  const updated: GeoArchProject = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  await db.put('projects', updated);
  await db.put('meta', {key: 'lastProjectId', value: updated.id});
  return updated;
}

export async function loadProjectFromDb(id: string): Promise<GeoArchProject | undefined> {
  const db = await getDb();
  return db.get('projects', id);
}

export async function listProjectsFromDb(): Promise<GeoArchProject[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('projects', 'by-updated');
  return all.reverse();
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', id);
}

export async function getLastProjectId(): Promise<string | null> {
  const db = await getDb();
  const row = await db.get('meta', 'lastProjectId');
  return row ? row.value : null;
}

export async function saveStylePresetToDb(preset: SavedStylePreset): Promise<void> {
  const db = await getDb();
  await db.put('styles', preset);
}

export async function listStylePresetsFromDb(): Promise<SavedStylePreset[]> {
  const db = await getDb();
  return db.getAll('styles');
}

export async function deleteStylePresetFromDb(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('styles', id);
}
