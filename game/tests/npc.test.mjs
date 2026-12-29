import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { content } from '../content.mjs';
import { World } from '../core/world.mjs';
import { npcPlugin } from '../core/npcPlugin.mjs';
import { PostgresStore } from '../core/postgres-store.mjs';
import { createGameServer } from '../server.mjs';
import { stackSale } from '../shared/Trade.js';
import { defaultWorld } from '../shared/DefaultWorld.js';
import { validateLevel } from '../shared/LevelFormat.js';
import { npcCatalog } from '../../server/world-map.mjs';

function setup(config = content) {
  const world = new World({ content: { ...config, spawns: [{ id: 'target', type: 'slime', zone: 'village', x: -3, z: 4 }] }, random: () => .1 });
  world.use(npcPlugin);
  const player = world.join('hero');
  const cmd = (type, options = {}) => world.command(player.id, { type, npcId: 'keeper', ...options });
  const move = npc => { Object.assign(player, { x: config.npcs[npc].x, z: config.npcs[npc].z }); world.placeOnGround(player); };
  const kill = () => {
    world.monsters.get('target').hp = 1;
    player.cooldown = 0;
    cmd('cast', { target: 'target', ability: 'strike' });
  };
  return { world, player, cmd, move, kill };
}

test('only active quests gain kill and real loot credit, and both turn-ins are single-use', () => {
  const { world, player, cmd, move, kill } = setup();
  assert.throws(() => cmd('accept_quest', { questId: 'clear_trail' }), /Подойдите/);
  assert.equal(world.snapshot('hero').npcs.find(npc => npc.id === 'keeper').marker, 'available');
  move('keeper');
  kill();
  assert.deepEqual(player.activeQuests, {});
  cmd('accept_quest', { questId: 'clear_trail' });
  cmd('accept_quest', { questId: 'gel_for_lanterns' });
  assert.throws(() => cmd('complete_quest', { questId: 'clear_trail' }), /ещё/);
  assert.equal(world.snapshot('hero').npcs.find(npc => npc.id === 'keeper').marker, 'active');
  for (let i = 0; i < 5; i++) kill();
  assert.deepEqual(player.activeQuests, { clear_trail: 5, gel_for_lanterns: 3 });
  assert.equal(world.snapshot('hero').npcs.find(npc => npc.id === 'keeper').marker, 'ready');
  const xp = player.xp;
  cmd('complete_quest', { questId: 'clear_trail', xp: 9999, gold: 9999 });
  cmd('complete_quest', { questId: 'gel_for_lanterns' });
  assert.equal(player.gold, 40);
  assert.equal(player.xp - xp, 95);
  assert.deepEqual(player.inventory, { slimeGel: 3, clothHood: 1, eclipseTonic: 1 });
  assert.deepEqual(player.completedQuests, ['clear_trail', 'gel_for_lanterns']);
  assert.throws(() => cmd('complete_quest', { questId: 'clear_trail' }), /уже/);
  assert.equal(world.snapshot('hero').npcs.find(npc => npc.id === 'keeper').marker, null);
});

test('stock limits, bag capacity and reward capacity leave gold and inventory consistent', () => {
  const { world, player, cmd, move } = setup({ ...content, bagSlots: 1 });
  move('merchant');
  const trade = (type, item) => cmd(type, { npcId: 'merchant', item, price: 0, quantity: 999 });
  assert.throws(() => trade('buy_item', 'ironSword'), /золота/);
  player.gold = 100;
  assert.throws(() => trade('buy_item', 'dawnBlade'), /нет этого/);
  assert.throws(() => trade('sell_item', 'trainingSword'), /нельзя/);
  trade('buy_item', 'ironSword');
  assert.equal(player.gold, 82);
  assert.throws(() => trade('buy_item', 'clothHood'), /места/);
  assert.equal(player.gold, 82);
  trade('sell_item', 'ironSword');
  assert.equal(player.gold, 86);
  move('keeper');
  cmd('accept_quest', { questId: 'gel_for_lanterns' });
  world.grantReward(player, [{ item: 'slimeGel', quantity: 4 }]);
  assert.throws(() => cmd('complete_quest', { questId: 'gel_for_lanterns' }), /место/);
  assert.deepEqual(player.inventory, { slimeGel: 4 });
  assert.equal(player.gold, 86);
  assert.equal(player.activeQuests.gel_for_lanterns, 3);
  move('merchant');
  trade('sell_item', 'slimeGel');
  move('keeper');
  cmd('complete_quest', { questId: 'gel_for_lanterns' });
  assert.deepEqual(player.inventory, { eclipseTonic: 1 });
  assert.equal(player.gold, 104);
});

