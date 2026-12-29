import { skillEffect } from '../shared/Skills.js';
import { equippedDurability } from '../shared/Economy.js';

export const attributeNames = ['strength', 'vitality', 'agility'];
export const saveVersion = 2;
export const hasCombatWeapon = (character, content) => Boolean(character.equipment.weapon) &&
  equippedDurability(character, 'weapon', content) !== 0;
export function progression(xp, content) {
  const { maxLevel, xpFactor, pointsPerLevel } = content.progression;
  const threshold = level => xpFactor * (level - 1) * level;
  let level = 1;
  while (level < maxLevel && xp >= threshold(level + 1)) level++;
  return { level, totalPoints: (level - 1) * pointsPerLevel, levelXP: xp - threshold(level), nextLevelXP: level === maxLevel ? null : threshold(level + 1) - threshold(level), maxLevel };
}
export function stats(character, content) {
  const progress = progression(character.xp, content);
  const result = { strength: 5, vitality: 5, agility: 5, attack: 12 + (progress.level - 1) * 2, armor: Math.floor((progress.level - 1) / 2) };
  for (const key of attributeNames) result[key] += character.attributes[key];
  for (const [slot, id] of Object.entries(character.equipment)) {
    if (equippedDurability(character, slot, content) === 0) continue;
    for (const [key, amount] of Object.entries(content.items[id].bonuses)) result[key] += amount;
  }
  result.maxHP = 100 + (progress.level - 1) * 12 + (result.vitality - 5) * 10;
  result.attack += (result.strength - 5) * 2;
  for (const [id, rank] of Object.entries(character.learnedSkills ?? {})) {
    const skill = content.skills?.[id];
    if (skill?.type === 'passive') result[skill.effect.stat] += skillEffect(skill, rank).amount;
  }
  if (!hasCombatWeapon(character, content)) result.attack = Math.max(3, Math.round(result.attack * .32));
  result.critChance = Math.min(.35, .05 + (result.agility - 5) * .005);
  result.damageReduction = result.armor * 8 / (100 + result.armor * 8);
  return { ...progress, ...result, unspentPoints: progress.totalPoints - attributeNames.reduce((sum, key) => sum + character.attributes[key], 0) };
}
export function migrateCharacter(saved) {
  const character = structuredClone(saved);
  const version = character.schemaVersion ?? 1;
  if (![1, 2].includes(version)) throw new Error('Unsupported character version');
  if (version === 1) {
    character.schemaVersion = 2;
    character.attributes = { strength: 0, vitality: 0, agility: 0 };
    character.equipment = { weapon: 'trainingSword', chest: 'wornTunic' };
  }
  if (!Object.hasOwn(character, 'gold')) character.gold = 0;
  if (!Object.hasOwn(character, 'activeQuests')) character.activeQuests = {};
  if (!Object.hasOwn(character, 'completedQuests')) character.completedQuests = [];
  if (!Object.hasOwn(character, 'questObjectives')) character.questObjectives = {};
  if (!Object.hasOwn(character, 'learnedSkills')) character.learnedSkills = {};
  if (!Object.hasOwn(character, 'skillPoints')) character.skillPoints = 0;
  return character;
}

export function inventorySpace(inventory, item, content, bagSlots = content.bagSlots) {
  const owned = inventory[item] || 0;
  if (!owned && Object.values(inventory).filter(quantity => quantity > 0).length >= bagSlots) return 0;
  return content.items[item].stack - owned;
}
export function rollLoot(table, random, weight = entry => entry.weight) {
  const loot = table.guaranteed.map(entry => ({ ...entry }));
  const total = table.rolls.reduce((sum, entry) => sum + weight(entry), 0);
  let roll = random() * total;
  for (const entry of table.rolls) {
    roll -= weight(entry);
    if (roll < 0) { if (entry.item) loot.push({ item: entry.item, quantity: 1 }); break; }
  }
  return loot;
}
