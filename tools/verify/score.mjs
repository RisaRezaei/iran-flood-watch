#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Hindcast and scores. Runs every site day by day over the observed record (ERA5 rain, soil and
// snow; GloFAS v4 reanalysis flow) with the live thresholds and checks, as if each day's forecast
// had been perfect, and compares the alerts with reported floods (verify/truth-desinventar.json).
//   node tools/verify/score.mjs <series dir> [--out verify/scores.json]
import { readFile, writeFile } from 'node:fs/promises';
import { landState, effective } from '../../src/climate.mjs';

const args = process.argv.slice(2);
const dir = args[0];
const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'verify/scores.json';
const sites = JSON.parse(await readFile('src/sites.json', 'utf8'));
const truth = JSON.parse(await readFile('verify/truth-desinventar.json', 'utf8'));
const [FROM, TO] = truth.period;
const WIN = { rain: 1, river: 3 };  // days either side of a flood report an alert may fall
const GAP = 2;                      // alert days up to this many days apart form one episode
const day = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 864e5);
const iso = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const roll3 = (v) => v.map((_, d) => (d < 2 || v[d] == null || v[d - 1] == null || v[d - 2] == null ? null : v[d] + v[d - 1] + v[d - 2]));
const lvl = (v, t, f = 1) => (v == null || !t ? 0 : v > t.rp20 * f ? 3 : v > t.rp5 * f ? 2 : v > t.rp2 * f ? 1 : 0);

// daily indices per site: { d0, checks: [[values, thr], ...] }
const data = {};
for (const s of sites.rain) {
  const j = JSON.parse(await readFile(`${dir}/rain-${s.id}.json`, 'utf8'));
  const P = j.precipitation_sum, snow = j.snowfall_water_equivalent_sum;
  const L = landState({ sm1: j.soil_moisture_0_to_7cm_mean, sm2: j.soil_moisture_7_to_28cm_mean, snowfall: snow, temp: j.temperature_2m_mean }, s.soilRange);
  const E = P.map((p, i) => effective(p == null ? null : Math.max(0, p - (snow[i] || 0)), L.melt[i], L.share[i]));
  data[`rain:${s.id}`] = { kind: 'rain', site: s, d0: day(j.time0), checks: { P: [P, s.thr], P3: [roll3(P), s.thr3], E: [E, s.thrE], E3: [roll3(E), s.thrE3] } };
}
for (const s of sites.river) {
  const j = JSON.parse(await readFile(`${dir}/river-${s.id}.json`, 'utf8'));
  data[`river:${s.id}`] = { kind: 'river', site: s, d0: day(j.time0), checks: { Q: [j.q, s.thr] } };
}

// alert days (level >= minLevel) inside [from, to] for one site
function alertDays(D, { minLevel = 1, scale = 1, use = null, from = FROM, to = TO } = {}) {
  const a = [], f = day(from), t = day(to);
  for (let n = f; n <= t; n++) {
    const i = n - D.d0; let l = 0;
    for (const [k, [v, thr]] of Object.entries(D.checks)) if (!use || use.includes(k)) l = Math.max(l, lvl(v[i], thr, scale));
    if (l >= minLevel) a.push(n);
  }
  return a;
}
const episodes = (days) => days.reduce((eps, n) => { const e = eps.at(-1); if (e && n - e[1] <= GAP + 1) e[1] = n; else eps.push([n, n]); return eps; }, []);

