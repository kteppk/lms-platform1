import { content as defaults } from '../content.mjs';
import { attributeNames, hasCombatWeapon, inventorySpace, migrateCharacter, progression, rollLoot, stats } from './progression.mjs';
import { CollisionWorld, SLIME_BODY, groundedPlayer, jumpPlayer, stepPlayer } from '../shared/CollisionWorld.js';
import { isCustomQuestId, LIMITS } from '../shared/LevelFormat.js';
import { earlierBranchPoints, spentSkillPoints } from '../shared/Skills.js';
import { bagCapacity, bagDurability, equippedDurability } from '../shared/Economy.js';
import { initializeEquipment, swapEquipment } from './equipment.mjs';
import { isTelegraphedAttack, updateTelegraphedAttack } from './telegraphedAttacks.mjs';

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clone = value => structuredClone(value);
const liftState = player => ({ y: player.y, vy: player.vy, isGrounded: player.isGrounded,
  isJumping: !player.isGrounded && !player.adminMovement?.fly, ...(player.adminMovement?.fly ? { flying: true } : {}) });
export const questObjectiveKey = quest => `${quest.type}:${quest.targetId}`;
const DEFAULT_RULES = Object.freeze({ monsterHP: 1, monsterDamage: 1, xp: 1, loot: 1, rareWeight: 1, aggro: 1, recovery: 1 });
function requireThat(condition, message) { if (!condition) throw new Error(message); }

export function characterName(value) {
  requireThat(typeof value === 'string', 'Invalid name');
  const name = value.trim();
  requireThat(name.length >= 2 && name.length <= 24 && !/[\u0000-\u001f\u007f]/.test(name), 'Name must contain 2–24 characters');
  return name;
}

