import { openGameWindow } from './GameWindows.js';
import { describeSkill, earlierBranchPoints, skillGate } from '../shared/Skills.js';
import { renderDetails } from './inventory.mjs';
import { skillArt } from './ActionBarUI.js';

const $ = id => document.getElementById(id);
function element(tag, classes, value) {
  const node = document.createElement(tag);
  node.className = classes;
  if (value !== undefined) node.textContent = value;
  return node;
}

export class SkillTreeUI {
  constructor({ content, getState, canOpen, command, refresh, bindSkill }) {
    Object.assign(this, { content, getState, canOpen, command, refresh, bindSkill });
    this.dialog = $('skill-dialog');
    this.details = $('skill-details');
    this.buttons = new Map();
    this.branchCounts = new Map();
    this.build();
    $('skill-toggle').addEventListener('click', () => this.toggle());
    $('skill-close').addEventListener('click', () => this.close());
    this.dialog.addEventListener('close', () => {
      if (this.open) return;
      if (this.preview) this.buttons.get(this.preview).button.removeAttribute('aria-describedby');
      this.preview = null;
      this.pinned = false;
      $('world').focus({ preventScroll: true });
    });
    window.addEventListener('keydown', event => {
      if (event.code !== 'KeyK' || event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
          event.target.closest?.('input,textarea,[contenteditable]') || (!this.open && !this.canOpen())) return;
      event.preventDefault();
      this.toggle();
    });
  }

  get open() { return this.dialog.open; }
  close() { if (this.open) this.dialog.close(); }

  toggle() {
    if (this.open) { this.close(); return; }
    if (!this.canOpen()) return;
    this.preview = null;
    this.pinned = false;
    this.signature = null;
    $('skill-feedback').textContent = '';
    openGameWindow(this.dialog);
    this.render(this.getState());
  }

  build() {
    const definitions = Object.values(this.content.skills);
    for (const [id, branch] of Object.entries(this.content.skillBranches)) {
      const card = element('section', 'talent-branch');
      card.dataset.branch = id;
      const head = element('header', 'talent-branch-heading');
      const emblem = element('span', 'talent-emblem', branch.icon);
      emblem.setAttribute('aria-hidden', 'true');
      const text = element('div', '');
      const count = element('p', 'talent-branch-points');
      text.append(element('h3', '', branch.name), count);
      head.append(emblem, text);
      this.branchCounts.set(id, count);
      card.append(head);
      for (const [tier, requirements] of Object.entries(this.content.skillTiers)) {
        const row = element('div', 'talent-tier');
        row.dataset.tier = tier;
        const requirement = element('span', 'talent-tier-level', `ур. ${requirements.level}`);
        row.append(requirement);
        for (const skill of definitions.filter(def => def.branch === id && def.tier === Number(tier))) {
          const button = element('button', 'talent-node');
          button.type = 'button';
          button.dataset.skill = skill.id;
          button.setAttribute('aria-label', skill.name);
          button.setAttribute('aria-controls', this.details.id);
          const rank = element('span', 'talent-rank', `0/${skill.maxRank}`);
          button.append(skillArt(skill), rank);
          button.addEventListener('pointerenter', event => { if (!this.pinned && event.pointerType !== 'touch') this.show(skill.id); });
          button.addEventListener('pointerleave', () => { if (!this.pinned && !button.matches(':focus-visible')) this.show(null); });
          button.addEventListener('focus', () => { if (!this.pinned) this.show(skill.id); });
          button.addEventListener('click', () => {
            this.pinned = true;
            $('skill-feedback').textContent = '';
            this.show(skill.id);
          });
          this.buttons.set(skill.id, { button, rank });
          row.append(button);
        }
        card.append(row);
      }
      $('skill-branches').append(card);
    }
  }

