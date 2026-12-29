import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateCharacter } from './progression.mjs';

export class FileStore {
  constructor(filename) { this.filename = filename instanceof URL ? fileURLToPath(filename) : filename; this.queue = Promise.resolve(); }
  async load() {
    try {
      const data = JSON.parse(await fs.readFile(this.filename, 'utf8'));
      if (![1, 2].includes(data.version) || !Array.isArray(data.characters)) throw new Error('Unsupported save format');
      return data.characters.map(migrateCharacter);
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  save(characters) {
    const data = JSON.stringify({ version: 2, characters: characters.map(migrateCharacter) });
    const operation = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.filename), { recursive: true });
      await fs.writeFile(this.filename + '.tmp', data, { mode: 0o600 });
      await fs.rename(this.filename + '.tmp', this.filename);
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
