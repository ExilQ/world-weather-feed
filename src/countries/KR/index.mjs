// 대한민국. 1) 기상청 현재날씨 XML(하늘 상태·기온·강수·적설) 2) 도시별관측 표(습도·바람·체감·기압·시정)
import { readFileSync } from 'node:fs';
import { getText } from '../../core/fetch.mjs';
import { dirFromText } from '../../core/weather.mjs';
import { collectAws, collectAt, SAVED_STATIONS } from './aws.mjs';
import { openMeteo, SOURCE as OPEN_METEO } from '../../adapters/open-meteo.mjs';

const XML = 'https://www.kma.go.kr/XML/weather/sfc_web_map.xml';
const TABLE = 'https://www.weather.go.kr/w/weather/land/city-obs.do';
const num = (s) => { const t = String(s ?? '').trim(); return /^-?\d+(\.\d+)?$/.test(t) && !/^-9\d(\.\d)?$|^-999/.test(t) ? Number(t) : null; };
const kst = (y, mo, d, h) => {
  const p = (x) => String(x).padStart(2, '0');
  // 24시로 적히는 경우 다음 날 0시로
  const t = new Date(Date.UTC(+y, +mo - 1, +d, +h));
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:00:00+09:00`;
};
const ICON = { '01': 'clear', '02': 'partly', '03': 'partly', '04': 'overcast', '07': 'shower', '08': 'rain', '11': 'snow', '12': 'sleet', '13': 'sleet', '14': 'thunder', '15': 'fog', '16': 'dust', '17': 'fog', '18': 'fog', '20': 'rain', '21': 'snow', '22': 'sleet', '23': 'sleet' };
// 글자가 있으면 글자를 먼저 믿는다. 아이콘 번호표는 공식 문서를 찾지 못했다.
export function classify(desc, icon) {
  const d = (desc ?? '').replace(/\s/g, '');
  if (d && d !== '-') {
    if (/천둥|번개|뇌우|뇌전/.test(d)) return 'thunder';
    if (/진눈깨비|비.*눈|눈.*비/.test(d)) return 'sleet';
    if (/소나기|소낙/.test(d)) return /눈/.test(d) ? 'snow' : 'shower';
    if (/눈/.test(d)) return 'snow';
    if (/비|이슬비|빗방울/.test(d)) return 'rain';
    if (/황사/.test(d)) return 'dust';
    if (/안개|박무|연무/.test(d)) return 'fog';
    if (/맑음/.test(d)) return 'clear';
    if (/구름(조금|많음)/.test(d)) return 'partly';
    if (/흐림/.test(d)) return 'overcast';
  }
  return ICON[icon] ?? 'unknown';
}

export function parseXml(xml) {
  const head = xml.match(/<weather\b([^>]*)>/)?.[1];
  const at = (s) => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const h = head && at(head);
  if (!h?.year || h.hour === undefined) throw new Error('현재날씨 XML 모양이 바뀜');
  const observed_at = kst(h.year, h.month, h.day, h.hour);
  const rows = [...xml.matchAll(/<local\b([^>]*)>([^<]*)<\/local>/g)].map((m) => {
    const a = at(m[1]);
    return {
      station: a.stn_id, name: m[2].trim(), observed_at, sources: ['kma-xml'],
      weather_code: classify(a.desc, a.icon), weather_source_text: a.desc && a.desc !== '-' ? a.desc : null,
      temp_c: num(a.ta),
      // 이름은 rn_hr1이지만 도시별관측 표의 '일강수'와 같은 값이다(1시간 강수가 아님).
      rain_day_mm: num(a.rn_hr1), snow_depth_cm: num(a.sd_tot),
    };
  });
  if (rows.length < 30) throw new Error(`현재날씨 XML에 지점이 ${rows.length}곳뿐`);
  return { observed_at, rows };
}

export function parseTable(html) {
  const rows = [];
  let observed_at = null;
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const link = tr[1].match(/tm=(\d{4})\.(\d{1,2})\.(\d{1,2})\.(\d{1,2}):00[^"']*?stn=(\d+)/);
    if (!link) continue;
    const c = [...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      // 풍속은 페이지가 스크립트로 써 넣는다: writeWindSpeed('1.6', ...). 그 안의 원래 m/s 값을 읽는다.
      m[1].replace(/<script[^>]*>[^<]*?writeWindSpeed\(\s*['"]?(-?[\d.]+)['"]?[^<]*<\/script>/gi, '$1').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').trim());
    if (c.length !== 14) throw new Error(`도시별관측 표의 칸 수가 바뀜(${c.length})`);
    const t = kst(link[1], link[2], link[3], link[4]);
    if (observed_at && observed_at !== t) throw new Error('도시별관측 표에 시각이 섞여 있음');
    observed_at = t;
    const [name, desc, vis, , , ta, , feels, rn, sd, hm, wd, ws, ps] = c;
    rows.push({
      station: link[5], name, observed_at, desc: desc || null, temp_c: num(ta), feels_like_c: num(feels), rain_day_mm: num(rn), snow_depth_cm: num(sd),
      humidity_pct: num(hm), wind_dir_deg: dirFromText(wd), wind_ms: num(ws), pressure_hpa: num(ps), visibility_km: num(vis.replace(/\s*이상/, '')),
    });
  }
  if (rows.length < 30) throw new Error(`도시별관측 표에 지점이 ${rows.length}곳뿐`);
  // 표 머리글이 바뀌면 칸을 잘못 읽게 되므로 순서를 확인
  const heads = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>|&nbsp;|&#160;/g, '').replace(/\s+/g, '');
  if (!/현재기온이슬점온도체감온도일강수(mm)?적설(cm)?습도(%)?풍향풍속(m\/s)?해면기압/.test(heads)) throw new Error('도시별관측 표의 머리글이 바뀜');
  return { observed_at, rows };
}

export function merge(x, t) {
  const notes = [];
  if (!x && !t) return { observations: [], notes };
  if (!x) return { observations: t.rows.map(({ desc, ...r }) => ({ ...r, sources: ['kma-table'], weather_code: classify(desc), weather_source_text: desc })), notes: ['현재날씨 XML을 못 받아 하늘 상태가 비어 있음'] };
  if (!t) return { observations: x.rows, notes: ['도시별관측 표를 못 받아 습도·바람·체감온도가 비어 있음'] };
  if (x.observed_at !== t.observed_at) return { observations: x.rows, notes: [`두 자료의 시각이 달라 합치지 않음(${x.observed_at} / ${t.observed_at})`] };
  const m = new Map(t.rows.map((r) => [r.station, r]));
  const observations = x.rows.map((row) => {
    let r = row;
    const e = m.get(r.station);
    if (!e) return r;
    if (r.temp_c != null && e.temp_c != null && Math.abs(r.temp_c - e.temp_c) > 0.05) { notes.push(`${r.name}: 두 자료의 기온이 다름(${r.temp_c} / ${e.temp_c}), 습도·바람은 합치지 않음`); return r; }
    if (r.rain_day_mm !== e.rain_day_mm) { notes.push(`${r.name}: 두 자료의 강수량이 달라 비움(${r.rain_day_mm} / ${e.rain_day_mm})`); r = { ...r, rain_day_mm: null }; }
    const { feels_like_c, humidity_pct, wind_dir_deg, wind_ms, pressure_hpa, visibility_km } = e;
    return { ...r, feels_like_c, humidity_pct, wind_dir_deg, wind_ms, pressure_hpa, visibility_km, sources: ['kma-xml', 'kma-table'] };
  });
  return { observations, notes };
}

export default {
  code: 'KR', name: '대한민국', timezone: 'Asia/Seoul', enabled: true,
  stations: JSON.parse(readFileSync(new URL('./stations.json', import.meta.url), 'utf8')),
  limits: { temp_c: [-45, 45], feels_like_c: [-65, 60], wind_ms: [0, 80], snow_depth_cm: [0, 400], pressure_hpa: [930, 1060] },
  attribution: { text: '자료: 기상청', url: 'https://www.weather.go.kr' },
  async collect(io = {}) {
    const get = io.getText ?? getText;
    const sources = [];
    const one = async (id, url, parse) => {
      try { const r = parse(await get(url)); sources.push({ id, url, ok: true, observed_at: r.observed_at, count: r.rows.length }); return r; }
      catch (e) { sources.push({ id, url, ok: false, error: String(e.message).slice(0, 200) }); return null; }
    };
    const x = await one('kma-xml', XML, parseXml);
    const t = await one('kma-table', TABLE, parseTable);
    return { ...merge(x, t), sources };
  },
  // 확대하면 더 잘게 보이는 단위. 값은 src/core/units.mjs가 만든다.
  units: {
    levels: [
      { id: 'sido', name: '시·도', zoom: [0, 7], values: 'units/sido.json', shapes: 'shapes/sido.json' },
      { id: 'sgg', name: '시·군·구', zoom: [8, 10], values: 'units/sgg.json', shapes: 'shapes/sgg.json' },
      { id: 'emd', name: '읍·면·동', zoom: [11, 13], values: 'units/emd/{sido}.json', shapes: 'shapes/emd/{sido}.json', split_by: 'sido', split_len: 2 },
    ],
    places: { id: 'station', name: '관측소', zoom: [12, 22], values: 'stations.json' },
    dir: new URL('./', import.meta.url),
    attribution: { text: '행정구역 경계: 통계청 SGIS(공공누리 1유형)를 vuski/admdongkor가 가공, CC BY 4.0. 이 피드에서 단순화함', url: 'https://github.com/vuski/admdongkor' },
    stations: SAVED_STATIONS,
    collect: collectAws,
    collectAt,
    history: { keepHours: 72, fillHours: 24, perRun: 4 },
    forecast: { level: 'sgg', parent: 'sido', hours: 48, everyHours: 3, fetch: openMeteo, source: OPEN_METEO },
  },
};
