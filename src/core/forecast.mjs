// 앞으로의 시간별 예보. 관측과 섞이지 않게 따로 저장한다. 가장 작은 예보 단위(시·군·구)만 받고 위 단위는 그 가운데 값으로 만든다.
import { SCHEMA } from './build.mjs';
import { WEATHER } from './weather.mjs';
import { km } from './units.mjs';
const H = 3600000;
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const median = (v) => { const s = v.filter((x) => x != null).sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const most = (v) => { const m = new Map(); for (const x of v) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown'; };
const iso = (ms, tz) => { const f = new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(ms).find((p) => p.type === 'timeZoneName').value.replace('GMT', '') || '+00:00'; return `${new Date(ms).toLocaleString('sv', { timeZone: tz }).replace(' ', 'T')}${f}`; };

export async function updateForecast(cfg, { dir, now, io, units, places, observed, readJson, save }) {
  const F = cfg.units.forecast, path = `${dir}/forecast.json`, prev = await readJson(path);
  // 3시간에 한 번만 새로 받는다
  if (prev && now - Date.parse(prev.fetched_at) < F.everyHours * H - 10 * 60000) return { reused: true, fetched_at: prev.fetched_at, units: Object.keys(prev.units).length, check: prev.check };
  const fine = units[F.level], low = places.filter((p) => !p.highland && !p.offshore && !p.caution && p.unit);
  const points = fine.map((u) => {
    // 구역 한가운데가 산일 수 있어, 구역 안 관측소 가운데 중심에 가장 가까운 곳의 자리를 쓴다
    const s = low.filter((p) => p.unit.startsWith(u.id)).map((p) => [km(u, p), p]).sort((a, b) => a[0] - b[0])[0]?.[1] ?? u;
    return { id: u.id, lat: s.lat, lon: s.lon };
  });
  const got = await F.fetch(points, { hours: F.hours, timezone: cfg.timezone, io });
  if (Math.abs(got.times[0] - now) > 2 * H) throw new Error('예보 시작 시각이 지금과 다름');
  const lim = cfg.limits?.temp_c ?? [-90, 60], out = {};
  const pack = (d) => ({ t: d.t.map((v) => (v != null && v >= lim[0] && v <= lim[1] ? r1(v) : null)), r: d.r.map((v) => (v != null && v >= 0 && v < 300 ? r1(v) : null)), w: d.w.map((v) => (v != null && v >= 0 && v < 90 ? r1(v) : null)), i: d.c.map((c) => (c === 'unknown' ? null : WEATHER[c].icon)) });
  for (const p of units[F.parent]) {
    const kids = fine.filter((u) => u.parent === p.id).map((u) => got.points.get(u.id)).filter(Boolean);
    if (kids.length) out[p.id] = pack(Object.fromEntries(['t', 'r', 'w', 'c'].map((k) => [k, got.times.map((_, i) => (k === 'c' ? most : median)(kids.map((d) => d[k][i])))])));
  }
  for (const u of fine) if (got.points.has(u.id)) out[u.id] = pack(got.points.get(u.id));
  // 지금 시각의 예보와 관측을 견줘 얼마나 맞는지 함께 적는다
  const e = observed.filter((u) => u.basis === 'measured' && u.status === 'fresh' && out[u.id]?.t[0] != null).map((u) => out[u.id].t[0] - u.temp_c);
  const check = e.length ? { compared: e.length, mean_abs_error_c: r1(e.reduce((s, x) => s + Math.abs(x), 0) / e.length), bias_c: r1(e.reduce((s, x) => s + x, 0) / e.length) } : null;
  await save(path, { schema: SCHEMA, country: cfg.code, basis: 'forecast', issued_at: null, fetched_at: new Date(now).toISOString(), source: F.source, hours: got.times.map((t) => iso(t, cfg.timezone)), keys: { t: '기온 ℃', r: '그 시각까지 1시간 강수 mm', w: '풍속 m/s', i: '날씨 아이콘' }, check, units: out });
  return { fetched_at: new Date(now).toISOString(), units: Object.keys(out).length, check };
}
