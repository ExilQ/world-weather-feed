// 나라 설정에 units가 있으면 관측소 전체와 단위별 값을 만들어 저장한다.
import { cp, mkdir, readFile } from 'node:fs/promises';
import { buildCountry, SCHEMA } from './build.mjs';
import { assign, buildUnits, BASIS } from './units.mjs';
import { updateHistory } from './history.mjs';
import { updateForecast } from './forecast.mjs';

const j = async (dir, p) => JSON.parse(await readFile(new URL(p, dir), 'utf8'));
let cache = new Map();
async function loadUnits(cfg) {
  if (cache.has(cfg.code)) return cache.get(cfg.code);
  const u = cfg.units, dir = u.dir, last = u.levels.at(-1);
  const units = await j(dir, 'units.json');
  const keys = last.split_by ? units[last.split_by].map((x) => x.id) : [null];
  const shapes = new Map();
  for (const k of keys) for (const f of (await j(dir, last.shapes.replace(`{${last.split_by}}`, k))).features) shapes.set(f.id, f.geometry);
  const v = { units, shapes };
  cache.set(cfg.code, v);
  return v;
}
const EXTRA = ['height_m', 'kind', 'address', 'highland', 'offshore', 'caution'];

export async function runUnits(cfg, { dir, now, io, doc, readJson, save }) {
  const U = cfg.units, { units, shapes } = await loadUnits(cfg);
  const got = await U.collect(io, now);
  // 저장해 둔 목록에만 있는 곳은 빼지 않는다(값이 없으면 '없음'으로 보인다)
  const list = new Map((got.stations ? [] : U.stations).map((s) => [s.id, s]));
  for (const s of got.stations ?? []) list.set(s.id, s);
  const have = new Set(got.observations.filter((o) => o.temp_c != null).map((o) => o.station));
  const main = new Map(doc.places.map((p) => [p.id, p]));
  // 촘촘한 표가 빠진 곳은 전국 자료의 같은 관측소 값으로 메운다. 원래 시각과 출처를 그대로 둔다.
  const observations = got.observations.filter((o) => list.has(o.station));
  for (const s of list.values()) {
    const p = main.get(`${cfg.code}-${s.id}`);
    if (have.has(s.id) || !p || p.status === 'missing' || p.temp_c == null) continue;
    const i = observations.findIndex((o) => o.station === s.id);
    if (i >= 0) observations.splice(i, 1);
    observations.push({ station: s.id, observed_at: p.observed_at, sources: p.sources, ...Object.fromEntries(['temp_c', 'feels_like_c', 'humidity_pct', 'wind_ms', 'wind_dir_deg', 'rain_day_mm', 'snow_depth_cm', 'pressure_hpa', 'visibility_km'].map((k) => [k, p[k]])) });
  }
  const prev = await readJson(`${dir}/stations.json`);
  const st = buildCountry({ ...cfg, stations: [...list.values()] }, { ...got, observations }, prev, now);
  const before = new Map((prev?.places ?? []).map((p) => [p.id, p]));
  const byId = new Map([...list.values()].map((s) => [`${cfg.code}-${s.id}`, s]));
  const day = (t) => new Date(t).toLocaleDateString('sv', { timeZone: cfg.timezone });
  for (const p of st.places) {
    const s = byId.get(p.id), m = main.get(p.id), b = before.get(p.id);
    for (const k of EXTRA) if (s[k]) p[k] = s[k];
    if (m && m.status !== 'missing' && m.weather.code !== 'unknown') { p.weather = m.weather; p.weather_observed_at = m.observed_at; p.weather_status = m.status; for (const k of ['snow_depth_cm', 'pressure_hpa', 'visibility_km']) p[k] ??= m[k]; }
    // 지난 수집 뒤로 새로 내린 양. 같은 날이고 3시간 안일 때만 계산한다.
    if (b?.observed_at && p.status === 'fresh' && p.temp_c != null && b.temp_c != null && Date.parse(p.observed_at) > Date.parse(b.observed_at)) {
      const min = Math.round((Date.parse(p.observed_at) - Date.parse(b.observed_at)) / 60000), d = (p.rain_day_mm ?? 0) - (b.rain_day_mm ?? 0);
      if (min <= 180 && day(p.observed_at) === day(b.observed_at) && d >= 0) { p.rain_recent_mm = Math.round(d * 10) / 10; p.rain_recent_min = min; }
    }
  }
  const last = U.levels.at(-1).id;
  for (const p of st.places) p.unit_hint = byId.get(p.id).unit_hint;
  const unitOf = assign(st.places, units[last], shapes);
  for (const p of st.places) delete p.unit_hint, p.unit = unitOf.get(p.id) ?? null;
  const ids = U.levels.map((l) => l.id);
  const built = buildUnits({ units, levels: ids, places: st.places, unitOf });
  const head = { schema: SCHEMA, country: cfg.code, generated_at: st.generated_at, observed_at: st.observed_at, fresh_until: st.fresh_until, stale_after: st.stale_after, hide_after: st.hide_after, attribution: cfg.attribution };
  const levels = [];
  for (const l of U.levels) {
    const all = built.levels[l.id];
    const put = async (path, list) => { await mkdir(`${dir}/${path}`.replace(/\/[^/]+$/, ''), { recursive: true }); await save(`${dir}/${path}`, { ...head, level: l.id, units: list }); };
    if (l.split_by) for (const p of units[l.split_by]) await put(l.values.replace(`{${l.split_by}}`, p.id), all.filter((u) => u.id.slice(0, l.split_len) === p.id));
    else await put(l.values, all);
    levels.push({ ...l, units: all.length, basis: Object.fromEntries(Object.keys(BASIS).map((b) => [b, all.filter((u) => u.basis === b).length])) });
  }
  await cp(new URL('shapes', U.dir), `${dir}/shapes`, { recursive: true });
  await cp(new URL('old-codes.json', U.dir), `${dir}/old-codes.json`).catch(() => {});
  await save(`${dir}/stations.json`, st);
  // 지난 시각과 예보는 덤이다. 실패해도 지금 값은 이미 저장됐고, 지난번 파일이 그대로 남는다.
  const extra = {};
  const step = async (k, f) => { try { extra[k] = await f(); } catch (e) { extra[k] = { error: String(e.message).slice(0, 200) }; } };
  if (U.collectAt) await step('history', () => updateHistory(cfg, { dir, now, io, doc, units, shapes, readJson, save }));
  if (U.forecast) await step('forecast', () => updateForecast(cfg, { dir, now, io, units, places: st.places, observed: built.levels[U.forecast.level], readJson, save }));
  await save(`${dir}/levels.json`, { ...head, ...(U.collectAt && { history: 'history/index.json' }), ...(U.forecast && { forecast: 'forecast.json' }), basis: BASIS, levels: [...levels, { ...U.places, units: st.places.length }], coverage: st.coverage, shapes_attribution: U.attribution, old_codes: 'old-codes.json' });
  return { ...extra, levels, coverage: st.coverage, observed_at: st.observed_at, problems: st.problems, collected: st.collected };
}
