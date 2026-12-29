import { rollLoot } from './progression.mjs';
import { SLIME_BODY } from '../shared/CollisionWorld.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const pad = value => String(value).padStart(2, '0');

export function krasnoyarskClock(unixMs, config, forcedTime) {
  const override = typeof forcedTime === 'string' && /^([01]?[0-9]|2[0-3]):([0-5][0-9])$/.exec(forcedTime);
  const localMs = override ? Number(override[1]) * HOUR + Number(override[2]) * 60_000
    : ((unixMs + config.utcOffsetHours * HOUR) % DAY + DAY) % DAY;
  const dayStart = config.dayStartHour * HOUR, nightStart = config.nightStartHour * HOUR;
  const phase = localMs >= dayStart && localMs < nightStart ? 'day' : 'night';
  const boundary = phase === 'day' ? nightStart : (localMs >= nightStart ? DAY + dayStart : dayStart);
  return {
    phase,
    time: `${pad(Math.floor(localMs / HOUR))}:${pad(Math.floor(localMs / 60_000) % 60)}`,
    phaseEndsAt: override ? Infinity : unixMs + boundary - localMs,
  };
}

export function liveWorldPlugin(world, { now = Date.now, random = Math.random } = {}) {
  const config = world.content.liveWorld;
  if (!config) throw new Error('Live-world content is required');
  const { events, eclipseNode, nightSpawnEvery, stormStarterRadius } = config;
  const replaceable = new Set(config.stormReplaces);
  const candidates = Object.keys(events).filter(id => id !== 'CLEAR');
  const rollsIn = events.CLEAR.durationSec * 1000;
  const claimed = new Set();
  let env, eventUntil = 0, nextRoll = now() + rollsIn, generation = 0;
  let nodes = new Map(), forcedBefore = false;
  let lastSecond, lastForcedTime, lastForcedEvent;

  function updateNodes(spawns) {
    if (env.event !== 'ECLIPSE') return;
    const previous = nodes;
    nodes = new Map();
    for (const { id: spawnId, x, z, zone } of spawns) {
      if (claimed.has(spawnId)) continue;
      const id = `eclipse:${generation}:${spawnId}`;
      nodes.set(id, { id, spawnId, x, z, zone, loot: previous.get(id)?.loot });
    }
  }

  function spawnList(spawns) {
    updateNodes(spawns);
    const result = [];
    let seedIndex = 0;
    for (const spawn of spawns) {
      const definition = world.content.monsters[spawn.type];
      if (!definition.phase || definition.phase === env.phase) {
        const city = world.cityRespawn;
        const starter = spawn.type === 'slime' && city &&
          Math.hypot(spawn.x - city.x, spawn.z - city.z) <= stormStarterRadius;
        result.push(env.event === 'STORM' && replaceable.has(spawn.type) && !starter ? { ...spawn, type: 'mud_chunk' } : spawn);
      }
      if (env.phase === 'night' && replaceable.has(spawn.type) && seedIndex++ % nightSpawnEvery === 0) {
        const point = { x: spawn.x + 3.6, z: spawn.z - 2.4 };
        const position = world.collisions?.freeNear(point, SLIME_BODY) ?? point;
        result.push({ ...spawn, ...position, id: `night:${spawn.id}`, type: 'night_wisp' });
      }
    }
    return result;
  }

  function rollEvent(phase) {
    let roll = random();
    for (const id of candidates) {
      if (events[id].phase !== phase) continue;
      roll -= events[id].chance;
      if (roll < 0) return id;
    }
    return 'CLEAR';
  }

  function refresh() {
    const wall = now(), second = Math.floor(wall / 1000);
    const forcedTime = world.debugForceTime, forcedEvent = world.debugForceEvent;
    if (second === lastSecond && forcedTime === lastForcedTime && forcedEvent === lastForcedEvent) return;
    lastSecond = second;
    lastForcedTime = forcedTime;
    lastForcedEvent = forcedEvent;
    const clock = krasnoyarskClock(wall, config, forcedTime);
    const before = env?.event ?? 'CLEAR';
    const forced = Object.hasOwn(events, forcedEvent);
    let event = before;

    if (forced) {
      const chosen = events[forcedEvent];
      event = !chosen.phase || chosen.phase === clock.phase ? forcedEvent : 'CLEAR';
      if (!forcedBefore || event !== before) eventUntil = wall + events[event].durationSec * 1000;
      if (event === 'CLEAR' && wall >= nextRoll) nextRoll = wall + rollsIn;
    } else if (forcedBefore || (before !== 'CLEAR' && (wall >= eventUntil || events[before].phase !== clock.phase))) {
      event = 'CLEAR';
      nextRoll = wall + rollsIn;
    } else if (before === 'CLEAR' && wall >= nextRoll) {
      event = rollEvent(clock.phase);
      nextRoll = wall + rollsIn;
      eventUntil = wall + events[event].durationSec * 1000;
    }

    const deadline = event === 'CLEAR' ? nextRoll : eventUntil;
    const phaseChanged = env?.phase !== clock.phase;
    env = { phase: clock.phase, event, remainingSec: Math.max(0, Math.ceil((Math.min(deadline, clock.phaseEndsAt) - wall) / 1000)),
      krasnoyarskTime: clock.time };
    forcedBefore = forced;

    if (event !== before) {
      world.setCombatRules(events[event]);
      if (event !== 'CLEAR') world.notify('worldEvent', { name: events[event].name });
      nodes.clear();
      claimed.clear();
      if (event === 'ECLIPSE') generation++;
    }
    if (phaseChanged || (event !== before && (event === 'STORM' || before === 'STORM'))) world.refreshSpawns(true);
    else if (event === 'ECLIPSE' && event !== before) updateNodes(world.spawns);
  }

  function interact(player, command) {
    if (command.type !== 'interact') return false;
    refresh();
    const node = typeof command.target === 'string' && nodes.get(command.target);
    if (!node || node.zone !== player.zone || Math.hypot(node.x - player.x, node.z - player.z) > eclipseNode.range ||
        world.collisions?.blocksAttack(player, node)) throw new Error('Кристалл недоступен. Подойди ближе.');
    node.loot ??= rollLoot(world.content.lootTables[eclipseNode.lootTable], world.random);
    if (!world.grantReward(player, node.loot, 0, eclipseNode.id)) throw new Error('Освободи место в стопках рюкзака.');
    claimed.add(node.spawnId);
    nodes.delete(node.id);
    return true;
  }

  refresh();
  return {
    beforeTick: refresh,
    spawns: spawnList,
    command: interact,
    snapshot: (_player, visible) => ({
      env: { ...env },
      resources: [...nodes.values()].filter(visible).map(({ id, x, z }) => ({ id, type: eclipseNode.id, x, z })),
    }),
    dispose: () => world.setCombatRules(),
  };
}
