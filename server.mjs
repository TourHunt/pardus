// FilmCam laptop server: serves the app on localhost; the phone reaches it through `tailscale serve`.
// node server.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, 'app');
const PORT = +(process.argv[2] || 8775);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glsl': 'text/plain; charset=utf-8',
};

http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.join(APP, rel);
    if (!file.startsWith(APP + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('not found'); return; }
    let body = fs.readFileSync(file);
    if (rel === 'sw.js') body = Buffer.from(body.toString('utf8').replace('__VERSION__', String(fs.statSync(path.join(APP, 'index.html')).mtimeMs | 0) + '-' + newestMtime()));
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': rel === 'sw.js' ? 'no-store' : 'no-cache', 'content-length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (e) { res.writeHead(500).end('error'); }
}).listen(PORT, '127.0.0.1', () => console.log(`FilmCam server on http://127.0.0.1:${PORT}`));

function newestMtime() {
  let m = 0;
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else m = Math.max(m, fs.statSync(p).mtimeMs); } };
  walk(APP);
  return Math.round(m);
}
