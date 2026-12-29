import { stats } from './progression.mjs';
import { skillEffect, skillGate } from '../shared/Skills.js';
import { stepPlayer } from '../shared/CollisionWorld.js';

const requireThat = (ok, message) => { if (!ok) throw new Error(message); };
const CAST_LIFETIME = 1.2;

export function skillsPlugin(world) {
  const { skills, skillResource: resource } = world.content;
  const actors = new Map();
  let serial = 0;
  const fresh = () => ({ energy: resource.max, cooldowns: {}, casts: [], guardUntil: 0, reduction: 0 });

  function canHit(player, monster, range) {
    if (!monster || monster.zone !== player.zone || monster.hp <= 0 || world.content.zones[player.zone].safe) return false;
    const y = world.collisions?.heightAt(monster.x, monster.z) ?? 0;
    return Math.hypot(monster.x - player.x, y - player.y, monster.z - player.z) <= range &&
      !world.collisions?.blocksAttack(player, monster);
  }

  function dashDestination(player, amount) {
    requireThat(player.isGrounded, 'Для рывка нужна опора.');
    const heading = player.facing;
    const length = Math.hypot(heading.x, heading.z);
    requireThat(length > .0001, 'Сначала выберите направление рывка.');
    const bound = world.content.zones[player.zone].bounds;
    const clamp = value => Math.max(-bound, Math.min(bound, value));
    const steps = Math.ceil(amount / .3);
    const dx = heading.x / length * amount / steps, dz = heading.z / length * amount / steps;
    let position = player;
    for (let i = 0; i < steps; i++) {
      const next = stepPlayer(world.collisions, position, clamp(position.x + dx) - position.x, clamp(position.z + dz) - position.z, 0);
      if (!next.isGrounded || Math.hypot(next.x - position.x, next.z - position.z) < .001) break;
      position = next;
    }
    requireThat(Math.hypot(position.x - player.x, position.z - player.z) >= .1, 'Путь для рывка закрыт.');
    return position;
  }

  function use(player, skill, targetId) {
    const rank = player.learnedSkills[skill.id], power = stats(player, world.content);
    requireThat(skill.type === 'active' && rank > 0, 'Сначала изучите активный талант.');
    const actor = actors.get(player.id) ?? fresh();
    requireThat((actor.cooldowns[skill.id] ?? 0) <= world.time, 'Талант ещё восстанавливается.');
    requireThat(actor.energy >= skill.resourceCost, 'Недостаточно запаса сил.');
    const { amount, duration } = skillEffect(skill, rank, power), { kind } = skill.effect;
    const origin = { x: player.x, y: player.y, z: player.z };
    let targets = [], destination;
    if (kind === 'strike' || kind === 'stun') {
      const monster = world.monsters.get(targetId);
      requireThat(canHit(player, monster, skill.range), 'Выберите живую цель в пределах действия таланта.');
      targets = [monster];
    } else if (kind === 'area') {
      targets = [...world.monsters.values()].filter(monster => canHit(player, monster, skill.range));
      requireThat(targets.length > 0, 'Поблизости нет доступных целей.');
    } else if (kind === 'dash') {
      destination = dashDestination(player, amount);
    } else if (kind === 'heal') {
      requireThat(player.hp < power.maxHP, 'Здоровье уже полное.');
    }

    actors.set(player.id, actor);
    actor.energy -= skill.resourceCost;
    actor.cooldowns[skill.id] = world.time + skill.cooldownMs / 1000;
    if (targets.length) {
      if (kind !== 'area') player.facing = { x: targets[0].x - player.x, z: targets[0].z - player.z };
      for (const monster of targets) {
        const hit = world.damageMonster(player, monster, amount, power.critChance);
        if (hit && kind === 'stun' && monster.hp > 0) monster.stunnedUntil = Math.max(monster.stunnedUntil ?? 0, world.time + duration);
      }
      world.notify('equipmentUsed', player);
    } else if (kind === 'dash') {
      Object.assign(player, destination, { input: { x: 0, z: 0 }, velocity: { x: 0, z: 0 }, moveGoal: null, autoTarget: null });
    } else if (kind === 'heal') {
      player.hp = Math.min(power.maxHP, player.hp + Math.round(amount));
    } else if (kind === 'guard') {
      actor.reduction = amount;
      actor.guardUntil = world.time + duration;
    }
    actor.casts.push({ id: ++serial, skillId: skill.id, actorId: player.id, zone: player.zone, time: world.time,
      ...origin, ...(destination ? { end: { x: player.x, y: player.y, z: player.z } } : {}) });
  }

  return {
    command(player, { type, skillId, rank: requestedRank, targetId }) {
      if (type !== 'learn_skill' && type !== 'use_skill') return false;
      const skill = typeof skillId === 'string' && Object.hasOwn(skills, skillId) && skills[skillId];
      requireThat(skill, 'Талант недоступен.');
      if (type === 'learn_skill') {
        const current = player.learnedSkills[skillId] ?? 0;
        if (requestedRank === current && current > 0) return true;
        requireThat(requestedRank === undefined || requestedRank === current + 1, 'Ранг таланта изменился.');
        const reason = skillGate(skill, player.learnedSkills, player.skillPoints, stats(player, world.content).level, world.content);
        requireThat(!reason, reason);
        player.learnedSkills[skillId] = current + 1;
        player.skillPoints--;
      } else {
        use(player, skill, targetId);
      }
      return true;
    },
    beforeTick(dt) {
      for (const [id, actor] of actors) {
        actor.energy = Math.min(resource.max, actor.energy + resource.regen * dt);
        for (const skillId of Object.keys(actor.cooldowns)) {
          if (actor.cooldowns[skillId] <= world.time) delete actor.cooldowns[skillId];
        }
        while (actor.casts.length && world.time - actor.casts[0].time > CAST_LIFETIME) actor.casts.shift();
        if (!world.players.has(id) && actor.energy === resource.max && actor.guardUntil <= world.time &&
            !actor.casts.length && !Object.keys(actor.cooldowns).length) actors.delete(id);
      }
    },
    notify(type, player) {
      if (type === 'playerRespawn' && actors.has(player.id)) actors.get(player.id).guardUntil = 0;
      if (type === 'mapChanged') for (const actor of actors.values()) actor.casts.length = 0;
    },
    incomingDamage(player, damage) {
      const actor = actors.get(player.id);
      return actor?.guardUntil > world.time ? Math.max(1, Math.round(damage * (1 - actor.reduction))) : damage;
    },
    snapshot(player, visible) {
      const actor = actors.get(player.id);
      const cooldowns = Object.fromEntries(Object.entries(actor?.cooldowns ?? {}).map(([id, until]) =>
        [id, Math.max(0, Math.ceil((until - world.time) * 1000))]));
      return {
        skillState: { energy: Math.floor(actor?.energy ?? resource.max), maxEnergy: resource.max, cooldowns },
        skillCasts: [...actors.values()].flatMap(({ casts }) => casts.filter(cast =>
          world.players.has(cast.actorId) && (cast.actorId === player.id || visible(cast)))),
      };
    },
  };
}
