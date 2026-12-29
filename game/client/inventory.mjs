import { bagCapacity, bagDurability, consumable, equippedDurability } from '../shared/Economy.js';

const labels = {
  strength: 'Сила', vitality: 'Выносливость', agility: 'Ловкость', attack: 'Урон', armor: 'Броня',
};

// Cell order in the woodland item atlas, left to right from the top.
const icons = new Map([
  'slimeGel', 'forestCrystal', 'ancientCore', 'trainingSword',
  'wornTunic', 'ironSword', 'clothHood', 'rangerVest',
  'mossBlade', 'guardianHelm', 'amberCharm', 'moonBlade',
  'guardianPlate', 'starCharm', 'dawnBlade',
].map((id, index) => [id, index]));
const slotIcons = { weapon: 'trainingSword', head: 'clothHood', chest: 'wornTunic', trinket: 'amberCharm' };

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function itemArt(id, slot, glyph) {
  const cell = icons.get(id) ?? icons.get(slotIcons[slot]);
  const image = element('span', 'item-art');
  image.setAttribute('aria-hidden', 'true');
  if (cell === undefined) {
    image.classList.add('fallback-art');
    image.textContent = glyph ?? '✦';
  } else {
    image.style.backgroundPosition = `${cell % 4 * 100 / 3}% ${Math.floor(cell / 4) * 100 / 3}%`;
  }
  return image;
}

function bonusText(item) {
  return Object.entries(item.bonuses || {})
    .map(([key, value]) => `+${value} ${(labels[key] ?? key).toLowerCase()}`)
    .join(' · ') || item.description || 'Начальное снаряжение';
}

export function renderDetails(details, { name, color = '#d5ded8', subtitle, description }) {
  details.style.setProperty('--rarity', color);
  details.setAttribute('aria-label', name);
  details.replaceChildren(element('strong', 'item-name', name));
  if (subtitle) details.append(element('p', 'item-subtitle', subtitle));
  if (description) details.append(element('p', 'item-bonus', description));
}

export function renderItemDetails(details, content, id, quantity = 1, emptySlot, durability, itemOverride) {
  const item = itemOverride ?? content.items[id], rarity = content.rarities[item?.rarity];
  const subtitle = item && [rarity?.name, content.slots[item.slot], quantity > 1 ? `×${quantity}` : ''].filter(Boolean).join(' · ');
  renderDetails(details, { name: item?.name ?? content.slots[emptySlot], color: rarity?.color,
    subtitle, description: item && bonusText(item) });
  if (item?.maxDurability !== undefined) {
    const current = durability ?? item.maxDurability;
    const label = current === 0 ? `Сломано · 0/${item.maxDurability}` : `Прочность · ${Math.ceil(current)}/${item.maxDurability}`;
    const bar = element('progress', 'durability-meter');
    bar.max = item.maxDurability; bar.value = current; bar.setAttribute('aria-label', label);
    details.append(element('p', current === 0 ? 'item-warning' : 'item-subtitle', label), bar);
  }
}

const normalize = text => text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');

