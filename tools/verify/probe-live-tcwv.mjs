// Is total column water vapour in the live ensembles (and the ensemble mean we already use)?
import { writeFile, mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'probe5'; await mkdir(out, { recursive: true });
const lines = []; const log = (m) => { console.error(m); lines.push(m); };
const T = 'latitude=35.75&longitude=51.5&timezone=Asia%2FTehran&forecast_days=10';
for (const m of ['ecmwf_ifs025_ensemble_mean', 'ecmwf_ifs025_ensemble', 'ncep_gefs025', 'dwd_icon_global_eps', 'ecmwf_aifs025_ensemble', 'google_weathernext2_ensemble', 'cmc_gem_geps', 'ukmo_global_ensemble_20km']) {
  const r = await fetch(`https://ensemble-api.open-meteo.com/v1/ensemble?${T}&hourly=total_column_integrated_water_vapour&models=${m}`);
  const j = await r.json();
  if (j.error) { log(`${m}: ${j.reason}`); continue; }
  const keys = Object.keys(j.hourly).filter((k) => k !== 'time');
  const nn = keys.map((k) => j.hourly[k].filter((v) => v != null).length);
  log(`${m}: ${keys.length} series, non-null per series ${Math.min(...nn)}-${Math.max(...nn)} of ${j.hourly.time.length}; first ${JSON.stringify(j.hourly[keys[0]].slice(0, 4))}`);
}
await writeFile(`${out}/probe5.txt`, lines.join('\n'));
