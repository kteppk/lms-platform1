import { openGameWindow } from './GameWindows.js';
import { marketAmounts, marketBagRows } from '../shared/Economy.js';
import { button, economyDialog, economyItem, element } from './EconomyUI.js';

const gold = value => `${value} зол.`;

export class MarketUI {
  constructor({ content, getState, command, refresh }) {
    Object.assign(this, { content, getState, command, refresh, page: 0, generation: 0 }, economyDialog('market-dialog', 'Рыночная доска'));
    this.buy = element('section');
    this.sell = element('section');
    this.tabs = element('nav', undefined, 'economy-actions');
    this.buyTab = button('Купить', () => this.setTab('buy'));
    this.sellTab = button('Продать', () => this.setTab('sell'));
    this.tabs.append(this.buyTab, this.sellTab);
    this.body.append(this.tabs, this.buy, this.sell);

    const form = element('form', undefined, 'economy-actions market-filters');
    this.query = element('input'); this.query.type = 'search'; this.query.placeholder = 'Название предмета'; this.query.maxLength = 60;
    this.query.setAttribute('aria-label', 'Название предмета');
    this.rarity = element('select'); this.rarity.setAttribute('aria-label', 'Редкость');
    this.rarity.add(new Option('Все редкости', ''));
    for (const [id, rarity] of Object.entries(content.rarities)) this.rarity.add(new Option(rarity.name, id));
    this.order = element('select'); this.order.setAttribute('aria-label', 'Сортировка');
    this.order.add(new Option('Сначала дешёвые', 'asc')); this.order.add(new Option('Сначала дорогие', 'desc'));
    const search = button('Найти', () => {}); search.type = 'submit';
    form.append(this.query, this.rarity, this.order, search);
    form.addEventListener('submit', event => { event.preventDefault(); void this.load(0); });
    for (const select of [this.rarity, this.order]) select.addEventListener('change', () => void this.load(0));
    this.catalog = element('div', undefined, 'economy-list');
    this.pager = element('nav', undefined, 'economy-actions');
    this.buy.append(form, this.catalog, this.pager);

    this.slots = element('div', undefined, 'market-slots');
    this.selection = element('strong', 'Выберите предмет из рюкзака');
    this.price = element('input'); this.price.type = 'number'; this.price.min = '1';
    this.price.max = String(content.economy.maxListingPrice); this.price.step = '1'; this.price.setAttribute('aria-label', 'Цена лота');
    this.price.placeholder = 'Цена';
    this.totals = element('small');
    this.price.addEventListener('input', () => this.updatePrice());
    this.listButton = button('Выставить', () => this.list());
    const sale = element('div', undefined, 'market-sale');
    const priceFields = element('div', undefined, 'economy-actions'); priceFields.append(this.price, this.listButton);
    sale.append(this.selection, priceFields, this.totals);
    this.mine = element('div', undefined, 'economy-list');
    this.sell.append(this.slots, sale, element('h3', 'Мои лоты'), this.mine);
    this.setTab('buy');
  }

  get open() { return this.dialog.open; }
  get npcId() { return this.getState()?.economy?.serviceIds.market; }
  close() { if (this.open) this.dialog.close(); }
  show() {
    if (this.open || !this.npcId) return;
    this.status.textContent = ''; openGameWindow(this.dialog); this.render(); void this.load(0);
  }

  setTab(tab) {
    this.buy.hidden = tab !== 'buy'; this.sell.hidden = tab !== 'sell'; this.details.hidden = true;
    this.buyTab.setAttribute('aria-pressed', String(tab === 'buy'));
    this.sellTab.setAttribute('aria-pressed', String(tab === 'sell'));
  }

  async load(page = this.page, preserveStatus = false) {
    if (!this.npcId || this.busy) return;
    const generation = (this.generation ?? 0) + 1; this.generation = generation;
    if (!preserveStatus) this.status.textContent = '';
    try {
      const data = await this.command({ type: 'market_browse', npcId: this.npcId, search: this.query.value,
        order: this.order.value, rarity: this.rarity.value, page });
      if (this.generation !== generation) return;
      this.page = data.page; this.data = data; this.signature = null; this.render();
    } catch (error) { if (this.generation === generation) this.status.textContent = error.message; }
  }

