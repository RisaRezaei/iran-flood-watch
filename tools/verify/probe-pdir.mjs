// Probe PDIR-Now: directory listings, file sizes, latency, values at a few points
import { gunzipSync } from 'node:zlib';
import { writeFile, mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'probe'; await mkdir(out, { recursive: true });
const base = 'https://persiann.eng.uci.edu/CHRSdata/PDIRNow/';
const lines = [];
const log = (m) => { console.error(m); lines.push(m); };
for (const d of ['PDIRNow1hourly/', 'PDIRNow3hourly/', 'PDIRNowdaily/']) {
  const r = await fetch(base + d); const t = await r.text();
  const files = [...t.matchAll(/href="([^"]+\.bin\.gz)"[^>]*>.*?<\/a>\s*([\d-]+ [\d:]+)\s+([\d.]+[KMG]?)/g)].map((m) => [m[1], m[2], m[3]]);
  const subdirs = [...t.matchAll(/href="([^"?/][^"]*\/)"/g)].map((m) => m[1]);
  log(`${d}: HTTP ${r.status}, ${files.length} files, subdirs ${subdirs.slice(0, 5).join(' ')}…${subdirs.slice(-5).join(' ')}`);
  log(`  last files: ${JSON.stringify(files.slice(-4))}`);
  await writeFile(`${out}/${d.replace('/', '')}.html`, t);
}
log(`now UTC ${new Date().toISOString()}`);
async function grab(path, kind) {
  const r = await fetch(base + path); if (!r.ok) { log(`${path}: HTTP ${r.status}`); return; }
  const gz = Buffer.from(await r.arrayBuffer()); const raw = gunzipSync(gz);
  log(`${path}: gz ${(gz.length / 1e6).toFixed(2)} MB, raw ${(raw.length / 1e6).toFixed(1)} MB`);
  const at = (lat, lon) => { const row = Math.floor((60 - lat) / 0.04), col = Math.floor(((lon + 360) % 360) / 0.04); const i = row * 9000 + col;
    return kind === 'h' ? [raw.readInt16LE(i * 2) / 100, raw.readInt16BE(i * 2) / 100] : [raw.readFloatLE(i * 4), raw.readFloatBE(i * 4)]; };
  for (const [n, la, lo] of [['tehran', 35.72, 51.4], ['imamzadeh-davud', 35.877, 51.338], ['estahban', 29.13, 54.04], ['chabahar', 25.29, 60.64]]) log(`  ${n}: LE/BE ${JSON.stringify(at(la, lo))}`);
}
// a known wet day and the Imamzadeh Davud night (27 July 2022 21 UTC = 28 July 00:30 Tehran)
await grab('PDIRNowdaily/2022/pdirnow1d220727.bin.gz', 'd');
await grab('PDIRNowdaily/2022/pdirnow1d220722.bin.gz', 'd');
await grab('PDIRNowdaily/pdirnow1d220727.bin.gz', 'd');
await grab('PDIRNow1hourly/2022/pdirnow1h22072721.bin.gz', 'h');
await grab('PDIRNowdaily/2005/pdirnow1d050101.bin.gz', 'd');
await writeFile(`${out}/probe.txt`, lines.join('\n'));
