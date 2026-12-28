// 어댑터가 준 관측값을 검사하고, 지난 결과와 합쳐 공통 형식으로 만든다.
// 원칙: 없는 값은 null. 추정하거나 채워 넣지 않는다. 지난 값을 쓰면 원래 관측 시각과 함께 오래된 값이라고 표시한다.
import { WEATHER, tempColor, dirToText } from './weather.mjs';

export const SCHEMA = '1.0';
export const FRESHNESS = { fresh_min: 100, late_min: 180, drop_min: 360 };
export const freshness = (observedAt, now, f = FRESHNESS) => {
  if (!observedAt) return 'missing';
  const m = (now - Date.parse(observedAt)) / 60000;
  return m <= f.fresh_min ? 'fresh' : m <= f.late_min ? 'late' : m <= f.drop_min ? 'stale' : 'missing';
};

const LIMITS = {
  temp_c: [-90, 60], feels_like_c: [-110, 75], humidity_pct: [0, 100], wind_ms: [0, 110],
  rain_day_mm: [0, 1900], snow_depth_cm: [0, 1200], pressure_hpa: [860, 1090], visibility_km: [0, 200],
};
const VALUES = Object.keys(LIMITS);
const EMPTY = Object.fromEntries(VALUES.map((k) => [k, null]));

export function checkObservation(raw, limits = {}, prev) {
  const problems = [];
  const o = { ...EMPTY, wind_dir_deg: null, weather_code: 'unknown', weather_source_text: null, ...raw };
  for (const k of VALUES) {
    const v = o[k];
    if (v == null) { o[k] = null; continue; }
    const [lo, hi] = limits[k] ?? LIMITS[k];
    if (!Number.isFinite(v) || v < lo || v > hi) { problems.push(`${k}=${v} 범위 밖이라 버림`); o[k] = null; }
  }
  if (!WEATHER[o.weather_code]) { problems.push(`모르는 날씨 분류 ${o.weather_code}`); o.weather_code = 'unknown'; }
  const suspect = [];
  if (prev?.temp_c != null && o.temp_c != null) {
    const h = (Date.parse(o.observed_at) - Date.parse(prev.observed_at)) / 3600000;
    if (h > 0 && h <= 3 && Math.abs(o.temp_c - prev.temp_c) > 10 * h) suspect.push(`기온이 ${h}시간에 ${prev.temp_c}→${o.temp_c}`);
  }
  return { o, problems, suspect };
}

function toPlace(st, o, status, suspect) {
  const gone = status === 'missing';
  const v = gone ? { ...EMPTY, wind_dir_deg: null, weather_code: 'unknown', weather_source_text: null } : o;
  const w = WEATHER[v.weather_code];
  return {
    id: st.pid, name: st.name, ...(st.name_en && { name_en: st.name_en }), region: st.region, lat: st.lat, lon: st.lon,
    status, observed_at: o?.observed_at ?? null,
    weather: { code: v.weather_code, label: w.ko, source_text: v.weather_source_text, color: w.color, icon: w.icon },
    temp_c: v.temp_c, temp_color: tempColor(v.temp_c), feels_like_c: v.feels_like_c, humidity_pct: v.humidity_pct,
    wind_ms: v.wind_ms, wind_dir_deg: v.wind_dir_deg, wind_dir: v.wind_ms != null && v.wind_ms < 0.5 && v.wind_dir_deg == null ? '정온' : dirToText(v.wind_dir_deg),
    rain_day_mm: v.rain_day_mm, snow_depth_cm: v.snow_depth_cm, pressure_hpa: v.pressure_hpa, visibility_km: v.visibility_km,
    sources: gone ? [] : (o.sources ?? []), ...(suspect?.length && !gone && { suspect }),
  };
}
const fromPlace = (p) => p && p.observed_at && p.status !== 'missing' ? {
  observed_at: p.observed_at, weather_code: p.weather.code, weather_source_text: p.weather.source_text, wind_dir_deg: p.wind_dir_deg,
  sources: p.sources, ...Object.fromEntries(VALUES.map((k) => [k, p[k]])),
} : null;

