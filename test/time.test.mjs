// 시간 막대용 자료: 지난 정시 관측과 앞으로의 예보
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import KR from '../src/countries/KR/index.mjs';
import { runCountry } from '../src/run.mjs';
import { fromWmo } from '../src/adapters/open-meteo.mjs';

const f = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const H = 3600000, NOW = Date.parse('2026-12-28T22:25:00+09:00');
const cfg = { ...KR, units: { ...KR.units, history: { keepHours: 72, fillHours: 24, perRun: 4 } } };
function world({ now = NOW, forecast = true, aws = true } = {}) {
  const asked = [];
  return { asked, waitMs: 0, getText: async (u) => {
    asked.push(u);
    if (u.includes('/XML/')) return f('kma-20261228-22.xml');
    if (u.includes('city-obs')) return f('kma-table-20261228-22.html');
    if (u.includes('open-meteo')) {
      if (!forecast) throw new Error('HTTP 503');
      const n = decodeURIComponent(u).match(/latitude=([^&]+)/)[1].split(',').length, t0 = Math.floor(now / H) * 3600;
      return JSON.stringify(Array.from({ length: n }, () => ({ hourly_units: { wind_speed_10m: 'm/s' }, hourly: { time: Array.from({ length: 48 }, (_, i) => t0 + i * 3600), temperature_2m: Array.from({ length: 48 }, (_, i) => (i === 3 ? 999 : i / 10)), precipitation: Array(48).fill(0.24), wind_speed_10m: Array(48).fill(2), weather_code: Array(48).fill(61) } })));
    }
    const c = u.match(/sidoCode=(\d\d)0{8}/)[1], tm = decodeURIComponent(u.match(/tm=([^&]+)/)[1]);
    if (!aws || (c !== '11' && c !== '51')) throw new Error('HTTP 503');
    return f(`aws-${c}-20261228-2220.html`).replace('2026.12.28 22:20', tm);
  } };
}
const tmp = () => mkdtempSync(`${tmpdir()}/wt-`);
test('지난 정시 파일: 네 시각씩 거꾸로 채우고, 정확히 그 시각 값만 쓴다', async () => {
  const out = tmp(), w = world(), d = await runCountry(cfg, { out, now: NOW, io: w }), D = `${out}/v1/KR/history`;
  assert.equal(d.detail.history.error, undefined);
  let ix = read(`${D}/index.json`);
  assert.deepEqual(ix.hours, ['19', '20', '21', '22'].map((h) => `2026-12-28T${h}:00:00+09:00`));
  assert.ok(w.asked.some((u) => u.includes(encodeURIComponent('2026.12.28 21:00'))));
  const h22 = read(`${D}/2026122822.json`), h21 = read(`${D}/2026122821.json`);
  assert.equal(h22.units.length, 272); assert.equal(h22.observed_at, '2026-12-28T22:00:00+09:00'); assert.equal(h22.partial, true);
  assert.equal(h22.units.find((u) => u.id === '11').icon, 'sun'); // 그 시각의 하늘 상태를 아는 때만
  assert.equal(h21.units.find((u) => u.id === '11').icon, null);
  assert.equal(h22.units.find((u) => u.id === '26110').basis, 'none'); assert.equal(h22.units.find((u) => u.id === '26110').temp_c, null); // 못 받은 부산은 비움
  await runCountry(cfg, { out, now: NOW + 5 * 60000, io: world() });
  ix = read(`${D}/index.json`); assert.ok(ix.hours.length >= 4); assert.ok(ix.files.every((x) => x.tries <= 3));
});
test('정시 쪽이 비어 있으면 바로 뒤 분의 값을 쓰고, 다 비면 일부라고 적는다', async () => {
  const out = tmp(), w = world(), g = w.getText, blank = (h) => h.replace(/(<td class="aws-table-col-default">)-?[\d.]+(<\/td>)/g, (m, a, b, i, all) => (/^\s*<td class="aws-table-col-default S/.test(all.slice(i + m.length)) ? m : `${a}-${b}`));
  w.getText = async (u) => { const h = await g(u); return u.includes('aws-obs') && (/%3A00&/.test(u) || (u.includes('2100') && u.includes('sidoCode=51'))) ? blank(h) : h; };
  const d = await runCountry(cfg, { out, now: NOW, io: w }), D = `${out}/v1/KR/history`;
  assert.equal(d.detail.history.error, undefined);
  const x = read(`${D}/2026122821.json`); assert.equal(x.observed_at, '2026-12-28T21:00:00+09:00'); assert.equal(x.read_until_min, 1); assert.equal(x.units.find((u) => u.id === '11').basis, 'measured');
});
test('72시간이 지난 파일은 지우고, 자정과 날짜가 맞다', async () => {
  const out = tmp(), D = `${out}/v1/KR/history`;
  await runCountry(cfg, { out, now: NOW, io: world() });
  await runCountry(cfg, { out, now: NOW + 74 * H, io: world({ now: NOW + 74 * H }) });
  const files = readdirSync(D).filter((x) => x !== 'index.json').sort(), ix = read(`${D}/index.json`);
  assert.deepEqual(files, ix.files.map((x) => x.file)); assert.ok(!files.includes('2026122822.json')); assert.deepEqual(files, ['19', '20', '21', '22'].map((h) => `20261231${h}.json`));
});
test('지난 시각을 못 받으면 파일을 만들지 않는다', async () => {
  const out = tmp(), d = await runCountry(cfg, { out, now: NOW, io: world({ aws: false }) });
  assert.equal(d.detail.history.hours, 0); assert.deepEqual(read(`${out}/v1/KR/history/index.json`).hours, []);
});
test('예보: 48시간, 272개 단위, 이상한 값은 비우고 3시간 안에는 다시 받지 않는다', async () => {
  const out = tmp(), a = world(); await runCountry(cfg, { out, now: NOW, io: a });
  const d = read(`${out}/v1/KR/forecast.json`);
  assert.equal(d.hours.length, 48); assert.equal(d.hours[0], '2026-12-28T22:00:00+09:00'); assert.equal(d.hours[2], '2026-12-29T00:00:00+09:00');
  assert.equal(Object.keys(d.units).length, 272); assert.equal(d.basis, 'forecast'); assert.equal(d.source.license, 'CC BY 4.0');
  for (const id of ['11', '11110', '5013' + '0']) { assert.equal(d.units[id].t.length, 48); assert.equal(d.units[id].t[3], null); assert.equal(d.units[id].t[5], 0.5); assert.equal(d.units[id].i[0], 'rain'); assert.equal(d.units[id].r[0], 0.2); }
  assert.ok(d.check.compared > 10);
  const b = world(); await runCountry(cfg, { out, now: NOW + H, io: b }); assert.ok(!b.asked.some((u) => u.includes('open-meteo')));
  // 예보가 끊겨도 지난 예보가 남고 지금 값은 그대로 저장된다
  const e = await runCountry(cfg, { out, now: NOW + 4 * H, io: world({ now: NOW + 4 * H, forecast: false }) });
  assert.match(e.detail.forecast.error, /503/); assert.equal(read(`${out}/v1/KR/forecast.json`).fetched_at, d.fetched_at);
});
test('날씨 번호를 분류로 바꾼다', () => {
  assert.deepEqual([0, 2, 3, 45, 53, 57, 63, 67, 75, 81, 86, 95, null].map(fromWmo), ['clear', 'partly', 'overcast', 'fog', 'rain', 'sleet', 'rain', 'sleet', 'snow', 'shower', 'snow', 'thunder', 'unknown']);
});
