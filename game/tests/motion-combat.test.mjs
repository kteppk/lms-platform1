import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../core/world.mjs';
import { combatContent } from './fixtures.mjs';
import { LocalMotion, RemoteMotion, SnapshotClock } from '../client/motion.mjs';
import { COLLISION_BOX, COLLISION_FLOOR, CollisionWorld } from '../shared/CollisionWorld.js';
import { defaultWorld } from '../shared/DefaultWorld.js';

const object = (prefab, position, rotation = [0, 0, 0], scale = [1, 1, 1]) =>
  ({ prefab, position, rotation, scale });
const collisionLevel = objects => ({ ...defaultWorld, objects, spawns: [], foliage: {} });
const wall = (position, rotation = [0, 0, 0], width = 5.8) =>
  object(COLLISION_BOX, position, rotation, [width / 2, .8, .14]);

test('manually placed blocks stop swept movement and permit sliding along their sides', () => {
  const level = collisionLevel([
    wall([0, 0, 0]),
    wall([8, 0, 0], [0, Math.PI / 2, 0], 8.7),
    wall([-8, 6, 0]),
  ]);
  const collision = new CollisionWorld(level);
  const stop = collision.move({ x: 0, z: 3 }, 0, -7);
  assert.ok(stop.z >= .57 && stop.z < .58);
  const slide = collision.move({ x: 0, z: 1 }, 1.5, -1.1);
  assert.ok(slide.x > 1.49 && slide.z >= .57);
  assert.ok(collision.move({ x: 4, z: 2 }, 9, 0).x < 7.44);
  assert.deepEqual(collision.move({ x: -8, z: 3 }, 0, -6), { x: -8, z: -3 });
  const recovered = collision.freeNear({ x: 0, z: 0 });
  assert.equal(collision.occupied(recovered), false);
});

test('buildings and imported props are passable by default while rocks and trunks are solid', () => {
  const buildable = ['house', 'abbey', 'cottage', 'watchtower', 'bridge', 'fence', 'well', 'lantern', 'farm-yard', 'imported-building'];
  for (const prefab of buildable) {
    const collision = new CollisionWorld(collisionLevel([object(prefab, [0, 0, 0])]));
    assert.deepEqual(collision.move({ x: 0, z: 10 }, 0, -20), { x: 0, z: -10 }, prefab);
    assert.deepEqual(collision.move({ x: 0, z: 0 }, 6, 0), { x: 6, z: 0 }, prefab);
  }
  const level = collisionLevel([object('rock', [0, 0, 0])]);
  level.foliage.oak = [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 14, 0, 0, 1]];
  const collision = new CollisionWorld(level);
  assert.ok(collision.move({ x: 0, z: 4 }, 0, -8).z > 1);
  assert.ok(collision.move({ x: 14, z: 4 }, 0, -8).z > 2);
});

test('a walkable deck spans a channel and an elevated entrance requires a step or ramp', () => {
  const deck = object(COLLISION_FLOOR, [0, -.1, 0], [0, 0, 0], [2, .2, 8]);
  const level = collisionLevel([object('bridge', [0, .29, 0]), deck]);
  const { size, segments } = level.terrain;
  const heightmap = level.terrain.heightmap.map((_, i) => Math.abs(Math.floor(i / (segments + 1)) * size / segments - size / 2) <= 4 ? -2 : 0);
  level.terrain = { ...level.terrain, heightmap };
  const world = new CollisionWorld(level);
  assert.deepEqual(world.move({ x: 0, z: -12 }, 0, 24), { x: 0, z: 12 });
  assert.deepEqual(world.move({ x: 0, z: 12 }, 0, -24), { x: 0, z: -12 });
  assert.equal(world.groundHeightAt(0, 0), -2);
  assert.ok(Math.abs(world.heightAt(0, 0) - .3) < 1e-6);
  assert.equal(world.occupied({ x: 0, z: 0 }), false);
  assert.equal(world.blocksAttack({ x: 0, z: -3 }, { x: 0, z: 3 }), false);
  assert.deepEqual(world.raycastFloor({ x: 0, y: 4, z: 0 }, { x: 0, y: -1, z: 0 }),
    { distance: 3.7, point: { x: 0, z: 0 } });

  const high = new CollisionWorld(collisionLevel([{ ...deck, position: [0, .9, 0] }]));
  const stopped = high.move({ x: 0, z: -8.25 }, 0, .25);
  assert.ok(stopped.z < -8);
  assert.equal(high.heightAt(stopped.x, stopped.z), 0);
  assert.ok(high.move({ x: 0, z: -10 }, 0, 20).z < -8);

  const ramp = object(COLLISION_FLOOR, [0, .5, 0], [-Math.PI / 12, 0, 0], [2, .1, 3]);
  const slope = new CollisionWorld(collisionLevel([ramp]));
  assert.deepEqual(slope.move({ x: 0, z: -6 }, 0, 8), { x: 0, z: 2 });
  assert.ok(slope.heightAt(0, -2) < .2);
  assert.ok(slope.heightAt(0, 2) > 1.2);
  assert.equal(slope.blocksAttack({ x: 0, z: -2 }, { x: 0, z: 2 }), false);
});

