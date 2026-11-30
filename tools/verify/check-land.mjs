#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Runs the live land fetch (ECMWF ensemble mean, with water vapour) for every rain point and
// writes what the summer storm-risk check would see: daily highest water vapour against the
// site's level for the month. A cheap check of the live code path (one member, no rain models).
//   node tools/verify/check-land.mjs out/land
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchLand, CONFIG } from '../../src/engine.mjs';
const out = process.argv[2] || 'land'; await mkdir(out, { recursive: true });
const sites = JSON.parse(await readFile(new URL('../../src/sites.json', import.meta.url), 'utf8')).rain;
const land = await fetchLand(sites, { log: (m) => console.error(m) });
const res = sites.map((s) => {
  const L = land[s.id];
  const thr = L.time.map((t) => (s.storm && s.storm.vapour[+t.slice(5, 7)]) ?? null);
  return { id: s.id, time: L.time, vap: L.vap, thr, soil: L.sm1 };
});
for (const r of res) console.log(r.id.padEnd(12), (r.vap || []).map((v) => (v == null ? '–' : v)).join(' '));
await writeFile(`${out}/land.json`, JSON.stringify({ fetched: new Date().toISOString(), model: CONFIG.landModel, sites: res }));
if (res.some((r) => !r.vap || r.vap.filter((v) => v != null).length < r.time.length - 2)) { console.error('water vapour missing'); process.exit(1); }
