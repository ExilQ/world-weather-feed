"""대한민국 지역 단위 만들기 (행정구역이 바뀔 때만 실행).
사용: python3 build_units_kr.py 행정동원본.geojson 단순화emd.json 단순화sgg.json 단순화sido.json 옛시군구.json 출력폴더
원본: vuski/admdongkor ver20261001 (CC BY 4.0, 통계청 SGIS 공공누리 1유형). 단순화는 mapshaper로 한다(README 참고).
옛시군구.json: {"sgg": GeoJSON(properties.c = 옛 5자리 코드)}. 지도와 특이사항 자료가 쓰던 옛 코드를 새 코드에 잇는 데만 쓴다."""
import json, os, re, sys, collections
from shapely.geometry import shape
from shapely.strtree import STRtree
RAW, EMD, SGG, SIDO, OLD, OUT = sys.argv[1:7]
raw = json.load(open(RAW))['features']; geom = {}; sgg = {}; sido = {}; emd = []
short = {'11':'서울','12':'전남광주','26':'부산','27':'대구','28':'인천','30':'대전','31':'울산','36':'세종','41':'경기','43':'충북','44':'충남','47':'경북','48':'경남','50':'제주','51':'강원','52':'전북'}
split = lambda n: re.sub(r'^(\S+?시)(\S+구)$', r'\1 \2', n)
for f in raw:
    p = f['properties']
    sgg[p['sgg']] = split(p['sggnm']); sido[p['sido']] = p['sidonm']
    emd.append((p['adm_cd2'], p['adm_nm'].split(' ')[-1], p['sgg']))
def load(path, key):
    d = {}
    for f in json.load(open(path))['features']:
        if f['geometry']: d[f['properties'][key]] = f['geometry']
    return d
G = {'emd': load(EMD, 'id'), 'sgg': load(SGG, 'g'), 'sido': load(SIDO, 's')}
def rec(i, name, parent, lv, **k):
    g = shape(G[lv][i]); g = g if g.is_valid else g.buffer(0)
    big = max(g.geoms, key=lambda x: x.area) if hasattr(g, 'geoms') else g
    q = big.representative_point(); b = g.bounds; geom[i] = g
    return dict(id=i, name=name, **({'parent': parent} if parent else {}), lat=round(q.y, 4), lon=round(q.x, 4), bbox=[round(x, 3) for x in b], **k)
U = {'sido': [rec(i, short[i], None, 'sido', full_name=n) for i, n in sorted(sido.items())],
     'sgg': [rec(i, n, i[:2], 'sgg') for i, n in sorted(sgg.items())],
     'emd': [rec(i, n, g, 'emd') for i, n, g in sorted(emd)]}
# 옛 시군구 코드 → 새 코드: 새 구역의 절반 이상이 옛 구역 안에 있으면 잇고, 없으면 가장 많이 겹치는 곳
ids = [u['id'] for u in U['sgg']]; tree = STRtree([geom[i] for i in ids]); old = collections.defaultdict(list); cross = {}
for f in json.load(open(OLD))['sgg']['features']:
    g = shape(f['geometry']).buffer(0); hit = []
    for j in tree.query(g):
        x = g.intersection(geom[ids[j]]).area
        hit.append((x / g.area, ids[j], x / geom[ids[j]].area > .5))
    hit.sort(reverse=True)
    cross[f['properties']['c']] = [i for _, i, inside in hit if inside] or [hit[0][1]]
os.makedirs(OUT + '/shapes/emd', exist_ok=True)
dump = lambda p, v: json.dump(v, open(OUT + '/' + p, 'w'), ensure_ascii=False, separators=(',', ':'))
dump('units.json', U); dump('old-codes.json', cross)
fc = lambda us, lv: {'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'id': u['id'], 'properties': {'id': u['id'], 'name': u['name']}, 'geometry': G[lv][u['id']]} for u in us]}
dump('shapes/sido.json', fc(U['sido'], 'sido')); dump('shapes/sgg.json', fc(U['sgg'], 'sgg'))
for s in sido: dump(f'shapes/emd/{s}.json', fc([u for u in U['emd'] if u['id'][:2] == s], 'emd'))
print({k: len(v) for k, v in U.items()}, '옛 코드', len(cross), '못 이은 것', [k for k, v in cross.items() if not v], '여럿', {k: v for k, v in cross.items() if len(v) > 1}, '안 바뀐 것', sum(v == [k] for k, v in cross.items()))
