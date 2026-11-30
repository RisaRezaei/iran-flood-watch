#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// EFAS-style comparison. EFAS's flash-flood indicator (ERIC) weighs upstream rain by how wet the
// soil is, compares it with each small catchment's own climate (return levels), and flags any
// catchment of up to 1000 km² in the area. Rebuilt here on the same ERA5 data the live rules use:
// every 0.25° cell (~600 km²) in the 3 × 3 block around a rain point counts as one catchment,
// E = soil-wetness share × daily rain, with 2-, 5- and 20-year levels of E per cell. A site is
// warned when any of its nine cells passes. Scored exactly like tools/verify/score.mjs.
//   node tools/verify/eric.mjs <series dir> <grid dir> [--out verify/eric.json]
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { waterYearMaxima, gumbelLmoments, topSoil, quantileOf, wetness, shedShare, LAND } from '../../src/climate.mjs';

const args = process.argv.slice(2);
const [sdir, gdir] = args;
const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'verify/eric.json';
const sites = JSON.parse(await readFile('src/sites.json', 'utf8'));
const truth = JSON.parse(await readFile('verify/truth-desinventar.json', 'utf8'));
const recent = JSON.parse(await readFile('verify/events-recent.json', 'utf8')).events;
const [FROM, TO] = truth.period;
const CLIMATE = ['1991-10-01', '2024-09-30'];
const W = 1, GAP = 2;
const day = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 864e5);
const iso = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const key = (la, lo) => `${la.toFixed(2)}_${lo.toFixed(2)}`;

// one cell: daily E and its return levels
function cell(time0, p, sm1, sm2) {
  const theta = sm1.map((v, i) => topSoil(v, sm2[i]));
  const range = [quantileOf(theta, LAND.lo), quantileOf(theta, LAND.hi)];
  const w = theta.map((t) => wetness(t, range));
  const E = p.map((r, i) => (r == null ? null : shedShare(i ? (w[i - 1] ?? w[i]) : w[i]) * r));
  const d0 = day(time0), n = Math.min(E.length, day(CLIMATE[1]) - d0 + 1);
  const time = Array.from({ length: n }, (_, i) => iso(d0 + i));
  const thr = gumbelLmoments(Object.values(waterYearMaxima(time, E.slice(0, n))).map((o) => o.v));
  return { d0, E, thr };
}

const S = {};
for (const s of sites.rain) {
  const j = JSON.parse(await readFile(`${sdir}/rain-${s.id}.json`, 'utf8'));
  const cells = [cell(j.time0, j.precipitation_sum, j.soil_moisture_0_to_7cm_mean, j.soil_moisture_7_to_28cm_mean)];
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
    if (!a && !b) continue;
    const k = key(s.glat + a * 0.25, s.glon + b * 0.25);
    try {
      const g = JSON.parse(await readFile(`${gdir}/cell-${k}.json`, 'utf8'));
      cells.push(cell(g.time0, g.p, g.sm1, g.sm2));
    } catch { /* missing cell: the block is scored with what is there */ }
  }
  S[s.id] = cells;
}
const missing = Object.values(S).reduce((t, c) => t + 9 - c.length, 0);

