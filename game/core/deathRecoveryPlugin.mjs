import { randomUUID } from 'node:crypto';
import { bagCapacity } from '../shared/Economy.js';
import { addBagItem, takeBagItem } from './equipment.mjs';
import { inventorySpace } from './progression.mjs';

const range = 3;

export function deathRecoveryPlugin(world, onDrop = () => {}) {
  const lastDeath = new WeakMap();
  return {
    notify(type, player) {
      if (type !== 'playerDied') return;
      const entries = Object.entries(player.inventory).filter(([, quantity]) => quantity > 0);
      const count = Math.floor(entries.reduce((sum, [, quantity]) => sum + quantity, 0) / 5);
      const id = randomUUID();
      lastDeath.set(player, { id, count });
      if (!count) return;

      const shares = entries.map(([item, quantity]) => ({ item, count: Math.floor(quantity / 5), remainder: quantity % 5 }));
      shares.sort((a, b) => b.remainder - a.remainder || a.item.localeCompare(b.item));
      const extra = count - shares.reduce((sum, share) => sum + share.count, 0);
      for (let i = 0; i < extra; i++) shares[i].count++;
      const items = shares.filter(share => share.count > 0).map(({ item, count }) => {
        const wear = player.bagDurability[item]?.slice(0, count) ?? [];
        takeBagItem(player, item, count);
        return { item, count, wear };
      });
      const { x, z, zone } = player;
      const y = world.collisions?.supportAt(x, z, player.y + .05) ?? player.y;
      (player.deathCaches ??= []).push({ id, x, y, z, zone, items });
      onDrop();
    },
    command(player, command) {
      if (command.type !== 'recover_inventory') return false;
      const cache = player.deathCaches?.find(entry => entry.id === command.target);
      if (!cache || cache.zone !== player.zone || Math.hypot(cache.x - player.x, cache.y - player.y, cache.z - player.z) > range ||
          world.collisions?.blocksAttack(player, cache)) throw new Error('Подойдите к своему тайнику ближе.');

      let recovered = 0;
      for (const entry of cache.items) {
        const quantity = Math.min(entry.count, inventorySpace(player.inventory, entry.item, world.content, bagCapacity(player, world.content)));
        const worn = entry.wear.splice(0, quantity);
        for (const wear of worn) addBagItem(player, entry.item, 1, world.content, wear);
        recovered += quantity;
        entry.count -= quantity;
        // Copies without recorded wear are new and need no extra metadata.
        if (quantity > worn.length) addBagItem(player, entry.item, quantity - worn.length, world.content);
      }
      if (!recovered) throw new Error('Освободите место в рюкзаке.');
      cache.items = cache.items.filter(entry => entry.count > 0);
      if (!cache.items.length) player.deathCaches = player.deathCaches.filter(entry => entry !== cache);
      return { recovered, remaining: cache.items.reduce((sum, item) => sum + item.count, 0) };
    },
    snapshot(player) {
      return { recovery: { death: lastDeath.get(player), range, caches: (player.deathCaches ?? []).filter(cache => cache.zone === player.zone)
        .map(({ id, x, y, z, items }) => ({ id, x, y, z, count: items.reduce((sum, item) => sum + item.count, 0) })) } };
    },
  };
}
