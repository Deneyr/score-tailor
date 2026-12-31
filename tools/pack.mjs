// Prépare dist/ pour un hébergement : le nom des fichiers contient leur empreinte, pour que le navigateur ne garde pas une ancienne version.
import { cpSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('..', import.meta.url), dist = new URL('dist/', root); rmSync(dist, { recursive: true, force: true }); cpSync(new URL('app/', root), new URL('app/', dist), { recursive: true });
let html = readFileSync(new URL('index.html', root), 'utf8');
for (const n of ['app.css', 'demos.js', 'loudness.js', 'engine.js', 'i18n.js', 'app.js']) { const f = 'app/' + n, h = createHash('sha256').update(readFileSync(new URL(f, dist))).digest('hex').slice(0, 8), g = f.replace(/\.(\w+)$/, `-${h}.$1`); renameSync(new URL(f, dist), new URL(g, dist)); html = html.replace(`"${f}"`, `"${g}"`); }
writeFileSync(new URL('index.html', dist), html); for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) cpSync(new URL(f, root), new URL(f, dist)); console.log('dist/ est prêt');
