import { createGameServer } from '../game/server.mjs';
import { PostgresStore } from '../game/core/postgres-store.mjs';
import { gameplayPrefabs, importedModelPath, loadPublishedMap, readPrefabManifest, readWorldModel } from './world-map.mjs';

export async function createPlatformGame({ pool, auth, publicURL }) {
  // Recheck the real HttpOnly LMS cookie on EVERY protected game request.
  // Account disablement, review restrictions and platform logout revoke access.
  const identify = async req => {
    const identity = await auth.streamIdentity(new Request(new URL(req.url, publicURL), {
      headers: { cookie: req.headers.cookie || '' },
    }));
    if (!identity) return null;
    try {
      const { rows } = await pool.query('select role from public.account_roles where user_id=$1', [identity.uid]);
      return { ...identity, canAdminMove: rows.some(({ role }) => role === 'admin') };
    } catch (error) {
      if (error.code !== '42P01') throw error;
      return identity;
    }
  };
  const manifest = await readPrefabManifest(pool);
  const { rows: [schema] } = await pool.query("select to_regclass('app_game.economy_operations') is not null as enabled");
  let initialMap;
  try { initialMap = await loadPublishedMap(pool, manifest); }
  catch (error) { if (error.code !== '42P01') throw error; }
  return createGameServer({
    store: new PostgresStore(pool, { economy: schema.enabled }), economy: schema.enabled ? {} : null, identify, authorize: identify,
    initialMap, resolvePrefabs: level => gameplayPrefabs(level, manifest), async readWorldModel(path) {
      return { body: await readWorldModel(pool, path), type: importedModelPath.test(path) ? 'model/gltf-binary' : manifest.assets.get(path)[1] };
    },
    publicURL, basePath: '/secret-world', development: false, liveWorld: {},
  });
}
