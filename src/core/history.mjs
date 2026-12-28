// 지난 시각의 관측값을 정시마다 한 파일로 남긴다. 화면의 시간 막대가 읽는다. 잰 값만 쓰고, 빈 시각을 모델로 메우지 않는다.
import { mkdir, readdir, rm } from 'node:fs/promises';
import { buildCountry, SCHEMA } from './build.mjs';
import { assign, buildUnits } from './units.mjs';

const H = 3600000;
// 그 나라 시각으로 yyyymmddhh
export const hourKey = (ms, tz) => new Date(ms).toLocaleString('sv', { timeZone: tz, hourCycle: 'h23' }).slice(0, 13).replace(/\D/g, '');

export const isoAt = (ms, tz) => { const f = new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(ms).find((p) => p.type === 'timeZoneName').value.replace('GMT', '') || '+00:00'; return `${new Date(ms).toLocaleString('sv', { timeZone: tz }).replace(' ', 'T')}${f}`; };

export async function updateHistory(cfg, { dir, now, io, doc, units, shapes, readJson, save }) {
  const U = cfg.units, C = { keepHours: 72, fillHours: 24, perRun: 4, tries: 3, levels: U.levels.slice(0, -1).map((l) => l.id), ...U.history, ...(process.env.HISTORY_PER_RUN && { perRun: Number(process.env.HISTORY_PER_RUN) }) };
  const base = `${dir}/history`;
  await mkdir(base, { recursive: true });
  const old = (await readJson(`${base}/index.json`))?.files ?? [];
  const have = new Map(old.filter((f) => f.v === 3 && Date.parse(f.hour) > now - C.keepHours * H).map((f) => [Date.parse(f.hour), f]));
  const main = Date.parse(doc.observed_at ?? 0), top = Math.floor((now - 10 * 60000) / H) * H;
  const want = [];
  for (let i = 0; i < C.fillHours; i++) {
    const t = top - i * H, f = have.get(t);
    // 하늘 상태가 늦게 올라오므로, 방금 지난 정시는 하늘 상태까지 나온 뒤에 만든다(1시간 반이 지나면 없이라도 만든다)
    if (main < t && now - t < 1.5 * H) continue;
    if (!f || (f.partial && f.tries < C.tries)) want.push(t);
  }
  const notes = [];
  for (const t of want.slice(0, C.perRun)) {
    const got = await U.collectAt(io, t);
    const tries = (have.get(t)?.tries ?? 0) + 1;
    if (!got.observations.length) { notes.push(`${hourKey(t, cfg.timezone)} 못 받음`); continue; }
    const list = new Map(U.stations.map((s) => [s.id, s])); for (const s of got.stations ?? []) list.set(s.id, s);
    const st = buildCountry({ ...cfg, stations: [...list.values()] }, got, null, t);
    const info = new Map([...list.values()].map((s) => [`${cfg.code}-${s.id}`, s]));
    const sky = new Map(main === t ? doc.places.filter((p) => p.status !== 'missing' && p.weather.code !== 'unknown').map((p) => [p.id, p.weather]) : []);
    for (const p of st.places) { const s = info.get(p.id); for (const k of ['highland', 'offshore', 'caution', 'unit_hint', 'height_m']) if (s[k]) p[k] = s[k]; if (sky.has(p.id)) p.weather = { ...p.weather, ...sky.get(p.id) }; }
    const all = U.levels.map((l) => l.id), last = all.at(-1);
    const b = buildUnits({ units, levels: all, places: st.places, unitOf: assign(st.places, units[last], shapes) });
    const partial = got.sources.some((s) => !s.ok), hour = isoAt(t, cfg.timezone);
    const late = Math.max(...got.observations.map((o) => Math.round((Date.parse(o.observed_at) - t) / 60000)));
    await save(`${base}/${hourKey(t, cfg.timezone)}.json`, {
      schema: SCHEMA, country: cfg.code, observed_at: hour, ...(partial && { partial: true }), ...(late && { read_until_min: late }), attribution: cfg.attribution,
      units: C.levels.flatMap((l) => b.levels[l]).map((u) => ({ id: u.id, basis: u.basis, temp_c: u.temp_c, rain_day_mm: u.rain_day_mm, wind_ms: u.wind_ms, wind_dir_deg: u.wind_dir_deg, humidity_pct: u.humidity_pct, icon: u.weather.code === 'unknown' ? null : u.weather.icon })),
    });
    have.set(t, { v: 3, hour, file: `${hourKey(t, cfg.timezone)}.json`, ...(partial && { partial: true }), tries });
  }
  const files = [...have.entries()].sort((a, b) => a[0] - b[0]).map(([, f]) => f);
  await save(`${base}/index.json`, { schema: SCHEMA, country: cfg.code, hours: files.map((f) => f.hour), files, keep_hours: C.keepHours });
  const keep = new Set(['index.json', ...files.map((f) => f.file)]);
  for (const f of await readdir(base)) if (!keep.has(f)) await rm(`${base}/${f}`);
  return { hours: files.length, from: files[0]?.hour ?? null, to: files.at(-1)?.hour ?? null, waiting: Math.max(0, want.length - C.perRun), notes };
}