function scoreSite(key, opt = {}) {
  const D = data[key], w = WIN[D.kind];
  const floods = truth.sites[key].episodes.filter(opt.filter || (() => true)).map((e) => [day(e.from), day(e.to), e]);
  const shift = opt.shiftYears ? Math.round(opt.shiftYears * 365.25) : 0;
  const days = alertDays(D, opt).map((n) => n + shift);
  const set = new Set(days), alerts = episodes(days);
  const near = (a, b) => { for (let n = a; n <= b; n++) if (set.has(n)) return true; return false; };
  const hitList = floods.filter(([a, b]) => near(a - w, b + w));
  const floodDays = new Set(truth.sites[key].episodes.flatMap((e) => { const r = []; for (let n = day(e.from) - w; n <= day(e.to) + w; n++) r.push(n); return r; }));
  const fa = alerts.filter(([a, b]) => { for (let n = a; n <= b; n++) if (floodDays.has(n)) return false; return true; });
  return { floods: floods.length, hits: hitList.length, alerts: alerts.length, falseAlarms: fa.length, alertDays: days.length, hitList, faList: fa };
}
const years = (day(TO) - day(FROM) + 1) / 365.25;
function pooled(kind, opt = {}) {
  const t = { floods: 0, hits: 0, alerts: 0, falseAlarms: 0, alertDays: 0 };
  for (const key of Object.keys(data).filter((k) => data[k].kind === kind)) {
    const r = scoreSite(key, opt); for (const k of Object.keys(t)) t[k] += r[k];
  }
  const nSites = Object.keys(data).filter((k) => data[k].kind === kind).length;
  return { ...t, pod: +(t.hits / t.floods).toFixed(3), far: +(t.falseAlarms / t.alerts).toFixed(3),
    csi: +(t.hits / (t.floods + t.falseAlarms)).toFixed(3), alertsPerSiteYear: +(t.alerts / nSites / years).toFixed(2) };
}
const big = (e) => e[2] ? (e[2].deaths > 0 || e[2].houses > 0 || e[2].n >= 3) : false;
const bigF = (e) => e.deaths > 0 || e.houses > 0 || e.n >= 3;
// same alerts moved by whole years: keeps the season, breaks the link to the actual storm
const seasonal = (kind, opt = {}) => {
  const ks = [-3, -2, -1, 1, 2, 3].map((y) => pooled(kind, { ...opt, shiftYears: y }));
  return { pod: +(ks.reduce((a, r) => a + r.pod, 0) / ks.length).toFixed(3), far: +(ks.reduce((a, r) => a + r.far, 0) / ks.length).toFixed(3) };
};

const res = { period: truth.period, years: +years.toFixed(1), window: WIN, gap: GAP, overall: {}, levels: {}, sweep: {}, ground: {}, sites: {} };
for (const kind of ['rain', 'river']) {
  res.overall[kind] = { all: pooled(kind), significant: pooled(kind, { filter: bigF }), seasonalBaseline: seasonal(kind), seasonalBaselineSignificant: seasonal(kind, { filter: bigF }) };
  res.levels[kind] = [1, 2, 3].map((L) => ({ level: L, ...pooled(kind, { minLevel: L }) }));
  res.sweep[kind] = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5].map((s) => ({ scale: s, ...pooled(kind, { scale: s }), sig: pooled(kind, { scale: s, filter: bigF }).pod }));
}
res.ground = {
  rainOnly: pooled('rain', { use: ['P', 'P3'] }), withGround: pooled('rain'),
  rainOnlySig: pooled('rain', { use: ['P', 'P3'], filter: bigF }).pod, withGroundSig: pooled('rain', { filter: bigF }).pod,
  oneDayOnly: pooled('rain', { use: ['P'] }),
};
for (const key of Object.keys(data)) {
  const r = scoreSite(key), rs = scoreSite(key, { filter: bigF });
  res.sites[key] = { county: truth.sites[key].county, floods: r.floods, hits: r.hits, pod: r.floods ? +(r.hits / r.floods).toFixed(2) : null,
    sigFloods: rs.floods, sigHits: rs.hits, alerts: r.alerts, falseAlarms: r.falseAlarms, far: r.alerts ? +(r.falseAlarms / r.alerts).toFixed(2) : null,
    hits_: r.hitList.map(([a, b, e]) => e.from), misses_: truth.sites[key].episodes.filter((e) => !r.hitList.some((h) => h[2] === e)).map((e) => e.from) };
}
await writeFile(outFile, JSON.stringify(res, null, 1));
const show = (o) => `POD ${o.pod}  FAR ${o.far}  CSI ${o.csi}  floods ${o.floods} hits ${o.hits} alerts ${o.alerts} FA ${o.falseAlarms} alerts/site/yr ${o.alertsPerSiteYear}`;
for (const kind of ['rain', 'river']) {
  console.log(`\n${kind.toUpperCase()}  all: ${show(res.overall[kind].all)}`);
  console.log(`      significant: ${show(res.overall[kind].significant)}`);
  console.log(`      same season, other years: POD ${res.overall[kind].seasonalBaseline.pod} (significant ${res.overall[kind].seasonalBaselineSignificant.pod})`);
  for (const l of res.levels[kind]) console.log(`      level>=${l.level}: ${show(l)}`);
  for (const s of res.sweep[kind]) console.log(`      x${s.scale}: ${show(s)}  sigPOD ${s.sig}`);
}
console.log('\nground:', 'rain only', show(res.ground.rainOnly), '| with ground', show(res.ground.withGround), '| sig', res.ground.rainOnlySig, '→', res.ground.withGroundSig, '| 1-day only', show(res.ground.oneDayOnly));
