// 기상청 날씨누리 '지역별 상세관측'(자동기상관측 포함 전국 약 740곳, 매분). 시·도마다 한 쪽씩 16쪽을 차례로 읽는다.
// 쪽마다 전국 관측소의 좌표·높이·주소가 함께 들어 있어 관측소가 새로 생기거나 옮겨도 따라간다.
import { readFileSync } from 'node:fs';
import { getText } from '../../core/fetch.mjs';
import { dirFromText } from '../../core/weather.mjs';

const PAGE = 'https://www.weather.go.kr/w/weather/land/aws-obs.do';
export const SIDO = ['11', '12', '26', '27', '28', '30', '31', '36', '41', '43', '44', '47', '48', '50', '51', '52'];
const KIND = { SS: '관서용', SA: '방재용', SG: '경기도청', AM: '공항', OA: '등표', SW: '기타' };
const num = (s) => (/^-?\d+(\.\d+)?$/.test(s) && Math.abs(Number(s)) < 900 ? Number(s) : null);
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').trim();
const region = { 11: '서울', 12: '전남광주', 26: '부산', 27: '대구', 28: '인천', 30: '대전', 31: '울산', 36: '세종', 41: '경기', 43: '충북', 44: '충남', 47: '경북', 48: '경남', 50: '제주', 51: '강원', 52: '전북' };

export function toStation(x) {
  const lat = Number(x.lat), lon = Number(x.lon);
  if (!/^\d+$/.test(x.awsId ?? '') || !(lat > 32 && lat < 39.5) || !(lon > 124 && lon < 132.5)) return null;
  const addr = String(x.addr ?? '');
  return {
    id: x.awsId, name: String(x.nameKo).replace(/\s*\*$/, ''), name_en: String(x.nameEn ?? '').replace(/\s*\*$/, '') || undefined,
    region: region[String(x.dongCode).slice(0, 2)] ?? '', lat, lon, height_m: Number(x.height) || 0, kind: KIND[x.stnSp] ?? '기타',
    unit_hint: { parent: String(x.dongCode ?? '').slice(0, 5), name: addr.split(' ').find((w) => /[읍면]$/.test(w)) },
    address: addr.replace(/^\(산지\)/, ''), legal_dong: String(x.dongCode ?? ''), highland: addr.startsWith('(산지)') || Number(x.height) >= 600 || /\(레\)$/.test(x.nameKo), offshore: x.stnSp === 'OA',
    // 기상청이 '관측환경 개선 예정이라 기온 활용에 주의'라고 적은 종류. 지역 값 계산에는 쓰지 않는다.
    ...(x.stnSp === 'SW' && { caution: true }),
  };
}
export function parseStations(html) {
  const m = html.match(/var sidoStations = JSON\.parse\("((?:[^"\\]|\\.)*)"\)/);
  if (!m) return null;
  return Object.values(JSON.parse(JSON.parse(`"${m[1]}"`))).flat().map(toStation).filter(Boolean);
}
export function parseAws(html) {
  const i = html.indexOf('매분관측 문숫자');
  if (i < 0) throw new Error('상세관측 표가 없음');
  const t = html.match(/매분 관측자료[\s\S]{0,400}?(\d{4})\.(\d\d)\.(\d\d) (\d\d):(\d\d)/);
  if (!t) throw new Error('상세관측 시각을 못 읽음');
  const observed_at = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:00+09:00`;
  const table = html.slice(i, html.indexOf('</table>', i)).replace(/<!--[\s\S]*?-->/g, '');
  const head = text(table.slice(0, table.indexOf('</thead>'))).replace(/\s+/g, '');
  if (!/고도\(m\)일강수\(mm\)기온\(℃\)체감온도\(℃\)10분풍향10분풍속m\/s습도\(%\)위치$/.test(head)) throw new Error('상세관측 표의 머리글이 바뀜');
  const rows = [];
  for (const tr of table.slice(table.indexOf('<tbody')).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const c = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    if (c.length !== 10) throw new Error(`상세관측 표의 칸 수가 바뀜(${c.length})`);
    const [id, name, , rain, ta, feels, wd, ws, hm] = c;
    rows.push({ station: id, name: name.replace(/\s*\*$/, ''), observed_at, sources: ['kma-aws'], temp_c: num(ta), feels_like_c: num(feels), humidity_pct: num(hm), wind_dir_deg: dirFromText(wd), wind_ms: num(ws), rain_day_mm: num(rain) });
  }
  if (!rows.length) throw new Error('상세관측 표가 비어 있음');
  // 기상청 쪽 응답이 늦으면 관측소 이름만 있고 값이 모두 '-'인 쪽이 온다(같은 분을 다시 물어도 그대로다)
  if (!rows.some((r) => r.temp_c != null)) throw new Error('상세관측 값이 모두 비어 있음');
  return { observed_at, rows };
}
const kstMinute = (ms) => { const d = new Date(ms + 9 * 3600000).toISOString(); return `${d.slice(0, 10).replaceAll('-', '.')} ${d.slice(11, 16)}`; };

// minutes: 차례로 물어볼 시각들. 앞의 것이 비어 있거나 실패하면 다음 분을 묻는다.
async function collectMinutes(io = {}, minutes) {
  const get = io.getText ?? getText;
  const observations = [], sources = [], bad = [];
  let stations = null, first = true;
  for (const s of SIDO) {
    let done = null, why = '';
    for (const m of minutes) {
      if (!first) await new Promise((r) => setTimeout(r, io.waitMs ?? 500));
      first = false;
      try {
        const html = await get(`${PAGE}?db=MINDB_01M&tm=${encodeURIComponent(kstMinute(m))}&stnId=0&sidoCode=${s}00000000&sort=&config=`);
        stations ??= parseStations(html);
        done = parseAws(html);
        break;
      } catch (e) { why = String(e.message).slice(0, 200); if (!/비어 있음/.test(why)) break; }
    }
    if (done) { observations.push(...done.rows); sources.push({ id: `kma-aws-${s}`, ok: true, observed_at: done.observed_at, count: done.rows.length }); }
    else { bad.push(s); sources.push({ id: `kma-aws-${s}`, ok: false, error: why }); }
  }
  const notes = bad.length ? [`상세관측을 못 받은 시·도: ${bad.map((s) => region[s]).join(', ')}`] : [];
  if (!stations || stations.length < 500) { if (observations.length) notes.push('관측소 목록을 못 읽어 저장해 둔 목록을 씀'); stations = null; }
  return { observations, sources, notes, stations };
}
const MIN = 60000;
// 막 지난 분은 아직 덜 모였을 수 있어 3분 전 값부터 본다
export const collectAws = (io, now = Date.now()) => collectMinutes(io, [3, 4, 5].map((m) => now - m * MIN));
// 지난 정시의 값. 정시 쪽이 비어 있으면 3분 뒤까지의 값을 쓴다.
export async function collectAt(io, t) {
  const got = await collectMinutes(io, [0, 1, 2, 3].map((m) => t + m * MIN));
  got.observations = got.observations.filter((o) => { const d = Date.parse(o.observed_at) - t; return d >= 0 && d <= 3 * MIN; });
  return got;
}
export const SAVED_STATIONS = JSON.parse(readFileSync(new URL('./aws-stations.json', import.meta.url), 'utf8'));
