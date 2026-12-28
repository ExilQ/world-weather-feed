// 확대할수록 잘게 보이는 지역 단위(예: 시·도 > 시·군·구 > 읍·면·동 > 관측소)의 값을 관측소 값에서 만든다. 나라에 상관없이 쓴다.
// 값마다 어떻게 얻었는지 basis로 밝힌다: measured(그 안에서 잰 값) / estimated(가까운 관측소로 어림) / forecast(예보) / none(없음)
import { tempColor, WEATHER, NO_DATA_COLOR } from './weather.mjs';

export const BASIS = {
  measured: '이 지역 안의 관측소에서 잰 값',
  estimated: '지역 안에 관측소가 없어 가까운 관측소 값으로 어림한 값',
  forecast: '예보 값',
  none: '값 없음',
};
const RANK = ['fresh', 'late', 'stale', 'missing'];
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
export const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
const median = (v) => { const s = [...v].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// 점이 어느 지역 안인지. 구멍은 짝수·홀수 규칙으로 처리된다.
const inRing = (x, y, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
export const contains = (g, lon, lat) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some((poly) => poly.reduce((c, ring) => (inRing(lon, lat, ring) ? !c : c), false));
export function locate(units, shapes, lat, lon) {
  for (const u of units) {
    const [w, s, e, n] = u.bbox;
    if (lon < w - 0.002 || lon > e + 0.002 || lat < s - 0.002 || lat > n + 0.002) continue;
    if (shapes.has(u.id) && contains(shapes.get(u.id), lon, lat)) return u.id;
  }
  return null;
}
// 관측소마다 가장 작은 단위를 붙인다. 작은 섬처럼 단순화한 경계에서 빠진 곳은 주소(unit_hint: 상위 단위와 이름)로 찾는다.
export function assign(stations, units, shapes, { maxKm = 40 } = {}) {
  const out = new Map();
  for (const s of stations) {
    let id = locate(units, shapes, s.lat, s.lon);
    if (!id && !s.offshore) {
      const h = s.unit_hint, named = h?.name ? units.filter((u) => u.name === h.name) : [];
      const exact = near(s, named.filter((u) => u.parent === h.parent), 1)[0] ?? near(s, named.filter((u) => u.parent.slice(0, 2) === h.parent.slice(0, 2)), 1)[0];
      const c = near(s, h ? units.filter((u) => u.parent === h.parent) : [], 1)[0];
      if (exact) id = exact[1].id; else if (c && c[0] <= maxKm) id = c[1].id;
    }
    if (id) out.set(s.id, id);
  }
  return out;
}

const EMPTY = { temp_c: null, temp_min_c: null, temp_max_c: null, feels_like_c: null, humidity_pct: null, wind_ms: null, wind_dir_deg: null, wind_dir: null, rain_day_mm: null };
const newest = (a) => a.reduce((x, p) => (!x || Date.parse(p.observed_at) > Date.parse(x) ? p.observed_at : x), null);
const worst = (a) => RANK[Math.max(...a.map((p) => RANK.indexOf(p.status)))];
const oldest = (a) => a.reduce((x, p) => (!x || Date.parse(p.observed_at) < Date.parse(x) ? p.observed_at : x), null);
const near = (u, list, k) => list.map((p) => [km(u, p), p]).sort((a, b) => a[0] - b[0]).slice(0, k);
function idw(pairs, key) {
  let w = 0, t = 0;
  for (const [d, p] of pairs) { if (p[key] == null) continue; const a = 1 / Math.max(d, 0.5) ** 2; w += a; t += a * p[key]; }
  return w ? t / w : null;
}
function fromStations(list) {
  const med = (k) => r1(median(list.map((p) => p[k]).filter((v) => v != null)));
  const t = list.map((p) => p.temp_c).filter((v) => v != null);
  const rain = list.map((p) => p.rain_day_mm).filter((v) => v != null);
  const wind = [...list].filter((p) => p.wind_ms != null).sort((a, b) => a.wind_ms - b.wind_ms)[Math.floor((list.filter((p) => p.wind_ms != null).length - 1) / 2)];
  return { temp_c: med('temp_c'), temp_min_c: t.length ? Math.min(...t) : null, temp_max_c: t.length ? Math.max(...t) : null, feels_like_c: med('feels_like_c'), humidity_pct: med('humidity_pct'), wind_ms: wind?.wind_ms ?? null, wind_dir_deg: wind?.wind_dir_deg ?? null, wind_dir: wind ? wind.wind_dir : null, rain_day_mm: rain.length ? Math.max(...rain) : null };
}

// places: 관측소(값·상태·highland·offshore 포함), unitOf: 관측소 id → 가장 작은 단위 id, sky: 하늘 상태를 아는 관측소들
export function buildUnits({ units, levels, places, unitOf, neighbors = 5, maxKm = 40, skyMaxKm = 60 }) {
  const live = places.filter((p) => p.status !== 'missing' && p.temp_c != null);
  const plain = (p) => !p.highland && !p.offshore && !p.caution; // 산지·바다·주의 관측소는 지역 값에 섞지 않는다
  const base = live.filter(plain);
  const sky = places.filter((p) => p.status !== 'missing' && p.weather.code !== 'unknown');
  const parentOf = new Map(levels.flatMap((l) => units[l].map((u) => [u.id, u.parent])));
  const inside = new Map();
  for (const p of live) for (let id = unitOf.get(p.id); id; id = parentOf.get(id)) (inside.get(id) ?? inside.set(id, []).get(id)).push(p);
  const out = {};
  for (const lv of levels) out[lv] = units[lv].map((u) => {
    const own = inside.get(u.id) ?? [];
    // 같은 지역이라도 가장 낮은 관측소보다 300m 넘게 높은 곳은 뺀다. 산지 관측소뿐인 고원 마을(대관령면 등)은 그 가운데 낮은 곳을 쓴다.
    const near0 = (list, gap) => { const h = Math.min(...list.map((p) => p.height_m ?? 0)); return list.filter((p) => (p.height_m ?? 0) <= h + gap); };
    const plains = own.filter(plain), hills = own.filter((p) => p.highland && !p.offshore && !p.caution && (p.height_m ?? 0) < 900);
    const low = plains.length ? near0(plains, 300) : hills.length ? near0(hills, 200) : [];
    let v = EMPTY, basis = 'none', used = [];
    if (low.length) { v = fromStations(low); basis = 'measured'; used = low; }
    else {
      const c = near(u, base, neighbors).filter(([d]) => d <= maxKm);
      if (c.length) {
        const f = (c.find(([, p]) => p.wind_ms != null) ?? c[0])[1];
        v = { ...EMPTY, temp_c: r1(idw(c, 'temp_c')), feels_like_c: r1(idw(c, 'feels_like_c')), humidity_pct: r1(idw(c, 'humidity_pct')), wind_ms: f.wind_ms, wind_dir_deg: f.wind_dir_deg, wind_dir: f.wind_dir, rain_day_mm: c[0][1].rain_day_mm };
        basis = 'estimated'; used = c.map(([, p]) => p);
      } else if (own.length) { v = fromStations(own); basis = 'measured'; used = own; }
    }
    const s = near(u, sky, 1)[0];
    const hasSky = s && s[0] <= skyMaxKm;
    const code = hasSky ? s[1].weather.code : 'unknown';
    const skyIn = hasSky && own.includes(s[1]);
    return {
      id: u.id, name: u.name, ...(u.full_name && { full_name: u.full_name }), ...(u.parent && { parent: u.parent }), lat: u.lat, lon: u.lon, bbox: u.bbox,
      basis, status: used.length ? worst(used) : 'missing', observed_at: used.length ? oldest(used) : null,
      station_count: own.length, stations: used.slice(0, neighbors).map((p) => p.id), ...(basis === 'estimated' && { nearest_km: r1(km(u, used[0])) }),
      ...v, temp_color: tempColor(v.temp_c),
      weather: { code, label: WEATHER[code].ko, color: code === 'unknown' ? NO_DATA_COLOR : WEATHER[code].color, icon: WEATHER[code].icon, basis: !hasSky ? 'none' : skyIn ? 'measured' : 'estimated', ...(hasSky && { from: s[1].name, km: r1(s[0]), observed_at: s[1].weather_observed_at ?? s[1].observed_at, status: s[1].weather_status ?? s[1].status }) },
    };
  });
  return { levels: out, observed_at: newest(live) };
}
