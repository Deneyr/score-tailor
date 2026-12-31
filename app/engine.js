// Moteur musical pur : aucune dépendance, aucun accès au DOM. Voir docs/MOTEUR.md
/* Moteur musical : lecture MIDI -> analyse -> arrangement -> écriture MIDI. Aucun DOM ici. */
(function (root) {
'use strict';
const mod = (a, n) => ((a % n) + n) % n, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : 0;
function rng(...keys) {
  let h = 2166136261;
  for (const c of keys.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const f = () => { h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  f(); f();
  f.pick = a => a[Math.floor(f() * a.length)];
  return f;
}

/* ---------- MIDI ---------- */
function parseMidi(buf, name) {
  const d = new DataView(buf), u8 = new Uint8Array(buf); let o = 0;
  const tag = () => { const s = String.fromCharCode(...u8.subarray(o, o + 4)); o += 4; return s; };
  if (u8.length < 14 || tag() !== 'MThd') throw Error('Ce fichier n’est pas un MIDI standard.');
  const hl = d.getUint32(o); const n = d.getUint16(o + 6), tpb = d.getUint16(o + 8); o += 4 + hl;
  if (tpb & 0x8000) throw Error('Ce MIDI utilise un code temporel SMPTE, non pris en charge.');
  let tempo = 0, num = 4, den = 4; const tracks = [], tm = [];
  for (let i = 0; i < n && o + 8 <= u8.length; i++) {
    const id = tag(), len = d.getUint32(o); o += 4; const end = Math.min(o + len, u8.length);
    if (id !== 'MTrk') { o = end; i--; continue; }
    let t = 0, st = 0, nm = ''; const on = {}, chs = {};
    const vl = () => { let v = 0, b; do { b = u8[o++]; v = v << 7 | b & 127; } while (b & 128 && o < end); return v; };
    const ch = c => chs[c] ||= { ch: c, prog: 0, vol: 100, notes: [], set: 0 };
    while (o < end) {
      t += vl(); let b = u8[o]; if (b & 128) { st = b; o++; }
      if (st === 255) {
        const ty = u8[o++], l = vl(), a = u8.subarray(o, o + l); o += l;
        if (ty === 0x51) { const q = 6e7 / (a[0] << 16 | a[1] << 8 | a[2]); tempo ||= q; tm.push({ t: t / tpb, bpm: q }); }
        else if (ty === 0x58 && t === 0) { num = a[0]; den = 2 ** a[1]; }
        else if (ty === 3) { try { nm = new TextDecoder('utf-8', { fatal: true }).decode(a).slice(0, 40); } catch (e) { nm = String.fromCharCode(...a).slice(0, 40); } }
      } else if (st >= 240) { o += vl(); }
      else {
        const c = st & 15, k = st >> 4, x = u8[o++], y = k === 12 || k === 13 ? 0 : u8[o++], key = c * 128 + x;
        if (k === 9 && y) (on[key] ||= []).push([t, y]);
        else if (k === 8 || k === 9) { const s = on[key] && on[key].shift(); if (s) ch(c).notes.push({ t: s[0] / tpb, d: Math.max(.05, (t - s[0]) / tpb), p: x, v: s[1] }); }
        else if (k === 12) { const q = ch(c); if (!q.set) { q.prog = x; q.set = 1; } }
        else if (k === 11 && x === 7) ch(c).vol = y;
      }
    }
    o = end;
    for (const q of Object.values(chs)) if (q.notes.length) { q.notes.sort((a, b) => a.t - b.t || a.p - b.p); tracks.push({ name: nm, ch: q.ch, prog: q.prog, vol: q.vol, notes: q.notes }); }
  }
  if (!tracks.length) throw Error('Ce MIDI ne contient aucune note.');
  tm.sort((a, b) => a.t - b.t); const vt = tm.filter((x, i) => !i || Math.abs(x.bpm - tm[i - 1].bpm) > .05); return { name, tempo: Math.round(tempo || 120), num, den, B: num * 4 / den, tracks, ...(vt.length > 1 ? { tmap: vt[0].t > 0 ? [{ t: 0, bpm: 120 }, ...vt] : vt } : {}) };
}

function writeMidi(p) { // {tempo,num,den,len,markers:[{t,s}],tracks:[{name,ch,prog,vol,notes}]}
  const T = 480, bytes = [];
  const vl = n => { const r = [n & 127]; while (n >>= 7) r.unshift(n & 127 | 128); return r; };
  const str = s => [...new TextEncoder().encode(s)], u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  const end = Math.round(p.len * T);
  const chunk = ev => { // ev: [tick, order, bytes]
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let t = 0; const o = [];
    for (const [k, , b] of ev) { o.push(...vl(k - t), ...b); t = k; }
    o.push(...vl(Math.max(0, end - t)), 255, 47, 0); bytes.push(77, 84, 114, 107, ...u32(o.length)); for (const x of o) bytes.push(x);
  };
  bytes.push(77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, p.tracks.length + 1, T >> 8, T & 255);
  chunk([...(p.tmap || [{ t: 0, bpm: p.tempo }]).map(x => { const us = Math.round(6e7 / x.bpm); return [Math.round(x.t * T), 0, [255, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255]]; }), [0, 0, [255, 0x58, 4, p.num, Math.log2(p.den), 24, 8]],
    ...(p.markers || []).map(m => { const s = str(m.s); return [Math.round(m.t * T), 1, [255, 6, ...vl(s.length), ...s]]; })]);
  for (const k of p.tracks) {
    const nm = str(k.name), ev = [[0, 0, [255, 3, ...vl(nm.length), ...nm]], ...(k.port ? [[0, 0, [255, 0x21, 1, k.port]]] : []), [0, 1, [0xC0 | k.ch, k.prog]], [0, 2, [0xB0 | k.ch, 7, k.vol]], ...(k.pan === undefined ? [] : [[0, 2, [0xB0 | k.ch, 10, k.pan]]]), ...(k.rev === undefined ? [] : [[0, 2, [0xB0 | k.ch, 91, k.rev]]]), ...(k.expr || []).map(x => [clamp(Math.round(x.t * T), 0, end - 1), 2.5, [0xB0 | k.ch, 11, x.v]]), ...(k.ped || []).flatMap(x => [[clamp(Math.round(x.a * T), 0, end - 1), 2.6, [0xB0 | k.ch, 64, 127]], [clamp(Math.round(x.b * T), 0, end - 1), 1.5, [0xB0 | k.ch, 64, 0]]])];
    let pg = k.prog; for (const n of k.notes) {
      const a = clamp(Math.round(n.t * T), 0, end - 1), g = n.g === undefined ? k.prog : n.g; if (g !== pg) { ev.push([a, 3.5, [0xC0 | k.ch, g]]); pg = g; }
      const b = clamp(Math.round((n.t + n.d) * T), a + 1, end);
      ev.push([a, 4, [0x90 | k.ch, n.p, n.v]], [b, 3, [0x80 | k.ch, n.p, 0]]);
    }
    chunk(ev);
  }
  return new Uint8Array(bytes);
}

/* ---------- Analyse ---------- */
const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
const KM = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], Km = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const FR = ['do', 'do ♯', 'ré', 'mi ♭', 'mi', 'fa', 'fa ♯', 'sol', 'la ♭', 'la', 'si ♭', 'si'];
const scale = key => (key.minor ? MIN : MAJ).map(x => mod(x + key.t, 12));
function findKey(tracks) {
  const w = Array(12).fill(0);
  for (const k of tracks) if (k.ch !== 9) for (const n of k.notes) w[n.p % 12] += Math.min(n.d, 4);
  const all = tracks.filter(k => k.ch !== 9).flatMap(k => k.notes); const end = Math.max(...all.map(n => n.t));
  const low = all.filter(n => n.t > end - 2).sort((a, b) => a.p - b.p)[0]; if (low) w[low.p % 12] *= 1.15;
  const cor = (pr, r) => { const x = pr.map((_, i) => w[(i + r) % 12]), mx = mean(x), mp = mean(pr); let a = 0, b = 0, c = 0; x.forEach((v, i) => { a += (v - mx) * (pr[i] - mp); b += (v - mx) ** 2; c += (pr[i] - mp) ** 2; }); return a / Math.sqrt(b * c || 1); };
  let best = { s: -9 };
  for (let r = 0; r < 12; r++) for (const minor of [false, true]) { const s = cor(minor ? Km : KM, r); if (s > best.s) best = { s, t: r, minor }; }
  return { t: best.t, minor: best.minor };
}
const ROLE = { theme: 'Mélodie', chords: 'Accords', ost: 'Ostinato', srcbass: 'Basse', accent: 'Touches de couleur', voice: 'Voix secondaire', fx: 'Texture, effet', drums: 'Percussions', off: 'Ignorée' };
/* Analyse générale (av 2) : réglée sur un corpus varié, sans préréglage par morceau */
const PAL = [[.238, .006, .111, .006, .137, .094, .016, .214, .009, .080, .008, .081], [.220, .006, .104, .123, .019, .103, .012, .214, .062, .022, .061, .052]];
function findKey2(m, nu) { // profils d'Albrecht et Shanahan + note grave finale et initiale
  let ks = m.tracks.filter(k => !['drums', 'fx', 'off'].includes(k.role)); if (!ks.length) ks = m.tracks; const all = ks.flatMap(k => k.notes), w = Array(12).fill(0); for (const n of all) w[n.p % 12] += Math.min(n.d, 2);
  const t0 = Math.min(...all.map(n => n.t)), end = Math.max(...all.map(n => n.t + n.d)), lowest = a => a.sort((x, y) => x.p - y.p)[0].p % 12, last = lowest(all.filter(n => n.t + n.d > end - .3)), first = lowest(all.filter(n => n.t < t0 + .13)), mx = mean(w); let best = { s: -9 }, first_ = first, lw = .15; if (nu) { const D = all.filter(n => Math.abs(n.t / m.B - Math.round(n.t / m.B)) < .03).map(n => n.t), td = D.length ? Math.min(...D) : t0, fin = all.filter(n => n.t + n.d > end - .3); first_ = lowest(all.filter(n => n.t >= td - .05 && n.t < td + .13)); if (m.tracks.length > 1 && fin.length === 1 && fin[0].p > mean(all.map(n => n.p))) lw = .045; } // premier temps fort plutôt que levée ; dernière note seule et aiguë : indice faible
  for (let r = 0; r < 12; r++) for (const mi of [0, 1]) { const mp = mean(PAL[mi]); let A = 0, B = 0, C = 0; for (let i = 0; i < 12; i++) { const x = w[(i + r) % 12] - mx, y = PAL[mi][i] - mp; A += x * y; B += x * x; C += y * y; } const v = A / Math.sqrt(B * C || 1) + (last === r ? lw : 0) + (first_ === r ? .05 : 0); if (v > best.s) best = { s: v, t: r, minor: !!mi }; }
  return { t: best.t, minor: best.minor };
}
function trackStats(m) {
  const end = Math.max(...m.tracks.flatMap(k => k.notes.map(n => n.t + n.d)));
  for (const k of m.tracks) {
    const on = new Set(k.notes.map(n => n.t.toFixed(2))), ps = k.notes.map(n => n.p).sort((a, b) => a - b), bars = {}; k.poly = k.notes.length / on.size; k.mp = mean(ps); k.med = ps[ps.length >> 1];
    for (const n of k.notes) (bars[Math.floor(n.t / m.B + 1e-6)] ||= []).push(mod(n.t, m.B).toFixed(1) + ':' + n.p); const bs = Object.values(bars).map(b => b.join());
    k.rep = 1 - new Set(bs).size / bs.length; k.nb = bs.length; k.rate = k.notes.length / k.poly / bs.length; k.cov = sum(k.notes.map(n => n.d)) / k.poly / end; k.pcs = new Set(ps).size;
  }
}
function lowVoice(m, nu) { // une ligne grave et seule sous une mélodie est une basse, même jouée par un piano : plus lente, ou présente tout du long pendant que les mélodies se relaient
  const T = m.tracks.filter(k => k.role === 'theme'); if (T.length < 2) return; const k = T.reduce((a, b) => b.mp < a.mp ? b : a); if (k.poly > 1.25 || k.mp > 58) return; const dur = x => x.notes.reduce((s, n) => s + n.d, 0) / x.notes.length;
  const test = (gap, ok) => { const up = T.filter(x => x !== k && x.mp >= k.mp + gap); if (!up.length) return false; let lo = 0, n = 0; for (const a of k.notes) { const o = up.flatMap(x => x.notes).filter(b => b.t < a.t + a.d - .05 && b.t + b.d > a.t + .05); if (!o.length) continue; n++; if (o.every(b => ok(b.p - a.p))) lo++; } return n >= k.notes.length * .7 && { r: lo / n, up }; };
  const a = test(9, x => x > 2), b = nu && test(7, x => x >= 0); if ((a && a.r >= .9 && dur(k) >= 1.3 * Math.min(...a.up.map(dur))) || (b && b.r >= .8 && k.cov >= .75 && k.mp <= 57 && T.length > 2 && b.up.every(x => x.cov < k.cov * .85))) k.role = 'srcbass';
}
function guessRoles2(m, old, nu) {
  trackStats(m);
  for (const k of m.tracks) k.role = k.ch === 9 ? 'drums' : k.prog >= 112 || k.med >= 100 || k.med < 24 || (k.pcs === 1 && k.notes.length > 12) ? 'fx' : k.poly > 1.9 ? 'chords' : k.mp < 50 ? 'srcbass' : k.nb > 3 && k.rep >= .6 && k.rate >= 3 && k.pcs <= 10 ? 'ost' : k.notes.length < 5 || (k.cov < .05 && k.nb < 3) ? 'accent' : 'theme';
  if (!old) lowVoice(m, nu);
  const by = r => m.tracks.filter(k => k.role === r);
  if (!by('theme').length) { // promouvoir la meilleure candidate
    const c = [...m.tracks].filter(k => !['drums', 'fx'].includes(k.role)).sort((a, b) => (b.mp - 40) * Math.min(1, b.cov * 2) * (1 - b.rep * .5) - (a.mp - 40) * Math.min(1, a.cov * 2) * (1 - a.rep * .5))[0] || m.tracks.filter(k => k.role === 'fx' && k.pcs > 2)[0];
    if (!c) throw Error('Ce MIDI ne contient que des percussions ou des effets : il faut au moins une mélodie.');
    if (c.poly > 1.3) splitTop(m, c); c.role = 'theme';
  } else for (const k of by('theme')) if (k.poly > 1.3 && m.tracks.filter(x => x.role !== 'drums').length === 1) splitTop(m, k);
}
function splitTop(m, c) { // piano sur une seule piste : la voix du haut devient la mélodie, le reste l'accompagnement
  const top = {}; for (const n of c.notes) { const q = n.t.toFixed(2); if (!top[q] || top[q].p < n.p) top[q] = n; }
  const T = Object.values(top), med = T.map(n => n.p).sort((a, b) => a - b)[T.length >> 1], s = new Set(T.filter(n => n.p > med - 14 && !c.notes.some(x => x.p > n.p && x.t < n.t - .05 && x.t + x.d > n.t + .3))), rest = c.notes.filter(n => !s.has(n));
  if (rest.length && s.size > 3) { const r = { ...c, notes: rest, name: c.name + ' (main gauche)' }; r.role = mean(rest.map(n => n.p)) < 50 && rest.length / new Set(rest.map(n => n.t.toFixed(2))).size < 1.5 ? 'srcbass' : 'chords'; m.tracks.push(r); c.notes = [...s].sort((a, b) => a.t - b.t); }
}
function segment(m) { // frontières là où l'instrumentation, la mélodie ou les reprises changent
  const B = m.B, nu = m.rg > 1, ks = m.tracks.filter(k => k.role !== 'off').map(k => { if (!nu || k.role === 'drums' || k.role === 'fx') return k; const u = new Set(); for (let T = B; T < 4000 && T <= k.notes[k.notes.length - 1].t + .1; T += B) for (const n of upbeat(k, T)) u.add(n); return u.size ? { ...k, notes: k.notes.map(n => u.has(n) ? { ...n, t: Math.ceil(n.t / B - .01) * B, d: .1 } : n) } : k; }), all = ks.flatMap(k => k.notes), s0 = Math.floor(Math.min(...all.map(n => n.t)) / B + 1e-6), e0 = Math.max(s0 + 1, Math.ceil(Math.max(...all.map(n => n.t + n.d * .8)) / B - .05)), N = e0 - s0, act = [], sig = [], jac = (a, b) => { if (!a.size && !b.size) return 1; let c = 0; a.forEach(x => b.has(x) && c++); return c / (a.size + b.size - c); };
  for (let b = 0; b < N; b++) { const t0 = (s0 + b) * B, A = new Set(), S = new Set(); ks.forEach((k, i) => { for (const n of k.notes) if (n.t < t0 + B - .02 && n.t + n.d > t0 + .05) { A.add(i); if (n.t >= t0 - .02 && !['drums', 'fx'].includes(k.role)) S.add((n.t - t0).toFixed(1) + ':' + n.p % 12); } }); act.push(A); sig.push(S); }
  const un = (a, i, j) => { const o = new Set(); for (let x = Math.max(0, i); x < Math.min(N, j); x++) a[x].forEach(v => o.add(v)); return o; }, mel = ks.filter(k => ['theme', 'ost', 'chords'].includes(k.role)).flatMap(k => k.notes), nov = Array(N + 1).fill(0), whole = [];
  for (let b = 1; b < N; b++) {
    let v = (1 - jac(un(act, b - 2, b), un(act, b, b + 2))) * 1.1; const t = (s0 + b) * B, bef = mel.filter(n => n.t < t - .02 && n.t > t - B * 1.5);
    if (bef.length && Math.max(...bef.map(n => n.t + n.d)) < t - .7) v += .2; if (mel.some(n => n.t < t - .05 && n.t + n.d > t + .3)) v -= .35;
    for (let j = 0; j < b; j++) if (sig[b].size > 1 && jac(sig[b], sig[j]) > .7 && (b + 1 >= N || jac(sig[b + 1], sig[j + 1]) > .6) && (j === 0 || jac(sig[b - 1], sig[j - 1]) < .5)) { v += j === 0 ? .6 : .4; break; }
    if (m.rg > 2 && N <= 28 && b >= 8 && b % 4 === 0 && b + 8 <= N && !(b % 8 === 0 && N % 8 === 0)) for (let j = 0; j + 8 <= b; j += 4) { let q = 0; for (let i = 0; i < 8; i++) q += jac(sig[b + i], sig[j + i]); if (q / 8 > .6 && jac(sig[b], sig[j]) > .7 && (!j || jac(sig[b - 1], sig[j - 1]) < .5)) { v += .8; whole.push(b + 4, j + 4); break; } } // retour d'une phrase de huit mesures, même avec d'autres instruments
    nov[b] = v;
  }
  for (const b of whole) if (nov[b] !== undefined) nov[b] -= .5; // une phrase de huit mesures qui revient reste entière
  const cost = l => ({ 1: 1.3, 2: .55, 3: .7, 4: .15, 5: .65, 6: .3, 7: .75, 8: .1, 9: .6, 10: .6, 12: .5, 16: .7 })[l] ?? 1.1, D_ = [0], P_ = [0];
  for (let e = 1; e <= N; e++) { D_[e] = 1e9; for (let l = 1; l <= Math.min(16, e); l++) { const c = D_[e - l] + cost(l) + (e === N ? 0 : -nov[e]) ; if (c < D_[e] - 1e-9) { D_[e] = c; P_[e] = e - l; } } }
  const raw = []; for (let e = N; e > 0; e = P_[e]) raw.unshift({ s: P_[e], len: e - P_[e] });
  if (nu && raw.length > 1) { const z = raw[raw.length - 1], y = raw[raw.length - 2]; if (z.len <= 2 && y.len + z.len <= 8) { y.len += z.len; raw.pop(); } } // une queue d'une ou deux mesures appartient à la phrase précédente
  const same = (a, b) => { const l = Math.min(a.len, b.len); if (Math.abs(a.len - b.len) > 1) return 0; let q = 0; for (let i = 0; i < l; i++) q += jac(sig[a.s + i], sig[b.s + i]) * .8 + jac(act[a.s + i], act[b.s + i]) * .2; return q / l; }, out = [], order = [];
  for (const b of raw) { if (!un(act, b.s, b.s + b.len).size) { if (order.length) { const l = out[order[order.length - 1]]; if (l === out[out.length - 1] && l.s + l.len === b.s) l.len += b.len; } continue; } const j = out.findIndex(q => same(q, b) > .72); if (j >= 0) order.push(j); else if (out.length < 8) { out.push(b); order.push(out.length - 1); } }
  return { blocks: out.map(b => ({ s: b.s + s0, len: b.len })), order };
}
function leads(m) { // dans chaque motif, quelle piste porte la mélodie ? les autres deviennent des voix secondaires
  const cand = m.tracks.map((k, i) => ({ k, i })).filter(x => x.k.role === 'theme'); m.leads = m.blocks.map(b => {
    const s = b.s * m.B, e = s + b.len * m.B, c = cand.map(({ k, i }) => { const ns = k.notes.filter(n => n.t >= s - .02 && n.t < e - .02); if (!ns.length) return null; const cov = Math.min(1, sum(ns.map(n => n.d)) / (e - s)), bars = {}; for (const n of ns) (bars[Math.floor((n.t - s) / m.B + .001)] ||= []).push(mod(n.t, m.B).toFixed(1) + n.p); const bs = Object.values(bars).map(String), rep = 1 - new Set(bs).size / bs.length, mp = mean(ns.map(n => n.p));
      return { i, ns, v: (cov + .15) * (1 - rep * .6) * (mp < 55 || mp > 90 ? .6 : 1) * (new Set(ns.map(n => n.p)).size < 3 ? .5 : 1) * (1 + Math.min(.3, k.notes.length / 400)) }; }).filter(Boolean).sort((x, y) => y.v - x.v);
    const L = []; let used = []; for (const x of c) { const o = sum(x.ns.map(n => sum(used.map(u => Math.max(0, Math.min(n.t + n.d, u.t + u.d) - Math.max(n.t, u.t)))))); if (!L.length || o < .1 * sum(x.ns.map(n => n.d))) { L.push(x.i); used = used.concat(x.ns); } } return L; });
  const w = {}; m.leads.forEach((l, i) => l.forEach(k => w[k] = (w[k] || 0) + partsOf(m, i).theme.filter(n => n.k === k).length)); m.lead = +(Object.entries(w).sort((a, b) => b[1] - a[1])[0] || [m.tracks.findIndex(k => k.role === 'theme')])[0]; m.led = new Set(m.leads.flat());
}
const layersOf = m => { if (m.av !== 2) return LAYERS; if (m.ly) return m.ly; const off = Object.fromEntries(LAYERS.map(y => [y.id, y.off])), cnt = {}; const src = m.tracks.map((k, i) => ({ k, i })).filter(x => x.k.role !== 'off').map(({ k, i }) => { const r = k.role === 'theme' && !m.led.has(i) ? 'voice' : k.role, n = ROLE[r]; cnt[n] = (cnt[n] || 0) + 1; return { id: 'src:' + i, k: i, role: r, name: n + (cnt[n] > 1 ? ' ' + cnt[n] : ''), src: 1, off: r === 'voice' ? 6 : r === 'fx' ? -8 : off[r] || 0, lead: i === m.lead }; });
  const rk = ['theme', 'voice', 'chords', 'ost', 'srcbass', 'accent', 'fx', 'drums']; src.sort((a, b) => rk.indexOf(a.role) - rk.indexOf(b.role)); src.sort((a, b) => (b.lead ? 1 : 0) - (a.lead ? 1 : 0)); return m.ly = [...src, ...LAYERS.filter(y => !y.src)]; };
function upbeat(k, T) { // levée : notes qui se lancent juste avant une barre, après un silence, vers le premier temps
  const ns = k.notes, j = ns.findIndex(n => Math.abs(n.t - T) < .06); if (j < 1) return []; let i = j; while (i > 0 && T - ns[i - 1].t <= 1.6 && ns[i].t - ns[i - 1].t - ns[i - 1].d < .3 && ns[i].t > ns[i - 1].t - .01) i--;
  if (i === j || T - ns[i].t < .1) return []; const q = ns[i - 1]; return !q || ns[i].t - q.t - q.d >= .3 && T - ns[i].t <= 1.6 ? ns.slice(i, j) : [];
}
function pickups(m) { m.ups = m.blocks.map(b => { const T = b.s * m.B, o = []; m.tracks.forEach((k, i) => { if (['theme', 'ost', 'srcbass', 'chords'].includes(k.role)) for (const n of upbeat(k, T)) o.push({ dt: T - n.t, d: n.d, p: n.p, k: i, id: n }); }); return o; }); m.upSet = new Set(m.ups.flat().map(q => q.id)); }
function analyse2(m, cfg, rg = 3) { // rg : version de l'analyse, pour que les arrangements enregistrés ne changent pas // cfg : corrections de l'utilisateur
  m.av = 2; m.rg = rg; guessRoles2(m, rg < 1, rg > 2); if (cfg) m.tracks.forEach((t, i) => cfg.roles[i] && (t.role = cfg.roles[i])); m.key = cfg ? { ...cfg.key } : findKey2(m, rg > 1); chroma(m);
  const a = segment(m); m.blocks = cfg ? cfg.blocks.map(b => ({ ...b })) : a.blocks; m.order = a.order.filter(i => i < m.blocks.length); if (!m.order.length) m.order = [0]; m.ly = null; if (rg > 1) pickups(m); leads(m); return m;
}
function guessRoles(m, roles) {
  const end = Math.max(...m.tracks.flatMap(k => k.notes.map(n => n.t + n.d)));
  for (const k of m.tracks) {
    const on = new Set(k.notes.map(n => n.t.toFixed(2))), poly = k.notes.length / on.size, mp = mean(k.notes.map(n => n.p));
    const cov = sum(k.notes.map(n => n.d)) / poly / end, bars = {};
    for (const n of k.notes) (bars[Math.floor(n.t / m.B + 1e-6)] ||= []).push(mod(n.t, m.B).toFixed(1) + ':' + n.p);
    const bs = Object.values(bars).map(b => b.join()), rep = 1 - new Set(bs).size / bs.length;
    k.mp = mp; k.poly = poly;
    k.role = k.ch === 9 ? 'drums' : cov < .16 && m.tracks.length > 2 ? 'accent' : poly > 1.6 ? 'chords' : bs.length > 3 && rep >= .7 && k.notes.length / bs.length >= 4 && mp < 66 ? 'ost' : mp < 50 ? 'srcbass' : 'theme';
  }
  if (!m.tracks.some(k => k.role === 'chords')) for (const k of m.tracks) if (k.role === 'accent' && k.poly >= 2.6) k.role = 'chords';
  if (roles) m.tracks.forEach((k, i) => roles[i] && (k.role = roles[i]));
  const pick = []; for (const k of m.tracks) if (k.role === 'theme' && k.poly > 1.3 && m.tracks.length > 2) { // notes piquées à plusieurs voix, cachées dans une piste de mélodie
    const g = {}; for (const n of k.notes) (g[n.t.toFixed(2)] ||= []).push(n); const a = Object.values(g).filter(x => x.length > 1 && x.every(n => n.d < .3)).flat();
    if (a.length > 3 && a.length < k.notes.length) { k.notes = k.notes.filter(n => !a.includes(n)); pick.push({ ...k, notes: a, role: 'accent', name: k.name && k.name + ' (piqué)' }); } }
  if (pick.length) { pick[0].notes = pick.flatMap(x => x.notes).sort((a, b) => a.t - b.t || a.p - b.p); m.tracks.push(pick[0]); }
  if (!m.tracks.some(k => k.role === 'theme')) {
    const c = m.tracks.filter(k => k.role !== 'drums').sort((a, b) => b.mp - a.mp)[0];
    if (!c) throw Error('Ce MIDI ne contient que des percussions : il faut au moins une mélodie.');
    if (c.poly > 1.3) { // une seule piste polyphonique : la voix du haut devient la mélodie
      const top = {}; for (const n of c.notes) { const q = n.t.toFixed(2); if (!top[q] || top[q].p < n.p) top[q] = n; }
      const s = new Set(Object.values(top)), rest = c.notes.filter(n => !s.has(n));
      if (rest.length) m.tracks.push({ ...c, notes: rest, role: 'chords', name: c.name + ' (accords)', mp: mean(rest.map(n => n.p)) });
      c.notes = [...s].sort((a, b) => a.t - b.t); c.mp = mean(c.notes.map(n => n.p));
    }
    c.role = 'theme';
  }
}
function autoBlocks(m) {
  const all = m.tracks.flatMap(k => k.notes), s0 = Math.floor(Math.min(...all.map(n => n.t)) / m.B + 1e-6), e0 = Math.ceil(Math.max(...all.map(n => n.t + n.d * .8)) / m.B - .05);
  const N = Math.max(1, e0 - s0), size = N <= 20 ? 4 : 8, raw = [];
  for (let b = s0; b < e0; b += size) { const l = Math.min(size, e0 - b); if (l < 2 && raw.length) raw[raw.length - 1].len += l; else raw.push({ s: b, len: l }); }
  const sig = b => new Set(m.tracks.filter(k => k.role === 'theme').flatMap(k => k.notes.filter(n => n.t >= b.s * m.B - .01 && n.t < (b.s + b.len) * m.B - .01).map(n => (n.t - b.s * m.B).toFixed(1) + ':' + n.p % 12)));
  const out = [], order = [];
  for (const b of raw) {
    const g = sig(b); if (!g.size) continue;
    const same = out.findIndex(q => { const h = sig(q); let c = 0; g.forEach(x => h.has(x) && c++); return c / Math.max(g.size, h.size) > .75; });
    if (same >= 0) order.push(same); else if (out.length < 5) { out.push(b); order.push(out.length - 1); }
  }
  if (!out.length) out.push({ s: s0, len: Math.min(8, N) }), order.push(0);
  return { blocks: out, order };
}
function chroma(m) { const sc = scale(m.key); let a = 0, b = 0; for (const k of m.tracks) if (!['drums', 'off', 'fx'].includes(k.role)) for (const n of k.notes) { b += Math.min(n.d, 2); if (!sc.includes(n.p % 12)) a += Math.min(n.d, 2); } return m.chrom = b ? a / b : 0; }
function analyse(m, preset) {
  guessRoles(m, preset && preset.roles); m.key = preset && preset.key ? { ...preset.key } : findKey(m.tracks); chroma(m);
  const a = preset || autoBlocks(m); m.blocks = a.blocks.map(b => ({ ...b })); m.order = a.order;
  return m;
}
const TRI = { '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6] };
const isDia = (r, iv, sc) => iv.every(i => sc.includes(mod(r + i, 12)));
function detectChords(parts, len, key, B, chrom = 0, av = 1) {
  const cx = chrom > .1, pk = cx ? .25 : 1;
  const sc = scale(key), W = { chords: 1.3, srcbass: 1, ost: .8, theme: .55, accent: .5, voice: .6 }, N = Math.max(1, Math.round(len)), C = [];
  for (let r = 0; r < 12; r++) for (const q in TRI) { const dia = isDia(r, TRI[q], sc), dom = q === '' && r === mod(key.t + 7, 12); if (dia || dom || q !== 'dim') C.push({ r, iv: TRI[q], pr: (dia ? .5 : dom ? .25 : -.5) - (q === 'dim' ? .45 : 0) + (r === key.t && dia ? .15 : 0) }); }
  const sc1 = b => {
    const w = Array(12).fill(0); let low = 999;
    for (const ro in W) for (const n of parts[ro] || []) { const ov = Math.min(b + 1, n.t + n.d) - Math.max(b, n.t); if (ov > .05) { w[n.p % 12] += ov * W[ro]; if (n.p < low) low = n.p; } }
    let T = sum(w); if (av === 2 && T > .1 && T < 1.6) { const z = Math.min(4, 1.6 / T); w.forEach((_, i) => w[i] *= z); T *= z; }
    return C.map(c => { let s = c.pr * pk * (T ? 1 : .2); c.iv.forEach((i, j) => s += w[(c.r + i) % 12] * (j === 0 ? 1.25 : 1)); s -= (T - sum(c.iv.map(i => w[(c.r + i) % 12]))) * .9; if (T && low % 12 === c.r) s += .5; return s; });
  };
  let v = sc1(0); const bk = [];
  for (let b = 1; b < N; b++) {
    const e = sc1(b), pen = Math.abs(mod(b, B)) < .01 ? .9 : mod(b, 2) < .01 ? (cx ? .5 : 1.3) : 2, m = Math.max(...v), mi = v.indexOf(m), p = [];
    v = v.map((x, i) => { const stay = x >= m - pen; p.push(stay ? i : mi); return (stay ? x : m - pen) + e[i]; }); bk.push(p);
  }
  let i = v.indexOf(Math.max(...v)); const path = [i]; for (let b = N - 2; b >= 0; b--) path.unshift(i = bk[b][i]);
  const out = [];
  path.forEach((c, b) => { const l = out[out.length - 1]; if (l && l.c === c) l.d++; else out.push({ c, r: C[c].r, iv: C[c].iv, t: b, d: 1 }); });
  out[out.length - 1].d = len - out[out.length - 1].t;
  return out.map(({ r, iv, t, d }) => ({ r, iv, t, d }));
}
const chName = c => NN[mod(c.r, 12)] + (c.iv[1] === 3 ? c.iv[2] === 6 ? '°' : 'm' : '') + (c.x && c.x.includes(11) ? 'maj7' : c.x && c.x.includes(10) ? '7' : '') + (c.x && c.x.includes(14) ? c.x.length > 1 ? '(9)' : 'add9' : '');

/* ---------- Outils tonaux ---------- */
function scaleAt(key, c) { // gamme adaptée à l'accord (sensible, emprunts)
  const s = scale(key); if (c) for (const i of c.iv) { const p = mod(c.r + i, 12); if (!s.includes(p)) { const j = s.findIndex(x => mod(p - x, 12) === 1); const k = j >= 0 && !c.iv.some(y => mod(c.r + y, 12) === s[j]) ? j : s.findIndex(x => mod(x - p, 12) === 1); if (k >= 0) s[k] = p; } }
  return s;
}
const near = (p, pcs) => { for (let d = 0; d < 7; d++) for (const q of [p - d, p + d]) if (pcs.includes(mod(q, 12))) return q; return p; };
const tones = c => c.iv.map(i => mod(c.r + i, 12));
const allT = c => [...tones(c), ...(c.x || []).map(i => mod(c.r + i, 12))];
function stepBy(p, n, pcs) { p = near(p, pcs); const s = Math.sign(n); for (let i = 0; i < Math.abs(n); i++) { p += s; while (!pcs.includes(mod(p, 12))) p += s; } return p; }
const degDiff = (a, b, pcs) => { a = near(a, pcs); b = near(b, pcs); let n = 0; const s = Math.sign(b - a); while (a !== b) { a += s; if (pcs.includes(mod(a, 12))) n += s; } return n; };
const chordAt = (cs, t) => { for (let i = cs.length - 1; i >= 0; i--) if (cs[i].t <= t + .01) return cs[i]; return cs[0]; };
const sounding = (ns, t) => ns.filter(n => n.t <= t + .02 && n.t + n.d > t + .05);
const inR = (p, lo, hi) => { while (p < lo) p += 12; while (p > hi) p -= 12; return p; };

/* ---------- Réglages, ambiances, formes ---------- */
const LAYERS = [
  { id: 'theme', name: 'Mélodie', src: 1, off: 16 }, { id: 'chords', name: 'Accords', src: 1, off: -4 }, { id: 'ost', name: 'Ostinato', src: 1, off: -2 }, { id: 'srcbass', name: 'Basse', src: 1, off: 0 }, { id: 'accent', name: 'Touches de couleur', src: 1, off: 0 }, { id: 'drums', name: 'Percussions', src: 1, off: 0 },
  { id: 'double', name: 'Doublure', th: .6, off: 2 }, { id: 'counter', name: 'Contre-chant', th: .42, off: 4 }, { id: 'echo', name: 'Écho', feat: 1, off: -10 }, { id: 'pad', name: 'Nappe', th: .05, off: -8 }, { id: 'arp', name: 'Arpèges', th: .27, off: -6 },
  { id: 'puls', name: 'Moteur rythmique', feat: 1, off: -4 }, { id: 'bass', name: 'Basse ajoutée', th: .24, off: 2 }, { id: 'bells', name: 'Scintillements', th: .15, max: .8, off: -6 }, { id: 'timp', name: 'Timbales', th: .62, off: 0 }, { id: 'perc', name: 'Percussions ajoutées', th: .74, off: -2 }];
const MOODS = {
  lyrique: { n: 'Lyrique', p: { intens: 55, dens: 50, coul: 45, contr: 70 }, i: { double: 48, counter: 42, pad: 48, arp: 46, bass: 43, bells: 8 }, b: {}, prog: 'lyr' },
  triste: { n: 'Triste', p: { intens: 38, dens: 30, coul: 45, contr: 50 }, i: { double: 40, counter: 42, pad: 49, arp: 0, bass: 43, bells: 8 }, b: { perc: -1, timp: -.4 }, prog: 'tri' },
  mystere: { n: 'Mystérieux', p: { intens: 40, dens: 40, coul: 65, contr: 55 }, i: { double: 52, counter: 71, pad: 52, arp: 45, bass: 43, bells: 9 }, b: { perc: -.5, timp: -.1, bells: .1 }, prog: 'mys' },
  epique: { n: 'Épique', p: { intens: 80, dens: 65, coul: 35, contr: 60 }, i: { double: 60, counter: 57, pad: 48, arp: 45, bass: 43, bells: 14 }, b: { perc: .3, timp: .2 }, prog: 'epi' },
  tendu: { n: 'Tendu', p: { intens: 65, dens: 75, coul: 70, contr: 50 }, i: { double: 40, counter: 60, pad: 44, arp: 45, bass: 43, bells: 14 }, b: { perc: .15, timp: .15, bells: -.2 }, prog: 'mys' },
  paisible: { n: 'Paisible', p: { intens: 32, dens: 45, coul: 50, contr: 35 }, i: { double: 73, counter: 68, pad: 89, arp: 24, bass: 32, bells: 11 }, b: { perc: -1, timp: -1 }, prog: 'lyr' }
};
/* Mots-clés : p = [intensité, densité, harmonie, contraste], i = instruments, b = seuils, f = traits (écho, pulsation, syncope, bourdon, staccato), pr = familles d'accords */
const TAGS = {}, T_ = (id, g, n, p, i, f, pr, b, syn) => TAGS[id] = { n, g, p: { intens: p[0], dens: p[1], coul: p[2], contr: p[3] }, i, f, pr, b: b || {}, syn: syn.split(' ') };
const sl = (...a) => { const o = {}; ['double', 'counter', 'pad', 'arp', 'bass', 'bells', 'echo', 'puls'].forEach((k, j) => a[j] !== undefined && a[j] !== null && (o[k] = a[j])); return o; };
T_('lyrique', 'e', 'Lyrique', [55, 50, 45, 70], sl(48, 42, 48, 46, 43, 8, 73, 48), {}, ['lyr'], {}, 'lyri poeti chant emouvant emotion');
T_('triste', 'e', 'Triste', [38, 30, 45, 50], sl(40, 42, 49, 0, 43, 8, 68, 45), { echo: .3 }, ['tri'], { perc: -1, timp: -.4 }, 'trist chagrin larme deuil pleur sombre malheur');
T_('nostalgie', 'e', 'Nostalgique', [36, 38, 60, 45], sl(71, 68, 49, 0, 32, 10, 11, 45), { echo: .6 }, ['tri', 'dor'], { perc: -1, timp: -.6 }, 'nostal souvenir passe enfance regret');
T_('tendre', 'e', 'Tendre', [32, 38, 55, 40], sl(73, 42, 49, 46, 32, 8, 11, 45), {}, ['lyr', 'esp'], { perc: -1, timp: -1 }, 'tendr amour romant doux douce intime delicat');
T_('paisible', 'e', 'Paisible', [32, 45, 50, 35], sl(73, 68, 89, 24, 32, 11, 11, 45), {}, ['lyr'], { perc: -1, timp: -1 }, 'paisi calme seren repos tranquil relax');
T_('espoir', 'e', 'Espoir', [55, 52, 40, 75], sl(48, 60, 48, 46, 43, 9, 73, 48), {}, ['esp'], { timp: .1 }, 'espoir espere lumi aube optimis renaiss');
T_('joie', 'e', 'Joyeux', [58, 68, 30, 45], sl(73, 71, 48, 24, 32, 9, 11, 45), { sync: .4, stac: .6, pulse: .3 }, ['esp', 'dor'], {}, 'joie joyeu gai fete content heureu amus');
T_('mystere', 'e', 'Mystérieux', [40, 40, 65, 55], sl(52, 71, 52, 45, 43, 9, 11, 45), { echo: .4, drone: .3 }, ['mys'], { perc: -.5, timp: -.1, bells: .1 }, 'myster enigmat etrange secret occult brum magi');
T_('tendu', 'e', 'Tendu', [65, 75, 70, 50], sl(40, 60, 44, 45, 43, 14, 45, 48), { pulse: .7, drone: .4 }, ['mys', 'har'], { perc: .15, timp: .15, bells: -.2 }, 'tendu tension suspens oppress sinistr stress danger inquiet angoiss menac');
T_('effroi', 'e', 'Effroi', [50, 30, 95, 85], sl(44, 57, 44, 14, 43, 14, 77, 45), { drone: .9, echo: .5 }, ['phr', 'mys'], { perc: -.2, timp: .15 }, 'effroi peur horreur terreur terrifi cauchemar horrif epouvant');
T_('colere', 'e', 'Colère', [85, 78, 55, 45], sl(61, 57, 48, 45, 43, 14, 57, 48), { pulse: 1, sync: .6, stac: .4 }, ['bat', 'phr'], { perc: .35, timp: .25 }, 'coler rage furi haine violen brutal');
T_('candeur', 'e', 'Candeur', [42, 46, 22, 40], sl(73, 71, 49, 24, 32, 9, 73, 45), {}, ['esp', 'lyr'], { perc: -.6, timp: -.6, bells: .1 }, 'cand naif naiv innocen enfan ingenu insoucian leger');
T_('epique', 'e', 'Épique', [80, 65, 35, 60], sl(60, 57, 48, 45, 43, 14, 56, 48), { pulse: .7 }, ['epi'], { perc: .3, timp: .2 }, 'epiq heroi heros grandios puissan gloire legend majest');
T_('solennel', 'e', 'Solennel', [55, 28, 35, 50], sl(60, 57, 52, 19, 43, 14, 60, 48), { drone: .3 }, ['har', 'epi'], { timp: .25, perc: -.3 }, 'solenn sacre ceremon religi royal roi noble priere');
T_('foret', 'l', 'Forêt', [36, 55, 45, 45], sl(73, 71, 89, 46, 32, 11, 73, 12), { echo: .7 }, ['dor', 'lyr'], { perc: -.5 }, 'foret bois arbre nature clairiere jardin');
T_('gothique', 'l', 'Gothique', [55, 50, 60, 60], sl(52, 42, 19, 6, 43, 14, 52, 6), { drone: .3 }, ['har', 'mys'], { timp: .1, bells: .1 }, 'gothi manoir vampir cathedral crypt dracul eglise');
T_('sanctuaire', 'l', 'Sanctuaire', [42, 26, 42, 60], sl(52, 42, 19, 46, 43, 14, 52, 46), { echo: .5, drone: .3 }, ['har', 'lyr'], { perc: -1, timp: -.2, bells: .1 }, 'sanctuaire divin seculair celest ange dieu sacral spirituel monast autel orgue');
T_('village', 'l', 'Village', [42, 62, 25, 30], sl(21, 71, 48, 24, 32, 9, 73, 24), { sync: .5, stac: .5 }, ['dor', 'esp'], { perc: -.2, timp: -.6 }, 'villag auberg campagn folk');
T_('ruines', 'l', 'Ruines', [34, 30, 65, 55], sl(77, 42, 52, 46, 43, 14, 77, 45), { echo: .9, drone: .6 }, ['dor', 'mys'], { perc: -.6 }, 'ruin templ ancien oublie abandon vestig');
T_('desert', 'l', 'Désert', [42, 42, 55, 45], sl(68, 77, 89, 24, 43, 11, 77, 45), { drone: .9, sync: .5 }, ['phr', 'dor'], { perc: .1 }, 'desert sable dune oasis');
T_('neige', 'l', 'Neige', [28, 42, 60, 40], sl(79, 73, 89, 10, 32, 9, 8, 45), { echo: .8 }, ['lyr', 'mys'], { perc: -1, timp: -.8, bells: .2 }, 'neige glac hiver froid gel gele polaire');
T_('ocean', 'l', 'Océan', [45, 70, 50, 70], sl(60, 42, 48, 46, 43, 8, 73, 45), { drone: .4 }, ['dor', 'lyr'], { timp: .05 }, 'ocean mer marin vague bateau navig eau lac riviere');
T_('espace', 'l', 'Espace', [38, 50, 80, 55], sl(81, 52, 88, 80, 38, 11, 81, 38), { echo: 1, drone: .6 }, ['mys', 'dor'], { perc: -.4, timp: -.8 }, 'espac etoile cosmi galax');
T_('souterrain', 'l', 'Souterrain', [38, 28, 70, 60], sl(57, 43, 44, 12, 43, 11, 11, 45), { echo: 1, drone: .8 }, ['phr', 'mys'], { perc: -.2 }, 'souterr grott cavern donjon mine tunnel egout profond');
T_('retro', 'l', 'Rétro 8-bit', [55, 85, 30, 30], sl(80, 80, 88, 80, 38, 80, 80, 80), { stac: .8, pulse: .3 }, ['epi', 'esp'], { timp: -1 }, 'retro 8bit chiptune pixel arcade bit');
T_('exploration', 'a', 'Exploration', [42, 52, 45, 40], sl(73, 68, 48, 46, 32, 11, 11, 45), { echo: .4 }, ['dor', 'lyr'], { perc: -.2 }, 'explor decouv aventur chemin balade marcher');
T_('combat', 'a', 'Combat', [82, 80, 40, 40], sl(60, 57, 48, 45, 43, 14, 56, 48), { pulse: 1, sync: .5, stac: .4 }, ['bat', 'epi'], { perc: .45, timp: .25 }, 'combat bataill guerre lutte affront attaqu ennemi arene duel');
T_('boss', 'a', 'Boss', [95, 85, 65, 60], sl(61, 57, 52, 19, 43, 14, 61, 48), { pulse: 1, sync: .7, drone: .3 }, ['bat', 'phr', 'har'], { perc: .5, timp: .35 }, 'boss final demon monstre titan ultime');
T_('poursuite', 'a', 'Poursuite', [78, 95, 40, 35], sl(40, 71, 44, 45, 43, 9, 45, 48), { pulse: 1, sync: .8, stac: .7 }, ['bat', 'har'], { perc: .35, timp: .1 }, 'poursui course fuite fuir urgence vite courir chasse');
T_('infiltration', 'a', 'Infiltration', [36, 48, 65, 40], sl(71, 42, 44, 45, 32, 11, 45, 45), { pulse: .5, sync: .6, stac: 1 }, ['mys', 'dor'], { perc: -.1, timp: -.3 }, 'infiltr furti discret espion voleur ombre cache');
T_('enigme', 'a', 'Énigme', [34, 50, 70, 30], sl(71, 68, 49, 12, 32, 10, 8, 12), { stac: .7, echo: .4 }, ['mys', 'dor'], { perc: -.6, timp: -1 }, 'enigm puzzle reflex casse mecani');
T_('revelation', 'a', 'Révélation', [55, 45, 65, 100], sl(48, 42, 52, 46, 43, 8, 73, 48), { echo: .4 }, ['esp', 'mys', 'epi'], { timp: .1 }, 'revel verite charnier tournant decisi retourn');
T_('denouement', 'a', 'Dénouement', [45, 40, 48, 60], sl(48, 60, 49, 46, 43, 9, 73, 48), { bright: 1, echo: .2 }, ['esp', 'lyr'], { perc: -1, timp: -.3, bells: .15 }, 'denoue heureu soulag retrouv reuni sauve proteg finit finir');
T_('victoire', 'a', 'Victoire', [75, 62, 25, 45], sl(56, 60, 48, 46, 43, 9, 56, 48), { pulse: .4 }, ['epi', 'esp'], { perc: .25, timp: .3 }, 'victoir triomph gagne reussi celebr');
T_('defaite', 'a', 'Défaite', [30, 22, 50, 55], sl(42, 57, 49, 0, 43, 14, 68, 45), { drone: .4 }, ['tri', 'har'], { perc: -1 }, 'defait echec perdu mort gameover chute adieu');
// Styles (s) et cultures (c) : instruments, accords, rythmes et gammes prioritaires sur ceux des émotions
const Y_ = (id, g, n, coul, dens, i, f, pr, b, syn, x) => { T_(id, g, n, [50, dens, coul, 50], i, f, pr, b, syn); Object.assign(TAGS[id], x); }, PENT = { min: [0, 3, 5, 7, 10], maj: [0, 2, 4, 7, 9] }, HARMO = { min: [0, 2, 3, 5, 7, 8, 11], maj: [0, 2, 4, 5, 7, 9, 11] };
Y_('medieval', 's', 'Médiéval', 12, 42, sl(74, 110, 20, 24, 43, 14, 74, 24), { open: .9, drone: .5 }, ['med', 'dor'], { perc: .2 }, 'medieva chevalier troubadour moyenage feodal', { pk: 'tamb', sc: { min: [0, 2, 3, 5, 7, 9, 10], maj: [0, 2, 4, 5, 7, 9, 10] }, src: { theme: [74, 110], voice: 68, chords: 24, ost: 46, srcbass: 43, accent: 14 } });
Y_('antique', 's', 'Antique', 15, 34, sl(75, 68, 52, 46, 43, 11, 75, 46), { open: .7, drone: .6, echo: .4 }, ['med', 'phr'], { perc: .1 }, 'antiqu grec grece romain rome mytholog', { pk: 'tamb', src: { theme: [75, 68], voice: 73, chords: 46, ost: 46, srcbass: 43, accent: 11 } });
Y_('baroque', 's', 'Baroque', 35, 62, sl(40, 68, 48, 6, 42, 8, 40, 6), { stac: .3 }, ['har'], { perc: -1, timp: .1 }, 'baroqu clavecin versail menuet aristocrat', { src: { theme: [40, 73], voice: 68, chords: 6, ost: 6, srcbass: 42, accent: 8 } });
Y_('moderne', 's', 'Moderne', 58, 55, sl(4, 27, 89, 27, 33, 11, 4, 28), { sync: .5, pulse: .3 }, ['mod'], { perc: .35, timp: -1 }, 'moderne contempor urbain pop actuel', { pk: 'kit', src: { theme: [0, 27], voice: 4, chords: 4, ost: 27, srcbass: 33, accent: 11 } });
Y_('futuriste', 's', 'Futuriste', 72, 62, sl(81, 80, 90, 81, 38, 98, 80, 38), { sync: .5, pulse: .6, echo: .5 }, ['fut'], { perc: .3, timp: -1 }, 'futur scifi techno cyber electro neon robot synthe', { pk: 'elec', src: { theme: [81, 80], voice: 85, chords: 90, ost: 81, srcbass: 38, accent: 98 } });
Y_('alien', 's', 'Alien', 92, 32, sl(101, 78, 92, 102, 39, 98, 102, 103), { drone: .8, echo: .8 }, ['ali'], { perc: -.1, timp: -.8, bells: .2 }, 'alien extraterr etranger inconnu bizarre', { pk: 'rare', sc: { min: [0, 2, 3, 6, 8, 9, 11], maj: [0, 2, 4, 6, 8, 10] }, src: { theme: [79, 82], voice: 85, chords: 99, ost: 102, srcbass: 39, accent: 98 } });
Y_('steampunk', 's', 'Steampunk', 48, 60, sl(71, 70, 20, 10, 58, 14, 11, 13), { stac: .6, pulse: .5 }, ['har', 'dor'], { perc: .15 }, 'steampunk vapeur engrenag horlog victorien usine', { pk: 'meca', src: { theme: [71, 56], voice: 70, chords: 20, ost: 13, srcbass: 58, accent: 14 } });
Y_('tribal', 's', 'Tribal', 15, 60, sl(77, 75, 52, 108, 43, 12, 77, 12), { drone: .7, sync: .7, open: .6 }, ['dro'], { perc: .45, timp: .1 }, 'tribal tribu primitif prehist chaman rituel', { pk: 'taiko', sc: PENT, src: { theme: [77, 108], voice: 52, chords: 12, ost: 108, srcbass: 43, accent: 12 } });
Y_('feerique', 's', 'Féerique', 55, 55, sl(73, 71, 91, 46, 32, 9, 8, 10), { echo: .5 }, ['lyr', 'esp'], { perc: -1, timp: -.8, bells: .3 }, 'feeri fee conte merveill enchant lutin', { src: { theme: [8, 73], voice: 73, chords: 46, ost: 10, srcbass: 32, accent: 9 } });
Y_('occidental', 'c', 'Occidental', 40, 50, sl(48, 42, 48, 46, 43, 9, 73, 48), {}, ['har', 'lyr'], {}, 'occident europe classique orchestr symphon', { src: { theme: [40, 73], voice: 60, chords: 48, ost: 46, srcbass: 43, accent: 9 } });
Y_('arabe', 'c', 'Arabe', 14, 50, sl(40, 111, 48, 15, 43, 15, 73, 24), { drone: .5, orn: .9, sync: .4 }, ['ara'], { perc: .35, timp: -.6 }, 'arab maghreb orient sultan caliph egypt', { pk: 'doum', sc: { min: HARMO.min, maj: [0, 1, 4, 5, 7, 8, 11] }, src: { theme: [111, 24], voice: 40, chords: 15, ost: 24, srcbass: 43, accent: 15 } });
Y_('indien', 'c', 'Indien', 8, 52, sl(73, 111, 89, 104, 43, 108, 73, 104), { drone: .95, orn: 1, sync: .5 }, ['dro'], { perc: .35, timp: -1 }, 'indien inde bollywood hindou raga', { pk: 'tabla', sc: { min: [0, 2, 3, 5, 7, 9, 10], maj: [0, 2, 4, 6, 7, 9, 11] }, src: { theme: [104, 73], voice: 111, chords: 104, ost: 104, srcbass: 43, accent: 108 } });
Y_('chinois', 'c', 'Chinois', 10, 45, sl(73, 110, 49, 107, 43, 14, 110, 107), { orn: .4, open: .4 }, ['chi'], { perc: .1, timp: -.4 }, 'chinois chine asiat asie dynasti', { pk: 'gong', sc: PENT, src: { theme: [110, 73], voice: 73, chords: 107, ost: 107, srcbass: 43, accent: 14 } });
Y_('japonais', 'c', 'Japonais', 12, 38, sl(107, 77, 49, 107, 43, 14, 77, 106), { orn: .4, echo: .4, open: .4 }, ['chi', 'phr'], { perc: .2 }, 'japon samourai ninja geisha shogun', { pk: 'taiko', sc: { min: [0, 2, 3, 7, 8], maj: [0, 2, 5, 7, 9] }, src: { theme: [77, 107], voice: 107, chords: 107, ost: 106, srcbass: 43, accent: 14 } });
Y_('celtique', 'c', 'Celtique', 15, 58, sl(110, 73, 48, 46, 43, 8, 75, 24), { drone: .5, orn: .6 }, ['dor', 'med'], { perc: .2, timp: -.5 }, 'celt irland ecoss breton druide', { pk: 'tamb', sc: { min: [0, 2, 3, 5, 7, 9, 10], maj: [0, 2, 4, 5, 7, 9, 10] }, src: { theme: [73, 110], voice: 110, chords: 46, ost: 24, srcbass: 43, accent: 8 } });
Y_('nordique', 'c', 'Nordique', 15, 42, sl(110, 60, 52, 24, 43, 14, 60, 48), { drone: .9, open: .8 }, ['nor'], { perc: .25, timp: .1 }, 'nordiq viking scandinav norrois', { pk: 'taiko', sc: PENT, src: { theme: [110, 52], voice: 60, chords: 24, ost: 24, srcbass: 43, accent: 14 } });
Y_('slave', 'c', 'Slave', 25, 60, sl(40, 21, 52, 15, 43, 14, 71, 21), { orn: .4, sync: .3 }, ['har'], { perc: .1 }, 'slave russe russie balkan tsigan', { pk: 'tamb', sc: HARMO, src: { theme: [40, 21], voice: 71, chords: 21, ost: 15, srcbass: 43, accent: 14 } });
Y_('andin', 'c', 'Andin', 18, 55, sl(79, 75, 49, 24, 32, 108, 75, 24), { sync: .4 }, ['adn'], { perc: .15, timp: -.5 }, 'andin ande perou inca bolivi condor', { pk: 'tamb', sc: PENT, src: { theme: [75, 24], voice: 79, chords: 24, ost: 24, srcbass: 32, accent: 108 } });
Y_('africain', 'c', 'Africain', 15, 66, sl(11, 75, 52, 108, 32, 12, 73, 12), { sync: .9, pulse: .4 }, ['afr'], { perc: .45, timp: -.6 }, 'africain afrique savane safari', { pk: 'afro', sc: PENT, src: { theme: [108, 75], voice: 52, chords: 12, ost: 108, srcbass: 32, accent: 12 } });
Y_('andalou', 'c', 'Andalou', 25, 58, sl(40, 24, 48, 24, 32, 9, 24, 24), { orn: .6, sync: .5 }, ['fla'], { perc: .25, timp: -.6 }, 'andalou espagn flamenco hispan gitan', { pk: 'fla', sc: { min: HARMO.min, maj: [0, 1, 4, 5, 7, 8, 10] }, src: { theme: [24, 40], voice: 40, chords: 24, ost: 24, srcbass: 32, accent: 9 } });
Y_('balinais', 'c', 'Balinais', 10, 62, sl(11, 75, 97, 12, 43, 14, 9, 11), { drone: .6, echo: .5, stac: .4 }, ['chi', 'dro'], { perc: .1, timp: -.8, bells: .3 }, 'bali gamelan indones java', { pk: 'gong', sc: { min: [0, 1, 3, 7, 8], maj: [0, 4, 5, 7, 11] }, src: { theme: [11, 75], voice: 75, chords: 12, ost: 12, srcbass: 43, accent: 14 } });
// cartes d'ambiance supplémentaires
T_('action', 'e', 'Action', [78, 82, 38, 45], sl(48,57,48,45,43,14,56,48), { pulse: .9, sync: .5, stac: .4 }, ['bat', 'epi'], { perc: .4, timp: .2 }, 'action adrenalin explosif nerveux');
T_('melancolie', 'e', 'Mélancolique', [36, 34, 58, 45], sl(42,68,49,0,43,8,71,45), { echo: .4 }, ['tri', 'lyr'], { perc: -1, timp: -.7 }, 'melancol spleen');
T_('solitude', 'e', 'Solitude', [24, 18, 60, 40], sl(73,42,89,0,43,11,71,45), { echo: .8, drone: .4 }, ['tri', 'dor'], { perc: -1, timp: -1 }, 'solitud seul isole vide abandonne');
T_('romantique', 'e', 'Romantique', [46, 44, 62, 60], sl(48,42,48,0,43,8,71,48), {}, ['lyr', 'esp'], { perc: -1, timp: -.6 }, 'romanti amoureu passion seduct');
T_('reveur', 'e', 'Rêveur', [30, 46, 68, 35], sl(78,73,91,46,32,8,11,10), { echo: .8 }, ['lyr', 'mys'], { perc: -1, timp: -1, bells: .2 }, 'reve onir songe nuage');
T_('curieux', 'e', 'Curieux', [40, 54, 48, 40], sl(71,70,49,45,32,11,68,45), { stac: .7, sync: .3 }, ['dor', 'mys'], { perc: -.4, timp: -.8 }, 'curieu intrig question');
T_('espiegle', 'e', 'Espiègle', [48, 64, 45, 45], sl(71,70,45,45,32,13,72,45), { stac: .9, sync: .5 }, ['dor', 'har'], { perc: -.1, timp: -.6 }, 'espiegl malic farceur coquin comiq humour');
T_('fier', 'e', 'Fier', [66, 48, 28, 50], sl(56,60,48,46,43,14,56,48), { pulse: .3 }, ['epi', 'esp'], { timp: .25, perc: .1 }, 'fier fiert honneur dignit');
T_('inquiet', 'e', 'Inquiet', [46, 50, 72, 55], sl(71,42,44,45,43,14,68,45), { pulse: .4, drone: .4 }, ['mys', 'har'], { perc: -.2, bells: -.1 }, 'inquiet doute malaise nervosi');
T_('desespoir', 'e', 'Désespoir', [44, 28, 60, 75], sl(42,57,48,0,43,14,42,48), { drone: .4 }, ['tri', 'har'], { perc: -1, timp: .05 }, 'desesp detress agoni');
T_('folie', 'e', 'Folie', [66, 72, 92, 80], sl(71,72,44,6,43,13,79,45), { sync: .8, stac: .6, echo: .4 }, ['phr', 'ali'], { perc: .1 }, 'folie fou dement delire chaos');
T_('emerveille', 'e', 'Émerveillé', [50, 48, 52, 75], sl(73,60,91,46,43,9,73,48), { echo: .4 }, ['esp', 'mys'], { perc: -.6, timp: .05, bells: .25 }, 'emerveil sublime grandeur beaute');
T_('determine', 'e', 'Déterminé', [66, 64, 32, 55], sl(48,60,48,45,43,14,56,48), { pulse: .7 }, ['epi', 'esp'], { perc: .25, timp: .15 }, 'determin courag volont brave');
T_('metropole', 'l', 'Métropole', [56, 64, 56, 45], sl(4,27,89,27,33,11,65,28), { sync: .5, pulse: .4 }, ['mod', 'dor'], { perc: .35, timp: -1 }, 'metropol ville boulevard gratteciel'); TAGS.metropole.pk = 'kit';
T_('megalopole', 'l', 'Mégalopole', [68, 80, 70, 50], sl(81,62,90,81,38,98,80,38), { sync: .6, pulse: .8, echo: .4 }, ['fut', 'mod'], { perc: .4, timp: -.6 }, 'megalopol megacite tentacul surpeupl'); TAGS.megalopole.pk = 'elec';
T_('port', 'l', 'Port', [44, 58, 30, 40], sl(21,22,48,24,32,14,71,21), { sync: .4 }, ['dor', 'esp'], { perc: 0, timp: -.6 }, 'portuai docks quai pecheur phare');
T_('montagne', 'l', 'Montagne', [52, 34, 36, 65], sl(60,73,48,46,43,14,60,48), { open: .5, echo: .6 }, ['epi', 'dor'], { timp: .15, perc: -.4 }, 'montagn sommet falaise altitud');
T_('plaine', 'l', 'Plaine', [44, 46, 28, 45], sl(73,60,48,24,32,9,68,48), {}, ['esp', 'dor'], { perc: -.3, timp: -.4 }, 'plaine prairie champ colline vent');
T_('jungle', 'l', 'Jungle', [50, 72, 48, 45], sl(75,77,89,12,32,12,75,12), { sync: .8, drone: .4, echo: .4 }, ['dor', 'afr'], { perc: .35 }, 'jungl liane tropic'); TAGS.jungle.pk = 'afro';
T_('marais', 'l', 'Marais', [34, 34, 72, 50], sl(70,58,95,45,43,12,71,45), { drone: .7, echo: .6 }, ['phr', 'mys'], { perc: -.4, timp: -.3 }, 'marais marecag vase bourbier');
T_('volcan', 'l', 'Volcan', [74, 58, 62, 60], sl(57,58,48,45,43,14,57,48), { drone: .6, pulse: .6 }, ['phr', 'bat'], { perc: .35, timp: .35 }, 'volcan lave magma fournais feu'); TAGS.volcan.pk = 'taiko';
T_('ciel', 'l', 'Ciel', [46, 56, 46, 60], sl(73,71,91,46,32,9,73,46), { echo: .6 }, ['lyr', 'esp'], { perc: -.7, timp: -.4, bells: .2 }, 'ciel nuages voler altitude aerien');
T_('chateau', 'l', 'Château', [56, 44, 36, 50], sl(60,68,48,6,43,14,56,6), { stac: .3 }, ['har', 'epi'], { timp: .2, perc: -.4 }, 'palais trone donjonroyal');
T_('taverne', 'l', 'Taverne', [54, 76, 22, 35], sl(110,21,21,24,32,13,71,24), { sync: .6, stac: .5 }, ['dor', 'esp'], { perc: .2, timp: -1 }, 'tavern biere banquet ivre chanson'); TAGS.taverne.pk = 'tamb';
T_('marche', 'l', 'Marché', [50, 74, 30, 35], sl(73,71,48,24,32,12,75,24), { sync: .7, stac: .5 }, ['dor', 'med'], { perc: .25, timp: -.8 }, 'marchand etal foule negoc'); TAGS.marche.pk = 'tamb';
T_('cimetiere', 'l', 'Cimetière', [28, 24, 70, 55], sl(42,70,52,6,43,14,68,45), { drone: .5, echo: .7 }, ['har', 'tri'], { perc: -1, timp: -.4, bells: .2 }, 'cimetier tombe spectr fantom caveau');
T_('laboratoire', 'l', 'Laboratoire', [40, 68, 72, 30], sl(11,80,90,12,38,98,102,13), { pulse: .5, stac: .6, echo: .4 }, ['fut', 'mys'], { perc: 0, timp: -1 }, 'laborat experien scien chimi savant'); TAGS.laboratoire.pk = 'elec';
T_('usine', 'l', 'Usine', [62, 72, 45, 35], sl(57,58,48,13,38,14,57,13), { pulse: .8, stac: .7 }, ['bat', 'dor'], { perc: .35, timp: .1 }, 'usine machin industri forge atelier'); TAGS.usine.pk = 'meca';
T_('prison', 'l', 'Prison', [36, 28, 58, 50], sl(42,70,44,0,43,14,22,45), { drone: .7, echo: .5 }, ['phr', 'tri'], { perc: -.4, timp: .05 }, 'prison cachot cellule chaine captif');
T_('academie', 'l', 'Académie', [42, 54, 34, 35], sl(68,71,48,6,42,9,73,45), { stac: .4 }, ['har', 'lyr'], { perc: -1, timp: -.4 }, 'academi ecole universit biblioth etud');
T_('foyer', 'l', 'Foyer', [28, 40, 40, 30], sl(73,42,49,24,32,10,71,24), {}, ['lyr', 'esp'], { perc: -1, timp: -1 }, 'foyer maison famille chambre cheminee');
T_('ile', 'l', 'Île', [44, 60, 28, 35], sl(73,114,48,24,32,12,75,24), { sync: .6 }, ['esp', 'afr'], { perc: .15, timp: -1 }, 'plage lagon tropiq vacanc'); TAGS.ile.pk = 'afro';
T_('casino', 'l', 'Casino', [56, 72, 66, 35], sl(65,66,4,27,32,11,59,4), { sync: .8 }, ['mod', 'har'], { perc: .3, timp: -1 }, 'casino pari roulette luxe'); TAGS.casino.pk = 'swing';
T_('voyage', 'a', 'Voyage', [52, 58, 38, 50], sl(48,73,48,46,43,9,60,48), { pulse: .3 }, ['esp', 'dor'], { perc: 0 }, 'voyag expedit traverse caravan');
T_('course', 'a', 'Course', [76, 92, 32, 30], sl(80,62,48,27,33,13,81,28), { pulse: .9, sync: .7, stac: .5 }, ['mod', 'bat'], { perc: .45, timp: -.4 }, 'bolide vitess circuit pilot'); TAGS.course.pk = 'kit';
T_('boutique', 'a', 'Boutique', [44, 70, 32, 25], sl(71,11,4,24,32,12,73,45), { sync: .5, stac: .7 }, ['dor', 'mod'], { perc: .1, timp: -1 }, 'boutiq achat magasin vendeur'); TAGS.boutique.pk = 'rare';
T_('campement', 'a', 'Campement', [26, 40, 40, 25], sl(73,42,49,24,32,11,22,24), {}, ['lyr', 'dor'], { perc: -1, timp: -1 }, 'campement feudecamp bivouac veille halte');
T_('entrainement', 'a', 'Entraînement', [62, 76, 30, 30], sl(56,60,48,45,43,13,57,48), { pulse: .8, stac: .5 }, ['epi', 'bat'], { perc: .35, timp: .05 }, 'entrain exercic progres muscu'); TAGS.entrainement.pk = 'kit';
T_('minijeu', 'a', 'Mini-jeu', [56, 84, 22, 30], sl(80,71,11,13,32,9,78,45), { sync: .7, stac: .9 }, ['esp', 'mod'], { perc: .25, timp: -1 }, 'minijeu defi amusement score'); TAGS.minijeu.pk = 'kit';
T_('titre', 'a', 'Écran titre', [58, 48, 42, 80], sl(60,42,48,46,43,9,73,48), {}, ['epi', 'lyr'], { timp: .15, perc: -.2 }, 'ecrantitre accueil introduct menu');
T_('generique', 'a', 'Générique de fin', [56, 54, 42, 70], sl(48,60,48,0,43,9,73,48), {}, ['esp', 'lyr', 'epi'], { timp: .05, perc: -.1 }, 'generiqu credits epilogue');
T_('funerailles', 'a', 'Funérailles', [36, 18, 40, 45], sl(42,57,52,19,43,14,68,48), { drone: .4 }, ['tri', 'har'], { perc: -1, timp: .1, bells: .2 }, 'funerail enterrem adieux hommage');
T_('trahison', 'a', 'Trahison', [56, 46, 82, 90], sl(42,57,44,6,43,14,68,45), { drone: .6, pulse: .4 }, ['har', 'phr'], { timp: .2, perc: 0 }, 'trahis complot mensong piege');
T_('retrouvailles', 'a', 'Retrouvailles', [46, 46, 44, 75], sl(73,42,48,0,43,9,71,48), { bright: .6 }, ['esp', 'lyr'], { perc: -1, timp: -.4 }, 'etreint embrass reunion');
T_('sacrifice', 'a', 'Sacrifice', [54, 32, 52, 95], sl(48,60,52,46,43,14,42,48), {}, ['tri', 'epi'], { timp: .15, perc: -.6 }, 'sacrif martyr heroiq dernier');
T_('assaut', 'a', 'Assaut final', [94, 84, 46, 70], sl(56,61,52,48,43,14,57,48), { pulse: 1, sync: .4 }, ['epi', 'bat', 'har'], { perc: .5, timp: .4 }, 'assaut siege charge invasion apocalyp'); TAGS.assaut.pk = 'taiko';
Y_('cinema', 's', 'Cinéma', 45, 56, sl(48,60,48,46,43,14,56,48), { pulse: .5 }, ['epi', 'lyr'], { perc: .25, timp: .3 }, 'cinema hollywood blockbust bandeannonce', { pk: 'taiko', src: { theme:[60,48],voice:42,chords:48,ost:48,srcbass:43,accent:14 } });
Y_('jazz', 's', 'Jazz', 88, 62, sl(66,65,4,0,32,11,59,26), { sync: .8 }, ['har', 'mod'], { perc: .3, timp: -1 }, 'jazz swing bebop club', { pk: 'swing', src: { theme:[66,59],voice:65,chords:0,ost:26,srcbass:32,accent:11 } });
Y_('noir', 's', 'Film noir', 82, 40, sl(59,66,49,4,32,11,71,45), { sync: .4, echo: .4 }, ['har', 'mys'], { perc: .1, timp: -.8 }, 'noir detectiv polar enquet', { pk: 'swing', src: { theme:[66,59],voice:71,chords:4,ost:45,srcbass:32,accent:11 } });
Y_('lofi', 's', 'Lo-fi', 78, 44, sl(4,11,89,4,33,11,4,26), { sync: .4, echo: .3 }, ['mod', 'har'], { perc: .25, timp: -1 }, 'lofi chill detente cafe', { pk: 'lofi', src: { theme:[4,11],voice:26,chords:4,ost:26,srcbass:33,accent:11 } });
Y_('rock', 's', 'Rock', 25, 70, sl(29,30,48,27,34,14,29,29), { pulse: .7, sync: .4 }, ['bat', 'mod'], { perc: .5, timp: -1 }, 'rock metal guitare punk concert', { pk: 'kit', src: { theme:[30,29],voice:27,chords:29,ost:28,srcbass:34,accent:14 } });
Y_('synthwave', 's', 'Synthwave', 45, 66, sl(81,80,90,81,38,98,81,38), { pulse: .9, echo: .5 }, ['mod', 'fut'], { perc: .4, timp: -1 }, 'synthwave eighties annees80 neonrose vice', { pk: 'elec', src: { theme:[81,80],voice:54,chords:90,ost:81,srcbass:38,accent:98 } });
Y_('western', 's', 'Western', 25, 46, sl(22,25,48,25,32,14,78,25), { echo: .5, sync: .3 }, ['dor', 'med'], { perc: .15, timp: -.2 }, 'western cowboy duelausoleil farwest saloon', { pk: 'rare', src: { theme:[22,78],voice:25,chords:25,ost:25,srcbass:32,accent:14 } });
Y_('cirque', 's', 'Cirque', 50, 72, sl(71,56,20,13,58,9,72,21), { stac: .8, sync: .3 }, ['har'], { perc: .3 }, 'cirque clown fanfar chapiteau foire', { pk: 'meca', src: { theme:[71,56],voice:72,chords:20,ost:13,srcbass:58,accent:9 } });
Y_('pirate', 's', 'Pirate', 15, 62, sl(110,21,48,24,43,14,75,21), { drone: .4, sync: .4 }, ['med', 'dor'], { perc: .3, timp: .05 }, 'pirat corsair flibust tresor', { pk: 'tamb', src: { theme:[110,21],voice:21,chords:24,ost:24,srcbass:43,accent:14 } });
Y_('minimal', 's', 'Minimaliste', 40, 30, sl(0,11,89,0,43,11,0,12), { echo: .4 }, ['mod', 'dor'], { perc: -1, timp: -1 }, 'minimal epure repetit contempla', { src: { theme:[0,11],voice:42,chords:0,ost:12,srcbass:43,accent:11 } });
Y_('postapo', 's', 'Post-apocalyptique', 62, 30, sl(42,78,95,27,38,98,30,45), { drone: .9, echo: .8 }, ['phr', 'fut'], { perc: .05, timp: 0 }, 'postapo radioact survivan poussier', { pk: 'rare', src: { theme:[27,42],voice:42,chords:95,ost:27,srcbass:38,accent:98 } });
Y_('persan', 'c', 'Persan', 14, 54, sl(73,40,49,15,43,15,73,15), { drone: .6, orn: 1 }, ['ara', 'dro'], { perc: .25, timp: -1 }, 'persan perse iran milleetune', { pk: 'doum', sc: { min:[0,2,3,5,7,8,11],maj:[0,1,4,5,7,8,11] }, src: { theme:[73,15],voice:40,chords:15,ost:15,srcbass:43,accent:15 } });
Y_('turc', 'c', 'Turc', 14, 62, sl(111,71,48,24,43,14,71,24), { orn: .8, sync: .6 }, ['ara', 'fla'], { perc: .35, timp: -.4 }, 'turc turqui ottoman istanbul', { pk: 'doum', sc: { min:[0,2,3,5,7,8,11],maj:[0,1,4,5,7,8,10] }, src: { theme:[71,111],voice:40,chords:24,ost:24,srcbass:43,accent:14 } });
Y_('mongol', 'c', 'Mongol', 10, 56, sl(110,75,52,105,43,14,75,105), { drone: 1, open: .8, pulse: .5 }, ['nor', 'dro'], { perc: .35, timp: .1 }, 'mongol steppe cavalier khan', { pk: 'taiko', sc: { min:[0,3,5,7,10],maj:[0,2,4,7,9] }, src: { theme:[110,75],voice:52,chords:105,ost:105,srcbass:43,accent:14 } });
Y_('coreen', 'c', 'Coréen', 12, 46, sl(73,110,49,107,43,14,75,107), { orn: .7, open: .4 }, ['chi'], { perc: .15, timp: -.2 }, 'coree seoul hanbok', { pk: 'taiko', sc: { min:[0,3,5,7,10],maj:[0,2,5,7,9] }, src: { theme:[75,107],voice:110,chords:107,ost:107,srcbass:43,accent:14 } });
Y_('caribeen', 'c', 'Caribéen', 20, 74, sl(114,73,48,24,33,12,73,24), { sync: .9 }, ['afr', 'mod'], { perc: .4, timp: -1 }, 'caraib reggae calypso cuba antill', { pk: 'afro', src: { theme:[114,73],voice:56,chords:24,ost:114,srcbass:33,accent:12 } });
Y_('bresilien', 'c', 'Brésilien', 55, 72, sl(73,24,48,24,32,11,73,24), { sync: .9 }, ['har', 'mod'], { perc: .35, timp: -1 }, 'bresil samba bossa rio carnaval', { pk: 'afro', src: { theme:[73,24],voice:11,chords:24,ost:24,srcbass:32,accent:11 } });
Y_('francais', 'c', 'Français', 45, 60, sl(21,71,48,24,32,8,73,21), { sync: .2 }, ['har', 'tri'], { perc: -.2, timp: -1 }, 'francais musette paris bistrot', { src: { theme:[21,40],voice:71,chords:24,ost:21,srcbass:32,accent:8 } });
Y_('italien', 'c', 'Italien', 32, 60, sl(40,21,48,105,32,14,71,24), { orn: .4 }, ['har', 'lyr'], { perc: 0, timp: -.6 }, 'itali venise naple tarentel', { pk: 'tamb', src: { theme:[24,40],voice:21,chords:24,ost:24,srcbass:32,accent:14 } });
Y_('amerindien', 'c', 'Amérindien', 8, 40, sl(75,77,49,24,43,108,77,24), { drone: .6, echo: .7, open: .5 }, ['dro', 'nor'], { perc: .25, timp: 0 }, 'amerind totem bison grandesprit', { pk: 'taiko', sc: { min:[0,3,5,7,10],maj:[0,2,4,7,9] }, src: { theme:[75,77],voice:52,chords:24,ost:24,srcbass:43,accent:108 } });
Y_('alpin', 'c', 'Alpin', 18, 56, sl(60,71,48,24,58,14,60,21), { echo: .5 }, ['esp', 'med'], { perc: -.4, timp: -.6 }, 'alpin alpes yodel suisse tyrol', { src: { theme:[60,71],voice:21,chords:24,ost:24,srcbass:58,accent:14 } });
function mixOf(tags) { // moyenne pondérée des réglages, vote pour les instruments, union des couleurs d'accords
  const ks = Object.keys(tags).filter(k => TAGS[k] && tags[k] > 0), W = sum(ks.map(k => tags[k])) || 1, M = { p: {}, i: {}, b: {}, f: {}, pr: [] }, pr = {};
  const use = ks.length ? ks : ['lyrique'], w = k => (tags[k] || 1) / W;
  for (const x of ['intens', 'dens', 'coul', 'contr']) M.p[x] = Math.round(sum(use.map(k => TAGS[k].p[x] * w(k))));
  use.forEach(k => { const t = TAGS[k]; for (const x in t.b) M.b[x] = (M.b[x] || 0) + t.b[x] * w(k); for (const x in t.f) M.f[x] = Math.min(1, (M.f[x] || 0) + t.f[x] * Math.min(1, w(k) * 1.5)); t.pr.forEach((q, i) => pr[q] = (pr[q] || 0) + w(k) / (i + 1)); });
  // chaque mot-clé obtient des pistes à sa couleur : on alterne pour que tous s'entendent
  const won = {}; for (const y of ['counter', 'pad', 'arp', 'double', 'bells', 'bass', 'echo', 'puls']) { const b = use.filter(k => TAGS[k].i[y] !== undefined).sort((a, c) => (won[a] || 0) / w(a) - (won[c] || 0) / w(c) || w(c) - w(a))[0]; if (b) { M.i[y] = TAGS[b].i[y]; won[b] = (won[b] || 0) + 1; } }
  const top = use.filter(k => 'sc'.includes(TAGS[k].g)); if (top.length) { // style et culture passent devant pour l'instrumentation, la gamme et les rythmes
    const S_ = top.filter(k => TAGS[k].g === 's').sort((x, y) => tags[y] - tags[x]), C_ = top.filter(k => TAGS[k].g === 'c').sort((x, y) => tags[y] - tags[x]), mood = use.filter(k => !top.includes(k)), turn = (A, j) => A.length ? A[j % A.length] : null;
    if (mood.length) for (const x of ['intens', 'contr']) M.p[x] = Math.round(sum(mood.map(k => TAGS[k].p[x] * tags[k])) / sum(mood.map(k => tags[k]))); else M.p.intens = 52;
    ['counter', 'arp', 'bells', 'echo', 'bass', 'pad', 'puls', 'double'].forEach((y, j) => { const k = j < 4 ? turn(C_, j) || turn(S_, j) : turn(S_, j) || turn(C_, j); M.i[y] = TAGS[k].i[y]; });
    for (const k of top) { for (const x in TAGS[k].f) M.f[x] = Math.max(M.f[x] || 0, TAGS[k].f[x]); for (const x in TAGS[k].b) M.b[x] = (M.b[x] || 0) + TAGS[k].b[x] * .5; TAGS[k].pr.forEach((q, i) => pr[q] = (pr[q] || 0) + 1.2 / (i + 1)); }
    const o = [...C_, ...S_], one = x => { const k = o.find(k => TAGS[k][x]); return k && TAGS[k][x]; }; M.sc = one('sc') || null; M.pk = one('pk') || null; M.src = { ...(S_[0] && TAGS[S_[0]].src), ...(C_[0] && TAGS[C_[0]].src) }; if (S_[0] && C_[0]) { M.src.chords = TAGS[S_[0]].src.chords; M.src.srcbass = TAGS[S_[0]].src.srcbass; }
  }
  if (!M.pk) { const k = [...use].sort((x, y) => (tags[y] || 0) - (tags[x] || 0)).find(k => TAGS[k].pk); if (k) M.pk = TAGS[k].pk; }
  M.pr = Object.entries(pr); return M;
}
function readText(txt) { // « forêt brumeuse, très triste mais sans combat »
  const no = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), ws = no(txt).split(/[^a-z0-9]+/).filter(Boolean), tags = {}, un = []; let f = 1, neg = false, tempo = 0;
  const skip = new Set('de du des la le les un une et ou en dans sur avec mais au aux pour par qui que d l a son sa ses ce cette tres plus trop peu tout toute vers puis est ambiance musique theme scene moment ton style genre jeu joueur personnage sous rythme plein pleine beaucoup'.split(' '));
  for (const x of ws) {
    if (x === 'tres' || x === 'trop' || x === 'hyper') { f = 2; continue; } if (x === 'peu' || x === 'legerement') { f = .5; continue; } if (x === 'sans' || x === 'pas') { neg = true; continue; }
    if (/^(lent|ralent)/.test(x)) { tempo = -1; continue; } if (/^(rapid|accel)/.test(x)) { tempo = 1; continue; } if (skip.has(x) || x.length < 3) continue;
    const c = Object.keys(TAGS).filter(k => no(TAGS[k].n) === x || TAGS[k].syn.some(s => x.startsWith(s))); if (!c.length) { un.push(x); neg = false; f = 1; continue; }
    for (const k of c) if (neg) tags[k] = -1; else if (tags[k] !== -1) tags[k] = Math.min(2, Math.max(tags[k] || 0, f)); f = 1; neg = false;
  }
  for (const k in tags) if (tags[k] < 0) delete tags[k];
  return { tags, unknown: un, tempo };
}
const ARCS = { flat: 'dès le début', open: 'de plus en plus', arch: 'au milieu, puis retour' };
const arcAt = (a, i, n) => n < 2 || a === 'flat' ? 1 : a === 'arch' ? Math.sin(Math.PI * Math.min(1, (i + .3) / (n - .4))) ** 1.3 : i / (n - 1);
function migrate(m, st) { // états enregistrés par la première version
  const p = st.params; if (p.aud === undefined) p.aud = 0; if (p.clean === undefined) p.clean = 0; if (p.air === undefined) p.air = 0; st.arc ||= 'open'; st.fix ||= {};
  if (!st.mix) { const M = MOODS[st.mood] || MOODS.lyrique; st.tags = { [MOODS[st.mood] ? st.mood : 'lyrique']: 1 }; st.mix = { i: M.i, b: M.b, f: {}, pr: [[M.prog, 1]] }; }
  if (!st.av) st.av = 1; const L = initLayers(m, st.mix); for (const k in L) if (!st.layers[k]) st.layers[k] = L[k]; return st;
}
const KINDS = { theme: 'Motif d’origine', variation: 'Variation', develop: 'Développement', climax: 'Apogée', intro: 'Intro', break: 'Respiration', outro: 'Conclusion', quote: 'Rappel' };
const FORMS = { full: 'Morceau complet', place: 'Lieu (tranquille, sans apogée)', fight: 'Combat (direct, deux vagues)', reveal: 'Révélation (longue montée)', fil: 'Fil rouge (un motif principal)', enrich: 'Original enrichi', loop: 'Boucle de jeu', short: 'Version courte' };
let uid = 0;
const S = (kind, b, int, bars, tr) => ({ id: 's' + Date.now().toString(36) + (uid++).toString(36), kind, b: b || 0, int, bars: bars || 4, tr: tr || 0, seed: 1 });
// Fil rouge : un motif principal qui revient, au plus deux motifs de contraste choisis parmi les plus compatibles
function kin(m, i, j) { // parenté de deux motifs, de 0 à 1 : notes employées, débit, registre, instruments
  const f = k => { const q = partsOf(m, k), all = ['theme', 'chords', 'ost', 'srcbass', 'voice'].flatMap(r => q[r] || []), pc = Array(12).fill(0); for (const n of all) pc[mod(n.p, 12)] += n.d; return { pc, n: all.length / q.len, p: q.theme.length ? mean(q.theme.map(n => n.p)) : 60, k: new Set(all.map(n => n.k)) }; }, a = f(i), b = f(j);
  let s = 0, u = 0, v = 0; for (let x = 0; x < 12; x++) { s += a.pc[x] * b.pc[x]; u += a.pc[x] ** 2; v += b.pc[x] ** 2; } const un = new Set([...a.k, ...b.k]).size;
  return .45 * (u && v ? s / Math.sqrt(u * v) : 0) + .2 * Math.min(a.n, b.n) / (Math.max(a.n, b.n) || 1) + .15 * clamp(1 - Math.abs(a.p - b.p) / 24, 0, 1) + .2 * (un ? [...a.k].filter(x => b.k.has(x)).length / un : 0);
}
function mainOf(m) { const n = m.blocks.length, w = i => { const q = partsOf(m, i), pc = new Set(q.theme.map(x => mod(x.p, 12))).size, o = m.order.filter(x => x === i).length; let k = 0; for (let j = 0; j < n; j++) if (j !== i) k += kin(m, i, j); return (pc < 3 ? 0 : 1) * (Math.min(q.theme.length, 24) / 24 + o * .35 + (n > 1 ? k / (n - 1) : 0) + (m.blocks[i].len >= 4 && m.blocks[i].len <= 12 ? .3 : 0) + .4 * (1 - i / n)); }; let b = 0; for (let i = 1; i < n; i++) if (w(i) > w(b) + 1e-6) b = i; return b; }
function thread(m, T, main) {
  const a = main === undefined ? mainOf(m) : main, o = m.blocks.map((_, i) => i).filter(i => i !== a && partsOf(m, i).theme.length > 3).sort((x, y) => kin(m, a, y) - kin(m, a, x)).slice(0, 2).sort((x, y) => x - y);
  return [S('intro', a, .2, 4), S('theme', a, .35), ...(o.length ? [S('theme', o[0], .48)] : []), S('variation', a, .58), ...(o[1] === undefined ? [] : [S('theme', o[1], .62)]), S('develop', a, .55, 8), S('break', a, .3, 2), S('climax', a, .92, 4, T), S('outro', a, .22, 4, T)];
}
function scene(m, type, T) { // chaque scène a sa construction
  const a = mainOf(m), o = m.order.filter(i => i < m.blocks.length).filter((x, i, l) => l.indexOf(x) === i), n = o.length, oth = o.filter(i => i !== a), near_ = [...oth].sort((x, y) => kin(m, a, y) - kin(m, a, x)), far = near_[near_.length - 1], all = (f, x) => o.map((b, i) => S('theme', b, f + x * (n > 1 ? i / (n - 1) : 0)));
  if (type === 'place') return [S('intro', o[0], .24, 2), ...all(.34, .14), S('variation', a, .46), ...(near_.length ? [S('theme', near_[0], .42)] : []), S('develop', near_[0] ?? a, .4, 8), S('variation', a, .5), S('outro', a, .26, 4)];
  if (type === 'fight') return [S('intro', a, .5, 2), S('theme', a, .68), ...oth.slice(0, 2).map((b, i) => S('theme', b, .72 + .04 * i)), S('climax', a, .88, 4, T), S('develop', far ?? a, .6, 4), S('break', a, .34, 1), S('variation', a, .78), S('climax', near_[0] ?? a, 1, 4, T), S('climax', a, 1, 4, T)];
  return [S('intro', a, .12, 6), S('theme', o[0], .2), ...o.slice(1).map((b, i) => S('theme', b, .28 + .3 * (i + 1) / n)), S('develop', a, .5, 8), S('variation', a, .66), S('break', a, .22, 4), S('climax', a, .96, 4, T), S('climax', near_[0] ?? a, 1, 4, T), S('outro', a, .2, 6, T)];
}
const planFor = (m, tags) => { const h = (...k) => sum(k.map(x => tags[x] || 0)); if (m.blocks.length > 5 && sum(m.order.map(i => (m.blocks[i] || { len: 0 }).len)) >= 40) return 'enrich'; const f = h('combat', 'boss', 'poursuite', 'colere', 'action', 'course', 'assaut', 'entrainement', 'volcan'), v = h('revelation', 'defaite', 'denouement', 'trahison', 'sacrifice', 'generique', 'retrouvailles', 'titre'), l = h('paisible', 'exploration', 'candeur', 'enigme', 'boutique', 'campement', 'curieux', ...Object.keys(TAGS).filter(k => TAGS[k].g === 'l' && !['volcan', 'espace', 'gothique', 'retro'].includes(k))); return f > v && f >= l && f ? 'fight' : v >= l && v ? 'reveal' : l > 1 || (l && Object.keys(tags).length < 3) ? 'place' : 'full'; };
function makeForm(m, type, modul) {
  const n = m.blocks.length, hi = i => { const p = partsOf(m, i).theme.map(x => x.p); return p.length ? mean(p) + Math.max(...p) : 0; };
  let top = 0; for (let i = 1; i < n; i++) if (hi(i) > hi(top) + .5 && partsOf(m, i).theme.length > 5) top = i;
  const pcs = i => new Set(partsOf(m, i).theme.map(x => x.p % 12)).size; let base = 0; if (pcs(0) < 3) { const w = i => { const q = partsOf(m, i); return pcs(i) < 3 ? 0 : q.theme.length + (q.ost.length ? 20 : 0); }; for (let i = 1; i < n; i++) if (w(i) > w(base)) base = i; }
  if (['place', 'fight', 'reveal'].includes(type)) return scene(m, type, modul || 0);
  if (type === 'fil') return thread(m, modul || 0);
  if (base) { if (m.blocks[base].len > 5) top = base; const all = m.blocks.map((_, i) => S('theme', i, .28 + .3 * i / n)); const T = modul || 0;
    if (type === 'full') return [...all, S('variation', base, .62), S('develop', base, .55, 8), S('break', base, .3, 2), S('climax', top, .95, 4, T), S('outro', base, .22, 4, T)];
    if (type === 'loop') return [S('theme', base, .45), S('variation', base, .62), S('develop', base, .5, 4)];
    if (type === 'short') return [S('theme', 0, .25), S('theme', base, .45), S('climax', top, .92, 4, T), S('outro', base, .25, 4, T)]; }
  if (type === 'fil') return thread(m, modul || 0);
  const T = modul || 0, o = m.order.filter(i => i < n), rest = m.blocks.map((_, i) => i).slice(1);
  if (type === 'enrich') return [...(m.ups && m.ups[o[0]].length ? [S('intro', o[0], .24, 1)] : []), ...o.map((b, i) => S('theme', b, .28 + .6 * (o.length > 1 ? i / (o.length - 1) : 1)))];
  if (type === 'loop') return [...m.blocks.map((_, b) => S('theme', b, .4 + .1 * b)), S('variation', 0, .62), S('develop', 0, .5, 4)];
  if (type === 'short') return [S('intro', 0, .2, 2), S('theme', 0, .4), S('climax', top, .92, 4, T), S('outro', 0, .25, 4, T)];
  return [S('intro', 0, .2, 4), S('theme', 0, .35), ...rest.map((b, i) => S('theme', b, .45 + .07 * i)), S('variation', 0, .6), S('develop', top, .55, 8), S('break', 0, .3, 2),
    S('climax', top, .9, 4, T), ...(m.blocks[top].len <= 5 ? [S('climax', top, 1, 4, T)] : []), S('outro', 0, .22, 4, T)];
}
function partsOf(m, bi) {
  const b = m.blocks[Math.min(bi, m.blocks.length - 1)], s = b.s * m.B, e = s + b.len * m.B, out = { theme: [], chords: [], ost: [], srcbass: [], accent: [], drums: [], len: b.len * m.B }, L = m.av === 2 && m.leads && m.leads[Math.min(bi, m.blocks.length - 1)]; if (m.av === 2) out.voice = [], out.fx = [];
  m.tracks.forEach((k, i) => { const r = L && k.role === 'theme' && !L.includes(i) ? 'voice' : k.role; if (out[r]) for (const n of k.notes) if (n.t >= s - .02 && n.t < e - .02 && !(m.upSet && m.upSet.has(n))) { const q = { t: Math.max(0, n.t - s), d: Math.min(n.d, e - n.t), p: n.p, v: n.v }; if (m.av === 2) q.k = i; out[r].push(q); } });
  for (const r in ROLE) if (out[r]) out[r].sort((a, c) => a.t - c.t || a.p - c.p);
  return out;
}

const D = { // progressions, en demi-tons depuis la tonique
  min: { i: [0, 'm'], ii: [2, 'dim'], N: [1, ''], T: [6, ''], III: [3, ''], iv: [5, 'm'], IV: [5, ''], v: [7, 'm'], V: [7, ''], VI: [8, ''], VII: [10, ''] },
  maj: { I: [0, ''], ii: [2, 'm'], iii: [4, 'm'], IV: [5, ''], iv: [5, 'm'], V: [7, ''], vi: [9, 'm'], bVI: [8, ''], bVII: [10, ''], bII: [1, ''], T: [6, ''] }
};
const PROG = {
  min: { lyr: ['VI VII III i', 'iv VII III VI', 'VI III iv i', 'i v VI III'], tri: ['iv i VI III', 'i v iv i', 'VI III iv i', 'iv VI i v'], mys: ['i N i VI', 'iv N i i', 'VI ii i N', 'i IV i VI'], epi: ['VI VII i i', 'VI VII i III', 'i VI III VII', 'iv VI VII i'], esp: ['VI VII i III', 'III VII i VI', 'iv VII III III', 'VI III VII i'], dor: ['i IV i VII', 'i IV VII i', 'i III IV i', 'VII IV i i'], phr: ['i N i VII', 'i N iv i', 'N VII i i', 'iv N i N'], har: ['i iv V i', 'i VI ii V', 'iv V i i', 'VI iv V i'], bat: ['i i VI VII', 'i VII VI V', 'i N VII i', 'i i iv V'],
    med: ['i VII i v', 'i VII III VII', 'i IV i VII', 'i v VII i'], mod: ['i VI III VII', 'VI VII i i', 'i iv VI VII', 'VI III VII i'], fut: ['i i VI VI', 'i VII VI VI', 'VI VI i VII', 'iv iv i i'], ali: ['i T i N', 'i T N i', 'i i T T', 'N T i i'], ara: ['i V i i', 'i iv V i', 'i N V i', 'i VI V V'], dro: ['i i VII i', 'i i iv i', 'i i i VII'], nor: ['i VII i VI', 'i III VII i', 'i i VI VII'], adn: ['i III VII III', 'VI III VII i', 'i VII III i'], fla: ['i VII VI V', 'iv VI V V', 'i VII VI V'], chi: ['i VII i III', 'i iv VII i', 'VI VII i i'], afr: ['i VII i VII', 'i III VII i', 'i iv i VII'] },
  maj: { lyr: ['vi IV I V', 'IV V iii vi', 'ii V I vi', 'IV I ii vi'], tri: ['vi iii IV I', 'ii vi IV iv', 'vi ii IV I'], mys: ['I bVII IV iv', 'vi iii bVI IV', 'I iv I bVI'], epi: ['IV V vi vi', 'bVI bVII I I', 'I V vi IV'], esp: ['I V vi IV', 'IV V I I', 'ii IV V I'], dor: ['I bVII IV I', 'I IV bVII I', 'ii IV I bVII'], phr: ['I bII I bVI', 'iv bII I I', 'bVI bII I I'], har: ['I iv V I', 'vi ii V I', 'IV iv V I'], bat: ['vi IV V vi', 'I bVII bVI V', 'vi vi IV V'],
    med: ['I bVII I V', 'I IV bVII I', 'I V bVII I'], mod: ['I V vi IV', 'vi IV I V', 'IV I V vi'], fut: ['I I bVI bVI', 'IV IV vi vi', 'I bVII IV IV'], ali: ['I T I bII', 'I T bII I', 'I I T T'], ara: ['I bII I I', 'I iv bII I', 'I bVII bII I'], dro: ['I I bVII I', 'I I V I', 'I I IV I'], nor: ['I bVII IV I', 'I V IV I', 'vi IV I I'], adn: ['I vi I V', 'vi I V vi', 'IV I V vi'], fla: ['I bII I bII', 'iv bII I I', 'I bII bVII I'], chi: ['I ii V I', 'I vi ii V', 'I IV I V'], afr: ['I IV V IV', 'I IV I V', 'I V IV I'] }
};
function boldChords(cs, key, aud0, r, af) { // dominantes secondaires, substitutions tritoniques, médiantes chromatiques
  return cs.map((c, i) => { const n = cs[i + 1], aud = af ? af(c.t) : aud0; if (!n || !i || r() > aud * .55) return c; const u = r();
    if (n.r !== c.r && u < .45) return { ...c, r: mod(n.r + 7, 12), iv: TRI[''], fx: [10] };
    if (n.r !== c.r && u < .45 + aud * .25) return { ...c, r: mod(n.r + 1, 12), iv: TRI[''], fx: [10] };
    if (aud > .45) return { ...c, r: mod(c.r + r.pick([3, 4, 8, 9]), 12) }; return c; });
}
function boldMel(mel, cs, key, B, len, aud, r, af, fx = 1) { // déplacement, diminution, sauts, approches chromatiques
  const bars = {}; for (const n of mel) (bars[Math.floor(n.t / B + .001)] ||= []).push(n); let out = [];
  for (const b in bars) { const t0 = b * B; let g = bars[b].map(n => ({ ...n }));
    if (g.length > 1 && r() < (af ? af(+t0) * fx : aud) * .6) { const u = r();
      if (u < .4) g = g.map(n => ({ ...n, t: n.t + .5, o: 0 })).filter(n => n.t < t0 + B - .2);
      else if (u < .65 && g.length > 2 && g[0].t - t0 < 1) { const h = g.map(n => ({ ...n, t: t0 + (n.t - t0) / 2, d: Math.max(.2, n.d / 2), o: 0 })); g = [...h, ...h.map(n => ({ ...n, t: n.t + B / 2, p: stepBy(n.p, 1, scaleAt(key, chordAt(cs, n.t + B / 2))) }))]; }
      else { const k = 1 + Math.floor(r() * (g.length - 1)); g[k] = { ...g[k], p: g[k].p + (g[k].p > 74 ? -12 : 12), o: 0 }; } }
    out.push(...g); }
  out = out.filter(n => n.t < len - .1).sort((a, b) => a.t - b.t);
  out.forEach((n, i) => { const x = out[i + 1]; if (x) n.d = Math.max(.12, Math.min(n.d, x.t - n.t)); if (x && x.d >= .7 && x.t - n.t >= .75 && r() < aud * .35) { n.d = Math.min(n.d, x.t - n.t - .25); (out.add ||= []).push({ t: x.t - .25, d: .22, p: x.p - 1, o: 0 }); } });
  return [...out, ...(out.add || [])].sort((a, b) => a.t - b.t);
}
function progression(key, pools, bars, B, r, V) {
  const md = key.minor ? 'min' : 'maj', W = sum(pools.map(x => x[1])), ds = [], out = [];
  let last = ''; while (ds.length < bars) { let u = pools.length > 1 ? r() * W : 0, k = 0; while (k < pools.length - 1 && u >= pools[k][1]) u -= pools[k++][1]; const pool = PROG[md][pools[k][0]] || PROG[md].lyr; let x = r.pick(pool); if (x === last) x = r.pick(pool); last = x; ds.push(...x.split(' ')); }
  ds.length = bars; if (bars >= 2) { if (V) ds[bars - 1] = 'V'; if (bars >= 4 && V) ds[bars - 2] = key.minor ? r.pick(['iv', 'VI', 'ii']) : r.pick(['ii', 'IV']); }
  ds.forEach((x, i) => { const [s, q] = D[md][x]; out.push({ r: mod(key.t + s, 12), iv: TRI[q], t: i * B, d: B }); });
  return out;
}
function merge(cs) { const o = []; for (const c of cs) { const l = o[o.length - 1]; if (l && l.r === c.r && l.iv.join() === c.iv.join() && Math.abs(l.t + l.d - c.t) < .01) l.d += c.d; else o.push({ ...c }); } return o; }
function reharm(cs, mel, key, B, amt, r, aud = 0) {
  amt = Math.max(amt, aud * .85);
  if (amt < .08) return cs.map(c => ({ ...c }));
  const sc = scale(key), cand = [], slots = [];
  for (let x = 0; x < 12; x++) for (const q in TRI) { const dia = isDia(x, TRI[q], sc), dom = q === '' && x === mod(key.t + 7, 12); const bor = amt > .55 && (key.minor ? q === '' && x === mod(key.t + 1, 12) : (q === 'm' && x === mod(key.t + 5, 12)) || (q === '' && (x === mod(key.t + 8, 12) || x === mod(key.t + 10, 12)))); const far = aud > .3 && q !== 'dim'; if (dia || dom || bor || far) cand.push({ r: x, iv: TRI[q], pr: (dia ? -aud * .5 : dom ? -.3 : bor ? -.6 + aud * .5 : -1.3 + aud * 1.2) - (q === 'dim' ? .8 : 0) }); }
  for (const c of cs) { let t = c.t; const e = c.t + c.d; while (t < e - .01) { const nb = (Math.floor(t / B + .001) + 1) * B, d = Math.min(e, nb) - t; slots.push({ ...c, t, d }); t += d; } }
  let prev = null;
  return merge(slots.map((c, i) => {
    if (i === 0 || i === slots.length - 1 || r() > amt * 1.25) { prev = c; return c; }
    const ns = mel.filter(n => n.t < c.t + c.d - .01 && n.t + n.d > c.t + .01); let best = c, bs = -99;
    for (const k of cand) {
      const pcs = tones(k); let s = k.pr + r() * .8 - (k.r === c.r ? .35 : 0);
      for (const n of ns) { const ov = Math.min(c.t + c.d, n.t + n.d) - Math.max(c.t, n.t), pc = n.p % 12, w = ov / c.d * (Math.abs(n.t - c.t) < .1 ? 2 : 1.2); s += pcs.includes(pc) ? w : pcs.some(q => mod(pc - q, 12) === 1) ? -1.6 * w : -.5 * w; }
      if (prev) { const mv = mod(k.r - prev.r, 12); s += mv === 5 ? .45 : mv === 0 ? -.4 : [1, 2, 10, 11, 8, 9, 3, 4].includes(mv) ? .2 : 0; }
      if (s > bs) { bs = s; best = k; }
    }
    prev = { r: best.r, iv: best.iv, t: c.t, d: c.d }; return prev;
  }));
}
function colour(cs, amt, key, mel, r) {
  return cs.map(c => {
    const sc = scaleAt(key, c), x = [], long = mel.filter(n => n.d >= .9 && n.t < c.t + c.d && n.t + n.d > c.t).map(n => n.p % 12);
    const ok = i => { const p = mod(c.r + i, 12); return sc.includes(p) && !long.some(q => mod(p - q, 12) === 1 || mod(q - p, 12) === 1); };
    const u = r(), w = r(); if (c.fx) x.push(...c.fx); else if (c.iv[2] !== 6) { const s7 = ok(10) ? 10 : ok(11) ? 11 : 0; if (s7 && u < (amt - .25) * 1.5) x.push(s7); if (ok(14) && w < (amt - .35) * 1.2) x.push(14); }
    return { ...c, x };
  });
}
/* ---------- Mélodie : transformations du motif ---------- */
function ornament(mel, cs, key, amt, r) {
  const out = [];
  mel.forEach((n, i) => {
    n = { ...n, o: 1 }; const nx = mel[i + 1], gap = nx ? nx.t - n.t : n.d; const sc = scaleAt(key, chordAt(cs, n.t));
    if (r() < amt && nx && gap >= .95 && n.d >= .7) {
      const lng = gap >= 1.45, st = lng ? .5 : .25, dd = degDiff(n.p, nx.p, sc);
      if (Math.abs(dd) === 2 || Math.abs(dd) === 3) { out.push({ ...n, d: gap - st }, { ...n, t: n.t + gap - st, d: st * .9, o: 0, p: stepBy(n.p, Math.sign(dd), sc) }); return; }
      if (Math.abs(dd) <= 1) { const s = r() < .6 ? 1 : -1; out.push({ ...n, d: gap - 2 * st }, { ...n, t: n.t + gap - 2 * st, d: st * .9, o: 0, p: stepBy(n.p, s, sc) }, { ...n, t: n.t + gap - st, d: st * .9, o: 0, p: dd ? near(n.p, sc) : stepBy(n.p, -s, sc) }); return; }
    }
    if (r() < amt * .35 && nx && Math.abs(n.d - .4) < .15 && Math.abs(gap - .5) < .05 && n.t % 1 < .05) { const a = out[out.length - 1]; if (a && a.d >= .7) { a.d += .5; out.push({ ...n, t: n.t + .25, d: .22 }); return; } }
    out.push({ ...n });
  });
  return out;
}
function cellsOf(mel, B) {
  const c = {}; for (const n of mel) (c[Math.floor(n.t / B + .001)] ||= []).push({ t: mod(n.t + .001, B) - .001, d: Math.min(n.d, B - mod(n.t + .001, B)), p: n.p });
  const l = Object.values(c).sort((a, b) => b.length - a.length), g = l.filter(x => x.length >= 3); return g.length ? g : l;
}
/* ---------- Moteur de phrases ---------- */
// coût (−10·ln p) d'un intervalle en degrés, sachant le précédent, sur temps faible ou fort ; appris sur des airs traditionnels
const GRAM = [[[35,35,35,35,35,35,22,35,17,35,22,35,35,13,35],[38,38,38,38,38,38,38,26,20,38,26,20,12,26,38],[46,46,46,46,46,46,33,11,15,33,28,46,33,16,46],[48,48,48,48,48,48,27,12,16,22,21,36,24,48,36],[58,58,58,58,58,25,20,18,16,18,17,29,58,58,58],[71,71,58,53,39,28,15,19,16,15,28,35,41,71,49],[81,81,50,57,43,24,8,19,17,32,36,49,48,50,50],[64,59,59,47,40,25,12,14,19,21,35,47,59,51,53],[56,56,54,50,35,23,12,25,9,29,52,65,60,65,65],[58,58,49,58,38,18,12,16,17,26,36,71,53,71,71],[63,41,41,39,29,21,13,16,16,26,39,63,63,63,63],[52,52,40,31,52,24,12,10,31,31,31,52,52,52,52],[48,48,24,48,48,24,8,19,20,36,48,48,48,48,48],[45,19,27,45,45,21,11,19,24,45,45,45,45,45,45],[42,42,42,42,42,25,11,16,16,30,42,42,42,42,42],[57,44,57,57,44,26,26,13,18,24,14,39,44,57,57]],[[39,39,39,39,39,39,39,21,11,21,39,39,39,39,15],[37,37,37,37,37,37,37,25,37,37,25,25,20,10,37],[47,47,47,47,47,29,26,29,12,23,14,34,26,47,47],[53,53,53,53,31,53,35,18,19,25,12,29,25,40,29],[61,61,61,61,61,23,28,15,17,23,15,35,28,43,49],[75,75,53,46,46,23,16,17,17,18,27,33,41,46,49],[64,86,49,49,40,27,8,18,18,28,35,40,49,68,52],[82,69,58,48,35,27,14,13,18,22,29,39,48,54,64],[55,83,52,39,35,20,16,19,10,28,40,59,54,83,61],[60,55,55,38,29,17,15,14,22,22,34,60,49,73,55],[54,54,48,45,22,21,17,13,18,24,66,66,66,66,66],[55,55,34,27,37,22,14,14,20,27,34,55,55,55,55],[34,30,34,52,34,20,15,16,17,30,52,52,52,52,52],[41,41,41,41,41,11,11,20,41,41,41,41,41,41,41],[20,32,44,32,23,32,13,13,44,44,44,44,44,44,44],[56,56,56,34,38,25,30,11,25,25,16,27,34,56,56]]];
const gi = v => clamp(v, -7, 7) + 7, triOf = l => l.slice(3).map((_, i) => (l[i + 1] - l[i]) + ',' + (l[i + 2] - l[i + 1]) + ',' + (l[i + 3] - l[i + 2]));
function habits(line, key) { // la façon d'écrire du morceau : ses propres enchaînements comptent en plus
  const g = line.map(n => degOf(n.p, key)), M = {}; for (let i = 2; i < g.length; i++) { const k = gi(g[i - 1] - g[i - 2]); (M[k] ||= Array(15).fill(0))[gi(g[i] - g[i - 1])]++; } return M;
}
function marks(l, cs, key, B, bars, H, src, aud, want) { // note d'une phrase : plus c'est bas, mieux c'est
  if (l.length < 4) return 1e9; const g = l.map(n => degOf(n.p, key)); let c = 0, leap = 0, rep = 0, un = 0;
  for (let i = 1; i < l.length; i++) { const s = Math.abs(l[i].t - Math.round(l[i].t)) < .05 ? 1 : 0, k = i > 1 ? gi(g[i - 1] - g[i - 2]) : 15, v = gi(g[i] - g[i - 1]), h = H[k], tot = h ? sum(h) : 0; c += Math.min(GRAM[s][k][v], h ? -10 * Math.log((h[v] + .3) / (tot + 4.5)) : 99) + GRAM[s][k][v] * .5; const j = Math.abs(l[i].p - l[i - 1].p); if (j >= 5) { leap++; if (i + 1 < l.length && (l[i + 1].p - l[i].p) * (l[i].p - l[i - 1].p) >= 0) un++; } if (j === 0) rep++; }
  c /= l.length - 1; const n = l.length, ps = l.map(x => x.p), hi = Math.max(...ps), amb = hi - Math.min(...ps), pk = l.find(x => x.p === hi).t / (bars * B), Q = []; for (let b = 0; b < bars; b++) Q.push(l.filter(x => x.t >= b * B - .05 && x.t < (b + 1) * B - .05).map(x => Math.round((x.t - b * B) * 4)).join());
  let same = 0; for (let b = 1; b < bars; b++) if (Q[b] === Q[b - 1]) same++; const two = bars > 4 ? sum(Q.slice(0, bars - 4).map((q, b) => +(q === Q[b + 4]))) / (bars - 4) : .5, off = l.filter(x => (Math.abs(mod(x.t + .01, B)) < .05 || x.d >= 1) && !tones(chordAt(cs, x.t)).includes(mod(x.p, 12))).length / n;
  const tri = triOf(g), mine = tri.length ? tri.filter(x => src.has(x)).length / tri.length : 0;
  return c + 30 * Math.abs(leap / n - .13 - aud * .08) + 14 * un / n + 10 * Math.max(0, rep / n - .12) + 1.1 * Math.max(0, amb - 13 - aud * 3) + 1.4 * Math.max(0, 7 - amb) + 14 * Math.abs(pk - want) + 9 * Math.max(0, same / Math.max(1, bars - 1) - .2) + 12 * Math.abs(two - .5) + 24 * off + 16 * Math.abs(mine - .42);
}
const PHR = new Map();
function phrase(mel, cs, key, bars, B, fid, r, aud, more) { // question, réponse, sommet, vraie fin : on en écrit beaucoup, on garde la mieux notée
  const line = topLine(mel), cells = cellsOf(line, B); if (!cells.length) return []; const s0 = Math.floor(r() * 1e9), id = JSON.stringify([s0, bars, B, fid, aud, more, key.t, key.minor, cs.map(c => [c.t, c.r, c.iv, c.x]), line.map(n => [n.t, n.p, n.d])]), hit = PHR.get(id); if (hit) return hit.map(n => ({ ...n }));
  const H = habits(line, key), src = new Set(triOf(line.map(n => degOf(n.p, key)))), med = line.map(n => n.p).sort((a, b) => a - b)[line.length >> 1], ctr = clamp(med, 58, 79), want = bars > 5 ? .62 : .5, N = 60; let best = null, bs = 1e9; const top = [];
  for (let v = 0; v < N; v++) {
    const q = rng('ph', s0, v), A = cells[Math.floor(q() * Math.min(4, cells.length))], Bc = q.pick(cells), Cc = q.pick(cells), plan = []; for (let i = 0; i < bars; i++) { const k = i % 4, last = i === bars - 1; plan.push(last || k === 3 ? 'fin' : k === 0 ? 'A' : k === 1 ? (q() < .55 ? 'A2' : 'B') : q() < .5 ? 'C' : 'B'); }
    const amp = 4 + q() * 5, out = []; let prev = null;
    plan.forEach((k, i) => {
      const t0 = i * B, last = i === bars - 1, u = (i + .4) / bars, goal = ctr - amp * .35 + amp * (u < want ? Math.sin(u / want * Math.PI / 2) : Math.cos((u - want) / (1 - want) * Math.PI / 2 * .9)) * 1.1;
      let c = (k === 'A' || k === 'A2' ? A : k === 'B' ? Bc : Cc).map(n => ({ ...n }));
      if (k !== 'A' && c.length > 2 && q() < .45) { const j = 1 + Math.floor(q() * (c.length - 1)); if (q() < .6 || c.length < 4) { if (c[j].d >= 1) { c.splice(j + 1, 0, { t: c[j].t + c[j].d / 2, d: c[j].d / 2, p: c[j].p + (q() < .5 ? 2 : -2) }); c[j].d /= 2; } } else { c[j - 1].d = c[j].t + c[j].d - c[j - 1].t; c.splice(j, 1); } }
      if (k === 'fin') { // fin de phrase : on arrive par degrés conjoints sur une note stable et tenue
        const at = q() < .6 && B >= 3 ? Math.min(B - 1.5, Math.round(B / 2)) : B >= 4 ? 1 : 0, ch = chordAt(cs, t0 + at + .05), T = tones(ch), hm = [key.t, mod(key.t + (key.minor ? 3 : 4), 12), mod(key.t + 7, 12)], ok = T.filter(p => hm.includes(p)), aim = near(Math.round(last ? (prev ? prev.p : ctr) * .4 + (ctr - 2) * .6 : prev ? prev.p : ctr), ok.length ? ok : T); const st = at >= 1 ? at : 0; let m_ = Math.max(1, Math.min(4, Math.round(st / (q() < .5 ? .5 : 1)))); const step = st ? st / m_ : 0, sc = scaleAt(key, ch), from = prev ? prev.p : aim;
        if (st) { const dir = from > aim + 1 ? 1 : from < aim - 1 ? -1 : q() < .5 ? 1 : -1; for (let j = 0; j < m_; j++) out.push(prev = { t: t0 + j * step, d: step * .95, p: stepBy(near(aim, sc), dir * (m_ - j), sc) }); } out.push(prev = { t: t0 + at, d: Math.max(1.2, B - at - (last ? .15 : .5)), p: aim }); return;
      }
      const inv = q() < Math.max(0, .35 - fid * .3), ref = c[0].p, sc0 = scaleAt(key, chordAt(cs, t0)), mc = mean(c.map(n => n.p)); let base = near(Math.round(goal + (ref - mc) * (inv ? -1 : 1) + (q() - .5) * 4), sc0); if (prev && q() < .65) { const w = near(prev.p + (goal > prev.p ? 2 : -2), sc0); if (Math.abs(w - base) < 8) base = w; }
      for (const n of c) { const h = chordAt(cs, t0 + n.t), s2 = scaleAt(key, h); let p = stepBy(near(base, s2), degDiff(ref, n.p, scale(key)) * (inv ? -1 : 1), s2); while (p > ctr + 11) p -= 12; while (p < ctr - 11) p += 12; if ((n.t < .05 || n.d >= 1) && !tones(h).includes(mod(p, 12))) p = near(p, tones(h)); out.push(prev = { t: t0 + n.t, d: n.d, p }); }
    });
    const z = marks(out, cs, key, B, bars, H, src, aud, want); top.push([z, out]);
  }
  top.sort((a, b) => a[0] - b[0]); best = breed(top.slice(0, 12).map(x => x[1]), l => marks(l, cs, key, B, bars, H, src, aud, want) + (l[l.length - 1].d < 1.1 ? 8 : 0), cs, key, B, bars * B, rng('dv', s0), 8, 0).l;
  if (PHR.size > 400) PHR.clear(); PHR.set(id, best.map(n => ({ ...n }))); return best;
}
function breed(pop, score, cs, key, B, len, q, gens, keepHead) { // sélection par générations : on croise aux barres de mesure, on retouche, on renote
  let P = pop.map(l => ({ l, z: score(l) })).sort((a, b) => a.z - b.z).slice(0, 10); const nb = Math.round(len / B), srt = l => l.sort((a, b) => a.t - b.t);
  for (let g = 0; g < gens; g++) { const K = [];
    for (let c = 0; c < 16; c++) { const A = P[Math.floor(q() ** 1.6 * P.length)].l, Z = P[Math.floor(q() * P.length)].l, cut = B * (1 + Math.floor(q() * Math.max(1, nb - 1))); let l = q() < .6 && A !== Z ? [...A.filter(n => n.t < cut - .05).map(n => ({ ...n, d: Math.min(n.d, cut - n.t) })), ...Z.filter(n => n.t >= cut - .05).map(n => ({ ...n }))] : A.map(n => ({ ...n }));
      const m = 1 + Math.floor(q() * 2); for (let k = 0; k < m && l.length > 4; k++) { const i = 1 + Math.floor(q() * (l.length - 2)), n = l[i], pv = l[i - 1], nx = l[i + 1], u = q(), S_ = scaleAt(key, chordAt(cs, n.t)); if (n.t < keepHead - .05) continue;
        if (u < .4) n.p = stepBy(near(n.p, S_), q() < .5 ? 1 : -1, S_); // retouche d'une hauteur
        else if (u < .6 && nx) n.p = near(Math.round((pv.p + nx.p) / 2), S_); // on arrondit la ligne
        else if (u < .75 && n.d >= .95 && nx) { const d = n.d / 2; n.d = d * .97; l.splice(i + 1, 0, { t: n.t + d, d: d * .97, p: stepBy(near(n.p, S_), nx.p >= n.p ? 1 : -1, S_) }); } // note de passage
        else if (u < .88 && n.d <= .55 && Math.abs(pv.t + pv.d - n.t) < .2) { pv.d = n.t + n.d - pv.t; l.splice(i, 1); } // on allège
        else { const b = Math.floor(n.t / B + .02), h = chordAt(cs, b * B), dn = q() < .5 ? 1 : -1; for (const x of l) if (Math.floor(x.t / B + .02) === b && x.t >= keepHead) { const s2 = scaleAt(key, chordAt(cs, x.t)); x.p = stepBy(near(x.p, s2), dn, s2); if (x.t < b * B + .05) x.p = near(x.p, tones(h)); } } } // on décale une mesure
      l = srt(l); K.push({ l, z: score(l) }); }
    P = [...P, ...K].sort((a, b) => a.z - b.z).filter((x, i, a) => !i || Math.abs(x.z - a[i - 1].z) > 1e-6).slice(0, 10); }
  return P[0];
}
// Variantes d'un motif : une idée par variante, tenue du début à la fin
const IDEAS = { orne: 'Ornée', epure: 'Épurée', rythme: 'Rythme changé', reponse: 'Nouvelle fin de phrase', marche: 'En marche', registre: 'Question et réponse' };
function feats(l, cs, key, B, len) { const n = l.length || 1; let c = 0, lp = 0, off = 0, tiny = 0; const g = l.map(x => degOf(x.p, key)); for (let i = 1; i < l.length; i++) { const s = Math.abs(l[i].t - Math.round(l[i].t)) < .05 ? 1 : 0; c += GRAM[s][i > 1 ? gi(g[i - 1] - g[i - 2]) : 15][gi(g[i] - g[i - 1])]; if (Math.abs(l[i].p - l[i - 1].p) >= 7) lp++; } for (const x of l) { if ((Math.abs(mod(x.t + .01, B)) < .05 || x.d >= 1) && !tones(chordAt(cs, x.t)).includes(mod(x.p, 12))) off++; if (x.d < .2) tiny++; } const ds = []; for (let b = 0; b < len / B - .01; b++) ds.push(l.filter(x => x.t >= b * B - .05 && x.t < (b + 1) * B - .05).length); const m = mean(ds); return { c: c / Math.max(1, l.length - 1), lp: lp / n, off: off / n, tiny: tiny / n, irr: Math.sqrt(mean(ds.map(x => (x - m) ** 2))) / (m || 1), amb: l.length ? Math.max(...l.map(x => x.p)) - Math.min(...l.map(x => x.p)) : 0 }; }
function alike(a, b) { // part du motif qu'on reconnaît : mêmes notes aux mêmes endroits, ou même dessin
  if (!a.length || !b.length) return 0; let same = 0; for (const n of a) if (b.some(x => Math.abs(x.t - n.t) < .13 && mod(x.p - n.p, 12) === 0)) same += n.d >= .9 ? 1.5 : 1; const w = sum(a.map(n => n.d >= .9 ? 1.5 : 1)); return same / w;
}
function idea(k, line, cs, key, B, len, q) {
  const o = line.map(n => ({ ...n })), nb = Math.round(len / B), bar = n => Math.floor(n.t / B + .02), sc = t => scaleAt(key, chordAt(cs, t)), fit = (p, t) => near(p, tones(chordAt(cs, t))), out = [], fig = q() < .5, up = q() < .55 ? 1 : -1;
  const gap = (i) => (o[i + 1] ? o[i + 1].t : len) - o[i].t, close = (l, t0, p0, T) => { // cadence conjointe sur une note stable
    const h = chordAt(cs, T - .1), st = [key.t, mod(key.t + (key.minor ? 3 : 4), 12), mod(key.t + 7, 12)].filter(p => tones(h).includes(p)), aim = near(p0, st.length ? st : tones(h)), hold = Math.min(2, Math.max(1, B / 2)), k_ = Math.max(1, Math.min(3, Math.round(T - hold - t0))), w = (T - hold - t0) / k_, d = p0 > aim ? 1 : -1; for (let j = 0; j < k_; j++) l.push({ t: t0 + j * w, d: w * .95, p: stepBy(near(aim, sc(t0)), d * (k_ - j), sc(t0 + j * w)) }); l.push({ t: T - hold, d: hold - .1, p: aim }); };
  if (k === 'orne') { // la même figure, sur les notes longues seulement
    o.forEach((n, i) => { const g = gap(i), nx = o[i + 1]; if (n.d < .9 || g < .95 || q() < .22) return out.push(n); const s = sc(n.t), D = Math.min(n.d, g);
      if (nx && Math.abs(degDiff(n.p, nx.p, s)) >= 2 && Math.abs(nx.p - n.p) <= 9 && g - D < .6) { const st = D >= 1.9 ? .5 : .5, dir = nx.p > n.p ? 1 : -1, m = Math.min(D >= 1.9 ? 2 : 1, Math.abs(degDiff(n.p, nx.p, s)) - 1); out.push({ ...n, d: g - m * st }); for (let j = 0; j < m; j++) out.push({ t: n.t + g - (m - j) * st, d: st * .95, p: stepBy(near(nx.p, s), -dir * (m - j), s) }); }
      else if (D >= 1.4) { const u = stepBy(near(n.p, s), fig ? 1 : -1, s); out.push({ ...n, d: D - 1 }, { t: n.t + D - 1, d: .48, p: u }, { t: n.t + D - .5, d: .48, p: n.p }); } else out.push(n); }); return out;
  }
  if (k === 'epure') { // les notes qui portent la phrase, élargies
    for (let b = 0; b < nb; b++) { const L = o.filter(n => bar(n) === b); if (!L.length) continue; const w = L.map(n => ({ n, w: n.d + (mod(n.t + .01, B) < .05 ? 2 : mod(n.t + .01, B / 2) < .05 ? 1 : 0) + (tones(chordAt(cs, n.t)).includes(mod(n.p, 12)) ? .8 : 0) })).sort((x, y) => y.w - x.w).slice(0, L.length > 4 ? 3 : Math.max(1, Math.min(2, L.length - 1))).map(x => x.n).sort((x, y) => x.t - y.t); out.push(...w); }
    out.forEach((n, i) => { const nx = out[i + 1]; n.d = Math.min(nx ? nx.t - n.t : len - n.t, bar(n) % 4 === 3 ? 3 : 4) * .96; }); return out;
  }
  if (k === 'rythme') { // mêmes notes, nouvelle démarche : pointé ou syncope, partout pareil
    const by = {}; o.forEach(n => (by[bar(n)] ||= []).push(n)); for (const b in by) { const L = by[b]; for (let i = 0; i < L.length; i++) { const n = L[i], m = L[i + 1]; if (fig && m && Math.abs(n.d - m.d) < .15 && Math.abs(m.t - n.t - n.d) < .15 && mod(n.t + .01, 1) < .05 && n.d >= .45 && n.d <= 1.1) { const D = m.t - n.t; out.push({ ...n, d: D * 1.5 * .96 }, { ...m, t: n.t + D * 1.5, d: Math.max(.2, m.d - D * .5) }); i++; } else if (!fig && n.d >= .9 && mod(n.t + .01, B) > .9 && mod(n.t + .01, 1) < .05 && !out.some(x => x.t + x.d > n.t - .45 && x.t > n.t - .6)) { const e = out[out.length - 1]; if (e && e.t + e.d > n.t - .5) e.d = Math.max(.2, n.t - .5 - e.t); out.push({ ...n, t: n.t - .5, d: n.d + .5 }); } else out.push(n); } } return out;
  }
  if (k === 'reponse' || k === 'registre') { // début intact, suite réinventée
    const P = nb >= 8 ? 4 : Math.max(2, Math.min(4, nb)), H = Math.max(1, Math.floor(P / 2)); for (let b = 0; b < nb; b += P) { const E_ = Math.min(nb, b + P), keep = o.filter(n => bar(n) >= b && bar(n) < b + H), rest = o.filter(n => bar(n) >= b + H && bar(n) < E_), odd = (b / P) % 2 === 1, oc = k === 'registre' && odd && mean(line.map(n => n.p)) < 74 ? 12 : 0; out.push(...keep.map(n => ({ ...n, p: n.p + oc }))); if (!keep.length || E_ - b <= H) { out.push(...rest); continue; }
      if (k === 'registre' && !odd) { out.push(...rest); continue; } const head = keep.filter(n => bar(n) === b), last = keep[keep.length - 1], ref = head.length ? head[0].p : last.p, mv = up * (1 + Math.floor(q() * 2)); let e = last.p + oc;
      for (let c = b + H; c < E_ - 1; c++) for (const n of head) { const t = n.t + (c - b) * B, s = sc(t); let p = stepBy(near(ref + oc, s), degDiff(ref, n.p, scale(key)) + mv * (c - b - H + 1), s); if (n.t - b * B < .05 || n.d >= 1) p = fit(p, t); out.push({ t, d: n.d, p }); e = p; } close(out, (E_ - 1) * B, e, E_ * B); } return out;
  }
  const P = nb >= 8 ? 4 : nb; for (let b = 0; b < nb; b += P) { const E_ = Math.min(nb, b + P), head = o.filter(n => bar(n) === b); if (head.length < 2) { out.push(...o.filter(n => bar(n) >= b && bar(n) < E_)); continue; } const ref = head[0].p; let e = ref; // marche : la cellule monte ou descend de degré en degré
    for (let c = b; c < E_ - 1; c++) for (const n of head) { const t = n.t + (c - b) * B, s = sc(t); let p = c === b ? n.p : stepBy(near(ref, s), degDiff(ref, n.p, scale(key)) + up * (c - b), s); if (c > b && (n.t - b * B < .05 || n.d >= 1)) p = fit(p, t); out.push({ t, d: n.d, p }); e = p; } close(out, (E_ - 1) * B, e, E_ * B); } return out;
}
function varyOn(theme, cs, key, B, len, fid, r, want) { // compose des variantes selon chaque idée, garde les meilleures, puis en retient une
  const line = topLine(theme); if (line.length < 4) return null; const rest = theme.filter(n => !line.includes(n)), s0 = Math.floor(r() * 1e9), id = 'v' + JSON.stringify([s0, B, len, fid, want, key.t, key.minor, cs.map(c => [c.t, c.r, c.iv]), theme.map(n => [n.t, n.p, n.d, n.k])]), hit = PHR.get(id); if (hit) return Object.assign(hit.map(n => ({ ...n })), { idea: hit.idea });
  const F0 = feats(line, cs, key, B, len), aim = .42 + fid * .42, best = [];
  const nb = Math.round(len / B), sc = k => l => { if (l.length < 3) return 1e9; const f = feats(l, cs, key, B, len), a = alike(line, l), fin = l[l.length - 1], T = tones(chordAt(cs, Math.min(len - .1, fin.t))), R = {}; let rp = 0; for (let b = 0; b < nb; b++) { const x = l.filter(n => n.t >= b * B - .05 && n.t < (b + 1) * B - .05).map(n => Math.round((n.t - b * B) * 4)).join(); if (R[x]) rp++; R[x] = 1; }
    return .9 * f.c + 45 * Math.max(0, f.lp - F0.lp - .02) + 34 * Math.max(0, f.off - F0.off * .6) + 34 * Math.max(0, f.tiny - F0.tiny) + 7 * Math.max(0, f.irr - F0.irr - .1) + .8 * Math.max(0, f.amb - Math.max(13, F0.amb + 1)) + 26 * Math.abs(a - (k === 'epure' ? Math.min(aim, .55) : aim)) + (a > .95 ? 25 : 0) + (fin.d < .9 ? 4 : 0) + (T.includes(mod(fin.p, 12)) ? 0 : 5) + 5 * Math.max(0, .3 - rp / nb); };
  for (const k of want ? [want] : Object.keys(IDEAS)) { const pop = []; for (let v = 0; v < 12; v++) { const l = idea(k, line, cs, key, B, len, rng('va', k, s0, v)).filter(n => n.t < len - .05).sort((x, y) => x.t - y.t); if (l.length >= 3) pop.push(l); } if (!pop.length) continue; const b = breed(pop, sc(k), cs, key, B, len, rng('br', k, s0), 7, k === 'reponse' || k === 'registre' ? B : 0); best.push({ ...b, k }); }
  if (!best.length) return null; best.sort((x, y) => x.z - y.z); const ok = best.filter(x => x.z < best[0].z + 5).slice(0, 4), w = ok[Math.floor(rng('vk', s0)() * ok.length)], k0 = line[0].k;
  const out = w.l.map(n => { const m = line.find(x => Math.abs(x.t - n.t) < .05 && x.p === n.p); return { t: n.t, d: n.d, p: n.p, ...(k0 === undefined ? {} : { k: m ? m.k : k0 }), ...(m ? { o: 1 } : {}) }; });
  for (const n of rest) { const t = tones(chordAt(cs, n.t)), l = w.l.find(x => x.t <= n.t + .05 && x.t + x.d > n.t + .05); if (t.includes(mod(n.p, 12)) && (!l || l.p - n.p >= 3)) out.push({ ...n, o: 1 }); } out.sort((x, y) => x.t - y.t || y.p - x.p); if (PHR.size > 400) PHR.clear(); out.idea = w.k; PHR.set(id, Object.assign(out.map(n => ({ ...n })), { idea: w.k })); return out;
}
function duet(ns, x) { // note d'un contre-chant : mouvement contraire, pas de quintes ni d'octaves parallèles, peu de sauts
  if (ns.length < 3) return 1e9; const M = topLine(x.mel), at = t => { let z = null; for (const n of M) { if (n.t > t + .05) break; if (n.t + n.d > t + .05) z = n; } return z; }; let bad = 0, con = 0, k = 0, jump = 0, still = 0;
  for (let i = 1; i < ns.length; i++) { const a = ns[i - 1], b = ns[i], u = at(a.t), v = at(b.t), dv = b.p - a.p; if (Math.abs(dv) > 7) jump++; if (!dv) still++; if (!u || !v) continue; const du = v.p - u.p, i1 = mod(u.p - a.p, 12), i2 = mod(v.p - b.p, 12); k++; if (du && dv && i1 === i2 && [0, 7].includes(i1)) bad++; if (du * dv < 0) con++; }
  return 9 * bad / (k || 1) - 3 * con / (k || 1) + 4 * jump / ns.length + 3 * Math.max(0, still / ns.length - .15) + (ns.length < x.len / x.B * .7 ? 1 : 0);
}
function develop(mel, cs, key, bars, B, fid, r) {
  const cells = cellsOf(mel, B); if (!cells.length) return []; const ps = mel.map(n => n.p), lo = Math.min(...ps) - 3, hi = Math.max(...ps) + 4, ctr = mean(ps), out = [];
  const a = cells[Math.floor(r() * Math.min(3, cells.length))], b = r.pick(cells), plan = [];
  for (let i = 0; i < bars; i++) plan.push(i % 4 === 3 ? 'cad' : i % 4 === 2 ? (r() < .5 ? 'b' : 'a') : 'a');
  let sh = 0; const dir = r() < .6 ? 1 : -1;
  plan.forEach((k, i) => {
    const t0 = i * B, src = k === 'b' ? b : a, sc = scaleAt(key, chordAt(cs, t0));
    if (k === 'cad') { // fin de phrase : le début de la cellule puis une note tenue
      const h = src.slice(0, 2).filter(n => n.t < B / 2), st = out.length ? out[out.length - 1].p : ctr, ch = chordAt(cs, t0 + B / 2);
      h.forEach((n, j) => out.push({ t: t0 + n.t, d: n.d, p: near(st + (j ? -2 : 0), scaleAt(key, chordAt(cs, t0 + n.t))) }));
      const t = Math.max(...h.map(n => n.t + .5), 0); const t1 = Math.min(B - 1, Math.ceil(t)); out.push({ t: t0 + t1, d: Math.max(.9, B - t1 - .3), p: near(out.length ? out[out.length - 1].p : st, tones(ch)) }); sh = 0; return;
    }
    const inv = fid < .6 && r() < (.6 - fid) * 1.2, ref = src[0].p; let base = stepBy(ref, dir * sh, sc); sh += r() < .5 ? 1 : 2;
    while (base > hi - 2) base -= 12; while (base < lo) base += 12; if (Math.abs(base - ctr) > 9) base += base > ctr ? -12 : 12;
    let shift = 0; const line = src.map(n => { const c = chordAt(cs, t0 + n.t), s2 = scaleAt(key, c); let p = stepBy(near(base, s2), degDiff(ref, n.p, scale(key)) * (inv ? -1 : 1), s2); return { t: t0 + n.t, d: n.d, p, c, s: n.t % 1 < .05 && n.d > .6 || n.t < .05 }; });
    const mx = Math.max(...line.map(n => n.p)), mn = Math.min(...line.map(n => n.p)); if (mx > hi) shift = -12; else if (mn < lo - 2) shift = 12;
    for (const n of line) out.push({ t: n.t, d: n.d, p: n.s ? near(n.p + shift, tones(n.c)) : n.p + shift });
  });
  return out;
}
/* ---------- Couches ajoutées ---------- */
const G = {
  pad(c, L, r) {
    let prev = null; const out = [], open = c.p.chords.length > 0;
    for (const s of merge(c.cs.map(x => x))) {
      let v;
      if (open) { const q = inR(48 + s.r, 41, 52); v = [q, q + s.iv[2], q + 12 + s.iv[1]]; if (v[2] > 64) v[2] -= 12; }
      else {
        const pc = [...new Set(allT(s))]; let best = 1e9;
        for (let st = 48; st < 60; st++) if (pc.includes(st % 12)) {
          const w = [st]; let q = st; while (w.length < Math.min(4, Math.max(3, pc.length))) { q++; if (pc.includes(q % 12)) w.push(q); }
          if (w.length === 4 && w[1] - w[0] < 3) w[0] -= 0; const co = Math.abs(mean(w) - 57) * .6 + (prev ? sum(w.map(x => Math.min(...prev.map(y => Math.abs(x - y))))) : 0) + (w.some((x, i) => i && x - w[i - 1] === 1) ? 4 : 0);
          if (co < best) { best = co; v = w; }
        }
        if (c.eff > .75) v = [...v, v[0] + 12 < 72 ? v[0] + 12 : v[1]];
      }
      if (c.open && v.length > 2) { const th = mod(s.r + s.iv[1], 12), w = v.filter(p => mod(p, 12) !== th); if (w.length > 1 && mod(s.t, 4 * c.B) < 3 * c.B - .01) v = w; } // quintes à vide, tierce gardée en fin de phrase
      v = [...new Set(v)]; prev = v; for (const p of v) out.push({ t: s.t, d: s.d * .98, p });
    }
    return out;
  },
  bass(c, L, r) {
    const out = [], busy = c.ost.length || c.p.srcbass.length, d = L.dens;
    c.cs.forEach((s, i) => {
      const nx = c.cs[i + 1], root = inR(s.r + 36, 31, 42);
      if (L.drone > .45 && c.drone) { const q = inR(c.key.t + 36, 31, 42); if (allT(s).some(x => [1, 11].includes(mod(x - q, 12)))) out.push({ t: s.t, d: s.d * .96, p: root }); else out.push({ t: s.t, d: s.d * .98, p: q }); return; }
      for (let t = s.t; t < s.t + s.d - .01; t += c.B) {
        const l = Math.min(c.B, s.t + s.d - t), last = t + c.B >= s.t + s.d - .01, ap = nx && last && nx.r !== s.r && l >= 2 && !busy && r() < .25 + d * .6;
        if (c.syn && !busy && l === 4 && d >= .35) { [[0, 1.4, 0], [1.5, 1.4, 0], [3, .9, 1]].forEach(([a, b, k]) => out.push({ t: t + a, d: b * (1 - L.stac * .45), p: k ? inR(root + s.iv[2], 31, 46) : root })); continue; }
        if (busy || d < .35 || l < 2) { out.push({ t, d: l * .96, p: root }); continue; }
        const e = ap ? l - 1 : l, ff = inR(root + s.iv[2], 31, 46);
        if (d > .75 && c.eff > .55) for (let x = 0; x < e - .01; x += .5) out.push({ t: t + x, d: .42, p: x % 2 === 1.5 ? inR(root + 12, 36, 50) : root });
        else if (e >= 3) out.push({ t, d: e / 2 + (d < .55 ? .5 : 0) - .05, p: root }, { t: t + e / 2 + (d < .55 ? .5 : 0), d: e / 2 - (d < .55 ? .5 : 0) - .05, p: ff });
        else out.push({ t, d: e * .95, p: root });
        if (ap) { const tg = inR(nx.r + 36, 31, 42); out.push({ t: t + l - 1, d: .9, p: stepBy(near(tg, scaleAt(c.key, s)), tg > root ? -1 : 1, scaleAt(c.key, s)) }); }
      }
    });
    return out;
  },
  arp(c, L, r) {
    const f = rng('arp', L.seed), shape = f.pick(['up', 'updown', 'alberti', 'wide', 'down']), occ = c.ost.length > 0, out = [];
    let st = L.dens < .3 ? 1 : L.dens < .72 || c.eff < .5 ? .5 : .25; if (occ) st = Math.max(st * 2, .5);
    const mlo = c.mel.length ? Math.min(...c.mel.map(n => n.p)) : 67, hi = occ ? 79 : clamp(mlo + 2, 62, 74), lo = occ ? 60 : hi - 19;
    for (const s of c.cs) {
      const pc = [...new Set(allT(s))], pool = []; for (let p = lo; p <= hi; p++) if (pc.includes(p % 12)) pool.push(p);
      const ro = pool.findIndex(p => p % 12 === s.r % 12), P = pool.slice(Math.max(0, ro)), k = P.length; if (k < 2) continue;
      const sq = shape === 'up' ? P : shape === 'down' ? [...P].reverse() : shape === 'updown' ? [...P, ...P.slice(1, -1).reverse()] : shape === 'alberti' ? [P[0], P[Math.min(2, k - 1)], P[1], P[Math.min(2, k - 1)]] : [P[0], P[Math.min(2, k - 1)], P[Math.min(4, k - 1)], P[Math.min(3, k - 1)]];
      if (c.syn && sq.length > 3) sq.length = 3; let i = 0; for (let t = s.t; t < s.t + s.d - .01; t += st, i++) {
        const p = sq[i % sq.length]; if (r() < .1 * (1 - L.dens) && i % 4) continue;
        if (sounding(c.mel, t).some(n => Math.abs(n.p - p) === 1 || n.p === p)) continue; out.push({ t, d: Math.min(st * (1.6 - L.stac * 1.1), s.t + s.d - t), p });
      }
    }
    return out;
  },
  counter(c, L, r) {
    const out = [], mel = c.mel, m = mel.length ? mean(mel.map(n => n.p)) : 67, lo = Math.round(clamp(m - 18, 46, 62)), hi = lo + 14; let prev = lo + 8;
    const head = c.p.theme.slice(0, 5), hs = head.slice(1).map((n, i) => clamp(degDiff(head[i].p, n.p, scale(c.key)), -2, 2));
    const gaps = []; for (let i = 0; i <= mel.length; i++) { const a = i ? mel[i - 1].t + .5 : 0, b = i < mel.length ? mel[i].t : c.len; if (b - a >= 1.4 && (!i || b - mel[i - 1].t >= 1.9)) gaps.push([Math.ceil(a * 2 - .02) / 2, b]); }
    const pickT = (t, ch, bias) => { const snd = sounding(mel, t).map(n => n.p % 12); let b = prev, bs = 1e9; for (let p = lo; p <= hi; p++) if (allT(ch).includes(p % 12)) { const s = Math.abs(p - prev - (bias || 0)) + (p === prev ? 1.5 : 0) + (snd.includes(p % 12) ? 3 : 0) + (p % 12 === ch.r % 12 ? 1.2 : 0) + (snd.some(q => mod(q - p, 12) === 1 || mod(p - q, 12) === 1) ? 9 : 0) + r() * 1.5; if (s < bs) { bs = s; b = p; } } return b; };
    const pts = new Set(c.cs.map(s => s.t)); for (let t = 0; t < c.len; t += L.dens > .55 ? 2 : c.B) pts.add(t);
    const T = [...pts].sort((a, b) => a - b).filter((t, i, a) => !i || t - a[i - 1] > .9);
    T.forEach((t, i) => {
      const e = i + 1 < T.length ? T[i + 1] : c.len, g = gaps.find(q => q[0] < e && q[1] > t), use = g && r() < .35 + L.dens * .7; const ch = chordAt(c.cs, t);
      if (use) {
        const a = Math.max(t, g[0]), b = Math.min(e, g[1]); if (a - t > .4) { prev = pickT(t, ch); out.push({ t, d: a - t - .05, p: prev }); }
        const st = b - a >= 3 && L.dens < .5 ? 1 : .5, k = Math.floor((b - a) / st + .01); if (k < 2) { prev = pickT(a, chordAt(c.cs, a)); out.push({ t: a, d: b - a, p: prev }); return; }
        const q = Math.min(k, 5); let p = prev = pickT(a, chordAt(c.cs, a));
        for (let j = 0; j < q; j++) { const x = a + j * st, cc = chordAt(c.cs, x), s2 = scaleAt(c.key, cc); if (j) p = stepBy(p, (hs[(j - 1) % (hs.length || 1)] || 1) * (p > hi - 2 ? -1 : 1), s2); if (p > hi + 2) p -= 12; if (p < lo - 2) p += 12; if (j === q - 1) p = near(p, tones(cc)); out.push({ t: x, d: j === q - 1 ? Math.max(st, b - x) * .95 : st * .9, p }); }
        prev = p;
      } else { prev = pickT(t, ch); out.push({ t, d: (e - t) * .96, p: prev }); }
    });
    return out;
  },
  echo(c, L) { // reprend la fin des phrases dans les silences
    const out = [], M = c.mel; M.forEach((n, i) => { const e = i + 1 < M.length ? M[i + 1].t : c.len; if (e - n.t < 2) return;
      let a = i; while (a > 0 && i - a < 2 && n.t - M[a - 1].t <= 2) a--; const g = M.slice(a, i + 1), st = Math.ceil(n.t + .99), up = n.p < 72 ? 12 : -12;
      g.forEach((q, j) => { const t = st + q.t - g[0].t; if (t < e - .2) out.push({ t, d: Math.min(j === g.length - 1 ? 1.5 : q.d, e - t), p: near(q.p + up, scaleAt(c.key, chordAt(c.cs, t))), a: -4 * j }); }); });
    return out;
  },
  puls(c, L) { // notes répétées courtes, façon cordes spiccato
    const f = rng('puls', L.seed), st = L.dens > .8 && c.eff > .6 ? .25 : .5, k = Math.round(c.B / st), mask = [], out = [];
    for (let i = 0; i < k; i++) mask.push(i === 0 || (c.syn && c.B === 4 ? (i * st) % 1.5 === 0 : i * st % c.u === 0) ? 2 : f() < .45 + L.dens * .5 ? 1 : 0);
    for (let i = 0; i * st < c.len - .01; i++) { const h = mask[i % k]; if (!h) continue; const t = i * st, s = chordAt(c.cs, t), q = inR(s.r + 48, 48, 57); out.push({ t, d: st * .55, p: q, a: h === 2 ? 5 : -6 }); if (h === 2) out.push({ t, d: st * .55, p: q + s.iv[2], a: 0 }); else if (f() < .3) out[out.length - 1].p = q + s.iv[1]; }
    return out;
  },
  double(c, L) {
    const m = mean(c.mel.map(n => n.p)), six = rng('dbl', L.seed)() < .25 + L.coul * .5, up = m < 72 && !six;
    return c.mel.filter(n => n.d >= .3).map(n => { let p = n.p + (up ? 12 : -12); if (six) { const s = scaleAt(c.key, chordAt(c.cs, n.t)); p = stepBy(n.p, -5, s); if (n.d >= .7) { const q = tones(chordAt(c.cs, n.t)); if (!q.includes(p % 12)) p = near(p, q); } } return { ...n, p }; });
  },
  bells(c, L, r) {
    const out = []; for (let t = 0; t < c.len - .01; t += c.B) {
      if (r() > .35 + L.dens * .5) continue; const ch = chordAt(c.cs, t), P = []; for (let p = 79; p <= 93; p++) if (allT(ch).includes(p % 12)) P.push(p);
      const o = r.pick([0, .5, 1, c.B / 2, c.B / 2 + .5]), i = Math.floor(r() * P.length), k = r() < L.dens ? 3 : r() < .6 ? 2 : 1;
      for (let j = 0; j < k; j++) if (t + o + j * .5 < c.len) { const q = chordAt(c.cs, t + o + j * .5), p = near(P[mod(i - j, P.length)], tones(q)); out.push({ t: t + o + j * .5, d: j === k - 1 ? 1.5 : .5, p }); }
    } return out;
  },
  timp(c, L, r) {
    const out = [], n = Math.round(c.len / c.B), k = rng('timp', L.seed), alt = k() < .5;
    for (let b = 0; b < n; b++) {
      const t = b * c.B, ch = chordAt(c.cs, t), p = inR(ch.r + 36, 40, 51); out.push({ t, d: 1, p });
      if (c.eff > .78 && c.B >= 3) { out.push({ t: t + c.B - 1, d: .45, p }); if (alt || L.dens > .6) out.push({ t: t + c.B - .5, d: .45, p }); }
      if (b === n - 1 && c.up && c.B >= 3) { const l = inR(chordAt(c.cs, t + c.B - .1).r + 36, 40, 51); while (out.length && out[out.length - 1].t >= t + c.B / 2) out.pop(); for (let x = c.B / 2; x < c.B - .01; x += .25) out.push({ t: t + x, d: .24, p: l, a: (x - c.B / 2) * 9 - 12 }); }
    } return out;
  },
  perc(c, L, r) {
    if (c.pk) return groove(c, L, r);
    const f = rng('perc', L.seed), pat = [], st = L.dens > .6 ? .5 : 1, n = Math.round(c.len / c.B), out = [];
    for (let x = 0; x < c.B - .01; x += st) { if (x === 0) pat.push([x, 36, 6], [x, 41, 0]); else if (c.syn && c.B === 4) { if (x === 3) pat.push([1.5, 41, 3], [3, 41, 3]); else if (x !== 1.5 && f() < L.dens * .6) pat.push([x, f.pick([43, 45, 47]), -12]); } else if (x === c.B / 2) pat.push([x, 41, 2]); else if (f() < .25 + L.dens * .5) pat.push([x, f.pick([43, 45, 41, 47]), -8]); }
    for (let b = 0; b < n; b++) {
      if (b === 0 && c.eff > .7) out.push({ t: 0, d: 2, p: 49, a: 0 });
      if (b % 4 === 3 || b === n - 1) { out.push({ t: b * c.B, d: .4, p: 36, a: 4 }); for (let x = c.B / 2; x < c.B - .01; x += L.dens > .5 ? .25 : .5) out.push({ t: b * c.B + x, d: .2, p: [47, 45, 43, 41][Math.min(3, Math.floor((x - c.B / 2) / (c.B / 2) * 4))], a: -10 + (x - c.B / 2) * 7 }); }
      else for (const [x, p, a] of pat) out.push({ t: b * c.B + x, d: .4, p, a });
    } return out;
  }
};

/* ---------- Assemblage ---------- */
function initLayers(m, M) {
  const L = {}; if (m.av === 2) { for (const y of layersOf(m)) L[y.id] = y.src ? { prog: m.tracks[y.k].prog, vol: clamp(m.tracks[y.k].vol, 40, 110), mute: 0, solo: 0, lock: null, seed: 1 } : { prog: y.id === 'timp' ? 47 : M.i[y.id] || 0, vol: 88, mute: 0, solo: 0, lock: null, seed: 1 }; L.theme = { lock: null, seed: 1 }; return L; }
  for (const y of LAYERS) { const k = y.src && m.tracks.find(q => q.role === y.id); if (y.src && !k) continue; L[y.id] = { prog: k ? k.prog : y.id === 'timp' ? 47 : M.i[y.id] || 0, vol: y.id === 'theme' ? 110 : k ? clamp(k.vol, 60, 105) : 88, mute: 0, solo: 0, lock: null, seed: 1 }; }
  return L;
}
/* ---------- Silences voulus ---------- */
function rests(m, min) { // moments où plus rien ne sonne dans l'original, et solos qui sortent d'un silence
  const ns = m.tracks.filter(k => k.role !== 'off').flatMap(k => k.notes.map(n => ({ a: n.t, b: n.t + n.d, r: m.av === 2 ? m.tracks.indexOf(k) : k.role }))).sort((x, y) => x.a - y.a), out = []; let e = ns.length ? ns[0].b : 0;
  for (const n of ns) { if (n.a - e >= min) {
      out.push({ a: e, b: n.a, k: 'silence' }); // qui rejoue seul après ce silence ?
      if (n.a - e >= 1.5) { const o = ns.find(x => x.a >= n.a - .01 && x.r !== n.r), z = Math.min(o ? o.a : 1e9, n.a + 4 * m.B), alone = !ns.some(x => x.r !== n.r && x.b > n.a + .05 && x.a < n.a); if (alone && z - n.a >= m.B) out.push({ a: n.a, b: z, k: 'solo' }); else if (m.av === 2) out.push({ a: n.a, b: n.a + m.B, k: 'entry' }); } }
    e = Math.max(e, n.b); }
  return out;
}
function quietOf(m, bi, kind, air, L = 0) { // zones à laisser vides dans une section, en temps depuis son début
  if (air && m.av === 2 && ['intro', 'develop', 'break', 'outro'].includes(kind)) {
    const b = m.blocks[bi], s = b.s * m.B, len = b.len * m.B, q = rests(m, 2.5 - 2 * air).filter(z => z.k === 'silence').map(z => ({ k: 'silence', a: Math.max(0, z.a - s), b: Math.min(len, z.b - s) })).filter(z => z.b - z.a > .5);
    if (sum(q.map(z => z.b - z.a)) / len < .12) return { z: [], bare: false };
    const o = [], end = kind === 'outro' ? L - m.B : L; for (let a = 0; a < end; a += len) for (const z of q) if (a + z.a < end - .5) o.push({ k: 'silence', a: a + z.a, b: Math.min(end, a + z.b) }); return { z: o, bare: false, mel: true };
  }
  if (!air || !['theme', 'variation', 'climax'].includes(kind)) return { z: [], bare: false };
  const b = m.blocks[bi], s = b.s * m.B, len = b.len * m.B, cut = min => rests(m, min).map(q => ({ k: q.k, a: Math.max(0, q.a - s), b: Math.min(len, q.b - s) })).filter(q => q.b - q.a > .3 && (q.k === 'silence' || kind === 'theme'));
  const fine = cut(.5).filter(q => q.k === 'silence'), P_ = m.av === 2 && kind === 'theme' ? partsOf(m, bi) : 0, bare = sum(fine.map(q => q.b - q.a)) / len >= .35 || (P_ && !['theme', 'chords', 'ost', 'srcbass', 'accent', 'voice'].some(r => P_[r].length)); // passage volontairement dépouillé
  return { z: cut(bare ? .5 : 2.5 - 2 * air), bare };
}

/* ---------- Goûts et variantes ---------- */
const KNOBS = ['dens', 'coul', 'fid', 'aud'], GENL = LAYERS.filter(y => !y.src).map(y => y.id);
function taste(votes, kind) { // avis {k, y: ±1, d: écarts, on: pistes ajoutées présentes} -> penchants
  const o = { dens: 0, coul: 0, fid: 0, aud: 0 }, b = {}, q = v => !kind || v.k === kind ? 1 : .4, W = sum(votes.map(q)); if (!W) return { o, b, n: 0 };
  const mixed = votes.some(v => v.y > 0) && votes.some(v => v.y < 0), my = mixed ? sum(votes.map(v => v.y * q(v))) / W : 0;
  for (const k of KNOBS) o[k] = clamp(sum(votes.map(v => v.y * (v.d[k] || 0) * q(v))) / (W + 2) * 1.6, -35, 35);
  if (mixed) for (const y of GENL) { const m = sum(votes.map(v => q(v) * (v.on.includes(y) ? 1 : 0))) / W; b[y] = clamp(sum(votes.map(v => q(v) * (v.y - my) * ((v.on.includes(y) ? 1 : 0) - m))) / (W + 4) * 1.4, -.25, .25); }
  return { o, b, n: votes.length };
}
const PROFILES = [['Voisine', 'proche de ta version', 0, 0, 0, 0, 0], ['Épurée', 'moins de notes, plus d’air', -28, -8, 10, -10, -.12], ['Fournie', 'plus de notes et de pistes', 26, 8, 0, 5, .12], ['Osée', 'accords et rythmes inattendus', 0, 18, -22, 40, 0]];
function variants(st, votes, no) {
  return PROFILES.map(([name, desc, ...z], vi) => { const secs = {}; const calm = 1 / (1 + votes.length / 30);
    st.form.forEach(s => { const r = rng('var', no, vi, s.id), T = taste(votes, s.kind), o = { ls: 1 + Math.floor(r() * 9e5), b: {} };
      KNOBS.forEach((k, j) => o[k] = Math.round(clamp(z[j] + T.o[k] + (r() - .5) * 18 * calm, -60, 60)));
      for (const y of GENL) o.b[y] = +(clamp(z[4] + (T.b[y] || 0) + (r() - .5) * .28 * calm, -.4, .4)).toFixed(3);
      secs[s.id] = { seed: 1 + Math.floor(r() * 9e5), o }; });
    return { name, desc, secs }; });
}
const withVariant = (st, v) => ({ ...st, form: st.form.map(s => v.secs[s.id] ? { ...s, ...v.secs[s.id] } : s) });
function tasteWords(T) { const w = [], a = (x, t, p, n) => x > t ? w.push(p) : x < -t && w.push(n);
  a(T.o.dens, 4, 'plus fourni', 'plus aéré'); a(T.o.coul, 4, 'harmonies plus riches', 'harmonies plus simples'); a(T.o.fid, 4, 'mélodie plus intacte', 'mélodie plus libre'); a(T.o.aud, 5, 'plus osé', 'plus sage');
  Object.entries(T.b).filter(([, x]) => Math.abs(x) > .07).sort((p, q) => Math.abs(q[1]) - Math.abs(p[1])).slice(0, 3).forEach(([y, x]) => w.push((x > 0 ? 'davantage : ' : 'moins : ') + LAYERS.find(l => l.id === y).name.toLowerCase())); return w; }

/* ---------- Relecture ---------- */
const HARSH = (a, b) => { const i = Math.abs(a - b); return i % 12 === 1 || i === 11; }, SRCI = LAYERS.filter(y => y.src && y.id !== 'drums').map(y => y.id), GENI = ['bass', 'timp', 'pad', 'counter', 'double', 'puls', 'arp', 'echo', 'bells'];
const grid = () => { const g = {}; return { add(n) { for (let b = Math.floor(n.t); b < n.t + n.d; b++) (g[b] ||= []).push(n); }, near(n) { const s = new Set(); for (let b = Math.floor(n.t); b < n.t + n.d; b++) for (const x of g[b] || []) s.add(x); return s; } }; };
const ovl = (a, b) => Math.min(a.t + a.d, b.t + b.d) - Math.max(a.t, b.t);
function frictions(out, SI = SRCI) { const g = grid(); let c = 0; for (const k of [...SI, ...GENI]) { for (const n of out[k] || []) if (!SI.includes(k) && !n.h) for (const x of g.near(n)) if (HARSH(n.p, x.p) && ovl(n, x) > .4) { c++; break; } for (const n of out[k] || []) g.add(n); } return c; }
function polish(out, secs, amt, SI = SRCI) { // déplace, raccourcit ou retire les notes ajoutées qui frottent ; tes notes ne bougent jamais
  const g = grid(), lim = 1.3 - amt * 1.1; for (const k of SI) for (const n of out[k] || []) g.add(n); for (const k of GENI) for (const n of out[k] || []) if (n.h) g.add(n);
  for (const k of GENI) if (out[k]) out[k] = out[k].filter(n => {
    if (n.h) return true;
    const nb = [...g.near(n)], bad = p => nb.some(x => HARSH(p, x.p) && ovl({ ...n, p }, x) > lim), mud = p => p < 50 && nb.some(x => x.p < 50 && x.p !== p && Math.abs(x.p - p) < 5 && ovl(n, x) > .5 && k !== 'bass');
    let ok = !bad(n.p) && !mud(n.p);
    if (!ok) { const s = secs.find(s => n.t < s.t0 + s.len) || secs[secs.length - 1], pc = allT(chordAt(s.cs, n.t - s.t0)).map(x => mod(x + (s.tr || 0), 12)); for (const d of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) { const p = n.p + d; if (pc.includes(mod(p, 12)) && !bad(p) && !mud(p) && !nb.some(x => x.p === p)) { n.p = p; ok = true; break; } } }
    if (!ok) { const t = Math.min(...nb.filter(x => HARSH(n.p, x.p) && ovl(n, x) > lim).map(x => x.t)); if (t - n.t > .4 && t < 1e9) { n.d = t - n.t; ok = !mud(n.p); } }
    if (ok) g.add(n); return ok; });
}
function inspect(m) { // points douteux du fichier d'origine
  const out = [], sc = scale(m.key), nm = p => FR[mod(p, 12)], at = t => `mesure ${Math.floor(t / m.B + 1e-6) + 1}, temps ${(Math.floor(mod(t + 1e-6, m.B) * 100) / 100 + 1).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')}`;
  const all = m.tracks.flatMap(k => k.role === 'off' ? [] : k.notes); if (!all.length) return out;
  const cnt = {}; for (const k of m.tracks) if (!['drums', 'off', 'fx'].includes(k.role)) for (const n of k.notes) cnt[n.p % 12] = (cnt[n.p % 12] || 0) + 1; const free = chroma(m) > .08, loc = {}; if (m.av === 2) for (const n of all) if (!sc.includes(n.p % 12)) (loc[Math.floor(n.t / m.B + 1e-6)] ||= new Set()).add(n.p % 12);
  const off = (t, s) => Math.abs(t - Math.round(t / s) * s); let st = 0; for (const s of [1, .5, 1 / 3, .25, 1 / 6, .125]) if (all.filter(n => off(n.t, s) < .035).length / all.length >= .8) { st = s; break; }
  const end = Math.max(...all.map(n => n.t + n.d)), role = {}; for (const r in ROLE) role[r] = m.tracks.filter(k => k.role === r).flatMap(k => k.notes); const cs = detectChords(role, end, m.key, m.B, m.chrom, m.av);
  m.tracks.forEach((k, i) => { if (k.role === 'off' || (m.av === 2 && ['fx', 'drums'].includes(k.role))) return; const seen = {}, ons = [...new Set(k.notes.map(n => n.t))].sort((a, b) => a - b), lap = k.notes.map(n => { const x = ons.filter(t => t > n.t + .05 && t < n.t + n.d - 1); return x.length ? x[0] : 0; }), few = lap.filter(Boolean).length <= Math.max(1, k.notes.length * .06);
    k.notes.forEach((n, j) => { const id = i + ':' + j, gi = i, w = k.name || ROLE[k.role];
      if (st && off(n.t, st) >= .035 && off(n.t, .25) >= .035 && off(n.t, 1 / 3) >= .035 && (m.av !== 2 || (off(n.t, 1 / 6) >= .035 && off(n.t, .125) >= .035))) { const t = Math.round(n.t / Math.min(st, .25)) * Math.min(st, .25); out.push({ id: id + 'r', k: 'Rythme', w, s: `${at(n.t)} : ${nm(n.p)} à côté de la grille`, fx: 'recaler', do: x => x.t = t }); }
      if (k.role !== 'drums') {
        const c = chordAt(cs, n.t), nx = k.notes.find(x => x.t > n.t + .05), pass = n.d <= .55 && nx && Math.abs(nx.p - n.p) <= 2;
        if (!free && !(loc[Math.floor(n.t / m.B + 1e-6)]?.size > 1) && cnt[n.p % 12] < 3 && !sc.includes(n.p % 12) && !tones(c).includes(n.p % 12) && !pass) { const p = near(n.p, sc); out.push({ id: id + 'h', k: 'Harmonie', w, s: `${at(n.t)} : ${nm(n.p)} hors tonalité`, fx: `mettre ${nm(p)}`, do: x => x.p = p }); }
        else if (!free) { const z = m.tracks.flatMap((q, qi) => q.role === 'off' || q.role === 'drums' || qi === i ? [] : q.notes).find(x => Math.abs(x.p - n.p) === 1 && ovl(x, n) >= .7); if (z && k.role !== 'theme' && !tones(c).includes(n.p % 12)) { const p = near(n.p, tones(c)); out.push({ id: id + 'h', k: 'Harmonie', w, s: `${at(n.t)} : ${nm(n.p)} frotte contre ${nm(z.p)}`, fx: `mettre ${nm(p)}`, do: x => x.p = p }); } }
      }
      if (lap[j] && few && k.role !== 'theme') out.push({ id: id + 'l', k: 'Durée', w, s: `${at(n.t)} : ${nm(n.p)} tenu sur ${n.d.toFixed(1).replace('.', ',')} temps, déborde sur la suite`, fx: 'raccourcir', do: x => x.d = Math.max(.3, lap[j] - n.t) });
      const q = seen[n.p]; if (q && q.t + q.d > n.t + .03) { const z = q; out.push({ id: id + 'd', k: 'Doublon', w, s: `${at(n.t)} : ${nm(n.p)} joué deux fois en même temps`, fx: 'retirer le doublon', do: x => Math.abs(z.t - x.t) < .03 ? x.del = 1 : x.cut = z }); } seen[n.p] = n;
    }); });
  return out;
}
function applyFix(m, iss, fix) { for (const q of iss) if (fix[q.id]) { const [i, j] = q.id.split(':'); const n = m.tracks[i].notes[parseInt(j)]; q.do(n); if (n.cut) { n.cut.d = Math.max(.1, n.t - n.cut.t); delete n.cut; } } for (const k of m.tracks) { k.notes = k.notes.filter(n => !n.del); k.notes.sort((a, b) => a.t - b.t || a.p - b.p); } }
/* ---------- Dans le temps : courbes et ambiances ---------- */
const CURVES = { int: 'Intensité', aud: 'Audace', dens: 'Densité', coul: 'Harmonie', fid: 'Fidélité', air: 'Respiration', tempo: 'Tempo' };
const lensOf = (m, form) => { let t = 0; return form.map(s => { const len = ['theme', 'variation', 'climax'].includes(s.kind) ? m.blocks[Math.min(s.b, m.blocks.length - 1)].len * m.B : s.bars * m.B, r = { id: s.id, t0: t, len }; t += len; return r; }); };
function pointsOf(m, st, k) { // points placés en temps absolus ; ils suivent leur partie quand on la déplace
  const c = st.curves && st.curves[k]; if (!c || !c.pts.length) return null; const L = lensOf(m, st.form), sh = k === 'int' ? 0 : (st.params[k] || 0) - c.base, lo = k === 'tempo' ? 30 : 0, hi = k === 'tempo' ? 240 : 100;
  const o = c.pts.map((p, i) => { const q = L.find(x => x.id === p.s); return q && { i, t: q.t0 + p.u * q.len, v: clamp(p.v + sh, lo, hi), h: p.h }; }).filter(Boolean).sort((a, b) => a.t - b.t || a.i - b.i); return o.length ? o : null;
}
const valueAt = (pts, t) => { let i = -1; while (i + 1 < pts.length && pts[i + 1].t <= t + 1e-6) i++; if (i < 0) return pts[0].v; const a = pts[i], b = pts[i + 1]; return !b || b.h ? a.v : a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t || 1); };
function regionsOf(m, st) { // ambiances successives : [{t, fade, tags, mix}]
  const L = lensOf(m, st.form); return (st.amb || []).map((r, i) => { const q = L.find(x => x.id === r.s); return q && { i, t: q.t0 + r.u * q.len, fade: (r.fade || 0) * m.B, tags: r.tags, mix: mixOf(r.tags) }; }).filter(r => r && r.t > .01).sort((a, b) => a.t - b.t);
}
function clock(a) { // temps musical <-> secondes
  const M = a.tmap || [{ t: 0, bpm: a.tempo }], S0 = [0]; for (let i = 1; i < M.length; i++) S0.push(S0[i - 1] + (M[i].t - M[i - 1].t) * 60 / M[i - 1].bpm);
  const sec = b => { let i = M.length - 1; while (i > 0 && M[i].t > b) i--; return S0[i] + (b - M[i].t) * 60 / M[i].bpm; }, beat = x => { let i = M.length - 1; while (i > 0 && S0[i] > x) i--; return M[i].t + (x - S0[i]) * M[i].bpm / 60; };
  return { sec, beat, total: sec(a.len) };
}
/* ---------- Mixage ---------- */
const DECAY = new Set([...Array(16).keys(), 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 45, 46, 47, 104, 105, 106, 107, 108, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 123, 127]);
const power = (t, n) => { const L = root.LOUD, pr = t.ch === 9 ? 128 : (n.g === undefined ? t.prog : n.g) | 0; if (!L) return -20 + 34 * Math.log10(n.v / 127); const r = L[pr], z = t.ch === 9 ? 0 : clamp((n.p - 24) / 6, 0, 12), i = Math.floor(z), x = r[i], y = r[Math.min(12, i + 1)] ?? x; return (t.ch === 9 ? -22 : x < -50 || y < -50 ? Math.max(x, y) : x + (y - x) * (z - i)) + 34 * Math.log10(n.v / 127); };
// niveau visé par rapport à la mélodie (dB), position gauche-droite, réverbération
const DESK = { theme: [0, 64, 45], voice: [-6, 40, 50], chords: [-8, 74, 50], ost: [-7, 82, 45], srcbass: [-7, 60, 25], accent: [-7, 86, 55], fx: [-10, 96, 55], drums: [-8, 64, 30], double: [-10, 46, 60], counter: [-8, 88, 50], echo: [-15, 104, 90], pad: [-14, 64, 75], arp: [-12, 34, 60], puls: [-13, 94, 35], bass: [-9, 68, 25], bells: [-13, 24, 80], timp: [-9, 72, 50], perc: [-10, 64, 40] };
const GEN_ = ['bass', 'pad', 'counter', 'arp', 'timp', 'perc', 'puls', 'double', 'bells', 'echo'];
const roleOf = t => t.role || t.id;
function clearRoom(out, secs, st, LY, c, B) { // moins de pistes à la fois, et rien d'ajouté dans l'espace de la mélodie
  const isL = y => y.role === 'theme' || y.id === 'theme', src = LY.filter(y => y.src), lead = src.filter(isL).flatMap(y => out[y.id] || []).sort((a, b) => a.t - b.t), hist = {}; for (const n of lead) for (let b = Math.floor(n.t); b < n.t + n.d; b++) (hist[b] ||= []).push(n);
  for (const s of secs) {
    const inS = n => n.t >= s.t0 - .04 && n.t < s.t0 + s.len - .04, act = src.filter(y => !(st.layers[y.id] || {}).mute && (out[y.id] || []).some(inS)).length, on = GEN_.filter(k => s.on[k]), room = Math.max(2, Math.round(10 - c * 5 - Math.max(0, act - 2) * c * 1.5 + s.eff * 2.5 * c));
    for (const k of on.slice(room)) { if (st.cells[s.id + ':' + k] !== undefined || (s.hand && s.hand[k])) continue; out[k] = out[k].filter(n => !inS(n)); s.on[k] = false; }
  }
  const near_ = n => { const o = new Set(); for (let b = Math.floor(n.t); b < n.t + n.d; b++) for (const x of hist[b] || []) if (Math.min(n.t + n.d, x.t + x.d) - Math.max(n.t, x.t) > .2) o.add(x); return [...o]; }, gap = Math.round(2 + c * 4);
  for (const k of ['pad', 'counter', 'puls', 'arp']) if (out[k]) out[k] = out[k].filter(n => {
    if (n.h) return true; const x = near_(n); if (!x.length) return true; const tops = x.map(q => q.p), hot = p => tops.some(q => p !== q && Math.abs(p - q) <= gap) || (k === 'pad' && p > Math.max(...tops)); if (!hot(n.p)) return true;
    for (const d of k === 'arp' ? [12, -12] : [-12, -24]) { const p = n.p + d; if (p >= 40 && p <= 96 && !hot(p) && !(out[k].some(q => q !== n && q.p === p && Math.abs(q.t - n.t) < .05))) { n.p = p; return true; } } return k !== 'pad' ? c < .7 : false; });
}
/* ---------- Styles et cultures ---------- */
function tinge(id, ns, x, r) { // notes de passage ramenées sur la gamme, ornements sur les notes tenues
  if (!['counter', 'echo', 'bells', 'arp'].includes(id)) return ns; const out = [];
  for (const n of ns) { const ch = tones(chordAt(x.cs, n.t)); let p = n.p; if (!ch.includes(mod(p, 12)) && !x.sc.includes(mod(p, 12))) p = near(p, x.sc);
    const last = out[out.length - 1]; if (id === 'arp' && last && last.p === p && n.t - last.t < .3) continue;
    if (id === 'counter' && x.orn > .2 && n.d >= .9 && r() < x.orn * .6) { let u = p + 1; while (u < p + 4 && !x.sc.includes(mod(u, 12))) u++; const g = .125; out.push({ ...n, p, d: g }, { ...n, t: n.t + g, p: u, d: g, a: -6 }, { ...n, t: n.t + 2 * g, p, d: n.d - 2 * g }); } else out.push({ ...n, p }); }
  return out;
}
const BEAT = { // [temps, percussion, accent] sur quatre temps
  swing: [[0, 51, -6], [1, 51, -4], [1.67, 51, -12], [2, 51, -6], [3, 51, -4], [3.67, 51, -12], [1, 42, -10], [3, 42, -10], [0, 36, -10], [2.67, 38, -16]], lofi: [[0, 36, 2], [1, 38, -4], [2.25, 36, -4], [3, 38, -4], ...[0, .5, 1, 1.5, 2, 2.5, 3, 3.5].map(t => [t, 42, t % 1 ? -16 : -20])],
  kit: [[0, 36, 6], [1, 38, 2], [2.5, 36, 2], [3, 38, 2], ...[0, .5, 1, 1.5, 2, 2.5, 3, 3.5].map(t => [t, 42, t % 1 ? -20 : -12])], elec: [[0, 36, 6], [1, 36, 2], [2, 36, 4], [3, 36, 2], [1, 39, -6], [3, 39, -4], ...[.5, 1.5, 2.5, 3.5].map(t => [t, 46, -20]), ...[.25, .75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75].map(t => [t, 42, -26])],
  doum: [[0, 64, 6], [.5, 62, -2], [1.5, 62, 0], [2, 64, 4], [3, 62, 0], [3.5, 54, -14], [1, 54, -14]], tabla: [[0, 64, 6], [.5, 63, -6], [.75, 63, -10], [1, 62, -2], [1.5, 63, -6], [2, 64, 2], [2.5, 62, -4], [2.75, 62, -10], [3, 63, 0], [3.5, 62, -6]], tamb: [[0, 41, 4], [1, 54, -6], [2, 41, 0], [2.5, 54, -12], [3, 54, -4]],
  taiko: [[0, 41, 8], [1.5, 43, 0], [2, 41, 4], [3, 43, -2], [3.5, 45, -4]], gong: [[0, 52, -14], [1, 76, -10], [2, 76, -14], [2.5, 76, -16], [3, 53, -20]], afro: [[0, 75, -4], [1.5, 75, -6], [3, 75, -4], [0, 64, 4], [.5, 63, -8], [1, 62, -4], [1.5, 63, -4], [2, 64, 0], [2.5, 63, -8], [3, 62, -2], [3.5, 63, -6]],
  fla: [[0, 39, -2], [.5, 39, -14], [1.5, 39, -4], [2, 60, -4], [2.5, 39, -10], [3, 39, -2], [3.5, 60, -8]], meca: [[0, 36, 0], [.5, 76, -12], [1, 37, -4], [1.5, 76, -14], [2, 36, -2], [2.5, 76, -12], [3, 37, -4], [3.5, 53, -16]], rare: [[0, 52, -18], [2.5, 81, -20], [3.25, 76, -18]] };
function groove(c, L, r) {
  const P = BEAT[c.pk] || BEAT.tamb, out = [], n = Math.round(c.len / c.B), low = ['kit', 'elec', 'meca', 'swing', 'lofi'].includes(c.pk) ? 36 : 41, tk = ['kit', 'swing', 'lofi'].includes(c.pk) ? [38, 45, 43, 41] : c.pk === 'elec' ? [39, 38, 38, 39] : ['doum', 'tabla', 'afro'].includes(c.pk) ? [62, 63, 63, 64] : c.pk === 'fla' ? [39, 60, 39, 61] : [47, 45, 43, 41];
  for (let b = 0; b < n; b++) { const sparse = c.pk === 'rare' || c.pk === 'gong', end = b % 4 === 3 || b === n - 1; if (sparse && b % 2 && c.eff < .8) continue;
    if (b === 0 && c.eff > .75 && !sparse) out.push({ t: 0, d: 2, p: 49, a: -4 });
    for (const [t, p, a] of P) { if (t >= c.B - .01 || (end && !sparse && t >= c.B - 1.01)) continue; if (a < -11 && L.dens < .35) continue; if (a < -3 && r() < .12) continue; out.push({ t: b * c.B + t, d: .3, p, a }); }
    if (end && !sparse) for (let j = 0; j < 4; j++) out.push({ t: (b + 1) * c.B - 1 + j * .25, d: .2, p: j === 3 && b < n - 1 ? low : tk[j], a: -6 + j * 3 }); }
  return out;
}
/* ---------- Interprétation ---------- */
function evolve(id, ns, x, amt, r, no) { // l'accompagnement se renouvelle par phrases de quatre mesures, avec une fin de phrase
  const B = x.B, nb = Math.round(x.len / B); if (nb < 2 || !ns.length) return ns; const calm = x.eff < .42, bars = Array.from({ length: nb }, () => []); for (const n of ns) bars[clamp(Math.floor(n.t / B + .02), 0, nb - 1)].push(n);
  const last = b => b % 4 === 3 || b === nb - 1, ph = b => Math.floor(b / 4), out = [];
  if (id === 'bass') {
    if (x.ost.length || x.p.srcbass.length) return ns; const sl = B === 4 ? 1 : B === 3 ? .75 : B / 4, three = Math.abs(B - 3) < .01;
    const FIG = three ? [[[0, 3, 'r']], [[0, 2, 'r'], [2, 1, '5']], [[0, 1, 'r'], [1, 2, '5']], [[0, 2.5, 'r'], [2.5, .5, '5']]] : [[[0, 4, 'r']], [[0, 2.5, 'r'], [3, 1, '5']], [[0, 1.5, 'r'], [1.5, 2.5, 'r']], [[0, 2, 'r'], [2, 1, '5'], [3, 1, '8']], [[0, 3, 'r'], [3, 1, '5']]], pool = calm ? (three ? [0, 1, 3] : [0, 4, 1]) : (three ? [1, 2, 3] : [1, 2, 3, 4]);
    const a0 = Math.floor(r() * pool.length), scl = three ? B / 3 : B / 4;
    bars.forEach((q, b) => {
      const c = chordAt(x.cs, b * B), one = x.cs.filter(k => k.t < (b + 1) * B - .05 && k.t + k.d > b * B + .05).length === 1, root0 = q[0]; if (!root0 || !one || q.length > 3 || r() > amt * 1.3 || mod(root0.p, 12) !== mod(c.r, 12) || root0.d > B + .1) return out.push(...q);
      const k = pool[(a0 + ph(b) + (b % 4 === 2 ? 1 : 0)) % pool.length], R_ = root0.p, ff = near(R_ + 7, [mod(c.r + (c.iv[2] || 7), 12)]);
      if (last(b) && b + 1 < nb && !calm) { const n1 = (bars[b + 1][0] || root0).p, sc = scaleAt(x.key, c), up = n1 > R_ ? -1 : 1; out.push({ t: b * B, d: B - 2 * scl - .05, p: R_ }, { t: b * B + B - 2 * scl, d: scl * .92, p: stepBy(near(n1, sc), up * 2, sc) }, { t: b * B + B - scl, d: scl * .92, p: stepBy(near(n1, sc), up, sc) }); return; }
      for (const [t, d, w] of FIG[k]) out.push({ t: b * B + t * scl, d: d * scl * .95, p: w === '5' ? (ff > 47 ? ff - 12 : ff) : w === '8' ? (R_ + 12 < 51 ? R_ + 12 : R_) : R_ });
    }); return out;
  }
  if (id === 'arp') {
    const st = Math.floor(r() * 3);
    bars.forEach((q, b) => {
      if (q.length < 3 || r() > .35 + amt) return out.push(...q); q.sort((a, c) => a.t - c.t); const k = (ph(b) + st) % 4, cs = {}; for (const n of q) (cs[chordAt(x.cs, n.t).t] ||= []).push(n); // on reste dans chaque accord
      for (const g of Object.values(cs)) { const P = g.map(n => n.p); if (k === 1 || (b % 2 && k === 3)) g.forEach((n, i) => n.p = P[P.length - 1 - i]); else if (k === 2) g.forEach((n, i) => n.p = P[(i + 1) % P.length]); }
      let z = q; if (last(b)) { const cut = (b + 1) * B - Math.max(1, B / 3), i = z.findIndex(n => n.t >= cut - .01); if (i > 1) { z = z.slice(0, i); const e = z[z.length - 1]; e.d = Math.max(e.d, (b + 1) * B - e.t - .1); } } else if (k === 3 && calm) z = z.filter((n, i) => i % 4 !== 1); else if (k === 2 && b % 2 && amt > .3) z = z.filter((n, i) => i % 4 !== 3);
      out.push(...z);
    }); return out;
  }
  if (id === 'pad') { // retard : la tierce arrive en deux temps en fin de phrase
    for (const n of ns) { const b = Math.floor(n.t / B + .02), c = chordAt(x.cs, n.t + .01), th = mod(c.r + c.iv[1], 12); if (last(b) && n.d > B * .8 && n.d < B * 2.1 && mod(n.p, 12) === th && [3, 4].includes(c.iv[1]) && ns.filter(q => Math.abs(q.t - n.t) < .05).length > 2 && r() < amt * .8) { const p4 = near(n.p + 1, [mod(c.r + 5, 12)]); if (p4 > n.p && p4 - n.p < 3 && scaleAt(x.key, c).includes(mod(p4, 12))) { const h = n.d / 2; out.push({ ...n, d: h - .02, p: p4 }, { ...n, t: n.t + h, d: h }); continue; } } out.push(n); }
    return out;
  }
  return ns;
}
function hero(mel, cs, key, B, len, k, r) { // apogée : élans vers les notes fortes, seconde voix en tierces ou sixtes, dernière note élargie. La mélodie reste intacte.
  if (mel.length < 3) return mel; const o = mel.map(n => ({ ...n })).sort((a, b) => a.t - b.t || b.p - a.p), poly = o.filter((n, i) => i && Math.abs(n.t - o[i - 1].t) < .06).length / o.length > .25, lead = o.filter((n, i) => !i || n.t - o[i - 1].t > .06), add = [];
  lead.forEach((n, i) => {
    const q = lead[i - 1], c = chordAt(cs, n.t), end = q ? q.t + q.d : 0, strong = n.d >= .9 || mod(n.t + .02, B) < .1;
    if (q && strong && n.t - q.t >= 1.4 && r() < k * .75) { // élan : deux ou trois degrés qui montent vers la note
      const m_ = n.t - q.t >= 2 ? 3 : 2, st = .25 + (n.t - q.t >= 2.5 ? .25 : 0), t0 = n.t - m_ * st, sc = scaleAt(key, chordAt(cs, t0 + .01)); if (t0 >= q.t + .7) { let p = n.p; const up = n.p >= q.p ? -1 : 1, z = []; for (let j = 0; j < m_; j++) { p = stepBy(near(p, sc), up, sc); z.unshift({ t: n.t - (j + 1) * st, d: st * .95, p, k: n.k, a: -5 + (m_ - j) }); } if (end > t0) q.d = t0 - q.t; add.push(...z); }
    }
    if (!poly && k > .25 && n.d >= .45 && r() < .35 + k * .7) { const t = tones(c), y = [3, 4, 8, 9, 5, 7].map(x => n.p - x).find(p => t.includes(mod(p, 12)) && p >= 48); if (y !== undefined) add.push({ t: n.t, d: n.d, p: y, k: n.k, a: -9 }); }
  });
  const l = lead[lead.length - 1]; if (l && l.d >= .9 && len - (l.t + l.d) > .3 && len - l.t <= B * 1.5 && tones(chordAt(cs, len - .1)).includes(mod(l.p, 12))) l.d = len - l.t - .05;
  if (!poly && l && l.d >= 1.4 && k > .5 && l.p + 12 <= 88) add.push({ t: l.t, d: l.d, p: l.p + 12, k: l.k, a: -4 });
  return [...o, ...add].sort((a, b) => a.t - b.t || b.p - a.p);
}
function adapt(p, h0, h1) { // l'accompagnement d'origine suit les nouveaux accords, seulement là où ils changent
  const f = ns => (ns || []).map(n => { const a = chordAt(h0, n.t), b = chordAt(h1, n.t); if (a.r === b.r && a.iv.join() === b.iv.join()) return n; const t = tones(b); return t.includes(mod(n.p, 12)) ? n : { ...n, p: mod(n.p, 12) === mod(a.r, 12) ? near(n.p, [mod(b.r, 12)]) : near(n.p, t), z: 1 }; });
  return { ...p, chords: f(p.chords), srcbass: f(p.srcbass), voice: f(p.voice), accent: f(p.accent) };
}
function breathe(secs, bpm, B, amt, loop, T0) { // le tempo retient les fins de partie et l'arrivée de l'apogée
  if (loop || amt <= 0) return null; const o = [], put = (t, k) => { const v = Math.round(bpm * k * 100) / 100; if (!o.length || Math.abs(o[o.length - 1].bpm - v) > .04) { if (o.length && Math.abs(o[o.length - 1].t - t) < .01) o[o.length - 1].bpm = v; else o.push({ t, bpm: v }); } };
  secs.forEach((s, i) => {
    const n = secs[i + 1], w = amt * (['drums', 'perc', 'puls'].some(k => s.on[k]) || s.p.drums.length ? .25 : 1), base = 1 + ({ intro: -.03, outro: -.03, develop: .02, climax: .015, break: -.02 }[s.kind] || 0) * w, len = n ? (n.kind === 'climax' ? Math.min(B * 1.5, s.len / 2) : Math.min(B, s.len / 4)) : Math.min(2.5 * B, s.len / 2), dip = n ? (n.kind === 'climax' ? .13 : .055) * w : .3 * amt;
    for (let t = 0; t < s.len - .01; t += .5) { const u = clamp((t - (s.len - len)) / len, 0, 1); put(s.t0 + t, base * (1 - dip * u ** 1.4)); }
  }); return o;
}
const finish = (a, st, e) => e > 0 ? shape(a, st, e) : a;
const PIANO = new Set([0, 1, 2, 3, 4, 5]);
function shape(a, st, amt) { // notes tenues qui enflent, pédale de piano
  const F = Math.ceil(a.len * 2);
  for (const t of a.tracks) {
    if (!t.notes.length || t.ch === 9) continue;
    if (!DECAY.has(t.prog)) {
      const W = new Float64Array(F), Z = new Float64Array(F); for (const n of t.notes) if (n.d >= 1.9) { const rise = n.d >= 3 ? .5 : .35; for (let i = Math.max(0, Math.floor(n.t * 2 + .02)); i < (n.t + n.d) * 2 - .1 && i < F; i++) { const u = clamp((i / 2 - n.t) / n.d, 0, 1), y = u < rise ? -1 + Math.sin(u / rise * Math.PI / 2) : -.75 * ((u - rise) / (1 - rise)) ** 1.5; W[i] += y * n.v; Z[i] += n.v; } } else for (let i = Math.floor(n.t * 2 + .02); i < (n.t + n.d) * 2 - .1 && i < F; i++) if (i >= 0) Z[i] += n.v;
      const depth = (t.role === 'theme' ? 3.2 : 5.5) * amt, E = t.expr || [{ t: 0, v: 112 }], o = []; let j = 0; for (let i = 0; i < F; i++) { while (j + 1 < E.length && E[j + 1].t <= i / 2 + 1e-6) j++; const v = clamp(Math.round(E[j].v * 10 ** ((Z[i] ? W[i] / Z[i] : 0) * depth / 40)), 20, 127); if (!o.length || Math.abs(o[o.length - 1].v - v) >= 2) o.push({ t: i / 2, v }); } t.expr = o;
    }
    if (PIANO.has(t.prog) && !t.lead && t.role !== 'theme' && t.notes.every(n => n.g === undefined)) {
      const P = []; for (const s of a.sections) for (const c of merge(s.cs)) { const x = s.t0 + c.t, y = Math.min(s.t0 + s.len, x + c.d), q = t.notes.filter(n => n.t >= x - .05 && n.t < y - .1); if (q.length < 3) continue; const e = Math.max(...q.map(n => n.t + n.d)); let cov = 0, k = x; for (const n of q) { cov += Math.max(0, n.t + n.d - Math.max(k, n.t)); k = Math.max(k, n.t + n.d); } if (cov / Math.max(.1, Math.min(y, e) - q[0].t) > .62) P.push({ a: Math.max(0, q[0].t + .08), b: Math.min(y - .04, e) }); }
      const ok = P.filter(p => p.b - p.a > .6); if (ok.length) t.ped = ok;
    }
  }
  return a;
}
/* ---------- Enchaînements ---------- */
const isDr = y => y.id === 'perc' || y.id === 'drums' || y.role === 'drums' || y.role === 'fx';
const hushed = (a, b) => (a.quiet || []).some(q => q.b >= a.len - .3 && q.b - q.a > .9) || (b.quiet || []).some(q => q.a < .3 && q.b - q.a > .9);
function weave(out, secs, st, LY, f, B, key, drawn) {
  const free = (y, x) => !((st.layers[y.id] || {}).lock) && !(x.hand && x.hand[y.id]), ch = (x, t) => { const c = chordAt(x.cs, t); return { pcs: tones(c).map(p => mod(p + (x.tr || 0), 12)), sc: scaleAt(key, c).map(p => mod(p + (x.tr || 0), 12)) }; };
  for (let i = 1; i < secs.length; i++) {
    const a = secs[i - 1], b = secs[i], t = b.t0, quiet = hushed(a, b), ca = ch(a, a.len - .1), cb = ch(b, 0), dv = clamp((b.eff - a.eff) * 52, -30, 30);
    const ina = n => n.t >= a.t0 - .05 && n.t < t - .04, inb = n => n.t >= t - .05 && n.t < t + b.len - .04;
    for (const y of LY) {
      const ns = out[y.id]; if (!ns || !ns.length) continue; const A_ = free(y, a) ? ns.filter(ina) : [], B_ = free(y, b) ? ns.filter(inb) : [], real = ns.filter(inb), first = real.reduce((x, n) => Math.min(x, n.t), 1e9);
      if (!drawn) { // nuances : on prépare la suite au lieu de sauter d'un palier à l'autre
        for (const n of A_) { const u = clamp((n.t - (t - 2 * B)) / (2 * B), 0, 1); if (u > 0 && dv < 0) n.v = clamp(Math.round(n.v + dv * .4 * u * f), 12, 124); }
        if (b.kind !== 'climax') for (const n of B_) { const u = 1 - clamp((n.t - t) / (1.5 * B), 0, 1); if (u > 0) n.v = clamp(Math.round(n.v - dv * .4 * u * f), 12, 124); }
      }
      if (quiet || isDr(y)) continue;
      if (y.id === 'pad') {
        const pa = A_.filter(n => n.t + n.d > t - .6), pb = B_.filter(n => n.t < t + .3);
        for (const n of pa) { const q = pb.find(q => q.p === n.p), later = real.filter(q => q.p === n.p && q.t > t - .05).reduce((x, q) => Math.min(x, q.t), 1e9); if (q) { n.d = q.t + q.d - n.t; ns.splice(ns.indexOf(q), 1); } else if (cb.pcs.includes(mod(n.p, 12))) n.d = Math.max(n.d, Math.min(t + (pb.length ? 1 : B / 2 + 1), later - .05) - n.t); }
        if (!pa.length && pb.length && f > .35 && a.kind !== 'climax') for (const q of pb) if (ca.pcs.includes(mod(q.p, 12))) { const e = q.t + q.d; q.t = t - Math.min(B / 2, a.len / 4); q.d = e - q.t; q.v = clamp(q.v - 4, 12, 124); }
        continue;
      }
      if (y.id === 'bass') { // la basse conduit vers la note suivante
        const q = A_[A_.length - 1] && A_.reduce((x, n) => n.t > x.t ? n : x), n1 = B_.length ? B_.reduce((x, n) => n.t < x.t ? n : x) : null, st_ = B % 1.5 === 0 && B % 1 ? .5 : 1;
        if (q && n1 && n1.t < t + .3 && Math.abs(n1.p - q.p) > 2 && t - q.t < B + .3) { const up = q.p < n1.p ? -1 : 1; let p = n1.p; for (let k = 1; k < 3; k++) if (cb.sc.includes(mod(n1.p + up * k, 12))) { p = n1.p + up * k; break; } if (p !== n1.p) { if (q.t < t - st_ - .2) { q.d = Math.min(q.d, t - st_ - q.t); ns.push({ t: t - st_, d: st_ * .95, p, v: clamp(q.v - 3, 12, 124), s: 0 }); } else if (q.t > t - st_ * 1.1) q.p = p; } }
        continue;
      }
      const last = A_.filter(n => n.t + n.d > t - .35), gone = first > t + 2 * B;
      if (last.length) for (const n of last) { const same = real.filter(q => q.p === n.p).reduce((x, q) => Math.min(x, q.t), 1e9); if (cb.pcs.includes(mod(n.p, 12)) && first > t + .4) n.d = Math.max(n.d, Math.min(t + (gone ? Math.min(B, 2.5) : 1.5), first - .05, same - .05) - n.t); } // laisser sonner
      if (!y.src && gone && f > .3 && ['arp', 'counter', 'bells'].includes(y.id) && A_.length) { const q = A_.reduce((x, n) => n.t > x.t ? n : x); if (q.t > t - B && q.t + q.d < t + .2) ns.push({ t, d: Math.min(B, 3), p: near(q.p, cb.pcs), v: clamp(Math.round(q.v * .85), 12, 124), s: 0 }); } // il se pose avant de se taire
    }
  }
  for (const k in out) out[k].sort((x, y) => x.t - y.t || x.p - y.p);
}
function joints(out, secs, LY, B) { // qu'est-ce qui rapproche ou sépare deux parties qui se suivent ?
  return secs.slice(1).map((b, j) => {
    const a = secs[j], t = b.t0, w = (x, y) => { const m = { e: 0, id: new Set(), pc: Array(12).fill(0) }; for (const l of LY) for (const n of out[l.id] || []) { const v = Math.min(y, n.t + n.d) - Math.max(x, n.t); if (v <= .05) continue; m.id.add(l.id); m.e += n.v * v; if (!isDr(l)) m.pc[mod(n.p, 12)] += v; } return m; }, p = w(t - 2 * B, t), q = w(t, t + 2 * B);
    let s = 0, u = 0, v = 0; for (let x = 0; x < 12; x++) { s += p.pc[x] * q.pc[x]; u += p.pc[x] ** 2; v += q.pc[x] ** 2; } const un = new Set([...p.id, ...q.id]).size, hold = LY.some(l => !isDr(l) && (out[l.id] || []).some(n => n.t < t - .1 && n.t + n.d > t + .2)), why = [];
    if (un && [...p.id].filter(x => q.id.has(x)).length / un < .34) why.push('presque aucun instrument en commun'); if (Math.abs(20 * Math.log10((q.e + 1) / (p.e + 1))) > 8) why.push('saut de volume'); if (u && v && s / Math.sqrt(u * v) < .45) why.push('accords éloignés'); if (!hold) why.push('aucune note ne fait le lien');
    return { t, id: b.id, prev: a.id, hold, why, bad: why.length > 1 && !hushed(a, b) && !(a.kind === 'break' && b.kind === 'climax') };
  });
}
function automix(m, st, a) {
  const X = st.mx; for (const t of a.tracks) { const l = st.layers[t.id] || {}; if (l.pan !== undefined) t.pan = l.pan; if (l.rev !== undefined) t.rev = l.rev; } if (!X || !X.on) return a;
  const F = Math.ceil(a.len), spb = 60 / a.tempo, isL = t => roleOf(t) === 'theme', seat = {}; a.mix = 1;
  for (const t of a.tracks) if (isL(t)) { // dans une mélodie jouée en accords, la voix du haut ressort
    const g = {}; for (const n of t.notes) (g[Math.round(n.t * 8)] ||= []).push(n); for (const k in g) if (g[k].length > 1) { const top = Math.max(...g[k].map(n => n.p)); for (const n of g[k]) if (!n.h) n.v = clamp(Math.round(n.p === top ? n.v + 4 : n.v * .8), 12, 124); } }
  const fr = a.tracks.map(t => { const e = new Float64Array(F), ns = Array.from({ length: F }, () => []); if (!t.mute) for (const n of t.notes) { const x = power(t, n), pr = n.g === undefined ? t.prog : n.g, dec = t.ch !== 9 && DECAY.has(pr); for (let b = Math.floor(n.t); b < n.t + n.d && b < F; b++) { const ov = Math.min(b + 1, n.t + n.d) - Math.max(b, n.t); if (ov <= .04) continue; const w = 10 ** ((x - (dec ? Math.max(0, b - n.t) * spb * 6 : 0)) / 10) * ov; e[b] += w; ns[b].push([n.p, w]); } } return { e, ns }; });
  const avg = e => { const v = [...e].filter(x => x > 1e-7); return v.length ? 10 * Math.log10(mean(v)) : null; };
  // 1. équilibre général
  const lv = fr.map(f => avg(f.e)), Ls = a.tracks.map((t, i) => isL(t) && lv[i] !== null ? lv[i] : null).filter(x => x !== null), ref = Ls.length ? mean(Ls) : -24, push = (X.lead - 50) / 50 * 4; // écart supplémentaire voulu
  a.tracks.forEach((t, i) => {
    const l = st.layers[t.id] || {}, d = DESK[roleOf(t)] || [-10, 64, 45], n = seat[roleOf(t)] = (seat[roleOf(t)] || 0) + 1; if (l.pan === undefined) t.pan = isL(t) && n === 1 ? 64 : clamp(n % 2 ? d[1] + (n > 1 ? (n - 1) * 7 : 0) : 128 - d[1] - (n - 2) * 7 + (d[1] === 64 ? -14 : 0), 14, 114); if (l.rev === undefined) t.rev = d[2];
    if (lv[i] !== null && !l.mv) t.vol = clamp(Math.round(118 * 10 ** (clamp(d[0] - (isL(t) ? 0 : push) - (lv[i] - ref), -30, 0.6) / 40)), 18, 122);
    t.g0 = 10 ** (40 * Math.log10(t.vol / 127) / 10);
  });
  // 2. au fil du morceau : quand la mélodie joue, ce qui la couvre se retire
  const cutG = new Float64Array(F), cutS = new Float64Array(F), up = new Float64Array(F), goal = 1 + (X.lead / 100) * 7; let cov0 = 0, cov1 = 0, nL = 0;
  for (let b = 0; b < F; b++) {
    let top = -1; a.tracks.forEach((t, i) => { if (isL(t)) for (const [p] of fr[i].ns[b]) top = Math.max(top, p); }); if (top < 0) { cutG[b] = cutS[b] = NaN; continue; }
    let M = 0, G_ = 0, S_ = 0; a.tracks.forEach((t, i) => { const dr = t.ch === 9; for (const [p, w] of fr[i].ns[b]) { const e = w * t.g0; if (isL(t)) { if (p === top) M += e; continue; } if (!dr && p === top) { continue; } const d = p - top, k = dr ? .25 : d > 0 ? d <= 7 ? .8 : .35 : -d <= 5 ? 1 : -d <= 12 ? .7 : -d <= 24 ? .35 : .15; if (t.src) S_ += e * k; else G_ += e * k; } });
    const db = x => 10 * Math.log10(x + 1e-12), mar = (g, s, u) => db(M) + u - db(G_ * 10 ** (-g / 10) + S_ * 10 ** (-s / 10)); nL++; if (mar(0, 0, 0) < 0) cov0++;
    let g = 0, s_ = 0, u = 0; while (mar(g, s_, u) < goal && (g < 11 || s_ < 7 || u < 2.5)) { if (g < 11) g += .5; if (g > 3 && s_ < 7) s_ += .5; if (g > 6 && u < 2.5) u += .25; } cutG[b] = g; cutS[b] = s_; up[b] = u; if (mar(g, s_, u) < 0) cov1++;
  }
  const smooth = (c, back) => { let last = 0; const f = Array.from(c, x => x); for (let b = 0; b < F; b++) if (Number.isNaN(f[b])) f[b] = Math.max(0, last - back), last = f[b]; else last = f[b]; const o = f.map((x, b) => Math.max(x, .5 * (f[b + 1] ?? x) + .25 * x, .6 * (f[b - 1] ?? x))); return o; };
  const sg = smooth(cutG, 1.5), ss = smooth(cutS, 1.5), su = smooth(up, 1);
  a.tracks.forEach((t, i) => { delete t.g0; const c = isL(t) ? su.map(x => x - 2.5) : (t.src ? ss : sg).map(x => -x), L = st.layers[t.id] || {}, o = []; for (let b = 0; b < F; b++) { const v = clamp(Math.round(127 * 10 ** (c[b] / 40)), 20, 127); if (!o.length || Math.abs(o[o.length - 1].v - v) >= 2) o.push({ t: b, v }); } t.expr = t.notes.length && !L.mv ? o : [{ t: 0, v: isL(t) ? 110 : 127 }]; const q = [...fr[i].e].map((x, b) => x * 10 ** (((c[b] || 0) + 40 * Math.log10(t.vol / 127)) / 10)); t.lvl = avg(q); });
  { let e = 0; a.tracks.forEach(t => { if (!t.mute && t.lvl !== null) e += 10 ** (t.lvl / 10) * fr[a.tracks.indexOf(t)].e.filter(x => x > 1e-7).length / F; }); a.gain = clamp(10 ** ((-21 - 10 * Math.log10(e + 1e-9)) / 20), .8, 2.6); }
  a.cover = nL ? [cov0 / nL, cov1 / nL] : [0, 0]; const lr = a.tracks.filter(t => isL(t) && t.lvl !== null).map(t => t.lvl); a.ref = lr.length ? Math.max(...lr) : -24; return a;
}
function build(m, st) {
  const B = m.B, key = m.key, P0 = st.params, M = st.mix, NF = st.form.length;
  let bias = M.b, F = M.f, MP = M.pr; const flow = m.av === 2 ? (st.flow || 0) / 100 : 0, was = {}, IP = m.av === 2 && st.ip || {}, evo = (IP.evo || 0) / 100, apo = (IP.apo || 0) / 100, exp_ = (IP.exp || 0) / 100; let nCl = 0;
  const nz = p => ({ intens: p.intens / 100, dens: p.dens / 100, fid: p.fid / 100, coul: p.coul / 100, contr: p.contr / 100, aud: (p.aud || 0) / 100, clean: (p.clean || 0) / 100, air: (p.air || 0) / 100 });
  const cmp = m.av === 2 && m.den === 8 && m.num % 3 === 0 ? 1.5 : 1, P = nz(P0), secs = [], out = {}; let T0 = 0;
  const parts = m.blocks.map((_, i) => partsOf(m, i)), par = id => { const l = st.layers[id]; return { ...(l && l.lock ? nz(l.lock.params) : P), seed: l ? l.seed : 1, drone: F.drone || 0, stac: F.stac || 0 }; };
  const spans = lensOf(m, st.form), cv = {}; for (const k in CURVES) cv[k] = pointsOf(m, st, k); const RG = regionsOf(m, st), base = RG.length ? (Object.keys(st.tags || {}).length ? mixOf(st.tags).p : { intens: P0.intens, dens: P0.dens, coul: P0.coul, contr: P0.contr }) : 0;
  const at = t => { let i = RG.length - 1; while (i >= 0 && RG[i].t > t + 1e-6) i--; const pm = j => j < 0 ? { ...M, p: base } : RG[j].mix; if (i < 0) return { a: pm(-1), b: pm(-1), w: 1 }; const g = RG[i]; return { a: pm(i - 1), b: pm(i), w: g.fade ? clamp((t - g.t) / g.fade, 0, 1) : 1 }; };
  const lerp = (z, f) => { const o = {}; for (const k of new Set([...Object.keys(f(z.a) || {}), ...Object.keys(f(z.b) || {})])) o[k] = ((f(z.a) || {})[k] || 0) * (1 - z.w) + ((f(z.b) || {})[k] || 0) * z.w; return o; };
  const avg = (f, i) => { const { t0, len } = spans[i], v = []; for (let t = B / 2; t < len; t += B) v.push(f(t0 + t)); if (!v.length) v.push(f(t0)); return v.every(x => x === v[0]) ? v[0] : mean(v); };
  const dp = (t, k) => RG.length ? (lerp(at(t), z => z.p)[k] - base[k]) / 100 : 0, effv = (int, t) => clamp(.5 + (int - .5) * (.45 + P.contr * .9) + (P.intens - .5) * .9 + dp(t, 'intens') * .9, .05, 1);
  const secInt = st.form.map((s, i) => cv.int ? avg(t => valueAt(cv.int, t), i) / 100 : s.int), effs = st.form.map((s, i) => cv.int || RG.length ? avg(t => effv(cv.int ? valueAt(cv.int, t) / 100 : s.int, t), i) : clamp(.5 + (s.int - .5) * (.45 + P.contr * .9) + (P.intens - .5) * .9, .05, 1)), eff = s => effs[st.form.indexOf(s)];
  const flat = (f, i) => { const { t0, len } = spans[i]; let x; for (let t = .01; t < len; t += B / 2) { const v = f(t0 + t); if (x === undefined) x = v; else if (Math.abs(v - x) > 1e-9) return false; } return true; };
  const harm = parts.map((p, i) => detectChords(p, p.len, key, B, m.chrom, m.av));
  const ob = parts.findIndex(p => p.ost.length), ostBar = [], ostHome = ob >= 0 ? harm[ob] : null;
  if (ob >= 0) { const f = Math.floor(parts[ob].ost[0].t / B + .01); for (const n of parts[ob].ost) if (Math.floor(n.t / B + .01) === f) ostBar.push({ ...n, t: n.t - f * B }); }
  const ostOn = (cs, len) => {
    const o = [], home = chordAt(ostHome, 0).r; for (let b = 0; b < len / B - .01; b++) for (const n of ostBar) {
      const t = b * B + n.t; if (t >= len - .01) continue; const c = chordAt(cs, t), sc = scaleAt(key, c); let k = degDiff(48 + mod(home, 12), 48 + mod(c.r, 12), scale(key)); if (k > 3) k -= 7; if (k < -4) k += 7;
      o.push({ t, d: n.d, p: k ? stepBy(n.p, k, sc) : near(n.p, sc), k: n.k });
    } return o;
  };
  const LY = layersOf(m), G2 = m.av === 2, SI = G2 ? LY.filter(y => y.src && !['drums', 'fx'].includes(y.role)).map(y => y.id) : SRCI;
  st.form.forEach((s, i) => {
    const s0 = spans[i].t0, z0 = RG.length ? at(s0 + spans[i].len / 2) : 0; if (z0) { bias = lerp(z0, z => z.b); F = lerp(z0, z => z.f); MP = [...z0.a.pr.map(([k, w]) => [k, w * (1 - z0.w)]), ...z0.b.pr.map(([k, w]) => [k, w * z0.w])].filter(x => x[1] > .02); }
    const cu = (k, x) => cv[k] ? avg(t => valueAt(cv[k], t), i) / 100 : x, dD = z0 ? avg(t => dp(t, 'dens'), i) : 0, dC = z0 ? avg(t => dp(t, 'coul'), i) : 0, dAt = t => clamp((cv.dens ? valueAt(cv.dens, t) / 100 : P.dens) + dp(t, 'dens'), 0, 1);
    const vary = !(flat(t => cv.int ? valueAt(cv.int, t) : 0, i) && flat(t => cv.dens ? valueAt(cv.dens, t) : 0, i) && (!RG.length || flat(t => { const z = at(t); return RG.indexOf(RG.find(r => r.mix === z.b)) * 10 + z.w; }, i))), nb = Math.max(1, Math.ceil(spans[i].len / B - .01)), eT = t => effv(cv.int ? valueAt(cv.int, s0 + t) / 100 : s.int, s0 + t), air = cu('air', P.air);
    const dMax = vary ? Math.max(...Array.from({ length: nb }, (_, b) => dAt(s0 + (b + .5) * B))) : 0;
    const ov = s.o || {}, pt = (x, k) => clamp(x + (ov[k] || 0) / 100, 0, 1), Pc = pt(cu('coul', P.coul) + dC, 'coul'), Pf = pt(cu('fid', P.fid), 'fid'), own = (L, l) => { if (!l || !l.lock) { L.dens = pt(vary ? dMax : cu('dens', L.dens) + dD, 'dens'); L.coul = pt(cu('coul', L.coul) + dC, 'coul'); L.fid = pt(cu('fid', L.fid), 'fid'); if (ov.ls) L.seed += ov.ls; } return L; };
    const tk = st.layers.theme && st.layers.theme.lock, tl = tk && tk.v === 2 ? tk : null, ts = tl ? tl.seeds[s.id] || 1 : s.seed;
    const th = own(par('theme'), st.layers.theme), r = rng('sec', s.seed, s.kind, s.b, i), rm = rng('mel', th.seed, ts, s.kind), src = parts[Math.min(s.b, parts.length - 1)], hs = harm[Math.min(s.b, parts.length - 1)];
    const e = eff(s), nxt = st.form[i + 1], none = { theme: src.theme, chords: [], ost: [], srcbass: [], accent: [], drums: [] }, cx = m.chrom > .1;
    const lp = (ns, L, sh) => { const o = []; for (let a = 0; a < L - .01; a += src.len) for (const n of ns) if (a + n.t < L - .01) o.push({ ...n, t: a + n.t, d: Math.min(n.d, L - a - n.t), ...(n.p === undefined ? { r: mod(n.r + (sh ? sh(a + n.t) : 0), 12) } : { p: n.p + (sh ? sh(a + n.t) : 0) }) }); return o; };
    const ash = arcAt(st.arc, i, NF), aud = pt(cv.aud ? cu('aud', 0) : s.aud === undefined || s.aud === null ? P.aud * ash : s.aud, 'aud'), aF = cv.aud && !flat(t => valueAt(cv.aud, t), i) ? t => pt(valueAt(cv.aud, s0 + t) / 100, 'aud') : null, ra = rng('aud', s.seed, s.kind, i), rb = tl ? rng('aud', ts, s.kind, i) : ra, am = tl && !cv.aud ? th.aud * (s.aud === undefined || s.aud === null ? ash : 1) : aud, syn = ra() < (F.sync || 0) * .8 + aud * .6;
    let len = src.len, cs, mel, p = none, ost = [], s_up = 0, guestUp = null, vv = null, theIdea = null; const bars = s.bars;
    if (src.drums.length) none.drums = src.drums; if (G2) { none.voice = []; none.fx = src.fx; } if (s.kind === 'theme') { cs = hs.map(c => ({ ...c })); if (aud > .3) cs = colour(cs, aud * .7, key, src.theme, ra); mel = src.theme.map(n => ({ ...n })); p = src; ost = src.ost; }
    else if (s.kind === 'variation' || s.kind === 'climax') {
      const rh = reharm(hs, src.theme, key, B, (cx ? .1 : 1) * (G2 && s.kind === 'climax' ? 0 : 1) * Pc * (1 - Pf * .55) * (s.kind === 'climax' ? .6 : 1), r, (cx ? .3 : 1) * aud * (s.kind === 'climax' ? (G2 ? 0 : .7) : 1)); if (cx) ost = src.ost; if (G2 && s.kind === 'climax') { p = src; ost = src.ost; }
      const cl = s.kind === 'climax' && apo > 0 ? clamp(apo * (nCl++ ? 1.25 : 1), 0, 1) : 0; if (cl && !cx) { const rc = rng('apo', s.seed, i), nh = reharm(hs, src.theme, key, B, cl * .75, rc, aud * .5); for (let j = 0; j < nh.length; j++) rh[j] = nh[j]; rh.length = nh.length; p = adapt(src, hs, rh); }
      if (cl && !tl) { const sung = src.theme.filter(n => n.d > .9).length; mel = IP.phr ? src.theme.map(n => ({ ...n, o: 1 })) : ornament(src.theme, rh, key, clamp(Math.max((1 - th.fid) * .9, cl * (sung > 2 ? .6 : .35)), 0, 1), rm); if (am > (IP.phr ? .5 : 0)) mel = boldMel(mel, rh, key, B, len, am * (1 - th.fid) * 1.3, rb, aF, (1 - th.fid) * 1.3); } else if (IP.phr && s.kind === 'variation' && !tl && (vv = varyOn(src.theme, rh, key, B, len, th.fid, rm, s.vt))) { mel = vv; theIdea = vv.idea; } else mel = th.fid > .92 ? src.theme.map(n => ({ ...n, o: 1 })) : ornament(src.theme, tl ? hs : rh, key, (1 - th.fid) * .9, rm); if (am > (vv ? .5 : 0)) mel = boldMel(mel, tl ? hs : rh, key, B, len, am * (1 - th.fid) * 1.3, rb, aF, (1 - th.fid) * 1.3); cs = colour(rh, Pc + aud * .35, key, mel, r);
      if (s.kind === 'climax' && mel.length && mean(mel.map(n => n.p)) < 70 && Math.max(...mel.map(n => n.p)) <= 77) { mel.forEach(n => n.p += 12); s_up = 12; }
      if (cl && !tl) mel = hero(mel, cs, key, B, len, cl * (cx ? .7 : 1), rng('hero', s.seed, i));
    } else {
      len = bars * B; if (src.drums.length && s.kind !== 'outro') none.drums = lp(src.drums, len); if (G2) none.fx = s.kind === 'outro' ? [] : lp(src.fx, len);
      if (s.kind === 'develop') { const up = cx ? t => t >= len / 2 - .01 ? (aud > .5 ? 5 : 3) : 0 : 0; let g = cx ? lp(hs, len, up) : progression(key, MP, bars, B, r, true); if (cx) ost = lp(src.ost, len, up); else if (aud > 0) g = boldChords(g, key, aud, ra, aF); const PH = (IP.phr || 0) > 0; mel = PH ? phrase(src.theme, g, key, bars, B, th.fid, rm, am) : develop(src.theme, g, key, bars, B, th.fid, rm); if (PH ? am > .5 : am > 0) mel = boldMel(mel, g, key, B, len, am * .8, rb, aF, .8); cs = colour(g, Pc + aud * .35, key, mel, r); }
      else if (s.kind === 'intro') {
        cs = []; let t = 0; while (t < len) { for (const c of hs) if (t + c.t < len) cs.push({ ...c, t: t + c.t, d: Math.min(c.d, len - t - c.t) }); t += src.len; } mel = []; if (cx) ost = lp(src.ost, len);
        const h = src.theme.slice(0, 3); if (bars >= 3 && h.length) { const a = (bars - 2) * B; h.forEach((n, j) => { const t = a + (n.t - h[0].t) * 2; if (t < len - .5) mel.push({ t, d: j === h.length - 1 ? len - t - .2 : Math.max(.5, n.d * 2), p: near(n.p, scaleAt(key, chordAt(cs, t))) }); }); }
      } else if (s.kind === 'break') { cs = progression(key, MP, bars, B, r, true); if (cx) { cs = lp(hs, len); ost = lp(src.ost, len); } else if (bars >= 2) cs[0] = { ...cs[0], r: key.t, iv: key.minor ? TRI.m : TRI[''] }; mel = []; p = { ...none, accent: src.accent.filter(n => n.t < len) }; }
      else if (s.kind === 'quote') { // rappel : le thème d'un autre morceau, dans la tonalité de celui-ci
        const gu = st.guests && st.guests[s.g], z = gu && tune(gu, key, s.gm, s.gc); if (!z) { cs = progression(key, MP, bars, B, r, true); mel = []; } else {
          const mine = src.theme.length ? mean(src.theme.map(n => n.p)) : 67, its = mean(z.n.map(n => n.p)), o = 12 * Math.round((clamp(mine, 60, 76) - its) / 12), E_ = { theme: [], chords: [], ost: [], srcbass: [], accent: [], voice: [] };
          E_.theme = z.n.filter(n => n.t >= 0); E_.chords = z.h; cs = colour(detectChords(E_, len, key, B, 0, 2), Pc * .7, key, E_.theme, r); mel = E_.theme.filter(n => n.t < len - .05).map(n => ({ t: n.t, d: Math.min(n.d, len - n.t), p: n.p + o })); guestUp = z.n.filter(n => n.t < 0).map(n => ({ ...n, p: n.p + o })); }
      }
      else { // conclusion
        const q = key.minor ? ['iv', 'VI', 'v', 'i'] : ['IV', 'iv', 'V', 'I'], md = key.minor ? D.min : D.maj; const glow = key.minor && (F.bright || 0) > .25; if (glow) q.splice(0, 4, 'VI', 'III', 'iv', 'i'); cs = []; for (let b = 0; b < bars; b++) { const x = glow && b === bars - 1 ? [0, ''] : md[q[Math.max(0, 4 - bars + b)] || q[b % 2]]; cs.push({ r: mod(key.t + x[0], 12), iv: TRI[x[1]], t: b * B, d: B }); }
        mel = []; const h = src.theme.slice(0, 4); if (h.length && bars > 1) { h.forEach(n => { const t = (n.t - h[0].t) * 2; if (t < len - B - .5) mel.push({ t, d: n.d * 2, p: near(n.p, scaleAt(key, chordAt(cs, t))) }); }); const l = mel[mel.length - 1]; if (l) { l.d = Math.min(l.d, len - B - l.t); mel.push({ t: len - B, d: B * .97, p: near(l.p, [key.t]) }); } }
      }
    }
    if (ob >= 0 && !cx && s.kind !== 'theme' && s.kind !== 'quote' && !(G2 && s.kind === 'climax' && src.ost.length)) ost = ostOn(cs, len);
    if (nxt && (nxt.tr || 0) !== (s.tr || 0) && (s.kind === 'develop' || s.kind === 'break')) { const l = cs[cs.length - 1]; l.r = mod(key.t + 7 + (nxt.tr || 0) - (s.tr || 0), 12); l.iv = TRI['']; l.x = []; mel = mel.map(n => n.t >= l.t - .01 ? { ...n, p: near(n.p, tones(l)) } : n); if (ob >= 0 && !cx) ost = ostOn(cs, len); }
    else if (flow > .2 && nxt && !cx && bars >= 2 && cs.length > 1 && ['intro', 'develop', 'break'].includes(s.kind)) { // le dernier accord appelle le premier de la partie suivante
      const tg = harm[Math.min(nxt.b, parts.length - 1)][0], l = cs[cs.length - 1], r0 = tg && mod(tg.r + 7, 12), dg = scale(key); if (tg && l.r !== r0 && ['theme', 'variation', 'climax'].includes(nxt.kind)) { const ton = tg.r === mod(key.t, 12), rel = mod(r0 - key.t, 12); if (ton || [0, 2, 3, 4, 5, 7, 8, 9, 10].includes(rel)) { l.r = r0; l.iv = ton ? TRI[''] : tones({ r: r0, iv: TRI[''] }).every(q => dg.includes(mod(q, 12))) ? TRI[''] : TRI.m; l.x = []; delete l.fx; mel = mel.map(n => n.t >= l.t - .01 ? { ...n, p: near(n.p, tones(l)) } : n); if (ob >= 0) ost = ostOn(cs, len); } } }
    const Q = quietOf(m, Math.min(s.b, m.blocks.length - 1), s.kind, air, len); if (Q.mel) { const cut = ns => ns.flatMap(n => { let d = n.d; for (const { a, b } of Q.z) { if (n.t >= a - .06 && n.t < b - .06) return []; if (n.t < a && n.t + d > a) d = a - n.t; } return d < .1 ? [] : [{ ...n, d }]; }); mel = cut(mel); ost = cut(ost); }
    const x = { ...s, t0: T0, len, eff: e, cs, mel, p, ost, B, key, up: nxt && eff(nxt) > e + .15 && s.kind !== 'outro', next: nxt ? eff(nxt) : e, on: {}, u: cmp, aud, syn, int: secInt[i], drone: ['intro', 'break', 'develop', 'variation'].includes(s.kind), lift: s_up, gup: guestUp, idea: theIdea }; { const Z = z0 ? (z0.w >= .5 ? z0.b : z0.a) : M; if (Z.pk) x.pk = Z.pk; if ((F.open || 0) > .35) x.open = 1; if (Z.sc) x.sc = Z.sc[key.minor ? 'min' : 'maj'].map(v => mod(v + key.t, 12)); x.orn = F.orn || 0; }
    const hush = nxt && nxt.kind === 'climax' && s.kind !== 'theme' && s.kind !== 'climax' && aud > .3 && ra() < aud ? len - Math.min(1.5, B / 2) : 1e9;
    const more = Math.max(0, air - .5) * 2, rq = rng('air', s.seed, i); x.quiet = Q.z.filter(q => q.k !== 'entry');
    const ends = []; if (more) for (let t = Math.min(4 * B, len); t <= len + .01; t += 4 * B) if (rq() < more) ends.push([t - Math.min(B, 1 + Math.round(more * 2)), t]); // fins de phrase aérées
    secs.push(x); T0 += len;
    const pool = G2 ? [...mel.map(n => n.k === undefined ? { ...n, k: (m.leads[Math.min(s.b, m.blocks.length - 1)] || [])[0] ?? m.lead } : n), ...ost, ...['chords', 'srcbass', 'accent', 'voice', 'fx', 'drums'].flatMap(r => p[r] || [])] : 0;
    for (const y of LY) {
      const l = st.layers[y.id]; if (!l) continue; const L = own(par(y.id), l), xb = (ov.b && ov.b[y.id] || 0) + (flow && !y.src && i ? (was[y.id] ? .1 : -.03) * flow : 0) + (apo && !y.src && s.kind === 'climax' && ['counter', 'double', 'timp', 'bass'].includes(y.id) ? .2 * apo : 0), flip = !y.src && !st.steady && aud > .15 && s.kind !== 'outro' && s.kind !== 'climax' && rng('flip', y.id, s.seed, i)() < aud * .22, force = st.cells[s.id + ':' + y.id]; let ns = [];
      const H = st.hand && st.hand[s.id + ':' + y.id]; if (H && force !== 0) { const dt = y.id === 'perc' || y.id === 'drums' || y.role === 'drums' || y.role === 'fx' ? 0 : (s.tr || 0) - (H.tr || 0); let c = 0; for (const n of H.n) if (n.t < len - .02) { c++; (out[y.id] ||= []).push({ t: T0 - len + n.t, d: Math.max(.05, Math.min(n.d, len - n.t)), p: clamp(n.p + dt, 0, 127), v: clamp(Math.round(n.v), 1, 127), s: n.s ? 1 : 0, h: 1, ...(n.g === undefined ? {} : { g: n.g }) }); } x.on[y.id] = c > 0; (x.hand ||= {})[y.id] = 1; continue; }
      if (y.src && G2) ns = pool.filter(n => n.k === y.k).sort((a, b) => a.t - b.t); else if (y.src) ns = y.id === 'theme' ? mel : y.id === 'ost' ? ost : p[y.id];
      const autoAt = (e, D, F, bias) => y.id === 'echo' ? (F.echo || 0) + aud * .3 + xb > .28 && e < .92 && s.kind !== 'outro' : y.id === 'puls' ? (F.pulse || 0) > .25 && e > .85 - (F.pulse || 0) * .5 - xb && !['intro', 'outro', 'break'].includes(s.kind) : e >= y.th - (bias[y.id] || 0) - xb + more * .22 - (D - .5) * .15 && e <= (y.max || 2) && !(s.kind === 'intro' && ['double', 'counter', 'timp', 'perc'].includes(y.id)) && !(s.kind === 'outro' && ['perc', 'timp', 'double'].includes(y.id)) && !(s.kind === 'break' && ['double', 'perc'].includes(y.id));
      let bars_ = null, auto = y.src ? true : autoAt(e, L.dens, F, bias);
      if (vary && !y.src) { bars_ = Array.from({ length: nb }, (_, b) => { const t = s0 + (b + .5) * B, z = RG.length ? at(t) : 0; return autoAt(eT((b + .5) * B), l.lock ? L.dens : pt(dAt(t), 'dens'), z ? lerp(z, q => q.f) : F, z ? lerp(z, q => q.b) : bias); }); auto = bars_.some(Boolean); }
      if (flip && !(y.id === 'puls' && !F.pulse)) { if (bars_) { bars_ = bars_.map(x => !x); auto = bars_.some(Boolean); } else auto = !auto; }
      const veil = y.id === 'counter' && s.u && st.guests && st.guests[s.u]; if (veil) { auto = true; bars_ = null; }
      const on = force === undefined ? auto : !!force; if (on && !y.src) ns = veil ? under(veil, x, key) : y.id === 'counter' && IP.phr && x.mel.length > 3 ? Array.from({ length: 14 }, (_, v) => G.counter(x, L, rng('duo', v, L.seed, l.lock ? l.lock.seeds[s.id] || 1 : s.seed, s.kind, i))).map(q => [duet(q, x), q]).sort((p, q) => p[0] - q[0])[0][1] : G[y.id](x, L, rng(y.id, L.seed, l.lock ? l.lock.seeds[s.id] || 1 : s.seed, s.kind, i)); if (on && !y.src && !veil && x.sc) ns = tinge(y.id, ns, x, rng('orn', y.id, L.seed, s.seed)); if (on && evo > 0 && !y.src && !l.lock) ns = evolve(y.id, ns, x, evo, rng('evo', y.id, L.seed, s.seed, i), i);
      if (on && !y.src && force === undefined) { // les ajouts se taisent quand l'original se tait
        if (Q.bare && !veil && !['pad', 'bass', 'double', 'timp'].includes(y.id)) ns = [];
        const zs = [...Q.z.filter(q => q.k !== 'entry' || y.id !== 'pad').map(q => [q.a, q.b]), ...(['arp', 'counter', 'puls', 'bells', 'echo'].includes(y.id) || more > .7 ? ends : [])];
        if (zs.length) ns = ns.flatMap(n => { let d = n.d; for (const [a, b] of zs) { if (n.t >= a - .06 && n.t < b - .06) return []; if (n.t < a && n.t + d > a) d = a - n.t; } return d < .12 ? [] : [{ ...n, d }]; });
      }
      if (on && bars_) { // entrée et sortie des instruments mesure par mesure, notes faibles retirées quand la densité baisse
        if (force === undefined) ns = ns.flatMap(n => { const b = Math.min(nb - 1, Math.floor(n.t / B + .001)); if (!bars_[b]) return []; let e_ = b; while (e_ + 1 < nb && bars_[e_ + 1]) e_++; const d = Math.min(n.d, (e_ + 1) * B - n.t); return d < .1 ? [] : [{ ...n, d }]; });
        const rt = rng('thin', y.id, i, L.seed); if (dMax > .02 && !l.lock && ['arp', 'puls', 'bells', 'counter', 'perc', 'bass'].includes(y.id)) ns = ns.filter(n => { const k = rt(), w = mod(n.t + .01, B) < .05 ? 0 : mod(n.t + .01, 1) < .05 ? .35 : .8; return k > (1 - dAt(s0 + n.t) / dMax) * w * 1.25; });
      }
      was[y.id] = x.on[y.id] = on && ns.length > 0; if (!on) continue;
      const pure = y.src && (s.kind === 'theme' || y.id === 'accent' || y.id === 'drums' || (G2 && (['drums', 'fx', 'accent', 'voice', 'chords', 'srcbass'].includes(y.role) || (y.role === 'ost' && s.kind === 'climax')))), rv = rng('v', y.id, i, L.seed), h = P0.hum / 100;
      const same = {};
      for (const n of ns) {
        if (n.t >= len - .01 || n.t < -.01 || n.t >= hush) continue;
        const u = n.t / len, ee = vary ? eT(n.t) : e, gr = x.up && !cv.int ? clamp((n.t - (len - 2 * B)) / (2 * B), 0, 1) * (x.next - e) * .6 : 0, fade = s.kind === 'outro' ? -.12 * u : 0;
        let v = 34 + (ee + gr + fade) * 52 + y.off + Math.sin(Math.PI * mod(n.t, 4 * B) / (4 * B)) * 6 + (mod(n.t + .01, B) < .05 ? 5 : mod(n.t + .01, cmp) < .05 ? 2 : -2) + (n.a || 0) + (rv() - .5) * 16 * h;
        const jt = (rv() - .5) * .07 * h, q = { t: Math.max(0, T0 - len + n.t + (n.t < .01 && !i ? 0 : jt)), d: Math.min(n.d, len - n.t, hush - n.t), p: clamp(y.id === 'perc' || y.id === 'drums' || y.role === 'drums' || y.role === 'fx' ? n.p : n.p + (s.tr || 0), G2 ? 0 : 12, G2 ? 127 : 108), v: clamp(Math.round(v), 12, 124), s: n.z ? 0 : pure || ((y.id === 'theme' || (G2 && y.src)) && n.o) ? 1 : 0 };
        if (RG.length && !y.src && !l.own) { const z = at(s0 + n.t), g = (z.w >= .5 ? z.b : z.a).i[y.id]; if (g !== undefined && at(0).b !== (z.w >= .5 ? z.b : z.a) && g !== l.prog) q.g = g; }
        const w = same[q.p]; if (w && w.t + w.d > q.t) { if (q.t - w.t < .05) continue; w.d = q.t - w.t - .02; } same[q.p] = q; (out[y.id] ||= []).push(q);
      }
    }
  });
  secs.forEach((x, i) => { if (!i || !x.gup || !x.gup.length) return; const id = 'src:' + ((m.leads[Math.min(x.b, m.blocks.length - 1)] || [])[0] ?? m.lead), ns = out[id], a = secs[i - 1]; if (!ns || (a.hand && a.hand[id])) return; const t0 = x.t0 + Math.min(...x.gup.map(n => n.t)); if (t0 < a.t0 + .5) return; const v = (ns.find(n => n.t >= x.t0 - .06) || { v: 72 }).v - 4;
    out[id] = ns.filter(n => n.h || !(n.t >= t0 - .04 && n.t < x.t0 - .06)); for (const n of out[id]) if (n.t < t0 && n.t + n.d > t0) n.d = Math.max(.1, t0 - n.t); for (const n of x.gup) out[id].push({ t: x.t0 + n.t, d: n.d, p: clamp(n.p + (x.tr || 0), 0, 127), v, s: 0 }); out[id].sort((p, q) => p.t - q.t || p.p - q.p); });
  if (m.ups) secs.forEach((x, i) => { // chaque motif emporte sa levée, posée à la fin de la partie précédente
    const U = m.ups[Math.min(x.b, m.blocks.length - 1)]; if (!i || !U || !U.length || !['theme', 'variation', 'climax'].includes(x.kind)) return; const a = secs[i - 1];
    for (const y of LY) { if (!y.src) continue; const us = U.filter(u => u.k === y.k && (x.kind !== 'variation' || y.role === 'theme')); if (!us.length || !x.on[y.id] || (a.hand && a.hand[y.id]) || st.cells[a.id + ':' + y.id] === 0) continue; const ns = out[y.id] ||= [], t0 = x.t0 - Math.max(...us.map(u => u.dt)); if (t0 < a.t0 - .01) continue;
      out[y.id] = ns.filter(n => !(n.t >= t0 - .04 && n.t < x.t0 - .06 && !n.h)); for (const n of out[y.id]) if (n.t < t0 && n.t + n.d > t0) n.d = Math.max(.1, t0 - n.t); const first = out[y.id].find(n => n.t >= x.t0 - .06), v = first ? first.v - 4 : 70;
      for (const u of us) out[y.id].push({ t: x.t0 - u.dt, d: u.d, p: clamp(u.p + (x.tr || 0) + (y.role === 'theme' ? x.lift || 0 : 0), 0, 127), v: clamp(Math.round(v), 12, 124), s: 1 }); a.on[y.id] = true; }
  }); if (m.ups) for (const k in out) out[k].sort((x, y) => x.t - y.t || x.p - y.p);
  if (st.mx && st.mx.on && st.mx.clar > 0) clearRoom(out, secs, st, LY, st.mx.clar / 100, B);
  if (flow > 0) weave(out, secs, st, LY, flow, B, key, !!cv.int);
  if (P.clean > 0) polish(out, secs, P.clean, SI);
  let tmap; if (cv.tempo) { tmap = []; for (let t = 0; t < T0; t++) { const v = Math.round(valueAt(cv.tempo, t + .001) * 100) / 100; if (!tmap.length || Math.abs(tmap[tmap.length - 1].bpm - v) > .04) tmap.push({ t, bpm: v }); } } if (!cv.tempo && exp_ > 0) { const z = breathe(secs, P0.tempo, B, exp_, st.type === 'loop', T0); if (z && z.length > 1) tmap = z; } const extra = { ...(tmap ? { tmap } : {}), regions: RG, ...(G2 ? { joints: joints(out, secs, LY, B) } : {}) };
  if (G2) { const tr = LY.map(y => { const l = st.layers[y.id] || { prog: 0, vol: 88 }, dr = y.id === 'perc' || y.role === 'drums'; return { id: y.id, name: y.name, src: y.src, role: y.role, lead: y.lead, ch: dr ? 9 : 0, prog: y.id === 'perc' ? (st.mix.pk ? 0 : 48) : l.prog, vol: l.vol, mute: l.mute, solo: l.solo, notes: (out[y.id] || []).sort((a, b) => a.t - b.t || a.p - b.p) }; }); let c = 0, port = 0; const use = {}; for (const t of tr) if (t.ch !== 9) { if (!t.notes.length) { t.ch = 0; continue; } if (c === 9) c++; if (c > 15) { c = 0; port++; } t.ch = c++; if (port) t.port = port; }
    return finish(automix(m, st, { fric: frictions(out, SI), ...extra, len: T0, tempo: P0.tempo, num: m.num, den: m.den, B, key, sections: secs, tracks: tr }), st, exp_); }
  let ch = 0; const tracks = LAYERS.filter(y => st.layers[y.id]).map(y => { const l = st.layers[y.id]; const c = y.id === 'perc' || y.id === 'drums' ? 9 : (ch === 9 && ch++, ch++); return { id: y.id, name: y.name, src: y.src, ch: c, prog: c === 9 ? 48 : l.prog, vol: l.vol, mute: l.mute, solo: l.solo, notes: (out[y.id] || []).sort((a, b) => a.t - b.t || a.p - b.p) }; });
  return finish(automix(m, st, { fric: frictions(out), ...extra, len: T0, tempo: P0.tempo, num: m.num, den: m.den, B, key, sections: secs, tracks }), st, exp_);
}
/* ---------- Bande-son : thèmes partagés entre morceaux ---------- */
const topLine = ns => { const o = []; for (const n of [...ns].sort((a, b) => a.t - b.t || b.p - a.p)) if (!o.length || n.t - o[o.length - 1].t > .06) o.push(n); return o; };
const degOf = (p, key) => { const sc = scale(key).map(x => mod(x - key.t, 12)).sort((a, b) => a - b), r = p - key.t, o = Math.floor(r / 12), q = mod(r, 12); let i = 0; for (let j = 0; j < sc.length; j++) if (sc[j] <= q) i = j; return o * 7 + i; }; // degré, sans tenir compte des altérations
function motif(m, b) { // un motif prêt à voyager : mélodie principale, harmonie, levée
  const q = partsOf(m, b), L = (m.leads && m.leads[b]) || [], lead = L[0], line = topLine(q.theme.filter(n => lead === undefined || n.k === lead)), rest = [...q.theme.filter(n => !line.includes(n)), ...['chords', 'srcbass', 'ost', 'voice'].flatMap(r => q[r] || [])], c = n => ({ t: Math.round(n.t * 1e3) / 1e3, d: Math.round(n.d * 1e3) / 1e3, p: n.p });
  const up = ((m.ups && m.ups[b]) || []).filter(u => u.k === lead).map(u => ({ t: -u.dt, d: u.d, p: u.p })); return { n: [...up, ...line].map(c), h: rest.map(c), len: q.len, B: m.B, key: { t: m.key.t, minor: !!m.key.minor } };
}
function kinship(mA, b, mB) { // retrouve le motif b de A dans les mélodies de B, à toute hauteur, en majeur comme en mineur
  const A = motif(mA, b).n; if (A.length < 7) return []; const prep = (l, k) => l.map((n, i) => ({ ...n, g: degOf(n.p, k), io: i + 1 < l.length ? l[i + 1].t - n.t : 0 })), a = prep(A, mA.key), res = [];
  mB.tracks.forEach((k, ki) => { if (!['theme', 'voice', 'ost', 'chords'].includes(k.role)) return; const x = prep(topLine(k.notes), mB.key), used = new Set();
    for (let i = 0; i + 6 < a.length; i++) for (let j = 0; j + 6 < x.length; j++) {
      if (used.has(i + ':' + j)) continue; let l = 0, sc = 0; const f = x[j].io / (a[i].io || 1), fs = [.5, 1, 2].find(z => Math.abs(z - f) < .08); if (!fs) continue;
      while (i + l + 1 < a.length && j + l + 1 < x.length && x[j + l + 1].g - x[j + l].g === a[i + l + 1].g - a[i + l].g && Math.abs(x[j + l].io - a[i + l].io * fs) < .2) { used.add((i + l) + ':' + (j + l)); l++; } sc = l + 1;
      const seg = a.slice(i, i + sc), kinds = new Set(seg.map(n => n.g)).size, moves = new Set(seg.slice(1).map((n, z) => n.g - seg[z].g)).size, rh = new Set(seg.map(n => n.io.toFixed(1))).size; if (sc >= 8 && kinds >= 4 && moves >= 3 && (rh > 1 || sc >= 12)) res.push({ track: ki, from: x[j].t, to: x[j + l].t + x[j + l].d, notes: sc, part: sc / a.length, scale: fs, shift: x[j].p - a[i].p });
    } }); return res.sort((p, q) => q.notes - p.notes);
}
function tune(g, key, mode, col) { // transpose un motif invité dans la tonalité du morceau ; col = 1 : garde son mode d'origine
  let d = mod(key.t - g.key.t, 12); if (d > 6) d -= 12; const S1 = scale({ t: 0, minor: g.key.minor }).map(x => mod(x, 12)).sort((a, b) => a - b), S2 = scale({ t: 0, minor: key.minor }).map(x => mod(x, 12)).sort((a, b) => a - b), k = mode === 'slow' || mode === 'far' ? 2 : 1;
  const f = p => { if (col || !!g.key.minor === !!key.minor) return p + d; const r = mod(p - g.key.t, 12), i = S1.indexOf(r); return i < 0 ? p + d : p + d + S2[i] - r; }; let len = g.len, z0 = 0; if (mode === 'frag' || mode === 'far') { const b = g.B || 4; z0 = Math.floor((g.n.find(n => n.t >= 0) || { t: 0 }).t / b + .01) * b; len = Math.min(g.len - z0, Math.max(2 * b, Math.min(4 * b, Math.round(g.len / 2 / b) * b))); }
  const mp = l => l.map(n => z0 ? { ...n, t: n.t - z0 } : n).filter(n => n.t < len - .05 && (n.t >= -.01 || !z0)).map(n => ({ t: n.t * k, d: Math.min(n.d, len - n.t) * k, p: f(n.p) })); return { n: mp(g.n), h: mp(g.h), len: len * k };
}
function under(g, x, key) { // en filigrane : le thème invité devient contre-chant, plié aux accords en place
  const z = tune(g, key, 0, 0), m = x.mel.length ? mean(x.mel.map(n => n.p)) : 70, its = mean(z.n.map(n => n.p)), o = 12 * Math.round((clamp(m - 9, 50, 64) - its) / 12), out = []; let last = null;
  for (let a = 0; a < x.len - 1; a += Math.ceil(z.len / x.B - .01) * x.B) for (const n of z.n) { const t = a + n.t; if (t < 0 || t >= x.len - .2) continue; const c = chordAt(x.cs, t), strong = mod(t + .02, 1) < .1 && n.d >= .7, p = near(n.p + o, strong ? tones(c) : scaleAt(key, c)); if (last && last.p === p && t - last.t < .2) continue; out.push(last = { t, d: Math.min(n.d, x.len - t), p, a: 3 }); }
  return out;
}
const guestBars = (g, mode, B) => Math.max(1, Math.ceil(tune(g, g.key, mode, 1).len / B - .01));
/* ---------- Pour le jeu : couches superposables, boucle, transitions ---------- */
const GAME = { theme: 1, voice: 1, chords: 1, srcbass: 1, pad: 1, bells: 1, ost: 2, accent: 2, fx: 2, arp: 2, bass: 2, counter: 2, drums: 3, puls: 3, double: 3, timp: 3, perc: 3, echo: 0 };
function gameRange(m, st, g = {}) { // passage bouclé : sans intro, respiration ni conclusion par défaut
  const F = st.form, find = id => F.findIndex(s => s.id === id); let a = find(g.a), b = find(g.b); if (a < 0) { a = F.findIndex(s => !['intro', 'outro', 'break'].includes(s.kind)); if (a < 0) a = 0; }
  if (b < 0) { b = a; while (b + 1 < F.length && !['break', 'climax', 'outro'].includes(F[b + 1].kind)) b++; } return b < a ? [b, a] : [a, b];
}
function game(m, st) {
  const g = st.game || {}, [a, b] = gameRange(m, st, g), J = x => JSON.parse(JSON.stringify(x)), LY = layersOf(m), lvOf = y => { const v = g.lv && g.lv[y.id]; return v === undefined ? GAME[roleOf(y)] ?? 1 : v; }, mk = lv => {
    const x = J(st); x.type = 'loop'; x.steady = 1; if (x.curves) delete x.curves.tempo; if (x.mx) x.mx.clar = 0; const P = x.params; P.intens = clamp(lv === 1 ? P.intens - 15 : lv === 2 ? P.intens + 8 : Math.max(78, P.intens + 25), 0, 100); if (lv === 3) P.dens = clamp(P.dens + 12, 0, 100);
    if (lv === 3) x.mix = { ...x.mix, f: { ...x.mix.f, pulse: Math.max(.7, (x.mix.f || {}).pulse || 0) } };
    for (const s of x.form) { s.o = s.o || {}; s.o.b = { ...(s.o.b || {}) }; for (const y of LY) if (!y.src && lvOf(y) === lv && lv) s.o.b[y.id] = (s.o.b[y.id] || 0) + (lv === 1 ? .3 : 1); }
    const c = { ...J(x.form[a]), id: 'reprise' }; x.form.splice(b + 1, 1, c); return build(m, x); }; // la partie qui suit est la reprise : l'enchaînement est travaillé comme les autres
  const B_ = [0, mk(1), mk(2), mk(3)], S0 = B_[1].sections, t0 = S0[a].t0, t1 = S0[b].t0 + S0[b].len, len = t1 - t0, out = {}, secs = S0.slice(a, b + 1).map(s => ({ ...s, t0: s.t0 - t0 })), tr = [];
  for (const y of LY) {
    const lv = lvOf(y), t = B_[lv || 1].tracks.find(t => t.id === y.id); if (!t || t.mute) continue; const ns = lv ? t.notes.filter(n => n.t >= t0 - .05 && n.t < t1 - .05).map(n => { const at = Math.max(0, n.t - t0); return { ...n, t: at, d: Math.min(n.d, len - at) }; }) : []; out[y.id] = ns; const { expr, ped, lvl, solo, ...k } = t; tr.push({ ...k, lv, notes: ns });
  }
  const SI = LY.filter(y => y.src && !['drums', 'fx'].includes(y.role)).map(y => y.id); if (st.params.clean > 0) polish(out, secs, st.params.clean / 100, SI); for (const t of tr) t.notes = out[t.id].sort((x, y) => x.t - y.t || x.p - y.p);
  let c = 0, port = 0; for (const t of tr) { delete t.port; if (t.ch === 9) continue; if (!t.notes.length) { t.ch = 0; continue; } if (c === 9) c++; if (c > 15) { c = 0; port++; } t.ch = c++; if (port) t.port = port; }
  const mx = { on: 1, lead: Math.min(100, (st.mx ? st.mx.lead : 60) + 30), clar: 0 }, same = [2, 3].every(l => B_[l].sections.slice(a, b + 1).every((s, i) => JSON.stringify(s.cs) === JSON.stringify(B_[1].sections[a + i].cs)));
  const r = finish(automix(m, { ...st, mx }, { fric: frictions(out, SI), len, tempo: st.params.tempo, num: m.num, den: m.den, B: m.B, key: m.key, sections: secs, tracks: tr }), st, ((st.ip || {}).exp || 0) / 100);
  r.joint = (B_[2].joints || []).find(j => j.id === 'reprise') || null; r.same = same; r.range = [a, b]; const c0 = secs[0].cs[0], sh = q => tones(q).filter(p => tones(c0).includes(p)).length;
  r.points = []; for (const s of secs) for (let t = 0; t < s.len - .1; t += m.B) { const q = chordAt(s.cs, t), n = sh(q); if (!r.points.length || n >= 2) r.points.push({ bar: Math.round((s.t0 + t) / m.B) + 1, chord: chName(q), best: q.r === c0.r && n >= 3 }); }
  return r;
}
function links(m, st, gm) { // transitions courtes : montée, retombée, fin
  const B = m.B, s0 = gm.sections[0], tr = s0.tr || 0, sh = c => ({ ...c, r: mod(c.r + tr, 12) }), c0 = sh(s0.cs[0]), V = { r: mod(c0.r + 7, 12), iv: [0, 4, 7] }, kt = { ...m.key, t: mod(m.key.t + tr, 12) }, pg = (id, d) => (st.layers[id] || {}).prog ?? d, th = gm.tracks.find(t => roleOf(t) === 'theme') || gm.tracks[0], n0 = th.notes[0] || { p: 67 };
  const vo = (c, lo) => tones(c).map(p => { let q = lo + mod(p - lo, 12); return q; }).sort((x, y) => x - y), base = { tempo: gm.tempo, num: m.num, den: m.den, B, key: m.key, mix: 1, gain: gm.gain, sections: [] };
  const wrap = (len, ts) => { let c = 0; return { ...base, len, tracks: ts.filter(t => t.notes.length).map(t => ({ mute: 0, solo: 0, pan: 64, rev: 60, vol: 96, ...t, ch: t.dr ? 9 : (c === 9 && c++, c++), prog: t.dr ? 48 : t.prog, notes: t.notes.map(n => ({ s: 0, ...n, v: clamp(Math.round(n.v), 12, 122) })).sort((x, y) => x.t - y.t) })) }; };
  const L = 2 * B, sc = scaleAt(kt, V), up = [], q0 = Math.ceil(B / .5); { let p = near(n0.p, sc); for (let i = 0; i < q0; i++) { p = stepBy(p, -1, sc); up.unshift({ t: L - (i + 1) * .5, d: .48, p, v: 100 - i * 4 }); } }
  const rp = 40 + mod(V.r - 40, 12), roll = []; for (let t = B; t < L - .01; t += .25) roll.push({ t, d: .24, p: rp, v: 45 + 65 * (t - B) / B }); const bs = 31 + mod(V.r - 31, 12), puls = []; for (let t = 0; t < L - .01; t += .5) puls.push({ t, d: .42, p: bs, v: 58 + 50 * t / L }); const dr = []; for (let t = L - B / 2; t < L - .01; t += .25) dr.push({ t, d: .2, p: [47, 45, 43, 41][Math.min(3, Math.floor((t - L + B / 2) / (B / 2) * 4))], v: 70 + 45 * (t - L + B / 2) / (B / 2) });
  const rise = wrap(L, [{ id: 'x-cordes', name: LAYERS.find(y => y.id === 'pad').name, prog: 44, vol: 84, notes: vo(V, 55).flatMap(p => [{ t: 0, d: B - .02, p, v: 62 }, { t: B, d: B - .02, p, v: 88 }]), expr: Array.from({ length: Math.round(L * 2) }, (_, i) => ({ t: i / 2, v: Math.round(70 + 57 * i / (L * 2)) })) }, { id: 'x-basse', name: LAYERS.find(y => y.id === 'bass').name, prog: pg('bass', 43), vol: 100, notes: puls }, { id: 'x-elan', name: LAYERS.find(y => y.id === 'theme').name, prog: 48, vol: 92, notes: up }, { id: 'x-timb', name: LAYERS.find(y => y.id === 'timp').name, prog: 47, vol: 96, notes: roll }, { id: 'x-perc', name: LAYERS.find(y => y.id === 'perc').name, dr: 1, vol: 90, notes: dr }]);
  const lo = 31 + mod(c0.r - 31, 12), ar = [...vo(c0, 72), ...vo(c0, 60)].sort((x, y) => y - x), fall = wrap(L, [{ id: 'x-cordes', name: LAYERS.find(y => y.id === 'pad').name, prog: pg('pad', 48), vol: 84, notes: vo(c0, 55).map(p => ({ t: 0, d: L - .05, p, v: 78 })), expr: Array.from({ length: Math.round(L * 2) }, (_, i) => ({ t: i / 2, v: Math.round(124 - 60 * i / (L * 2)) })) }, { id: 'x-basse', name: LAYERS.find(y => y.id === 'bass').name, prog: pg('bass', 43), vol: 96, notes: [{ t: 0, d: L - .1, p: lo, v: 82 }] }, { id: 'x-eclat', name: LAYERS.find(y => y.id === 'bells').name, prog: pg('bells', 9), vol: 84, rev: 90, notes: ar.map((p, i) => ({ t: 1 + i * Math.min(1, (L - 1.5) / ar.length), d: 1, p, v: 78 - i * 6 })) }, { id: 'x-timb', name: LAYERS.find(y => y.id === 'timp').name, prog: 47, vol: 96, notes: [{ t: 0, d: 1.5, p: lo + 12, v: 104 }] }, { id: 'x-perc', name: LAYERS.find(y => y.id === 'perc').name, dr: 1, vol: 84, notes: [{ t: 0, d: 2, p: 49, v: 88 }] }]);
  const x = JSON.parse(JSON.stringify(st)); delete x.curves; delete x.amb; delete x.hand; x.cells = {}; x.type = 'short'; x.form = [S('outro', st.form[gm.range[0]].b, .55, 4, tr)]; const e = build(m, x), end = { ...e, tracks: e.tracks.filter(t => t.notes.length && !t.mute).map(t => ({ ...t, id: 'f-' + t.id, solo: 0 })) };
  return { rise, fall, end };
}
const stateOf = (a, lv, only) => ({ ...a, tracks: a.tracks.filter(t => t.lv && (only ? t.lv === lv : t.lv <= lv)).map(t => ({ ...t, solo: 0, mute: 0 })) });
function exportOf(a, loop) {
  const solo = a.tracks.some(t => t.solo);
  return { tempo: a.tempo, tmap: a.tmap, num: a.num, den: a.den, len: a.len, tracks: a.tracks.filter(t => t.notes.length && (solo ? t.solo : !t.mute)), markers: [...(loop ? [{ t: 0, s: 'loopStart' }] : []), ...a.sections.map((s, i) => ({ t: s.t0, s: (i + 1) + ' ' + KINDS[s.kind].replace('’', "'") })), ...(loop ? [{ t: a.len, s: 'loopEnd' }] : [])] };
}
root.Engine = { IDEAS, varyOn, idea, alike, feats, planFor, phrase, marks, motif, kinship, tune, guestBars, topLine, degOf, game, gameRange, links, stateOf, GAME, automix, DESK, thread, mainOf, kin, scaleAt, allT, chordAt, CURVES, pointsOf, valueAt, regionsOf, lensOf, clock, parseMidi, writeMidi, analyse, build, exportOf, makeForm, initLayers, chroma, partsOf, detectChords, chName, S, LAYERS, MOODS, TAGS, ARCS, mixOf, readText, migrate, inspect, applyFix, analyse2, layersOf, findKey2, segment, rests, quietOf, taste, tasteWords, variants, withVariant, GENL, KNOBS, KINDS, FORMS, ROLE, FR, NN, rng, clamp };
})(globalThis);
