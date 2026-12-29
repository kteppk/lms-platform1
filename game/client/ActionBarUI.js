import { itemArt } from './inventory.mjs';

const slotsCount = 8;
const $ = id => document.getElementById(id);
function element(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

export function skillArt(skill) {
  const icon = element('span', 'skill-art', skill.icon);
  icon.dataset.skill = skill.id;
  icon.dataset.branch = skill.branch;
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export class ActionBarUI {
  constructor({ content, attack, command, getTarget, canUse, refresh, message }) {
    Object.assign(this, { content, attack, command, getTarget, canUse, refresh, message });
    this.buttons = [];
    this.bindings = Array(slotsCount - 1).fill(null);
    this.ends = new Map();
    for (let slot = 2; slot <= slotsCount; slot++) {
      const button = element('button', 'ability action-slot');
      button.type = 'button';
      button.dataset.slot = String(slot);
      const art = element('span', 'slot-art');
      const shade = element('span', 'slot-shade'), seconds = element('span', 'slot-seconds');
      const quantity = element('span', 'slot-quantity');
      shade.setAttribute('aria-hidden', 'true');
      seconds.setAttribute('aria-hidden', 'true');
      button.append(art, element('kbd', '', String(slot)), shade, seconds, quantity);
      button.addEventListener('click', () => void this.use(slot));
      $('action-slots').append(button);
      this.buttons.push({ button, art, shade, seconds, quantity });
    }
    this.paint();
  }

  assignment(entry) {
    const root = element('div', 'slot-assignment');
    const redraw = () => {
      root.replaceChildren(element('p', 'item-subtitle', 'Назначить на клавишу'));
      const row = element('div', 'slot-choices');
      for (let slot = 2; slot <= slotsCount; slot++) {
        const index = slot - 2, existing = this.bindings[index];
        const button = element('button', 'item-action slot-choice', String(slot));
        const assigned = existing?.kind === entry.kind && existing.id === entry.id;
        button.type = 'button';
        button.setAttribute('aria-pressed', String(assigned));
        button.setAttribute('aria-label', `Ячейка ${slot}${existing ? ' · ' + this.definition(existing)?.name : ''}`);
        button.addEventListener('click', () => {
          this.clearBinding(entry);
          if (!assigned) this.bindings[index] = entry;
          this.save();
          this.paint();
          redraw();
          root.querySelectorAll('button')[index].focus({ preventScroll: true });
        });
        row.append(button);
      }
      root.append(row);
    };
    redraw();
    return root;
  }

  clearBinding(entry) {
    this.bindings = this.bindings.map(current => current?.kind === entry.kind && current.id === entry.id ? null : current);
  }

  definition(entry) {
    return entry.kind === 'skill' ? this.content.skills[entry.id] : this.content.items[entry.id];
  }

  load(id) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('college-world-actions:' + id)); } catch {}
    this.bindings = Array.from({ length: slotsCount - 1 }, (_unused, index) => {
      const entry = Array.isArray(saved) && saved[index];
      if (typeof entry?.id !== 'string') return null;
      if (entry.kind === 'skill' && Object.hasOwn(this.content.skills, entry.id) && this.content.skills[entry.id].type === 'active') return entry;
      const item = this.content.items[entry.id];
      if (entry.kind === 'item' && Object.hasOwn(this.content.items, entry.id) && (item.heal || item.buff)) return entry;
      return null;
    });
  }

  save() {
    if (!this.playerId) return;
    try { localStorage.setItem('college-world-actions:' + this.playerId, JSON.stringify(this.bindings)); } catch {}
  }

  sync(snapshot) {
    this.self = snapshot.self;
    if (this.playerId !== this.self.id) {
      this.playerId = this.self.id;
      this.load(this.playerId);
      this.signature = null;
    }
    const state = snapshot.skillState;
    const time = snapshot.networkTiming?.receivedAt ?? performance.now(), rtt = (snapshot.networkTiming?.rtt ?? 0) / 2;
    this.ends = new Map(Object.entries(state?.cooldowns ?? {}).map(([id, remaining]) => [id, time + Math.max(0, remaining - rtt)]));
    const { skillResource } = this.content;
    const meter = $('skill-energy');
    meter.max = state?.maxEnergy ?? skillResource.max;
    meter.value = state?.energy ?? skillResource.max;
    $('skill-energy-text').textContent = `${meter.value} / ${meter.max}`;
    this.paint();
  }

  reset() {
    this.playerId = null;
    this.self = null;
    this.ends.clear();
    this.bindings.fill(null);
    this.paint();
  }

  paint() {
    const signature = JSON.stringify([this.bindings, this.self?.learnedSkills, this.self?.inventory]);
    if (signature === this.signature) return;
    this.signature = signature;
    for (const [index, cell] of this.buttons.entries()) {
      const entry = this.bindings[index], def = entry && this.definition(entry);
      const count = entry?.kind === 'item' ? this.self?.inventory?.[entry.id] ?? 0 : null;
      cell.art.replaceChildren(...(def ? [entry.kind === 'skill' ? skillArt(def) : itemArt(entry.id, def.slot, def.icon)] : []));
      cell.button.disabled = !def || count === 0 || (entry.kind === 'skill' && !this.self?.learnedSkills?.[entry.id]);
      cell.button.title = def ? `${def.name} · ${index + 2}` : `Пустая ячейка · ${index + 2}`;
      cell.button.setAttribute('aria-label', cell.button.title);
      cell.quantity.textContent = count ?? '';
    }
  }

  frame(now) {
    for (const [index, cell] of this.buttons.entries()) {
      const entry = this.bindings[index], end = entry?.kind === 'skill' && this.ends.get(entry.id);
      const remaining = end ? Math.max(0, end - now) : 0;
      if (!remaining && !cell.seconds.textContent) continue;
      cell.shade.style.height = remaining ? Math.min(100, 100 * remaining / this.content.skills[entry.id].cooldownMs) + '%' : '0%';
      const text = remaining ? String(Math.ceil(remaining / 1000)) : '';
      if (text !== cell.seconds.textContent) cell.seconds.textContent = text;
    }
  }

  async use(slot) {
    if (!this.canUse()) return;
    if (slot === 1) return this.attack();
    const entry = this.bindings[slot - 2];
    if (!entry || this.buttons[slot - 2].button.disabled || this.pending || (entry.kind === 'skill' &&
        (this.ends.get(entry.id) ?? 0) > performance.now())) return;
    this.pending = true;
    try {
      await this.command(entry.kind === 'skill' ? { type: 'use_skill', skillId: entry.id, targetId: this.getTarget() }
        : { type: 'consume', item: entry.id });
      await this.refresh();
    } catch (error) {
      if (error.status !== 401) this.message(error.status === 400 ? error.message : 'Действие не подтверждено сервером.');
    } finally { this.pending = false; }
  }
}