test('PostgreSQL restores both legacy characters and the new quest fields without changing the existing row format', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role lms_backend;');
  for (const file of ['auth-schema.sql', 'game-schema.sql']) {
    await db.exec(await readFile(new URL('../../server/' + file, import.meta.url), 'utf8'));
  }
  await db.query("insert into app_auth.users(id,email,password) values('hero','hero@example.test','{}')");
  const old = { id: 'hero', zone: 'village', x: -4, z: 4, hp: 100, xp: 15, inventory: { slimeGel: 1 } };
  await db.query('insert into app_game.characters(user_id,version,data) values($1,1,$2)', [old.id, JSON.stringify(old)]);
  const store = new PostgresStore(db), world = new World();
  world.use(npcPlugin);
  const player = world.join(old.id, (await store.load())[0]);
  assert.deepEqual([player.gold, player.activeQuests, player.completedQuests], [0, {}, []]);
  assert.equal(player.xp, 15);
  world.command(old.id, { type: 'accept_quest', npcId: 'keeper', questId: 'gel_for_lanterns' });
  world.grantReward(player, [{ item: 'slimeGel', quantity: 4 }]);
  world.command(old.id, { type: 'complete_quest', npcId: 'keeper', questId: 'gel_for_lanterns' });
  world.command(old.id, { type: 'accept_quest', npcId: 'keeper', questId: 'clear_trail' });
  await store.save([world.character(old.id)]);
  const restored = new World().join(old.id, (await new PostgresStore(db).load())[0]);
  assert.deepEqual([restored.gold, restored.activeQuests, restored.completedQuests], [16, { clear_trail: 0 }, ['gel_for_lanterns']]);
  assert.deepEqual(restored.inventory, { slimeGel: 2, eclipseTonic: 1 });
});

