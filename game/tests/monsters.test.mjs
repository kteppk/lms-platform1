import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { createMonsterModel } from '../client/MonsterModels.js';
import { content, MONSTERS } from '../content.mjs';
import { stats } from '../core/progression.mjs';
import { World } from '../core/world.mjs';
import { liveWorldPlugin } from '../core/liveWorldPlugin.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';
import { validateLevel } from '../shared/LevelFormat.js';
import { spawnChoices, spawnTypes } from '../../server/world-map.mjs';

const spawn = (id, type, x) => ({ id, type, x, z: 0, zone: 'village' });
const step = (world, ticks) => { for (let i = 0; i < ticks; i++) world.tick(.05); };
const encounter = (spawns, random = () => .5) => new World({ content: { ...content, spawns }, random });
const damageTaken = (player, amount) => Math.round(amount * (1 - stats(player, content).damageReduction));

test('all six monsters are accepted in published spawn data and the editor catalog', () => {
  const definitions = Object.entries(MONSTERS);
  assert.deepEqual(definitions.map(([, def]) => def.level), [3, 5, 8, 12, 16, 20]);
  const spawns = definitions.map(([type], x) => ({ id: randomUUID(), type, x, z: 0 }));
  assert.deepEqual(validateLevel({ ...defaultWorld, spawns }, undefined, spawnTypes).spawns, spawns);
  for (const [id, { name, level, color, elite, lootTable }] of definitions) {
    const choice = spawnChoices.find(entry => entry.id === id);
    assert.equal(choice.name, name);
    assert.equal(choice.level, level);
    assert.equal(choice.color, color);
    assert.equal(Boolean(choice.elite), Boolean(elite));
    const loot = content.lootTables[lootTable];
    assert.ok([...loot.guaranteed, ...loot.rolls].every(({ item }) => item === null || content.items[item]));
  }
});

test('procedural models have distinct dimensions and animation state is local to each actor', () => {
  const dimensions = new Set();
  for (const [id, definition] of Object.entries(MONSTERS)) {
    const model = createMonsterModel(id, definition);
    const bounds = new Box3().setFromObject(model.body, true);
    const size = bounds.getSize(new Vector3());
    assert.ok(bounds.min.y >= -.05);
    assert.ok(bounds.max.y <= model.height + .01, `${id} overlaps its nameplate`);
    dimensions.add(size.toArray().map(value => value.toFixed(2)).join(','));
  }
  assert.equal(dimensions.size, 6);
  assert.equal(createMonsterModel('slime', content.monsters.slime), null);
  const wolf = createMonsterModel('timber_wolf', MONSTERS.timber_wolf);
  const otherWolf = createMonsterModel('timber_wolf', MONSTERS.timber_wolf);
  const legs = model => model.body.children.filter(part => part.isGroup);
  assert.equal(legs(wolf).length, 4);
  wolf.pose(1, false, 1);
  assert.ok(legs(wolf).every(leg => Math.abs(leg.rotation.x) > .4));
  assert.ok(legs(otherWolf).every(leg => leg.rotation.x === 0));
});

test('weather changes slime spawns and preserves authored mobs', () => {
  const world = encounter([spawn('slime', 'slime', 30), ...Object.keys(MONSTERS).map((id, i) => spawn(id, id, i))]);
  world.debugForceTime = '12:00';
  world.debugForceEvent = 'STORM';
  world.use(liveWorldPlugin, { now: () => 0 });
  assert.equal(world.monsters.get('slime').type, 'mud_chunk');
  const authored = Object.keys(MONSTERS).map(id => world.monsters.get(id));
  world.debugForceTime = '22:00';
  world.debugForceEvent = 'BLOOD_MOON';
  step(world, 1);
  assert.equal(world.monsters.get('slime').type, 'slime');
  assert.equal(world.monsters.get('night:slime').type, 'night_wisp');
  for (const mob of authored) assert.equal(world.monsters.get(mob.id), mob);
});

test('an attacked wolf recruits only nearby wolves', () => {
  const world = encounter([spawn('lead', 'timber_wolf', 2),
    spawn('follower', 'timber_wolf', 14), spawn('distant', 'timber_wolf', 22)]);
  const hunter = world.join('hunter');
  world.join('near-follower').x = 15;
  world.damageMonster(hunter, world.monsters.get('lead'), 10, 0);
  step(world, 1);
  assert.equal(world.monsters.get('follower').packTarget, hunter.id);
  assert.equal(world.monsters.get('distant').packTarget, null);
  world.monsters.get('follower').x = 14;
  step(world, 1);
  assert.ok(world.monsters.get('follower').x < 14, 'the follower ignores a different player at melee range');
  world.players.delete(hunter.id);
  step(world, 1);
  assert.equal(world.monsters.get('follower').packTarget, null);
});

test('slime jumps onto the marked point and the boar rushes along the marked lane', () => {
  for (const [type, start, ticks, kind] of [['slime', 3, 24, 'leap'], ['wild_boar', 7, 30, 'charge']]) {
    for (const dodge of [false, true]) {
      const world = encounter([spawn('mob', type, start)]);
      const player = world.join('player');
      step(world, 1);
      const cast = world.snapshot(player.id).monsters[0].cast;
      assert.equal(cast.kind, kind);
      assert.equal(world.monsters.get('mob').x, start, 'Warn before advancing');
      if (dodge) world.command(player.id, { type: 'move', x: 0, z: 1 });
      step(world, ticks);
      const mob = world.monsters.get('mob');
      assert.equal(player.hp, dodge ? 100 : 100 - damageTaken(player, content.monsters[type].ability.damage));
      assert.ok(mob.recoverUntil > world.time);
      assert.equal(mob.cast, null);
    }
  }
});

