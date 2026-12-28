// 웹에서 쓰는 도우미. 수집이 멈춰도 화면이 옛 값을 새 값처럼 보여 주지 않도록, 지금 시각으로 다시 판단한다.
export async function loadCountry(base, code, { now = Date.now(), fetchImpl = fetch } = {}) {
  const r = await fetchImpl(`${base}/v1/${code}/latest.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`날씨 파일을 못 받음 (${r.status})`);
  return refresh(await r.json(), now);
}
export function refresh(doc, now = Date.now()) {
  if (!doc.observed_at) return doc;
  const base = Date.parse(doc.observed_at);
  const lim = ['fresh_until', 'stale_after', 'hide_after'].map((k) => Date.parse(doc[k]) - base);
  const places = doc.places.map((p) => {
    if (!p.observed_at) return p;
    const age = now - Date.parse(p.observed_at);
    const status = p.status === 'missing' ? 'missing' : age <= lim[0] ? 'fresh' : age <= lim[1] ? 'late' : age <= lim[2] ? 'stale' : 'missing';
    return { ...p, status };
  });
  return { ...doc, places };
}
// ---- 확대할수록 잘게: 단계 목록 → 지금 확대 정도에 맞는 단계 → 그 단계의 값과 경계 ----
const getJson = async (url, fetchImpl) => { const r = await fetchImpl(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(`날씨 파일을 못 받음 (${r.status})`); return r.json(); };
export const loadLevels = (base, code, { fetchImpl = fetch } = {}) => getJson(`${base}/v1/${code}/levels.json`, fetchImpl);
// 관측소 점(levels.json의 'station')은 지역 위에 겹쳐 그리는 것이라 여기서는 고르지 않는다.
export const levelForZoom = (doc, zoom) => { const a = doc.levels.filter((l) => l.id !== 'station'); return a.findLast((l) => zoom >= l.zoom[0]) ?? a[0]; };
const fill = (path, parent) => path.replace(/\{\w+\}/, String(parent ?? '').slice(0, 2));
// 읍·면·동은 시·도별 파일이라 parent(시·도나 시·군·구 코드)가 필요하다.
export const loadShapes = (base, code, level, { parent, fetchImpl = fetch } = {}) => getJson(`${base}/v1/${code}/${fill(level.shapes, parent)}`, fetchImpl);
export async function loadUnits(base, code, level, { parent, now = Date.now(), fetchImpl = fetch } = {}) {
  const doc = await getJson(`${base}/v1/${code}/${fill(level.values, parent)}`, fetchImpl);
  if (!doc.observed_at) return doc;
  const t0 = Date.parse(doc.observed_at), lim = ['fresh_until', 'stale_after', 'hide_after'].map((k) => Date.parse(doc[k]) - t0);
  const age = (t) => { const a = now - Date.parse(t); return a <= lim[0] ? 'fresh' : a <= lim[1] ? 'late' : a <= lim[2] ? 'stale' : 'missing'; };
  return { ...doc, units: doc.units.map((u) => (u.observed_at && u.status !== 'missing' ? { ...u, status: age(u.observed_at) } : u)) };
}
