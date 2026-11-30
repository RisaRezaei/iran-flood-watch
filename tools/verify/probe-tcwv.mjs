// Moisture surge test: ERA5 total column water vapour (TCWV) at the July 2022 flood cities vs their own summer climate
import { writeFile, mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'probe4'; await mkdir(out, { recursive: true });
const lines = []; const log = (m) => { console.error(m); lines.push(m); };
const pts = { tehran: [35.75, 51.5], estahban: [29.0, 54.0], firuzkuh: [35.75, 52.75], chabahar: [25.25, 60.75] };
const q = (a, p) => { const s = a.filter((v) => v != null).sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
for (const [id, [la, lo]] of Object.entries(pts)) {
  const t0 = Date.now();
  const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${la}&longitude=${lo}&start_date=1991-01-01&end_date=2026-11-20&hourly=total_column_integrated_water_vapour&models=era5&timezone=Asia%2FTehran`);
  const j = await r.json(); if (j.error) { log(`${id}: ${j.reason}`); continue; }
  const time = j.hourly.time, v = j.hourly.total_column_integrated_water_vapour;
  log(`${id}: ${time.length} hours in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // daily max, Jun-Sep climate
  const day = {}; time.forEach((t, i) => { const d = t.slice(0, 10); if (v[i] != null) day[d] = Math.max(day[d] ?? -1, v[i]); });
  const summer = Object.entries(day).filter(([d]) => ['06', '07', '08', '09'].includes(d.slice(5, 7)) && d < '2022-01-01').map(([, x]) => x);
  log(`  Jun-Sep daily-max TCWV percentiles: p50 ${q(summer, 0.5)} p90 ${q(summer, 0.9)} p99 ${q(summer, 0.99)} p999 ${q(summer, 0.999)} max ${Math.max(...summer)}`);
  for (const d of ['2022-07-20', '2022-07-21', '2022-07-22', '2022-07-23', '2022-07-26', '2022-07-27', '2022-07-28', '2022-07-29', '2022-07-30'])
    log(`  ${d}: ${day[d]}`);
  // how many summer days per year above p99 / p99.9
  log(`  days/yr above p99: ${(summer.filter((x) => x > q(summer, 0.99)).length / 31).toFixed(2)}`);
  await new Promise((r) => setTimeout(r, 30000));
}
await writeFile(`${out}/probe4.txt`, lines.join('\n'));
