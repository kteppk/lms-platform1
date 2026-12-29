import { inventorySpace } from './progression.mjs';
import { defaultNpcPlacements } from '../shared/LevelFormat.js';
import { stackSale } from '../shared/Trade.js';
import { bagCapacity } from '../shared/Economy.js';
import { takeBagItem } from './equipment.mjs';

export const NPC_WRITES = new Set(['accept_quest', 'complete_quest', 'buy_item', 'sell_item', 'sell_stack']);

const horizontal = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const within = (player, npc, range) => Math.hypot(horizontal(player, npc), player.y - npc.y) <= range;
const requireThat = (ok, message) => { if (!ok) throw new Error(message); };

function progress(player, quest) {
  const count = player.activeQuests[quest.id];
  if (count === undefined || quest.type === 'kill') return count;
  return Math.min(count, player.inventory[quest.targetId] ?? 0);
}

function removeItem(bag, item, quantity) {
  bag[item] -= quantity;
  if (!bag[item]) delete bag[item];
}

export function npcPlugin(world) {
  const { npcs, items, npcRange } = world.content;
  const placements = new Map();
  function placeNpcs(level) {
    placements.clear();
    for (const point of level?.npcs ?? defaultNpcPlacements(Object.values(npcs))) {
      const npc = { ...npcs[point.template], ...point };
      const { x, z } = world.collisions?.freeNear(npc) ?? npc;
      placements.set(npc.id, { ...npc, x, z, y: world.collisions?.heightAt(x, z) ?? 0 });
    }
  }
  placeNpcs();

  function questCommand(player, npc, { type, questId }) {
    requireThat(npc.role === 'quest' && npc.quests.includes(questId), 'У этого NPC нет такого задания.');
    const quest = world.content.quests[questId];
    requireThat(!player.completedQuests.includes(questId), 'Это задание уже выполнено.');
    const count = progress(player, quest);
    if (type === 'accept_quest') {
      requireThat(count === undefined, 'Задание уже принято.');
      player.activeQuests[questId] = 0;
      world.reconcileQuests(player);
      return;
    }
    requireThat(count >= quest.requiredCount, 'Цель задания ещё не выполнена.');
    const { xp, gold, item, quantity } = quest.reward;
    const bag = { ...player.inventory };
    if (quest.type === 'collect') removeItem(bag, quest.targetId, quest.requiredCount);
    requireThat(!item || inventorySpace(bag, item, world.content, bagCapacity(player, world.content)) >= quantity, 'Освободите место для награды.');
    requireThat(Number.isSafeInteger(player.gold + gold), 'Кошелёк полон.');
    player.inventory = bag;
    player.gold += gold;
    delete player.activeQuests[questId];
    delete player.questObjectives[questId];
    player.completedQuests.push(questId);
    world.grantReward(player, item ? [{ item, quantity }] : [], xp, 'quest', { loot: false });
  }

  function trade(player, npc, { type, item, quantity: requested }) {
    requireThat(npc.role === 'vendor', 'Торговец недоступен.');
    const definition = typeof item === 'string' && Object.hasOwn(items, item) && items[item];
    requireThat(definition, 'Товар недоступен.');
    if (type === 'buy_item') {
      requireThat(stockFor(npc).includes(item) && definition.buyPrice > 0, 'У торговца нет этого товара.');
      requireThat(player.gold >= definition.buyPrice, 'Не хватает золота.');
      requireThat(inventorySpace(player.inventory, item, world.content, bagCapacity(player, world.content)) > 0, 'Нет места в рюкзаке.');
      player.inventory[item] = (player.inventory[item] ?? 0) + 1;
      player.gold -= definition.buyPrice;
    } else {
      const { quantity, gold } = stackSale(player.inventory, items, item);
      requireThat(quantity > 0, 'Этот предмет нельзя продать.');
      if (type === 'sell_stack') requireThat(requested === quantity, 'Количество изменилось. Подтвердите продажу стопки снова.');
      const payment = type === 'sell_stack' ? gold : definition.sellPrice;
      requireThat(Number.isSafeInteger(player.gold + payment), 'Кошелёк полон.');
      takeBagItem(player, item, type === 'sell_stack' ? quantity : 1);
      player.gold += payment;
    }
  }

  function stockFor(npc) {
    if (!world.economy || !npc.services?.includes('craft')) return npc.stock;
    return [...new Set([...npc.stock, 'empty_vial', 'tanning_salt', 'repair_kit'])];
  }

  return {
    serviceNpc(player, service, id) {
      const candidates = id === undefined ? placements.values() : [placements.get(id)];
      for (const npc of candidates) {
        if (npc?.services?.includes(service) && npc.zone === player.zone && within(player, npc, npcRange) &&
            !world.collisions?.blocksAttack(player, npc)) return npc;
      }
    },
    notify(type, data) {
      if (type === 'mapChanged') { placeNpcs(data); return; }
      if (type !== 'monsterKilled' && type !== 'lootPicked') return;
      const { player } = data;
      for (const [id, count] of Object.entries(player.activeQuests)) {
        const quest = world.content.quests[id];
        if (!quest || count >= quest.requiredCount) continue;
        if (type === 'monsterKilled' && quest.type === 'kill' &&
            (data.monster.type === quest.targetId || quest.alternateTargets?.includes(data.monster.type))) {
          player.activeQuests[id]++;
        }
        if (type === 'lootPicked' && quest.type === 'collect') {
          const picked = data.items.reduce((sum, drop) => drop.item === quest.targetId ? sum + drop.quantity : sum, 0);
          player.activeQuests[id] = Math.min(quest.requiredCount, count + picked);
        }
      }
    },
    command(player, command) {
      const { type, npcId } = command;
      if (!NPC_WRITES.has(type) && type !== 'approach_npc') return false;
      const npc = placements.get(npcId);
      requireThat(npc?.zone === player.zone, 'NPC недоступен.');
      if (type === 'approach_npc') {
        const distance = horizontal(player, npc);
        requireThat(distance <= 25, 'NPC слишком далеко.');
        const mix = distance > 0 ? Math.max(0, 1 - 2.7 / distance) : 0;
        world.command(player.id, { type: 'moveTo', seq: command.seq,
          x: player.x + (npc.x - player.x) * mix, z: player.z + (npc.z - player.z) * mix });
      } else {
        requireThat(within(player, npc, npcRange) && !world.collisions?.blocksAttack(player, npc), 'Подойдите к NPC ближе.');
        if (type === 'accept_quest' || type === 'complete_quest') questCommand(player, npc, command);
        else trade(player, npc, command);
      }
      return true;
    },
    snapshot(player, visible) {
      const { quests } = world.content;
      return { npcs: [...placements.values()].filter(visible).map(npc => {
        const { id, template, x, y, z, role, quests: assigned } = npc;
        const stock = stockFor(npc);
        let marker = role === 'vendor' ? 'vendor' : null;
        if (role === 'quest') {
          const offered = npc.quests.filter(questId => !player.completedQuests.includes(questId));
          if (offered.some(questId => progress(player, quests[questId]) >= quests[questId].requiredCount)) marker = 'ready';
          else if (offered.some(questId => !Object.hasOwn(player.activeQuests, questId))) marker = 'available';
          else if (offered.length) marker = 'active';
        }
        return { id, template, x, y, z, marker, ...(role === 'quest' ? { quests: assigned } : { stock }),
          inRange: within(player, npc, npcRange) && !world.collisions?.blocksAttack(player, npc) };
      }) };
    },
  };
}
