// One authoritative game process. Only validated character state is stored here.
import { migrateCharacter } from './progression.mjs';
export class PostgresStore {
  constructor(pool, { economy = false } = {}) { this.pool = pool; this.economy = economy; this.queue = Promise.resolve(); this.lastSave = null; }
  async load() {
    const columns = this.economy ? ', profession, profession_level, bag_slots' : '';
    const { rows } = await this.pool.query(`select user_id, version, data${columns} from app_game.characters order by user_id`);
    return rows.map(row => {
      if (![1, 2].includes(row.version) || row.data?.id !== row.user_id || (row.data.schemaVersion ?? 1) !== row.version) throw new Error('Unsupported or invalid game save');
      const character = migrateCharacter(row.data);
      if (this.economy) Object.assign(character, { profession: row.profession, professionLevel: row.profession_level, bagSlots: row.bag_slots });
      return character;
    });
  }
  save(characters) {
    const serialized = JSON.stringify(characters.map(migrateCharacter));
    return this.enqueue(async () => {
      if (this.pendingCommit) throw new Error('Pending economy commit must be verified before saving');
      if (serialized === this.lastSave) return;
      await this.writeCharacters(this.pool, serialized);
      this.lastSave = serialized;
    });
  }
  enqueue(work) {
    const operation = this.queue.then(work);
    this.queue = operation.catch(() => {});
    return operation;
  }
  writeCharacters(db, serialized) {
    const columns = this.economy ? ', profession, profession_level, bag_slots' : '';
    const values = this.economy ? ', value->>\'profession\', coalesce((value->>\'professionLevel\')::integer,1), coalesce((value->>\'bagSlots\')::integer,16)' : '';
    const update = this.economy ? ', profession=excluded.profession, profession_level=excluded.profession_level, bag_slots=excluded.bag_slots' : '';
    // pending_gold is only changed by the market transaction and the claim on login.
    return db.query(`insert into app_game.characters(user_id, version, data${columns})
      select value->>'id', 2, value${values} from jsonb_array_elements($1::jsonb) value
      join app_auth.users u on u.id=value->>'id'
      on conflict(user_id) do update set version=excluded.version, data=excluded.data, updated_at=now()${update}`, [serialized]);
  }
  async confirmPendingCommit() {
    const pending = this.pendingCommit;
    if (!pending) return false;
    const committed = await pending.verify(this.pool);
    if (committed) pending.apply();
    this.pendingCommit = null;
    return committed;
  }
  recoverPendingCommit() { return this.enqueue(() => this.confirmPendingCommit()); }
  transaction(work, confirmCommit) {
    return this.enqueue(async () => {
      if (!this.economy) throw new Error('Экономика PostgreSQL недоступна.');
      if (this.pendingCommit) throw new Error('Pending economy commit must be verified before writing');
      this.lastSave = null;
      // PGlite provides its own transaction client. pg uses one pinned connection.
      if (typeof this.pool.transaction === 'function') return this.pool.transaction(work);
      const connection = await this.pool.connect();
      let result, committing = false, lostCommit;
      try {
        await connection.query('begin');
        result = await work(connection);
        committing = true;
        await connection.query('commit');
        return result;
      } catch (error) {
        if (!committing || !confirmCommit) {
          await connection.query('rollback').catch(() => {});
          throw error;
        }
        // A dropped connection can hide a successful COMMIT. Verify its durable
        // marker before the simulation or autosave can overwrite the result.
        lostCommit = error;
        this.pendingCommit = confirmCommit(result);
      } finally { connection.release(lostCommit); }
      if (await this.confirmPendingCommit()) return result;
      throw lostCommit;
    });
  }
}