  async act(type, payload) {
    if (this.busy || !this.npcId) return;
    this.busy = true; this.generation++; this.status.textContent = ''; this.render();
    try {
      await this.command({ type, npcId: this.npcId, ...payload });
      await this.refresh();
      this.status.textContent = { market_list_item: 'Лот выставлен.', market_buy_item: 'Предмет в рюкзаке.',
        market_cancel_listing: 'Предмет возвращён.' }[type];
      if (type === 'market_list_item') { this.chosen = undefined; this.price.value = ''; }
    } catch (error) { this.status.textContent = error.message; }
    finally { this.busy = false; this.render(); await this.load(this.page, true); }
  }

  list() {
    const entry = this.choice(), price = Number(this.price.value);
    if (!entry || !this.price.checkValidity() || !this.price.value) return;
    return this.act('market_list_item', { slotIndex: entry.slotIndex, itemId: entry.id, durability: entry.durability, price });
  }

  choice() {
    const self = this.getState()?.self;
    if (!self) return;
    return marketBagRows(self, this.content).find(entry => entry.id === this.chosen && !this.content.items[entry.id].vendorOnly);
  }

  updatePrice() {
    const price = Number(this.price.value), entry = this.choice();
    const valid = this.price.value && this.price.checkValidity();
    const { fee, payout } = marketAmounts(valid ? price : 0, this.content.economy.marketFeePercent);
    this.selection.textContent = entry ? `${this.content.items[entry.id].name} · 1 шт.` : 'Выберите предмет из рюкзака';
    this.totals.textContent = valid ? `Залог ${gold(fee)} · Выплата ${gold(payout)}` : '';
    this.listButton.disabled = !entry || !valid || this.busy || !this.npcId || fee > this.getState().self.gold;
  }

  listing(entry, own) {
    const { item, id, sellerName, price, status } = entry;
    const row = element('article', undefined, 'economy-row');
    const copy = element('div', undefined, 'economy-copy');
    copy.append(element('strong', item.name), element('small', own && status === 'expired' ? 'Срок истёк' : sellerName));
    const controls = element('div', undefined, 'market-row-actions');
    const action = own ? 'market_cancel_listing' : 'market_buy_item';
    const title = own ? (status === 'expired' ? 'Забрать' : 'Снять') : 'Купить';
    controls.append(element('strong', gold(price)), button(title, () => this.act(action, { listingId: id }),
      this.busy || !this.npcId || (!own && (entry.own || this.getState().self.gold < price))));
    const itemDefinition = { ...this.content.items[item.itemId], ...item };
    row.append(economyItem(this.details, this.content, item.itemId, item.count, item.durability, itemDefinition), copy, controls);
    return row;
  }

  render() {
    const state = this.getState();
    if (!this.open || !state) return;
    const self = state.self;
    const signature = JSON.stringify([self.inventory, self.bagDurability, self.gold, this.busy, this.npcId, this.chosen]);
    if (signature === this.signature) return;
    this.signature = signature;
    const { listings = [], own = [], more } = this.data ?? {};
    this.catalog.replaceChildren(...(listings.length ? listings.map(entry => this.listing(entry, false)) : [element('p', 'Подходящих лотов нет.')]));
    this.mine.replaceChildren(...(own.length ? own.map(entry => this.listing(entry, true)) : [element('p', 'У вас пока нет лотов.')]));
    this.pager.replaceChildren(button('Назад', () => this.load(this.page - 1), !this.npcId || this.page === 0 || this.busy),
      element('span', `Страница ${this.page + 1}`), button('Далее', () => this.load(this.page + 1), !this.npcId || !more || this.busy));
    const entries = marketBagRows(self, this.content).filter(entry => !this.content.items[entry.id].vendorOnly);
    this.slots.replaceChildren(...entries.map(entry => {
      const icon = economyItem(this.details, this.content, entry.id, entry.quantity, entry.durability, undefined, () => {
        this.chosen = entry.id;
        for (const node of this.slots.children) node.setAttribute('aria-pressed', String(node === icon));
        this.updatePrice();
      });
      icon.setAttribute('aria-pressed', String(entry.id === this.chosen));
      return icon;
    }));
    this.updatePrice();
  }
}
