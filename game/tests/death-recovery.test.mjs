import assert from 'node:assert/strict';
import test from 'node:test';
import { deathRecoveryPlugin } from '../core/deathRecoveryPlugin.mjs';
import { World } from '../core/world.mjs';

test('death sends the player to town and reserves exactly a fifth of bag units for the owner', () => {
  const world = new World();
  world.use(deathRecoveryPlugin);
  const player = world.join('owner');
  const stranger = world.join('stranger');
  Object.assign(player, { x: 20, z: 7, gold: 123, inventory: { slimeGel: 11, ironSword: 5 }, bagDurability: { ironSword: [23.5] } });
  world.monsterHit({ type: 'slime' }, player, 200);
  assert.deepEqual([player.x, player.z], [0, 0]);
  assert.deepEqual(player.inventory, { slimeGel: 9, ironSword: 4 });
  assert.equal(player.gold, 123);
  assert.equal(player.equipment.weapon, 'trainingSword');
  const ownerView = world.snapshot(player.id);
  const [cache] = ownerView.recovery.caches;
  assert.equal(cache.count, 3);
  assert.equal(ownerView.self.deathCaches, undefined);
  assert.deepEqual(world.snapshot(stranger.id).recovery.caches, []);
  const recover = { type: 'recover_inventory', target: cache.id };
  assert.throws(() => world.command(player.id, recover), /ближе/);
  Object.assign(stranger, { x: cache.x, z: cache.z });
  assert.throws(() => world.command(stranger.id, recover), /ближе/);

  const saved = world.character(player.id);
  const restarted = new World(); restarted.use(deathRecoveryPlugin);
  const restored = restarted.join(player.id, saved);
  Object.assign(restored, { x: cache.x, z: cache.z });
  restored.inventory.slimeGel = 999;
  assert.deepEqual(restarted.command(player.id, recover), { recovered: 1, remaining: 2 });
  assert.deepEqual(restored.bagDurability.ironSword, [23.5]);
  restored.inventory.slimeGel = 9;
  assert.deepEqual(restarted.command(player.id, recover), { recovered: 2, remaining: 0 });
  assert.deepEqual(restored.inventory, { slimeGel: 11, ironSword: 5 });
  assert.throws(() => restarted.command(player.id, recover), /ближе/);
});
