// 열쇠 없이 쓰는 예보. Open-Meteo가 여러 기상청의 세계 모델을 묶어 준다(CC BY 4.0, 무료 이용은 광고·구독 없는 비상업 화면만).
import { getText } from '../core/fetch.mjs';
const API = 'https://api.open-meteo.com/v1/forecast';
export const SOURCE = { id: 'open-meteo', name: 'Open-Meteo.com (여러 나라 기상청 모델 조합)', url: 'https://open-meteo.com/', license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', note: '한국 기상청 예보가 아님. 광고나 구독이 없는 비상업 화면에서만 무료' };
export const fromWmo = (c) => (c == null ? 'unknown' : c <= 1 ? 'clear' : c === 2 ? 'partly' : c === 3 ? 'overcast' : c === 45 || c === 48 ? 'fog' : [56, 57, 66, 67].includes(c) ? 'sleet' : c >= 51 && c <= 65 ? 'rain' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : c >= 80 && c <= 82 ? 'shower' : c >= 95 ? 'thunder' : 'unknown');
export async function openMeteo(points, { hours, timezone, io = {}, chunk = 64 }) {
  const get = io.getText ?? getText, out = new Map();
  let times = null;
  for (let i = 0; i < points.length; i += chunk) {
    if (i) await new Promise((r) => setTimeout(r, io.waitMs ?? 1500));
    const part = points.slice(i, i + chunk);
    const q = `latitude=${part.map((p) => p.lat).join(',')}&longitude=${part.map((p) => p.lon).join(',')}&hourly=temperature_2m,precipitation,wind_speed_10m,weather_code&wind_speed_unit=ms&timeformat=unixtime&timezone=${encodeURIComponent(timezone)}&forecast_hours=${hours}`;
    const r = JSON.parse(await get(`${API}?${q}`)), list = Array.isArray(r) ? r : [r];
    if (list.length !== part.length) throw new Error(`예보 지점 수가 다름(${list.length}/${part.length})`);
    list.forEach((d, k) => {
      const h = d.hourly;
      if (h?.time?.length !== hours || d.hourly_units?.wind_speed_10m !== 'm/s') throw new Error('예보 모양이 바뀜');
      times ??= h.time;
      if (h.time[0] !== times[0]) throw new Error('예보 시작 시각이 섞여 있음');
      out.set(part[k].id, { t: h.temperature_2m, r: h.precipitation, w: h.wind_speed_10m, c: h.weather_code.map(fromWmo) });
    });
  }
  return { times: times.map((s) => s * 1000), points: out };
}
