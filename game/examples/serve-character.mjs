import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const files = new Map([
  ['/', ['wow-character.html', 'text/html; charset=utf-8']],
  ['/wow-character.mjs', ['../client/wow-character.mjs', 'text/javascript; charset=utf-8']],
  ['/vendor/three.module.js', ['../node_modules/three/build/three.module.js', 'text/javascript; charset=utf-8']],
  ['/vendor/three.core.js', ['../node_modules/three/build/three.core.js', 'text/javascript; charset=utf-8']],
]);

export function createCharacterPreviewServer() {
  return http.createServer(async (req, res) => {
    const asset = files.get(new URL(req.url, 'http://localhost').pathname);
    if (!asset || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404).end(); return; }
    try {
      const data = await readFile(new URL(asset[0], import.meta.url));
      res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch { res.writeHead(503).end('Install the game Three.js dependency first.'); }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.CHARACTER_PORT || 8092);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Invalid CHARACTER_PORT');
  createCharacterPreviewServer().listen(port, '127.0.0.1', () => console.log(`Warrior preview: http://127.0.0.1:${port}/`));
}
