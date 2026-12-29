import { SLIME_BODY } from '../shared/CollisionWorld.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const isTelegraphedAttack = ability => ['leap', 'charge', 'slam'].includes(ability?.kind);

function hit(world, monster, definition, player) {
  if (player.zone !== monster.zone || world.collisions?.blocksAttack(monster, player)) return false;
  world.monsterHit(monster, player, definition.ability.damage, definition.ability.kind);
  return true;
}

function finish(world, monster, definition) {
  const { ability, cooldown } = definition;
  if (ability.kind !== 'charge') {
    for (const player of world.players.values()) {
      if (distance(monster, player) <= ability.radius) hit(world, monster, definition, player);
    }
  }
  monster.attackedAt = world.time;
  monster.recoverUntil = world.time + ability.recovery;
  monster.cooldown = Math.max(cooldown, ability.recovery);
  monster.cast = null;
  monster.rush = null;
}

function travel(world, monster, definition, dt) {
  const rush = monster.rush, { kind, width } = definition.ability;
  const start = { x: monster.x, z: monster.z };
  const step = Math.min(rush.remaining, rush.speed * dt);
  world.displace(monster, rush.dx * step, rush.dz * step, SLIME_BODY);
  const dx = monster.x - start.x, dz = monster.z - start.z;
  monster.velocity = { x: dx / dt, z: dz / dt };
  if (kind === 'charge') {
    const swept = dx * dx + dz * dz;
    for (const player of world.players.values()) {
      if (rush.hit.has(player.id) || player.zone !== monster.zone) continue;
      const progress = swept ? Math.max(0, Math.min(1, ((player.x - start.x) * dx + (player.z - start.z) * dz) / swept)) : 0;
      if (Math.hypot(player.x - start.x - dx * progress, player.z - start.z - dz * progress) <= width / 2 &&
          hit(world, monster, definition, player)) rush.hit.add(player.id);
    }
  }
  rush.remaining -= step;
  if (rush.remaining < 1e-6 || dx * rush.dx + dz * rush.dz < step - .005) finish(world, monster, definition);
}

export function updateTelegraphedAttack(world, monster, definition, target, dt) {
  const { ability } = definition, { kind, trigger } = ability;
  if (monster.rush) {
    travel(world, monster, definition, dt);
    return true;
  }
  if (monster.recoverUntil > world.time) return true;
  if (monster.cast) {
    const cast = monster.cast;
    if (world.time + 1e-8 >= cast.endsAt) {
      const length = Math.hypot(cast.dx ?? 0, cast.dz ?? 0);
      if (kind === 'slam' || length < .001) finish(world, monster, definition);
      else {
        monster.rush = { dx: cast.dx / length, dz: cast.dz / length, remaining: length,
          speed: length / ability.duration, startsAt: world.time, endsAt: world.time + ability.duration, hit: new Set() };
        cast.endsAt = monster.rush.endsAt;
      }
    }
    return true;
  }
  if (!target || world.time + 1e-8 < (monster.specialAt ?? 0) || distance(monster, target) > trigger ||
      world.collisions?.blocksAttack(monster, target)) return false;
  const dx = target.x - monster.x, dz = target.z - monster.z, length = Math.hypot(dx, dz);
  const endsAt = world.time + ability.windup;
  monster.specialAt = world.time + ability.interval;
  if (length > .001) monster.facing = { x: dx, z: dz };
  if (kind === 'charge') {
    const direction = length > .001 ? { x: dx / length, z: dz / length } : { x: 0, z: -1 };
    monster.cast = { kind, endsAt, x: monster.x, z: monster.z, width: ability.width,
      dx: direction.x * ability.reach, dz: direction.z * ability.reach };
  } else {
    const center = kind === 'leap' ? target : monster;
    monster.cast = { kind, endsAt, x: center.x, z: center.z, radius: ability.radius, dx: center.x - monster.x, dz: center.z - monster.z };
  }
  return true;
}