test('mud shell absorbs fists and broken weapons, including talents, and opens after a missed slam', () => {
  const world = encounter([spawn('mud', 'mud_chunk', 2)]), player = world.join('player');
  const mud = world.monsters.get('mud');
  const strike = () => world.strike(player, mud, content.abilities.strike);
  const full = mud.hp;
  player.equipmentDurability.weapon = 0;
  strike();
  assert.equal(mud.hp, full);
  assert.equal(world.snapshot(player.id).self.events[0].type, 'shellBlocked');
  world.command(player.id, { type: 'unequip', slot: 'weapon' });
  assert.equal(world.damageMonster(player, mud, 1000, 0), false);
  assert.equal(mud.hp, full);
  assert.equal(player.events.length, 1);
  player.xp = 360;
  player.inventory.ironSword = 1;
  world.command(player.id, { type: 'equip', item: 'ironSword' });
  strike();
  const closed = full - mud.hp;
  step(world, 1);
  assert.equal(world.snapshot(player.id).monsters[0].cast.kind, 'slam');
  world.command(player.id, { type: 'move', x: -1, z: 0 });
  step(world, 26);
  assert.equal(player.hp, 100);
  assert.equal(world.snapshot(player.id).monsters[0].exposed, true);
  const open = mud.hp;
  strike();
  assert.ok(open - mud.hp > closed);
  mud.hp = 1;
  strike();
  assert.equal(mud.hp, 0);
  assert.equal(player.inventory.mudNodule, 1);
});

test('storm leaves basic slimes close to the city', () => {
  const world = encounter([]);
  world.configureMap({ ...defaultWorld, objects: [], foliage: {}, terrain: { ...defaultWorld.terrain, size: 512 },
    spawns: [spawn('starter', 'slime', 30), spawn('far', 'slime', 140)] });
  world.debugForceTime = '12:00';
  world.debugForceEvent = 'STORM';
  world.use(liveWorldPlugin, { now: () => 0 });
  assert.equal(world.monsters.get('starter').type, 'slime');
  assert.equal(world.monsters.get('far').type, 'mud_chunk');
});

test('wolf critical hits increase damage by 50 percent', () => {
  for (const [roll, damage] of [[.01, 36], [.5, 24]]) {
    const world = encounter([spawn('wolf', 'timber_wolf', 2)], () => roll);
    const player = world.join('tester');
    step(world, 1);
    assert.equal(player.hp, 100 - damageTaken(player, damage));
  }
});

test('acolyte stops to cast for 1.5 seconds and rechecks range on impact', () => {
  for (const dodge of [false, true]) {
    const world = encounter([spawn('caster', 'skeletal_acolyte', 10)]);
    const player = world.join('tester');
    step(world, 1);
    const snapshot = () => world.snapshot(player.id).monsters[0];
    assert.equal(snapshot().cast.kind, 'ranged');
    assert.equal(snapshot().cast.endsAt - world.time, 1.5);
    step(world, 29);
    assert.equal(player.hp, 100);
    assert.equal(snapshot().x, 10);
    if (dodge) player.x = -3;
    step(world, 1);
    assert.equal(snapshot().cast, undefined);
    assert.equal(player.hp, dodge ? 100 : 100 - damageTaken(player, MONSTERS.skeletal_acolyte.damage));
  }
});

test('rootgnaw telegraphs a repeating area attack and respawns after ten minutes with epic loot', () => {
  const world = encounter([spawn('boss', 'rootgnaw_boss', 0)], () => .95);
  const first = world.join('first');
  const second = world.join('second');
  const outside = world.join('outside');
  first.x = 2;
  second.x = -3.4;
  outside.x = 6;
  const boss = world.monsters.get('boss');
  boss.cooldown = 99;
  const snapshot = () => world.snapshot(first.id).monsters[0];

  step(world, 170);
  assert.equal(snapshot().cast, undefined);
  step(world, 1);
  assert.equal(snapshot().cast.kind, 'aoe');
  assert.equal(snapshot().cast.radius, 4);
  assert.equal(snapshot().cast.endsAt - world.time, 1.5);
  step(world, 29);
  assert.equal(first.hp, 100);
  assert.equal(second.hp, 100);
  step(world, 1);
  assert.equal(snapshot().cast, undefined);
  assert.equal(first.hp, 100 - damageTaken(first, MONSTERS.rootgnaw_boss.ability.damage));
  assert.equal(second.hp, 100 - damageTaken(second, MONSTERS.rootgnaw_boss.ability.damage));
  assert.equal(outside.hp, 100);
  const firstImpact = world.time;
  boss.cooldown = 99;
  step(world, 170);
  assert.equal(snapshot().cast.kind, 'aoe');
  assert.ok(Math.abs(snapshot().cast.endsAt - firstImpact - 10) < 1e-8);

  boss.hp = 1;
  world.damageMonster(first, boss, 50, 0);
  assert.equal(boss.respawnAt, world.time + 600);
  assert.equal(snapshot().cast, undefined);
  assert.equal(first.inventory.dawnBlade, 1);
  assert.equal(first.inventory.rootwardenCharm, 1);
  world.time = boss.respawnAt - .07;
  step(world, 1);
  assert.equal(boss.hp, 0);
  step(world, 1);
  assert.equal(boss.hp, MONSTERS.rootgnaw_boss.hp);
  assert.equal(snapshot().cast, undefined);
});
