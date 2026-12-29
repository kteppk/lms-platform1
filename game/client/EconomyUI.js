import { itemArt, renderItemDetails } from './inventory.mjs';

export function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(text, onClick, disabled = false) {
  const action = element('button', text, 'economy-button');
  action.type = 'button'; action.disabled = disabled;
  action.addEventListener('click', onClick);
  return action;
}

export function economyDialog(id, title) {
  const dialog = element('dialog', undefined, 'economy-dialog glass');
  dialog.id = id;
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  const header = element('header', undefined, 'economy-heading');
  const heading = element('h2', title); heading.id = `${id}-title`;
  const close = button('×', () => dialog.close()); close.setAttribute('aria-label', 'Закрыть');
  header.append(heading, close);
  const body = element('div', undefined, 'economy-body');
  const details = element('aside', undefined, 'economy-tooltip');
  details.id = `${id}-details`; details.hidden = true; details.setAttribute('role', 'tooltip');
  const status = element('p', '', 'economy-status'); status.setAttribute('role', 'status');
  dialog.append(header, body, details, status);
  document.body.append(dialog);
  dialog.addEventListener('close', () => { details.hidden = true; });
  return { dialog, body, details, status };
}

export function economyItem(details, content, id, quantity = 1, durability, itemOverride, onSelect) {
  const item = itemOverride ?? content.items[id];
  const icon = element('button', undefined, 'item-slot economy-icon');
  icon.type = 'button'; icon.setAttribute('aria-label', item.name);
  icon.style.setProperty('--rarity', content.rarities[item.rarity]?.color);
  icon.append(itemArt(id, item.slot, item.icon));
  if (quantity > 1) icon.append(element('span', `×${quantity}`, 'item-quantity'));
  let pinned = false;
  const show = () => {
    renderItemDetails(details, content, id, quantity, undefined, durability, itemOverride);
    details.hidden = false;
    icon.setAttribute('aria-describedby', details.id);
  };
  icon.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') show(); });
  icon.addEventListener('focus', show);
  icon.addEventListener('click', () => { pinned = true; show(); onSelect?.(); });
  const hide = () => {
    if (pinned || icon.matches(':hover, :focus-visible')) return;
    details.hidden = true; icon.removeAttribute('aria-describedby');
  };
  icon.addEventListener('pointerleave', hide);
  icon.addEventListener('blur', () => { pinned = false; hide(); });
  return icon;
}

export const fold = value => String(value).trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
