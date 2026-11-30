#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Downloads archived forecasts issued 1-7 days before recent floods (Open-Meteo Previous Runs
// API: for each hour, the value forecast by the run N days earlier), for every model that has
// them, summed into Iran local days.
//   node tools/verify/fetch-forecasts.mjs out/forecasts
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchJson, CONFIG } from '../../src/engine.mjs';

const out = process.argv[2] || 'forecasts';
await mkdir(out, { recursive: true });
const log = (m) => console.error(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cfg = { ...CONFIG, retryWaitMs: 65000, maxRetries: 4 };
const sites = JSON.parse(await readFile(new URL('../../src/sites.json', import.meta.url), 'utf8'));
const events = JSON.parse(await readFile(new URL('../../verify/events-recent.json', import.meta.url), 'utf8')).events;
const MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'ukmo_seamless', 'gem_seamless', 'jma_seamless'];
const LEADS = [1, 2, 3, 4, 5, 6, 7];
const vars = ['precipitation', ...LEADS.map((k) => `precipitation_previous_day${k}`)].join(',');
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

for (const ev of events) {
  const pts = ev.sites.filter((k) => k.startsWith('rain:')).map((k) => sites.rain.find((s) => `rain:${s.id}` === k));
  if (!pts.length) continue;
  const res = { id: ev.id, from: addDays(ev.from, -2), to: addDays(ev.to, 1), sites: pts.map((s) => s.id), models: {} };
  for (const m of MODELS) {
    try {
      const j = await fetchJson(`https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${pts.map((s) => s.lat).join(',')}` +
        `&longitude=${pts.map((s) => s.lon).join(',')}&hourly=${vars}&models=${m}&start_date=${res.from}&end_date=${res.to}` +
        `&timezone=${encodeURIComponent(CONFIG.timezone)}`, { log, cfg });
      const arr = Array.isArray(j) ? j : [j];
      res.models[m] = arr.map((a) => {
        const days = {};
        a.hourly.time.forEach((t, h) => {
          const d = t.slice(0, 10); days[d] ??= {};
          for (const v of vars.split(',')) { const x = a.hourly[v][h]; if (x != null) days[d][v] = (days[d][v] || 0) + x; }
        });
        return Object.fromEntries(Object.entries(days).map(([d, o]) => [d, Object.fromEntries(Object.entries(o).map(([k, x]) => [k, +x.toFixed(1)]))]));
      });
      log(`${ev.id} ${m}: ok`);
    } catch (e) { log(`${ev.id} ${m}: ${e.message}`); }
    await sleep(3000);
  }
  await writeFile(`${out}/${ev.id}.json`, JSON.stringify(res));
}
