// Empreintes des arrangements : un arrangement enregistré doit ressortir à l'identique après une mise à jour du moteur.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { E, DEMOS, raw, state, NOW } from './engine.mjs';
export const FILE = new URL('golden.json', import.meta.url);
// chaque génération d'état que des utilisateurs peuvent avoir enregistrée
const ERAS = { 'analyse 0, nu': [0, {}], 'analyse 1, mixage et fluidité': [1, { flow: 60, mx: NOW.mx }], 'analyse 2, interprétation': [2, { ...NOW, ip: { evo: 60, apo: 70, exp: 60 } }], 'analyse 3, phrases': [3, NOW] };
const TAGS = [{ mystere: 1 }, { combat: 2, epique: 1 }, { tendre: 1, foret: 1 }, { futuriste: 1, arabe: 1 }];
export function prints() {
  const out = {};
  for (const [era, [rg, more]] of Object.entries(ERAS)) DEMOS.forEach((d, i) => ['full', 'enrich', 'loop', 'short', 'fil'].forEach((type, j) => {
    const m = E.analyse2(raw(d), undefined, rg), a = E.build(m, state(m, { type, tags: TAGS[(i + j) % TAGS.length], seed: 1 + i, rg, ...JSON.parse(JSON.stringify(more)) }));
    out[`${era} | ${d.name} | ${type}`] = createHash('sha256').update(Buffer.from(E.writeMidi(E.exportOf(a, type === 'loop')))).digest('hex').slice(0, 16);
  })); return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const now = prints(), old = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}, moved = Object.keys(now).filter(k => old[k] && old[k] !== now[k]);
  if (moved.length) console.log(`${moved.length} empreintes changent :\n  ` + moved.slice(0, 20).join('\n  '));
  writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n'); console.log(Object.keys(now).length + ' empreintes écrites dans tests/golden.json');
}
