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