test('mouse orders, monsters and client prediction respect the same solid wall', () => {
  const level = collisionLevel([wall([0, 0, 0])]);
  level.spawns.push({ id: 'mob', type: 'slime', x: 0, z: -1.3 });
  const world = new World();
  world.configureMap(level);
  const p = world.join('walker');
  Object.assign(p, { x: 0, z: 1.3 });
  const m = world.monsters.get('mob');
  assert.throws(() => world.command(p.id, { type: 'cast', ability: 'strike', target: m.id }));
  world.command(p.id, { type: 'moveTo', seq: 0, x: 0, z: -3 });
  for (let i = 0; i < 10; i++) world.tick(.05);
  assert.equal(p.moveGoal, null);
  assert.ok(p.z >= .57);
  assert.ok(m.z <= -.72);
  assert.equal(m.hp, world.content.monsters.slime.hp);
  assert.equal(p.hp, 100);

  const motion = new LocalMotion({ x: 0, z: 1.3 }, world.collisions);
  motion.push({ x: 0, z: 1.3, inputSeq: 0 }, 0, 0);
  motion.setInput(0, -1, 1);
  motion.step(.25, .25, .1, 64);
  assert.ok(motion.position.z >= .57 && motion.position.z < .58);
});

test('ground orders stop at the clicked point, reject stale input and yield to manual controls', () => {
  const world = new World(), player = world.join('walker');
  const order = (x, z, seq) => world.command('walker', { type: 'moveTo', x, z, seq });
  const stop = seq => world.command('walker', { type: 'move', x: 0, z: 0, seq });
  stop(1);
  order(9, 12, 1);
  stop(1);
  world.tick(.25);
  assert.deepEqual([player.x, player.z], [.9, 1.2000000000000002]);
  assert.throws(() => order(65, 0, 1));
  assert.throws(() => order(NaN, 0, 1));
  stop(2);
  assert.throws(() => order(9, 12, 1));
  order(1.4, 2.3, 2);
  world.tick(.25);
  assert.deepEqual([player.x, player.z], [1.4, 2.3]);
  assert.deepEqual(player.velocity, { x: 0, z: 0 });
  assert.equal(player.moveGoal, null);
  assert.equal(Object.hasOwn(world.character('walker'), 'moveGoal'), false);
  stop(3);
  order(-4, -6, 3);
  world.command('walker', { type: 'move', x: 1, z: 0, seq: 4 });
  assert.equal(player.moveGoal, null);
});

test('remote interpolation never extrapolates past a ground order', () => {
  const motion = new RemoteMotion({ x: 0, z: 0 });
  motion.push({ x: 3.5, z: 0, velocity: { x: 6, z: 0 }, moveGoal: { x: 4, z: 0 } }, 1);
  assert.deepEqual(motion.sample(1.2), { x: 4, z: 0 });
});

