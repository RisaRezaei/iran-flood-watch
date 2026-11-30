#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Downloads public flood-report archives for Iran into a folder, for building the verification
// truth list. Each source is saved as returned; a failed source is logged and skipped.
//   node tools/verify/fetch-reports.mjs out/
import { writeFile, mkdir } from 'node:fs/promises';

const out = process.argv[2] || 'reports';
await mkdir(out, { recursive: true });
const log = (m) => console.error(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, { asText = false, tries = 3 } = {}) {
  for (let k = 1; k <= tries; k++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'iran-flood-watch-verification (github.com/RisaRezaei/iran-flood-watch)' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return asText ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) { log(`  ${url} try ${k}: ${e.message}`); await sleep(3000 * k); }
  }
  return null;
}
async function save(name, data) {
  if (data == null) { log(`- ${name}: FAILED`); return; }
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  await writeFile(`${out}/${name}`, buf);
  log(`- ${name}: ${buf.length} bytes`);
}
// follow DRF-style pagination ({next, results})
async function pages(url, max = 40) {
  const all = []; let u = url, n = 0;
  while (u && n++ < max) {
    const j = await get(u); if (!j) return all.length ? all : null;
    all.push(...(j.results || [])); u = j.next;
  }
  return all;
}

// IFRC GO (Red Cross / Red Crescent emergencies and field reports)
const GO = 'https://goadmin.ifrc.org/api/v2';
const countries = await pages(`${GO}/country/?limit=300`);
const cid = countries?.find((x) => x.iso3 === 'IRN')?.id;
log(`GO country id: ${cid}`);
if (cid) {
  await save('go-events.json', await pages(`${GO}/event/?countries__in=${cid}&limit=200`));
  await save('go-field-reports.json', await pages(`${GO}/field-report/?countries__in=${cid}&limit=200`));
  await save('go-appeals.json', await pages(`${GO}/appeal/?country=${cid}&limit=200`));
  await save('go-districts.json', await pages(`${GO}/district/?country=${cid}&limit=200`));
}
if (process.env.ALL_SOURCES) {
// GDACS flood events
await save('gdacs-floods.json', await get('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=FL&country=Iran&fromdate=2000-01-01&todate=2026-11-30'));
// ReliefWeb disasters
const rw = 'https://api.reliefweb.int/v2/disasters?appname=iran-flood-watch&limit=500&profile=full&filter[operator]=AND' +
  '&filter[conditions][0][field]=country.iso3&filter[conditions][0][value]=IRN&filter[conditions][1][field]=type.name&filter[conditions][1][value]=Flood';
await save('reliefweb-disasters.json', await get(rw) ?? await get(rw.replace('/v2/', '/v1/')));
}
// Dartmouth Flood Observatory archive (1985 onwards)
for (const u of ['https://floodobservatory.colorado.edu/Archives/FloodArchive.xlsx', 'https://floodobservatory.colorado.edu/FloodArchive.xlsx',
  'https://floodobservatory.colorado.edu/temp/FloodArchive.txt', 'https://floodobservatory.colorado.edu/Archives/MasterListrev.htm']) {
  const b = await get(u, { asText: true, tries: 1 });
  if (b) { await save(`dfo-${u.split('/').pop()}`, b); break; }
}
// DesInventar (UNDRR national disaster loss databases), Iran
for (const u of ['https://www.desinventar.net/DesInventar/download/DI_export_irn.zip', 'https://www.desinventar.net/DesInventar/download/DI_export_IRN.zip']) {
  const b = await get(u, { asText: true, tries: 1 });
  if (b) { await save('desinventar-irn.zip', b); break; }
}
// skip GDACS/ReliefWeb on reruns: GDACS has only three Iran floods, ReliefWeb needs an approved app name
