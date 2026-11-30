#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Downloads the observed daily record every site needs for the verification hindcast:
// ERA5 rain, snow, temperature and soil moisture for rain points (Iran local days), and the
// GloFAS v4 reanalysis river flow for river sites. Heavy on Open-Meteo, so it can be split
// over runners (--shard k/n) and pauses between sites.
//   node tools/verify/fetch-series.mjs out/series --shard 0/3
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchJson, CONFIG } from '../../src/engine.mjs';
import { RAIN_VARS } from '../../src/thresholds.mjs';

const args = process.argv.slice(2);
const out = args[0] || 'series';
const sh = (args[args.indexOf('--shard') + 1] || '0/1').split('/').map(Number);
const [K, N] = args.includes('--shard') ? sh : [0, 1];
await mkdir(out, { recursive: true });
const log = (m) => console.error(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cfg = { ...CONFIG, retryWaitMs: 65000, maxRetries: 6 };
const sites = JSON.parse(await readFile(new URL('../../src/sites.json', import.meta.url), 'utf8'));
const tz = encodeURIComponent(CONFIG.timezone);
const end = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
const START = '1991-10-01';
const rnd = (d) => (v) => (v == null ? null : +v.toFixed(d));

for (const [i, s] of sites.rain.entries()) {
  if (i % N !== K) continue;
  log(`rain ${s.id}`);
  const h = await fetchJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${s.lat}&longitude=${s.lon}` +
    `&start_date=${START}&end_date=${end}&daily=${RAIN_VARS}&models=era5&timezone=${tz}`, { log, cfg });
  const d = h.daily, o = { id: s.id, time0: d.time[0], n: d.time.length };
  for (const v of RAIN_VARS.split(',')) o[v] = d[v].map(rnd(v.startsWith('soil') ? 4 : 1));
  await writeFile(`${out}/rain-${s.id}.json`, JSON.stringify(o));
  await sleep(65000);
}
for (const [i, s] of sites.river.entries()) {
  if (i % N !== K) continue;
  log(`river ${s.id}`);
  let h = null;
  for (const m of ['consolidated_v4', 'seamless_v4']) {
    try { h = await fetchJson(`${CONFIG.floodApi}?latitude=${s.slat}&longitude=${s.slon}&daily=river_discharge&models=${m}&start_date=${START}&end_date=${end}`, { log, cfg }); h.model = m; break; } catch (e) { log(`  ${m}: ${e.message}`); }
  }
  if (!h) continue;
  const q = h.daily.river_discharge;
  await writeFile(`${out}/river-${s.id}.json`, JSON.stringify({ id: s.id, model: h.model, time0: h.daily.time[0], n: q.length, q: q.map(rnd(1)) }));
  await sleep(8000);
}