test('server approaches the selected target at normal speed and auto-attacks on cooldown', () => {
  const world = new World({content:combatContent,random:()=>.5}), p = world.join('a');
  Object.assign(p,{zone:'village',x:-45,z:0});
  const m = world.monsters.get('test-slime-1');
  world.command('a',{type:'autoAttack',target:m.id});
  let previous = p.x, attacks = 0;
  for(let i=0;i<120 && m.hp>0;i++) {
    const before = m.hp; world.tick(.05);
    assert.ok(Math.abs(p.x-previous)<=.30000001,'Chase cannot teleport or exceed movement speed'); previous=p.x;
    if(m.hp<before){attacks++;assert.ok(Math.hypot(p.x-m.x,p.z-m.z)<=3.000001);}
  }
  assert.equal(m.hp,0);assert.equal(attacks,6);assert.equal(p.xp,9);assert.equal(p.inventory.slimeGel,1);assert.equal(p.autoTarget,null);
  for(let i=0;i<310;i++)world.tick(.05);
  assert.equal(p.attackSerial,6,'A respawn does not restart the old auto-attack');
});
test('manual input cancels chasing; stale input cannot reverse movement or cancel a newer chase', () => {
  const world=new World({content:combatContent}),p=world.join('a');Object.assign(p,{zone:'village',x:-45});
  world.command('a',{type:'move',x:1,z:0,seq:10});
  world.command('a',{type:'autoAttack',target:'test-slime-1',seq:10});
  world.command('a',{type:'move',x:-1,z:0,seq:9});
  assert.equal(p.autoTarget,'test-slime-1');
  world.command('a',{type:'move',x:0,z:1,seq:11});assert.equal(p.autoTarget,null);
  world.command('a',{type:'move',x:-1,z:0,seq:10});assert.deepEqual(p.input,{x:0,z:1});
  assert.throws(()=>world.command('a',{type:'autoAttack',target:'test-slime-1',seq:10}));
  assert.throws(()=>world.command('a',{type:'move',x:1,z:0,seq:11}));
});
test('auto-attack checks visibility and shares the ordinary attack cooldown', () => {
  const world=new World({content:combatContent,random:()=>.5}),p=world.join('a');
  assert.throws(()=>world.command('a',{type:'autoAttack',target:'test-slime-1'}));
  Object.assign(p,{zone:'village',x:45});assert.throws(()=>world.command('a',{type:'autoAttack',target:'test-slime-1'}));
  Object.assign(p,{x:-32,cooldown:.7});
  world.command('a',{type:'autoAttack',target:'test-slime-1'});world.tick(.25);assert.equal(p.attackSerial,0);
  world.command('a',{type:'autoAttack',target:'test-slime-1'});world.tick(.25);assert.equal(p.attackSerial,0);
  world.tick(.25);assert.equal(p.attackSerial,1);
  const save=world.character('a');for(const key of ['velocity','autoTarget','inputSeq','lastInput','attackSerial'])assert.equal(key in save,false);
});
test('two auto-attacking players still receive only one kill reward in total', () => {
  const world=new World({content:combatContent,random:()=>.5});
  for(const id of ['a','b']){const p=world.join(id);Object.assign(p,{zone:'village',x:-40,z:0});world.command(id,{type:'autoAttack',target:'test-slime-1'});}
  for(let i=0;i<100;i++)world.tick(.05);
  assert.equal(world.players.get('a').xp+world.players.get('b').xp,9);
});
test('remote movement interpolates constant velocity between irregular network updates', () => {
  const motion=new RemoteMotion({x:0,z:0});
  for(const t of [0,.12,.39,.5,.74])motion.push({x:6*t,z:0,velocity:{x:6,z:0}},t);
  let previous=motion.sample(.1).x;
  for(let t=.1+1/60;t<.9;t+=1/60){const next=motion.sample(t).x;assert.ok(Math.abs((next-previous)*60-6)<1e-7);previous=next;}
  assert.equal(motion.sample(5).x,6*(.74+.25),'Extrapolation is bounded when the connection disappears');
});
test('local movement starts before acknowledgement and stays continuous during jitter', () => {
  const motion=new LocalMotion({x:0,z:0});
  motion.push({x:0,z:0,inputSeq:0,velocity:{x:0,z:0}},0,0);
  motion.setInput(1,0,1);
  let previous=0;
  for(let frame=1;frame<=90;frame++){
    const now=frame/60;
    if(frame%13===0)motion.push({x:Math.max(0,6*(now-.13)),z:0,inputSeq:1,velocity:{x:6,z:0}},now-.1,now,.2);
    const next=motion.step(1/60,now,now-.15,30).x;
    assert.ok(next-previous>=3/60-1e-8 && next-previous<=9/60+1e-8,'No stopping or backwards snapping between packets');previous=next;
  }
  motion.setInput(0,0,2);const stopped=motion.step(1/60,1.52,1.4,30).x;
  assert.equal(stopped,previous,'Releasing movement is immediate while waiting for the stop acknowledgement');
});
test('remote clock never runs backwards after jitter or an out-of-order reply', () => {
  const clock=new SnapshotClock();clock.update(1,5);let previous=clock.renderTime(5);
  for(const [server,local] of [[1.1,5.2],[1.4,5.6],[1.3,5.65],[1.5,5.7]]){clock.update(server,local);const time=clock.renderTime(local);assert.ok(time>=previous);previous=time;}
});