  show(id) {
    const self = this.getState()?.self;
    if (!self || !this.open) return;
    const previous = this.preview;
    this.preview = id;
    if (previous) this.buttons.get(previous).button.removeAttribute('aria-describedby');
    this.details.dataset.pinned = String(this.pinned);
    this.details.setAttribute('role', this.pinned ? 'region' : 'tooltip');
    const content = this.content, skill = content.skills[id];
    if (!skill) {
      renderDetails(this.details, { name: 'Эффекты таланта', description: 'Выберите иконку, чтобы увидеть ранги и условия изучения.' });
      return;
    }
    this.buttons.get(id).button.setAttribute('aria-describedby', this.details.id);
    const learned = self.learnedSkills ?? {}, rank = learned[id] ?? 0;
    const reason = skillGate(skill, learned, self.skillPoints ?? 0, self.stats.level, content);
    const color = skill.branch === 'blade' ? '#f5cb91' : '#97dfbc';
    const format = (title, value) => element('p', 'item-bonus', `${title} · ${describeSkill(skill, value, self.stats)}`);
    renderDetails(this.details, { name: skill.name, color,
      subtitle: `${content.skillBranches[skill.branch].name} · ${skill.type === 'active' ? 'Активный' : 'Пассивный'} · ${rank}/${skill.maxRank}` });
    if (rank) this.details.append(format('Сейчас', rank));
    if (rank < skill.maxRank) this.details.append(format(`Ранг ${rank + 1}`, rank + 1));
    if (skill.type === 'active') {
      const { cooldownMs, range, resourceCost } = skill;
      this.details.append(element('p', 'item-subtitle', [
        `${resourceCost} сил`, `${(cooldownMs / 1000).toLocaleString('ru-RU')} с`,
        range ? `до ${range.toLocaleString('ru-RU')} м` : 'на себя',
      ].join(' · ')));
    }
    if (reason) this.details.append(element('p', 'item-warning', reason));
    if (this.pinned && rank < skill.maxRank) {
      const learn = element('button', 'item-action', rank ? 'Повысить ранг' : 'Изучить');
      learn.type = 'button';
      learn.dataset.learn = id;
      learn.disabled = Boolean(reason || this.busy);
      learn.addEventListener('click', () => void this.learn(id, rank + 1));
      this.details.append(learn);
    }
    if (this.pinned && rank && skill.type === 'active') this.details.append(this.bindSkill(id));
  }

  async learn(skillId, rank) {
    if (this.busy) return;
    this.busy = true;
    this.show(this.preview);
    try {
      await this.command({ type: 'learn_skill', skillId, rank });
      await this.refresh();
      $('skill-feedback').textContent = `${this.content.skills[skillId].name} · ранг ${rank}`;
    } catch (error) {
      $('skill-feedback').textContent = error.status === 400 ? error.message : 'Изучение не подтверждено сервером.';
    } finally {
      this.busy = false;
      this.show(this.preview);
    }
  }

  render(snapshot) {
    if (!snapshot) return;
    const { self } = snapshot;
    const learned = self.learnedSkills ?? {};
    const points = self.skillPoints ?? 0;
    $('skill-point-badge').textContent = points ? String(points) : '';
    if (!this.open) return;
    const signature = JSON.stringify([learned, points, self.stats]);
    if (signature === this.signature) return;
    this.signature = signature;
    $('skill-points').textContent = String(points);
    for (const [id, { button, rank }] of this.buttons) {
      const skill = this.content.skills[id], learnedRank = learned[id] ?? 0;
      button.dataset.availability = !skillGate(skill, learned, points, self.stats.level, this.content) ? 'available' : learnedRank ? 'learned' : 'locked';
      rank.textContent = `${learnedRank}/${skill.maxRank}`;
    }
    for (const [id, count] of this.branchCounts) {
      const spent = earlierBranchPoints({ branch: id, tier: Infinity }, learned, this.content.skills);
      count.textContent = `Вложено ${spent} очк.`;
    }
    this.show(this.preview);
  }
}
