#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Summer storm-risk check, scored before it goes live. A warm-season day (April–September) is
// flagged at a rain point when the air above it holds unusually much water (ERA5 total column
// water vapour above a high percentile of that calendar month) and the model rains somewhere in
// the 3 × 3 block of 0.25° cells around the city. Percentiles come from the climate period; the
// percentile and the rain trigger are chosen on 1992–2000 and tested on 2001–2009, then on the
// named summer floods. Also scored together with the live forecast checks.
//   node tools/verify/storm-risk.mjs <series dir> <grid dir> <tcwv dir> [--out verify/storm-risk.json]
import { readFile, writeFile } from 'node:fs/promises';
import { landState, effective, RAIN_MODERATE } from '../../src/climate.mjs';

const args = process.argv.slice(2);
const [sdir, gdir, tdir] = args;
const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'verify/storm-risk.json';
const CENTRE = args.includes('--centre');
const FIX = args.includes('--rule') ? args[args.indexOf('--rule') + 1].split(',').map(Number) : null; // e.g. --rule 0.98,1
const sites = JSON.parse(await readFile('src/sites.json', 'utf8')).rain;
const truth = JSON.parse(await readFile('verify/truth-desinventar.json', 'utf8'));
const recent = JSON.parse(await readFile('verify/events-recent.json', 'utf8')).events;
const day = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 864e5);
const iso = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const month = (n) => +iso(n).slice(5, 7);
const WARM = [4, 5, 6, 7, 8, 9], W = 1, GAP = 2;
const CLIMATE = ['1991-10-01', '2024-09-30'];
const key = (la, lo) => `${la.toFixed(2)}_${lo.toFixed(2)}`;
const roll3 = (v) => v.map((_, d) => (d < 2 || v[d] == null || v[d - 1] == null || v[d - 2] == null ? null : v[d] + v[d - 1] + v[d - 2]));
const pctl = (a, p) => { const s = a.filter((v) => v != null).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

const S = {};
for (const s of sites) {
  const j = JSON.parse(await readFile(`${sdir}/rain-${s.id}.json`, 'utf8'));
  const tv = JSON.parse(await readFile(`${tdir}/tcwv-${s.id}.json`, 'utf8'));
  // live forecast checks (perfect forecast), with the live Moderate rule
  const P = j.precipitation_sum, snow = j.snowfall_water_equivalent_sum;
  const L = landState({ sm1: j.soil_moisture_0_to_7cm_mean, sm2: j.soil_moisture_7_to_28cm_mean, snowfall: snow, temp: j.temperature_2m_mean }, s.soilRange);
  const E = P.map((p, i) => effective(p == null ? null : Math.max(0, p - (snow[i] || 0)), L.melt[i], L.share[i]));
  const checks = [[P, s.thr], [roll3(P), s.thr3], [E, s.thrE], [roll3(E), s.thrE3]];
  const d0 = day(j.time0), f = RAIN_MODERATE.factor;
  const live = (n) => checks.some(([v, t]) => { const x = v[n - d0]; return x != null && x > t.rp2 * f; });
  // rain anywhere in the 3 × 3 block
  const cells = [{ d0, p: P }];
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) if (a || b) {
    try { const g = JSON.parse(await readFile(`${gdir}/cell-${key(s.glat + a * 0.25, s.glon + b * 0.25)}.json`, 'utf8')); cells.push({ d0: day(g.time0), p: g.p }); } catch { /* missing */ }
  }
  // --centre: rain at the city cell only (what the live system forecasts), else the 3 × 3 block
  const blockRain = (n) => Math.max(0, ...(CENTRE ? cells.slice(0, 1) : cells).map((c) => c.p[n - c.d0] ?? 0));
  // water vapour and its monthly percentiles over the climate period
  const t0 = day(tv.time0);
  const vap = (n) => tv.max[n - t0];
  const byMonth = {};
  for (let n = day(CLIMATE[0]); n <= day(CLIMATE[1]); n++) (byMonth[month(n)] ||= []).push(vap(n));
  S[s.id] = { live, blockRain, vap, byMonth, pct: {} };
}
const thrFor = (id, m, p) => { const s = S[id]; s.pct[`${m}_${p}`] ??= pctl(s.byMonth[m], p); return s.pct[`${m}_${p}`]; };
const risk = (id, n, { p, r }) => WARM.includes(month(n)) && (S[id].vap(n) ?? -1) >= thrFor(id, month(n), p) && S[id].blockRain(n) >= r;

