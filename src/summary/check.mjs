// AI 문장 검사. 하나라도 어기면 그 문장은 버리고 코드가 만든 문장을 쓴다.
import { tokens } from './facts.mjs';
const NUMBER_WORDS = /영하|영상|(?:^|[\s(])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|수십|수백|[일이삼사오육칠팔구십백]+)\s*(?:도(?!시)|곳|군데|밀리|센티|미터|퍼센트)/;
const OUTSIDE = /내일|모레|어제|그제|오늘 밤|오후에|오전에|새벽|예상|전망|예보|예정|겠|것으로 보|특보|주의보|경보|평년|작년|지난|역대|미세먼지|태풍|사고|피해|위험|지진/;
const NEED = [
  [/비(?!교|슷|율|중|해)|빗/, (f) => f.rain || ['rain', 'shower', 'sleet'].some((k) => f.kinds[k])],
  [/눈(?!에|여|길|금)/, (f) => f.snow || ['snow', 'sleet'].some((k) => f.kinds[k])],
  [/소나기/, (f) => f.kinds.shower], [/안개/, (f) => f.kinds.fog], [/황사/, (f) => f.kinds.dust], [/천둥|번개/, (f) => f.kinds.thunder],
  [/맑/, (f) => f.kinds.clear], [/흐/, (f) => f.kinds.overcast], [/구름/, (f) => f.kinds.partly || f.kinds.overcast],
  [/강풍|센 바람|바람이 (?:강|세|거)/, (f) => f.wind],
];
export function checkText(text, f, names = []) {
  const bad = [];
  if (typeof text !== 'string' || !text.trim()) return ['빈 문장'];
  if (text.length > 220) bad.push('너무 김');
  const t = tokens(f);
  const used = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  for (const k of used) if (!(k in t)) bad.push(`없는 자리표시 {${k}}`);
  const rest = text.replace(/\{\w+\}/g, ' ');
  if (/[0-9０-９℃%{}<>]/.test(rest)) bad.push('숫자를 직접 씀');
  if (NUMBER_WORDS.test(rest)) bad.push('숫자를 말로 씀');
  if (OUTSIDE.test(rest)) bad.push(`자료에 없는 내용: ${rest.match(OUTSIDE)[0]}`);
  for (const [re, ok] of NEED) if (re.test(rest) && !ok(f)) bad.push(`관측되지 않은 날씨: ${rest.match(re)[0]}`);
  for (const n of names) if (rest.includes(n)) bad.push(`지점 이름을 직접 씀: ${n}`);
  if (/https?:|www\./i.test(rest)) bad.push('주소가 들어감');
  return bad;
}
