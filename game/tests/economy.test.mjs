import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { economyPlugin, repairQuote } from '../core/economyPlugin.mjs';
import { npcPlugin } from '../core/npcPlugin.mjs';
import { PostgresStore } from '../core/postgres-store.mjs';
import { stats } from '../core/progression.mjs';
import { World } from '../core/world.mjs';
import { marketBagRows } from '../shared/Economy.js';
import { createPlatformGame } from '../../server/game.mjs';

const atMerchant = (world, player) => { Object.assign(player, { x: 4, z: 4 }); world.placeOnGround(player); };
const operation = (type, fields = {}) => ({ type, npcId: 'merchant', mapRevision: 0, operationId: randomUUID(), ...fields });

test('crafting, durability and bag upgrades preserve items and enforce station distance', async () => {
  let time = 10_000;
  const world = new World({ random: () => 0 });
  world.use(npcPlugin);
  world.use(economyPlugin, { now: () => time });
  const player = world.join('hero');
  player.gold = 10_000;
  const command = body => world.command(player.id, body);
  const choose = operation('choose_profession', { professionId: 'alchemy' });
  await assert.rejects(() => command(choose), /Подойдите/);
  atMerchant(world, player);
  await command(choose);
  assert.equal(player.profession, 'alchemy');
  const change = operation('choose_profession', { professionId: 'leatherworking' });
  await command(change); await command(change);
  assert.equal(player.gold, 9250);
  await command(operation('choose_profession', { professionId: 'alchemy' }));
  Object.assign(player.inventory, { empty_vial: 2, meadow_herb: 2, slimeGel: 3 });
  const craft = operation('craft_item', { recipeId: 'heal_draught' });
  await command(craft); await command(craft);
  assert.deepEqual(player.inventory, {});
  time += 1799; world.tick(.05);
  assert.equal(player.inventory.heal_draught, undefined);
  time++; world.tick(.05);
  assert.equal(player.inventory.heal_draught, 2);
  assert.equal(player.professionLevel, 2);

  player.inventory.ironSword = 1;
  world.command(player.id, { type: 'equip', item: 'ironSword' });
  assert.equal(stats(player, world.content).attack, 15);
  world.notify('equipmentUsed', player);
  assert.equal(player.equipmentDurability.weapon, 49.75);
  world.notify('playerDied', player);
  assert.equal(player.equipmentDurability.weapon, 42.25);
  player.equipmentDurability.weapon = 0;
  assert.equal(stats(player, world.content).attack, 4);
  world.command(player.id, { type: 'unequip', slot: 'weapon' });
  assert.equal(player.bagDurability.ironSword[0], 0);
  world.command(player.id, { type: 'equip', item: 'ironSword' });
  assert.equal(player.equipmentDurability.weapon, 0);
  const cost = repairQuote(player, world.content), wallet = player.gold;
  await command(operation('repair_all'));
  assert.equal(player.gold, wallet - cost);
  assert.equal(stats(player, world.content).attack, 15);

  player.inventory.swift_draught = 1;
  await command(operation('consume', { item: 'swift_draught' }));
  assert.equal(world.moveSpeed(player), 7.5);
  time += 30_000;
  assert.equal(world.moveSpeed(player), 6);
  const before = player.gold;
  for (const [capacity, price] of [[20,100],[24,500],[28,2000],[32,5000]]) {
    const balance = player.gold;
    await command(operation('buy_bag_slot'));
    assert.equal(player.bagSlots, capacity);
    assert.equal(player.gold, balance - price);
  }
  assert.equal(player.gold, before - 7600);
  await assert.rejects(() => command(operation('buy_bag_slot')), /предел/);
});