// got: { observations: [{station, observed_at, ...}], sources: [{id, ok, error?, observed_at?}], notes: [] } | null
export function buildCountry(cfg, got, prevDoc, now = Date.now()) {
  const prev = new Map((prevDoc?.places ?? []).map((p) => [p.id, p]));
  const byStation = new Map();
  const problems = [...(got?.notes ?? [])];
  const known = new Set(cfg.stations.map((s) => s.id));
  for (const r of got?.observations ?? []) {
    if (!known.has(r.station)) { problems.push(`좌표를 모르는 새 지점 ${r.station}(${r.name ?? '?'})은 뺌`); continue; }
    if (byStation.has(r.station)) { problems.push(`지점 ${r.station}이 두 번 나와 첫 값만 씀`); continue; }
    if (!(Date.parse(r.observed_at) <= now + 10 * 60000)) { problems.push(`지점 ${r.station} 관측 시각이 이상해 뺌: ${r.observed_at}`); continue; }
    byStation.set(r.station, r);
  }
  const places = cfg.stations.map((s) => {
    const st = { ...s, pid: `${cfg.code}-${s.id}` };
    const old = fromPlace(prev.get(st.pid));
    const raw = byStation.get(s.id);
    if (raw && !(old && Date.parse(raw.observed_at) < Date.parse(old.observed_at))) {
      const c = checkObservation(raw, cfg.limits, old);
      problems.push(...c.problems.map((p) => `${s.name}: ${p}`));
      // 값이 하나도 없으면 관측으로 치지 않는다
      if (VALUES.some((k) => c.o[k] != null) || c.o.weather_code !== 'unknown')
        return toPlace(st, c.o, freshness(c.o.observed_at, now, cfg.freshness), c.suspect);
    }
    return old ? toPlace(st, old, freshness(old.observed_at, now, cfg.freshness)) : toPlace(st, null, 'missing');
  });
  const count = (s) => places.filter((p) => p.status === s).length;
  const n = { total: places.length, fresh: count('fresh'), late: count('late'), stale: count('stale'), missing: count('missing') };
  const live = places.filter((p) => p.status !== 'missing');
  const newest = live.reduce((a, p) => (!a || Date.parse(p.observed_at) > Date.parse(a) ? p.observed_at : a), null);
  const f = cfg.freshness ?? FRESHNESS;
  const until = (m) => (newest ? new Date(Date.parse(newest) + m * 60000).toISOString() : null);
  const okSources = (got?.sources ?? []).filter((s) => s.ok).length;
  return {
    schema: SCHEMA, country: cfg.code, name: cfg.name, timezone: cfg.timezone,
    status: n.fresh >= n.total * 0.9 ? 'ok' : n.fresh ? 'partial' : live.length ? 'old' : 'no_data',
    observed_at: newest, generated_at: new Date(now).toISOString(),
    fresh_until: until(f.fresh_min), stale_after: until(f.late_min), hide_after: until(f.drop_min),
    coverage: n, sources: got?.sources ?? [], attribution: cfg.attribution,
    units: { temp_c: '℃', feels_like_c: '℃', humidity_pct: '%', wind_ms: 'm/s', wind_dir_deg: '바람이 불어오는 방향(북=0)', rain_day_mm: cfg.rainNote ?? '오늘 0시부터 내린 양(mm)', snow_depth_cm: 'cm', pressure_hpa: '해면기압 hPa', visibility_km: 'km' },
    collected: okSources > 0, problems: problems.slice(0, 50), places,
  };
}
export const toGeoJSON = (doc) => ({
  type: 'FeatureCollection',
  country: doc.country, observed_at: doc.observed_at, fresh_until: doc.fresh_until, stale_after: doc.stale_after, hide_after: doc.hide_after, attribution: doc.attribution,
  features: doc.places.map(({ lat, lon, ...p }) => ({ type: 'Feature', id: p.id, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: p })),
});
