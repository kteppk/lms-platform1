import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAdminAuth } from './authMiddleware.js';
import { levelName, validateLevel, LIMITS } from '../game/shared/LevelFormat.js';
import { fontAssets } from '../game/shared/FontAssets.mjs';
import { gameplayPrefabs, loadPublishedMap, npcCatalog, publishedName, readPrefabManifest, readWorldModel, registerImportedPrefab, spawnChoices, spawnTypes } from './world-map.mjs';

const ROOT = '/level-editor';
const VERIFY = '/api/auth/verify-admin';
const LEVELS = '/api/levels';
const editor = new URL('../game/editor/', import.meta.url);
const vendor = new URL('../game/node_modules/three/', import.meta.url);
const importMap = '{"imports":{"three":"./vendor/build/three.module.js","three/addons/":"./vendor/addons/"}}';
const importHash = createHash('sha256').update(importMap).digest('base64');
const security = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': `default-src 'none'; script-src 'self' 'sha256-${importHash}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
};
const typeJS = 'text/javascript; charset=utf-8';
const clientModules = ['AuthGuard', 'LevelEditor', 'AssetManager', 'Serializer', 'EditorControls', 'SpawnSystem', 'NpcPlacement', 'QuestEditor', 'FbxImport'];
const addons = [
  'controls/OrbitControls.js', 'controls/TransformControls.js', 'loaders/GLTFLoader.js',
  'utils/BufferGeometryUtils.js', 'libs/lil-gui.module.min.js', 'loaders/FBXLoader.js',
  'exporters/GLTFExporter.js', 'libs/fflate.module.js', 'curves/NURBSCurve.js', 'curves/NURBSUtils.js',
];

function json(res, status, body, extra) {
  res.writeHead(status, { ...security, 'Content-Type': 'application/json; charset=utf-8', ...extra }).end(JSON.stringify(body));
}
export function denyLevelEditor(_req, res) {
  return json(res, 403, { error: 'Forbidden' });
}
function fail(status, message) {
  throw Object.assign(new Error(message), { clientStatus: status });
}

async function bodyBytes(req, limit, label) {
  if (Number(req.headers['content-length']) > limit) fail(413, label);
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) fail(413, label);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function bodyJSON(req) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] || '')) fail(415, 'Используйте application/json.');
  const body = await bodyBytes(req, LIMITS.levelBytes, 'Карта не должна превышать 8 МиБ.');
  try { return JSON.parse(body.toString('utf8')); }
  catch { fail(400, 'Некорректный JSON.'); }
}

function validateImportedModel(buffer) {
  const invalid = () => fail(400, 'Ожидается автономная 3D-модель GLB с геометрией и встроенными текстурами.');
  if (buffer.length < 28 || buffer.readUInt32LE(0) !== 0x46546c67 || buffer.readUInt32LE(4) !== 2 ||
      buffer.readUInt32LE(8) !== buffer.length || buffer.readUInt32LE(16) !== 0x4e4f534a) invalid();
  const length = buffer.readUInt32LE(12), bin = 20 + length;
  if (!length || length > 1024 * 1024 || length % 4 || bin + 8 >= buffer.length ||
      buffer.readUInt32LE(bin + 4) !== 0x004e4942 || bin + 8 + buffer.readUInt32LE(bin) !== buffer.length) invalid();
  let doc;
  try {
    doc = JSON.parse(buffer.toString('utf8', 20, bin), (key, value) => {
      if (key === 'uri') invalid();
      return value;
    });
  } catch { invalid(); }
  const bytes = doc?.buffers?.[0]?.byteLength;
  if (doc?.asset?.version !== '2.0' || !Array.isArray(doc.meshes) || !doc.meshes.length || doc.meshes.length > 256 ||
      !Array.isArray(doc.buffers) || doc.buffers.length !== 1 || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > buffer.readUInt32LE(bin) ||
      doc.animations?.length || doc.skins?.length) invalid();
}

export function isLevelEditorRoute(path) {
  return path === ROOT || path.startsWith(ROOT + '/') || path === VERIFY || path === LEVELS || path.startsWith(LEVELS + '/');
}

