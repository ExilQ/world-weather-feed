import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import KR, { parseXml, parseTable, classify } from '../src/countries/KR/index.mjs';
import JP from '../src/countries/JP/index.mjs';
import { runCountry, runAll } from '../src/run.mjs';
import { buildCountry } from '../src/core/build.mjs';
import { buildFacts } from '../src/summary/facts.mjs';
import { writeSummary } from '../src/summary/claude.mjs';
import { checkText } from '../src/summary/check.mjs';
import { refresh } from '../client/weather-feed.mjs';
import { getText } from '../src/core/fetch.mjs';

const f = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const XML = f('kma-20261228-20.xml'), TABLE = f('kma-table-20261228-20.html'), METAR = f('metar-20261228.json');
const T = Date.parse('2026-12-28T20:12:00+09:00'), H = 3600000;
const io = (x, t) => ({ waitMs: 0, getText: async (u) => { const v = u.includes('/XML/') ? x : u.includes('metar') ? METAR : t; if (v instanceof Error) throw v; return v; } });
const tmp = () => mkdtempSync(`${tmpdir()}/wf-`);
const at = (h) => XML.replace('hour="20"', `hour="${h}"`), tableAt = (h) => TABLE.replaceAll('28.20:00', `28.${h}:00`);
const down = new Error('HTTP 503');
const get = (d, n) => d.places.find((p) => p.name === n);

