import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { World } from '../core/world.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';
import { FileStore } from '../core/store.mjs';
import { createGameServer } from '../server.mjs';
import { combatContent, combatMap } from './fixtures.mjs';

test('ordinary running is faster on large maps and the snapshot reports the authoritative speed', () => {
  const world = new World();
  world.configureMap({ ...defaultWorld, terrain: { ...defaultWorld.terrain, size: 7168 }, objects: [], foliage: {} });
  const player = world.join('traveler');
  world.command(player.id, { type: 'move', x: 1, z: 0 });
  world.tick(.1);
  assert.ok(Math.abs(player.x - .85) < 1e-9);
  assert.equal(world.snapshot(player.id).self.moveSpeed, 8.5);
});

test('movement is bounded by server speed and proximity filters snapshots on the only map', () => {
  const world = new World(); const p = world.join('a'); world.join('b');
  world.command('a', { type: 'move', x: 1, z: 1 }); world.tick(0.1);
  assert.ok(Math.abs(Math.hypot(p.x, p.z) - 0.6) < 1e-9);
  assert.throws(() => world.command('a', { type: 'move', x: Infinity, z: 0 }));
  assert.throws(() => world.command('a', { type: 'travel', zone: 'meadow' }));
  assert.equal(world.snapshot('a').players.length, 1);
  world.players.get('b').x = 30;
  assert.equal(world.snapshot('a').players.length, 0);
  p.x = 25; p.z = 0;
  assert.throws(() => world.command('a', { type: 'travel', zone: 'meadow' }));
  assert.equal(p.zone, 'village'); assert.equal(world.monsters.size, 0);
});

test('combat enforces range, cooldown, single reward and respawn', () => {
  const world = new World({ content: combatContent, random: () => .5 }); const p = world.join('a');
  const cast = () => world.command('a', { type: 'cast', ability: 'strike', target: 'test-slime-1' });
  assert.throws(cast);
  Object.assign(p, { zone: 'village', x: -32 });
  cast(); assert.throws(cast);
  for (let hit = 0; hit < 5; hit++) { for (let i = 0; i < 4; i++) world.tick(0.25); cast(); }
  assert.equal(p.xp, 9); assert.equal(p.inventory.slimeGel, 1); assert.throws(cast);
  for (let i = 0; i < 61; i++) world.tick(0.25);
  assert.equal(world.monsters.get('test-slime-1').hp, world.content.monsters.slime.hp);
});

test('characters saved on the former meadow return to the village with their progress', () => {
  const world = new World();
  const player = world.join('old', { id: 'old', zone: 'meadow', x: -38, z: 4, hp: 90, xp: 180, inventory: { slimeGel: 12 } });
  assert.deepEqual([player.zone, player.x, player.z], ['village', 0, 0]);
  assert.equal(player.xp, 180);
  assert.equal(player.inventory.slimeGel, 12);
  assert.equal(player.equipment.weapon, 'trainingSword');
});

test('versioned atomic saves survive restart and reject unknown versions', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'college-world-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new FileStore(pathToFileURL(path.join(dir, 'world.json')));
  const world = new World(); world.join('a').xp = 45;
  await Promise.all([store.save([]), store.save([world.character('a')])]);
  const restored = new World(); restored.join('a', (await store.load())[0]);
  assert.equal(restored.character('a').xp, 45);
  assert.equal('input' in restored.character('a'), false);
  await fs.writeFile(store.filename, '{"version":99,"characters":[]}');
  await assert.rejects(store.load(), /Unsupported/);
});

test('HTTP adapter authenticates, shares world, rejects client rewards and restores character', async t => {
  let saved = [];
  const store = { async load() { return structuredClone(saved); }, async save(data) { saved = structuredClone(data); } };
  const game = await createGameServer({ store, identify: async req => req.headers['x-test-user'] });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  t.after(() => game.close());
  const base = `http://127.0.0.1:${game.server.address().port}`;
  assert.equal((await fetch(base + '/state')).status, 401);
  assert.equal((await fetch(base + '/session', { method: 'POST' })).status, 401);
  const join = async id => (await fetch(base + '/session', { method: 'POST', headers: { 'x-test-user': id } })).json();
  const a = await join('a'); await join('b');
  const headers = { Authorization: `Bearer ${a.token}` };
  assert.equal((await (await fetch(base + '/state', { headers })).json()).players.length, 1);
  assert.equal((await fetch(base + '/command', { method: 'POST', headers, body: JSON.stringify({ type: 'reward', xp: 999 }) })).status, 400);
  game.world.players.get('a').xp = 60;
  // Session replacement cannot control the same character using the old token.
  await join('a');
  assert.equal((await fetch(base + '/state', { headers })).status, 401);
  assert.equal(saved.find(p => p.id === 'a').xp, 60);
});