test('starter loot has a cash price and crafts usable defensive equipment and consumables', async () => {
  let time = 10_000;
  const world = new World({ random: () => 0 });
  world.use(npcPlugin);
  world.use(economyPlugin, { now: () => time });
  const seller = world.join('seller'), alchemist = world.join('alchemist'), tailor = world.join('tailor');
  for (const player of [seller, alchemist, tailor]) atMerchant(world, player);
  Object.assign(seller.inventory, { slimeGel: 3, mudNodule: 1, boarHide: 1, boarTusk: 1 });
  world.command(seller.id, { type: 'sell_stack', npcId: 'merchant', item: 'slimeGel', quantity: 3 });
  for (const item of ['mudNodule', 'boarHide', 'boarTusk']) world.command(seller.id, { type: 'sell_item', npcId: 'merchant', item });
  assert.equal(seller.gold, 21);
  await world.command(alchemist.id, operation('choose_profession', { professionId: 'alchemy' }));
  alchemist.professionLevel = 10;
  Object.assign(alchemist.inventory, { mudNodule: 1, slimeGel: 2, empty_vial: 2 });
  await world.command(alchemist.id, operation('craft_item', { recipeId: 'storm_ward' }));
  await world.command(tailor.id, operation('choose_profession', { professionId: 'leatherworking' }));
  Object.assign(tailor.inventory, { boarHide: 2, boarTusk: 2, tanning_salt: 1 });
  await world.command(tailor.id, operation('craft_item', { recipeId: 'trail_leather' }));
  time += 2200;
  world.tick(.05);
  assert.deepEqual(tailor.inventory, { trail_leather: 1 });
  assert.deepEqual(alchemist.inventory, { storm_ward: 2 });
  await world.command(alchemist.id, operation('consume', { item: 'storm_ward' }));
  const attacker = { type: 'mud_chunk' };
  world.monsterHit(attacker, seller, 36, 'slam');
  world.monsterHit(attacker, alchemist, 36, 'slam');
  assert.equal(seller.hp, 67);
  assert.equal(alchemist.hp, 80);
});

test('a lost COMMIT response fences autosave until its durable result is verified', async () => {
  let queries = 0, applied = 0, released;
  const store = new PostgresStore({
    async connect() {
      return {
        async query(sql) { if (sql === 'commit') throw Object.assign(new Error('Connection closed after commit'), { code: 'ECONNRESET' }); },
        release(error) { released = error; },
      };
    },
    async query() {
      if (++queries === 1) throw new Error('Database temporarily unavailable');
      return { rows: [{}] };
    },
  }, { economy: true });
  await assert.rejects(() => store.transaction(async () => ({ listingId: 1 }), () => ({
    async verify(db) { return (await db.query('read receipt')).rows.length === 1; },
    apply() { applied++; },
  })), /temporarily unavailable/);
  assert.equal(released.code, 'ECONNRESET');
  await assert.rejects(() => store.save([]), /verified before saving/);
  assert.equal(applied, 0);
  assert.equal(await store.recoverPendingCommit(), true);
  assert.equal(applied, 1);
  assert.equal(await store.recoverPendingCommit(), false);
});

