import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createAuth } from '../../server/auth.mjs';
import { createPlatformGame } from '../../server/game.mjs';
import { PostgresStore } from '../core/postgres-store.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

test('platform cookies bind characters, persist through restart and enforce account restrictions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role lms_backend;');
  await db.exec(await fs.readFile(new URL('../../server/auth-schema.sql', import.meta.url), 'utf8'));
  await db.exec(await fs.readFile(new URL('../../server/game-schema.sql', import.meta.url), 'utf8'));
  await db.exec("create table public.account_roles(user_id text primary key, role text not null); insert into public.account_roles values('player-a','admin')");
  const pool = { query: (...args) => db.query(...args) };
  const publicURL = 'https://college.example.test';
  const auth = createAuth({ pool, secret: Buffer.alloc(32, 2).toString('base64'), publicURL });
  for (const id of ['player-a', 'player-b']) {
    await db.query('insert into app_auth.users(id,email,display_name,password) values($1,$2,$1,$3)', [id, id + '@example.test', '{}']);
    await db.query("insert into app_auth.sessions(token_hash,user_id,expires_at,persistent) values($1,$2,now()+interval '1 day',true)", [createHash('sha256').update(id).digest('hex'), id]);
  }
  let game = await createPlatformGame({ pool, auth, publicURL });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  let origin = `http://127.0.0.1:${game.server.address().port}`;
  const call = (path, { user, token, body, requestOrigin = publicURL, method = body !== undefined ? 'POST' : 'GET' } = {}) => fetch(origin + '/secret-world' + path, {
    method, headers: { Origin: requestOrigin, ...(user ? { Cookie: `__Host-lms_session=${user}` } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  try {
    assert.equal((await call('/session', { body: {} })).status, 401);
    assert.equal((await call('/world-map')).status, 401);
    assert.equal((await call('/session', { user: 'player-a', body: {}, requestOrigin: 'https://evil.test' })).status, 403);
    const a = await (await call('/session', { user: 'player-a', body: { id: 'player-b' } })).json();
    const b = await (await call('/session', { user: 'player-b', body: {} })).json();
    assert.equal(a.id, 'player-a', 'Client-supplied user ID is ignored');
    const state = await (await call('/state', { user: 'player-a', token: a.token })).json();
    assert.equal(state.players[0].id, 'player-b');
    assert.deepEqual(state.self.adminMovement, { fly: false, speed: 1 });
    assert.equal(b.snapshot.self.adminMovement, undefined);
    const settings = { type: 'admin_movement', fly: true, speed: 4 };
    assert.equal((await call('/command', { user: 'player-b', token: b.token, body: settings })).status, 403);
    assert.equal((await call('/command', { user: 'player-a', token: a.token, body: { ...settings, speed: 99 } })).status, 400);
    assert.equal((await call('/command', { user: 'player-a', token: a.token, body: settings })).status, 200);
    const player = game.world.players.get(a.id), startY = player.y;
    await call('/command', { user: 'player-a', token: a.token, body: { type: 'move', x: 0, z: 0, y: 1 } });
    game.world.tick(.05);
    assert.ok(player.y > startY);
    assert.equal(game.world.snapshot(a.id).self.moveSpeed, 24);
    assert.equal(game.world.snapshot(b.id).players[0].flying, true);
    assert.equal(game.world.character(a.id).adminMovement, undefined);
    await db.query("update public.account_roles set role='student' where user_id=$1", [a.id]);
    const revoked = await (await call('/state', { user: 'player-a', token: a.token })).json();
    assert.equal(revoked.self.adminMovement, undefined);
    assert.equal(revoked.self.flying, undefined);
    assert.equal(revoked.self.moveSpeed, 6);
    assert.equal((await call('/command', { user: 'player-a', token: a.token, body: { type: 'name', name: 'Хранитель' } })).status, 200);
    game.world.players.get('player-a').xp = 90;
    assert.equal((await call('/leave', { user: 'player-a', token: a.token, body: {} })).status, 200);
    const again = await (await call('/session', { user: 'player-a', body: {} })).json();
    assert.equal(again.snapshot.self.xp, 90);
    assert.equal(again.snapshot.self.name, 'Хранитель');
    assert.equal((await call('/command', { user: 'player-b', token: again.token, body: { type: 'move', x: 1, z: 0 } })).status, 401, 'A bearer token alone cannot impersonate another account');
    // Platform logout removes its cookie-backed session in the real auth DB.
    await db.query('delete from app_auth.sessions where user_id=$1', ['player-b']);
    assert.equal((await call('/state', { user: 'player-b', token: b.token })).status, 401);
    await game.close(); game = null;
    await db.exec(await fs.readFile(new URL('../../server/level-editor-schema.sql', import.meta.url), 'utf8'));
    const spawn = { id: '81111111-0000-4000-8000-111111111111', type: 'mossSlime', x: 12, z: 3 };
    await db.query("insert into app_level_editor.levels (name, revision, content, updated_by) values ('@live', 3, $1, 'admin')",
      [JSON.stringify({ ...defaultWorld, spawns: [spawn] })]);
    game = await createPlatformGame({ pool, auth, publicURL });
    await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${game.server.address().port}`;
    const restored = await (await call('/session', { user: 'player-a', body: {} })).json();
    assert.equal(restored.snapshot.self.xp, 90);
    assert.equal(restored.snapshot.self.name, 'Хранитель');
    assert.equal(restored.snapshot.mapRevision, 3);
    assert.ok(restored.snapshot.monsters.some(({ id }) => id === spawn.id));
    const map = await (await call('/world-map', { user: 'player-a' })).json();
    assert.equal(map.revision, 3);
    assert.equal(Object.hasOwn(map.level, 'spawns'), false);
    await db.query('update app_auth.users set disabled=true where id=$1', ['player-a']);
    assert.equal((await call('/state', { user: 'player-a', token: restored.token })).status, 401);
    await db.query('update app_auth.users set disabled=false,needs_roster_birth_check=true where id=$1', ['player-a']);
    assert.equal((await call('/session', { user: 'player-a', body: {} })).status, 401);
    assert.equal((await db.query("select has_table_privilege('anon','app_game.characters','select') allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_table_privilege('authenticated','app_game.characters','select') allowed")).rows[0].allowed, false);
    // Saved snapshots do not resurrect deleted platform accounts.
    const saves = await new PostgresStore(pool).load();
    await game.close(); game = null;
    await db.query('delete from app_auth.users where id=$1', ['player-a']);
    await new PostgresStore(pool).save(saves);
    assert.equal((await db.query('select count(*)::int n from app_game.characters where user_id=$1', ['player-a'])).rows[0].n, 0);
  } finally { await game?.close(); }
});