// No clocks, sockets, database calls or rendering in the simulation.
export class World {
  constructor({ content = defaults, random = Math.random } = {}) {
    this.content = content;
    this.baseQuests = content.quests ?? {};
    this.random = random;
    this.eventId = 0;
    this.time = 0;
    this.players = new Map();
    this.monsters = new Map();
    this.systems = new Map();
    this.plugins = new Map();
    this.rules = DEFAULT_RULES;
    this.setSpawns(content.spawns);
  }
  setSpawns(spawns) {
    this.spawns = spawns;
    this.refreshSpawns();
  }
  refreshSpawns(preserveLife = false) {
    let spawns = this.spawns;
    for (const plugin of this.plugins.values()) {
      if (plugin.spawns) spawns = plugin.spawns(spawns);
    }
    const monsters = new Map();
    for (const spawn of spawns) {
      const current = this.monsters.get(spawn.id);
      const { x, z } = spawn;
      const sameSite = current && current.zone === spawn.zone && current.home.x === x && current.home.z === z;
      if (sameSite && current.type === spawn.type) {
        monsters.set(spawn.id, current);
        continue;
      }
      const maxHP = this.monsterMaxHP(spawn.type);
      const next = { ...spawn, home: { x, z }, hp: maxHP, cooldown: 0, respawnAt: null };
      if (preserveLife && sameSite) {
        next.x = current.x;
        next.z = current.z;
        next.hp = current.hp * maxHP / this.monsterMaxHP(current.type);
        next.cooldown = current.cooldown;
        next.respawnAt = current.respawnAt;
        next.stunnedUntil = current.stunnedUntil;
      }
      monsters.set(spawn.id, next);
    }
    for (const player of this.players.values()) {
      if (player.autoTarget && this.monsters.get(player.autoTarget) !== monsters.get(player.autoTarget)) player.autoTarget = null;
    }
    this.monsters = monsters;
  }
  monsterMaxHP(type) { return this.content.monsters[type].hp * this.rules.monsterHP; }
  setCombatRules(rules = {}) {
    const next = { ...DEFAULT_RULES };
    for (const key of Object.keys(DEFAULT_RULES)) next[key] = rules[key] ?? next[key];
    if (next.monsterHP !== this.rules.monsterHP) {
      const scale = next.monsterHP / this.rules.monsterHP;
      for (const monster of this.monsters.values()) monster.hp *= scale;
    }
    this.rules = next;
  }
  configureMap(level, prefabs) {
    this.collisions = new CollisionWorld(level, prefabs);
    const village = { ...this.content.zones.village, bounds: level.terrain.size / 2 };
    const abbey = level.objects?.find(object => object.prefab === 'abbey');
    this.cityRespawn = abbey ? {
      x: abbey.position[0] + Math.sin(abbey.rotation[1]) * 12 * abbey.scale[2],
      z: abbey.position[2] + Math.cos(abbey.rotation[1]) * 12 * abbey.scale[2],
    } : village.spawn;
    const quests = { ...this.baseQuests };
    for (const quest of level.quests ?? []) {
      const target = quest.type === 'kill' ? this.content.monsters[quest.targetId] : this.content.items[quest.targetId];
      quests[quest.id] = { ...quest, objective: target.name };
    }
    this.content = { ...this.content, zones: { village }, quests };
    this.setSpawns(level.spawns.map(spawn => ({ ...spawn, ...this.collisions.freeNear(spawn, SLIME_BODY), zone: 'village' })));
    for (const monster of this.monsters.values()) {
      Object.assign(monster, this.collisions.freeNear(monster, SLIME_BODY));
      monster.velocity = { x: 0, z: 0 };
    }
    for (const p of this.players.values()) {
      p.moveGoal = null;
      Object.assign(p, this.collisions.freeNear(p));
      this.placeOnGround(p);
      this.reconcileQuests(p);
      p.velocity = { x: 0, z: 0 };
    }
    this.notify('mapChanged', level);
  }
  reconcileQuests(player) {
    for (const [id, count] of Object.entries(player.activeQuests)) {
      const quest = this.content.quests?.[id];
      if (!quest) continue;
      if (isCustomQuestId(id)) {
        const key = questObjectiveKey(quest);
        if (player.questObjectives[id] !== key) player.activeQuests[id] = 0;
        player.questObjectives[id] = key;
      }
      player.activeQuests[id] = Math.min(player.activeQuests[id], quest.requiredCount);
    }
  }
  displace(entity, dx, dz, body) {
    const next = this.collisions?.move(entity, dx, dz, body) ?? { x: entity.x + dx, z: entity.z + dz };
    Object.assign(entity, next);
  }
  placeOnGround(player) {
    Object.assign(player, groundedPlayer(this.collisions, player));
    player.jumpSeq = Math.max(player.jumpSeq ?? 0, player.pendingJump ?? 0);
    player.pendingJump = null;
  }
  movePlayer(player, dx, dz, dt) {
    if (player.adminMovement?.fly) {
      const dy = Math.min(780 - player.y, (player.input.y ?? 0) * 9 * dt);
      const next = this.collisions?.moveAir(player, dx, dz, dy)
        ?? { x: player.x + dx, y: player.y + dy, z: player.z + dz };
      const ground = this.collisions?.groundHeightAt(next.x, next.z) ?? 0;
      Object.assign(player, { x: next.x, z: next.z, y: Math.max(ground, next.y), vy: 0, isGrounded: false });
      return;
    }
    Object.assign(player, stepPlayer(this.collisions, player, dx, dz, dt));
  }
  setAdminMovementAccess(player, allowed, reset = false) {
    if (!reset && Boolean(player.adminMovement) === allowed) return;
    if (player.adminMovement?.fly) player.vy = 0;
    player.adminMovement = allowed ? { fly: false, speed: 1 } : null;
    if (player.input.y) player.input = { x: player.input.x, z: player.input.z };
  }
  notify(type, data) {
    for (const plugin of this.plugins.values()) plugin.notify?.(type, data);
  }
  use(id, system) {
    if (typeof id === 'function') {
      requireThat(!this.plugins.has(id), 'Duplicate world plugin');
      const plugin = id(this, system);
      this.plugins.set(id, plugin);
      this.refreshSpawns(true);
      return () => {
        if (!this.plugins.delete(id)) return;
        plugin.dispose?.();
        this.refreshSpawns(true);
      };
    }
    requireThat(typeof system === 'function' && !this.systems.has(id), 'Invalid or duplicate system');
    this.systems.set(id, system);
    return () => this.systems.delete(id);
  }
  join(id, saved) {
    requireThat(typeof id === 'string' && id.length > 0, 'Invalid player ID');
    if (this.players.has(id)) return this.players.get(id);
    const p = migrateCharacter(saved || { id, zone: 'village', x: (this.players.size % 5) * 1.8, z: 0, hp: 100, xp: 0, inventory: {} });
    requireThat(p.id === id && Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.hp) && Number.isSafeInteger(p.xp) && p.xp >= 0, 'Invalid character save');
    if (p.zone === 'meadow' && !Object.hasOwn(this.content.zones, p.zone)) {
      Object.assign(p, this.content.zones.village.spawn, { zone: 'village' });
    }
    requireThat(Object.hasOwn(this.content.zones, p.zone), 'Invalid character save');
    const bounds = this.content.zones[p.zone].bounds;
    p.x = Math.max(-bounds, Math.min(bounds, p.x));
    p.z = Math.max(-bounds, Math.min(bounds, p.z));
    if (this.collisions) Object.assign(p, this.collisions.freeNear(p));
    requireThat(p.hp > 0 && p.inventory && !Array.isArray(p.inventory) && Object.entries(p.inventory).every(([key, value]) => Object.hasOwn(this.content.items, key) && Number.isInteger(value) && value >= 0 && value <= this.content.items[key].stack), 'Invalid character save');
    requireThat(p.attributes && Object.keys(p.attributes).length === 3 && attributeNames.every(key => Object.hasOwn(p.attributes, key) && Number.isInteger(p.attributes[key]) && p.attributes[key] >= 0) && Object.values(p.attributes).reduce((sum, n) => sum + n, 0) <= progression(p.xp, this.content).totalPoints, 'Invalid attributes');
    const level = progression(p.xp, this.content).level;
    const skills = this.content.skills ?? {};
    requireThat(p.learnedSkills && typeof p.learnedSkills === 'object' && !Array.isArray(p.learnedSkills) &&
      Object.entries(p.learnedSkills).every(([id, rank]) => Object.hasOwn(skills, id) && Number.isInteger(rank) &&
        rank >= 1 && rank <= skills[id].maxRank && level >= this.content.skillTiers[skills[id].tier].level &&
        earlierBranchPoints(skills[id], p.learnedSkills, skills) >= this.content.skillTiers[skills[id].tier].points) &&
      spentSkillPoints(p.learnedSkills) <= level - 1, 'Invalid learned skills');
    p.skillPoints = level - 1 - spentSkillPoints(p.learnedSkills);
    requireThat(p.equipment && !Array.isArray(p.equipment) && Object.entries(p.equipment).every(([slot, item]) => Object.hasOwn(this.content.slots, slot) && Object.hasOwn(this.content.items, item) && this.content.items[item].slot === slot && this.content.items[item].level <= level), 'Invalid equipment');
    initializeEquipment(p, saved, this.content);
    requireThat(p.hp <= stats(p, this.content).maxHP, 'Invalid health');
    requireThat(Number.isSafeInteger(p.gold) && p.gold >= 0, 'Invalid gold');
    const knownQuest = id => typeof id === 'string' && (Object.hasOwn(this.baseQuests, id) || isCustomQuestId(id));
    requireThat(Array.isArray(p.completedQuests) && new Set(p.completedQuests).size === p.completedQuests.length &&
      p.completedQuests.every(knownQuest), 'Invalid completed quests');
    requireThat(p.activeQuests && typeof p.activeQuests === 'object' && !Array.isArray(p.activeQuests) &&
      Object.entries(p.activeQuests).every(([id,count]) => knownQuest(id) && !p.completedQuests.includes(id) &&
        Number.isSafeInteger(count) && count >= 0 && count <= (this.baseQuests[id]?.requiredCount ?? LIMITS.questCount)),
      'Invalid active quests');
    requireThat(p.questObjectives && typeof p.questObjectives === 'object' && !Array.isArray(p.questObjectives) &&
      Object.entries(p.questObjectives).every(([id, key]) => isCustomQuestId(id) && Object.hasOwn(p.activeQuests, id) &&
        typeof key === 'string' && /^(kill|collect):[a-zA-Z0-9_-]{1,48}$/.test(key)), 'Invalid quest objectives');
    this.reconcileQuests(p);
    p.input = { x: 0, z: 0 }; p.cooldown = 0; p.events = [];
    p.inputSeq = 0; p.autoTarget = null; p.moveGoal = null; p.velocity = { x: 0, z: 0 }; p.facing = { x: 0, z: -1 }; p.attackSerial = 0;
    p.lastInput = { x: 0, z: 0 }; p.combatUntil = 0;
    p.jumpSeq = 0; p.pendingJump = null;
    p.adminMovement = null;
    this.placeOnGround(p);
    this.players.set(id, p);
    return p;
  }
  character(id) {
    const p = this.players.get(id);
    requireThat(p, 'Unknown player');
    const { input, cooldown, events, inputSeq, autoTarget, moveGoal, velocity, facing, attackSerial, lastInput, combatUntil,
      y, vy, isGrounded, jumpSeq, pendingJump, adminMovement, shellNoticeUntil, ...saved } = p;
    return clone(saved);
  }
  command(id, command) {
    const p = this.players.get(id);
    requireThat(p && command && typeof command === 'object', 'Invalid command');
    if (command.type === 'admin_movement') {
      const { fly, speed } = command;
      requireThat(p.adminMovement && typeof fly === 'boolean' && [1, 2, 4].includes(speed), 'Invalid admin movement settings');
      if (fly !== p.adminMovement.fly) {
        p.pendingJump = null;
        p.vy = 0;
        p.isGrounded = false;
        p.input = { x: 0, z: 0 };
        p.autoTarget = null;
        p.moveGoal = null;
      }
      p.adminMovement = { fly, speed };
    } else if (command.type === 'move') {
      requireThat(Number.isFinite(command.x) && Number.isFinite(command.z) && Math.abs(command.x) <= 1 && Math.abs(command.z) <= 1, 'Invalid movement');
      const y = command.y ?? 0;
      requireThat(Number.isFinite(y) && Math.abs(y) <= 1, 'Invalid vertical movement');
      const seq = command.seq ?? p.inputSeq + 1;
      requireThat(Number.isSafeInteger(seq) && seq >= 0, 'Invalid movement sequence');
      if (seq < p.inputSeq) return;
      const scale = Math.max(1, Math.hypot(command.x, command.z));
      const input = { x: command.x / scale, z: command.z / scale, ...(y ? { y } : {}) };
      requireThat(seq !== p.inputSeq || (input.x === p.lastInput.x && input.z === p.lastInput.z && y === (p.lastInput.y ?? 0)), 'Movement sequence reused');
      if (seq === p.inputSeq && !input.x && !input.z && !y) return;
      p.input = p.adminMovement?.fly ? input : { x: input.x, z: input.z };
      p.lastInput = input; p.inputSeq = seq; p.autoTarget = null; p.moveGoal = null;
      if (!input.x && !input.z) p.velocity = { x:0,z:0 };
    } else if (command.type === 'jump') {
      const { seq } = command;
      requireThat(Number.isSafeInteger(seq) && seq > 0, 'Invalid jump sequence');
      if (seq > Math.max(p.jumpSeq, p.pendingJump ?? 0)) p.pendingJump = seq;
    } else if (command.type === 'moveTo') {
      const { x, z, seq } = command;
      const bound = this.content.zones[p.zone].bounds;
      requireThat(Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= bound && Math.abs(z) <= bound, 'Destination unavailable');
      requireThat(seq === p.inputSeq && !p.input.x && !p.input.z, 'Movement changed before destination');
      p.moveGoal = { x, z };
      p.autoTarget = null;
    } else if (command.type === 'autoAttack') {
      const target = this.monsters.get(command.target);
      requireThat(command.seq === undefined || command.seq === p.inputSeq, 'Movement changed before attack');
      requireThat(target && target.hp > 0 && target.zone === p.zone && !this.content.zones[p.zone].safe && distance(p, target) <= 25, 'Target unavailable');
      // The client cannot supply a position, speed, damage or cooldown.
      p.autoTarget = target.id; p.input = { x: 0, z: 0 }; p.moveGoal = null;
    } else if (command.type === 'name') {
      p.name = characterName(command.name);
    } else if (command.type === 'allocate') {
      const amount = command.amount ?? 1;
      requireThat(attributeNames.includes(command.attribute) && Number.isInteger(amount) && amount > 0 && amount <= stats(p, this.content).unspentPoints, 'Not enough attribute points');
      p.attributes[command.attribute] += amount;
    } else if (command.type === 'equip') {
      const item = Object.hasOwn(this.content.items, command.item) && this.content.items[command.item];
      requireThat(item?.slot && p.inventory[command.item] > 0 && item.level <= stats(p, this.content).level &&
        (p.equipment[item.slot] !== command.item || bagDurability(p, command.item, item) !== equippedDurability(p, item.slot, this.content)), 'Cannot equip this item');
      swapEquipment(p, item.slot, command.item, this.content, inventorySpace);
      p.hp = Math.min(p.hp, stats(p, this.content).maxHP);
    } else if (command.type === 'unequip') {
      requireThat(Object.hasOwn(this.content.slots, command.slot), 'Invalid equipment slot');
      const item = p.equipment[command.slot];
      requireThat(item, 'Cannot unequip this item');
      swapEquipment(p, command.slot, null, this.content, inventorySpace);
      p.hp = Math.min(p.hp, stats(p, this.content).maxHP);
    } else if (command.type === 'consume' && this.content.items[command.item]?.heal) {
      const item = Object.hasOwn(this.content.items, command.item) && this.content.items[command.item];
      const { maxHP } = stats(p, this.content);
      requireThat(item?.heal > 0 && p.inventory[command.item] > 0 && p.hp < maxHP, 'Предмет недоступен или здоровье уже полное.');
      if (--p.inventory[command.item] === 0) delete p.inventory[command.item];
      p.hp = Math.min(maxHP, p.hp + item.heal);
    } else if (command.type === 'travel') {
      const exit = this.content.zones[p.zone].exits[command.zone];
      requireThat(exit && distance(p, exit) <= 5, 'Exit is too far away');
      p.zone = command.zone;
      Object.assign(p, this.content.zones[p.zone].spawn);
      this.placeOnGround(p);
      p.input = { x: 0, z: 0 };
      p.autoTarget = null; p.moveGoal = null; p.velocity = { x: 0, z: 0 };
    } else if (command.type === 'cast') {
      const ability = Object.hasOwn(this.content.abilities, command.ability) && this.content.abilities[command.ability];
      const m = this.monsters.get(command.target);
      requireThat(ability && m && m.hp > 0 && p.zone === m.zone && !this.content.zones[p.zone].safe &&
        distance(p, m) <= ability.range && p.cooldown <= 0 && !this.collisions?.blocksAttack(p, m), 'Cannot cast');
      if (p.autoTarget && p.autoTarget !== m.id) p.autoTarget = null;
      this.strike(p, m, ability);
    } else {
      for (const plugin of this.plugins.values()) {
        const result = plugin.command?.(p, command);
        if (result) return result;
      }
      throw new Error('Unknown command');
    }
  }
  grantReward(p, drops, xp = 0, source, { loot = true } = {}) {
    const before = progression(p.xp, this.content).level;
    const items = [], overflow = [];
    for (const drop of drops) {
      const owned = p.inventory[drop.item] || 0;
      const quantity = Math.min(inventorySpace(p.inventory, drop.item, this.content, bagCapacity(p, this.content)), drop.quantity);
      if (quantity) { p.inventory[drop.item] = owned + quantity; items.push({ item: drop.item, quantity }); }
      if (quantity < drop.quantity) overflow.push(drop.item);
    }
    if (!xp && !items.length) return false;
    p.xp = Math.min(Number.MAX_SAFE_INTEGER, p.xp + xp);
    const after = stats(p, this.content), levelsGained = after.level - before;
    if (levelsGained) {
      p.skillPoints += levelsGained;
      p.hp = after.maxHP;
      this.notify('levelUp', { name: p.name, level: after.level });
    }
    p.events.push({ id: ++this.eventId, type: 'reward', xp, items, overflow, level: after.level, levelsGained,
      ...(source ? { source } : {}) });
    if (p.events.length > 10) p.events.shift();
    if (loot && items.length) this.notify('lootPicked', { player: p, items });
    return true;
  }
  strike(p, m, ability) {
    p.cooldown = ability.cooldown;
    p.attackSerial++;
    p.facing = { x: m.x - p.x, z: m.z - p.z };
    const power = stats(p, this.content);
    this.damageMonster(p, m, power.attack, power.critChance);
    this.notify('equipmentUsed', p);
  }
  damageMonster(p, m, rawDamage, critChance) {
    if (m.hp <= 0) return false;
    p.combatUntil = this.time + (this.content.liveWorld?.combatRecoveryDelay ?? 5);
    const definition = this.content.monsters[m.type];
    if (definition.shell) {
      if (!hasCombatWeapon(p, this.content)) {
        if ((p.shellNoticeUntil ?? 0) <= this.time) {
          p.shellNoticeUntil = this.time + 2;
          p.events.push({ id: ++this.eventId, type: 'shellBlocked' });
          if (p.events.length > 10) p.events.shift();
        }
        return false;
      }
      rawDamage *= m.recoverUntil > this.time ? definition.shell.exposedMultiplier : definition.shell.closedMultiplier;
    }
    if (definition.packAggroRadius) {
      for (const wolf of this.monsters.values()) {
        if (wolf.type === m.type && wolf.zone === m.zone && wolf.hp > 0 && distance(m, wolf) <= definition.packAggroRadius) {
          wolf.packTarget = p.id;
        }
      }
    }
    const critical = this.random() < critChance;
    const afterArmor = 100 / (100 + (definition.armor ?? 0) * 8);
    m.hp = Math.max(0, m.hp - Math.max(1, Math.round(rawDamage * (critical ? 1.5 : 1) * afterArmor)));
    if (m.hp > 0) return true;
    m.respawnAt = this.time + definition.respawn;
    if (p.autoTarget === m.id) p.autoTarget = null;
    const drops = rollLoot(this.content.lootTables[definition.lootTable], this.random, entry => {
      const rarity = this.content.items[entry.item]?.rarity;
      return entry.weight * (rarity === 'rare' || rarity === 'epic' ? this.rules.rareWeight : 1);
    }).map(drop => ({ ...drop, quantity: drop.quantity * this.rules.loot }));
    const killXp = Math.max(1, Math.round(definition.xp * (this.content.killXpMultiplier ?? 1)));
    this.grantReward(p, drops, killXp * this.rules.xp);
    this.notify('monsterKilled', { player: p, monster: m });
    return true;
  }
  monsterHit(monster, player, amount, attackKind) {
    const power = stats(player, this.content);
    const crit = this.content.monsters[monster.type].critChance;
    const multiplier = crit && this.random() < crit ? 1.5 : 1;
    let damage = Math.max(1, Math.round(amount * multiplier * this.rules.monsterDamage * (1 - power.damageReduction)));
    for (const plugin of this.plugins.values()) damage = plugin.incomingDamage?.(player, damage, attackKind) ?? damage;
    player.hp -= damage;
    player.combatUntil = this.time + (this.content.liveWorld?.combatRecoveryDelay ?? 5);
    if (damage > 0) this.notify('playerDamaged', player);
    if (player.hp > 0) return;
    this.notify('playerDied', player);
    const spawn = this.cityRespawn ?? this.content.zones.village.spawn;
    Object.assign(player, { hp: stats(player, this.content).maxHP, zone: 'village', ...(this.collisions?.freeNear(spawn) ?? spawn),
      input: { x: 0, z: 0 }, autoTarget: null, moveGoal: null, velocity: { x: 0, z: 0 }, combatUntil: 0 });
    this.placeOnGround(player);
    this.notify('playerRespawn', player);
  }
  monsterTarget(monster, definition) {
    const pack = this.players.get(monster.packTarget);
    if (pack?.zone === monster.zone && distance(pack, monster) <= definition.aggro + definition.packAggroRadius) return pack;
    monster.packTarget = null;
    let nearest;
    let radius = definition.aggro * this.rules.aggro;
    for (const player of this.players.values()) {
      if (player.zone !== monster.zone) continue;
      const gap = distance(player, monster);
      if (gap > radius || (nearest && gap === radius)) continue;
      nearest = player;
      radius = gap;
    }
    return nearest;
  }
  monsterSpecial(m, def, target) {
    const ability = def.ability;
    if (ability?.kind !== 'aoe' && ability?.kind !== 'ranged') return false;
    if (m.cast) {
      if (this.time + 1e-8 < m.cast.endsAt) return true;
      const { targetId, radius } = m.cast;
      m.cast = null;
      const candidates = radius ? this.players.values() : [this.players.get(targetId)];
      for (const player of candidates) {
        if (player?.zone === m.zone && distance(m, player) <= (radius ?? def.range) &&
            (radius || !this.collisions?.blocksAttack(m, player))) this.monsterHit(m, player, ability.damage ?? def.damage);
      }
      m.attackedAt = this.time;
      m.cooldown = def.cooldown;
      return true;
    }
    if (!target) { m.aoeAt = null; return false; }
    if (ability.kind === 'aoe') {
      m.aoeAt ??= this.time + ability.interval - ability.windup;
      if (this.time + 1e-8 < m.aoeAt) return false;
      m.aoeAt = this.time + ability.interval;
      m.cast = { kind: 'aoe', radius: ability.radius, endsAt: this.time + ability.windup };
    } else {
      if (m.cooldown > 0 || distance(m, target) > def.range || this.collisions?.blocksAttack(m, target)) return false;
      m.facing = { x: target.x - m.x, z: target.z - m.z };
      m.cast = { kind: 'ranged', targetId: target.id, endsAt: this.time + ability.windup };
    }
    return true;
  }
  tick(dt) {
    requireThat(Number.isFinite(dt) && dt > 0 && dt <= 0.25, 'Invalid time step');
    this.time += dt;
    for (const plugin of this.plugins.values()) plugin.beforeTick?.(dt);
    for (const p of this.players.values()) {
      const speed = this.moveSpeed(p);
      const bound = this.content.zones[p.zone].bounds;
      p.cooldown = Math.max(0, p.cooldown - dt);
      const before = { x: p.x, z: p.z };
      if (p.pendingJump !== null) {
        p.jumpSeq = p.pendingJump;
        p.pendingJump = null;
        const lift = !p.adminMovement?.fly && jumpPlayer(p);
        if (lift) { p.vy = lift.vy; p.isGrounded = false; }
      }
      let arrived = false;
      const target = this.monsters.get(p.autoTarget);
      if (p.autoTarget && (!target || target.hp <= 0 || target.zone !== p.zone || distance(p, target) > 40 || this.content.zones[p.zone].safe)) p.autoTarget = null;
      if (p.autoTarget) {
        const d = distance(p, target), range = this.content.abilities.strike.range;
        const blocked = d <= range && this.collisions?.blocksAttack(p, target);
        const step = Math.min(speed * dt, Math.max(0, d - (blocked ? 0 : range - .4)));
        const fraction = d > 0 ? step / d : 0;
        this.movePlayer(p, (target.x - p.x) * fraction, (target.z - p.z) * fraction, dt);
        p.facing = { x: target.x - p.x, z: target.z - p.z };
        if (distance(p, target) <= range && p.cooldown === 0 &&
            !this.collisions?.blocksAttack(p, target)) this.strike(p, target, this.content.abilities.strike);
      } else if (p.moveGoal) {
        const { x, z } = p.moveGoal;
        const remaining = Math.hypot(x - p.x, z - p.z);
        if (remaining > 0) {
          p.facing = { x: x - p.x, z: z - p.z };
          const fraction = Math.min(1, speed * dt / remaining);
          this.movePlayer(p, p.facing.x * fraction, p.facing.z * fraction, dt);
        } else this.movePlayer(p, 0, 0, dt);
        if (Math.hypot(x - p.x, z - p.z) < .0001 || distance(p, before) < .0001) {
          p.moveGoal = null;
          arrived = true;
        }
      } else {
        this.movePlayer(p, p.input.x * speed * dt, p.input.z * speed * dt, dt);
        if (p.input.x || p.input.z) p.facing = { ...p.input };
      }
      p.x = Math.max(-bound, Math.min(bound, p.x)); p.z = Math.max(-bound, Math.min(bound, p.z));
      p.velocity = arrived ? { x: 0, z: 0 } : { x: (p.x - before.x) / dt, z: (p.z - before.z) / dt };
      const zone = this.content.zones[p.zone];
      const outOfCombat = this.rules.recovery > 1 && !p.autoTarget && p.combatUntil <= this.time;
      if (zone.safe || ((outOfCombat || distance(p, zone.spawn) <= 12) && ![...this.monsters.values()].some(m =>
        m.zone === p.zone && m.hp > 0 && distance(p, m) <= this.content.monsters[m.type].aggro * this.rules.aggro))) {
        p.hp = Math.min(stats(p, this.content).maxHP, p.hp + 8 * (outOfCombat ? this.rules.recovery : 1) * dt);
      }
    }
    for (const m of this.monsters.values()) {
      const def = this.content.monsters[m.type];
      const before = { x: m.x, z: m.z }; m.velocity = { x: 0, z: 0 };
      if (m.hp <= 0) {
        if (this.time >= m.respawnAt) { Object.assign(m, m.home, { hp: this.monsterMaxHP(m.type), respawnAt: null, cooldown: 0, stunnedUntil: 0,
          cast: null, packTarget: null, aoeAt: null, specialAt: 0, rush: null, recoverUntil: 0, attackedAt: undefined }); }
        continue;
      }
      if (m.stunnedUntil > this.time) { m.cast = null; m.rush = null; continue; }
      m.cooldown = Math.max(0, m.cooldown - dt);
      if (this.content.zones[m.zone].safe) continue;
      const target = this.monsterTarget(m, def);
      if (isTelegraphedAttack(def.ability) && updateTelegraphedAttack(this, m, def, target, dt)) continue;
      if (this.monsterSpecial(m, def, target) || !target) continue;
      const d = distance(target, m);
      const blocked = d <= def.range && this.collisions?.blocksAttack(m, target);
      if (d > def.range || blocked) {
        const step = Math.min(def.speed * dt, blocked ? d : d - def.range);
        if (d > 0) this.displace(m, (target.x - m.x) / d * step, (target.z - m.z) / d * step, SLIME_BODY);
        m.velocity = { x: (m.x - before.x) / dt, z: (m.z - before.z) / dt };
      } else if (m.cooldown === 0 && def.ability?.kind !== 'ranged') {
        m.facing = { x: target.x - m.x, z: target.z - m.z };
        this.monsterHit(m, target, def.damage);
        m.attackedAt = this.time;
        m.cooldown = def.cooldown;
      }
    }
    for (const system of this.systems.values()) system(this, dt);
  }
  moveSpeed(player) {
    const movement = this.content.movement ?? defaults.movement;
    const bounds = this.content.zones[player.zone]?.bounds ?? 0;
    let speed = bounds * 2 > movement.largeMapSize ? movement.largeMapRunSpeed : movement.runSpeed;
    for (const plugin of this.plugins.values()) speed *= plugin.movementMultiplier?.(player) ?? 1;
    return speed * (player.adminMovement?.speed ?? 1);
  }
  snapshot(id, radius = 25, options) {
    const p = this.players.get(id);
    requireThat(p, 'Unknown player');
    const visible = entity => entity.zone === p.zone && distance(entity, p) <= radius;
    const saved = this.character(id);
    delete saved.economyReceipts;
    delete saved.deathCaches;
    const snapshot = { time: this.time, self: { ...saved, ...liftState(p), jumpSeq: p.jumpSeq, moveSpeed: this.moveSpeed(p),
      ...(p.adminMovement ? { adminMovement: { ...p.adminMovement } } : {}),
      stats: stats(p, this.content), events: clone(p.events), inputSeq: p.inputSeq, autoTarget: p.autoTarget, moveGoal: clone(p.moveGoal), velocity: clone(p.velocity), facing: clone(p.facing), attackSerial: p.attackSerial, attackCooldown: p.cooldown },
      players: [...this.players.values()].filter(e => e.id !== id && visible(e)).map(e => ({ id: e.id, name: e.name, x: e.x, z: e.z, ...liftState(e),
        hp: e.hp, level: stats(e, this.content).level, equipment: clone(e.equipment), moveSpeed: this.moveSpeed(e), moveGoal: clone(e.moveGoal), velocity: clone(e.velocity), facing: clone(e.facing), attackSerial: e.attackSerial, attacking: e.cooldown > 0.5 })),
      monsters: [...this.monsters.values()].filter(visible).map(({ id, type, x, z, hp, velocity, cast, attackedAt, rush, recoverUntil, facing }) =>
        ({ id, type, x, z, hp, maxHP: this.monsterMaxHP(type), velocity: clone(velocity || { x: 0, z: 0 }),
          ...(hp > 0 && cast ? { cast: { kind: cast.kind, radius: cast.radius, endsAt: cast.endsAt,
            x: cast.x, z: cast.z, dx: cast.dx, dz: cast.dz, width: cast.width } } : {}),
          ...(facing ? { facing } : {}), ...(attackedAt !== undefined ? { attackedAt } : {}),
          ...(hp > 0 && rush ? { moveSpeed: rush.speed } : {}),
          ...(hp > 0 && rush && cast?.kind === 'charge' ? { charging: true } : {}),
          ...(hp > 0 && rush && cast?.kind === 'leap' ? { leap: { startsAt: rush.startsAt, endsAt: rush.endsAt } } : {}),
          ...(hp > 0 && this.content.monsters[type].shell && recoverUntil > this.time ? { exposed: true } : {}) })) };
    for (const plugin of this.plugins.values()) Object.assign(snapshot, plugin.snapshot?.(p, visible, options));
    return snapshot;
  }
}
