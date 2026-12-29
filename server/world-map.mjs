import { readFile, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { content } from '../game/content.mjs';
import { defaultWorld } from '../game/shared/DefaultWorld.js';
import { PREFAB_ID, validateLevel } from '../game/shared/LevelFormat.js';
import { COLLISION_BOX, COLLISION_FLOOR, isManualCollider } from '../game/shared/CollisionWorld.js';

const editor = new URL('../game/editor/', import.meta.url);
export const publishedName = '@live';
export const spawnTypes = new Set(Object.keys(content.monsters));
export const spawnChoices = Object.entries(content.monsters).map(([id, { name, color, level, elite }]) =>
  ({ id, name, color, level, ...(elite ? { elite: true } : {}) }));
export const npcCatalog = {
  templates: Object.values(content.npcs),
  quests: Object.values(content.quests).map(({ id, title }) => ({ id, name: title })),
  monsters: spawnChoices.map(({ id, name }) => ({ id, name })),
  items: Object.entries(content.items).map(([id, { name, stack, buyPrice }]) => ({ id, name, stack, buyable: buyPrice > 0 })),
};

const assetType = { glb: 'model/gltf-binary', gltf: 'model/gltf+json', bin: 'application/octet-stream', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const importedModelPath = /^(fbx-[0-9a-f]{40})\.glb$/;
export function registerImportedPrefab(manifest, { id, name }) {
  if (!/^fbx-[0-9a-f]{40}$/.test(id)) throw new Error('Invalid imported prefab ID');
  if (manifest.ids.has(id)) return manifest.entries.find(entry => entry.id === id);
  const file = id + '.glb';
  const entry = { id, name, model: './models/' + file, files: [file] };
  manifest.ids.add(id);
  manifest.entries.push(entry);
  manifest.assets.set(file, [file, assetType.glb]);
  return entry;
}

export async function readWorldModel(pool, path) {
  const uploaded = importedModelPath.exec(path);
  if (!uploaded) return privateModel(path);
  const { rows: [model] } = await pool.query('select content from app_level_editor.models where id=$1', [uploaded[1]]);
  if (!model) throw Object.assign(new Error('Model not found'), { code: 'ENOENT' });
  return model.content;
}
const procedure = new Set(['house', 'rock', 'tree', 'well', 'lantern',
  'realm-water', 'realm-water-round', 'realm-hall', 'realm-lighthouse', 'realm-dock',
  'abbey', 'cottage', 'watchtower', 'bridge', 'fence', 'farm-yard', 'brook', 'mossy-rock', COLLISION_BOX, COLLISION_FLOOR]);
function prefabManifest(raw) {
  if (!Array.isArray(raw) || raw.length > 200) throw new Error('Invalid level editor prefab manifest');
  const ids = new Set(), entries = [], assets = new Map();
  for (const { id, name, procedural, model, files = [], collision } of raw) {
    if (!PREFAB_ID.test(id) || typeof id !== 'string' || ids.has(id) ||
        typeof name !== 'string' || !name.trim() || name.length > 64 ||
        Boolean(procedural) === Boolean(model) || !Array.isArray(files) || files.length > 50) {
      throw new Error('Invalid level editor prefab entry');
    }
    if ((isManualCollider(id) || isManualCollider(procedural)) && (id !== procedural || collision !== undefined)) {
      throw new Error('Invalid manual collider prefab entry');
    }
    if (collision !== undefined && (!Array.isArray(collision) || collision.length > 16 ||
        collision.some(box => !Array.isArray(box) || box.length !== 6 ||
          box.some((n, i) => !Number.isFinite(n) || (i < 3 ? Math.abs(n) > 64 : n < .05 || n > 64))))) {
      throw new Error('Invalid prefab collision boxes');
    }
    const collider = collision === undefined ? {} : { collision };
    ids.add(id);
    if (procedural) {
      if (!procedure.has(procedural) || files.length) throw new Error('Unknown procedural prefab');
      entries.push({ id, name, procedural, ...collider });
      continue;
    }
    if (typeof model !== 'string' || !/\.(glb|gltf)$/.test(model)) throw new Error('A prefab must use a .glb or .gltf model');
    for (const path of [model, ...files]) {
      if (typeof path !== 'string' || !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[a-z]+$/.test(path) ||
          (path !== model && !path.startsWith(model.slice(0, model.lastIndexOf('/') + 1)))) throw new Error('Invalid private model path');
      const contentType = assetType[path.split('.').pop()];
      if (!contentType) throw new Error('Unsupported model file type');
      assets.set(path, [path, contentType]);
    }
    entries.push({ id, name, model: './models/' + model, files: [model, ...files], ...collider });
  }
  return { ids, entries, assets };
}

export async function privateModel(path) {
  const models = fileURLToPath(new URL('models/', editor));
  const file = await realpath(resolve(models, path));
  const rest = relative(models, file);
  if (!rest || isAbsolute(rest) || rest === '..' || rest.startsWith('../') || rest.startsWith('..\\')) throw Object.assign(new Error('Invalid model file'), { code: 'ENOENT' });
  return readFile(file);
}

export async function readPrefabManifest(pool) {
  const manifest = prefabManifest(JSON.parse(await readFile(new URL('prefabs.json', editor), 'utf8')));
  if (pool) {
    try {
      const { rows } = await pool.query('select id, name from app_level_editor.models order by created_at, id');
      for (const row of rows) registerImportedPrefab(manifest, row);
    } catch (error) {
      if (error.code !== '42P01') throw error;
    }
  }
  return manifest;
}

export async function loadPublishedMap(pool, manifest) {
  const { rows: [row] } = await pool.query('select revision, content from app_level_editor.levels where name=$1', [publishedName]);
  return {
    revision: row?.revision ?? 0,
    level: row ? validateLevel(row.content, manifest.ids, spawnTypes, npcCatalog) : defaultWorld,
  };
}

export function gameplayPrefabs(level, manifest) {
  const ids = new Set(level.objects.map(({ prefab }) => prefab));
  return manifest.entries.filter(({ id }) => ids.has(id));
}
