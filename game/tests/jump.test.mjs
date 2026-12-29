import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../core/world.mjs';
import { LocalMotion, RemoteMotion } from '../client/motion.mjs';
import { COLLISION_BOX, COLLISION_FLOOR, CollisionWorld, PLAYER_BODY, groundedPlayer, jumpPlayer, stepPlayer } from '../shared/CollisionWorld.js';
import { defaultWorld } from '../shared/DefaultWorld.js';

const object = (prefab, position, scale, rotation = [0, 0, 0]) => ({ prefab, position, rotation, scale });
const level = objects => ({ ...defaultWorld, objects, foliage: {}, spawns: [] });
const build = objects => new CollisionWorld(level(objects));
const walk = (colliders, start, count, dx, dz = 0) => {
  let feet = start;
  for (let i = 0; i < count; i++) feet = stepPlayer(colliders, feet, dx, dz, .05);
  return feet;
};

test('the server queues jump on the tick, denies a second impulse and never saves an airborne state', () => {
  const world = new World(), player = world.join('hopper'), witness = world.join('observer');
  world.command(player.id, { type: 'jump', seq: 1, y: 999, vy: 99 });
  assert.equal(player.y, 0);
  world.tick(.05);
  const first = world.snapshot(player.id).self;
  assert.equal(first.jumpSeq, 1);
  assert.equal(first.isJumping, true);
  assert.ok(first.y > .3 && first.y < .4);
  assert.equal(world.snapshot(witness.id).players[0].y, first.y);
  assert.throws(() => world.command(player.id, { type: 'jump', seq: -1 }));
  world.command(player.id, { type: 'jump', seq: 2 });
  world.tick(.05);
  assert.equal(player.jumpSeq, 2);
  assert.ok(player.vy < first.vy);
  for (let i = 0; i < 20; i++) world.tick(.05);
  assert.equal(player.y, 0);
  assert.equal(player.isGrounded, true);
  world.command(player.id, { type: 'jump', seq: 1 });
  world.tick(.05);
  assert.equal(player.y, 0);
  assert.equal(Object.hasOwn(world.character(player.id), 'y'), false);
});

test('the feet clear a low wall and land only on a walkable top', () => {
  const deck = object(COLLISION_FLOOR, [0, .7, 0], [1.5, .1, 1.2]);
  const wall = object(COLLISION_BOX, [0, 0, 0], [1.5, .35, 1.2]);
  const colliders = build([deck, wall]);
  const start = groundedPlayer(colliders, { x: -2.4, z: 0 });
  assert.ok(walk(colliders, start, 14, .21).x < -1.5);
  const jump = jumpPlayer(start);
  assert.equal(jumpPlayer(jump), null);
  const landed = walk(colliders, jump, 14, .21);
  assert.ok(landed.x > 0 && landed.x < 1.5);
  assert.ok(Math.abs(landed.y - .9) < .001);
  assert.equal(landed.isGrounded, true);
  const falls = walk(colliders, landed, 5, .3);
  assert.ok(falls.y < .9 && !falls.isGrounded);
  assert.equal(walk(colliders, falls, 12, .3).y, 0);

  const onlyWall = build([wall]);
  const down = walk(onlyWall, jumpPlayer(groundedPlayer(onlyWall, { x: -2.4, z: 0 })), 21, .18);
  assert.equal(down.y, 0);
  assert.equal(onlyWall.occupied(down), false);
});

test('a high thin wall blocks airborne motion and a raised deck acts as a ceiling from below', () => {
  const barrier = build([object(COLLISION_BOX, [0, 0, 0], [.08, 1.5, 3], [0, Math.PI / 6, 0])]);
  const start = groundedPlayer(barrier, { x: -1.2, z: 0 });
  const stopped = walk(barrier, jumpPlayer(start), 15, .3);
  const normalDistance = stopped.x * Math.cos(Math.PI / 6) - stopped.z * Math.sin(Math.PI / 6);
  assert.ok(normalDistance <= -.08 - PLAYER_BODY.radius);
  assert.equal(stopped.isGrounded, true);

  const deck = build([object(COLLISION_FLOOR, [0, 2.3, 0], [2, .1, 2])]);
  const below = walk(deck, groundedPlayer(deck, { x: -3, z: 0 }), 10, .3);
  assert.ok(Math.abs(below.x) < .001 && below.y === 0);
  let feet = jumpPlayer(below), highest = 0;
  for (let i = 0; i < 18; i++) {
    feet = stepPlayer(deck, feet, 0, 0, .05);
    highest = Math.max(highest, feet.y);
  }
  assert.ok(highest > .4 && highest + PLAYER_BODY.height < 2.3);
  assert.equal(feet.y, 0);
});

test('walking a bridge and ramp stays grounded, and takeoff from the deck uses its world height', () => {
  const ramp = object(COLLISION_FLOOR, [0, .4, 0], [2, .1, 3], [-Math.PI / 12, 0, 0]);
  const colliders = build([ramp]);
  const initial = groundedPlayer(colliders, { x: 0, z: -3.2 });
  const up = walk(colliders, initial, 20, 0, .25);
  assert.equal(up.isGrounded, true);
  assert.ok(Math.abs(up.y - colliders.heightAt(up.x, up.z)) < 1e-6);
  const lift = stepPlayer(colliders, jumpPlayer(up), 0, 0, .05);
  assert.ok(lift.y > up.y + .3);
  const land = walk(colliders, lift, 18, 0);
  assert.equal(land.isGrounded, true);
  assert.ok(Math.abs(land.y - up.y) < 1e-6);
});

test('local jump prediction starts without acknowledgement while another client interpolates snapshots', () => {
  const flat = build([]);
  const start = { ...groundedPlayer(flat, { x: 0, z: 0 }), jumpSeq: 0, inputSeq: 0 };
  const own = new LocalMotion(start, flat);
  own.push(start, 0, 0);
  assert.equal(own.jump(1, 0), true);
  const event = own.step(.05, .05, .05, 64);
  assert.ok(event.y > .3);
  assert.equal(own.jump(2, .05), false);
  const other = new RemoteMotion(start, flat);
  other.push(start, 0);
  other.push(event, .05);
  assert.ok(Math.abs(other.sample(.025).y - event.y / 2) < 1e-6);
  assert.equal(other.sample(.025).isGrounded, false);
  own.push({ ...event, jumpSeq: 1 }, .05, .095, .09);
  assert.equal(own.pendingJump, null);
  for (let i = 2; i <= 20; i++) own.step(.05, i * .05, .05, 64);
  assert.equal(own.position.y, 0);
  assert.equal(own.position.isGrounded, true);
});

test('a server reposition puts the local player directly on a raised deck', () => {
  const colliders = build([object(COLLISION_FLOOR, [0, 1.8, 0], [1.5, .1, 1.2])]);
  const from = groundedPlayer(colliders, { x: -4, z: 0 });
  const to = groundedPlayer(colliders, { x: 0, z: 0 });
  const own = new LocalMotion(from, colliders);
  own.push(from, 0, 0);
  assert.equal(own.jump(1, 0), true);
  own.push(to, .1, .1);
  assert.deepEqual(own.step(.01, .11, .052, 64), to);
  assert.equal(own.pendingJump, null);
});
