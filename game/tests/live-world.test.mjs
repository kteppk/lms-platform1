import assert from 'node:assert/strict';
import test from 'node:test';
import { content, WORLD_EVENTS } from '../content.mjs';
import { World } from '../core/world.mjs';
import { krasnoyarskClock, liveWorldPlugin } from '../core/liveWorldPlugin.mjs';

const spawns = [
  { id: 'loch', zone: 'village', type: 'slime', x: 33, z: 14 },
  { id: 'forest', zone: 'village', type: 'mossSlime', x: 39, z: 14 },
  { id: 'far', zone: 'village', type: 'ancientSlime', x: -34, z: 1 },
];

function fixture(isoTime, eventRoll = .99) {
  let time = Date.parse(isoTime);
  const world = new World({ content: { ...content, spawns }, random: () => .97 });
  const dispose = world.use(liveWorldPlugin, { now: () => time, random: () => eventRoll });
  const player = world.join('player');
  const snapshot = () => world.snapshot(player.id);
  const advance = seconds => { time += seconds * 1000; world.tick(.05); };
  const force = (localTime, event) => { world.debugForceTime = localTime; world.debugForceEvent = event; world.tick(.05); };
  return { world, player, snapshot, advance, force, dispose };
}

test('the fixed UTC+7 clock changes at 06:00 and 21:00 and wraps midnight', () => {
  const expected = [
    ['2026-11-29T22:59:59Z', '05:59', 'night'],
    ['2026-11-29T23:00:00Z', '06:00', 'day'],
    ['2026-11-30T13:59:59Z', '20:59', 'day'],
    ['2026-11-30T14:00:00Z', '21:00', 'night'],
    ['2026-11-30T17:00:00Z', '00:00', 'night'],
  ];
  for (const [iso, time, phase] of expected) {
    const clock = krasnoyarskClock(Date.parse(iso), content.liveWorld);
    assert.equal(clock.time, time);
    assert.equal(clock.phase, phase);
  }
});

test('a natural storm replaces the slate of slimes and preserves damage and respawn through transitions', () => {
  const { world, player, snapshot, advance, force, dispose } = fixture('2026-11-30T04:00:00Z', .12);
  const first = world.monsters.get('loch');
  first.hp = content.monsters.slime.hp / 2;
  const dead = world.monsters.get('forest');
  Object.assign(dead, { hp: 0, respawnAt: 5 });
  advance(WORLD_EVENTS.CLEAR.durationSec);
  assert.equal(snapshot().env.event, 'STORM');
  assert.equal(world.monsters.get('loch').hp, 74);
  assert.equal(world.monsters.get('forest').respawnAt, 5);
  assert.ok([...world.monsters.values()].every(entity => entity.type === 'mud_chunk'));
  world.strike(player, world.monsters.get('loch'), content.abilities.strike);
  assert.equal(world.monsters.get('loch').hp, 68, 'The closed shell and armor mitigate the 12-point hit');
  advance(WORLD_EVENTS.STORM.durationSec);
  assert.equal(snapshot().env.event, 'CLEAR');
  assert.equal(world.monsters.get('loch').type, 'slime');
  assert.equal(world.monsters.get('forest').hp, 0);
  force('21:00', 'STORM');
  assert.equal(snapshot().env.event, 'CLEAR');
  assert.equal(world.monsters.get('night:loch').type, 'night_wisp');
  force('06:00', 'CLEAR');
  assert.equal(world.monsters.has('night:loch'), false);
  dispose();
  assert.equal(Object.hasOwn(snapshot(), 'env'), false);
});