test('HTTP walks to the NPC, filters private quest data and saves a replayed trade once', async t => {
  let saved;
  const game = await createGameServer({ development: true, store: { async load() { return []; }, async save(data) { saved = data; } } });
  t.after(() => game.close());
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${game.server.address().port}`;
  const headers = { 'Content-Type': 'application/json' };
  const session = await (await fetch(url + '/session', { method: 'POST', headers, body: '{}' })).json();
  const p = game.world.players.get(session.id);
  headers.Authorization = 'Bearer ' + session.token;
  const send = body => fetch(url + '/command', { method: 'POST', headers,
    body: JSON.stringify({ npcId: 'merchant', mapRevision: 0, ...body }) });
  assert.equal((await send({ type: 'approach_npc', npcId: 'keeper', seq: 0 })).status, 200);
  assert.ok(p.moveGoal.x < 0 && p.moveGoal.z > 0);
  Object.assign(p, { x: 4, z: 4, gold: 50, moveGoal: null });
  game.world.placeOnGround(p);
  assert.equal((await send({ type: 'buy_item', item: 'ironSword', mapRevision: 99 })).status, 409);
  const buy = { type: 'buy_item', item: 'ironSword', operationSeq: 1 };
  assert.deepEqual(await Promise.all([send(buy), send(buy)]).then(results => results.map(response => response.status)), [200, 200]);
  assert.equal(p.gold, 32);
  assert.equal(saved[0].gold, 32);
  assert.deepEqual(saved[0].inventory, { ironSword: 1 });
  assert.equal((await send({ type: 'buy_item', item: 'clothHood', operationSeq: 1 })).status, 409);
  const viewer = game.world.join('viewer');
  const peer = game.world.snapshot(viewer.id).players.find(other => other.id === p.id);
  assert.equal(peer.gold, undefined);
  assert.equal(peer.activeQuests, undefined);
});

test('published NPC lists replace defaults and control availability of quests and items', () => {
  const { world, player, cmd } = setup();
  const npc = { id: '550e8400-e29b-41d4-a716-446655440000', template: 'merchant', x: 0, z: 0, stock: ['ancientCore'] };
  const level = { ...defaultWorld, objects: [], npcs: [npc] };
  const templates = new Set(defaultWorld.spawns.map(point => point.type));
  assert.throws(() => validateLevel({ ...level, npcs: [{ ...npc, stock: ['invalid'] }] }, undefined, templates, npcCatalog));
  assert.throws(() => validateLevel({ ...level, npcs: [npc, npc] }, undefined, templates, npcCatalog));
  assert.throws(() => validateLevel({ ...level, npcs: [{ ...npc, quests: [] }] }, undefined, templates, npcCatalog));
  world.configureMap(validateLevel(level, undefined, templates, npcCatalog));
  player.gold = 100;
  assert.deepEqual(world.snapshot(player.id).npcs.map(({ id, stock }) => [id, stock]), [[npc.id, ['ancientCore']]]);
  assert.throws(() => cmd('buy_item', { npcId: npc.id, item: 'ironSword' }), /нет этого/);
  cmd('buy_item', { npcId: npc.id, item: 'ancientCore' });
  assert.equal(player.inventory.ancientCore, 1);
  world.configureMap({ ...level, npcs: [] });
  assert.deepEqual(world.snapshot(player.id).npcs, []);
});

test('stack sale checks the confirmed quantity and leaves all other stacks and equipment', () => {
  const { player, cmd, move } = setup();
  move('merchant');
  Object.assign(player.inventory, { slimeGel: 3, ironSword: 2 });
  const send = quantity => cmd('sell_stack', { npcId: 'merchant', item: 'slimeGel', quantity, gold: 9999 });
  const earlier = stackSale(player.inventory, content.items, 'slimeGel');
  player.inventory.slimeGel++;
  assert.throws(() => send(earlier.quantity), /Количество изменилось/);
  assert.equal(player.gold, 0);
  const current = stackSale(player.inventory, content.items, 'slimeGel');
  send(current.quantity);
  assert.equal(player.gold, 8);
  assert.deepEqual(player.inventory, { ironSword: 2 });
  assert.equal(player.equipment.weapon, 'trainingSword');
  assert.throws(() => send(current.quantity), /нельзя/);
});

test('map-authored quests are validated, preserved across publication, and cannot be rewarded twice', () => {
  const { world, player, cmd } = setup();
  const id = '7f34609e-d46f-403a-a5cc-f8141b1af1eb';
  const quest = { id, title: 'Свет в лесу', description: 'Принеси кристаллы.', type: 'collect',
    targetId: 'forestCrystal', requiredCount: 2, reward: { xp: 20, gold: 11 } };
  const npc = { id: 'keeper', template: 'keeper', x: 0, z: 0, quests: [id] };
  const base = { ...defaultWorld, objects: [], npcs: [npc] };
  const validate = (quests, npcs = base.npcs) => validateLevel({ ...base, quests, npcs }, undefined, new Set(), npcCatalog);
  assert.throws(() => validate([]), /список заданий/);
  assert.throws(() => validate([{ ...quest, reward: { xp: 0, gold: 0 } }]), /награду|опыт/);
  assert.throws(() => validate([{ ...quest, targetId: 'slime' }]), /цель/);
  assert.throws(() => validate([{ ...quest, reward: { xp: 0, gold: 0, item: 'eclipseTonic', quantity: 21 } }]), /количество/);
  world.configureMap(validate([quest]));
  cmd('accept_quest', { questId: id });
  world.grantReward(player, [{ item: 'forestCrystal', quantity: 1 }]);
  assert.equal(player.activeQuests[id], 1);
  world.configureMap(validate([{ ...quest, title: 'Огонь в лесу' }]));
  assert.equal(player.activeQuests[id], 1);
  const saved = world.character(player.id);
  world.configureMap(validate([], [{ ...npc, quests: [] }]));
  const away = world.join('away', { ...saved, id: 'away' });
  world.grantReward(away, [{ item: 'forestCrystal', quantity: 1 }]);
  assert.equal(away.activeQuests[id], 1);
  world.configureMap(validate([{ ...quest, targetId: 'slimeGel' }]));
  assert.equal(away.activeQuests[id], 0);
  assert.equal(player.activeQuests[id], 0);
  world.grantReward(player, [{ item: 'slimeGel', quantity: 2 }]);
  cmd('complete_quest', { questId: id });
  assert.equal(player.gold, 11);
  assert.ok(player.completedQuests.includes(id));
  assert.equal(Object.hasOwn(player.questObjectives, id), false);
  world.configureMap(validate([], [{ ...npc, quests: [] }]));
  assert.deepEqual(world.join('returned', { ...world.character(player.id), id: 'returned' }).completedQuests, [id]);
  world.configureMap(validate([quest]));
  assert.throws(() => cmd('accept_quest', { questId: id }), /уже/);
});
