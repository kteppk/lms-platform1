import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright-core';
import browserOptions from './browser-options.cjs';
import { createAuth } from '../server/auth.mjs';
import { createLevelEditorHandler, isLevelEditorRoute } from '../server/level-editor.mjs';
import { EDITOR_COOKIE } from '../server/authMiddleware.js';
import { TerrainSystem } from '../game/shared/TerrainSystem.js';
import { FoliageSystem } from '../game/shared/FoliageSystem.js';
import { validateLevel } from '../game/shared/LevelFormat.js';
import { createGameServer } from '../game/server.mjs';
import { createNorthshireLevel } from '../game/shared/northshirePreset.js';
import { procedures } from '../game/shared/Prefabs.js';
import { readWorldModel } from '../server/world-map.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const lmsCookie = id => `__Host-lms_session=${id}-session`;
const schema = name => readFile(new URL('../server/' + name, import.meta.url), 'utf8');
const levelData = () => ({
  version: 1,
  terrain: { size: 32, segments: 16, heightmap: Array(289).fill(0), paint: Array(289).fill(0) },
  objects: [{ id: randomUUID(), prefab: 'tree', position: [2, 0, -4], rotation: [0, .4, 0], scale: [1, 1, 1] }],
  foliage: { grass: [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 4, 1]], shrub: [], tree: [] },
  spawns: [],
});

function modelFixture() {
  const bytes = Buffer.from(new Float32Array([-1, 3, 0, 1, 3, 0, 0, 5, 0]).buffer);
  const model = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bytes.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.length, target: 34962 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 3, 0], max: [1, 5, 0] }],
  };
  const json = JSON.stringify(model), padding = ' '.repeat((4 - json.length % 4) % 4);
  const metadata = Buffer.from(json + padding);
  const glb = Buffer.alloc(28 + metadata.length + bytes.length);
  glb.write('glTF');
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(metadata.length, 12);
  glb.write('JSON', 16);
  metadata.copy(glb, 20);
  glb.writeUInt32LE(bytes.length, 20 + metadata.length);
  glb.write('BIN\0', 24 + metadata.length);
  bytes.copy(glb, 28 + metadata.length);
  model.buffers[0].uri = 'positions.bin';
  return { glb, model, bytes };
}

const triangleFbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1000, "Geometry::Triangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: -1,0,0,1,0,0,0,2,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 1001, "Model::Triangle", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",1000,1001
\tC: "OO",1001,0
}
`;

async function fixture() {
  const db = new PGlite();
  await db.exec('create role lms_backend; create role anon; create role authenticated;');
  await db.exec(await schema('auth-schema.sql'));
  await db.exec('create table public.account_roles(user_id text primary key, role text not null); grant select on public.account_roles to lms_backend;');
  await db.exec(await schema('level-editor-schema.sql'));
  await db.exec(await schema('level-editor-models.sql'));
  for (const [id, email, role] of [
    ['owner', 'Owner@kteppk.ru', 'admin'],
    ['staff', 'staff@kteppk.ru', 'admin'],
    ['external', 'external@outside.test', 'admin'],
    ['student', 'student@kteppk.ru', 'student'],
  ]) {
    await db.query('insert into app_auth.users(id,email,password) values($1,$2,$3)', [id, email, '{}']);
    await db.query('insert into public.account_roles(user_id,role) values($1,$2)', [id, role]);
    await db.query("insert into app_auth.sessions(token_hash,user_id,expires_at,persistent) values($1,$2,now()+interval '1 hour',false)", [sha(id + '-session'), id]);
  }
  await db.query("insert into app_auth.sessions(token_hash,user_id,expires_at,persistent) values($1,'owner',now()+interval '1 hour',false)", [sha('other-owner-session')]);
  let editor;
  const game = await createGameServer({ development: true, basePath: '/secret-world',
    async readWorldModel(path) { return { body: await readWorldModel(db, path), type: 'model/gltf-binary' }; },
    store: { async load() { return []; }, async save() {} } });
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, origin);
    if (isLevelEditorRoute(pathname)) return void editor(req, res);
    if (pathname.startsWith('/secret-world/')) return void game.handle(req, res);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<title>LMS Login</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const secret = Buffer.alloc(32, 4).toString('base64');
  const pool = { query: (...args) => db.query(...args) };
  const auth = createAuth({ pool, secret, publicURL: origin });
  const config = { pool, auth, publicURL: origin, secret };
  const configure = async options => {
    editor = await createLevelEditorHandler({ ...config, onPublish: game.installMap, whitelist: 'owner@kteppk.ru, student@kteppk.ru', ...options });
  };
  await configure();
  return {
    origin, db, config, configure, world: game.world,
    close: async () => { await new Promise(resolve => server.close(resolve)); await game.close(); await db.close(); },
  };
}

test('terrain interpolation matches rendered triangles and foliage stays instanced and grounded', () => {
  const terrain = new TerrainSystem({ size: 32, segments: 16 });
  try {
    const heights = terrain.positions;
    heights.setY(1, 4);
    heights.setY(17, 8);
    heights.setY(18, 20);
    terrain.refresh();
    assert.ok(Math.abs(terrain.getHeightAt(-15.5, -15.5) - 3) < 1e-6);
    assert.ok(Math.abs(terrain.getHeightAt(-14.5, -14.5) - 13) < 1e-6);
    assert.ok(Math.abs(terrain.getHeightAt(16, 16)) < 1e-6);
    const foliage = new FoliageSystem(terrain);
    try {
      for (let i = 0; i < 15_000; i++) assert.ok(foliage.plant(i % 2 ? 'grass' : 'shrub', i < 8 ? -15.5 : 0, i < 8 ? -15.5 : 0, i * .3, 1.2));
      assert.equal(foliage.plant('grass', 1, 0, 1, 1), false);
      assert.equal(foliage.root.children.length, 3);
      assert.ok(foliage.root.children.every(mesh => mesh.isInstancedMesh));
      assert.ok(Math.abs(foliage.serialize().grass[0][13] - 3) < 1e-6);
      for (const tool of ['raise', 'smooth', 'flatten', 'lower', 'paint']) {
        assert.ok(terrain.stroke(-16, -16, { tool, radius: 4, strength: 12, surface: 3 }, .08, 6));
      }
      assert.equal(terrain.paint[0], 3);
      assert.deepEqual(Array.from(terrain.surfaceWeights.array.slice(0, 4)), [0, 0, 1, 0]);
      for (const [paint, weights] of [[1, [1, 0, 0, 0]], [2, [0, 1, 0, 0]]]) {
        terrain.stroke(-16, -16, { tool: 'paint', radius: 2, surface: paint }, .08);
        assert.deepEqual(Array.from(terrain.surfaceWeights.array.slice(0, 4)), weights);
      }
      foliage.snap(-15.5, -15.5, 4);
      assert.ok(Math.abs(foliage.serialize().shrub[0][13] - terrain.getHeightAt(-15.5, -15.5)) < 1e-6);
      assert.equal(foliage.erase(-15.5, -15.5, 2), 8);
      assert.equal(foliage.count, 14_992);
      validateLevel({ version: 1, terrain: terrain.serialize(), objects: [], foliage: foliage.serialize() });
    } finally { foliage.dispose(); }
  } finally { terrain.dispose(); }
});

test('woodland preset is deterministic, fits the map limits and keeps its enclosing ridge', () => {
  const preset = createNorthshireLevel();
  const level = validateLevel(preset, new Set(Object.keys(procedures)));
  assert.deepEqual(level, createNorthshireLevel());
  assert.equal(level.terrain.size, 512);
  const { heightmap, segments } = level.terrain;
  const width = segments + 1, rim = heightmap.filter((_, i) =>
    i < width || i >= width * segments || i % width === 0 || i % width === segments);
  assert.ok(rim.every(height => height >= 50 && height <= 80));
  assert.ok(new Set(level.terrain.paint).has(2) && new Set(level.terrain.paint).has(3));
  const ground = new TerrainSystem(level.terrain, level.theme);
  const plants = new FoliageSystem(ground);
  try {
    plants.load(level.foliage);
    assert.ok(plants.count > 2000 && plants.count <= 5000);
    assert.ok([...plants.meshes.values()].every(mesh => mesh.isInstancedMesh));
    assert.ok(ground.getHeightAt(0, -49) > ground.getHeightAt(0, 0));
    assert.ok(heightmap.some((height, index) => height >= 77 && ground.surfaceWeights.getW(index) > .75));
    for (const type of ['oak', 'goldOak', 'fern', 'flowers']) assert.ok(plants.meshes.get(type).count > 100);
    for (const name of ['abbey', 'cottage', 'watchtower', 'bridge', 'brook']) {
      assert.ok(level.objects.some(object => object.prefab === name));
    }
  } finally { plants.dispose(); ground.dispose(); }
});

test('expansion past 512 preserves an aligned height and paint grid and adds level ground', () => {
  const width = 129, index = 64 * width + 65;
  const heightmap = Array(width ** 2).fill(0), paint = Array(width ** 2).fill(0);
  heightmap[index] = 17;
  paint[index] = 3;
  const terrain = new TerrainSystem({ size: 512, segments: 128, heightmap, paint });
  try {
    const expanded = terrain.expand(1024);
    const newIndex = 128 * 257 + 129;
    assert.equal(expanded.segments, 256);
    assert.equal(expanded.heightmap[newIndex], 17);
    assert.equal(expanded.paint[newIndex], 3);
    assert.equal(expanded.heightmap[0], 0);
    assert.equal(validateLevel({ ...levelData(), terrain: expanded }).terrain.size, 1024);
    assert.throws(() => terrain.expand(512), RangeError);
  } finally { terrain.dispose(); }
});

test('LMS allowlist, JWT binding, protected modules, cross-origin denial and atomic map versions', async () => {
  const { origin, db, close, config, configure, world } = await fixture();
  const call = async (path, options) => {
    try { return await fetch(origin + path, options); }
    catch (error) { throw new Error('HTTP request failed: ' + path, { cause: error }); }
  };
  const path = '/level-editor/';
  const verify = '/api/auth/verify-admin';
  const load = '/api/levels/load?levelName=QA';
  const save = '/api/levels/save';
  try {
    for (const id of [null, 'student', 'staff', 'external']) {
      const headers = id ? { Cookie: lmsCookie(id) } : {};
      for (const route of [path, verify, path + 'AuthGuard.js', path + 'LevelEditor.js', path + 'prefabs.json', path + 'models/demo.glb', path + 'vendor/build/three.module.js', path + 'assets/textures/grass-v1.webp', path + 'assets/fonts/fritzquadratacyrillic.ttf', load, '/api/levels/list', '/api/levels/world']) {
        const response = await call(route, { headers });
        assert.equal(response.status, 403, route);
        assert.match(response.headers.get('cache-control'), /no-store/);
      }
      assert.equal((await call(save, { method: 'POST', headers: { ...headers, Origin: origin } })).status, 403);
      assert.equal((await call('/api/levels/publish', { method: 'POST', headers: { ...headers, Origin: origin } })).status, 403);
    }
    assert.equal((await call(path + 'LevelEditor.js', { headers: { Cookie: lmsCookie('owner') } })).status, 403);
    const html = await call(path, { headers: { Cookie: lmsCookie('owner') } });
    assert.equal(html.status, 200);
    const token = html.headers.getSetCookie()[0];
    assert.match(token, /HttpOnly; Secure; SameSite=Strict/);
    const htmlText = await html.text();
    const script = htmlText.match(/<script type="importmap">(.*?)<\/script>/)[1];
    assert.ok(html.headers.get('content-security-policy').includes(createHash('sha256').update(script).digest('base64')));
    const cookie = lmsCookie('owner') + '; ' + token.split(';')[0];
    const headers = { Cookie: cookie };
    assert.equal((await call(path + 'LevelEditor.js', { headers })).status, 200);
    const rockTexture = await call(path + 'assets/textures/stone-v1.webp', { headers });
    assert.equal(rockTexture.status, 200);
    assert.equal(rockTexture.headers.get('content-type'), 'image/webp');
    const questFont = await call(path + 'assets/fonts/morpheusalt1cyr.otf', { headers });
    assert.equal(questFont.status, 200);
    assert.equal(questFont.headers.get('content-type'), 'font/otf');
    assert.ok(html.headers.get('content-security-policy').includes("font-src 'self'"));
    assert.equal((await call(path + 'models/unknown.glb', { headers })).status, 404);
    assert.equal((await call(load, { headers })).status, 404);
    assert.equal((await call(load, { headers: { Cookie: cookie.replace('owner-session', 'other-owner-session') } })).status, 403);
    assert.equal((await call(load, { headers: { Cookie: lmsCookie('owner') + '; ' + EDITOR_COOKIE + '=invalid' } })).status, 403);
    const data = levelData();
    const post = (level, revision, source = origin, fetchSite = 'same-origin', indentation) => call(save, {
      method: 'POST', headers: { ...headers, Origin: source, 'Sec-Fetch-Site': fetchSite, 'Content-Type': 'application/json' },
      body: JSON.stringify({ levelName: 'QA', revision, level }, null, indentation),
    });
    assert.equal((await post(data, 0, 'https://sub.kteppk.ru', 'same-site')).status, 403);
    assert.equal((await post({ ...data, foliage: { shrub: [], grass: [[0]] } }, 0)).status, 400);
    assert.equal((await post({ ...data, objects: [{ ...data.objects[0], prefab: 'unregistered' }] }, 0)).status, 400);
    const tooLarge = await new Promise((resolve, reject) => {
      const req = http.request(origin + save, {
        method: 'POST',
        headers: { ...headers, Origin: origin, 'Content-Type': 'application/json', 'Content-Length': 8 * 1024 * 1024 + 1 },
      }, res => { res.resume(); resolve(res.statusCode); });
      req.once('error', reject);
      req.end();
    });
    assert.equal(tooLarge, 413);
    const outcomes = await Promise.all([post(data, 0), post(data, 0)]);
    assert.deepEqual(outcomes.map(r => r.status).sort(), [201, 409]);
    assert.equal((await post(data, 1)).status, 200);
    assert.equal((await post(data, 1)).status, 409);
    assert.deepEqual(await (await call(load, { headers })).json(), { name: 'QA', revision: 2, level: data });
    assert.equal((await (await call('/api/levels/world', { headers })).json()).revision, 0);
    const publish = (level, revision, source = origin) => call('/api/levels/publish', {
      method: 'POST', headers: { ...headers, Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, level }),
    });
    const spawn = { id: randomUUID(), type: 'slime', x: 2, z: 3 };
    assert.equal((await publish(data, 0, 'https://other.test')).status, 403);
    assert.equal((await publish({ ...data, spawns: [{ ...spawn, type: 'unregistered' }] }, 0)).status, 400);
    assert.equal((await publish({ ...data, spawns: [{ ...spawn, x: 30 }] }, 0)).status, 400);
    assert.equal((await publish({ ...data, spawns: [spawn, spawn] }, 0)).status, 400);
    const active = { ...data, spawns: [spawn] };
    const versions = await Promise.all([publish(active, 0), publish(active, 0)]);
    assert.deepEqual(versions.map(response => response.status).sort(), [200, 409]);
    assert.deepEqual(await (await call('/api/levels/world', { headers })).json(), { revision: 1, level: active });
    assert.deepEqual((await (await call('/api/levels/list', { headers })).json()).levels.map(({ name }) => name), ['QA']);
    const gameplay = await (await call('/secret-world/world-map')).json();
    assert.equal(gameplay.revision, 1);
    assert.equal(Object.hasOwn(gameplay.level, 'spawns'), false);
    const session = await (await call('/secret-world/session', { method: 'POST' })).json();
    assert.deepEqual(session.snapshot.monsters.map(({ id }) => id), [spawn.id]);
    const upload = (body, cookie = headers.Cookie) => call('/api/levels/models?name=Test+FBX', {
      method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'model/gltf-binary' }, body,
    });
    const { glb } = modelFixture();
    assert.equal((await upload(glb, lmsCookie('student'))).status, 403);
    assert.equal((await upload(Buffer.from('not a model'))).status, 400);
    const uploaded = await upload(glb);
    assert.equal(uploaded.status, 201);
    const { prefab } = await uploaded.json();
    assert.equal((await upload(glb)).status, 200);
    const modelPath = prefab.model.slice(1);
    assert.equal((await call('/secret-world' + modelPath)).status, 404);
    assert.deepEqual(Buffer.from(await (await call('/level-editor' + modelPath, { headers })).arrayBuffer()), glb);
    await configure();
    const full = { ...active, objects: [{ ...data.objects[0], prefab: prefab.id }],
      spawns: Array.from({ length: 500 }, (_, i) => ({ ...spawn, id: randomUUID(), x: i % 25 - 12, z: Math.floor(i / 25) - 10 })) };
    assert.equal((await post(full, 2)).status, 200);
    assert.equal((await (await call(load, { headers })).json()).level.spawns.length, 500);
    assert.equal((await post({ ...full, spawns: [...full.spawns, spawn] }, 3)).status, 400);
    assert.equal((await publish(full, 1)).status, 200);
    assert.equal(world.monsters.size, 500);
    assert.deepEqual(Buffer.from(await (await call('/secret-world' + modelPath)).arrayBuffer()), glb);
    const heightmap = Array.from({ length: 257 ** 2 }, (_, i) => 1e-8 + i * 2.717e-12);
    const plants = Array.from({ length: 15_000 }, (_, i) => {
      const angle = (i + 1) * 1.73, scale = .1531 + .0133 * Math.cos(i * .317);
      const a = Math.cos(angle) * scale, b = Math.sin(angle) * scale;
      return [a,0,-b,0,0,scale,0,0,b,0,a,0,1e-7 + i * 1.137e-10,heightmap[i],-1e-8 - i * 3.13e-12,1];
    });
    const big = { ...full, terrain: { size: 7168, segments: 256, heightmap, paint: heightmap.map(() => 1) },
      foliage: { grass: plants.slice(0, 8000), shrub: [], tree: [], fern: plants.slice(8000) } };
    assert.ok(Buffer.byteLength(JSON.stringify(big, null, 1)) > 4 * 1024 * 1024);
    assert.equal((await post(big, 3, origin, 'same-origin', 1)).status, 200);
    const reloaded = (await (await call(load, { headers })).json()).level;
    assert.deepEqual(reloaded.foliage, big.foliage);
    const overflow = { ...big, foliage: { ...big.foliage, tree: [plants[0]] } };
    assert.equal((await post(overflow, 4)).status, 400);
    const permissions = (await db.query("select has_table_privilege('anon','app_level_editor.levels','SELECT') guest, has_table_privilege('lms_backend','app_level_editor.levels','INSERT') backend")).rows[0];
    assert.deepEqual(permissions, { guest: false, backend: true });
    await db.query("update public.account_roles set role='student' where user_id='owner'");
    assert.equal((await call(path, { headers })).status, 403);
    assert.equal((await call(load, { headers })).status, 403);
    await db.query("update public.account_roles set role='admin' where user_id='owner'");
    await db.query("delete from app_auth.sessions where token_hash=$1", [sha('owner-session')]);
    assert.equal((await call(path + 'AssetManager.js', { headers })).status, 403);
    await assert.rejects(createLevelEditorHandler({ ...config, whitelist: 'root@outside.test' }), /ADMIN_WHITELIST/);
    await assert.rejects(configure({ externalEmail: 'external@outside.test,staff@kteppk.ru' }), /one external email/);
    await configure({ externalEmail: 'External@outside.test' });
    const exception = { Cookie: lmsCookie('external') };
    assert.equal((await call(verify, { headers: exception })).status, 200);
    assert.equal((await call(verify, { headers: { Cookie: lmsCookie('staff') } })).status, 403);
    await db.query("update public.account_roles set role='student' where user_id='external'");
    assert.equal((await call(path, { headers: exception })).status, 403);
  } finally { await close(); }
});

test('Chromium can place, pick, move, save and reload instanced NPC markers', { timeout: 60_000 }, async () => {
  const { origin, close } = await fixture();
  let browser;
  try {
    browser = await chromium.launch({
      ...browserOptions,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const context = await browser.newContext({ viewport: { width: 1100, height: 730 } });
    await context.addCookies([{ url: origin.replace('http:', 'https:') + '/', name: '__Host-lms_session', value: 'owner-session', httpOnly: true, secure: true }]);
    const page = await context.newPage();
    await page.goto(origin + '/level-editor/');
    await page.locator('#editor').waitFor();
    await page.evaluate(async () => {
      const { LevelEditor } = await import('/level-editor/LevelEditor.js');
      const frame = LevelEditor.prototype.frame;
      LevelEditor.prototype.frame = function (...args) { window.qaEditor = this; return frame.apply(this, args); };
    });
    await page.waitForFunction(() => window.qaEditor);
    const mode = page.locator('#gui .controller.option').first().locator('select');
    await mode.selectOption({ label: 'NPC' });
    await page.locator('#npc-template').selectOption('merchant');
    const click = async (x, z, offset = 0) => {
      const [px, py] = await page.evaluate(([x, z, offset]) => {
        const e = window.qaEditor, rect = e.canvas.getBoundingClientRect();
        const p = e.camera.position.clone().set(x, e.terrain.getHeightAt(x, z) + offset, z).project(e.camera);
        return [rect.left + (p.x + 1) * rect.width / 2, rect.top + (1 - p.y) * rect.height / 2];
      }, [x, z, offset]);
      await page.mouse.click(px, py);
    };
    await click(8, 3);
    const id = await page.locator('#npc-selection').inputValue();
    assert.match(id, /^[0-9a-f-]{36}$/);
    await page.keyboard.press('Escape');
    const point = await page.evaluate(id => window.qaEditor.npcs.points.get(id), id);
    await click(point.x, point.z, .9);
    assert.equal(await page.locator('#npc-selection').inputValue(), id);
    await page.locator('#npc-move').click();
    await click(12, 4);
    const moved = await page.evaluate(id => {
      const e = window.qaEditor, { npcs } = e, index = npcs.ids.indexOf(id);
      npcs.markers[0].getMatrixAt(index, npcs.matrix);
      return [...npcs.matrix.elements.slice(12, 15), npcs.points.size, npcs.markers[0].count];
    }, id);
    assert.ok(Math.abs(moved[0] - 12) < .3 && Math.abs(moved[2] - 4) < .3);
    assert.equal(moved[3], moved[4]);
    await page.locator('#npc-options [value="ironSword"]').uncheck();
    await page.locator('#map-name').fill('NPC QA');
    await page.locator('#save-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Сохранено'));
    await page.locator('#load-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Открыто'));
    await mode.selectOption({ label: 'NPC' });
    const loaded = await page.evaluate(id => {
      const { npcs } = window.qaEditor, entry = npcs.points.get(id);
      return { x: entry.x, z: entry.z, stock: entry.stock, visible: npcs.ids.includes(id) && npcs.root.visible };
    }, id);
    assert.ok(loaded.visible && !loaded.stock.includes('ironSword'));
    assert.ok(Math.abs(moved[0] - loaded.x) < .001 && Math.abs(moved[2] - loaded.z) < .001);
  } finally { await browser?.close(); await close(); }
});

test('Chromium editor uses the LMS gate and saves and reloads all scene systems', { timeout: 220_000 }, async () => {
  const { origin, close, world } = await fixture();
  let browser;
  try {
    browser = await chromium.launch({
      ...browserOptions,
      headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const context = await browser.newContext({ viewport: { width: 1320, height: 860 } });
    await context.addCookies([{ url: origin.replace('http:', 'https:') + '/', name: '__Host-lms_session', value: 'owner-session', httpOnly: true, secure: true }]);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto(origin + '/level-editor/');
    await page.locator('#editor').waitFor({ state: 'visible' });
    assert.ok(await page.evaluate(async () => {
      const fonts = await document.fonts.load('700 23px "WoW SlF KG"', 'Редактор локаций');
      return fonts.length && fonts.every(font => font.status === 'loaded') &&
        getComputedStyle(document.querySelector('h1')).fontFamily.startsWith('"WoW SlF KG"') &&
        getComputedStyle(document.querySelector('#gui .lil-gui.root')).fontFamily.startsWith('"Fritz Quadrata Cyrillic"');
    }));
    await page.evaluate(async () => {
      const { LevelEditor } = await import('/level-editor/LevelEditor.js');
      const frame = LevelEditor.prototype.frame;
      // Use the actual renderer and browser input. The private test hook locates
      // terrain points and checks state changes across a save and reload.
      LevelEditor.prototype.frame = function (...args) { window.qaEditor = this; return frame.apply(this, args); };
    });
    await page.waitForFunction(() => Boolean(window.qaEditor));
    assert.ok(await page.evaluate(() => {
      const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
      window.qaEditor.terrain.mesh.material.onBeforeCompile(shader);
      return ['grassPaint', 'dirtPaint', 'stonePaint'].every(name => shader.uniforms[name]?.value?.isTexture);
    }));
    const output = new URL('../.qa-output/game/', import.meta.url);
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: fileURLToPath(new URL('level-editor.png', output)) });
    const projected = (x, z, lift = 0) => page.evaluate(([x, z, lift]) => {
      const editor = window.qaEditor, rect = editor.canvas.getBoundingClientRect(), point = editor.camera.position.clone();
      point.set(x, editor.terrain.getHeightAt(x, z) + lift, z).project(editor.camera);
      return [rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2];
    }, [x, z, lift]);
    const location = await projected(6, 7);
    const original = await page.evaluate(() => window.qaEditor.terrain.getHeightAt(6, 7));
    await page.mouse.move(...location);
    await page.mouse.down();
    await page.waitForFunction(original => window.qaEditor.terrain.getHeightAt(6, 7) > original + .12, original);
    await page.mouse.up();
    const mode = page.locator('#gui .controller.option').first().locator('select');
    await mode.selectOption({ label: 'Постройки и декор' });
    const originalObjects = await page.evaluate(() => window.qaEditor.assets.instances.size);
    await page.mouse.move(...await projected(14, 3));
    await page.waitForFunction(() => window.qaEditor.assets.ghost?.visible);
    await page.keyboard.press('e');
    assert.equal(await page.evaluate(() => window.qaEditor.settings.yaw), 15);
    await page.mouse.click(...await projected(14, 3));
    await page.waitForFunction(n => window.qaEditor.assets.instances.size === n + 1, originalObjects);
    const center = await page.evaluate(() => [...window.qaEditor.assets.instances.values()].at(-1).position.toArray());
    await page.mouse.move(...await projected(center[0], center[2], 2.2));
    await page.waitForFunction(() => Boolean(window.qaEditor.assets.pick(window.qaEditor.ray)), null, { timeout: 8000 });
    await page.mouse.down();
    await page.mouse.up();
    assert.ok(await page.evaluate(() => Boolean(window.qaEditor.selection)));
    await page.evaluate(() => {
      const { selection, controls } = window.qaEditor;
      selection.scale.setScalar(1.3);
      controls.gizmo.dispatchEvent({ type: 'objectChange' });
    });
    await page.keyboard.press('Delete');
    await page.waitForFunction(n => window.qaEditor.assets.instances.size === n, originalObjects);
    await page.evaluate(() => window.qaEditor.objectMode.setValue('place'));
    await page.mouse.click(...await projected(14, 3));
    await page.waitForFunction(n => window.qaEditor.assets.instances.size === n + 1, originalObjects);
    await mode.selectOption({ label: 'Растительность' });
    const foliage = await page.evaluate(() => window.qaEditor.foliage.count);
    await page.mouse.click(...await projected(-7, 24));
    await page.waitForFunction(count => window.qaEditor.foliage.count > count, foliage);
    await page.locator('#gui .controller.option select').filter({ has: page.getByRole('option', { name: 'Ластик' }) }).selectOption({ label: 'Ластик' });
    const planted = await page.evaluate(() => window.qaEditor.foliage.count);
    await page.mouse.click(...await projected(-7, 24));
    await page.waitForFunction(count => window.qaEditor.foliage.count < count, planted);
    await mode.selectOption({ label: 'Точки появления' });
    await page.mouse.click(...await projected(-12, 20));
    await page.waitForFunction(() => document.getElementById('spawn-count').textContent === '1 / 500');
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => document.getElementById('spawn-count').textContent === '0 / 500');
    const monsterTypes = page.locator('#gui .controller.option select').filter({ has: page.getByRole('option', { name: 'Бешеный вепрь · ур. 3' }) });
    assert.equal(await monsterTypes.getByRole('option', { name: '♛ Корнегрыз · ур. 20' }).count(), 1);
    await monsterTypes.selectOption({ label: 'Бешеный вепрь · ур. 3' });
    await page.mouse.click(...await projected(-12, 20));
    await page.waitForFunction(() => document.getElementById('spawn-count').textContent === '1 / 500');
    await mode.selectOption({ label: 'Коллизии' });
    await page.evaluate(() => {
      const { folders } = window.qaEditor;
      folders.collisions.controllers.find(controller => controller.property === 'collisionWidth').setValue(6);
      folders.collisions.controllers.find(controller => controller.property === 'collisionHeight').setValue(3);
    });
    const blockPoint = await projected(2, 12);
    await page.mouse.move(...blockPoint);
    await page.waitForFunction(() => window.qaEditor.assets.ghost?.visible);
    await page.keyboard.press('e');
    assert.equal(await page.evaluate(() => window.qaEditor.settings.collisionYaw), 15);
    await page.mouse.click(...blockPoint);
    await page.waitForFunction(() => document.getElementById('collision-count').textContent === '1');
    const [blockX, , blockZ] = await page.evaluate(() => [...window.qaEditor.assets.instances.values()].at(-1).position.toArray());
    await page.mouse.move(...await projected(blockX, blockZ, 1.5));
    await page.waitForFunction(() => {
      const { assets, ray } = window.qaEditor;
      return assets.pick(ray, object => object.userData.prefab === 'collision-box');
    }, null, { timeout: 8000 });
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => window.qaEditor.selection?.userData.prefab === 'collision-box');
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => document.getElementById('collision-count').textContent === '0');
    await page.evaluate(() => window.qaEditor.collisionMode.setValue('place'));
    await page.mouse.click(...blockPoint);
    await page.waitForFunction(() => document.getElementById('collision-count').textContent === '1');
    await page.mouse.click(...await projected(7, 19));
    await page.waitForFunction(() => document.getElementById('collision-count').textContent === '2');
    const [floorX, , floorZ] = await page.evaluate(() => [...window.qaEditor.assets.instances.values()].at(-1).position.toArray());
    await page.mouse.click(...await projected(floorX, floorZ, 1.5));
    await page.waitForFunction(() => window.qaEditor.selection?.userData.prefab === 'collision-box');
    const type = page.locator('#gui select').filter({ has: page.getByRole('option', { name: 'Настил' }) });
    await type.selectOption({ label: 'Настил' });
    await page.waitForFunction(() => window.qaEditor.selection?.userData.prefab === 'collision-floor');
    const top = page.locator('#gui .controller.number').filter({ hasText: 'Верх по центру, Y' }).locator('input');
    await top.fill('0.32');
    await top.press('Enter');
    await mode.selectOption({ label: 'Тест-режим' });
    await page.waitForFunction(() => window.qaEditor.controls.testing);
    assert.deepEqual(await page.evaluate(() => {
      const { controls, assets } = window.qaEditor;
      const block = [...assets.instances.values()].find(object => object.userData.prefab === 'collision-box');
      return { visible: block.visible, solid: controls.testCollisions.occupied(block.position) };
    }), { visible: false, solid: true });
    const before = await page.evaluate(() => window.qaEditor.camera.position.z);
    await page.keyboard.down('w');
    await page.waitForFunction(z => window.qaEditor.camera.position.z < z - .4, before);
    await page.keyboard.up('w');
    await page.evaluate(([x, z]) => window.qaEditor.camera.position.set(x, 2.45, z), [floorX, floorZ]);
    await page.waitForFunction(() => Math.abs(window.qaEditor.camera.position.y - 2.77) < 1e-5);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.qaEditor.camera.position.y > 3.05);
    await page.waitForFunction(() => Math.abs(window.qaEditor.camera.position.y - 2.77) < 1e-5);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.qaEditor.controls.testing);
    await mode.selectOption({ label: 'Квесты' });
    const form = page.locator('#quest-form');
    await form.getByLabel('Название').fill('Лесной сбор');
    await form.getByLabel('Описание').fill('Принеси две порции слизи.');
    await form.getByLabel('Тип цели').selectOption('collect');
    await form.locator('select[name="targetId"]').selectOption('slimeGel');
    await form.getByLabel('Количество', { exact: true }).fill('2');
    await form.getByLabel('Золото', { exact: true }).fill('13');
    await page.locator('#quest-apply').click();
    const customQuest = await page.locator('#quest-selection').inputValue();
    assert.match(customQuest, /^[a-f0-9-]{36}$/);
    await mode.selectOption({ label: 'NPC' });
    await page.locator('#npc-selection').selectOption('keeper');
    await page.locator('#npc-options [value="clear_trail"]').uncheck();
    await page.locator('#npc-options').getByLabel('Лесной сбор', { exact: true }).check();
    await page.locator('#npc-template').selectOption('merchant');
    await page.mouse.click(...await projected(8, 3));
    const newNpc = await page.locator('#npc-selection').inputValue();
    assert.match(newNpc, /^[0-9a-f-]{36}$/);
    await page.locator('#npc-options [value="ironSword"]').uncheck();
    await page.locator('#npc-options [value="mossBlade"]').check();
    await page.locator('#npc-move').click();
    await page.mouse.click(...await projected(10, 4));
    const controls = await page.evaluate(() => {
      const el = document.getElementById('npc-tool');
      const right = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
      el.dispatchEvent(right);
      return [right.defaultPrevented, getComputedStyle(document.body).userSelect, getComputedStyle(document.getElementById('map-name')).userSelect];
    });
    assert.deepEqual(controls, [true, 'none', 'text']);
    await page.locator('#map-name').fill('Тестовая локация');
    const saved = await page.evaluate(() => window.qaEditor.serialize());
    const vendor = saved.npcs.find(npc => npc.id === newNpc);
    assert.ok(Math.abs(vendor.x - 10) < .3 && Math.abs(vendor.z - 4) < .3);
    assert.ok(vendor.stock.includes('mossBlade') && !vendor.stock.includes('ironSword'));
    assert.deepEqual(saved.npcs.find(npc => npc.id === 'keeper').quests, ['gel_for_lanterns', customQuest]);
    assert.equal(saved.quests.find(quest => quest.id === customQuest).reward.gold, 13);
    const block = saved.objects.find(object => object.prefab === 'collision-box');
    const floor = saved.objects.find(object => object.prefab === 'collision-floor');
    assert.ok(Math.abs(floor.position[1] + floor.scale[1] * 2 - .32) < 1e-6);
    assert.deepEqual(block.scale, [3, 1.5, 1]);
    assert.ok(Math.abs(block.rotation[1] - Math.PI / 12) < 1e-6);
    await page.locator('#save-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('версия 1'));
    await page.reload();
    await page.locator('#editor').waitFor({ state: 'visible' });
    await page.locator('#map-name').fill('Тестовая локация');
    await page.locator('#load-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Открыто'));
    assert.equal(await page.locator('#object-count').textContent(), String(saved.objects.length - 2));
    assert.equal(await page.locator('#collision-count').textContent(), '2');
    assert.equal(await page.locator('#foliage-count').textContent(), Object.values(saved.foliage).reduce((count, plants) => count + plants.length, 0) + ' / 15000');
    const stored = await (await context.request.get(origin + '/api/levels/load?levelName=' + encodeURIComponent('Тестовая локация'))).json();
    assert.deepEqual(stored.level, saved);

    const player = await context.newPage();
    player.on('pageerror', error => errors.push(error.message));
    player.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await player.goto(origin + '/secret-world/');
    await player.locator('#join').waitFor({ state: 'visible' });
    await player.locator('#nickname').fill('Проверка мира');
    await player.locator('#join').click();
    await player.locator('#player-name').waitFor({ state: 'visible' });
    await player.evaluate(async () => {
      const { GameScene } = await import('/secret-world/client/scene.mjs');
      const render = GameScene.prototype.render;
      GameScene.prototype.render = function (...args) { window.qaScene = this; return render.apply(this, args); };
    });
    await player.waitForFunction(() => window.qaScene?.mapRevision === 0);
    await page.bringToFront();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#publish-world').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Карта опубликована'));
    await player.bringToFront();
    const point = saved.spawns[0];
    assert.equal(point.type, 'wild_boar');
    await player.waitForFunction(id => window.qaScene?.mapRevision === 1 && window.qaScene.objects.get(id)?.userData.modeled, point.id);
    await player.waitForFunction(id => window.qaScene.npcs.actors.get(id)?.actor.visible, newNpc);
    const publishedNpc = world.snapshot([...world.players.keys()][0]).npcs.find(npc => npc.id === newNpc);
    assert.deepEqual(publishedNpc.stock, vendor.stock);
    await player.waitForFunction(id => window.qaScene.content.quests[id]?.title === 'Лесной сбор', customQuest);
    assert.ok(world.collisions.occupied({ x: blockX, z: blockZ }));
    const stop = world.collisions.move({ x: blockX, z: blockZ + 4 }, 0, -8);
    assert.ok(stop.z > blockZ);
    assert.deepEqual(await player.evaluate(([x, , z]) => {
      const { collisions, terrain } = window.qaScene;
      return { solid: collisions.occupied({ x, z }),
        rendered: terrain.children[0].children.some(object => object.position.x === x && object.position.z === z) };
    }, block.position), { solid: true, rendered: false });
    assert.ok(Math.abs(world.collisions.heightAt(floorX, floorZ) - .32) < 1e-6);
    const [runner] = world.players.values();
    const keeper = world.snapshot(runner.id).npcs.find(npc => npc.id === 'keeper');
    Object.assign(runner, { x: keeper.x, z: keeper.z });
    world.placeOnGround(runner);
    await player.waitForFunction(([x, z]) => {
      const scene = window.qaScene;
      const authority = scene.objects.get(scene.selfId)?.userData.motion.authority;
      return authority && Math.hypot(authority.x - x, authority.z - z) < .02;
    }, [keeper.x, keeper.z]);
    await player.locator('#world').focus();
    await player.keyboard.press('e');
    const customButton = player.locator(`#npc-body [data-quest="${customQuest}"]`);
    await customButton.click();
    world.grantReward(runner, [{ item: 'slimeGel', quantity: 2 }]);
    await player.locator('#quest-list').getByText('Слизь: 2/2', { exact: true }).waitFor();
    await customButton.click();
    await player.locator('#npc-feedback').getByText('Награда получена.', { exact: true }).waitFor();
    assert.equal(runner.gold, 13);
    await player.locator('#npc-close').click();
    Object.assign(runner, { x: floorX, z: floorZ });
    world.placeOnGround(runner);
    await player.waitForFunction(() => {
      const scene = window.qaScene;
      return Math.abs(scene.objects.get(scene.selfId).position.y - .32) < 1e-5;
    });
    assert.ok(await player.evaluate(() => window.qaScene.ground.getHeightAt(6, 7) > .12));
    assert.equal(await player.locator('#travel').count(), 0);
    const { glb, model, bytes } = modelFixture();
    await page.route('**/models/qa.glb', route => route.fulfill({ body: glb, contentType: 'model/gltf-binary' }));
    await page.route('**/models/qa.gltf', route => route.fulfill({ json: model, contentType: 'model/gltf+json' }));
    await page.route('**/models/positions.bin', route => route.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
    const bounds = await page.evaluate(async () => {
      const THREE = await import('three');
      const { AssetManager } = await import('/level-editor/AssetManager.js');
      const assets = new AssetManager(new THREE.Scene());
      assets.registerPrefab('qa-glb', 'GLB', './models/qa.glb');
      assets.registerPrefab('qa-gltf', 'glTF', './models/qa.gltf');
      return Promise.all(['qa-glb', 'qa-gltf'].map(async id => {
        const box = new THREE.Box3().setFromObject(await assets.template(id));
        return [box.min.y, box.max.y];
      }));
    });
    assert.deepEqual(bounds, [[0, 2], [0, 2]]);

    await page.bringToFront();
    await page.locator('#woodland-preset').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Загружен пресет'));
    assert.match(await page.locator('#grid-metric').textContent(), /512 × 512/);
    await page.screenshot({ path: fileURLToPath(new URL('woodland-overview.png', output)) });
    await page.evaluate(async () => {
      const { LevelEditor } = await import('/level-editor/LevelEditor.js');
      const frame = LevelEditor.prototype.frame;
      LevelEditor.prototype.frame = function (...args) { window.qaEditor = this; return frame.apply(this, args); };
    });
    await page.waitForFunction(() => window.qaEditor?.camera.far === 1500 && window.qaEditor.scene.fog.isFogExp2);
    const woodlandMaterials = await page.evaluate(() => {
      const { foliage, assets } = window.qaEditor;
      const abbey = [...assets.instances.values()].find(object => object.userData.prefab === 'abbey');
      const names = new Set();
      abbey.traverse(object => { if (object.material?.map) names.add(object.material.name); });
      const oak = foliage.meshes.get('oak'), fir = foliage.meshes.get('tree');
      return {
        oak: oak.material.map(material => material.map?.name),
        fir: fir.material.map(material => material.map?.name),
        groups: oak.geometry.groups.map(group => group.materialIndex),
        sharedBark: oak.material[0].map === fir.material[0].map,
        wood: names.has('painted-wood'), stone: names.has('painted-stone'),
      };
    });
    assert.deepEqual(woodlandMaterials, {
      oak: ['forest-bark', 'forest-leaves'], fir: ['forest-bark', 'forest-needles'],
      groups: [0, 1], sharedBark: true, wood: true, stone: true,
    });
    await page.locator('#save-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Сохранено'));
    const presetDraft = await (await context.request.get(origin + '/api/levels/load?levelName=' + encodeURIComponent('Долина Золотых Дубов'))).json();
    assert.equal(presetDraft.level.theme, 'woodland');
    assert.ok(presetDraft.level.foliage.oak.length > 100);
    await mode.selectOption({ label: 'Тест-режим' });
    assert.equal(await page.evaluate(() =>
      window.qaEditor.controls.testCollisions.occupied({ x: 0, z: -49 })
    ), false, 'The abbey is passable until collision blocks are placed');
    await page.evaluate(() => {
      const { camera, terrain } = window.qaEditor;
      camera.position.set(2, terrain.getHeightAt(2, -8) + 2.45, -8);
      camera.lookAt(0, 26, -49);
    });
    await page.screenshot({ path: fileURLToPath(new URL('woodland-abbey.png', output)) });
    await page.evaluate(async () => {
      const THREE = await import('three');
      const { camera, terrain, foliage } = window.qaEditor;
      const matrix = new THREE.Matrix4();
      foliage.meshes.get('oak').getMatrixAt(0, matrix);
      const tree = new THREE.Vector3().setFromMatrixPosition(matrix);
      const x = tree.x - 4, z = tree.z - 5;
      camera.position.set(x, terrain.getHeightAt(x, z) + 2.45, z);
      camera.lookAt(tree.x, tree.y + 8, tree.z);
    });
    await page.screenshot({ path: fileURLToPath(new URL('woodland-tree-textures.png', output)) });
    await page.keyboard.press('Escape');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#publish-world').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Карта опубликована'));
    await player.bringToFront();
    await player.waitForFunction(() => window.qaScene?.mapRevision === 2 && window.qaScene.ground.size === 512);
    assert.ok(await player.evaluate(() => window.qaScene.camera.far === 1500 && window.qaScene.scene.fog.isFogExp2));
    assert.ok(await player.evaluate(() => {
      const { foliage, terrain } = window.qaScene;
      const oak = foliage.meshes.get('oak');
      const names = new Set();
      terrain.traverse(object => { if (object.material?.map) names.add(object.material.name); });
      return oak.isInstancedMesh && oak.material[0].map.name === 'forest-bark' &&
        oak.material[1].map.name === 'forest-leaves' && names.has('painted-wood') && names.has('painted-stone');
    }));
    await page.bringToFront();
    await page.locator('#expand-map').click();
    await page.locator('#expand-dialog').getByRole('button', { name: 'Расширить', exact: true }).click();
    await page.waitForFunction(() => window.qaEditor.terrain.size === 1024);
    await page.locator('#save-map').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Сохранено'));
    const expandedDraft = await (await context.request.get(origin + '/api/levels/load?levelName=' + encodeURIComponent('Долина Золотых Дубов'))).json();
    assert.equal(expandedDraft.level.terrain.size, 1024);
    for (const key of ['objects', 'spawns', 'npcs', 'quests']) assert.deepEqual(expandedDraft.level[key], presetDraft.level[key]);
    for (const [type, matrices] of Object.entries(presetDraft.level.foliage)) {
      const expanded = expandedDraft.level.foliage[type];
      assert.equal(expanded.length, matrices.length);
      assert.ok(matrices.every((matrix, i) => matrix.every((value, j) =>
        j === 13 ? Math.abs(value - expanded[i][j]) < .001 : value === expanded[i][j])), type);
    }
    await page.locator('#fbx-file').setInputFiles({
      name: 'Triangle.fbx', mimeType: 'application/octet-stream', buffer: Buffer.from(triangleFbx),
    });
    await page.waitForFunction(() => /^fbx-/.test(window.qaEditor.settings.prefab));
    const prefabId = await page.evaluate(() => window.qaEditor.settings.prefab);
    assert.ok(await page.evaluate(async id => (await window.qaEditor.assets.template(id)).children.length > 0, prefabId));
    assert.deepEqual(errors, []);
    const blocked = await context.newPage(), imported = [];
    blocked.on('request', request => { if (request.url().endsWith('/LevelEditor.js')) imported.push(request.url()); });
    await blocked.route('**/api/auth/verify-admin', route => route.fulfill({ status: 403, body: '{}' }));
    await blocked.goto(origin + '/level-editor/');
    await blocked.waitForURL(origin + '/index.html');
    assert.deepEqual(imported, []);
  } finally {
    await browser?.close();
    await close();
  }
});
