import { openGameWindow } from './GameWindows.js';
import { itemArt, renderItemDetails } from './inventory.mjs';
import { stackSale } from '../shared/Trade.js';
import { bagCapacity, bagDurability } from '../shared/Economy.js';

const $ = id => document.getElementById(id);
function element(tag, classes, text) {
  const node = document.createElement(tag);
  node.className = classes;
  if (text !== undefined) node.textContent = text;
  return node;
}

function questCount(self, quest) {
  const count = self.activeQuests?.[quest.id];
  return count !== undefined && quest.type === 'collect' ? Math.min(count, self.inventory[quest.targetId] ?? 0) : count;
}

export class NpcUI {
  constructor({ content, getState, command, refresh, economyCommand, openEconomy }) {
    this.content = content;
    this.getState = getState;
    this.command = command;
    this.refresh = refresh;
    this.economyCommand = economyCommand;
    this.openEconomy = openEconomy;
    this.dialog = $('npc-dialog');
    this.body = $('npc-body');
    this.details = $('npc-item-info');
    this.tracker = $('quest-tracker');
    this.dialog.addEventListener('windowposition', () => {
      if (this.pinned) this.showDetails(this.pinned, true);
      else this.details.hidden = true;
    });
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.id = null;
      this.pinned = null;
      $('world').focus({ preventScroll: true });
    });
    $('npc-close').addEventListener('click', () => this.close());
  }

  get open() { return this.dialog.open; }

  close() {
    if (this.dialog.open) this.dialog.close();
  }

  show(id) {
    const entry = this.getState()?.npcs?.find(npc => npc.id === id);
    const npc = entry && this.content.npcs[entry.template ?? id];
    if (!npc || !entry.inRange) return;
    this.id = id;
    this.pinned = null;
    this.signature = null;
    $('npc-title').textContent = npc.name;
    $('npc-greeting').textContent = npc.greeting;
    $('npc-feedback').textContent = '';
    openGameWindow(this.dialog);
    this.render(this.getState());
  }

  async action(type, target) {
    if (this.busy || !this.id) return;
    this.busy = true;
    const npcId = this.id;
    const feedback = $('npc-feedback');
    feedback.textContent = '';
    this.render(this.getState());
    try {
      const send = type === 'repair_all' || type === 'buy_bag_slot' ? this.economyCommand : this.command;
      await send({ type, npcId, ...target });
      await this.refresh();
      if (this.id === npcId) feedback.textContent = {
        accept_quest: 'Задание принято.', complete_quest: 'Награда получена.',
        buy_item: 'Предмет добавлен в рюкзак.', sell_item: 'Предмет продан.',
        sell_stack: 'Вся стопка продана.',
        repair_all: 'Снаряжение починено.', buy_bag_slot: 'Добавлено 4 ячейки.',
      }[type];
    } catch (error) {
      if (this.id === npcId) feedback.textContent = error.status === 400 ? error.message :
        error.status === 409 ? 'Мир обновился. Откройте диалог снова.' : 'Сервер не подтвердил действие. Проверьте рюкзак и золото.';
    } finally {
      this.busy = false;
      this.render(this.getState());
    }
  }

  itemButton(id, quantity, type, enabled) {
    const item = this.content.items[id];
    const rarity = this.content.rarities[item.rarity];
    const button = element('button', 'item-slot npc-item');
    button.type = 'button';
    button.dataset.item = id;
    button.style.setProperty('--rarity', rarity.color);
    button.setAttribute('aria-label', quantity > 1 ? `${item.name}, ${quantity} шт.` : item.name);
    button.setAttribute('aria-controls', this.details.id);
    button.append(itemArt(id, item.slot, item.icon));
    if (quantity > 1) button.append(element('span', 'item-quantity', String(quantity)));
    const preview = { id, quantity, type, enabled, anchor: button };
    const describe = pin => {
      if (pin) this.pinned = preview;
      this.showDetails(preview, pin);
    };
    button.addEventListener('pointerenter', event => { if (!this.pinned && event.pointerType !== 'touch') describe(false); });
    button.addEventListener('focus', () => { if (!this.pinned) describe(false); });
    button.addEventListener('click', () => describe(true));
    const hide = () => { if (!this.pinned && !button.matches(':focus-visible, :hover')) this.details.hidden = true; };
    button.addEventListener('pointerleave', hide);
    button.addEventListener('blur', hide);
    return button;
  }

  showDetails({ id, quantity, type, enabled, anchor }, pinned) {
    const item = this.content.items[id];
    const wear = type === 'sell_item' ? bagDurability(this.getState().self, id, this.content.items[id]) : undefined;
    renderItemDetails(this.details, this.content, id, quantity, undefined, wear);
    this.details.setAttribute('role', pinned ? 'region' : 'tooltip');
    this.details.dataset.pinned = String(pinned);
    if (item.level) this.details.append(element('p', 'item-subtitle', `Требуется уровень ${item.level}`));
    if (type) {
      const buy = type === 'buy_item', price = buy ? item.buyPrice : item.sellPrice;
      const label = `${buy ? 'Купить' : 'Продать'} · ${price} ◉`;
      if (pinned) {
        const button = element('button', 'item-action', label);
        button.type = 'button';
        button.disabled = !enabled || this.busy;
        button.addEventListener('click', () => void this.action(type, { item: id }));
        this.details.append(button);
        const sale = !buy && stackSale(this.getState().self.inventory, this.content.items, id);
        if (sale && sale.quantity > 1) {
          const stack = element('button', 'item-action npc-sell-stack', `Продать всю стопку · ${sale.quantity} шт. · ${sale.gold} ◉`);
          stack.type = 'button';
          stack.disabled = button.disabled;
          stack.addEventListener('click', () => {
            if (window.confirm(`Продать «${item.name}» ×${sale.quantity} за ${sale.gold} золота?`)) {
              void this.action('sell_stack', { item: id, quantity: sale.quantity });
            }
          });
          this.details.append(stack);
        }
      } else this.details.append(element('p', 'coin-value', label));
    }
    this.details.hidden = false;
    const button = anchor.getBoundingClientRect();
    const panel = this.dialog.getBoundingClientRect();
    const { width, height } = this.details.getBoundingClientRect();
    const margin = 8;
    let left = panel.right + margin, top = button.top;
    if (left + width + margin > innerWidth) left = panel.left - width - margin;
    if (left < margin) {
      left = button.left + button.width + margin;
      top = button.bottom + height + margin <= innerHeight ? button.bottom + margin : button.top - height - margin;
    }
    this.details.style.left = `${Math.max(margin, Math.min(left, innerWidth - width - margin))}px`;
    this.details.style.top = `${Math.max(margin, Math.min(top, innerHeight - height - margin))}px`;
  }

  quests(npc, self, enabled) {
    return npc.quests.map(id => {
      const quest = this.content.quests[id];
      const count = questCount(self, quest);
      const complete = self.completedQuests?.includes(id);
      const ready = count >= quest.requiredCount;
      const frame = element('section', 'npc-quest');
      const heading = element('h3', '', quest.title);
      const progress = element('p', 'npc-progress', complete ? 'Награда получена' :
        `${quest.objective}: ${count ?? 0}/${quest.requiredCount}`);
      frame.append(heading, element('p', 'npc-quest-description', quest.description), progress);
      if (complete) return frame;
      const { xp, gold, item, quantity } = quest.reward;
      const reward = element('div', 'npc-reward');
      if (item) reward.append(this.itemButton(item, quantity));
      if (xp) reward.append(element('span', '', `+${xp} опыта`));
      if (gold) reward.append(element('span', 'coin-value', `+${gold} ◉`));
      frame.append(reward);
      const button = element('button', 'item-action', count === undefined ? 'Принять' : ready ? 'Сдать задание' : 'В процессе');
      button.type = 'button';
      button.dataset.quest = id;
      button.disabled = !enabled || this.busy || (count !== undefined && !ready);
      button.addEventListener('click', () => void this.action(count === undefined ? 'accept_quest' : 'complete_quest', { questId: id }));
      frame.append(button);
      return frame;
    });
  }

  shop(npc, self, enabled) {
    const { items } = this.content, bagSlots = bagCapacity(self, this.content);
    const owned = Object.entries(self.inventory).filter(([, quantity]) => quantity > 0);
    const display = (ids, type, title) => {
      const section = element('section', 'npc-stock');
      section.append(element('h3', '', title));
      const grid = element('div', 'npc-item-grid');
      for (const id of ids) {
        const item = items[id], quantity = self.inventory[id] ?? 0, buy = type === 'buy_item';
        const price = buy ? item.buyPrice : item.sellPrice;
        const allowed = enabled && (buy ? self.gold >= price && (quantity > 0 || owned.length < bagSlots) && quantity < item.stack : price > 0);
        const cell = element('div', 'npc-item-cell');
        cell.append(this.itemButton(id, buy ? 1 : quantity, type, allowed), element('small', 'coin-value', `${price} ◉`));
        grid.append(cell);
      }
      if (!ids.length) grid.append(element('p', '', type === 'buy_item' ? 'Товаров пока нет.' : 'Рюкзак пуст.'));
      section.append(grid);
      return section;
    };
    const shelves = element('div', 'npc-shelves');
    shelves.append(display(npc.stock, 'buy_item', 'Товары'), display(owned.map(([id]) => id), 'sell_item', 'Ваш рюкзак'));
    const economy = this.getState()?.economy;
    if (!economy || !npc.services) return [shelves];
    const services = element('div', 'economy-actions');
    const add = (label, action, disabled = false) => {
      const button = element('button', 'economy-button', label);
      button.type = 'button'; button.disabled = !enabled || this.busy || disabled;
      button.addEventListener('click', action); services.append(button);
    };
    if (npc.services.includes('repair')) add(`Починить всё (${economy.repairCost} зол.)`, () => this.action('repair_all'), !economy.repairCost || self.gold < economy.repairCost);
    if (npc.services.includes('bags')) add(economy.bagPrice === undefined ? 'Рюкзак расширен до 32' : `+4 ячейки (${economy.bagPrice} зол.)`,
      () => this.action('buy_bag_slot'), economy.bagPrice === undefined || self.gold < economy.bagPrice);
    if (npc.services.includes('craft')) add('Ремесло', () => this.openEconomy('craft'));
    if (economy.market && npc.services.includes('market')) add('Рыночная доска', () => this.openEconomy('market'));
    return [services, shelves];
  }

  render(state) {
    const self = state?.self;
    if (!self) return;
    const entries = Object.keys(self.activeQuests ?? {}).map(id => this.content.quests[id]).filter(Boolean)
      .map(quest => ({ quest, count: questCount(self, quest) }));
    const track = JSON.stringify(entries.map(({ quest, count }) => [quest.id, quest.title, quest.objective, quest.requiredCount, count]));
    if (track !== this.track) {
      this.track = track;
      this.tracker.hidden = !entries.length;
      $('quest-list').replaceChildren(...entries.map(({ quest, count }) => {
        const li = element('li', count >= quest.requiredCount ? 'ready' : '');
        li.append(element('strong', '', quest.title), element('span', '', `${quest.objective}: ${count}/${quest.requiredCount}`));
        return li;
      }));
    }
    if (!this.open || !this.id) return;
    const entry = state.npcs?.find(npc => npc.id === this.id);
    const definition = entry && this.content.npcs[entry.template ?? entry.id];
    if (!definition) { this.close(); return; }
    const npc = { ...definition, ...entry }, inRange = entry.inRange;
    const signature = JSON.stringify([state.mapRevision, npc.id, npc.template, npc.quests, npc.stock, self.gold, self.inventory,
      self.bagSlots, self.bagDurability, state.economy?.repairCost, self.completedQuests, track, inRange, this.busy]);
    if (signature === this.signature) return;
    this.signature = signature;
    $('npc-title').textContent = npc.name;
    $('npc-greeting').textContent = npc.greeting;
    $('npc-gold').textContent = String(self.gold ?? 0);
    $('npc-range-note').hidden = inRange;
    const focus = document.activeElement?.dataset;
    const picked = this.pinned;
    this.pinned = null;
    this.details.hidden = true;
    this.body.replaceChildren(...(npc.role === 'quest' ? this.quests(npc, self, inRange) : this.shop(npc, self, inRange)));
    if (picked && npc.role === 'vendor') {
      const section = this.body.querySelectorAll('.npc-stock')[picked.type === 'sell_item' ? 1 : 0];
      const button = [...section.querySelectorAll('.npc-item')].find(node => node.dataset.item === picked.id);
      if (button) button.click();
    }
    if (focus?.quest) [...this.body.querySelectorAll('[data-quest]')].find(node => node.dataset.quest === focus.quest)?.focus();
  }
}