test('PostgreSQL commits a market purchase once, credits offline earnings and returns escrow', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role lms_backend;');
  for (const migration of ['auth-schema.sql', 'game-schema.sql']) {
    await db.exec(await readFile(new URL(`../../server/${migration}`, import.meta.url), 'utf8'));
  }
  for (const id of ['seller', 'buyer-one', 'buyer-two', 'legacy']) {
    await db.query('insert into app_auth.users(id,email,password) values($1,$2,$3)', [id, id + '@example.test', '{}']);
  }
  const legacy = { id: 'legacy', zone: 'village', x: 0, z: 0, hp: 100, xp: 0, inventory: {} };
  await db.query('insert into app_game.characters(user_id,version,data) values($1,1,$2)', [legacy.id, JSON.stringify(legacy)]);
  const migration = await readFile(new URL('../../server/game-economy.sql', import.meta.url), 'utf8');
  await db.exec(migration); await db.exec(migration);
  const store = new PostgresStore(db, { economy: true });
  assert.equal((await store.load())[0].bagSlots, 20);
  const publicURL = 'https://college.example.test';
  const game = await createPlatformGame({ pool: db, publicURL, auth: { async streamIdentity(request) {
    const uid = request.headers.get('cookie')?.split('=')[1];
    return uid ? { uid, sessionHash: `fixture:${uid}` } : null;
  } } });
  let closed = false;
  t.after(async () => { if (!closed) await game.close(); });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${game.server.address().port}/secret-world`;
  const post = (route, body, token, id) => fetch(origin + route, { method: 'POST', body: JSON.stringify(body), headers: {
    'Content-Type': 'application/json', Origin: publicURL, ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(id ? { Cookie: `__Host-lms_session=${id}` } : {}),
  } });
  const login = async id => (await post('/session', { name: id }, null, id)).json();
  const state = session => fetch(origin + '/state', { headers: { Authorization: `Bearer ${session.token}`,
    Cookie: `__Host-lms_session=${session.id}` } }).then(response => response.json());
  const send = (session, body) => post('/command', body, session.token, session.id);
  try {
    const seller = await login('seller');
    const buyers = await Promise.all(['buyer-one', 'buyer-two'].map(login));
    assert.equal(seller.snapshot.self.bagSlots, 16);
    for (const { id } of [seller, ...buyers]) {
      const avatar = game.world.players.get(id);
      avatar.gold = 200;
      atMerchant(game.world, avatar);
    }
    const avatar = game.world.players.get(seller.id);
    Object.assign(avatar.inventory, { ironSword: 1, empty_vial: 1 });
    avatar.bagDurability.ironSword = [23.5];
    const rows = marketBagRows(avatar, game.world.content);
    const vial = rows.find(row => row.id === 'empty_vial');
    assert.equal((await send(seller, operation('market_list_item', { itemId: vial.id, slotIndex: vial.slotIndex, durability: null, price: 100 }))).status, 400);
    const sword = rows.find(row => row.id === 'ironSword');
    const listing = operation('market_list_item', { itemId: sword.id, slotIndex: sword.slotIndex, durability: sword.durability, price: 100 });
    const listed = await (await send(seller, listing)).json();
    assert.deepEqual(await (await send(seller, listing)).json(), listed);
    assert.equal(avatar.gold, 195);
    assert.equal(avatar.inventory.ironSword, undefined);
    const browse = await (await send(buyers[0], operation('market_browse', { search: 'Железный', rarity: 'common' }))).json();
    assert.equal(browse.listings[0].item.durability, 23.5);
    assert.equal(browse.listings[0].item.bonuses.attack, 3);
    assert.equal((await post('/leave', {}, seller.token, seller.id)).status, 200);

    const purchase = operation('market_buy_item', { listingId: listed.listingId });
    const responses = await Promise.all(buyers.map(buyer => send(buyer, purchase)));
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
    const winner = buyers[responses.findIndex(response => response.ok)];
    const bought = game.world.players.get(winner.id);
    assert.equal(bought.gold, 100);
    assert.equal(bought.inventory.ironSword, 1);
    assert.deepEqual(bought.bagDurability.ironSword, [23.5]);
    assert.equal((await send(winner, purchase)).status, 200);
    assert.equal(bought.gold, 100);
    assert.equal((await db.query('select pending_gold from app_game.characters where user_id=$1', [seller.id])).rows[0].pending_gold, 95);

    const returned = await login('seller');
    assert.equal(returned.snapshot.self.gold, 290);
    assert.ok(returned.snapshot.chat.messages.some(message => message.channel === 'system' && message.text.includes('95 зол.')));
    assert.ok(!(await state(winner)).chat.messages.some(message => message.text.includes('95 зол.')));
    assert.equal((await db.query('select pending_gold from app_game.characters where user_id=$1', [seller.id])).rows[0].pending_gold, 0);
    const row = marketBagRows(bought, game.world.content).find(row => row.id === 'ironSword');
    const resale = await (await send(winner, operation('market_list_item', { slotIndex: row.slotIndex, itemId: row.id, durability: row.durability, price: 60 }))).json();
    await db.query("update app_game.market_listings set created_at=now()-interval '2 days', expires_at=now()-interval '1 day' where id=$1", [resale.listingId]);
    const cancelled = operation('market_cancel_listing', { listingId: resale.listingId });
    assert.equal((await send(winner, cancelled)).status, 200);
    assert.equal((await send(winner, cancelled)).status, 200);
    assert.equal(bought.inventory.ironSword, 1);
    assert.equal((await send(winner, operation('market_cancel_listing', { listingId: resale.listingId }))).status, 400);
    await game.close(); closed = true;
    const after = await store.load();
    assert.equal(after.find(player => player.id === winner.id).gold, 97);
    assert.equal(after.find(player => player.id === seller.id).gold, 290);
  } finally { if (!closed) { await game.close(); closed = true; } }
});
