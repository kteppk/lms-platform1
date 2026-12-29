import { bagCapacity, marketAmounts, marketBagRows } from '../shared/Economy.js';
import { addBagItem, takeBagItem } from './equipment.mjs';
import { inventorySpace } from './progression.mjs';

const requireThat = (ok, message) => { if (!ok) throw new Error(message); };

function offer(row) {
  return { id: row.id, sellerName: row.seller_name, item: row.item_data, price: row.price,
    status: row.status, expiresAt: row.expires_at };
}

export function expireListings(db) {
  return db.query(`with expired as (
    select id from app_game.market_listings where status='active' and expires_at <= now()
    order by expires_at limit 200 for update skip locked
  ) update app_game.market_listings l set status='expired' from expired where l.id=expired.id`);
}

export async function browseMarket(db, player, command, content) {
  const search = typeof command.search === 'string' ? command.search.trim().slice(0, 60) : '';
  const rarity = typeof command.rarity === 'string' && Object.hasOwn(content.rarities, command.rarity) ? command.rarity : '';
  const direction = command.order === 'desc' ? 'desc' : 'asc';
  const page = Number.isInteger(command.page) ? Math.min(1000, Math.max(0, command.page)) : 0;
  const limit = 20;
  const { rows } = await db.query(`select id, seller_name, item_data, status, price, expires_at, seller_id = $1 as own
    from app_game.market_listings where status='active' and expires_at > now()
      and strpos(lower(item_data->>'name'), lower($2)) > 0 and ($3 = '' or item_data->>'rarity' = $3)
    order by price ${direction}, id limit $4 offset $5`, [player.id, search, rarity, limit + 1, page * limit]);
  const own = await db.query(`select id, seller_name, item_data, price, expires_at,
      case when expires_at <= now() then 'expired' else status end as status
    from app_game.market_listings where seller_id=$1 and returned_at is null and status in ('active','expired')
    order by id desc limit 100`, [player.id]);
  return { listings: rows.slice(0, limit).map(row => ({ ...offer(row), own: row.own })), own: own.rows.map(offer),
    more: rows.length > limit, page };
}

function addEscrow(player, item, content) {
  requireThat(Object.hasOwn(content.items, item.itemId) &&
    inventorySpace(player.inventory, item.itemId, content, bagCapacity(player, content)) >= item.count, 'Нет места в рюкзаке.');
  const max = content.items[item.itemId].maxDurability;
  const durability = max === undefined || item.durability == null ? null : Math.max(0, Math.min(max, item.durability));
  addBagItem(player, item.itemId, item.count, content, durability);
}

export async function marketMutation(db, world, player, command, drafts) {
  const { content } = world, settings = content.economy;
  if (command.type === 'market_list_item') {
    const { price, slotIndex } = command;
    requireThat(Number.isInteger(price) && price > 0 && price <= settings.maxListingPrice, 'Недопустимая цена лота.');
    requireThat(Number.isInteger(slotIndex) && slotIndex >= 0, 'Недопустимая ячейка.');
    const entry = marketBagRows(player, content)[slotIndex];
    requireThat(entry && entry.id === command.itemId && entry.durability === command.durability, 'Содержимое ячейки изменилось.');
    const item = content.items[entry.id];
    requireThat(!item.vendorOnly, 'Этот товар продаётся только у торговца.');
    const { fee } = marketAmounts(price, settings.marketFeePercent);
    requireThat(player.gold >= fee, 'Не хватает золота для залога.');
    const { rows: [{ count }] } = await db.query(`select count(*)::integer as count from app_game.market_listings
      where seller_id=$1 and status='active' and expires_at > now()`, [player.id]);
    requireThat(count < settings.maxListings, 'Достигнут лимит активных лотов.');
    const itemData = { itemId: entry.id, count: 1, durability: entry.durability, name: item.name, rarity: item.rarity,
      slot: item.slot, level: item.level, bonuses: item.bonuses, maxDurability: item.maxDurability };
    takeBagItem(player, entry.id);
    player.gold -= fee;
    const { rows: [listing] } = await db.query(`insert into app_game.market_listings(seller_id,seller_name,item_data,price,expires_at)
      values ($1,$2,$3::jsonb,$4,now() + $5::integer * interval '1 millisecond') returning id`,
    [player.id, player.name ?? 'Искатель', JSON.stringify(itemData), price, settings.listingDurationMs]);
    return { listingId: listing.id };
  }

  requireThat(Number.isInteger(command.listingId) && command.listingId > 0 && command.listingId <= 2147483647, 'Недопустимый номер лота.');
  const { rows: [listing] } = await db.query(`select *, expires_at <= clock_timestamp() as timed_out
    from app_game.market_listings where id=$1 for update`, [command.listingId]);
  requireThat(listing, 'Лот недоступен.');
  if (command.type === 'market_cancel_listing') {
    requireThat(listing.seller_id === player.id && listing.status !== 'sold' && !listing.returned_at, 'Лот нельзя снять.');
    addEscrow(player, listing.item_data, content);
    await db.query("update app_game.market_listings set status='expired', returned_at=now() where id=$1", [listing.id]);
    return { listingId: listing.id };
  }

  requireThat(listing.status === 'active' && !listing.timed_out, 'Лот продан или истёк.');
  requireThat(listing.seller_id !== player.id, 'Нельзя купить собственный лот.');
  requireThat(player.gold >= listing.price, 'Не хватает золота.');
  addEscrow(player, listing.item_data, content);
  player.gold -= listing.price;
  const { payout } = marketAmounts(listing.price, settings.marketFeePercent);
  if (world.players.has(listing.seller_id)) {
    const seller = world.character(listing.seller_id);
    requireThat(Number.isSafeInteger(seller.gold + payout), 'Кошелёк продавца полон.');
    seller.gold += payout;
    drafts.set(seller.id, seller);
  } else {
    await db.query('update app_game.characters set pending_gold=pending_gold+$2 where user_id=$1', [listing.seller_id, payout]);
  }
  await db.query("update app_game.market_listings set status='sold' where id=$1", [listing.id]);
  return { listingId: listing.id };
}
