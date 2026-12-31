// Apprend la « grammaire mélodique » (coût de chaque intervalle selon le précédent) et la réécrit dans app/engine.js.
// npm run train   (préparer d'abord .corpus/ avec tools/corpus.py)
// Attention : change les développements et variantes, donc les empreintes (npm run golden).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const root = new URL('..', import.meta.url), index = new URL('.corpus/index.json', root); if (!existsSync(index)) { console.error('Corpus absent : lancer python3 tools/corpus.py'); process.exit(1); }
createRequire(import.meta.url)('../app/engine.js'); const E = globalThis.Engine, K = 7, W = 2 * K + 1, cl = v => Math.max(-K, Math.min(K, v)) + K;
const C = [0, 1].map(() => Array.from({ length: W + 1 }, () => Array(W).fill(.4))); let n = 0, i = -1;
for (const o of JSON.parse(readFileSync(index, 'utf8'))) {
  if (o.kind === 'instr') continue; if (++i % 2) continue; // un morceau sur deux reste de côté pour vérifier
  try { const b = readFileSync(new URL(o.f, root)), m = E.analyse2(E.parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), 'x')), l = E.topLine(m.tracks.filter(t => t.role === 'theme').sort((a, b) => b.mp - a.mp)[0].notes), g = l.map(x => E.degOf(x.p, m.key));
    for (let j = 1; j < l.length; j++) { if (l[j].t - l[j - 1].t - l[j - 1].d > 2) continue; const strong = Math.abs(l[j].t - Math.round(l[j].t)) < .05 ? 1 : 0; C[strong][j > 1 ? cl(g[j - 1] - g[j - 2]) : W][cl(g[j] - g[j - 1])]++; n++; } } catch { /* morceau illisible */ }
}
const T = C.map(M => M.map(r => { const s = r.reduce((a, b) => a + b, 0); return r.map(x => Math.round(-10 * Math.log(x / s))); })), f = new URL('app/engine.js', root), src = readFileSync(f, 'utf8'), out = src.replace(/^const GRAM = .*;$/m, `const GRAM = ${JSON.stringify(T)};`);
if (out === src) console.log('Aucun changement.'); else writeFileSync(f, out); console.log(n + ' enchaînements appris');
