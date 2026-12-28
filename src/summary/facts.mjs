// 요약에 쓸 사실만 코드로 계산한다. AI는 이 표 밖의 것을 볼 수 없다.
const usable = (p) => (p.status === 'fresh' || p.status === 'late') && p.temp_c != null;
function facts(places) {
  const a = places.filter(usable);
  if (!a.length) return null;
  const by = (k, f) => a.filter((p) => p[k] != null && !p.suspect).reduce((m, p) => (m == null || f(p[k], m[k]) ? p : m), null);
  const cold = by('temp_c', (x, y) => x < y), hot = by('temp_c', (x, y) => x > y), wind = by('wind_ms', (x, y) => x > y);
  const wet = by('rain_day_mm', (x, y) => x > y), snow = by('snow_depth_cm', (x, y) => x > y);
  const count = {};
  for (const p of a) if (p.weather.code !== 'unknown') count[p.weather.code] = (count[p.weather.code] ?? 0) + 1;
  const kinds = Object.entries(count).sort((x, y) => y[1] - x[1]);
  return {
    places: a.length, main: kinds[0]?.[0] ?? null, second: kinds[1]?.[0] ?? null, kinds: Object.fromEntries(kinds),
    cold: cold && { name: cold.name, v: cold.temp_c }, hot: hot && { name: hot.name, v: hot.temp_c },
    wind: wind?.wind_ms >= 5 ? { name: wind.name, v: wind.wind_ms } : null,
    rain: wet?.rain_day_mm >= 1 ? { name: wet.name, v: wet.rain_day_mm } : null,
    snow: snow?.snow_depth_cm > 0 ? { name: snow.name, v: snow.snow_depth_cm } : null,
  };
}
export function buildFacts(doc) {
  const regions = [...new Set(doc.places.map((p) => p.region))];
  return { nation: facts(doc.places), regions: Object.fromEntries(regions.map((r) => [r, facts(doc.places.filter((p) => p.region === r))]).filter(([, f]) => f)) };
}
// {hot} 같은 자리표시를 실제 값으로 바꾼다. 숫자와 지점 이름은 언제나 여기서만 들어간다.
export const tokens = (f) => ({
  ...(f.hot && { hot: `${f.hot.name} ${f.hot.v}℃` }), ...(f.cold && { cold: `${f.cold.name} ${f.cold.v}℃` }),
  ...(f.wind && { wind: `${f.wind.name} 초속 ${f.wind.v}m` }), ...(f.rain && { rain: `${f.rain.name} ${f.rain.v}mm` }), ...(f.snow && { snow: `${f.snow.name} ${f.snow.v}cm` }),
});
export const fill = (text, f) => { const t = tokens(f); return text.replace(/\{(\w+)\}/g, (_, k) => { if (!(k in t)) throw new Error(`없는 자리표시 {${k}}`); return t[k]; }); };
