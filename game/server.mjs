import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { World, characterName } from './core/world.mjs';
import { chatPlugin } from './core/chatPlugin.mjs';
import { liveWorldPlugin } from './core/liveWorldPlugin.mjs';
import { npcPlugin, NPC_WRITES } from './core/npcPlugin.mjs';
import { skillsPlugin } from './core/skillsPlugin.mjs';
import { economyPlugin, isEconomyCommand } from './core/economyPlugin.mjs';
import { deathRecoveryPlugin } from './core/deathRecoveryPlugin.mjs';
import { FileStore } from './core/store.mjs';
import { content } from './content.mjs';
import { defaultWorld } from './shared/DefaultWorld.js';
import { fontAssets } from './shared/FontAssets.mjs';

const importMap = '{"imports":{"three":"./vendor/three.module.js","three/addons/":"./vendor/addons/"}}';
const importHash = createHash('sha256').update(importMap).digest('base64');
const scriptType = 'text/javascript; charset=utf-8';

async function readInput(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2048) throw Object.assign(new Error('Command too large'), { status: 413 });
    chunks.push(chunk);
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// Exact allowlist: never expose saves, source, or arbitrary node_modules files.
const assets = new Map([
  ['/', ['client/index.html', 'text/html; charset=utf-8']],
  ['/client/app.mjs', ['client/app.mjs', 'text/javascript; charset=utf-8']],
  ['/client/scene.mjs', ['client/scene.mjs', 'text/javascript; charset=utf-8']],
  ['/client/wow-character.mjs', ['client/wow-character.mjs', 'text/javascript; charset=utf-8']],
  ['/client/progression.mjs', ['client/progression.mjs', 'text/javascript; charset=utf-8']],
  ['/client/inventory.mjs', ['client/inventory.mjs', scriptType]],
  ['/client/inventory.css', ['client/inventory.css', 'text/css; charset=utf-8']],
  ['/client/LiveWorldClient.js', ['client/LiveWorldClient.js', scriptType]],
  ['/client/live-world.css', ['client/live-world.css', 'text/css; charset=utf-8']],
  ['/client/ChatUI.js', ['client/ChatUI.js', scriptType]],
  ['/client/chat.css', ['client/chat.css', 'text/css; charset=utf-8']],
  ['/client/NpcUI.js', ['client/NpcUI.js', scriptType]],
  ['/client/NpcActors.js', ['client/NpcActors.js', scriptType]],
  ['/client/npc.css', ['client/npc.css', 'text/css; charset=utf-8']],
  ['/client/SkillTreeUI.js', ['client/SkillTreeUI.js', scriptType]],
  ['/client/ActionBarUI.js', ['client/ActionBarUI.js', scriptType]],
  ['/client/SkillEffects.js', ['client/SkillEffects.js', scriptType]],
  ['/client/MonsterModels.js', ['client/MonsterModels.js', scriptType]],
  ['/client/MiniMap.js', ['client/MiniMap.js', scriptType]],
  ...['EconomyUI', 'ProfessionUI', 'MarketUI'].map(name => ['/client/' + name + '.js', ['client/' + name + '.js', scriptType]]),
  ['/client/GameWindows.js', ['client/GameWindows.js', scriptType]],
  ['/client/game-windows.css', ['client/game-windows.css', 'text/css; charset=utf-8']],
  ['/client/economy.css', ['client/economy.css', 'text/css; charset=utf-8']],
  ['/client/skills.css', ['client/skills.css', 'text/css; charset=utf-8']],
  ['/client/typography.mjs', ['client/typography.mjs', scriptType]],
  ...fontAssets.map(([file, type]) => ['/' + file, [file, type]]),
  ['/assets/items/woodland-items-v1.webp', ['assets/items/woodland-items-v1.webp', 'image/webp']],
  ['/client/camera.mjs', ['client/camera.mjs', 'text/javascript; charset=utf-8']],
  ['/client/mobile.mjs', ['client/mobile.mjs', 'text/javascript; charset=utf-8']],
  ['/client/motion.mjs', ['client/motion.mjs', 'text/javascript; charset=utf-8']],
  ['/client/textures.mjs', ['client/textures.mjs', 'text/javascript; charset=utf-8']],
  ['/client/slime-materials.mjs', ['client/slime-materials.mjs', 'text/javascript; charset=utf-8']],
  ...['LevelFormat', 'CollisionWorld', 'TerrainSystem', 'WorldTextures', 'ObjectTextures', 'ForestTextures', 'FoliageSystem', 'Prefabs', 'WoodlandPrefabs', 'WoodlandLayout', 'WoodlandEnvironment', 'Trade', 'Skills', 'Economy']
    .map(name => ['/shared/' + name + '.js', ['shared/' + name + '.js', scriptType]]),
  ...['loaders/GLTFLoader.js', 'utils/BufferGeometryUtils.js'].map(name => ['/vendor/addons/' + name, ['node_modules/three/examples/jsm/' + name, scriptType]]),
  ...['grass','dirt','stone','wood','roof'].map(name => [`/assets/textures/${name}-v1.webp`, [`assets/textures/${name}-v1.webp`, 'image/webp']]),
  ['/client/classic.css', ['client/classic.css', 'text/css; charset=utf-8']],
  ['/client/style.css', ['client/style.css', 'text/css; charset=utf-8']],
  ['/vendor/three.module.js', ['node_modules/three/build/three.module.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three.core.js', ['node_modules/three/build/three.core.js', 'text/javascript; charset=utf-8']],
]);

// Loopback-only development adapter. Production must inject verified LMS identity.
export async function createGameServer({ store = new FileStore(new URL('./data/world.json', import.meta.url)), identify, authorize, publicURL, basePath = '', development = false,
  initialMap = { revision: 0, level: defaultWorld }, resolvePrefabs = () => [], readWorldModel, liveWorld, chat = {}, economy = null } = {}) {
  if (!identify && !development) throw new Error('An identity adapter is required');
  if (basePath && !/^\/[a-z0-9-]+$/.test(basePath)) throw new Error('Invalid game base path');
  const publicContent = economy ? content : { ...content, bagSlots: 20 };
  const world = new World({ content: publicContent });
  world.use(chatPlugin, chat);
  world.use(npcPlugin);
  world.use(skillsPlugin);
  let recoveryDirty = false;
  world.use(deathRecoveryPlugin, () => { recoveryDirty = true; });
  if (economy) {
    world.use(economyPlugin, { ...economy, store, recordPayment: player => characters.set(player.id, player), saveLocal: drafts => {
      const current = new Map(characters);
      for (const id of world.players.keys()) current.set(id, world.character(id));
      for (const [id, player] of drafts) current.set(id, player);
      return store.save([...current.values()]);
    } });
  }
  if (liveWorld) {
    world.debugForceTime = liveWorld.forceTime;
    world.debugForceEvent = liveWorld.forceEvent;
    world.use(liveWorldPlugin, liveWorld);
  }
  let map, modelFiles, deferredMap, turnLocked = false, turnQueue = Promise.resolve();
  const gameTurn = work => {
    if (!economy) return work();
    const turn = turnQueue.then(async () => {
      turnLocked = true;
      try {
        if (store.pendingCommit) await store.recoverPendingCommit();
        return await work();
      }
      finally {
        turnLocked = false;
        if (deferredMap && !store.pendingCommit) { const next = deferredMap; deferredMap = undefined; installMap(next); }
      }
    });
    turnQueue = turn.catch(() => {});
    return turn;
  };
  function installMap({ revision, level, prefabs = resolvePrefabs(level) }) {
    if (map && revision <= map.revision) return;
    if (turnLocked || store.pendingCommit) {
      if (!deferredMap || revision > deferredMap.revision) deferredMap = { revision, level, prefabs };
      return;
    }
    const nextFiles = new Set(prefabs.flatMap(({ files }) => files ?? []));
    world.configureMap(level, prefabs);
    modelFiles = nextFiles;
    const { spawns, npcs, quests, ...layout } = level;
    map = { revision, level: layout, quests: world.content.quests, prefabs: prefabs.map(({ files, ...entry }) => entry) };
  }
  installMap(initialMap);
  const snapshot = (id, params) => ({ ...world.snapshot(id, 25, { lastChatId: Number(params.get('lastChatId')) }), mapRevision: map.revision });
  const characters = new Map((await store.load()).map(p => [p.id, p]));
  // Validate every save before accepting connections; never overwrite corrupt saves.
  for (const [id, p] of characters) { world.join(id, p); characters.set(id, world.character(id)); world.players.delete(id); }
  const sessions = new Map();
  const persist = () => {
    for (const id of world.players.keys()) characters.set(id, world.character(id));
    return store.save([...characters.values()]);
  };
  const handle = async (req, res) => {
    const reply = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
    try {
      // Match same-origin HTTPS too when a trusted production proxy is added.
      const origins = publicURL ? [new URL(publicURL).origin] : [`http://${req.headers.host}`, `https://${req.headers.host}`];
      if (req.headers.origin && !origins.includes(req.headers.origin)) return reply(403, { error: 'Origin rejected' });
      if (authorize && !['GET', 'HEAD'].includes(req.method) && !origins.includes(req.headers.origin)) return reply(403, { error: 'Origin required' });
      const url = new URL(req.url, 'http://localhost');
      if (basePath) {
        if (url.pathname === basePath) { res.writeHead(308, { Location: basePath + '/', 'Cache-Control': 'no-store' }).end(); return; }
        if (!url.pathname.startsWith(basePath + '/')) return reply(404, { error: 'Unknown endpoint' });
        url.pathname = url.pathname.slice(basePath.length);
      }
      if (assets.has(url.pathname) && ['GET', 'HEAD'].includes(req.method)) {
        const [filename, type] = assets.get(url.pathname);
        let data;
        try { data = await readFile(new URL(filename, import.meta.url)); }
        catch { return reply(503, { error: 'Client assets unavailable. Install game dependencies first.' }); }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
          // Permit only the static Three.js import map in client/index.html as inline script.
          'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `default-src 'self'; script-src 'self' 'sha256-${importHash}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` });
        res.end(req.method === 'HEAD' ? undefined : data); return;
      }
      if (url.pathname === '/health' && req.method === 'GET') return reply(200, { ok: true, development, platformAuth: Boolean(authorize) });
      if (url.pathname === '/content' && req.method === 'GET') return reply(200, publicContent);
      if (url.pathname === '/world-map' && req.method === 'GET') {
        if (authorize && !await authorize(req)) return reply(401, { code: 'game/platform-auth-required', error: 'Authentication required' });
        return reply(200, map);
      }
      if (url.pathname.startsWith('/models/') && req.method === 'GET') {
        if (authorize && !await authorize(req)) return reply(401, { error: 'Authentication required' });
        const path = url.pathname.slice('/models/'.length);
        if (!modelFiles.has(path) || !readWorldModel) return reply(404, { error: 'Unknown model file' });
        try {
          const { body, type } = await readWorldModel(path);
          return res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).end(body);
        } catch (error) {
          if (error.code === 'ENOENT') return reply(404, { error: 'Unknown model file' });
          throw error;
        }
      }
      if (url.pathname === '/session' && req.method === 'POST') {
        if (sessions.size >= 100) return reply(429, { error: 'Server full' });
        const identity = identify ? await identify(req) : `dev-${randomUUID()}`;
        const id = typeof identity === 'string' ? identity : identity?.uid;
        if (typeof id !== 'string' || !id) return reply(401, { error: 'Authentication required' });
        if (authorize && !identity?.sessionHash) return reply(401, { error: 'Authentication required' });
        let name;
        try {
          const input = await readInput(req);
          if (input?.name !== undefined) name = characterName(input.name);
        } catch (error) { return reply(error.status === 413 ? 413 : 400, { error: error.message }); }
        return await gameTurn(async () => {
          const entering = !world.players.has(id);
          const player = world.join(id, characters.get(id));
          world.setAdminMovementAccess(player, identity?.canAdminMove === true, true);
          if (name !== undefined) player.name = name;
          try {
            if (entering) await world.plugins.get(economyPlugin)?.claimPending(player);
            await persist();
          } catch (error) {
            if (entering) world.players.delete(id);
            throw error;
          }
          // One live controller per character.
          for (const [token, session] of sessions) if (session.id === id) sessions.delete(token);
          const token = randomUUID();
          sessions.set(token, { id, binding: identity?.sessionHash, touched: Date.now(), lastMove: Date.now(), window: Date.now(), commands: 0 });
          if (entering) world.notify('playerJoined', player);
          return reply(201, { token, id, snapshot: snapshot(id, url.searchParams) });
        });
      }
      const bearer = req.headers.authorization?.replace(/^Bearer /, '');
      const session = sessions.get(bearer);
      if (!session) return reply(401, { code: 'game/session-expired', error: 'Authentication required' });
      const identity = authorize ? await authorize(req) : null;
      let command;
      if (url.pathname === '/command' && req.method === 'POST' && (!authorize || identity?.uid === session.id && identity.sessionHash === session.binding)) {
        try { command = await readInput(req); }
        catch (error) { return reply(error.status === 413 ? 413 : 400, { error: error.message }); }
      }
      return await gameTurn(async () => {
        if (sessions.get(bearer) !== session) return reply(401, { error: 'Session replaced' });
        if (authorize && (!identity || identity.uid !== session.id || identity.sessionHash !== session.binding)) {
          if (world.players.has(session.id)) characters.set(session.id, world.character(session.id));
          world.players.delete(session.id); sessions.delete(bearer);
          await persist();
          return reply(401, { code: 'game/platform-auth-required', error: 'Authentication required' });
        }
        const entering = !world.players.has(session.id);
        const player = world.join(session.id, characters.get(session.id));
        world.setAdminMovementAccess(player, identity?.canAdminMove === true);
        if (entering) {
          try { await world.plugins.get(economyPlugin)?.claimPending(player); }
          catch (error) { world.players.delete(session.id); throw error; }
        }
        session.touched = Date.now();
        if (url.pathname === '/state' && req.method === 'GET') return reply(200, snapshot(session.id, url.searchParams));
        if (url.pathname === '/leave' && req.method === 'POST') {
          characters.set(session.id, world.character(session.id));
          world.players.delete(session.id);
          sessions.delete(req.headers.authorization.replace(/^Bearer /, ''));
          await persist();
          return reply(200, { ok: true });
        }
        if (url.pathname === '/command' && req.method === 'POST') {
          if (command?.type === 'admin_movement' && !player.adminMovement) return reply(403, { error: 'Только для администратора.' });
          if (Date.now() - session.window >= 1000) { session.window = Date.now(); session.commands = 0; }
          if (++session.commands > 30) return reply(429, { error: 'Too many commands' });
          let saveNow = false, result;
          const economic = economy && isEconomyCommand(content, command);
          try {
            if (sessions.get(bearer) !== session || !world.players.has(session.id)) return reply(401, { error: 'Session replaced' });
            const npcWrite = NPC_WRITES.has(command?.type);
            saveNow = npcWrite || ['learn_skill', 'recover_inventory'].includes(command?.type);
            if ((npcWrite || economic || ['moveTo', 'jump', 'approach_npc', 'use_skill', 'recover_inventory'].includes(command?.type)) && command.mapRevision !== map.revision) {
              return reply(409, { error: 'Map changed' });
            }
            const seq = npcWrite ? command.operationSeq : undefined;
            if (seq !== undefined && (!Number.isSafeInteger(seq) || seq <= 0)) return reply(400, { error: 'Invalid trade sequence' });
            const key = seq === undefined ? null : JSON.stringify([command.type, command.npcId, command.item, command.questId, command.quantity]);
            if (seq !== undefined && session.npcWrite && seq <= session.npcWrite.seq) {
              if (seq !== session.npcWrite.seq || key !== session.npcWrite.key) return reply(409, { error: 'Operation already processed' });
            } else {
              result = world.command(session.id, command);
              if (economic) result = await result;
              if (seq !== undefined) session.npcWrite = { seq, key };
            }
            if (command.type === 'move' && (command.seq === undefined || command.seq === world.players.get(session.id).inputSeq)) session.lastMove = Date.now();
          }
          catch (error) {
            if (economic && error.code) {
              console.error('Game economy transaction failed:', error.code);
              return reply(503, { error: 'Операция временно недоступна. Повторите её.' });
            }
            return reply([413, 429].includes(error.status) ? error.status : 400, { error: error.message });
          }
          if (saveNow) await persist();
          return reply(200, { ok: true, ...(economic || command?.type === 'recover_inventory' ? result : {}) });
        }
        return reply(404, { error: 'Unknown endpoint' });
      });
    } catch (error) {
      console.error('Game request failed:', error.message);
      if (store.pendingCommit) return reply(503, { error: 'Идёт сверка последней операции. Повторите запрос.' });
      reply(500, { error: 'Game server error' });
    }
  };
  const server = http.createServer(handle);
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  let saving = false, recoveryRetryAt = 0;
  async function saveProgress() {
    if (saving) return;
    saving = true;
    const recoveryChanged = recoveryDirty;
    recoveryDirty = false;
    try { await gameTurn(persist); }
    catch (error) {
      recoveryDirty ||= recoveryChanged;
      recoveryRetryAt = Date.now() + 1000;
      console.error('Game save failed:', error.message);
    } finally { saving = false; }
  }
  let lastTick = performance.now(), accumulator = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    if (turnLocked || store.pendingCommit) { lastTick = now; return; }
    accumulator += Math.min((now - lastTick) / 1000, .25); lastTick = now;
    while (accumulator + 1e-9 >= .05) { world.tick(.05); accumulator -= .05; }
    if (recoveryDirty && !saving && Date.now() >= recoveryRetryAt) void saveProgress();
    for (const [token, session] of sessions) {
      // Release held movement when a browser disappears.
      const player = world.players.get(session.id);
      if (player && !player.autoTarget && Date.now() - session.lastMove > 1000) player.input = { x: 0, z: 0 };
      if ((player?.autoTarget || player?.moveGoal) && Date.now() - session.touched > 1500) {
        player.autoTarget = null; player.moveGoal = null; player.input = { x: 0, z: 0 };
      }
      if (world.players.has(session.id) && Date.now() - session.touched > 30000) {
        characters.set(session.id, world.character(session.id));
        world.players.delete(session.id);
      }
      if (Date.now() - session.touched > 30 * 60 * 1000) sessions.delete(token);
    }
  }, 20);
  const autosave = setInterval(saveProgress, 5000);
  return { server, handle, world, installMap, async close() {
    clearInterval(tick); clearInterval(autosave);
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await gameTurn(persist);
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const game = await createGameServer({ development: true, economy: {},
    liveWorld: { forceTime: process.env.GAME_DEBUG_TIME, forceEvent: process.env.GAME_DEBUG_EVENT } });
  const lan = process.argv.includes('--lan');
  game.server.listen(Number(process.env.GAME_PORT || 8091), lan ? '0.0.0.0' : '127.0.0.1', () => {
    const port = game.server.address().port;
    console.log(`Development world: http://127.0.0.1:${port}`);
    if (lan) {
      console.log('LAN test mode: use a trusted Wi-Fi network; no LMS authentication yet.');
      for (const interfaces of Object.values(os.networkInterfaces())) for (const address of interfaces || []) {
        if (address.family === 'IPv4' && !address.internal) console.log(`Friend link: http://${address.address}:${port}`);
      }
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => game.close().catch(error => { console.error(error); process.exitCode = 1; }));
}
