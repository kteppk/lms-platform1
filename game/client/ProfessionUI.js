import { openGameWindow } from './GameWindows.js';
import { button, economyDialog, economyItem, element, fold } from './EconomyUI.js';

export class ProfessionUI {
  constructor({ content, getState, command, refresh }) {
    Object.assign(this, { content, getState, command, refresh }, economyDialog('profession-dialog', 'Ремесло'));
    this.filter = element('input');
    this.filter.type = 'search'; this.filter.placeholder = 'Поиск по рецептам'; this.filter.setAttribute('aria-label', 'Поиск по рецептам');
    this.filter.addEventListener('input', () => this.render());
    this.summary = element('div', undefined, 'profession-summary');
    this.recipes = element('div', undefined, 'economy-list');
    this.body.append(this.summary, this.filter, this.recipes);
  }

  get open() { return this.dialog.open; }
  close() { if (this.open) this.dialog.close(); }
  show() {
    if (this.open) return;
    this.status.textContent = ''; this.signature = null;
    openGameWindow(this.dialog); this.render();
  }

  async act(type, payload) {
    const npcId = this.getState()?.economy?.serviceIds.craft;
    if (!npcId || this.busy) return;
    this.busy = true; this.status.textContent = ''; this.render();
    try { await this.command({ type, npcId, ...payload }); await this.refresh(); }
    catch (error) { this.status.textContent = error.message; }
    finally { this.busy = false; this.render(); }
  }

  render() {
    const state = this.getState();
    if (!this.open || !state?.economy) return;
    const { self, economy } = state, { professions, recipes, items } = this.content;
    const query = fold(this.filter.value), nearby = Boolean(economy.serviceIds.craft);
    const job = self.craftJob;
    const seconds = job ? Math.max(0, Math.ceil((job.readyAt - economy.serverTime) / 1000)) : 0;
    const signature = JSON.stringify([self.profession, self.professionLevel, self.gold, self.inventory, query, nearby, this.busy, job, seconds]);
    if (signature === this.signature) return;
    this.signature = signature;
    const title = professions[self.profession]?.name ?? 'Выберите профессию';
    const summary = element('strong', self.profession ? `${title} · ${self.professionLevel}/100` : title);
    const actions = element('div', undefined, 'economy-actions');
    for (const [id, profession] of Object.entries(professions)) {
      if (id === self.profession) continue;
      const cost = self.profession ? this.content.economy.resetPrice : 0;
      actions.append(button(`${profession.icon} ${profession.name}${cost ? ` · сменить за ${cost} зол.` : ''}`,
        () => {
          if (!cost || window.confirm(`Сменить профессию за ${cost} зол.? Навык начнётся с 1.`)) void this.act('choose_profession', { professionId: id });
        }, !nearby || Boolean(job) || this.busy || self.gold < cost));
    }
    this.summary.replaceChildren(summary, actions);
    if (!nearby) this.summary.append(element('small', 'Для изучения и изготовления подойдите к мастеру.'));
    if (job) this.summary.append(element('small', seconds ? `Изготовление · ${seconds} с` : 'Результат ожидает свободного места в рюкзаке.'));
    this.filter.hidden = !self.profession;
    const rows = [];
    for (const recipe of recipes) {
      if (recipe.profession !== self.profession || !fold(items[recipe.resultItemId].name).includes(query)) continue;
      const learned = recipe.requiredSkillLevel <= self.professionLevel;
      const ready = recipe.ingredients.every(({ itemId, count }) => (self.inventory[itemId] ?? 0) >= count);
      const row = element('article', undefined, 'economy-row');
      const copy = element('div', undefined, 'economy-copy');
      copy.append(element('strong', items[recipe.resultItemId].name),
        element('small', `Навык ${recipe.requiredSkillLevel} · ${recipe.craftTimeMs / 1000} с`));
      const ingredients = element('ul', undefined, 'recipe-ingredients');
      for (const { itemId, count } of recipe.ingredients) {
        const have = self.inventory[itemId] ?? 0;
        ingredients.append(element('li', `${items[itemId].name} ${have}/${count}`, have >= count ? 'enough' : 'missing'));
      }
      copy.append(ingredients);
      row.append(economyItem(this.details, this.content, recipe.resultItemId, recipe.resultCount), copy,
        button(learned ? 'Создать' : 'Закрыто', () => this.act('craft_item', { recipeId: recipe.id }), !learned || !ready || !nearby || Boolean(job) || this.busy));
      rows.push(row);
    }
    if (self.profession && !rows.length) rows.push(element('p', 'Рецепты не найдены.'));
    this.recipes.replaceChildren(...rows);
  }
}