const episodes = (days) => days.reduce((e, n) => { const l = e.at(-1); if (l && n - l[1] <= GAP + 1) l[1] = n; else e.push([n, n]); return e; }, []);
// mode: 'risk' (storm check alone), 'live' (forecast checks), 'both'
function score(mode, opt, from, to, warmOnly = false) {
  let fl = 0, hit = 0, al = 0, fa = 0;
  for (const s of sites) {
    const days = [];
    for (let n = day(from); n <= day(to); n++) {
      const a = mode === 'live' ? S[s.id].live(n) : mode === 'risk' ? risk(s.id, n, opt) : S[s.id].live(n) || risk(s.id, n, opt);
      if (a) days.push(n);
    }
    const set = new Set(days), eps = episodes(days);
    const fls = truth.sites[`rain:${s.id}`].episodes.filter((e) => e.from >= from && e.from <= to && (!warmOnly || WARM.includes(+e.from.slice(5, 7))));
    const all = truth.sites[`rain:${s.id}`].episodes;
    const fd = new Set(all.flatMap((e) => { const r = []; for (let n = day(e.from) - W; n <= day(e.to) + W; n++) r.push(n); return r; }));
    for (const e of fls) { fl++; let h = false; for (let n = day(e.from) - W; n <= day(e.to) + W; n++) if (set.has(n)) h = true; hit += h; }
    al += eps.length; fa += eps.filter(([a, b]) => { for (let n = a; n <= b; n++) if (fd.has(n)) return false; return true; }).length;
  }
  const years = (day(to) - day(from) + 1) / 365.25;
  return { floods: fl, hits: hit, alerts: al, falseAlarms: fa, pod: +(hit / fl).toFixed(3), far: al ? +(fa / al).toFixed(3) : null, alertsPerSiteYear: +(al / sites.length / years).toFixed(2) };
}
// seasonal chance: same flagged days moved by whole years
function chance(opt, from, to) {
  let fl = 0, hit = 0;
  for (const s of sites) {
    const fls = truth.sites[`rain:${s.id}`].episodes.filter((e) => e.from >= from && e.from <= to && WARM.includes(+e.from.slice(5, 7)));
    for (const sh of [-3, -2, -1, 1, 2, 3]) for (const e of fls) {
      fl++; let h = false; for (let n = day(e.from) - W; n <= day(e.to) + W; n++) if (risk(s.id, n + Math.round(sh * 365.25), opt)) h = true; hit += h;
    }
  }
  return +(hit / fl).toFixed(3);
}