test('Blood Moon doubles damage, proportional HP, respawn HP, XP and loot once and raises rare weight', () => {
  const { world, player, force, snapshot } = fixture('2026-11-30T16:00:00Z');
  const slime = world.monsters.get('loch');
  slime.hp = 21;
  force('23:00', 'BLOOD_MOON');
  assert.equal(slime.hp, 42);
  assert.equal(world.monsterMaxHP('slime'), 134);
  world.monsters.get('forest').hp = 0;
  world.monsters.get('forest').respawnAt = world.time;
  world.tick(.05);
  assert.equal(world.monsters.get('forest').hp, 150);
  Object.assign(player, { x: 32, z: 14 });
  for (let i = 0; i < 24; i++) world.tick(.05);
  assert.equal(player.hp, 67, 'The doubled leap is still mitigated by the starter tunic');
  slime.hp = 6;
  world.command(player.id, { type: 'cast', ability: 'strike', target: slime.id });
  assert.equal(player.xp, 18);
  assert.equal(player.inventory.slimeGel, 2);
  assert.equal(player.inventory.rangerVest, 2);
  assert.equal(snapshot().monsters.find(monster => monster.id === slime.id).maxHP, 134);
  assert.throws(() => world.command(player.id, { type: 'cast', ability: 'strike', target: slime.id }));
  const forest = world.monsters.get('forest');
  forest.hp = 1;
  world.random = () => .8;
  world.damageMonster(player, forest, 12, 0);
  assert.equal(player.inventory.guardianPlate, 2, 'The forest roll reaches the rare tier with the bonus');
  force('23:00', 'CLEAR');
  assert.equal(slime.hp, 0);
  assert.equal(world.monsterMaxHP('slime'), 67);
});

test('Eclipse reduces aggro, heals outside combat and grants a persistent consumable once per node', () => {
  const { world, player, force, snapshot } = fixture('2026-11-30T16:00:00Z');
  Object.assign(player, { x: 27, z: 14, hp: 53 });
  force('23:00', 'ECLIPSE');
  const { env, resources } = snapshot();
  assert.equal(env.remainingSec, WORLD_EVENTS.ECLIPSE.durationSec);
  assert.equal(world.monsters.get('loch').x, 33, 'Outside the reduced aggro range');
  assert.equal(player.hp, 53.8);
  assert.deepEqual(resources.map(node => node.type), ['eclipse_node', 'eclipse_node']);
  const [resource] = resources;
  const command = { type: 'interact', target: resource.id, quantity: 1000 };
  assert.throws(() => world.command(player.id, command), /Подойди ближе/);
  Object.assign(player, { x: 32, z: 14 });
  world.collisions = { blocksAttack: () => true };
  assert.throws(() => world.command(player.id, command), /Кристалл недоступен/);
  world.collisions = undefined;
  world.command(player.id, command);
  assert.equal(player.inventory.eclipseTonic, 1);
  const other = world.join('second');
  Object.assign(other, { x: 32, z: 14 });
  assert.throws(() => world.command(other.id, command), /Кристалл недоступен/);
  world.setSpawns(spawns);
  assert.equal(snapshot().resources.some(node => node.id === resource.id), false);
  world.command(player.id, { type: 'consume', item: 'eclipseTonic' });
  assert.equal(player.hp, 98.8);
  assert.equal(Object.hasOwn(world.character(player.id), 'combatUntil'), false);
  player.combatUntil = world.time + 3;
  Object.assign(player, { x: 27, z: 14, hp: 40 });
  world.tick(.05);
  assert.equal(player.hp, 40);
  force('06:00', 'ECLIPSE');
  assert.equal(snapshot().env.event, 'CLEAR');
  assert.deepEqual(snapshot().resources, []);
});

test('night event rolls respect phase cut-offs and use wall time for expiration', () => {
  const { snapshot, advance } = fixture('2026-11-29T22:55:30Z', .30);
  advance(240);
  assert.equal(snapshot().env.event, 'ECLIPSE');
  assert.equal(snapshot().env.remainingSec, 30);
  advance(30);
  assert.equal(snapshot().env.event, 'CLEAR');
  assert.equal(snapshot().env.phase, 'day');
});
