import { LIMITS, defaultNpcPlacements } from './LevelFormat.js';
import { SpawnSystem } from './SpawnSystem.js';

const $ = id => document.getElementById(id);

export class NpcPlacement extends SpawnSystem {
  constructor(scene, catalog, changed) {
    super(scene, new Map(catalog.templates.map(template => [template.id, {
      ...template, color: template.role === 'quest' ? '#efb340' : '#62baa3',
    }])));
    this.catalog = catalog;
    this.changed = changed;
    this.panel = $('npc-tool');
    this.template = $('npc-template');
    this.list = $('npc-selection');
    this.options = $('npc-options');
    this.move = $('npc-move');
    this.remove = $('npc-remove');
    this.template.replaceChildren(...catalog.templates.map(entry => new Option(
      entry.name + (entry.role === 'quest' ? ' · Квестодатель' : ' · Торговец'), entry.id)));
    this.list.addEventListener('change', () => this.choose(this.list.value));
    this.move.addEventListener('click', () => {
      this.moving = !this.moving;
      this.move.textContent = this.moving ? 'Отменить перенос' : 'Переместить';
      $('npc-status').textContent = this.moving ? 'Щёлкните по месту назначения на карте.' : '';
    });
    this.remove.addEventListener('click', () => this.removeCurrent());
    this.customQuests = [];
  }

  install(level, terrain) {
    this.load((level.npcs ?? defaultNpcPlacements(this.catalog.templates))
      .map(point => ({ ...point, type: point.template })), terrain);
    this.refreshPanel();
  }

  toggle(visible) {
    this.root.visible = visible;
    this.panel.hidden = !visible;
    this.choose(null);
  }

  choose(id) {
    this.select(id);
    this.moving = false;
    this.refreshPanel();
  }

  atPointer(ray, position, terrain) {
    if (this.moving && position) {
      const id = this.selected;
      if (this.relocate(id, position, terrain)) {
        this.choose(id);
        this.changed();
      }
    } else if (!this.moving) {
      const id = this.pick(ray);
      if (id) this.choose(id);
      else if (position) {
        if (this.points.size >= LIMITS.npcs) throw new Error('Достигнут лимит NPC.');
        const definition = this.definitions.get(this.template.value);
        const { x, z } = position;
        const settings = defaultNpcPlacements([definition])[0];
        this.choose(this.add({ ...settings, id: crypto.randomUUID(), type: definition.id, x, z }, terrain));
        this.changed();
      }
    }
  }

  removeCurrent() {
    if (!this.removeSelected()) return;
    this.choose(null);
    this.changed();
  }

  setQuests(quests) {
    this.customQuests = quests.map(({ id, title }) => ({ id, name: title }));
    const allowed = new Set([...this.catalog.quests, ...this.customQuests].map(({ id }) => id));
    for (const point of this.points.values()) {
      if (point.quests) point.quests = point.quests.filter(id => allowed.has(id));
    }
    this.refreshPanel();
  }

  refreshPanel() {
    this.list.replaceChildren(new Option('Выберите NPC', ''), ...[...this.points.values()].map(point =>
      new Option(`${this.definitions.get(point.type).name} · ${point.x.toFixed(1)}, ${point.z.toFixed(1)}`, point.id)));
    const point = this.points.get(this.selected);
    this.list.value = point?.id ?? '';
    this.move.disabled = this.remove.disabled = !point;
    this.move.textContent = 'Переместить';
    $('npc-status').textContent = '';
    this.options.hidden = !point;
    this.options.replaceChildren();
    if (!point) return;
    const quest = this.definitions.get(point.type).role === 'quest';
    const field = quest ? 'quests' : 'stock';
    const legend = document.createElement('legend');
    legend.textContent = quest ? 'Задания' : 'Товары';
    this.options.append(legend);
    const choices = quest ? [...this.catalog.quests, ...this.customQuests] : this.catalog.items.filter(item => item.buyable);
    for (const { id, name } of choices) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = point[field].includes(id);
      box.value = id;
      box.addEventListener('change', () => {
        point[field] = [...this.options.querySelectorAll('input:checked')].map(input => input.value);
        this.changed();
      });
      label.append(box, document.createTextNode(name));
      this.options.append(label);
    }
  }

  serialize() {
    return [...this.points.values()].map(({ id, type, x, z, quests, stock }) => ({
      id, template: type, x, z, ...(quests ? { quests: [...quests] } : { stock: [...stock] }),
    }));
  }
}
