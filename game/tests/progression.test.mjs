import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { World } from '../core/world.mjs';
import { content } from '../content.mjs';
import { combatContent } from './fixtures.mjs';
import { progression, stats, rollLoot } from '../core/progression.mjs';
import { PostgresStore } from '../core/postgres-store.mjs';
import { skillsPlugin } from '../core/skillsPlugin.mjs';

const create = () => { const world = new World({ content: combatContent, random: () => .5 }); return { world, p: world.join('a') }; };
const kill = (world, p) => {
  Object.assign(p, { zone: 'village', x: -32, z: 0, cooldown: 0 });
  world.monsters.get('test-slime-1').hp = 1;
  world.command(p.id, { type: 'cast', ability: 'strike', target: 'test-slime-1' });
};
test('cumulative XP determines level boundaries and level cap', () => {
  for (const [xp, level] of [[0,1],[59,1],[60,2],[179,2],[180,3],[11400,20],[999999,20]]) assert.equal(progression(xp, content).level, level);
  assert.equal(progression(11400, content).nextLevelXP, null);
});
test('kill grants level, points, full health and server-generated loot once', () => {
  const { world, p } = create(); p.xp = 59; p.hp = 1;
  world.random = () => .56;
  kill(world, p);
  const s = world.snapshot('a').self;
  assert.equal(s.stats.level, 2); assert.equal(s.stats.unspentPoints, 3);
  assert.equal(s.hp, s.stats.maxHP); assert.equal(s.inventory.slimeGel, 1); assert.equal(s.inventory.ironSword, 1);
  assert.equal(s.events[0].levelsGained, 1);
  assert.throws(() => world.command('a', { type: 'cast', ability: 'strike', target: 'test-slime-1' }));
  assert.equal(p.xp, 68);
});
test('attribute points cannot be forged, overspent or assigned to unknown attributes', () => {
  const { world, p } = create(); p.xp = 60;
  world.command('a', { type: 'allocate', attribute: 'strength', amount: 2 });
  world.command('a', { type: 'allocate', attribute: 'vitality' });
  assert.equal(stats(p, content).attack, 18); assert.equal(stats(p, content).maxHP, 122);
  for (const cmd of [{ attribute: 'strength' }, { attribute: '__proto__' }, { attribute: 'agility', amount: -1 }, { attribute: 'agility', amount: .1 }, { attribute: 'agility', amount: NaN }]) assert.throws(() => world.command('a', { type: 'allocate', ...cmd }));
});
test('equipping swaps owned items without duplication and requires the item level', () => {
  const { world, p } = create(); p.inventory.ironSword = 1; p.inventory.dawnBlade = 1;
  const before = world.character('a');
  assert.throws(() => world.command('a', { type: 'equip', item: 'dawnBlade' }));
  assert.deepEqual(world.character('a'), before);
  assert.throws(() => world.command('a', { type: 'equip', item: 'moonBlade' }));
  assert.throws(() => world.command('a', { type: 'equip', item: '__proto__' }));
  world.command('a', { type: 'equip', item: 'ironSword' });
  assert.equal(stats(p, content).attack, 15); assert.equal(p.inventory.ironSword, undefined); assert.equal(p.inventory.trainingSword, 1);
  assert.throws(() => world.command('a', { type: 'equip', item: 'ironSword' }));
  world.command('a', { type: 'unequip', slot: 'weapon' });
  assert.equal(p.inventory.ironSword, 1); assert.equal(p.equipment.weapon, undefined); assert.equal(stats(p, content).attack, 4);
});
test('equipment swaps and vitality allocation do not generate free health', () => {
  const world = new World(), p = world.join('a'); p.xp = 60; p.hp = 45; p.inventory.amberCharm = 1;
  world.command('a', { type: 'equip', item: 'amberCharm' });
  assert.equal(p.hp, 45); assert.equal(stats(p, content).maxHP, 132);
  world.command('a', { type: 'unequip', slot: 'trinket' }); assert.equal(p.hp, 45);
  world.command('a', { type: 'allocate', attribute: 'vitality' }); assert.equal(p.hp, 45);
  world.tick(.25); assert.equal(p.hp, 47, 'The safe village restores health');
});
test('armor reduces incoming damage and critical strikes increase outgoing damage', () => {
  const modified = structuredClone(combatContent); modified.spawns = combatContent.spawns.filter(spawn => spawn.type === 'ancientSlime');
  const world = new World({ content: modified, random: () => 0 }); const p = world.join('a');
  p.xp = 900; p.inventory.guardianPlate = 1;
  world.command('a', { type: 'equip', item: 'guardianPlate' });
  Object.assign(p, { zone: 'village', x: 6, z: 9 });
  const hp = p.hp; world.tick(.05); assert.ok(hp - p.hp < 16 && hp - p.hp > 0);
  const monster = world.monsters.get('test-slime-5'); const before = monster.hp;
  world.command('a', { type: 'cast', ability: 'strike', target: monster.id });
  assert.equal(before - monster.hp, Math.round(stats(p, content).attack * 1.5));
});
test('loot tiers have deterministic weighted boundaries and stack overflow is reported', () => {
  assert.deepEqual(rollLoot(content.lootTables.meadow, () => 0), [{ item: 'slimeGel', quantity: 1 }]);
  assert.equal(rollLoot(content.lootTables.meadow, () => .999).at(-1).item, 'rangerVest');
  assert.equal(rollLoot(content.lootTables.ancient, () => .999).at(-1).item, 'dawnBlade');
  const { world, p } = create(); p.inventory.slimeGel = 999; kill(world, p);
  assert.equal(p.inventory.slimeGel, 999); assert.deepEqual(p.events[0].overflow, ['slimeGel']);
});
test('legacy characters keep XP and items; invalid new attributes and equipment are rejected', () => {
  const old = { id: 'old', zone: 'village', x: 2, z: 3, hp: 70, xp: 180, inventory: { slimeGel: 9 }, name: 'Старый герой' };
  const world = new World(); world.join('old', old);
  const p = world.character('old'); assert.equal(p.schemaVersion, 2); assert.equal(p.xp, 180); assert.equal(p.inventory.slimeGel, 9);
  assert.equal(world.snapshot('old').self.stats.unspentPoints, 6); assert.equal(p.equipment.weapon, 'trainingSword');
  assert.equal('events' in p, false); assert.equal('stats' in p, false);
  const other = new World();
  assert.throws(() => other.join('old', { ...p, attributes: { strength: 99, vitality: 0, agility: 0 } }));
  assert.throws(() => other.join('old', { ...p, equipment: { chest: 'dawnBlade' } }));
});
test('database migration accepts old saves and persists upgraded equipment and allocations', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role lms_backend;");
  await db.exec(await fs.readFile(new URL('../../server/auth-schema.sql', import.meta.url), 'utf8'));
  const schema = await fs.readFile(new URL('../../server/game-schema.sql', import.meta.url), 'utf8');
  await db.exec(schema.replace('default 2 check(version in (1,2))', 'default 1 check(version=1)'));
  await db.query("insert into app_auth.users(id,email,password) values('old','old@example.test','{}')");
  const old = { id: 'old', zone: 'village', x: 0, z: 0, hp: 90, xp: 180, inventory: { ironSword: 1, slimeGel: 7 } };
  await db.query('insert into app_game.characters(user_id,version,data) values($1,1,$2)', ['old', JSON.stringify(old)]);
  await db.exec(await fs.readFile(new URL('../../server/game-progression.sql', import.meta.url), 'utf8'));
  const store = new PostgresStore(db), world = new World(); world.join('old', (await store.load())[0]);
  world.use(skillsPlugin);
  world.command('old', { type: 'equip', item: 'ironSword' }); world.command('old', { type: 'allocate', attribute: 'strength', amount: 2 });
  world.command('old', { type: 'learn_skill', skillId: 'ironSkin', rank: 1 });
  await store.save([world.character('old')]);
  const row = (await db.query('select version,data from app_game.characters')).rows[0]; assert.equal(row.version, 2);
  const restored = new World(); restored.join('old', (await store.load())[0]);
  assert.equal(restored.snapshot('old').self.stats.attack, 23); assert.equal(restored.character('old').inventory.slimeGel, 7);
  assert.deepEqual(restored.character('old').learnedSkills, { ironSkin: 1 });
  assert.equal(restored.character('old').skillPoints, 1);
});
