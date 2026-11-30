// Does PDIR-Now see the July 2022 summer storms and the winter floods? Point, 0.25° box mean,
// largest box mean in the 3 × 3 block, and the largest 4-km pixel within 25 km of each site.
import { gunzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'probe2'; await mkdir(out, { recursive: true });
const sites = JSON.parse(await readFile('src/sites.json', 'utf8')).rain;
const base = 'https://persiann.eng.uci.edu/CHRSdata/PDIRNow/';
const lines = []; const log = (m) => { console.error(m); lines.push(m); };
const cases = [
  ['2022-07-21', ['estahban', 'shiraz']], ['2022-07-22', ['estahban', 'shiraz']], ['2022-07-23', ['estahban']],
  ['2022-07-27', ['tehran', 'firuzkuh']], ['2022-07-28', ['tehran', 'firuzkuh']], ['2022-07-29', ['firuzkuh', 'tehran']], ['2022-07-30', ['firuzkuh']],
  ['2026-11-07', ['khorramabad', 'poledokhtar', 'tehran']], ['2026-11-08', ['khorramabad', 'poledokhtar', 'tehran', 'gorgan']],
  ['2024-02-27', ['chabahar', 'iranshahr', 'zahedan']], ['2020-01-11', ['chabahar', 'iranshahr', 'zahedan']],
  ['2022-07-10', ['tehran', 'estahban', 'firuzkuh']],
];
const stats = (raw, s, f32) => {
  const val = (r, c) => { const i = r * 9000 + c; const v = f32 ? raw.readFloatLE(i * 4) : raw.readInt16LE(i * 2) / 100; return v < 0 ? null : v; };
  const rc = (lat, lon) => [Math.floor((60 - lat) / 0.04), Math.floor(((lon + 360) % 360) / 0.04)];
  const [r0, c0] = rc(s.lat, s.lon);
  const box = (la, lo) => { const [ra, ca] = rc(la + 0.125, lo - 0.125); let t = 0, n = 0; for (let r = ra; r < ra + 6; r++) for (let c = ca; c < ca + 6; c++) { const v = val(r, c); if (v != null) { t += v; n++; } } return n ? t / n : null; };
  let boxMax = 0; for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) boxMax = Math.max(boxMax, box(s.glat + a * 0.25, s.glon + b * 0.25) ?? 0);
  let pix = 0; const R = 6; for (let r = r0 - R; r <= r0 + R; r++) for (let c = c0 - R; c <= c0 + R; c++) { if ((r - r0) ** 2 + (c - c0) ** 2 > R * R) continue; pix = Math.max(pix, val(r, c) ?? 0); }
  return { point: val(r0, c0), box: +(box(s.glat, s.glon) ?? 0).toFixed(1), boxMax: +boxMax.toFixed(1), pix25km: +pix.toFixed(1) };
};
for (const [d, ids] of cases) {
  const f = `pdirnow1d${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}.bin.gz`;
  const r = await fetch(base + 'PDIRNowdaily/' + f); if (!r.ok) { log(`${d}: HTTP ${r.status}`); continue; }
  const raw = gunzipSync(Buffer.from(await r.arrayBuffer()));
  for (const id of ids) { const s = sites.find((x) => x.id === id); log(`${d} ${id}: ${JSON.stringify(stats(raw, s, true))}  ERA5 2-yr day ${s.thr.rp2}`); }
}
// hourly around the Imamzadeh Davud storm (local = UTC + 4:30 in summer 2022)
const t = sites.find((x) => x.id === 'tehran');
for (let h = 14; h <= 23 + 4; h++) {
  const day = h > 23 ? '28' : '27', hh = String(h % 24).padStart(2, '0');
  const f = `2022/pdirnow1h2207${day}${hh}.bin.gz`;
  const r = await fetch(base + 'PDIRNow1hourly/' + f); if (!r.ok) { log(`${f}: HTTP ${r.status}`); continue; }
  const raw = gunzipSync(Buffer.from(await r.arrayBuffer()));
  log(`2022-07-${day} ${hh}Z tehran hourly: ${JSON.stringify(stats(raw, t, false))}`);
}
await writeFile(`${out}/probe2.txt`, lines.join('\n'));
