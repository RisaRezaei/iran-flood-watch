#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Downloads ERA5 daily rain and soil moisture for the eight 0.25° cells around every rain point
// (the centre cell is already in the site records), for the EFAS-style area index. Each cell of
// ~600 km² stands for one small catchment, like the <=1000 km² catchments EFAS's flash-flood
// indicator (ERIC) watches. Shared cells are fetched once; --shard k/n splits the work.
//   node tools/verify/fetch-grid.mjs out/grid --shard 0/14
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchJson, CONFIG } from '../../src/engine.mjs';

const args = process.argv.slice(2);
const out = args[0] || 'grid';
const [K, N] = args.includes('--shard') ? args[args.indexOf('--shard') + 1].split('/').map(Number) : [0, 1];
await mkdir(out, { recursive: true });
const log = (m) => console.error(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cfg = { ...CONFIG, retryWaitMs: 70000, maxRetries: 8 };
const sites = JSON.parse(await readFile(new URL('../../src/sites.json', import.meta.url), 'utf8'));
const tz = encodeURIComponent(CONFIG.timezone);
const end = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
const VARS = 'precipitation_sum,soil_moisture_0_to_7cm_mean,soil_moisture_7_to_28cm_mean';
const key = (la, lo) => `${la.toFixed(2)}_${lo.toFixed(2)}`;

const cells = new Map();
for (const s of sites.rain) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
  if (!a && !b) continue;
  const la = +(s.glat + a * 0.25).toFixed(2), lo = +(s.glon + b * 0.25).toFixed(2);
  cells.set(key(la, lo), [la, lo]);
}
const list = [...cells.entries()].sort((x, y) => x[0].localeCompare(y[0])).filter((_, i) => i % N === K);
log(`${cells.size} cells in all, ${list.length} in this shard`);
// two cells per request keeps each request under the per-minute weight
for (let i = 0; i < list.length; i += 2) {
  const part = list.slice(i, i + 2);
  const j = await fetchJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${part.map((c) => c[1][0]).join(',')}` +
    `&longitude=${part.map((c) => c[1][1]).join(',')}&start_date=1991-10-01&end_date=${end}&daily=${VARS}&models=era5&timezone=${tz}`, { log, cfg });
  const arr = Array.isArray(j) ? j : [j];
  for (const [n, [k]] of part.entries()) {
    const d = arr[n].daily;
    await writeFile(`${out}/cell-${k}.json`, JSON.stringify({ key: k, lat: arr[n].latitude, lon: arr[n].longitude, time0: d.time[0], n: d.time.length,
      p: d.precipitation_sum.map((v) => (v == null ? null : +v.toFixed(1))),
      sm1: d.soil_moisture_0_to_7cm_mean.map((v) => (v == null ? null : +v.toFixed(4))),
      sm2: d.soil_moisture_7_to_28cm_mean.map((v) => (v == null ? null : +v.toFixed(4))) }));
    log(`  ${k} -> ${arr[n].latitude}, ${arr[n].longitude}`);
  }
  await sleep(70000);
}
