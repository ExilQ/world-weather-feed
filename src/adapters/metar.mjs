// 공항 관측(METAR)으로 나라 하나를 만드는 공통 어댑터. 미국 항공기상센터가 전 세계 공항 관측을 열쇠 없이 준다.
import { getText } from '../core/fetch.mjs';
const BASE = 'https://aviationweather.gov/api/site/metar';
export function classifyMetar(m) {
  const w = m.wxString ?? '';
  if (/TS/.test(w)) return 'thunder';
  const rain = /RA|DZ/.test(w), snow = /SN|SG|PL|IC/.test(w);
  if (rain && snow) return 'sleet';
  if (snow) return 'snow';
  if (rain) return /SH/.test(w) ? 'shower' : 'rain';
  if (/DU|SA|SS|DS/.test(w)) return 'dust';
  if (/FG|BR|HZ/.test(w)) return 'fog';
  const c = m.cover;
  if (['CLR', 'SKC', 'CAVOK', 'NSC', 'NCD', 'FEW'].includes(c)) return 'clear';
  if (['SCT', 'BKN'].includes(c)) return 'partly';
  if (['OVC', 'OVX', 'VV'].includes(c)) return 'overcast';
  return 'unknown';
}
const zoned = (sec, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' }).formatToParts(sec * 1000).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.timeZoneName.replace('GMT', '') || '+00:00'}`;
};
export function parseMetar(text, tz) {
  const a = JSON.parse(text);
  if (!Array.isArray(a)) throw new Error('METAR 응답 모양이 바뀜');
  const n = (v) => (typeof v === 'number' ? v : null);
  return a.map((m) => ({
    station: m.icaoId, name: m.name, observed_at: zoned(m.obsTime, tz), sources: ['metar'],
    weather_code: classifyMetar(m), weather_source_text: [m.wxString, m.cover].filter(Boolean).join(' ') || null,
    temp_c: n(m.temp), wind_ms: n(m.wspd) == null ? null : Math.round(m.wspd * 5.14444) / 10, wind_dir_deg: n(m.wdir),
  }));
}
export function metarCountry({ code, name, timezone, stations, enabled = false }) {
  return {
    code, name, timezone, stations, enabled, rainNote: '공항 관측에는 강수량이 없어 비어 있음',
    attribution: { text: '자료: 미국 항공기상센터(NOAA) 공항 관측', url: 'https://aviationweather.gov' },
    async collect(io = {}) {
      const url = `${BASE}?ids=${stations.map((s) => s.id).join(',')}&format=json`;
      try {
        const observations = parseMetar(await (io.getText ?? getText)(url), timezone);
        return { observations, notes: [], sources: [{ id: 'metar', url, ok: observations.length > 0, count: observations.length }] };
      } catch (e) { return { observations: [], notes: [], sources: [{ id: 'metar', url, ok: false, error: String(e.message).slice(0, 200) }] }; }
    },
  };
}