export function inventoryPanel({ dialog, getState, getContent, action, bindPotion }) {
  const bag = document.getElementById('inventory-list');
  const equipment = document.getElementById('equipment-list');
  const count = document.getElementById('inventory-count');
  const search = document.getElementById('inventory-search');
  const details = document.getElementById('item-details');
  const slots = new Map();
  let signature = '', selected = null, pinned = false;

  function closeDetails({ returnFocus = false } = {}) {
    const anchor = selected?.button;
    selected = null;
    pinned = false;
    details.hidden = true;
    anchor?.removeAttribute('aria-describedby');
    anchor?.setAttribute('aria-expanded', 'false');
    if (returnFocus && anchor?.isConnected) {
      anchor.focus({ preventScroll: true });
      // Focusing a slot also opens its hover description.
      if (selected) closeDetails();
    }
  }

  function positionDetails() {
    if (!selected || details.hidden) return;
    const anchor = selected.button.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
      closeDetails();
      return;
    }
    const { width: popupWidth, height: popupHeight } = details.getBoundingClientRect();
    const margin = 10;
    const left = bounds.left - popupWidth - margin, right = bounds.right + margin;
    let x = right + popupWidth <= width - margin ? right : left;
    let y = anchor.top;
    if (x < margin) {
      x = anchor.left;
      y = anchor.bottom + popupHeight + margin <= height - margin ? anchor.bottom + margin : anchor.top - popupHeight - margin;
    }
    details.style.left = `${Math.max(margin, Math.min(x, width - popupWidth - margin))}px`;
    details.style.top = `${Math.max(margin, Math.min(y, height - popupHeight - margin))}px`;
  }

  function showDetails(slot, keepOpen = false, focusAction = false) {
    if (!dialog.open || slot.button.closest('[hidden]')) return;
    if (selected === slot && pinned === keepOpen) return;
    closeDetails();
    selected = slot;
    pinned = keepOpen;
    const { id, quantity, equippedSlot, button } = slot;
    const content = getContent(), character = getState()?.self;
    const item = content.items[id];
    details.dataset.pinned = String(pinned);
    details.setAttribute('role', pinned ? 'region' : 'tooltip');
    const durability = character && (equippedSlot ? equippedDurability(character, equippedSlot, content) : bagDurability(character, id, item));
    renderItemDetails(details, content, id, quantity, equippedSlot, durability);
    button.setAttribute('aria-describedby', details.id);
    button.setAttribute('aria-expanded', String(pinned));
    let itemAction;
    if (item) {
      if (item.slot && character) {
        const belowLevel = item.level > character.stats.level;
        const current = character.equipment[item.slot];
        const sameCondition = current === id && durability === equippedDurability(character, item.slot, content);
        details.append(element('p', belowLevel ? 'item-warning' : 'item-subtitle', `Требуется уровень ${item.level}`));
        if (equippedSlot) details.append(element('p', 'item-equipped', 'Надето'));
        if (!equippedSlot && current && current !== id) {
          const worn = content.items[current];
          details.append(element('p', 'item-compare', `Сейчас надет предмет «${worn.name}» · ${bonusText(worn)}`));
        }
        if (pinned) {
          itemAction = element('button', 'item-action', equippedSlot ? 'Снять' : 'Надеть');
          itemAction.type = 'button';
          itemAction.disabled = !equippedSlot && (belowLevel || sameCondition);
          itemAction.addEventListener('click', () => action(equippedSlot ? { type: 'unequip', slot: equippedSlot } : { type: 'equip', item: id }));
          details.append(itemAction);
        }
      } else if ((item.heal || (getState()?.economy && consumable(item))) && pinned && character) {
        itemAction = element('button', 'item-action', 'Использовать');
        itemAction.type = 'button';
        itemAction.addEventListener('click', () => action({ type: 'consume', item: id }));
        details.append(itemAction);
        if (bindPotion && (item.heal || item.buff)) details.append(bindPotion(id));
      }
    } else {
      details.append(element('p', 'item-subtitle', 'Слот свободен'));
    }
    details.hidden = false;
    positionDetails();
    if (focusAction && !details.hidden) {
      if (itemAction && !itemAction.disabled) itemAction.focus({ preventScroll: true });
      else button.focus({ preventScroll: true });
    }
  }

  function createSlot(key, id, quantity, equippedSlot, content) {
    const item = content.items[id], rarity = content.rarities[item?.rarity];
    const button = element('button', 'item-slot');
    button.type = 'button';
    button.dataset.key = key;
    button.setAttribute('aria-controls', details.id);
    button.setAttribute('aria-expanded', 'false');
    if (id) button.dataset.item = id;
    if (equippedSlot) button.dataset.slot = equippedSlot;
    const name = item?.name ?? `${content.slots[equippedSlot]}, свободно`;
    button.setAttribute('aria-label', quantity > 1 ? `${name}, ${quantity} шт.` : name);
    button.style.setProperty('--rarity', rarity?.color ?? '#7c6e54');
    if (!item) button.classList.add('empty-equipment');
    button.append(itemArt(id, equippedSlot, item?.icon));
    if (quantity > 1) button.append(element('span', 'item-quantity', String(quantity)));
    const slot = { key, id, quantity, equippedSlot, button };
    slots.set(key, slot);

    button.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch' && !pinned) showDetails(slot);
    });
    button.addEventListener('pointerleave', () => {
      if (selected === slot && !pinned && !button.matches(':focus-visible')) closeDetails();
    });
    button.addEventListener('focus', () => { if (!pinned) showDetails(slot); });
    button.addEventListener('blur', () => { if (selected === slot && !pinned && !button.matches(':hover')) closeDetails(); });
    button.addEventListener('click', event => {
      if (selected === slot && pinned) closeDetails();
      else showDetails(slot, true, event.detail === 0);
    });
    return button;
  }

  function render() {
    const character = getState()?.self;
    if (!character) return;
    const content = getContent(), query = normalize(search.value);
    document.getElementById('bag-gold').textContent = String(character.gold ?? 0);
    const limit = bagCapacity(character, content);
    const next = JSON.stringify([character.equipment, character.inventory, character.bagDurability, character.equipmentDurability, limit, character.stats.level, query]);
    if (signature === next) return;
    signature = next;
    const previous = selected, wasPinned = pinned;
    const focusedSlot = document.activeElement?.dataset.key;
    const focusWasInDetails = details.contains(document.activeElement);
    closeDetails();
    slots.clear();

    const worn = Object.entries(content.slots).map(([slot, name]) => {
      const row = element('div', 'equipped-item');
      row.append(createSlot(slot, character.equipment[slot], 1, slot, content), element('span', '', name));
      return row;
    });
    equipment.replaceChildren(...worn);
    const entries = Object.entries(character.inventory)
      .filter(([id, quantity]) => content.items[id] && quantity > 0)
      .sort(([a], [b]) => Number(Boolean(content.items[b].slot)) - Number(Boolean(content.items[a].slot)));
    const filtered = query ? entries.filter(([id]) => normalize(content.items[id].name).includes(query)) : entries;
    const cells = filtered.map(([id, quantity]) => createSlot(id, id, quantity, null, content));
    while (cells.length < limit) {
      const empty = element('span', 'item-slot unused-slot');
      empty.setAttribute('aria-hidden', 'true');
      cells.push(empty);
    }
    bag.replaceChildren(...cells);
    count.textContent = query ? `Найдено ${filtered.length} из ${entries.length}` : `Занято ячеек · ${entries.length}/${limit}`;

    if (!dialog.open) return;
    const replacement = previous && slots.get(previous.key);
    if (focusWasInDetails || focusedSlot) {
      const focusTarget = slots.get(focusedSlot)?.button ?? replacement?.button
        ?? document.getElementById(dialog.dataset.view === 'bag' ? 'bag-view' : 'hero-view');
      focusTarget.focus({ preventScroll: true });
    }
    if (replacement && replacement.id === previous.id) showDetails(replacement, wasPinned, focusWasInDetails);
  }

  search.addEventListener('input', render);
  dialog.addEventListener('scroll', positionDetails, true);
  dialog.addEventListener('windowposition', positionDetails);
  window.addEventListener('resize', positionDetails);
  dialog.addEventListener('click', event => {
    if (pinned && !event.target.closest('.item-slot, #item-details')) closeDetails();
  });
  dialog.addEventListener('cancel', event => {
    if (!pinned) return;
    event.preventDefault();
    closeDetails({ returnFocus: details.contains(document.activeElement) });
  });

  return { render, closeDetails };
}
