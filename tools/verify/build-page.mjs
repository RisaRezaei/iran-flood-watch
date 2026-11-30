#!/usr/bin/env node
// Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
// Builds docs/verify.html, the accuracy page, from verify/scores.json (the live rule),
// verify/scores-before.json (Moderate at the full 2-year level) and verify/storm-risk.json
// (the summer storm-risk check).
//   node tools/verify/build-page.mjs
import { readFile, writeFile } from 'node:fs/promises';

const j = async (f) => JSON.parse(await readFile(f, 'utf8'));
const now = await j('verify/scores.json');
const old = await j('verify/scores-before.json');
const events = (await j('verify/events-recent.json')).events;
const sites = await j('src/sites.json');
const eric = await j('verify/eric.json');
const official = (await j('verify/official-warnings.json')).events;
const storm = await j('verify/storm-risk.json');

const siteName = (key) => {
  const [kind, id] = key.split(':');
  const s = sites[kind].find((x) => x.id === id);
  return kind === 'river' ? `${s.river} at ${s.place}` : s.name;
};
const MODEL = { ecmwf_ifs025: 'ECMWF', gfs_seamless: 'NOAA GFS', icon_seamless: 'DWD ICON', ukmo_seamless: 'Met Office', gem_seamless: 'ECCC GEM', jma_seamless: 'JMA' };

// recent floods, one row per named site
const rows = [];
for (const ev of now.recent) {
  const evOld = old.recent.find((e) => e.id === ev.id);
  const fc = (now.forecasts || []).find((f) => f.id === ev.id);
  const st = storm.recent.find((e) => e.id === ev.id);
  for (const s of ev.sites) {
    const f = fc && fc.sites.find((x) => x.key === s.key);
    // the summer storm-risk check is Moderate-only and runs April–September at rain points
    const sf = st && st.sites.find((x) => x.key === s.key);
    const byStorm = !!(sf && sf.flagged);
    rows.push({
      id: ev.id, label: ev.label, from: ev.from, to: ev.to, source: ev.source, key: s.key, kind: s.key.split(':')[0], name: siteName(s.key),
      level: Math.max(s.level, byStorm ? 1 : 0), levelRain: s.level, byStorm, vapour: sf ? { max: sf.vapourMax, thr: sf.threshold } : null,
      levelBefore: evOld.sites.find((x) => x.key === s.key).level,
      models: f ? fc.models.map((m) => MODEL[m] || m) : null, ahead: f ? f.warnedDaysAhead : null, archive: f ? f.maxLeadArchived : null, leads: f ? f.leads : null,
    });
  }
}
const hitN = (r, k) => r.filter((x) => x[k] >= 1).length;
const season = (res) => {
  const t = { cold: [0, 0], warm: [0, 0] };
  for (const [k, v] of Object.entries(res.sites)) {
    if (!k.startsWith('rain')) continue;
    const add = (d, h) => { const s = [10, 11, 12, 1, 2, 3].includes(+d.slice(5, 7)) ? 'cold' : 'warm'; t[s][1]++; t[s][0] += h; };
    v.hits_.forEach((d) => add(d, 1)); v.misses_.forEach((d) => add(d, 0));
  }
  return t;
};
const D = {
  rows,
  summer: rows.filter((r) => r.id.startsWith('2022-07')),
  season: { before: season(old), now: season(now) },
  sweep: old.sweep.rain.map((s) => ({ scale: s.scale, x: s.alertsPerSiteYear, y: s.pod, far: s.far })),
  overall: { before: old.overall, now: now.overall },
  split: { before: old.split, now: now.split },
  period: now.period, years: now.years, factor: now.moderateFactor,
  ground: now.ground,
  storm: { all: { rain: storm.warm.live, both: storm.warm.both }, test: { rain: storm.test.live, both: storm.test.both }, alone: storm.warm.risk, chance: storm.warm.chance },
};
// head-to-head 1: Iran Meteorological Organization warnings vs our archived forecasts
const dayN = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 864e5);
const h2h = official.map((o) => {
  const ev = events.find((e) => e.id === o.id), fc = (now.forecasts || []).find((f) => f.id === o.id);
  const ours = fc ? fc.sites.map((x) => ({ name: siteName(x.key), days: x.firstIssued ? dayN(o.flood) - dayN(x.firstIssued) : null })) : [];
  const warned = ours.filter((x) => x.days != null), best = warned.length ? Math.max(...warned.map((x) => x.days)) : null;
  return { ...o, label: ev.label, models: fc ? fc.models.length : 0, ours, best, missed: ours.filter((x) => x.days == null).map((x) => x.name) };
});
// head-to-head 2: EFAS-style area index on the same data
const ericRecent = eric.recent.flatMap((e) => e.sites);
D.eric = { sweep: eric.area.sweep.map((s) => ({ scale: s.scale, x: s.alertsPerSiteYear, y: s.pod, far: s.far })), rp5: eric.area.rp5, rp2: eric.area.rp2 };
D.oursNow = { x: R0().now.rain.all.alertsPerSiteYear, y: R0().now.rain.all.pod };
function R0() { return D.overall; }
const pct = (v) => `${Math.round(v * 100)}%`;
const nRecent = rows.length, hitsNow = hitN(rows, 'level'), hitsBefore = hitN(rows, 'levelBefore');
const fcRows = rows.filter((r) => r.models && r.models.length >= 5);
const maxAhead = Math.max(...fcRows.map((r) => r.ahead));
const sNow = D.season.now, sOld = D.season.before;
const summerRows = rows.filter((r) => r.id.startsWith('2022-07'));
const summerHit = summerRows.filter((r) => r.level >= 1), summerMiss = summerRows.filter((r) => r.level < 1);
const SW = storm.warm, ST = storm.test;
const est = summerMiss[0];
const R = D.overall, SP = D.split;

