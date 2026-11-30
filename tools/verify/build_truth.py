#!/usr/bin/env python3
# Copyright © 2026 Parisa Abbasalizadehrezaei. All rights reserved. See LICENSE.
# Builds the verification truth list from DesInventar Iran (UNDRR national disaster loss
# database): flood and flash-flood records 1992-2009, matched to each site by county
# (shahrestan). Records on days no more than two days apart in the same county form one episode.
#   python3 tools/verify/build_truth.py DI_export_irn.xml Level1.shp verify/truth-desinventar.json
import json, re, sys, datetime as dt
from collections import defaultdict
import shapefile
from shapely.geometry import shape, Point

xml, shp, out = sys.argv[1:4]
FROM, TO = dt.date(1992, 1, 1), dt.date(2009, 12, 31)
x = open(xml, encoding='utf-8').read()
head, fichas = x[:x.index('<fichas>')], x[x.index('<fichas>'):]
fichas = fichas[:fichas.index('</fichas>')]
events = dict(re.findall(r'<nombre>(.*?)</nombre>\s*<nombre_en>(.*?)</nombre_en>', head))
FLOOD = {k for k, v in events.items() if v.strip() in ('FLOOD', 'FLASH FLOOD')}
num = lambda s: int(float(s)) if re.fullmatch(r'-?\d+(\.\d+)?', s or '') else 0

def field(r, t):
    m = re.search(f'<{t}>(.*?)</{t}>', r, re.S)
    return m.group(1).strip() if m else ''

recs = defaultdict(list)  # county -> [(date, deaths, houses, serial)]
skipped = 0
for r in re.findall(r'<TR>(.*?)</TR>', fichas, re.S):
    if field(r, 'evento') not in FLOOD: continue
    try: d = dt.date(int(field(r, 'fechano')), int(field(r, 'fechames')), int(field(r, 'fechadia')))
    except ValueError: skipped += 1; continue
    if not (FROM <= d <= TO) or not field(r, 'level1'): continue
    recs[field(r, 'level1')].append((d, num(field(r, 'muertos')), num(field(r, 'vivdest')) + num(field(r, 'vivafec')), field(r, 'serial')))

R = shapefile.Reader(shp, encoding='utf-8', encodingErrors='replace')
polys = [(rec['CODE'], rec['ENGLISH_NA'], shape(s.__geo_interface__)) for s, rec in zip(R.shapes(), R.records())]
def county(lat, lon):
    p = Point(lon, lat)
    hit = [t for t in polys if t[2].contains(p)]
    return (hit or [min(polys, key=lambda t: t[2].distance(p))])[0][:2]

sites = json.load(open('src/sites.json'))
res = {'source': 'DesInventar Iran (UNDRR), flood and flash-flood records', 'period': [str(FROM), str(TO)],
       'matching': 'same county (DesInventar level 1) as the site; records up to 2 days apart form one episode', 'sites': {}}
for kind in ('rain', 'river'):
    for s in sites[kind]:
        code, name = county(s['lat'], s['lon'])
        days = sorted(recs.get(code, []))
        eps = []
        for d, deaths, houses, serial in days:
            if eps and (d - dt.date.fromisoformat(eps[-1]['to'])).days <= 2:
                e = eps[-1]; e['to'] = str(max(d, dt.date.fromisoformat(e['to']))); e['n'] += 1; e['deaths'] += deaths; e['houses'] += houses
            else:
                eps.append({'from': str(d), 'to': str(d), 'n': 1, 'deaths': deaths, 'houses': houses})
        res['sites'][f'{kind}:{s["id"]}'] = {'county': name, 'code': code, 'episodes': eps}
json.dump(res, open(out, 'w'), indent=0)
n = sum(len(v['episodes']) for v in res['sites'].values())
print(f'{n} site-episodes; unparsed dates skipped: {skipped}', file=sys.stderr)