test('원문 XML의 모든 지점 값이 그대로 나온다', async () => {
  const d = await runCountry(KR, { out: tmp(), now: T, io: io(XML, TABLE) });
  assert.equal(d.coverage.total, 97); assert.equal(d.coverage.fresh, 97); assert.equal(d.status, 'ok');
  let n = 0;
  for (const m of XML.matchAll(/stn_id="(\d+)" icon="\d+" desc="([^"]+)" ta="([^"]+)"(?: rn_hr1="([^"]+)")?(?: sd_tot="([^"]+)")?/g)) {
    const p = d.places.find((q) => q.id === `KR-${m[1]}`);
    assert.equal(p.temp_c, Number(m[3])); assert.equal(p.weather.source_text, m[2]);
    if (p.name !== '대구') assert.equal(p.rain_day_mm, m[4] === undefined ? null : Number(m[4]));
    assert.equal(p.snow_depth_cm, m[5] === undefined ? null : Number(m[5])); n++;
  }
  assert.equal(n, 97);
  const s = get(d, '서울');
  assert.deepEqual([s.temp_c, s.weather.code, s.humidity_pct, s.wind_dir, s.wind_ms, s.feels_like_c, s.pressure_hpa, s.observed_at], [0.1, 'overcast', 52, '북서', 1.5, -1.7, 1025.5, '2026-12-28T20:00:00+09:00']);
  assert.equal(get(d, '북춘천').wind_dir, '정온'); assert.equal(get(d, '북춘천').wind_ms, 0.2);
  assert.equal(get(d, '북부산').humidity_pct, null); // 표에 없으면 비움
  assert.equal(get(d, '대구').rain_day_mm, null); assert.ok(d.problems.some((p) => p.includes('대구')));
});
test('기상청 표현을 날씨 분류로 바꾼다', () => {
  for (const [a, b] of [['맑음', 'clear'], ['구름많음', 'partly'], ['흐림', 'overcast'], ['비', 'rain'], ['약한비단속', 'rain'], ['눈', 'snow'], ['비 또는 눈', 'sleet'], ['진눈깨비', 'sleet'], ['소나기', 'shower'], ['안개', 'fog'], ['박무', 'fog'], ['연무', 'fog'], ['황사', 'dust'], ['천둥번개', 'thunder']]) assert.equal(classify(a), b, a);
  assert.equal(classify('-', ''), 'unknown'); assert.equal(classify('처음 보는 말', '99'), 'unknown');
});
test('1시간마다 6번 돌려도 값과 시각이 맞게 바뀐다', async () => {
  const out = tmp();
  for (let i = 0; i < 6; i++) {
    const h = 15 + i, x = at(h).replace('ta="0.1" rn_hr1="0.2">서울', `ta="${i}.5" rn_hr1="0.2">서울`);
    const d = await runCountry(KR, { out, now: T + (i - 5) * H, io: io(x, tableAt(h)) });
    assert.equal(d.observed_at, `2026-12-28T${h}:00:00+09:00`); assert.equal(get(d, '서울').temp_c, i + 0.5); assert.equal(d.coverage.fresh, 97);
  }
});
test('출처가 끊기면 값을 지어내지 않고, 시간이 지나면 늦음→오래됨→비움', async () => {
  const out = tmp();
  await runCountry(KR, { out, now: T, io: io(XML, TABLE) });
  const seen = [];
  for (const h of [1, 2, 4, 7]) {
    const d = await runCountry(KR, { out, now: T + h * H, io: io(down, down) });
    const s = get(d, '서울'); seen.push([d.status, s.status, s.temp_c, s.observed_at, d.collected, d.summary?.written_by]);
  }
  const o = '2026-12-28T20:00:00+09:00';
  assert.deepEqual(seen, [['ok', 'fresh', 0.1, o, false, 'code'], ['old', 'late', 0.1, o, false, 'code'], ['old', 'stale', 0.1, o, false, undefined], ['no_data', 'missing', null, null, false, undefined]].map((r, i) => i === 3 ? [...r.slice(0, 3), seen[3][3], ...r.slice(4)] : r));
});
test('처음부터 출처가 없으면 전부 비어 있다', async () => {
  const d = await runCountry(KR, { out: tmp(), now: T, io: io(down, down) });
  assert.equal(d.status, 'no_data'); assert.ok(d.places.every((p) => p.temp_c === null && p.weather.code === 'unknown')); assert.equal(d.summary, null);
});
test('한 출처만 끊기면 남은 것만 쓴다', async () => {
  const a = await runCountry(KR, { out: tmp(), now: T, io: io(XML, down) });
  assert.equal(get(a, '서울').temp_c, 0.1); assert.equal(get(a, '서울').humidity_pct, null); assert.equal(a.status, 'ok');
  const b = await runCountry(KR, { out: tmp(), now: T, io: io(down, TABLE) });
  assert.equal(get(b, '서울').humidity_pct, 52); assert.equal(get(b, '서울').weather.code, 'unknown');
  const c = await runCountry(KR, { out: tmp(), now: T, io: io(XML, tableAt(19)) });
  assert.equal(get(c, '서울').humidity_pct, null); // 시각이 다르면 섞지 않음
});
test('지점 하나가 빠지면 그 지점만 지난 값과 지난 시각을 유지한다', async () => {
  const out = tmp();
  await runCountry(KR, { out, now: T - H, io: io(at(19), tableAt(19)) });
  const d = await runCountry(KR, { out, now: T, io: io(XML.replace(/<local stn_id="108".*\n/, ''), TABLE) });
  assert.equal(get(d, '서울').observed_at, '2026-12-28T19:00:00+09:00'); assert.equal(get(d, '부산').observed_at, '2026-12-28T20:00:00+09:00');
  assert.equal(get(d, '서울').status, 'fresh'); assert.equal(d.coverage.fresh, 97); // 72분 지난 값은 아직 최신 기준(100분) 안
});
test('이상한 값·새 지점·페이지 모양 변경을 걸러 낸다', async () => {
  const x = XML.replace('ta="0.1" rn_hr1="0.2">서울', 'ta="-99.0" rn_hr1="0.2">서울').replace('ta="4.5">부산', 'ta="88.0">부산').replace('</weather>', '<local stn_id="999" icon="01" desc="맑음" ta="1.0">새지점</local></weather>');
  const d = await runCountry(KR, { out: tmp(), now: T, io: io(x, down) });
  assert.equal(get(d, '서울').temp_c, null); assert.equal(get(d, '부산').temp_c, null); assert.equal(d.places.length, 97); assert.ok(d.problems.some((p) => p.includes('999')));
  assert.throws(() => parseXml('<html>점검 중</html>')); assert.throws(() => parseTable('<html>점검 중</html>'));
  assert.throws(() => parseTable(TABLE.replace('습도', '이슬')));
  const jump = tmp();
  await runCountry(KR, { out: jump, now: T - H, io: io(at(19), down) });
  const j = await runCountry(KR, { out: jump, now: T, io: io(XML.replace('ta="4.5">부산', 'ta="25.0">부산'), down) });
  assert.ok(get(j, '부산').suspect); assert.notEqual(buildFacts(j).nation.hot.name, '부산');
});
test('자정에는 날짜가 바르게 넘어간다', () => {
  assert.equal(parseXml(at(24)).observed_at, '2026-12-29T00:00:00+09:00'); assert.equal(parseXml(at('00')).observed_at, '2026-12-28T00:00:00+09:00');
});
test('미래 시각 자료는 쓰지 않는다', async () => {
  const d = await runCountry(KR, { out: tmp(), now: T - 5 * H, io: io(XML, TABLE) }); assert.equal(d.status, 'no_data');
});
test('나라를 더해도 한국 결과는 한 글자도 바뀌지 않는다', async () => {
  const a = tmp(), b = tmp();
  await runAll({ out: a, countries: [KR], now: T, io: io(XML, TABLE) });
  const now = Date.parse('2026-12-28T11:40:00Z');
  await runAll({ out: b, countries: [{ ...JP, enabled: true }, KR], now: T, io: io(XML, TABLE) });
  assert.equal(readFileSync(`${a}/v1/KR/latest.json`, 'utf8'), readFileSync(`${b}/v1/KR/latest.json`, 'utf8'));
  const j = await runCountry(JP, { out: b, now, io: io(XML, TABLE) });
  assert.deepEqual([get(j, '도쿄').temp_c, get(j, '도쿄').wind_ms, get(j, '도쿄').observed_at, get(j, '오사카').weather.code, get(j, '삿포로').wind_dir_deg], [6, 3.6, '2026-12-28T20:30:00+09:00', 'shower', null]);
  const down2 = await runAll({ out: b, countries: [{ ...JP, enabled: true, collect: async () => { throw new Error('고장'); } }, KR], now: T, io: io(XML, TABLE) });
  assert.equal(down2[1].status, 'ok');
});
const base = () => buildCountry(KR, { observations: parseXml(XML).rows, sources: [{ ok: true }], notes: [] }, null, T);
test('AI 문장: 숫자는 코드가 넣고, 틀린 문장은 버린다', async () => {
  const facts = buildFacts(base());
  const good = { nation: '전국이 대체로 맑거나 구름이 많습니다. 가장 추운 곳은 {cold}입니다.', regions: Object.fromEntries(Object.keys(facts.regions).map((r) => [r, '기온은 {hot}까지 올랐습니다.'])) };
  good.regions['제주'] = '지금 눈이 내리고 있습니다.'; good.regions['부산'] = '기온은 12도입니다.'; good.regions['서울'] = '내일은 더 춥겠습니다.';
  const s = await writeSummary(facts, ['철원'], { enabled: true, ask: async () => ({ data: good, usage: { input: 1, output: 1 } }) });
  assert.equal(s.written_by, 'ai+code'); assert.equal(s.rejected.length, 3); assert.match(s.nation, /철원 -6\.3℃/); assert.match(s.regions['강원'], /강릉 2℃/);
  for (const r of ['제주', '부산', '서울']) assert.doesNotMatch(s.regions[r], /내리고|12도|내일/);
  for (const t of ['영하권입니다.', '두 곳에서 흐립니다.', '한파주의보가 있습니다.', '{nope}입니다.', '태풍이 옵니다.', '천둥이 칩니다.', '']) assert.ok(checkText(t, facts.nation).length, t);
  assert.deepEqual(checkText('대체로 맑고 가장 포근한 곳은 {hot}입니다.', facts.nation), []);
});
test('AI가 고장 나거나 열쇠가 없어도 요약은 나온다', async () => {
  const facts = buildFacts(base());
  const a = await writeSummary(facts, [], { enabled: true, ask: async () => { throw new Error('529'); } }); assert.equal(a.written_by, 'code'); assert.equal(a.ai_error, '529'); assert.ok(a.nation);
  assert.equal((await writeSummary(facts, [], { enabled: false })).written_by, 'code');
});
test('같은 자료로 다시 돌면 AI를 또 부르지 않는다', async () => {
  const out = tmp(); let n = 0;
  const summary = { enabled: true, ask: async (f) => { n++; return { data: { nation: '가장 포근한 곳은 {hot}입니다.', regions: Object.fromEntries(Object.keys(f.regions).map((r) => [r, '기온은 {hot}입니다.'])) }, usage: {} }; } };
  for (const m of [0, 30]) await runCountry(KR, { out, now: T + m * 60000, io: io(XML, TABLE), summary });
  assert.equal(n, 1);
});
test('수집이 멈추면 웹 화면 쪽에서도 오래된 값으로 바뀐다', () => {
  const d = base(); assert.equal(get(refresh(d, T), '서울').status, 'fresh'); assert.equal(get(refresh(d, T + 3 * H), '서울').status, 'stale'); assert.equal(get(refresh(d, T + 9 * H), '서울').status, 'missing');
});
test('받기: 5xx는 다시 시도하고 4xx는 멈춘다', async () => {
  let n = 0; const r = (status) => ({ ok: status === 200, status, headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode('안녕').buffer });
  assert.equal(await getText('https://a.test/', { waitMs: 1, fetchImpl: async () => r(++n < 3 ? 503 : 200) }), '안녕'); assert.equal(n, 3);
  n = 0; await assert.rejects(getText('https://a.test/', { waitMs: 1, fetchImpl: async () => { n++; return r(403); } })); assert.equal(n, 1);
});
