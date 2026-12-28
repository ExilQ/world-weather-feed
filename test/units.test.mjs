// 2026-12-28 22:20에 실제로 받은 원문(표 부분만 잘라 둠)으로 단위별 값을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import KR from '../src/countries/KR/index.mjs';
import { runCountry } from '../src/run.mjs';
import { loadLevels, loadUnits, levelForZoom } from '../client/weather-feed.mjs';
import { parseAws, parseStations } from '../src/countries/KR/aws.mjs';
import { buildUnits, contains } from '../src/core/units.mjs';

const f = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const tmp = () => mkdtempSync(`${tmpdir()}/wu-`);
const H = 3600000, NOW = Date.parse('2026-12-28T22:25:00+09:00'), down = new Error('HTTP 503');
const get = (d, n) => d.places.find((p) => p.name === n);
// 서울과 강원만 받히고 나머지 시·도는 끊긴 상황
const live = { waitMs: 0, getText: async (u) => {
  if (u.includes('/XML/')) return f('kma-20261228-22.xml');
  if (u.includes('city-obs')) return f('kma-table-20261228-22.html');
  const c = u.match(/sidoCode=(\d\d)0{8}/)[1];
  if (c === '11' || c === '51') return f(`aws-${c}-20261228-2220.html`);
  throw down;
} };
test('실제 도시별관측 원문에서 바람·습도까지 읽는다', async () => {
  const d = await runCountry(KR, { out: tmp(), now: NOW, io: live });
  assert.equal(d.status, 'ok'); assert.deepEqual(d.problems, []);
  const s = get(d, '서울');
  assert.deepEqual([s.temp_c, s.feels_like_c, s.humidity_pct, s.wind_dir, s.wind_ms, s.pressure_hpa], [-1.1, -4.1, 53, '북북서', 2.3, 1026.3]);
  assert.ok(d.places.filter((p) => p.wind_ms != null).length > 90);
});
test('상세관측 원문: 값과 좌표를 그대로 읽는다', () => {
  const h = f('aws-11-20261228-2220.html'), r = parseAws(h), st = parseStations(h);
  assert.equal(r.rows.length, 29); assert.equal(r.observed_at, '2026-12-28T22:20:00+09:00'); assert.ok(st.length > 700);
  const s = r.rows.find((x) => x.station === '108');
  assert.deepEqual([s.temp_c, s.feels_like_c, s.wind_ms, s.humidity_pct, s.rain_day_mm], [-1.3, -4.9, 2.8, 52, 0.2]);
  assert.ok(st.find((x) => x.name === '대관령').highland);
  assert.throws(() => parseAws(h.replace('체감온도', '이슬점')), /머리글/);
});
test('단위별 값: 잰 값과 어림 값을 구분하고, 멀면 지어내지 않는다', async () => {
  const out = tmp(), d = await runCountry(KR, { out, now: NOW, io: live }), K = `${out}/v1/KR`;
  const sido = read(`${K}/units/sido.json`).units, sgg = read(`${K}/units/sgg.json`).units, seoul = read(`${K}/units/emd/11.json`).units;
  const emd = sido.flatMap((s) => read(`${K}/units/emd/${s.id}.json`).units);
  assert.deepEqual([sido.length, sgg.length, emd.length], [16, 256, 3559]);
  const ids = new Set([...sido, ...sgg, ...emd].map((u) => u.id)); assert.equal(ids.size, 16 + 256 + 3559);
  for (const u of [...sgg, ...emd]) assert.ok(ids.has(u.parent), u.id);
  const a = seoul.find((u) => u.name === '신대방2동'), b = seoul.find((u) => u.name === '신대방1동');
  assert.deepEqual([a.basis, a.temp_c, a.stations], ['measured', -1, ['KR-410']]);
  assert.equal(b.basis, 'estimated'); assert.ok(b.nearest_km < 1 && b.temp_c > -2 && b.temp_c < 1); assert.equal(b.temp_min_c, null);
  for (const u of emd) {
    if (u.basis === 'none') { assert.equal(u.temp_c, null); assert.equal(u.status, 'missing'); }
    if (u.basis === 'estimated') assert.ok(u.nearest_km <= 40 && u.stations.length);
    if (u.basis === 'measured') assert.ok(u.station_count > 0);
  }
  // 산꼭대기 값이 도시 값을 끌어내리지 않고, 고원 마을은 제 관측소 값을 쓴다
  const gwanak = sgg.find((u) => u.name === '관악구'); assert.ok(!gwanak.stations.includes('KR-116'), gwanak.stations.join());
  const dgr = read(`${K}/units/emd/51.json`).units.find((u) => u.name === '대관령면'); assert.deepEqual([dgr.basis, dgr.stations], ['measured', ['KR-100', 'KR-318']]);
  // 상세관측을 못 받은 시·도도 전국 자료 97곳의 값은 남는다
  assert.equal(sido.find((u) => u.name === '부산').basis, 'measured');
  assert.ok(d.detail.problems.some((p) => p.includes('부산')));
  const st = read(`${K}/stations.json`).places;
  assert.equal(get({ places: st }, '강남').temp_c != null, true); assert.equal(get({ places: st }, '서울').weather.code, 'clear');
  assert.equal(read(`${K}/levels.json`).levels.length, 4);
});
test('상세관측이 끊기면 지난 값이 늦음→비움으로 바뀐다', async () => {
  const out = tmp(), dead = { waitMs: 0, getText: async () => { throw down; } }, seen = [];
  await runCountry(KR, { out, now: NOW, io: live });
  for (const h of [2, 7]) { const d = await runCountry(KR, { out, now: NOW + h * H, io: dead }); const u = read(`${out}/v1/KR/units/emd/11.json`).units.find((x) => x.name === '신대방2동'); seen.push([u.status, u.temp_c, u.basis, d.detail.collected]); }
  assert.deepEqual(seen, [['late', -1, 'measured', false], ['missing', null, 'none', false]]);
});
test('어림한 기온의 평균 오차: 관측소를 하나씩 숨겨 보면 1.3도 안쪽', () => {
  const all = JSON.parse(f('stations-20261228-2220.json')).map((p) => ({ ...p, status: 'fresh', observed_at: '2026-12-28T22:20:00+09:00', weather: { code: 'unknown' } }));
  const t = all.filter((p) => !p.highland && !p.offshore && !p.caution);
  const err = (pool) => t.reduce((s, p) => s + Math.abs(buildUnits({ units: { x: [{ ...p, id: 'u' }] }, levels: ['x'], places: pool.filter((q) => q.id !== p.id), unitOf: new Map() }).levels.x[0].temp_c - p.temp_c), 0) / t.length;
  const fine = err(all), coarse = err(all.filter((p) => p.asos));
  console.log(`    평균 오차: 촘촘한 관측소 ${fine.toFixed(2)}도, 97곳만 쓸 때 ${coarse.toFixed(2)}도 (${t.length}곳)`);
  assert.ok(fine < 1.3); assert.ok(coarse > fine + 0.2);
});
test('구멍 난 구역 안쪽 판정', () => {
  const g = { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]] };
  assert.equal(contains(g, 0.5, 0.5), true); assert.equal(contains(g, 2, 2), false); assert.equal(contains(g, 5, 5), false);
});
test('화면 쪽 도우미: 확대 정도에 맞는 단계를 고르고 보는 순간 다시 판단한다', async () => {
  const out = tmp(); await runCountry(KR, { out, now: NOW, io: live });
  const fetchImpl = async (u) => ({ ok: true, json: async () => read(u.replace('http://x', out)) });
  const l = await loadLevels('http://x', 'KR', { fetchImpl });
  assert.deepEqual([5, 9, 12, 16].map((z) => levelForZoom(l, z).id), ['sido', 'sgg', 'emd', 'emd']);
  const d = await loadUnits('http://x', 'KR', levelForZoom(l, 12), { parent: '11110', fetchImpl, now: NOW + 7 * H });
  assert.equal(d.units.length, 427); assert.equal(d.units[0].status, 'missing');
});