// alert days for a site: any cell (or the centre only) above rp × scale
const alertDays = (id, { rp = 'rp2', scale = 1, centre = false, from = FROM, to = TO } = {}) => {
  const out = [];
  for (let n = day(from); n <= day(to); n++) {
    const cs = centre ? S[id].slice(0, 1) : S[id];
    if (cs.some((c) => { const v = c.E[n - c.d0]; return v != null && v > c.thr[rp] * scale; })) out.push(n);
  }
  return out;
};
const episodes = (days) => days.reduce((e, n) => { const l = e.at(-1); if (l && n - l[1] <= GAP + 1) l[1] = n; else e.push([n, n]); return e; }, []);
function pooled(opt = {}) {
  let fl = 0, hit = 0, al = 0, fa = 0;
  const years = (day(opt.to || TO) - day(opt.from || FROM) + 1) / 365.25;
  for (const s of sites.rain) {
    const days = alertDays(s.id, opt), set = new Set(days), eps = episodes(days);
    const fls = truth.sites[`rain:${s.id}`].episodes.filter((e) => (!opt.from || e.from >= opt.from) && (!opt.to || e.from <= opt.to));
    const fd = new Set(fls.flatMap((e) => { const r = []; for (let n = day(e.from) - W; n <= day(e.to) + W; n++) r.push(n); return r; }));
    for (const e of fls) { fl++; let h = false; for (let n = day(e.from) - W; n <= day(e.to) + W; n++) if (set.has(n)) h = true; hit += h; }
    al += eps.length; fa += eps.filter(([a, b]) => { for (let n = a; n <= b; n++) if (fd.has(n)) return false; return true; }).length;
  }
  return { floods: fl, hits: hit, alerts: al, falseAlarms: fa, pod: +(hit / fl).toFixed(3), far: +(fa / al).toFixed(3),
    csi: +(hit / (fl + fa)).toFixed(3), alertsPerSiteYear: +(al / sites.rain.length / years).toFixed(2) };
}
const SCALES = [0.6, 0.7, 0.8, 0.9, 1, 1.25, 1.5, 2, 2.5];
const res = {
  method: 'EFAS-style (ERIC) area index on ERA5: soil-wetness share × daily rain in each 0.25° cell of the 3 × 3 block around a rain point; a site is warned when any cell passes its own return level',
  missingCells: missing,
  area: { rp2: pooled(), rp5: pooled({ rp: 'rp5' }), sweep: SCALES.map((k) => ({ scale: k, ...pooled({ scale: k }) })) },
  centre: { rp2: pooled({ centre: true }), sweep: SCALES.map((k) => ({ scale: k, ...pooled({ scale: k, centre: true }) })) },
  split: { fit: pooled({ from: '1992-01-01', to: '2000-12-31' }), test: pooled({ from: '2001-01-01', to: '2009-12-31' }),
    fit5: pooled({ rp: 'rp5', from: '1992-01-01', to: '2000-12-31' }), test5: pooled({ rp: 'rp5', from: '2001-01-01', to: '2009-12-31' }) },
};
// recent named floods: highest level any cell reached in the window (1 = 2-year, 2 = 5-year, 3 = 20-year)
res.recent = recent.map((ev) => ({ id: ev.id, sites: ev.sites.filter((k) => k.startsWith('rain:')).map((k) => {
  const id = k.slice(5); let lvl = 0;
  for (let n = day(ev.from) - W; n <= day(ev.to) + W; n++) for (const c of S[id]) {
    const v = c.E[n - c.d0]; if (v == null) continue;
    lvl = Math.max(lvl, v > c.thr.rp20 ? 3 : v > c.thr.rp5 ? 2 : v > c.thr.rp2 ? 1 : 0);
  }
  return { key: k, level: lvl };
}) }));
await writeFile(outFile, JSON.stringify(res, null, 1));
const show = (o) => `POD ${o.pod} FAR ${o.far} CSI ${o.csi} hits ${o.hits}/${o.floods} alerts/site/yr ${o.alertsPerSiteYear}`;
console.log(`missing cells: ${missing}`);
console.log('area, 2-year:', show(res.area.rp2)); console.log('area, 5-year (EFAS notification):', show(res.area.rp5)); console.log('centre only, 2-year:', show(res.centre.rp2));
for (const s of res.area.sweep) console.log(`  area x${s.scale}: ${show(s)}`);
for (const s of res.centre.sweep) console.log(`  centre x${s.scale}: ${show(s)}`);
console.log('split', JSON.stringify(res.split));
for (const e of res.recent) console.log('recent', e.id, e.sites.map((x) => `${x.key.slice(5)}=${x.level}`).join(' '));