const interp = (pts, x) => { const p = [...pts].sort((a, b) => a.x - b.x); for (let i = 1; i < p.length; i++) if (x <= p[i].x) { const t = (x - p[i - 1].x) / (p[i].x - p[i - 1].x); return p[i - 1].y + t * (p[i].y - p[i - 1].y); } return p.at(-1).y; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmtRange = (a, b) => {
  const f = (d, y) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return a === b ? f(a, true) : `${f(a, false)} – ${f(b, true)}`;
};
const LV = ['Normal', 'Moderate', 'High', 'Severe'];
const chip = (l) => `<span class="lv l${l}"><i></i>${LV[l]}</span>`;

let lastId = null;
const tableRows = rows.map((r) => {
  const first = r.id !== lastId; lastId = r.id;
  const n = rows.filter((x) => x.id === r.id).length;
  const fcCell = r.kind === 'river' ? '<td class="na">river forecasts not archived</td>'
    : !r.models ? '<td class="na">no archive</td>'
      : `<td>${r.ahead ? `<b>${r.ahead} day${r.ahead > 1 ? 's' : ''}</b> ahead` : '<b>not warned</b>'}<small>${r.models.length > 1 ? `${r.models.length} models` : `${r.models[0]} only`}, archive reaches ${r.archive} days</small></td>`;
  return `<tr${first ? ' class="first"' : ''}>${first ? `<th rowspan="${n}" scope="rowgroup"><span>${fmtRange(r.from, r.to)}</span>${esc(r.label)}</th>` : ''}
    <td>${esc(r.name)}<small>${r.kind === 'river' ? 'river site' : 'rain point'}</small></td><td>${chip(r.level)}${r.byStorm && r.levelRain < 1 ? '<small>summer storm check; Normal with rain alone</small>' : r.levelBefore !== r.level ? '<small>new rule; Normal before</small>' : ''}</td>${fcCell}</tr>`;
}).join('\n');

const html = `<!DOCTYPE html>
<!-- Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. https://github.com/RisaRezaei/iran-flood-watch -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="author" content="Parisa Abbasalizadehrezaei">
<meta name="copyright" content="© 2026 Parisa Abbasalizadehrezaei. All rights reserved.">
<meta name="description" content="How Iran Flood Watch warnings compare with real floods: recent disasters, archived forecasts and 18 years of county flood records.">
<title>Iran Flood Watch — accuracy</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Sora:wght@500;600;700&family=Vazirmatn:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{
  --bg:#040d14; --bg-2:#071520; --panel:#0a1b26; --line:rgba(255,255,255,.08); --line-2:rgba(255,255,255,.15);
  --ink:#e4f0f4; --ink-2:#a3bcc7; --ink-3:#6d8a97; --teal:#2dd4bf; --blue:#38bdf8;
  --l0:#2b4553; --l1:#f5c518; --l2:#f08a3e; --l3:#e0393e; --grid:#16303e; --axis:#24485a;
  --sans:'IBM Plex Sans',system-ui,sans-serif; --display:'Sora','IBM Plex Sans',sans-serif; --mono:'IBM Plex Mono',ui-monospace,monospace; --fa:'Vazirmatn',Tahoma,sans-serif;
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.55}
a{color:var(--teal)}
.fa{font-family:var(--fa);direction:rtl;unicode-bidi:isolate}
.bar{height:60px;display:flex;align-items:center;gap:22px;padding:0 18px;background:var(--bg-2);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5}
.brand{display:flex;align-items:center;gap:11px;text-decoration:none;color:var(--ink)}
.brand b{display:block;font:700 19px/1 var(--display);letter-spacing:-.015em}
.brand .fa{display:block;font-size:12.5px;color:var(--ink-2);margin-top:3px;text-align:left}
.bar nav{margin-left:auto;display:flex;gap:20px}
.bar nav a{font-size:13.5px;color:var(--ink-2);text-decoration:none;padding:6px 0;border-bottom:1px solid transparent}
.bar nav a:hover,.bar nav a[aria-current]{color:var(--ink);border-bottom-color:var(--teal)}
main{max-width:1060px;margin:0 auto;padding:54px 28px 30px}
.lead h1{font:700 clamp(30px,4.6vw,50px)/1.08 var(--display);letter-spacing:-.025em;margin:0 0 18px;max-width:900px}
.lead h1 em{font-style:normal;color:var(--teal)}
.dek{font-size:19px;color:var(--ink-2);max-width:760px;margin:0}
.figs{display:grid;grid-template-columns:repeat(3,1fr);margin:42px 0 8px;border-top:1px solid var(--line-2);border-bottom:1px solid var(--line-2)}
.figs div{padding:22px 24px 24px 0}
.figs div+div{padding-left:24px;border-left:1px solid var(--line)}
.figs b{display:block;font:600 44px/1 var(--display);letter-spacing:-.03em;color:var(--ink);margin-bottom:10px}
.figs b small{font-size:22px;color:var(--ink-3);font-weight:500;letter-spacing:0}
.figs span{color:var(--ink-2);font-size:14.5px;display:block;max-width:280px}
section{margin-top:70px}
h2{font:600 26px/1.2 var(--display);letter-spacing:-.015em;margin:0 0 14px}
section > p, .prose p{max-width:740px;color:var(--ink-2);margin:0 0 14px}
section > p b,.prose b{color:var(--ink);font-weight:600}
.note{font-size:13.5px;color:var(--ink-3)!important}
table.ev{width:100%;border-collapse:collapse;margin-top:22px;font-size:14.5px}
table.ev thead th{font:500 12.5px var(--sans);color:var(--ink-3);text-align:left;padding:0 14px 10px 0;border-bottom:1px solid var(--line-2)}
table.ev td,table.ev tbody th{padding:11px 14px 11px 0;vertical-align:top;border-bottom:1px solid var(--line)}
table.ev tr.first > *{border-top:1px solid var(--line-2)}
table.ev tbody th{font-weight:500;color:var(--ink);width:30%;text-align:left}
table.ev tbody th span{display:block;font:500 12.5px var(--mono);color:var(--teal);margin-bottom:3px}
table.ev small{display:block;color:var(--ink-3);font-size:12.5px;margin-top:2px}
table.ev td.na{color:var(--ink-3);font-size:13px}
.lv{display:inline-flex;align-items:center;gap:8px;font-weight:500}
.lv i{width:11px;height:11px;border-radius:2px;background:var(--l0);display:inline-block}
.lv.l1 i{background:var(--l1)} .lv.l2 i{background:var(--l2)} .lv.l3 i{background:var(--l3)}
.lv.l0{color:var(--ink-3)}
figure{margin:26px 0 0}
figure svg{display:block;width:100%;height:auto;overflow:visible}
figcaption{font-size:13px;color:var(--ink-3);margin-top:10px;max-width:740px}
.legend{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px;color:var(--ink-2);margin:0 0 10px}
.legend span{display:inline-flex;align-items:center;gap:7px}
.legend i{width:12px;height:12px;border-radius:2px;display:inline-block}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:start}
.ax text{font:11.5px var(--mono);fill:var(--ink-3)}
.ax line,.ax path{stroke:var(--axis)}
.gridl line{stroke:var(--grid)}
.lab{font:12px var(--sans);fill:var(--ink-2)}
.lab-b{font:600 12.5px var(--sans);fill:var(--ink)}
.val{font:500 12px var(--mono);fill:var(--ink)}
.h3{font:600 18px/1.3 var(--sans);margin:34px 0 8px}
table.h2h tbody th{width:38%}
table.h2h td small a{color:var(--ink-3)}
.limits{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 44px;margin-top:20px}
.limits div{border-top:1px solid var(--line-2);padding-top:14px}
.limits h3{font:600 16px/1.3 var(--sans);margin:0 0 6px}
.limits p{color:var(--ink-2);margin:0;font-size:14.5px}
details{margin-top:12px;font-size:13.5px;color:var(--ink-2)}
summary{cursor:pointer;color:var(--teal)}
details table{border-collapse:collapse;margin-top:10px;font:12.5px var(--mono)}
details td,details th{padding:4px 14px 4px 0;text-align:right;border-bottom:1px solid var(--line)}
details th{color:var(--ink-3);font-weight:500}
code{font:13px var(--mono);background:var(--panel);padding:1px 5px;border-radius:3px;color:var(--ink)}
pre{font:12.5px/1.6 var(--mono);background:var(--panel);border-left:2px solid var(--teal);padding:12px 16px;overflow-x:auto;color:var(--ink-2);max-width:740px}
.tip{position:fixed;pointer-events:none;z-index:20;background:#0d2230;border:1px solid var(--line-2);border-radius:6px;padding:8px 10px;font-size:12.5px;line-height:1.45;box-shadow:0 8px 24px rgba(0,0,0,.4);display:none;max-width:280px}
.tip b{font-family:var(--display);font-weight:600}
footer{max-width:1060px;margin:70px auto 0;padding:16px 28px 40px;border-top:1px solid var(--line);color:var(--ink-3);font-size:12.5px}
@media (max-width:820px){.figs,.cols,.limits{grid-template-columns:1fr}.figs div+div{border-left:0;padding-left:0;border-top:1px solid var(--line)}table.ev tbody th{width:auto}.bar nav a:first-child{display:none}}
</style>
</head>
<body>
<header class="bar">
  <a class="brand" href="index.html" aria-label="Iran Flood Watch, live warnings">
    <svg width="36" height="36" viewBox="0 0 44 44" aria-hidden="true">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2dd4bf"/><stop offset="1" stop-color="#38bdf8"/></linearGradient></defs>
      <rect x="1" y="1" width="42" height="42" rx="10" fill="#0a1b26" stroke="rgba(255,255,255,.12)"/>
      <path d="M22 8c5 6.5 8.5 11.2 8.5 15.3a8.5 8.5 0 0 1-17 0C13.5 19.2 17 14.5 22 8z" fill="url(#lg)"/>
      <path d="M9 31c3.2 0 3.2 2.4 6.5 2.4s3.3-2.4 6.5-2.4 3.3 2.4 6.5 2.4S31.8 31 35 31" fill="none" stroke="#e4f0f4" stroke-width="2" stroke-linecap="round"/>
    </svg>
    <span><b>Iran Flood Watch</b><span class="fa" lang="fa">پایش و هشدار سیل ایران</span></span>
  </a>
  <nav><a href="index.html">Live map</a><a href="index.html#about">How it works</a><a href="verify.html" aria-current="page">Accuracy</a></nav>
</header>
<main>
  <div class="lead">
    <h1>Do the warnings match <em>real floods?</em></h1>
    <p class="dek">Every site was run through past years with the same thresholds and checks as the live page, then compared with flood reports: recent disasters named in relief reports, archived forecasts issued before them, and ${Math.round(D.years)} years of county flood records.</p>
    <div class="figs">
      <div><b>${hitsNow}<small> of ${nRecent}</small></b><span>sites hit by named floods since 2019 reached a warning level with the rain or river flow that actually came</span></div>
      <div><b>${maxAhead}<small> days</small></b><span>earliest warning in archived forecasts: Chabahar, Iranshahr and Zahedan before the February 2024 floods</span></div>
      <div><b>${summerHit.length}<small> of ${summerRows.length}</small></b><span>summer storm floods of July 2022 reach Moderate with the new storm-risk check, none with rain alone${summerMiss.length ? `; ${summerMiss.map((r) => r.name).join(', ')} is still missed` : ''}</span></div>
    </div>
  </div>

  <section id="recent">
    <h2>Recent floods, site by site</h2>
    <p>Each row is a city or river site that relief or news reports name as flooded. The level column feeds the system the rain and river flow that really came (ERA5 reanalysis and the GloFAS reconstruction), as if the forecast had been perfect: it tests the thresholds. The forecast column replays forecasts that were actually issued days before, where an archive exists: it tests the lead time.</p>
    <table class="ev">
      <thead><tr><th>Flood</th><th>Site</th><th>Level with the real rain or flow</th><th>Archived forecasts</th></tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
    <p class="note" style="margin-top:12px">Archived forecasts are the deterministic runs of six global models (Open-Meteo Previous Runs API). Each model counts as one member under the live rule: Moderate when half the models pass the Moderate level, High or Severe when 30% pass the 5- or 20-year level. Wet ground uses the observed soil state. Before 2024 only the Japanese model is archived, so those rows rest on a single model.</p>
  </section>

  <section id="ahead">
    <h2>How many days ahead</h2>
    <p>The forecasts issued one to seven days before each flood, read left to right as the flood comes closer. With five or six models, Chabahar and Zahedan had a warning in every forecast from a week before the February 2024 floods, and Tehran reached Severe in the forecast issued three days before the November 2026 floods. Pol-e Dokhtar shows the opposite case: no archived forecast warned, although the rain that fell would have reached Moderate.</p>
    <div class="legend" aria-hidden="true"><span><i style="background:var(--l1)"></i>Moderate</span><span><i style="background:var(--l2)"></i>High</span><span><i style="background:var(--l3)"></i>Severe</span><span><i style="background:var(--l0)"></i>Normal</span><span><i style="background:repeating-linear-gradient(45deg,#16303e 0 3px,transparent 3px 6px);outline:1px solid #16303e"></i>not archived</span></div>
    <figure><svg id="lead" role="img" aria-label="Warning level in forecasts issued one to seven days before each flood"></svg>
      <figcaption>Level each forecast gave on the flood days (one day either side). Rows marked JMA rest on the one model archived that far back.</figcaption></figure>
  </section>

  <section id="records">
    <h2>Eighteen years of county flood records</h2>
    <p>DesInventar, the UN disaster-loss database, lists ${D.overall.now.rain.all.floods} floods in the counties of the ${sites.rain.length} rain points and ${D.overall.now.river.all.floods} in those of the ${sites.river.length} river sites from ${D.period[0].slice(0, 4)} to ${D.period[1].slice(0, 4)}, most of them small and local. A flood counts as caught when the site reached Moderate within a day of it (three days for rivers).</p>
    <div class="cols">
      <div class="prose">
        <p><b>Wet-season floods are caught far more often than summer ones.</b> From October to March, ${pct(sNow.cold[0] / sNow.cold[1])} of the floods near a rain point had a warning with the rain that fell (${pct(sOld.cold[0] / sOld.cold[1])} under the old rule). From April to September it is ${pct(sNow.warm[0] / sNow.warm[1])}: summer floods come from thunderstorms a few kilometres across, which a 25-km model grid smooths away. The <a href="#storm">storm-risk check</a> below gives them a second route.</p>
        <p><b>The link is real, not a seasonal accident.</b> Moving the same alerts to other years in the same season catches ${pct(R.now.rain.seasonalBaseline.pod)} of floods instead of ${pct(R.now.rain.all.pod)}.</p>
        <p><b>Most alerts have no flood report next to them</b> (${pct(R.now.rain.all.far)}). Part of this is real false alarms; part is how incomplete county records are, and how strict the match is: same county, within a day. Read it as an upper bound.</p>
        <p><b>Rivers</b> match less well (${pct(R.now.river.all.pod)} of county floods, ${pct(R.now.river.seasonalBaseline.pod)} by chance): most floods in a river town's county are flash floods from side valleys, not the main river the site watches. The big river floods of 2019 and 2020 were all reached (table above).</p>
      </div>
      <figure style="margin-top:0"><div class="legend"><span><i style="background:#9085e9"></i>Moderate at the 2-year rain (before)</span><span><i style="background:#19a89a"></i>Moderate at 80% of it (now)</span></div>
        <svg id="season" role="img" aria-label="Share of county floods with a warning, by season"></svg>
        <figcaption>Floods within reach of the ${sites.rain.length} rain points, ${D.period[0].slice(0, 4)}–${D.period[1].slice(0, 4)}, with the rain that fell.</figcaption></figure>
    </div>
  </section>

  <section id="change">
    <h2>The change: Moderate rain from 80% of the 2-year amount</h2>
    <p>Many floods in the records began with rain a little below the 2-year level, such as Chabahar in January 2020 (33 mm over three days) and Khorramabad in November 2026 (61 mm). Lowering where Moderate starts catches more of them. Around the 2-year level the share of alerts that land on a reported flood changes little, so the choice is mostly how many yellow alerts to issue. High and Severe stay at the 5- and 20-year levels.</p>
    <p>The level was chosen on 1992–2000 and then checked on 2001–2009, years it had not seen: caught floods rose from <b>${SP.before.test.hits} to ${SP.now.test.hits}</b> of ${SP.now.test.floods}, with ${pct(1 - SP.before.test.far)} of alerts matching a report before and ${pct(1 - SP.now.test.far)} after. Two more of the named recent floods are reached (Chabahar 2020, Khorramabad 2026). The cost: about ${(R.now.rain.all.alertsPerSiteYear / R.before.rain.all.alertsPerSiteYear).toFixed(1)} times as many Moderate rain alerts, around ${R.now.rain.all.alertsPerSiteYear.toFixed(1)} a year per city.</p>
    <figure><svg id="sweep" role="img" aria-label="Share of floods caught against Moderate alerts per city per year, for different Moderate levels"></svg>
      <figcaption>Each point puts Moderate at a different share of the 2-year rain, from 150% (fewest alerts, left) to 50% (most, right). All ${sites.rain.length} rain points, ${D.period[0].slice(0, 4)}–${D.period[1].slice(0, 4)}, with the rain that fell.</figcaption></figure>
    <details><summary>Numbers behind the curve</summary><table id="sweeptab"></table></details>
  </section>

  <section id="storm">
    <h2>Summer storm risk: moist air and rain</h2>
    <p>A summer storm can drop a month's rain on one valley in an hour while the city grid point gets a few millimetres, so the daily rain totals behind the other checks almost never reach a warning level in summer: they caught ${SW.live.hits} of the ${SW.live.floods} April–September county floods. Storms need water in the air. From April to September a rain point now also reaches Moderate when the air above the city holds more water than on 98% of days in that month (total column water vapour, the day's highest hour) and at least half of the members bring the city 1 mm of rain or more. It is a Moderate-only signal: it says storms are likely in very moist air, not where they will break. IRIMO's summer warnings rest on the same ingredients.</p>
    <div class="cols">
      <div class="prose">
        <p><b>It catches summer floods the rain checks miss.</b> With the storm check added, ${SW.both.hits} of the ${SW.both.floods} April–September floods had a warning instead of ${SW.live.hits}. On ${ST.both.floods} floods in 2001–2009 it went from ${ST.live.hits} to ${ST.both.hits}.</p>
        <p><b>The link is real.</b> On its own the check catches ${pct(SW.risk.pod)} of summer floods; moving the same flagged days to other years catches ${pct(storm.warm.chance)}.</p>
        <p><b>The cost.</b> About ${(SW.both.alertsPerSiteYear - SW.live.alertsPerSiteYear).toFixed(1)} more Moderate alert a city a year (${SW.live.alertsPerSiteYear.toFixed(1)} → ${SW.both.alertsPerSiteYear.toFixed(1)}), and a slightly smaller share of alerts next to a flood report: ${(100 * (1 - SW.live.far)).toFixed(1)}% → ${(100 * (1 - SW.both.far)).toFixed(1)}% (2001–2009: ${(100 * (1 - ST.live.far)).toFixed(1)}% → ${(100 * (1 - ST.both.far)).toFixed(1)}%).</p>
        <p><b>July 2022.</b> ${summerHit.map((r) => r.name).join(' and ')} reach Moderate; the air there held ${summerHit.map((r) => `${r.vapour.max} mm`).join(' and ')} of water against July levels of ${summerHit.map((r) => `${r.vapour.thr}`).join(' and ')} mm.${est ? ` ${est.name} does not: ${est.vapour.max} mm against ${est.vapour.thr} mm at its grid point.` : ''}</p>
      </div>
      <figure style="margin-top:0"><div class="legend"><span><i style="background:#9085e9"></i>Rain checks only</span><span><i style="background:#19a89a"></i>With the storm check</span></div>
        <svg id="stormbars" role="img" aria-label="Share of April to September county floods with a warning, with and without the storm check"></svg>
        <figcaption>April–September floods within reach of the ${sites.rain.length} rain points, with the rain and water vapour that came (ERA5).</figcaption></figure>
    </div>
    <p style="margin-top:18px">The fit years 1992–2000 favoured the ${storm.fitPick.p * 100}th percentile with ${storm.fitPick.r} mm of rain; the live check uses the ${storm.rule.p * 100}th with ${storm.rule.r} mm, which did as well on 2001–2009 (${ST.both.hits} against ${storm.fitPick.test.hits} of ${ST.both.floods} floods) and asks the models only whether it rains, not how much: storm rain amounts are what global models get most wrong. Live, the water vapour comes from the ECMWF ensemble mean, which smooths a surge seen far ahead; how many days ahead the forecasts see these surges is not tested yet.</p>
  </section>

  <section id="others">
    <h2>Against other warning systems</h2>
    <p>Two head-to-head tests on the same Iranian floods. Numbers published by other systems use other flood records, regions and time windows, so they cannot be compared with ours directly.</p>
    <h3 class="h3">Iran Meteorological Organization</h3>
    <p>The first warning IRIMO issued for each flood, as reported in Iranian news, next to the earliest archived forecast that put one of our sites at Moderate or above. Counted in days before the first flood day.</p>
    <table class="ev h2h">
      <thead><tr><th>Flood</th><th>IRIMO</th><th>Iran Flood Watch</th></tr></thead>
      <tbody>${h2h.map((r) => `<tr><th scope="row"><span>${fmtRange(r.flood, r.flood)}</span>${esc(r.label)}</th>
        <td><b>${r.daysBefore} day${r.daysBefore > 1 ? 's' : ''}</b><small>${esc(r.level)}</small><small>${r.sources.map((u, i) => `<a href="${esc(u)}" rel="noopener">source ${i + 1}</a>`).join(' · ')}</small></td>
        <td>${r.best != null ? `<b>${r.best} day${r.best > 1 ? 's' : ''}</b>` : '<b>not warned</b>'}<small>${r.models > 1 ? `${r.models} models` : 'JMA only'}${r.ours.length > 1 ? ': ' + r.ours.map((x) => `${esc(x.name)} ${x.days != null ? x.days : '–'}`).join(', ') : ''}</small></td></tr>`).join('')}</tbody>
    </table>
    <p style="margin-top:14px">In the winter and spring storms our forecasts warned a site as early as IRIMO or earlier every time, mostly by one to four days; Pol-e Dokhtar in November 2026 was missed while IRIMO's red warning covered south Lorestan. In the July 2022 summer storms IRIMO did better: its forecasters warned whole regions for the monsoon storms that our city points barely saw. The storm-risk check above is aimed at that gap; its lead time is not tested yet. The comparison is not even on both sides: IRIMO warns provinces, which are easier to hit, and its false alarms cannot be counted because its warnings are not archived. Rows marked JMA only rest on the one model archived before 2024.</p>
    <h3 class="h3">An EFAS-style index</h3>
    <p>EFAS, Europe's flood warning system, flags flash floods with ERIC: rain weighted by soil wetness over small catchments up to 1000 km², against each catchment's own climate, over up to 24 hours. Rebuilt on the same ERA5 data, each 0.25° cell around a city counts as one catchment and the city is warned when any of its nine cells passes. Both methods are scored the same way.</p>
    <figure><div class="legend"><span><i style="background:#19a89a"></i>Iran Flood Watch (city point, 1- and 3-day rain, wet ground)</span><span><i style="background:#9085e9"></i>EFAS-style (nine cells, 24-hour rain on wet ground)</span></div>
      <svg id="vs" role="img" aria-label="Floods caught against alerts per city per year, Iran Flood Watch and an EFAS-style index"></svg>
      <figcaption>Each point moves the warning level up or down. All ${sites.rain.length} rain points, county flood records ${D.period[0].slice(0, 4)}–${D.period[1].slice(0, 4)}, with the rain that fell.</figcaption></figure>
    <p style="margin-top:18px">At low alert rates the two are close, with the EFAS-style index slightly ahead below about one alert a city a year. At today's rate of about ${D.oursNow.x.toFixed(1)} alerts a city a year and above, ours catches more county floods: ${pct(D.oursNow.y)} against ${pct(interp(D.eric.sweep, D.oursNow.x))}. Of the ${nRecent - D.rows.filter((r) => r.kind === 'river').length} named floods at rain points it reaches ${hitN(rows.filter((r) => r.kind === 'rain'), 'level')}; the EFAS-style index reaches ${ericRecent.filter((x) => x.level >= 1).length} at its 2-year level and ${ericRecent.filter((x) => x.level >= 2).length} at the 5-year level EFAS notifies on. It misses all of November 2026: that storm built up over three days, and a 24-hour index does not see it. Looking at nine cells instead of one roughly doubles what a 24-hour index catches, but it doubles the alerts too.</p>
  </section>

  <section id="limits">
    <h2>What it cannot do yet</h2>
    <div class="limits">
      <div><h3>Summer thunderstorms</h3><p>Estahban, Imamzadeh Davud and Firuzkuh in July 2022 had almost no rain at the city grid point in ERA5 (0 to 11 mm a day). The storm-risk check now flags the very moist air that came with two of them, but it cannot say which valley will flood, and Estahban stays missed. Global ensembles at about 25 km cannot place a storm a few kilometres wide. Near-real-time satellite rain (PERSIANN PDIR-Now) was tested and missed these storms too; placing them needs radar.</p></div>
      <div><h3>A point, not a county</h3><p>Rain points watch the grid cell over the city. A flood elsewhere in the county, from a storm the city did not get, is a miss here even when the warning was right about the city.</p></div>
      <div><h3>River forecasts are not archived</h3><p>Past GloFAS forecasts are not openly stored, so river sites are scored with the reconstructed flow only: the thresholds are tested, the lead time is not.</p></div>
      <div><h3>Dams</h3><p>Below large dams the real flow follows release decisions the model does not know. Those sites are marked on the map.</p></div>
    </div>
  </section>

  <section id="method">
    <h2>Method and data</h2>
    <p><b>Hindcast.</b> For every day from ${D.period[0]} to ${D.period[1]} each site gets the level the live rules would give a perfect forecast: ERA5 daily rain, snow, temperature and soil moisture through the four rain checks (1-day, 3-day, and both on wet ground or snowmelt), and the GloFAS v4 reconstructed river flow against its own 2-, 5- and 20-year floods. Alert days up to two days apart form one alert.</p>
    <p><b>Truth.</b> Flood and flash-flood records from DesInventar Iran (UNDRR), matched to each site by county; records up to two days apart form one flood. Recent floods come from IFRC GO field reports and DREF reports, OCHA via ReliefWeb, the Iranian Red Crescent, and news reports (Anadolu Agency, Al Jazeera), listed per event in <code>verify/events-recent.json</code>.</p>
    <p><b>Forecasts.</b> Open-Meteo Previous Runs API: for each hour, the value forecast by the run one to seven days earlier, for ECMWF IFS, NOAA GFS, DWD ICON, the Met Office, ECCC GEM and JMA, summed into Iran local days.</p>
    <p><b>Storm risk.</b> ERA5 hourly total column water vapour at each rain point, the highest hour of each Iran local day; its 98th percentile per calendar month over water years 1992–2024 (January–June 2024 is missing from the archive) is stored per site. A day is flagged when it reaches that level and ERA5 has 1 mm of rain or more at the city; scored the same way as the other checks, April–September floods only.</p>
    <p><b>Official warnings.</b> IRIMO's warnings are not archived openly; the first warning for each flood comes from Iranian news reports, linked per row and listed in <code>verify/official-warnings.json</code>.</p>
    <p class="note">Reproduce: the <code>Verify</code> workflow downloads the reports, records, forecasts and the cells around each city to the <code>verify-data</code> branch; then</p>
    <pre>node tools/verify/score.mjs series --forecasts forecasts --moderate 0.8 --out verify/scores.json
node tools/verify/score.mjs series --forecasts forecasts --out verify/scores-before.json
node tools/verify/eric.mjs series grid
node tools/verify/storm-risk.mjs series grid tcwv --centre --rule 0.98,1 --write-sites
node tools/verify/build-page.mjs</pre>
  </section>
</main>
<footer>Data: DesInventar Iran (UNDRR); IFRC GO; ERA5 (Copernicus Climate Change Service), GloFAS (Copernicus Emergency Management Service) and archived forecasts via <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0). Not an official warning service. © 2026 <a href="https://risarezaei.github.io/">Parisa Abbasalizadehrezaei</a>. All rights reserved.</footer>
<div class="tip" id="tip" role="tooltip"></div>
<script type="application/json" id="data">${JSON.stringify(D).replace(/</g, '\\u003c')}</script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"></script>
<script>
const D = JSON.parse(document.getElementById('data').textContent);
const LVC = ['#2b4553', '#f5c518', '#f08a3e', '#e0393e'], LVN = ['Normal', 'Moderate', 'High', 'Severe'];
const tip = document.getElementById('tip');
const show = (html, ev) => { tip.innerHTML = html; tip.style.display = 'block'; const w = tip.offsetWidth; tip.style.left = Math.min(ev.clientX + 14, innerWidth - w - 8) + 'px'; tip.style.top = (ev.clientY + 14) + 'px'; };
const hide = () => { tip.style.display = 'none'; };
const pct = (v) => Math.round(v * 100) + '%';

// days-ahead strips
(function () {
  const rows = D.rows.filter((r) => r.leads).sort((a, b) => (b.models.length > 1) - (a.models.length > 1) || b.from.localeCompare(a.from));
  const W = 960, L = 300, cw = 76, rh = 32, gap = 6, top = 34, gapGroup = 26;
  let y = top; const pos = rows.map((r, i) => { if (i && (rows[i - 1].models.length > 1) !== (r.models.length > 1)) y += gapGroup; const p = y; y += rh + gap; return p; });
  const svg = d3.select('#lead').attr('viewBox', \`0 0 \${W} \${y + 6}\`);
  const x = (lead) => L + (7 - lead) * cw;
  for (let d = 7; d >= 1; d--) svg.append('text').attr('class', 'lab').attr('x', x(d) + (cw - gap) / 2).attr('y', top - 12).attr('text-anchor', 'middle').text(d === 1 ? '1 day before' : d + ' days');
  const pat = svg.append('defs').append('pattern').attr('id', 'na').attr('width', 6).attr('height', 6).attr('patternUnits', 'userSpaceOnUse').attr('patternTransform', 'rotate(45)');
  pat.append('rect').attr('width', 3).attr('height', 6).attr('fill', '#16303e');
  rows.forEach((r, i) => {
    const y0 = pos[i];
    const one = r.models.length === 1;
    svg.append('text').attr('class', 'lab-b').attr('x', 0).attr('y', y0 + 13).text(r.name);
    svg.append('text').attr('class', 'lab').attr('x', 0).attr('y', y0 + 28).attr('font-size', 11).text(new Date(r.from + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) + (one ? ' · JMA only' : ' · ' + r.models.length + ' models'));
    for (let d = 7; d >= 1; d--) {
      const has = d <= r.archive, l = has ? r.leads[d] : null;
      svg.append('rect').attr('x', x(d)).attr('y', y0).attr('width', cw - gap).attr('height', rh).attr('rx', 2)
        .attr('fill', has ? LVC[l] : 'url(#na)').attr('fill-opacity', has && l === 0 ? 0.55 : 1)
        .on('mousemove', (ev) => show(\`<b>\${r.name}</b><br>\${r.label}<br>Forecast \${d} day\${d > 1 ? 's' : ''} before: \${has ? LVN[l] : 'not archived'}\`, ev)).on('mouseleave', hide);
    }
  });
})();

// season bars
(function () {
  const cats = [['cold', 'October–March'], ['warm', 'April–September']];
  const W = 480, H = 290, m = { l: 44, r: 10, t: 22, b: 34 };
  const svg = d3.select('#season').attr('viewBox', \`0 0 \${W} \${H}\`);
  const x0 = d3.scaleBand().domain(cats.map((c) => c[0])).range([m.l, W - m.r]).padding(0.28);
  const x1 = d3.scaleBand().domain(['before', 'now']).range([0, x0.bandwidth()]).padding(0.18);
  const v = (k, s) => D.season[k][s][0] / D.season[k][s][1];
  const y = d3.scaleLinear().domain([0, 0.35]).range([H - m.b, m.t]);
  svg.append('g').attr('class', 'gridl').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(\${m.l},0)\`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format('.0%')).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove());
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(0,\${H - m.b})\`).call(d3.axisBottom(x0).tickFormat((k) => cats.find((c) => c[0] === k)[1]).tickSize(0).tickPadding(10)).call((g) => g.select('.domain').attr('stroke', '#24485a'));
  cats.forEach(([s]) => ['before', 'now'].forEach((k) => {
    const val = v(k, s), bw = Math.min(24 * 2, x1.bandwidth()), cx = x0(s) + x1(k) + x1.bandwidth() / 2, h = y(0) - y(val), r = Math.min(4, h);
    svg.append('path').attr('d', \`M\${cx - bw / 2},\${y(0)}V\${y(val) + r}Q\${cx - bw / 2},\${y(val)} \${cx - bw / 2 + r},\${y(val)}H\${cx + bw / 2 - r}Q\${cx + bw / 2},\${y(val)} \${cx + bw / 2},\${y(val) + r}V\${y(0)}Z\`)
      .attr('fill', k === 'now' ? '#19a89a' : '#9085e9')
      .on('mousemove', (ev) => show(\`<b>\${cats.find((c) => c[0] === s)[1]}</b><br>\${k === 'now' ? 'Moderate at 80% of the 2-year rain' : 'Moderate at the 2-year rain'}<br>\${D.season[k][s][0]} of \${D.season[k][s][1]} floods had a warning\`, ev)).on('mouseleave', hide);
    svg.append('text').attr('class', 'val').attr('x', cx).attr('y', y(val) - 7).attr('text-anchor', 'middle').text(pct(val));
  }));
})();

// storm check: April–September floods caught, with and without it
(function () {
  const cats = [['all', 'All years, 1992–2009'], ['test', 'Test years, 2001–2009']];
  const W = 480, H = 290, m = { l: 44, r: 10, t: 22, b: 34 };
  const svg = d3.select('#stormbars').attr('viewBox', \`0 0 \${W} \${H}\`);
  const x0 = d3.scaleBand().domain(cats.map((c) => c[0])).range([m.l, W - m.r]).padding(0.28);
  const x1 = d3.scaleBand().domain(['rain', 'both']).range([0, x0.bandwidth()]).padding(0.18);
  const v = (c, k) => D.storm[c][k].hits / D.storm[c][k].floods;
  const y = d3.scaleLinear().domain([0, 0.2]).range([H - m.b, m.t]);
  svg.append('g').attr('class', 'gridl').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(\${m.l},0)\`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format('.0%')).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove());
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(0,\${H - m.b})\`).call(d3.axisBottom(x0).tickFormat((k) => cats.find((c) => c[0] === k)[1]).tickSize(0).tickPadding(10)).call((g) => g.select('.domain').attr('stroke', '#24485a'));
  cats.forEach(([c]) => ['rain', 'both'].forEach((k) => {
    const val = v(c, k), bw = Math.min(48, x1.bandwidth()), cx = x0(c) + x1(k) + x1.bandwidth() / 2, h = y(0) - y(val), r = Math.min(4, h);
    svg.append('path').attr('d', \`M\${cx - bw / 2},\${y(0)}V\${y(val) + r}Q\${cx - bw / 2},\${y(val)} \${cx - bw / 2 + r},\${y(val)}H\${cx + bw / 2 - r}Q\${cx + bw / 2},\${y(val)} \${cx + bw / 2},\${y(val) + r}V\${y(0)}Z\`)
      .attr('fill', k === 'both' ? '#19a89a' : '#9085e9')
      .on('mousemove', (ev) => show(\`<b>\${cats.find((x) => x[0] === c)[1]}</b><br>\${k === 'both' ? 'With the storm check' : 'Rain checks only'}<br>\${D.storm[c][k].hits} of \${D.storm[c][k].floods} floods had a warning<br>\${D.storm[c][k].alertsPerSiteYear.toFixed(1)} alerts per city per year\`, ev)).on('mouseleave', hide);
    svg.append('text').attr('class', 'val').attr('x', cx).attr('y', y(val) - 7).attr('text-anchor', 'middle').text(D.storm[c][k].hits + ' of ' + D.storm[c][k].floods);
  }));
})();

// head-to-head with the EFAS-style index
(function () {
  const A = D.sweep.slice().sort((a, b) => a.x - b.x), B = D.eric.sweep.slice().sort((a, b) => a.x - b.x);
  const W = 960, H = 360, m = { l: 56, r: 24, t: 20, b: 44 };
  const svg = d3.select('#vs').attr('viewBox', \`0 0 \${W} \${H}\`);
  const xmax = 5.6, ymax = 0.32;
  const x = d3.scaleLinear().domain([0, xmax]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, ymax]).nice().range([H - m.b, m.t]);
  svg.append('g').attr('class', 'gridl').selectAll('line').data(y.ticks(5)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(0,\${H - m.b})\`).call(d3.axisBottom(x).ticks(6).tickSize(0).tickPadding(10)).call((g) => g.select('.domain').attr('stroke', '#24485a'));
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(\${m.l},0)\`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('.0%')).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove());
  svg.append('text').attr('class', 'lab').attr('x', W - m.r).attr('y', H - 6).attr('text-anchor', 'end').text('Alerts per city per year →');
  svg.append('text').attr('class', 'lab').attr('x', m.l).attr('y', 10).text('Share of county floods caught');
  const draw = (pts, col, name, unit) => {
    const P = pts.filter((p) => p.x <= xmax);
    svg.append('path').datum(P).attr('d', d3.line().x((p) => x(p.x)).y((p) => y(p.y))).attr('fill', 'none').attr('stroke', col).attr('stroke-width', 2).attr('stroke-linecap', 'round');
    P.forEach((p) => svg.append('circle').attr('cx', x(p.x)).attr('cy', y(p.y)).attr('r', 4.5).attr('fill', col).attr('stroke', '#040d14').attr('stroke-width', 2)
      .on('mousemove', (ev) => show(\`<b>\${name}</b><br>\${unit(p)}<br>\${p.x.toFixed(1)} alerts per city per year<br>\${pct(p.y)} of floods caught\`, ev)).on('mouseleave', hide));
  };
  draw(B, '#9085e9', 'EFAS-style index', (p) => \`warning at \${Math.round(p.scale * 100)}% of each cell's 2-year level\`);
  draw(A, '#19a89a', 'Iran Flood Watch', (p) => \`Moderate at \${Math.round(p.scale * 100)}% of the 2-year rain\`);
  const now = A.find((p) => p.scale === D.factor), e5 = { x: D.eric.rp5.alertsPerSiteYear, y: D.eric.rp5.pod };
  svg.append('circle').attr('cx', x(now.x)).attr('cy', y(now.y)).attr('r', 7).attr('fill', 'none').attr('stroke', '#e4f0f4').attr('stroke-width', 1.5);
  svg.append('text').attr('class', 'lab-b').attr('x', x(now.x) - 12).attr('y', y(now.y) - 14).attr('text-anchor', 'end').text('live rule');
  svg.append('circle').attr('cx', x(e5.x)).attr('cy', y(e5.y)).attr('r', 7).attr('fill', 'none').attr('stroke', '#e4f0f4').attr('stroke-width', 1.5);
  svg.append('text').attr('class', 'lab-b').attr('x', x(e5.x) + 12).attr('y', y(e5.y) + 18).text("EFAS's 5-year notification level");
})();

// trade-off curve
(function () {
  const pts = D.sweep.slice().sort((a, b) => a.x - b.x);
  const W = 960, H = 360, m = { l: 56, r: 24, t: 20, b: 44 };
  const svg = d3.select('#sweep').attr('viewBox', \`0 0 \${W} \${H}\`);
  const x = d3.scaleLinear().domain([0, d3.max(pts, (p) => p.x) * 1.05]).nice().range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, d3.max(pts, (p) => p.y) * 1.15]).nice().range([H - m.b, m.t]);
  svg.append('g').attr('class', 'gridl').selectAll('line').data(y.ticks(5)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(0,\${H - m.b})\`).call(d3.axisBottom(x).ticks(6).tickSize(0).tickPadding(10)).call((g) => g.select('.domain').attr('stroke', '#24485a'));
  svg.append('g').attr('class', 'ax').attr('transform', \`translate(\${m.l},0)\`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('.0%')).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove());
  svg.append('text').attr('class', 'lab').attr('x', W - m.r).attr('y', H - 6).attr('text-anchor', 'end').text('Moderate rain alerts per city per year →');
  svg.append('text').attr('class', 'lab').attr('x', m.l).attr('y', 10).text('Share of county floods caught');
  svg.append('path').datum(pts).attr('d', d3.line().x((p) => x(p.x)).y((p) => y(p.y))).attr('fill', 'none').attr('stroke', '#38bdf8').attr('stroke-width', 2).attr('stroke-linecap', 'round');
  pts.forEach((p) => {
    const key = p.scale === 1 ? 'old' : p.scale === D.factor ? 'now' : null;
    svg.append('circle').attr('cx', x(p.x)).attr('cy', y(p.y)).attr('r', key ? 6.5 : 4.5).attr('fill', key === 'now' ? '#2dd4bf' : key === 'old' ? '#a3bcc7' : '#38bdf8').attr('stroke', '#040d14').attr('stroke-width', 2)
      .on('mousemove', (ev) => show(\`<b>Moderate at \${Math.round(p.scale * 100)}% of the 2-year rain</b><br>\${p.x.toFixed(1)} alerts per city per year<br>\${pct(p.y)} of floods caught; \${pct(1 - p.far)} of alerts match a report\`, ev)).on('mouseleave', hide);
    if (key) svg.append('text').attr('class', 'lab-b').attr('x', x(p.x) + (key === 'now' ? -12 : 12)).attr('y', y(p.y) + (key === 'now' ? -14 : 18)).attr('text-anchor', key === 'now' ? 'end' : 'start')
      .text(key === 'now' ? '80% of the 2-year rain (now)' : '2-year rain (before)');
  });
  d3.select('#sweeptab').html('<tr><th>Moderate at</th><th>alerts / city / year</th><th>floods caught</th><th>alerts matching a report</th></tr>' +
    D.sweep.map((p) => \`<tr><td>\${Math.round(p.scale * 100)}%</td><td>\${p.x.toFixed(2)}</td><td>\${pct(p.y)}</td><td>\${pct(1 - p.far)}</td></tr>\`).join(''));
})();
</script>
</body>
</html>
`;
await writeFile('docs/verify.html', html);
console.log(`docs/verify.html: ${hitsNow}/${nRecent} recent site-floods reached (before ${hitsBefore}); max lead ${maxAhead} days`);
