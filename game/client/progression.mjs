import { openGameWindow } from './GameWindows.js';
import { inventoryPanel } from './inventory.mjs';

const labels = { strength: 'Сила', vitality: 'Выносливость', agility: 'Ловкость' };
const hints = { strength: '+2 урона за очко', vitality: '+10 здоровья за очко', agility: '+0,5% критического удара за очко' };
const $ = id => document.getElementById(id);
const element = (tag, className, text) => { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; };

export function characterPanel({ getState, getContent, command, refresh, message, bindPotion, canOpen = () => true }) {
  const dialog = $('character-dialog'); let signature = '', busy = false;
  const inventory = inventoryPanel({ dialog, getState, getContent, action, bindPotion });

  async function action(body) {
    if (busy) return; busy = true; $('character-message').textContent = '';
    try { await command(body); await refresh(); }
    catch (error) {
      $('character-message').textContent = body.type === 'consume' && error.status === 400 ? error.message
        : 'Действие недоступно: проверьте уровень, предметы и свободные очки.';
      message($('character-message').textContent);
    }
    finally { busy = false; }
  }
  function setView(view) {
    inventory.closeDetails();
    dialog.dataset.view = view;
    $('hero-panel').hidden = view !== 'hero';
    $('bag-panel').hidden = view !== 'bag';
    $('hero-view').setAttribute('aria-pressed', String(view === 'hero'));
    $('bag-view').setAttribute('aria-pressed', String(view === 'bag'));
    render(true);
    dialog.dispatchEvent(new Event('windowlayout'));
  }

  function close() {
    inventory.closeDetails();
    dialog.close();
  }

  function toggle(view) {
    if (!getState() || !canOpen() || document.body.classList.contains('portrait-mode')) return;
    if (dialog.open && dialog.dataset.view === view) {
      close();
      return;
    }
    setView(view);
    openGameWindow(dialog);
  }

  $('character-toggle').addEventListener('click', () => toggle('hero'));
  $('bar-character').addEventListener('click', () => toggle('hero'));
  $('bar-bag').addEventListener('click', () => toggle('bag'));
  $('hero-view').addEventListener('click', () => setView('hero'));
  $('bag-view').addEventListener('click', () => setView('bag'));
  $('character-close').addEventListener('click', close);
  dialog.addEventListener('close', () => inventory.closeDetails());
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest?.('input,textarea,[contenteditable]') || !getState()) return;
    if (event.code !== 'KeyC' && event.code !== 'KeyI') return;
    event.preventDefault();
    toggle(event.code === 'KeyI' ? 'bag' : 'hero');
  });

  function render(force = false) {
    const state = getState(); if (!state || (!force && !dialog.open)) return;
    const p = state.self, s = p.stats;
    const heading = dialog.dataset.view === 'bag' ? 'Рюкзак' : `${p.name || 'Искатель'} · ур. ${s.level}`;
    if ($('character-heading').textContent !== heading) $('character-heading').textContent = heading;
    inventory.render();
    const next = JSON.stringify([s.level, s.levelXP, s.nextLevelXP, s.unspentPoints, s.strength, s.vitality, s.agility,
      s.maxHP, s.attack, s.armor, s.critChance, s.damageReduction]);
    if (!force && next === signature) return; signature = next;
    $('character-points').textContent = `Свободных очков: ${s.unspentPoints}`;
    $('character-progress').textContent = s.nextLevelXP === null ? 'Достигнут максимальный уровень' : `${s.levelXP} / ${s.nextLevelXP} опыта до следующего уровня`;
    const attributes = $('attribute-list'); attributes.replaceChildren();
    for (const key of ['strength', 'vitality', 'agility']) {
      const row = element('div', 'attribute-row');
      const text = element('div', ''); text.append(element('strong', '', labels[key]), element('small', '', hints[key]));
      const button = element('button', 'attribute-add', '+'); button.type = 'button'; button.setAttribute('aria-label', `Повысить: ${labels[key]}`); button.disabled = s.unspentPoints === 0;
      button.dataset.attribute = key; button.addEventListener('click', () => action({ type: 'allocate', attribute: key }));
      row.append(text, element('b', '', String(s[key])), button); attributes.append(row);
    }
    $('derived-stats').replaceChildren(...[
      ['Здоровье', s.maxHP], ['Урон', s.attack], ['Броня', s.armor], ['Критический удар', `${(s.critChance * 100).toFixed(1)}%`], ['Снижение урона', `${(s.damageReduction * 100).toFixed(1)}%`],
    ].map(([name, value]) => { const row = element('div', 'derived-row'); row.append(element('span', '', name), element('strong', '', String(value))); return row; }));
  }
  return { render, close };
}
