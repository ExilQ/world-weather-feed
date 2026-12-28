// AI 없이도 항상 나오는 요약.
import { fill } from './facts.mjs';
const PLACE = { clear: '맑은 곳', partly: '구름이 많은 곳', overcast: '흐린 곳', fog: '안개 낀 곳', dust: '황사가 낀 곳', shower: '소나기가 오는 곳', rain: '비가 오는 곳', sleet: '비나 눈이 오는 곳', snow: '눈이 오는 곳', thunder: '천둥번개가 치는 곳' };
const NOW = { clear: '맑습니다', partly: '구름이 많습니다', overcast: '흐립니다', fog: '안개가 끼어 있습니다', dust: '황사가 끼어 있습니다', shower: '소나기가 옵니다', rain: '비가 옵니다', sleet: '비나 눈이 옵니다', snow: '눈이 옵니다', thunder: '천둥번개가 칩니다' };
const sentence = (f) => {
  const s = [];
  if (f.main) s.push(f.places === 1 ? `지금 ${NOW[f.main]}.` : f.second && f.kinds[f.second] >= f.places * 0.25 ? `${PLACE[f.main]}이 가장 많고, 다음은 ${PLACE[f.second]}입니다.` : `대체로 ${NOW[f.main]}.`);
  s.push(f.places === 1 || f.hot.name === f.cold.name ? '기온은 {hot}입니다.' : '가장 높은 곳은 {hot}, 가장 낮은 곳은 {cold}입니다.');
  if (f.wind) s.push('바람은 {wind}가 가장 셉니다.');
  if (f.snow) s.push('쌓인 눈은 {snow}가 가장 많습니다.');
  if (f.rain) s.push('오늘 내린 양은 {rain}가 가장 많습니다.');
  return fill(s.join(' '), f);
};
export function templateSummary(facts) {
  return { written_by: 'code', nation: sentence(facts.nation), regions: Object.fromEntries(Object.entries(facts.regions).map(([r, f]) => [r, sentence(f)])) };
}
