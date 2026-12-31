// Parcours complet dans un vrai navigateur : npm run test:ui
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from '../../tools/serve.mjs';
const exe = process.env.CHROMIUM_PATH; let srv, br, url;
test.before(async () => { srv = await serve(0); url = `http://127.0.0.1:${srv.address().port}/`; br = await chromium.launch(exe ? { executablePath: exe } : {}); });
test.after(async () => { await br?.close(); srv?.close(); });
async function open(opt = {}) { const c = await br.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true, ...opt }), pg = await c.newPage(), bad = []; pg.setDefaultTimeout(8000); pg.on('pageerror', e => bad.push(String(e))); pg.on('request', r => { if (!r.url().startsWith(url) && !/^(blob|data):/.test(r.url())) bad.push('requête extérieure : ' + r.url()); }); pg.on('response', r => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) bad.push(r.status() + ' ' + r.url()); }); await pg.goto(url); await pg.waitForSelector('.pt'); return { pg, bad, done: async () => { assert.deepEqual(bad, []); await c.close(); } }; }
const names = pg => pg.locator('.pt[data-a=sec] b').allInnerTexts();

test('écoute, sans aucune requête extérieure', async () => { const { pg, done } = await open(); await pg.click('#play'); await pg.waitForFunction(() => /mesure [2-9]/.test(document.querySelector('#where').innerText), null, { timeout: 20000 }); await pg.click('#play'); await done(); });
test('cartes d’ambiance : chercher, ajouter', async () => { const { pg, done } = await open(); await pg.click('#side [data-a=cards]'); assert.ok(await pg.locator('.cd').count() > 100); await pg.fill('#cq', 'megalo'); await pg.click('[data-f=cdmegalopole]'); await pg.click('#main [data-a=cards]'); assert.match(await pg.innerText('#side'), /Mégalopole/); await done(); });
test('cartes d’ambiance pendant l’écoute : rien ne coupe, l’effet s’entend tout de suite', async () => {
  const { pg, done } = await open(); // l'état interne est privé : on ajoute une fenêtre de lecture, seulement pour ce test
  await pg.route('**/app.js', async r => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()).replace('let op=null,', 'window.__t=s=>eval(s);let op=null,') }); }); await pg.reload(); await pg.waitForSelector('.pt');
  const T = s => pg.evaluate(s => __t(s), s), until = s => pg.waitForFunction(s => __t(s), s, { timeout: 20000 });
  const prog = () => T('S().tracks.map(t=>t.prog).join()'), ring = () => T("[...notes_].filter(h=>h.end>ac.currentTime+.4&&h.f!=='drums'&&h.f!=='drums2').every(h=>S().tracks.some(t=>t.id===h.id&&t.notes.some(n=>fileOf(t,n)===h.f&&n.p===h.p)))");
  await T('pos=arr.sections[3].t0+1;0'); await pg.click('#play'); await until('playing'); await pg.waitForTimeout(500);
  await T('window.cuts=0;window.w_=setInterval(()=>{if(!playing)window.cuts++},5);0');
  await pg.click('#side [data-a=cards]'); const a = await prog(), p = await T('now()');
  await pg.click('[data-f=cdjazz]'); await until('!hold'); assert.notEqual(await prog(), a); assert.ok(await T('S()===arr')); assert.ok(await T('now()') > p); assert.ok(await T('notes_.size') > 0); assert.ok(await ring());
  await pg.click('[data-f=cdtriste]'); await pg.click('[data-f=cdmegalopole]'); await until('!hold'); assert.ok(await ring()); await pg.click('#main [data-a=cards]'); assert.equal(await T('clearInterval(window.w_);window.cuts'), 0);
  await pg.click('#side [data-a=cards]'); await pg.click('[data-f="plcard:mystere"]'); await until('playing&&!!op'); await pg.click('[data-f=cdmystere]'); await until('!hold'); assert.ok(await T('!op&&playing&&S()===arr'));
  await pg.click('[data-f=soo]'); await until('playing&&isO()'); await pg.click('[data-f=cdjoie]'); await until('playing&&!isO()&&!hold&&S()===arr'); await done();
});
test('cartes d’ambiance sur un arrangement ancien : visibles au clic, à l’arrêt comme à l’écoute', async () => {
  const { pg, done } = await open(); await pg.click('#side [data-a=cards]'); await pg.click('[data-f=cdjoie]');
  await pg.evaluate(() => { const d = JSON.parse(localStorage['atelier-motifs-1']), s = d.P[d.cur].st; s.av = 1; for (const k of ['rg', 'mx', 'ip', 'flow']) delete s[k]; delete s.mix.src; s.layers = {}; const v = JSON.stringify(d); window.addEventListener('pagehide', () => { localStorage['atelier-motifs-1'] = v; }); localStorage['atelier-motifs-1'] = v; }); await pg.reload(); await pg.waitForSelector('.pt');
  await pg.click('#side [data-a=cards]'); const see = async k => { await pg.click(`[data-f=cd${k}]`); assert.equal(await pg.getAttribute(`[data-f=cd${k}]`, 'aria-pressed'), 'true'); assert.equal(await pg.locator(`#side [data-f=tg${k}]`).count(), 1); };
  await see('jazz'); await pg.click('#play'); await see('desert'); await pg.click('[data-f="plcard:alien"]'); await see('alien'); assert.equal(await pg.evaluate(() => JSON.parse(localStorage['atelier-motifs-1']).P[0].st.av), 1); await done();
});
test('parties : glisser, dupliquer, retirer, annuler', async () => {
  const { pg, done } = await open(), P = pg.locator('.pt[data-a=sec]'), n = await P.count(), at = async i => P.nth(i).boundingBox();
  const drag = async (i, x, y, key) => { const a = await at(i); await pg.mouse.move(a.x + a.width * .4, a.y + 20); await pg.mouse.down(); if (key) await pg.keyboard.down(key); await pg.mouse.move(a.x + a.width * .4 + 15, a.y + 22, { steps: 3 }); await pg.mouse.move(x, y, { steps: 8 }); await pg.mouse.up(); if (key) await pg.keyboard.up(key); await pg.waitForTimeout(150); };
  const ids = () => P.evaluateAll(l => l.map(e => e.dataset.x)), before = await ids(); let z = await at(4); await drag(1, z.x + z.width - 3, z.y + 20); const moved = await ids(); assert.equal(moved.indexOf(before[1]), 4); assert.equal(moved.length, n);
  z = await at(3); await drag(1, z.x + z.width - 3, z.y + 20, 'Alt'); assert.equal(await P.count(), n + 1); z = await at(2); await drag(2, z.x + 20, z.y + 220); assert.equal(await P.count(), n); for (let i = 0; i < 3; i++) await pg.click('[data-a=undo]'); assert.deepEqual(await ids(), before); await done();
});
test('habiller mes pistes, puis revenir', async () => { const { pg, done } = await open(), ins = () => pg.locator('[data-l^="src:"] .n span').allInnerTexts(), a = await ins(); await pg.click('[data-f=dressb]'); assert.notDeepEqual(await ins(), a); await pg.click('[data-f=dressb]'); assert.deepEqual(await ins(), a); await done(); });
test('jeu : niveaux et export', async () => { const { pg, done } = await open(); await pg.click('#hdr [data-x=jeu]'); await pg.click('[data-f=glev3]'); const [d] = await Promise.all([pg.waitForEvent('download'), pg.click('[data-a=gexp]')]); assert.match(d.suggestedFilename(), /\.zip$/); await done(); });
test('bande-son : emmener un thème', async () => { const { pg, done } = await open(); await pg.click('#hdr [data-x=ost]'); await pg.click('[data-a=ofrom][data-x="10"]'); await pg.click('[data-a=ohere][data-x="11"]'); await pg.click('[data-a=okeep][data-x="0"]'); assert.match(await pg.innerText('#msg'), /route 1 revient maintenant dans Town/); await done(); });
test('anglais, sombre et mobile', async () => { const { pg, done } = await open({ locale: 'en-US', colorScheme: 'dark', viewport: { width: 390, height: 800 } }); assert.match(await pg.innerText('#hdr'), /Soundtrack/); assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth), 390); await done(); });
test('export du morceau hors de claude.ai', async () => { const { pg, done } = await open(); const [d] = await Promise.all([pg.waitForEvent('download'), pg.click('[data-a=exp]')]); assert.equal(d.suggestedFilename(), 'Legend enrichi.zip'); await done(); });
test('le travail est retrouvé après rechargement', async () => { const { pg, done } = await open(); await pg.click('#side [data-a=cards]'); await pg.click('[data-f=cdjazz]'); await pg.click('#main [data-a=cards]'); const a = await names(pg); await pg.reload(); await pg.waitForSelector('.pt'); assert.match(await pg.innerText('#side'), /Jazz/); assert.deepEqual(await names(pg), a); await done(); });
