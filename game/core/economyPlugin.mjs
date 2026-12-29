import { bagCapacity, bagUpgradePrice, equippedDurability } from '../shared/Economy.js';
import { addBagItem, takeBagItem } from './equipment.mjs';
import { browseMarket, expireListings, marketMutation } from './market.mjs';
import { npcPlugin } from './npcPlugin.mjs';
import { inventorySpace, stats } from './progression.mjs';

const services = {
  choose_profession: 'craft', craft_item: 'craft', repair_all: 'repair', buy_bag_slot: 'bags',
  market_browse: 'market', market_list_item: 'market', market_buy_item: 'market', market_cancel_listing: 'market',
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const requireThat = (ok, message) => { if (!ok) throw new Error(message); };
const lockCharacter = (db, id) => db.query('select user_id from app_game.characters where user_id=$1 for update', [id]);

export function isEconomyCommand(content, command) {
  if (!command) return false;
  if (Object.hasOwn(services, command.type)) return true;
  const item = command.type === 'consume' && Object.hasOwn(content.items, command.item) && content.items[command.item];
  return Boolean(item && (item.buff || item.bagExpansion || item.repairFraction));
}

export function repairQuote(player, content) {
  let cost = 0;
  const price = (item, durability) => Math.ceil((1 - durability / item.maxDurability) * item.repairCost);
  for (const [slot, id] of Object.entries(player.equipment)) {
    cost += price(content.items[id], equippedDurability(player, slot, content));
  }
  for (const [id, values] of Object.entries(player.bagDurability ?? {})) {
    for (const value of values) cost += price(content.items[id], value);
  }
  return cost;
}

// The game adapter holds its mutation gate during command execution and only
// publishes the drafts after the SQL transaction commits. Tick hooks stay synchronous.
export function economyPlugin(world, { store, saveLocal = async () => {}, recordPayment = () => {}, now = Date.now } = {}) {
  const { content } = world, settings = content.economy;
  world.economy = true;
  const hasMarket = Boolean(store?.economy);
  const recipes = new Map(content.recipes.map(recipe => [recipe.id, recipe]));
  let nextExpirySweep = now();
  const near = (player, service, id) => world.plugins.get(npcPlugin)?.serviceNpc(player, service, id);
  const clampHealth = player => { player.hp = Math.min(player.hp, stats(player, content).maxHP); };
  const room = (player, id) => inventorySpace(player.inventory, id, content, bagCapacity(player, content));

  function wear(player, slots, loss) {
    for (const slot of slots) {
      const item = content.items[player.equipment[slot]];
      if (!item) continue;
      const previous = equippedDurability(player, slot, content);
      player.equipmentDurability[slot] = Math.max(0, previous - loss(item));
    }
    clampHealth(player);
  }

  function useItem(player, id, live) {
    const item = content.items[id];
    requireThat(player.inventory[id] > 0, 'Предмета нет в рюкзаке.');
    if (item.bagExpansion) {
      requireThat(bagCapacity(player, content) + 4 <= settings.maxBagSlots, 'Рюкзак уже расширен до предела.');
      player.bagSlots += 4;
    } else if (item.repairFraction) {
      requireThat(live.combatUntil <= world.time && !live.autoTarget, 'Ремнабор доступен вне боя.');
      const worn = Object.entries(player.equipment).filter(([slot, itemId]) =>
        equippedDurability(player, slot, content) < content.items[itemId].maxDurability);
      requireThat(worn.length, 'Надетые вещи не требуют ремонта.');
      for (const [slot, itemId] of worn) {
        const max = content.items[itemId].maxDurability;
        player.equipmentDurability[slot] = Math.min(max, equippedDurability(player, slot, content) + max * item.repairFraction);
      }
    } else {
      player.buffs ??= {};
      requireThat((player.buffs[item.buff] ?? 0) <= now(), 'Этот эффект уже действует.');
      player.buffs[item.buff] = now() + item.durationMs;
    }
    takeBagItem(player, id);
  }

  function professionAction(player, command, live) {
    switch (command.type) {
      case 'choose_profession': {
        const id = command.professionId;
        requireThat(typeof id === 'string' && Object.hasOwn(content.professions, id) && player.profession !== id, 'Профессия недоступна или уже изучена.');
        requireThat(!player.craftJob, 'Дождитесь окончания изготовления.');
        const cost = player.profession ? settings.resetPrice : 0;
        requireThat(player.gold >= cost, 'Не хватает золота для смены профессии.');
        player.gold -= cost;
        player.profession = id;
        player.professionLevel = 1;
        break;
      }
      case 'craft_item': {
        const recipe = recipes.get(command.recipeId);
        requireThat(recipe && recipe.profession === player.profession && player.professionLevel >= recipe.requiredSkillLevel, 'Рецепт ещё не изучен.');
        requireThat(!player.craftJob, 'Изготовление уже началось.');
        for (const { itemId, count } of recipe.ingredients) requireThat((player.inventory[itemId] ?? 0) >= count, 'Не хватает реагентов.');
        for (const { itemId, count } of recipe.ingredients) takeBagItem(player, itemId, count);
        requireThat(room(player, recipe.resultItemId) >= recipe.resultCount, 'Нет места для результата.');
        // Store the roll at the start so restarting cannot roll skill gains again.
        player.craftJob = { recipeId: recipe.id, readyAt: now() + recipe.craftTimeMs, skillUp: world.random() < recipe.skillUpChance };
        break;
      }
      case 'repair_all': {
        const cost = repairQuote(player, content);
        requireThat(cost > 0, 'Снаряжение уже починено.');
        requireThat(player.gold >= cost, 'Не хватает золота для ремонта.');
        player.gold -= cost;
        player.bagDurability = {};
        player.equipmentDurability = {};
        break;
      }
      case 'buy_bag_slot': {
        const cost = bagUpgradePrice(player, content);
        requireThat(cost !== undefined && player.gold >= cost, cost === undefined ? 'Достигнут предел рюкзака.' : 'Не хватает золота.');
        player.gold -= cost;
        player.bagSlots += 4;
        break;
      }
      case 'consume': useItem(player, command.item, live); break;
    }
  }

  async function mutate(player, command) {
    const operationId = typeof command.operationId === 'string' && command.operationId.toLowerCase();
    requireThat(operationId && uuid.test(operationId), 'Неверный номер операции.');
    const signature = JSON.stringify([command.type, command.npcId, command.professionId, command.recipeId,
      command.item, command.slotIndex, command.itemId, command.durability, command.price, command.listingId]);
    const draft = world.character(player.id), drafts = new Map([[player.id, draft]]);
    const applyDrafts = () => {
      for (const [id, updated] of drafts) {
        const live = world.players.get(id);
        if (live) Object.assign(live, updated);
      }
    };
    const isMarket = command.type.startsWith('market_');
    const check = () => {
      const service = services[command.type];
      if (service) requireThat(near(player, service, command.npcId), 'Подойдите к мастеру или рыночной доске.');
      if (isMarket) requireThat(hasMarket, 'Рынок требует подключения PostgreSQL.');
    };
    let result;
    if (hasMarket) {
      const settled = await store.transaction(async db => {
        const { rows } = await lockCharacter(db, player.id);
        requireThat(rows.length === 1, 'Персонаж не сохранён.');
        const { rows: [previous] } = await db.query('select signature,result from app_game.economy_operations where player_id=$1 and operation_id=$2', [player.id, operationId]);
        if (previous) {
          requireThat(previous.signature === signature, 'Номер операции уже использован для другого действия.');
          return { replay: true, result: previous.result };
        }
        check();
        const result = isMarket ? await marketMutation(db, world, draft, command, drafts) : (professionAction(draft, command, player), {});
        await store.writeCharacters(db, JSON.stringify([...drafts.values()]));
        await db.query('insert into app_game.economy_operations(player_id,operation_id,signature,result) values ($1,$2,$3,$4::jsonb)',
          [player.id, operationId, signature, JSON.stringify(result)]);
        return { result };
      }, settled => ({
        async verify(db) {
          // Wait for the original transaction to release its character row.
          await lockCharacter(db, player.id);
          const { rows } = await db.query('select 1 from app_game.economy_operations where player_id=$1 and operation_id=$2 and signature=$3',
            [player.id, operationId, signature]);
          return rows.length === 1;
        },
        apply() { if (!settled.replay) applyDrafts(); },
      }));
      if (settled.replay) return settled.result;
      result = settled.result;
    } else {
      const receipts = draft.economyReceipts ??= [];
      const previous = receipts.find(entry => entry.id === operationId);
      if (previous) {
        requireThat(previous.signature === signature, 'Номер операции уже использован для другого действия.');
        return {};
      }
      check();
      professionAction(draft, command, player);
      receipts.push({ id: operationId, signature });
      if (receipts.length > 64) receipts.shift();
      await saveLocal(drafts);
      result = {};
    }
    applyDrafts();
    return result;
  }

  return {
    dispose() { world.economy = false; },
    async claimPending(player) {
      if (!hasMarket) return;
      let updated, applied = false;
      const applyPayment = credited => {
        if (credited && !applied) {
          applied = true;
          player.gold = updated.gold;
          recordPayment(updated);
          world.notify('marketPayment', { id: player.id, gold: credited });
        }
      };
      const credited = await store.transaction(async db => {
        const { rows: [row] } = await db.query('select pending_gold from app_game.characters where user_id=$1 for update', [player.id]);
        if (!row?.pending_gold) return 0;
        updated = world.character(player.id);
        requireThat(Number.isSafeInteger(updated.gold + row.pending_gold), 'Кошелёк полон.');
        updated.gold += row.pending_gold;
        await store.writeCharacters(db, JSON.stringify([updated]));
        await db.query('update app_game.characters set pending_gold=0 where user_id=$1', [player.id]);
        return row.pending_gold;
      }, amount => ({
        async verify(db) {
          if (!amount) return true;
          await lockCharacter(db, player.id);
          const { rows: [row] } = await db.query("select pending_gold, data->>'gold' as balance from app_game.characters where user_id=$1", [player.id]);
          return row?.pending_gold === 0 && Number(row.balance) === updated.gold;
        },
        apply: () => applyPayment(amount),
      }));
      applyPayment(credited);
    },
    command(player, command) {
      if (!isEconomyCommand(content, command)) return false;
      if (command.type !== 'market_browse') return mutate(player, command);
      requireThat(hasMarket, 'Рынок требует подключения PostgreSQL.');
      requireThat(near(player, 'market', command.npcId), 'Подойдите к рыночной доске.');
      return browseMarket(store.pool, player, command, content);
    },
    beforeTick() {
      const time = now();
      if (hasMarket && time >= nextExpirySweep) {
        nextExpirySweep = time + 60_000;
        void store.enqueue(() => expireListings(store.pool)).catch(error => console.error('Game market expiry failed:', error.code ?? error.message));
      }
      for (const player of world.players.values()) {
        const job = player.craftJob;
        if (!job || job.readyAt > time) continue;
        const recipe = recipes.get(job.recipeId);
        if (!recipe || room(player, recipe.resultItemId) < recipe.resultCount) continue;
        addBagItem(player, recipe.resultItemId, recipe.resultCount, content);
        player.professionLevel = Math.min(100, player.professionLevel + Number(job.skillUp));
        delete player.craftJob;
      }
    },
    notify(type, player) {
      if (type === 'equipmentUsed') wear(player, ['weapon'], () => .25);
      if (type === 'playerDamaged') wear(player, Object.keys(player.equipment).filter(slot => slot !== 'weapon'), () => .25);
      if (type === 'playerDied') wear(player, Object.keys(player.equipment), item => item.maxDurability * .15);
    },
    movementMultiplier: player => player.buffs?.speed > now() ? settings.speedMultiplier : 1,
    incomingDamage: (player, damage, attackKind) => ['leap', 'charge', 'slam'].includes(attackKind) && player.buffs?.stormWard > now()
      ? Math.round(damage * .6) : damage,
    snapshot(player) {
      const serviceIds = {};
      for (const service of ['craft', 'bags', 'repair', 'market']) serviceIds[service] = near(player, service)?.id;
      return { economy: { market: hasMarket, serviceIds, repairCost: repairQuote(player, content),
        bagPrice: bagUpgradePrice(player, content), nightVision: player.buffs?.nightVision > now(), serverTime: now() } };
    },
  };
}
