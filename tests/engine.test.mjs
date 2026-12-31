import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { E, DEMOS, raw, state, NOW } from './engine.mjs';
import { prints, FILE } from './golden.mjs';
const each = (name, f) => test(name, async t => { for (const d of DEMOS) await t.test(d.name, () => f(d, E.analyse2(raw(d)))); });
const reread = a => { const u = E.writeMidi(a); return E.parseMidi(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength), 'x'); };
const count = ts => ts.reduce((n, t) => n + t.notes.length, 0);

test('les arrangements enregistrés ressortent à l’identique', () => {
  const want = JSON.parse(readFileSync(FILE, 'utf8')), got = prints();
  assert.deepEqual(Object.keys(want).filter(k => want[k] !== got[k]), [], 'voir « Compatibilité » dans CLAUDE.md');
});

test('tonalité et découpage des exemples', () => {
  const want = { Legend: 'Em', testDrac: 'Cm', ouverture: 'Em', lullaby: 'Em', rise_of_machine: 'Em', Szadek_theme: 'Em', Garden: 'Gm', orgue: 'Gm', 'A noble thief': 'Dm', 'Boug Andine': 'Am', 'route 1': 'G', Town: 'Dm' }, got = {}, cut = {};
  for (const d of DEMOS) { const m = E.analyse2(raw(d)); got[d.name] = E.NN[m.key.t] + (m.key.minor ? 'm' : ''); cut[d.name] = m.blocks.map(b => b.s + '+' + b.len).join(' '); }
  assert.deepEqual(got, want); assert.equal(cut.Town, '0+8 8+4 12+8'); assert.equal(cut['route 1'], '1+8 9+4 13+4 17+5'); assert.equal(cut['A noble thief'], '0+8');
});

each('chaque forme produit un MIDI valide', (d, m) => {
  for (const type of Object.keys(E.FORMS)) {
    const a = E.build(m, state(m, { type, tags: d.tags, ...NOW }));
    for (const t of a.tracks) for (const n of t.notes) assert.ok(n.t >= 0 && n.d > 0 && Number.isInteger(n.p) && n.p >= 0 && n.p < 128 && Number.isInteger(n.v) && n.v > 0 && n.v < 128 && n.t + n.d <= a.len + .1, `${type} ${t.id} ${JSON.stringify(n)}`);
    assert.equal(a.fric, 0, 'aucune note ajoutée ne grince'); const x = E.exportOf(a, type === 'loop'); assert.equal(count(reread(x).tracks), count(x.tracks), 'relecture du fichier exporté');
  }
});

each('chaque carte d’ambiance fonctionne', (d, m) => {
  const all = Object.keys(E.TAGS), i = DEMOS.findIndex(x => x.name === d.name);
  for (const k of all.filter((_, j) => j % DEMOS.length === i)) { const a = E.build(m, state(m, { type: 'short', tags: { [k]: 1 }, ...NOW })); assert.ok(count(a.tracks) > 20, k); assert.equal(a.fric, 0, k); }
});

each('le motif d’origine n’est jamais modifié', (d, m) => {
  const a = E.build(m, state(m, { type: 'full', params: { hum: 0 }, ...NOW }));
  for (const s of a.sections.filter(s => s.kind === 'theme')) { const p = E.partsOf(m, s.b).theme, got = new Set(a.tracks.filter(t => t.src).flatMap(t => t.notes.map(n => n.p + ':' + Math.round((n.t - s.t0) * 4)))); const lost = p.filter(n => !got.has(n.p + ':' + Math.round(n.t * 4))); assert.ok(lost.length <= p.length * .1, `${lost.length} notes perdues sur ${p.length}`); }
});

each('les niveaux du jeu restent superposables', (d, m) => {
  const g = E.game(m, state(m, { tags: d.tags, ...NOW })); assert.ok(g.same, 'mêmes accords à chaque niveau');
  for (const t of g.tracks) for (const n of t.notes) assert.ok(n.t + n.d <= g.len + 1e-6, 'rien ne dépasse de la boucle');
  const [a, b, c] = [1, 2, 3].map(l => count(E.stateOf(g, l).tracks)); assert.ok(a <= b && b <= c); const L = E.links(m, state(m, { tags: d.tags, ...NOW }), g); assert.deepEqual(Object.keys(L), ['rise', 'fall', 'end']);
});

test('les six idées de variante varient vraiment, sans perdre le motif', () => {
  for (const d of DEMOS) { const m = E.analyse2(raw(d)); for (const k of Object.keys(E.IDEAS)) { const st = state(m, { params: { hum: 0 }, ...NOW }), v = st.form.find(s => s.kind === 'variation'); v.vt = k; const s = E.build(m, st).sections.find(s => s.kind === 'variation'), line = E.topLine(E.partsOf(m, s.b).theme); if (line.length < 4) continue; const x = E.alike(line, E.topLine(s.mel)); assert.ok(x > .1 && x < 1.001, `${d.name}, ${k} : ${x.toFixed(2)}`); } }
});

test('liens entre morceaux : seul Szadek / lullaby', () => {
  const M = DEMOS.map(d => [d.name, E.analyse2(raw(d))]), found = new Set();
  for (const [a, x] of M) for (const [b, y] of M) if (a !== b && x.blocks.some((_, i) => E.kinship(x, i, y).length)) found.add([a, b].sort().join(' / '));
  assert.deepEqual([...found], ['Szadek_theme / lullaby']);
});

test('un thème invité s’adapte à la tonalité', () => {
  const from = E.analyse2(raw(DEMOS.find(d => d.name === 'route 1'))), g = E.motif(from, E.mainOf(from)); assert.equal(g.key.minor, false);
  const sc = [0, 2, 3, 5, 7, 8, 10], z = E.tune(g, { t: 2, minor: true }); assert.ok(z.n.filter(n => sc.includes((n.p - 2 + 120) % 12)).length >= z.n.length * .9);
});

test('décrire une scène en français', () => {
  const r = E.readText('une forêt triste sans combat, très lent'); assert.deepEqual(Object.keys(r.tags).sort(), ['foret', 'triste']); assert.equal(r.tempo, -1);
  assert.ok(E.readText('mégalopole futuriste').tags.megalopole);
});
