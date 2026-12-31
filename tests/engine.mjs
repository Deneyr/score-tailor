// Charge le moteur tel que la page le fait, et les morceaux d'exemple
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url), root = new URL('..', import.meta.url);
require('../app/loudness.js'); require('../app/engine.js');
export const E = globalThis.Engine;
export const DEMOS = JSON.parse(readFileSync(new URL('examples/demos.json', root), 'utf8'));
export const raw = d => { const b = readFileSync(new URL('examples/' + d.file, root)); return E.parseMidi(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), d.name); };
export const NOW = { flow: 60, mx: { on: 1, lead: 60, clar: 40 }, ip: { evo: 60, apo: 70, exp: 60, phr: 1 } };
/** Un état d'arrangement comme en crée la page pour un nouveau morceau. */
export function state(m, { tags = { mystere: 1 }, type = 'full', seed = 1, params = {}, ...rest } = {}) {
  const mix = E.mixOf(tags), form = E.makeForm(m, type, 0); form.forEach((s, i) => { s.id = 's' + i; s.seed = seed; });
  return E.migrate(m, { av: 2, rg: 3, tags, mix, arc: 'open', type, mod: 0, form, layers: E.initLayers(m, mix), cells: {}, fix: {}, params: { ...mix.p, fid: 80, hum: 25, aud: 30, air: 50, clean: 100, tempo: m.tempo, ...params }, ...rest });
}
