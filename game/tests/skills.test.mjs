import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../core/world.mjs';
import { content } from '../content.mjs';
import { stats } from '../core/progression.mjs';
import { skillsPlugin } from '../core/skillsPlugin.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';
import { COLLISION_BOX } from '../shared/CollisionWorld.js';

const spawn = (id, x, z, type = 'slime') => ({ id, type, x, z, zone: 'village' });
function setup(options = {}) {
  const world = new World({ content: { ...content, ...options }, random: () => .5 });
  world.use(skillsPlugin);
  const p = world.join('hero');
  return {
    world, p,
    learn: (skillId, rank) => world.command(p.id, { type: 'learn_skill', skillId, rank }),
    use: (skillId, targetId) => world.command(p.id, { type: 'use_skill', skillId, targetId }),
    gain: xp => world.grantReward(p, [], xp),
  };
}
const blade = learn => {
  learn('powerStrike', 1);
  for (let rank = 1; rank <= 3; rank++) learn('bladeMastery', rank);
};
const defense = learn => {
  learn('secondWind', 1);
  for (let rank = 1; rank <= 3; rank++) learn('ironSkin', rank);
};

test('validates talent levels, branch spending, points and ranks across saved characters', () => {
  const { world, p, learn, gain } = setup();
  assert.throws(() => learn('powerStrike', 1), /уровень 2/);
  gain(600);
  assert.equal(p.skillPoints, 4);
  assert.throws(() => learn('dash', 1), /предыдущие ярусы/);
  const base = stats(p, content).attack;
  assert.throws(() => learn('bladeMastery', 2), /Ранг/);
  learn('bladeMastery', 1);
  learn('bladeMastery', 1);
  assert.equal(p.skillPoints, 3);
  learn('bladeMastery', 2);
  learn('dash', 1);
  assert.equal(stats(p, content).attack, base + 4);
  assert.throws(() => learn('whirlwind', 1), /уровень 9/);
  assert.throws(() => learn('bulwark', 1), /предыдущие ярусы/);
  const saved = world.character(p.id);
  const restored = new World();
  const player = restored.join(p.id, { ...saved, skillPoints: 99 });
  assert.deepEqual(player.learnedSkills, { bladeMastery: 2, dash: 1 });
  assert.equal(player.skillPoints, 1);
  assert.throws(() => learn('__proto__', 1));
});

test('strikes use live targets and server range, and keep cooldown and resource across reconnects', () => {
  const { world, p, gain, learn, use } = setup({ skillResource: { ...content.skillResource, max: 35, regen: 10 } });
  world.setSpawns([spawn('near', 0, 2), spawn('far', 0, 8)]);
  assert.throws(() => use('powerStrike', 'near'), /изучите/);
  gain(180);
  learn('powerStrike', 1);
  learn('secondWind', 1);
  assert.throws(() => use('powerStrike', 'far'), /пределах/);
  assert.equal(world.snapshot(p.id).skillState.energy, 35);
  use('powerStrike', 'near');
  assert.ok(world.monsters.get('near').hp < content.monsters.slime.hp);
  const watcher = world.join('peer');
  const snap = world.snapshot(watcher.id);
  assert.equal(snap.skillCasts[0].skillId, 'powerStrike');
  assert.equal(snap.skillCasts[0].actorId, p.id);
  assert.equal(Object.hasOwn(snap.players[0], 'learnedSkills'), false);
  const saved = world.character(p.id);
  world.players.delete(p.id);
  const reconnected = world.join(p.id, saved);
  reconnected.hp = 60;
  assert.throws(() => use('powerStrike', 'near'), /восстанавливается/);
  assert.throws(() => use('secondWind'), /запаса сил/);
  assert.equal(world.snapshot(p.id).skillState.energy, 15);
  for (let i = 0; i < 10; i++) world.tick(.25);
  const before = reconnected.hp, max = stats(reconnected, content).maxHP;
  use('secondWind');
  assert.equal(reconnected.hp, Math.min(max, before + Math.round(.22 * max)));
});

test('area strikes count real kills and dash stops at a collider', () => {
  const { world, p, gain, learn, use } = setup();
  const first = spawn('first', -1.5, 1), second = spawn('second', -2, -1), beyond = spawn('beyond', .85, 0);
  const objects = [{ prefab: COLLISION_BOX, position: [0, 0, 0], rotation: [0, 0, 0], scale: [.08, 1.5, 3] }];
  world.configureMap({ ...defaultWorld, objects, foliage: {}, spawns: [first, second, beyond] });
  Object.assign(p, { x: -3, z: 0, facing: { x: 1, z: 0 } });
  world.placeOnGround(p);
  gain(2160);
  blade(learn);
  learn('dash', 1);
  learn('whirlwind', 1);
  let kills = 0;
  for (const id of ['first', 'second']) world.monsters.get(id).hp = 25;
  world.use(() => ({ notify(name) { if (name === 'monsterKilled') kills++; } }));
  use('whirlwind');
  assert.equal(kills, 2);
  assert.equal(p.inventory.slimeGel, 2);
  assert.equal(world.monsters.get('beyond').hp, content.monsters.slime.hp);
  use('dash');
  assert.ok(p.x > -1 && p.x < -.5);
  assert.equal(p.isGrounded, true);
  assert.ok(world.snapshot(p.id).skillCasts.some(cast => cast.skillId === 'dash' && cast.end.x === p.x));
  assert.equal(world.snapshot(p.id).skillState.energy, 40);
});

test('guard reduces incoming damage and shield bash stops monster attacks during a stun', () => {
  const { world, p, gain, learn, use } = setup();
  world.setSpawns([spawn('ancient', 0, 1, 'ancientSlime')]);
  gain(2160);
  defense(learn);
  learn('bulwark', 1);
  learn('shieldBash', 1);
  const monster = world.monsters.get('ancient');
  const health = p.hp;
  use('bulwark');
  world.tick(.05);
  const normal = Math.max(1, Math.round(16 * (1 - stats(p, content).damageReduction)));
  assert.equal(p.hp, health - Math.round(normal * .6));
  use('shieldBash', 'ancient');
  const during = p.hp;
  monster.cooldown = 0;
  for (let i = 0; i < 5; i++) world.tick(.25);
  assert.equal(p.hp, during);
  assert.ok(monster.stunnedUntil > world.time);
  world.tick(.25);
  assert.ok(p.hp < during);
});