const FIT = ['1992-01-01', '2000-12-31'], TEST = ['2001-01-01', '2009-12-31'], ALL = ['1992-01-01', '2009-12-31'];
const grid = [];
for (const p of [0.95, 0.97, 0.98, 0.99, 0.995]) for (const r of [0, 1, 3, 5]) {
  grid.push({ p, r, fit: score('risk', { p, r }, ...FIT, true), test: score('risk', { p, r }, ...TEST, true) });
}
console.log('storm check alone, warm-season floods (fit | test):');
for (const g of grid) console.log(`  p${(g.p * 100).toFixed(1)} rain>=${g.r}: fit POD ${g.fit.pod} FAR ${g.fit.far} alerts/yr ${g.fit.alertsPerSiteYear} | test POD ${g.test.pod} FAR ${g.test.far} alerts/yr ${g.test.alertsPerSiteYear}`);
// pick on the fit years: best share of warm floods caught per alert above chance, among settings with ≤ 1 alert a site a year
const ok = grid.filter((g) => g.fit.alertsPerSiteYear <= 1 && g.fit.alerts > 0);
const pick = ok.sort((a, b) => (b.fit.hits / Math.max(1, b.fit.alerts)) * Math.sqrt(b.fit.pod) - (a.fit.hits / Math.max(1, a.fit.alerts)) * Math.sqrt(a.fit.pod))[0];
const opt = FIX ? { p: FIX[0], r: FIX[1] } : { p: pick.p, r: pick.r };
console.log(`\n${FIX ? 'fixed' : 'picked on 1992-2000'}: p${opt.p * 100} rain>=${opt.r}${CENTRE ? ' at the city' : ' in the block'}`);
const res = {
  rule: { ...opt, rainAt: CENTRE ? 'city cell' : '3 × 3 block', chosen: FIX ? 'fixed' : 'fit years' }, grid,
  warm: { live: score('live', opt, ...ALL, true), risk: score('risk', opt, ...ALL, true), both: score('both', opt, ...ALL, true), chance: chance(opt, ...ALL) },
  test: { live: score('live', opt, ...TEST, true), both: score('both', opt, ...TEST, true), risk: score('risk', opt, ...TEST, true) },
  allFloods: { live: score('live', opt, ...ALL), both: score('both', opt, ...ALL) },
  // what the fit years alone would have picked, scored on the test years
  fitPick: { p: pick.p, r: pick.r, test: score('both', { p: pick.p, r: pick.r }, ...TEST, true) },
};
for (const [k, v] of Object.entries(res.warm)) console.log(`warm ${k}:`, JSON.stringify(v));
for (const [k, v] of Object.entries(res.test)) console.log(`test warm ${k}:`, JSON.stringify(v));
for (const [k, v] of Object.entries(res.allFloods)) console.log(`all floods ${k}:`, JSON.stringify(v));
// named floods
res.recent = recent.map((ev) => ({ id: ev.id, sites: ev.sites.filter((k) => k.startsWith('rain:')).map((k) => {
  const id = k.slice(5); let flagged = false, vmax = 0, thr = null;
  for (let n = day(ev.from) - W; n <= day(ev.to) + W; n++) {
    if (risk(id, n, opt)) flagged = true;
    if ((S[id].vap(n) ?? 0) > vmax) { vmax = S[id].vap(n); thr = thrFor(id, month(n), opt.p); }
  }
  return { key: k, flagged, vapourMax: vmax, threshold: thr };
}) }));
for (const e of res.recent) console.log('recent', e.id, e.sites.map((x) => `${x.key.slice(5)}=${x.flagged ? 'FLAG' : '-'}(${x.vapourMax}/${x.threshold})`).join(' '));
await writeFile(outFile, JSON.stringify(res, null, 1));

// --write-sites: store the rule's monthly vapour levels for the live check in src/sites.json, with
// the days a year that reach Moderate once the storm check is added (perfect forecast, climate period)
if (args.includes('--write-sites')) {
  const all = JSON.parse(await readFile('src/sites.json', 'utf8'));
  let years = 0;
  for (let y = +CLIMATE[0].slice(0, 4); y < +CLIMATE[1].slice(0, 4); y++) years++;
  for (const s of all.rain) {
    if (!S[s.id]) continue;
    let n = 0;
    for (let d = day(CLIMATE[0]); d <= day(CLIMATE[1]); d++) n += S[s.id].live(d) || risk(s.id, d, opt);
    s.storm = {
      vapour: Object.fromEntries(WARM.map((m) => [m, +thrFor(s.id, m, opt.p).toFixed(1)])),
      alertDaysPerYear: +(n / years).toFixed(2),
    };
  }
  all.info.stormRule = 'rain points, April–September: Moderate' + ` when the day's highest total column water vapour reaches ` +
    `the ${opt.p * 100}th percentile of that month (ERA5, water years ${+CLIMATE[0].slice(0, 4) + 1}–${CLIMATE[1].slice(0, 4)}) and the models bring at least ${opt.r} mm of rain to the city`;
  await writeFile('src/sites.json', JSON.stringify(all, null, 1));
  console.log(`wrote storm levels for ${all.rain.filter((s) => s.storm).length} rain points to src/sites.json`);
}
