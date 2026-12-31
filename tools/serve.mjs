// Petit serveur local sans dépendance : npm start [-- port]
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const base = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
export function serve(port = 8080) {
  const s = createServer((q, r) => {
    let p; try { p = normalize(join(base, decodeURIComponent(new URL(q.url, 'http://x').pathname))); if (p !== base && !p.startsWith(base + sep) || p.slice(base.length).includes(sep + '.')) throw 0; if (statSync(p).isDirectory()) p = join(p, 'index.html'); statSync(p); } catch { r.writeHead(404).end('Introuvable'); return; }
    r.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-cache' }); createReadStream(p).pipe(r);
  });
  return new Promise((ok, ko) => s.once('error', ko).listen(port, '127.0.0.1', () => ok(s)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const s = await serve(+process.argv[2] || 8080); console.log(`Score-Tailor : http://localhost:${s.address().port}`); }
