// Which storm ingredients can we get? ERA5 (daily/hourly), archived forecasts, live ensembles
import { writeFile, mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'probe3'; await mkdir(out, { recursive: true });
const lines = []; const log = (m) => { console.error(m); lines.push(m); };
async function tryUrl(name, url) {
  const r = await fetch(url); const t = await r.text();
  log(`== ${name}: HTTP ${r.status}`);
  try { const j = JSON.parse(t); if (j.error) { log(`  error: ${j.reason}`); return; }
    for (const blk of ['daily', 'hourly']) if (j[blk]) for (const [k, v] of Object.entries(j[blk])) if (k !== 'time') {
      const nn = v.filter((x) => x != null); log(`  ${blk}.${k}: n=${v.length} nonnull=${nn.length} max=${nn.length ? Math.max(...nn).toFixed(1) : '-'} sample=${JSON.stringify(v.slice(0, 6))}`);
      if (blk === 'daily') log(`    all: ${JSON.stringify(v)}`);
    }
  } catch { log(t.slice(0, 300)); }
}
const T = 'latitude=35.75&longitude=51.5', tz = 'timezone=Asia%2FTehran';
await tryUrl('ERA5 daily cape', `https://archive-api.open-meteo.com/v1/archive?${T}&start_date=2022-07-20&end_date=2022-07-31&daily=cape_max,cape_mean,precipitation_sum,precipitation_hours&models=era5&${tz}`);
await tryUrl('ERA5 hourly ingredients', `https://archive-api.open-meteo.com/v1/archive?${T}&start_date=2022-07-27&end_date=2022-07-28&hourly=cape,precipitation,showers,lifted_index,convective_inhibition,total_column_integrated_water_vapour,boundary_layer_height&models=era5&${tz}`);
await tryUrl('ERA5 daily cape 2022-07 Estahban', `https://archive-api.open-meteo.com/v1/archive?latitude=29.0&longitude=54.0&start_date=2022-07-15&end_date=2022-07-25&daily=cape_max,precipitation_sum&models=era5&${tz}`);
await tryUrl('Previous runs GFS cape 2022', `https://previous-runs-api.open-meteo.com/v1/forecast?${T}&start_date=2022-07-26&end_date=2022-07-28&hourly=cape,cape_previous_day1,cape_previous_day2,cape_previous_day3,showers_previous_day1&models=gfs_seamless&${tz}`);
await tryUrl('Previous runs ECMWF cape 2024', `https://previous-runs-api.open-meteo.com/v1/forecast?${T}&start_date=2024-07-20&end_date=2024-07-21&hourly=cape,cape_previous_day1,cape_previous_day3&models=ecmwf_ifs025&${tz}`);
for (const m of ['ecmwf_ifs025_ensemble', 'ncep_gefs025', 'dwd_icon_global_eps', 'ecmwf_aifs025_ensemble', 'google_weathernext2_ensemble', 'cmc_gem_geps', 'ukmo_global_ensemble_20km'])
  await tryUrl(`Live ensemble ${m} cape`, `https://ensemble-api.open-meteo.com/v1/ensemble?${T}&hourly=cape,showers&models=${m}&forecast_days=3&${tz}`);
await tryUrl('Ensemble mean daily cape_max', `https://ensemble-api.open-meteo.com/v1/ensemble?${T}&daily=cape_max&models=ecmwf_ifs025_ensemble_mean&forecast_days=3&${tz}`);
await writeFile(`${out}/probe3.txt`, lines.join('\n'));
