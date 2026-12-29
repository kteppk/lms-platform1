import { bagCapacity, equippedDurability } from '../shared/Economy.js';

export function initializeEquipment(character, saved, content) {
  const used = Object.values(character.inventory).filter(quantity => quantity > 0).length;
  const legacyCapacity = content.bagSlots === 16 && saved ? Math.max(20, Math.ceil(used / 4) * 4) : content.bagSlots;
  character.bagSlots ??= legacyCapacity;
  character.bagDurability ??= {};
  character.equipmentDurability ??= {};
  character.profession ??= null;
  character.professionLevel ??= 1;
  if (!Number.isInteger(character.bagSlots) || character.bagSlots < content.bagSlots ||
      character.bagSlots > (content.economy?.maxBagSlots ?? Math.max(content.bagSlots, 32)) ||
      (content.bagSlots === 16 && character.bagSlots % 4 !== 0)) throw new Error('Invalid bag capacity');
  if ((character.profession !== null && !Object.hasOwn(content.professions ?? {}, character.profession)) ||
      !Number.isInteger(character.professionLevel) || character.professionLevel < 1 || character.professionLevel > 100) throw new Error('Invalid profession');
  const valid = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
  for (const [slot, value] of Object.entries(character.equipmentDurability)) {
    if (!valid(value, content.items[character.equipment[slot]]?.maxDurability)) throw new Error('Invalid equipped durability');
  }
  for (const [id, values] of Object.entries(character.bagDurability)) {
    if (!Array.isArray(values) || values.length > (character.inventory[id] ?? 0) ||
        !values.every(value => valid(value, content.items[id]?.maxDurability))) throw new Error('Invalid bag durability');
    values.sort((a, b) => a - b);
  }
}

export function takeBagItem(character, id, quantity = 1) {
  const wear = character.bagDurability?.[id];
  const durability = wear?.[0];
  if (wear) {
    wear.splice(0, quantity);
    if (!wear.length) delete character.bagDurability[id];
  }
  character.inventory[id] -= quantity;
  if (!character.inventory[id]) delete character.inventory[id];
  return durability;
}

export function addBagItem(character, id, quantity, content, durability) {
  character.inventory[id] = (character.inventory[id] ?? 0) + quantity;
  if (durability == null || durability >= content.items[id].maxDurability) return;
  const wear = character.bagDurability[id] ??= [];
  for (let i = 0; i < quantity; i++) wear.push(durability);
  wear.sort((a, b) => a - b);
}

export function swapEquipment(character, slot, id, content, inventorySpace) {
  const old = character.equipment[slot];
  const oldDurability = equippedDurability(character, slot, content);
  const draft = { inventory: { ...character.inventory }, bagDurability: structuredClone(character.bagDurability) };
  const durability = id && takeBagItem(draft, id);
  if (old && !inventorySpace(draft.inventory, old, content, bagCapacity(character, content))) throw new Error('Нет места для снятого предмета.');
  if (old) addBagItem(draft, old, 1, content, oldDurability);
  Object.assign(character, draft);
  delete character.equipment[slot];
  delete character.equipmentDurability[slot];
  if (id) {
    character.equipment[slot] = id;
    if (durability !== undefined) character.equipmentDurability[slot] = durability;
  }
}