export async function createLevelEditorHandler({ pool, auth, publicURL, secret, whitelist = '', externalEmail = '', onError = console.error, onPublish }) {
  const access = createAdminAuth({ pool, auth, publicURL, secret, whitelist, externalEmail });
  const manifest = await readPrefabManifest(pool);
  const staticAssets = new Map([
    [ROOT + '/', [new URL('client/index.html', editor), 'text/html; charset=utf-8']],
    [ROOT + '/editor.css', [new URL('client/editor.css', editor), 'text/css; charset=utf-8']],
    ...fontAssets.map(([file, type]) => [ROOT + '/' + file, [new URL('../' + file, editor), type]]),
    ...['LevelFormat', 'CollisionWorld', 'TerrainSystem', 'WorldTextures', 'ObjectTextures', 'ForestTextures', 'FoliageSystem', 'Prefabs', 'WoodlandPrefabs', 'WoodlandLayout', 'WoodlandEnvironment', 'northshirePreset']
      .map(name => [ROOT + '/' + name + '.js', [new URL('../shared/' + name + '.js', editor), typeJS]]),
    ...['grass', 'dirt', 'stone', 'wood', 'roof'].map(name => {
      const file = 'assets/textures/' + name + '-v1.webp';
      return [ROOT + '/' + file, [new URL('../' + file, editor), 'image/webp']];
    }),
    ...clientModules.map(name => [`${ROOT}/${name}.js`, [new URL(`client/${name}.js`, editor), typeJS]]),
    ...['three.module.js', 'three.core.js'].map(name => [`${ROOT}/vendor/build/${name}`, [new URL(`build/${name}`, vendor), typeJS]]),
    ...addons.map(name => [`${ROOT}/vendor/addons/${name}`, [new URL(`examples/jsm/${name}`, vendor), typeJS]]),
  ]);

  async function levels(req, res, url, admin) {
    if (url.pathname === LEVELS + '/models' && req.method === 'POST') {
      if (req.headers['content-type'] !== 'model/gltf-binary') fail(415, 'Ожидается модель GLB.');
      const name = url.searchParams.get('name')?.trim().normalize('NFC');
      if (!name || name.length > 64 || /[\u0000-\u001f]/u.test(name)) fail(400, 'Укажите имя модели до 64 символов.');
      const body = await bodyBytes(req, LIMITS.modelBytes, 'Модель после конвертации должна занимать не больше 4 МиБ.');
      validateImportedModel(body);
      const id = 'fbx-' + createHash('sha256').update(body).digest('hex').slice(0, 40);
      const { rows: [saved] } = await pool.query(
        'insert into app_level_editor.models(id,name,content,created_by) values ($1,$2,$3,$4) on conflict do nothing returning id,name',
        [id, name, body, admin.uid],
      );
      const stored = saved ?? (await pool.query('select id, name from app_level_editor.models where id=$1', [id])).rows[0];
      const { files, ...prefab } = registerImportedPrefab(manifest, stored);
      return json(res, saved ? 201 : 200, { prefab });
    }
    if (url.pathname === LEVELS + '/world' && req.method === 'GET') {
      return json(res, 200, await loadPublishedMap(pool, manifest));
    }
    if (url.pathname === LEVELS + '/publish' && req.method === 'POST') {
      const { revision, level: raw } = await bodyJSON(req) || {};
      if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647) fail(400, 'Некорректная версия карты.');
      const level = validateLevel(raw, manifest.ids, spawnTypes, npcCatalog);
      const args = [publishedName, JSON.stringify(level), admin.uid];
      const { rows: [saved] } = revision === 0
        ? await pool.query('insert into app_level_editor.levels (name, revision, content, updated_by) values ($1, 1, $2, $3) on conflict do nothing returning revision', args)
        : await pool.query('update app_level_editor.levels set revision=revision+1, content=$2, updated_by=$3, updated_at=now() where name=$1 and revision=$4 returning revision', [...args, revision]);
      if (!saved) fail(409, 'Игровая карта уже изменилась. Откройте её текущую версию.');
      onPublish?.({ revision: saved.revision, level, prefabs: gameplayPrefabs(level, manifest) });
      return json(res, 200, { revision: saved.revision });
    }
    if (url.pathname === LEVELS + '/list' && req.method === 'GET') {
      const { rows } = await pool.query('select name, revision, updated_at from app_level_editor.levels where name<>$1 order by updated_at desc, name limit 100', [publishedName]);
      return json(res, 200, { levels: rows });
    }
    if (url.pathname === LEVELS + '/load' && req.method === 'GET') {
      const name = levelName(url.searchParams.get('levelName'));
      const { rows: [row] } = await pool.query('select revision, content from app_level_editor.levels where name=$1', [name]);
      if (!row) fail(404, 'Карта не найдена.');
      return json(res, 200, { name, revision: row.revision, level: validateLevel(row.content, manifest.ids, spawnTypes, npcCatalog) });
    }
    if (url.pathname === LEVELS + '/save' && req.method === 'POST') {
      const input = await bodyJSON(req);
      const name = levelName(input?.levelName), revision = input?.revision;
      if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647) fail(400, 'Некорректная версия карты.');
      const level = validateLevel(input.level, manifest.ids, spawnTypes, npcCatalog);
      const args = [name, JSON.stringify(level), admin.uid];
      const { rows: [saved] } = revision === 0
        ? await pool.query(`insert into app_level_editor.levels(name, revision, content, updated_by)
            values ($1, 1, $2::jsonb, $3) on conflict (name) do nothing returning revision`, args)
        : await pool.query(`update app_level_editor.levels set revision=revision+1, content=$2::jsonb,
            updated_by=$3, updated_at=now() where name=$1 and revision=$4 returning revision`, [...args, revision]);
      if (!saved) fail(409, 'Карта уже существует или изменилась. Загрузите текущую версию или сохраните под другим именем.');
      return json(res, revision === 0 ? 201 : 200, { name, revision: saved.revision });
    }
    fail(404, 'Маршрут не найден.');
  }

  return async function handle(req, res) {
    const url = new URL(req.url, publicURL);
    const path = url.pathname;
    const read = req.method === 'GET' || req.method === 'HEAD';
    const entry = read && (path === ROOT || path === ROOT + '/' || path === VERIFY);
    try {
      const admin = await access.authorize(req, { requireToken: !entry });
      if (!admin) return denyLevelEditor(req, res);
      if (path === VERIFY && req.method === 'GET') return json(res, 200, { ok: true }, { 'Set-Cookie': await access.sessionCookie(admin) });
      if (path === ROOT && read) return res.writeHead(308, { ...security, Location: ROOT + '/' }).end();
      if (path === LEVELS || path.startsWith(LEVELS + '/')) return await levels(req, res, url, admin);
      if (path === ROOT + '/prefabs.json' && req.method === 'GET') {
        const prefabs = manifest.entries.map(({ files, ...entry }) => entry);
        return json(res, 200, { prefabs, spawnTypes: spawnChoices, npcCatalog });
      }
      const asset = staticAssets.get(path), model = path.startsWith(ROOT + '/models/') && manifest.assets.get(path.slice((ROOT + '/models/').length));
      if (!read || (!asset && !model)) fail(404, 'Файл не найден.');
      const body = asset ? await readFile(asset[0]) : await readWorldModel(pool, model[0]);
      const headers = { ...security, 'Content-Type': (asset || model)[1], 'Content-Length': body.length };
      if (path === ROOT + '/') headers['Set-Cookie'] = await access.sessionCookie(admin);
      return res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      const status = error.clientStatus || (error instanceof RangeError ? 400 : error.code === 'ENOENT' ? 404 : 500);
      if (status >= 500) onError('Level editor request failed', error.code || error.name);
      return json(res, status, { error: status >= 500 ? 'Не удалось выполнить запрос редактора.' : error.clientStatus || error instanceof RangeError ? error.message : 'Файл не найден.' },
        status === 413 ? { Connection: 'close' } : {});
    }
  };
}
