#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// ERA5 total column water vapour at every rain point, as the daily maximum (Iran local days):
// the moisture-surge ingredient of the summer storm-risk check.
//   node tools/verify/fetch-tcwv.mjs out/tcwv
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchJson, CONFIG } from '../../src/engine.mjs';
const out = process.argv[2] || 'tcwv'; await mkdir(out, { recursive: true });
const log = (m) => console.error(m);
const cfg = { ...CONFIG, retryWaitMs: 70000, maxRetries: 6 };
const sites = JSON.parse(await readFile(new URL('../../src/sites.json', import.meta.url), 'utf8')).rain;
const end = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
for (const s of sites) {
  const j = await fetchJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${s.lat}&longitude=${s.lon}&start_date=1991-10-01&end_date=${end}` +
    `&hourly=total_column_integrated_water_vapour&models=era5&timezone=${encodeURIComponent(CONFIG.timezone)}`, { log, cfg });
  const t = j.hourly.time, v = j.hourly.total_column_integrated_water_vapour, days = [], mx = [];
  t.forEach((x, i) => { const d = x.slice(0, 10); if (days.at(-1) !== d) { days.push(d); mx.push(null); } if (v[i] != null) mx[mx.length - 1] = Math.max(mx.at(-1) ?? -1, v[i]); });
  await writeFile(`${out}/tcwv-${s.id}.json`, JSON.stringify({ id: s.id, time0: days[0], n: days.length, max: mx.map((x) => (x == null ? null : +x.toFixed(1))) }));
  log(`${s.id}: ${days.length} days`);
  await new Promise((r) => setTimeout(r, 25000));
}
