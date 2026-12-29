export const bagCapacity = (character, content) => character.bagSlots ?? content.bagSlots;

export const bagDurability = (character, id, item) => item?.maxDurability === undefined ? null
  : character.bagDurability?.[id]?.[0] ?? item.maxDurability;

export const equippedDurability = (character, slot, content) => {
  const item = content.items[character.equipment[slot]];
  return item ? character.equipmentDurability?.[slot] ?? item.maxDurability : undefined;
};

export function marketBagRows(character, content) {
  return Object.keys(character.inventory).filter(id => character.inventory[id] > 0).sort().map((id, slotIndex) => ({
    id, slotIndex, quantity: character.inventory[id], durability: bagDurability(character, id, content.items[id]),
  }));
}

export const bagUpgradePrice = (character, content) => content.economy.bagPrices[(bagCapacity(character, content) - 16) / 4];

export function marketAmounts(price, percent) {
  const fee = Math.ceil(price * percent / 100);
  return { fee, payout: price - fee };
}

export const consumable = item => Boolean(item?.heal || item?.buff || item?.bagExpansion || item?.repairFraction);