test('systems register explicitly and can be removed', () => {
  const world = new World(); let ticks = 0;
  const remove = world.use('quests', () => ticks++);
  assert.throws(() => world.use('quests', () => {}));
  world.tick(0.05); remove(); world.tick(0.05); assert.equal(ticks, 1);
});

test('server restart restores offline progress without putting offline players into the world', async () => {
  let saved = [];
  const store = { async load() { return structuredClone(saved); }, async save(value) { saved = structuredClone(value); } };
  const first = await createGameServer({ store, development: true });
  await new Promise(resolve => first.server.listen(0, '127.0.0.1', resolve));
  first.world.join('persistent').xp = 90;
  await first.close();
  const second = await createGameServer({ store, identify: async () => 'persistent' });
  await new Promise(resolve => second.server.listen(0, '127.0.0.1', resolve));
  try {
    assert.equal(second.world.players.size, 0);
    const response = await fetch(`http://127.0.0.1:${second.server.address().port}/session`, { method: 'POST' });
    assert.equal((await response.json()).snapshot.self.xp, 90);
  } finally { await second.close(); }
});

test('names are validated and only public character fields are shared', () => {
  const world = new World(); world.join('a'); world.join('b');
  assert.throws(() => world.command('a', { type: 'name', name: 'a' }));
  assert.throws(() => world.command('a', { type: 'name', name: 'a\nb' }));
  world.command('a', { type: 'name', name: '  Воин зачёта  ' });
  const friend = world.snapshot('b').players[0];
  assert.equal(friend.name, 'Воин зачёта');
  assert.equal('inventory' in friend, false);
  assert.equal('input' in friend, false);
});

test('client assets are allowlisted, private files blocked, and leave removes the player', async t => {
  const game = await createGameServer({ development: true, store: { async load() { return []; }, async save() {} } });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  t.after(() => game.close());
  const base = `http://127.0.0.1:${game.server.address().port}`;
  const index = await fetch(base); assert.equal(index.status, 200); assert.match(await index.text(), /id="world"/);
  assert.match(index.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const asset of ['/client/app.mjs', '/client/scene.mjs', '/client/style.css', '/client/classic.css', '/client/camera.mjs', '/client/mobile.mjs', '/vendor/three.module.js', '/vendor/three.core.js']) assert.equal((await fetch(base + asset)).status, 200, asset);
  assert.equal((await fetch(base + '/data/world.json')).status, 401);
  assert.equal((await fetch(base + '/server.mjs')).status, 401);
  assert.equal((await fetch(base + '/session', { method: 'POST', headers: { Origin: 'https://other.test' } })).status, 403);
  const session = await (await fetch(base + '/session', { method: 'POST' })).json();
  const headers = { Authorization: `Bearer ${session.token}` };
  assert.equal((await fetch(base + '/leave', { method: 'POST', headers })).status, 200);
  assert.equal(game.world.players.size, 0);
  assert.equal((await fetch(base + '/state', { headers })).status, 401);
});

test('state polling cannot prolong a lost movement command', async t => {
  const game = await createGameServer({ development: true, store: { async load() { return []; }, async save() {} } });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  t.after(() => game.close());
  const base = `http://127.0.0.1:${game.server.address().port}`;
  const session = await (await fetch(base + '/session', { method: 'POST' })).json();
  const headers = { Authorization: `Bearer ${session.token}` };
  await fetch(base + '/command', { method: 'POST', headers, body: JSON.stringify({ type: 'move', x: 1, z: 0 }) });
  for (let i = 0; i < 7; i++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    await fetch(base + '/state', { headers });
  }
  const player = game.world.players.get(session.id);
  assert.equal(player.input.x, 0);
  const stoppedX = player.x;
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(player.x, stoppedX);
});

test('an abandoned auto-attack stops without keeping the character walking', async t => {
  const fixture={id:'idle',zone:'village',x:-50,z:0,hp:100,xp:0,inventory:{}};
  const game=await createGameServer({initialMap:combatMap,identify:async()=>fixture.id,store:{async load(){return [fixture];},async save(){}}});
  await new Promise(resolve=>game.server.listen(0,'127.0.0.1',resolve));t.after(()=>game.close());
  const base=`http://127.0.0.1:${game.server.address().port}`;
  const session=await(await fetch(base+'/session',{method:'POST'})).json();
  await fetch(base+'/command',{method:'POST',headers:{Authorization:`Bearer ${session.token}`},body:JSON.stringify({type:'autoAttack',target:'test-slime-1'})});
  await new Promise(resolve=>setTimeout(resolve,1800));
  const p=game.world.players.get(fixture.id);assert.equal(p.autoTarget,null);assert.equal(p.attackSerial,0);
  const x=p.x;await new Promise(resolve=>setTimeout(resolve,200));assert.equal(p.x,x);
});