test('prediction stops if move commands are unacknowledged even while state polling works', () => {
  const motion=new LocalMotion({x:0,z:0});motion.push({x:0,z:0,inputSeq:0,velocity:{x:0,z:0}},0,0);motion.setInput(1,0,1);
  for(let frame=1;frame<=120;frame++){
    const now=frame/60;
    if(frame%10===0)motion.push({x:0,z:0,inputSeq:0,velocity:{x:0,z:0}},now,now);
    motion.step(1/60,now,now-.15,30);
  }
  assert.ok(motion.position.x>=5 && motion.position.x<=6.1000001,'No unlimited ghost movement while commands are blocked');
  const before=motion.position.x;motion.step(1/60,2.02,1.9,30);assert.equal(motion.position.x,before);
});

test('late stop acknowledgement cannot project stale velocity or shove the resting model', () => {
  const motion=new LocalMotion({x:6,z:0});motion.position={x:6,z:0};
  motion.push({x:5.8,z:0,inputSeq:1,velocity:{x:6,z:0}},1,1,.2);
  motion.setInput(1,0,1);motion.setInput(0,0,2);
  for(let frame=1;frame<=90;frame++){
    const now=1+frame/60;
    if(frame===6)motion.push({x:6.4,z:0,inputSeq:2,velocity:{x:6,z:0}},1.1,now,.2);
    if(frame>6&&frame%6===0)motion.push({x:6.4,z:0,inputSeq:2,velocity:{x:0,z:0}},now,now,.2);
    const p=motion.step(1/60,now,now-.15,30);
    assert.equal(p.x,6,'The visible stopping point remains fixed after server acknowledgement');
  }
  assert.equal(motion.authority.x,6.4,'The authoritative position is retained');
  motion.setInput(1,0,3);
  motion.push({x:6.5,z:0,inputSeq:3,velocity:{x:6,z:0}},2.52,2.52,0);
  const next=motion.step(1/60,2.54,2.4,30);assert.ok(next.x>6&&next.x<=6.3600001,'Reconciliation resumes during movement within the elapsed frame time');
});

test('large authoritative corrections are not hidden by the resting tolerance', () => {
  const motion=new LocalMotion({x:0,z:0});motion.setInput(0,0,1);
  motion.push({x:15,z:0,inputSeq:1,velocity:{x:0,z:0}},0,0);
  assert.equal(motion.step(1/60,.01,0,30).x,15);
});

test('stop updates network velocity immediately and late old packets cannot restart the actor', () => {
  const world=new World(),p=world.join('a');
  world.command('a',{type:'move',x:1,z:0,seq:1});world.tick(.05);
  world.command('a',{type:'move',x:0,z:0,seq:3});
  assert.deepEqual(world.snapshot('a').self.velocity,{x:0,z:0});
  world.command('a',{type:'move',x:1,z:0,seq:2});world.tick(.05);
  assert.ok(Math.abs(p.x-.3)<1e-10);assert.equal(p.inputSeq,3);
});
