import { levelName, validateLevel } from './LevelFormat.js';

export class Serializer {
  constructor(editor, guard) {
    this.editor = editor;
    this.guard = guard;
    this.reset();
  }

  reset() {
    this.name = '';
    this.revision = 0;
  }

  async api(path, options) {
    const response = await this.guard.request('/api/levels/' + path, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Сервер редактора недоступен.');
    return result;
  }

  async listLevels() {
    return (await this.api('list')).levels;
  }

  async openWorld() {
    const published = await this.api('world');
    await this.editor.refreshMissingPrefabs(published.level);
    await this.editor.installLevel(this.validate(published.level));
    this.reset();
    this.worldRevision = published.revision;
    return published;
  }

  async publishWorld() {
    this.editor.quests.requireApplied();
    const published = await this.api('publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: this.worldRevision, level: this.validate(this.editor.serialize()) }),
    });
    this.worldRevision = published.revision;
    return published;
  }

  validate(level) {
    return validateLevel(level, new Set(this.editor.assets.prefabs.keys()), new Set(this.editor.spawns.definitions.keys()), this.editor.npcs.catalog);
  }

  async saveLevelToServer(requestedName) {
    this.editor.quests.requireApplied();
    const name = levelName(requestedName);
    const level = this.validate(this.editor.serialize());
    const saved = await this.api('save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ levelName: name, revision: name === this.name ? this.revision : 0, level }),
    });
    this.name = saved.name;
    this.revision = saved.revision;
    return saved;
  }

  async loadLevelFromServer(requestedName) {
    const name = levelName(requestedName);
    const saved = await this.api('load?' + new URLSearchParams({ levelName: name }));
    await this.editor.refreshMissingPrefabs(saved.level);
    const level = this.validate(saved.level);
    await this.editor.installLevel(level);
    this.name = saved.name;
    this.revision = saved.revision;
    return saved;
  }
}
