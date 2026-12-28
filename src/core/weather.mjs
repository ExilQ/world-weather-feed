// 모든 나라가 함께 쓰는 날씨 분류와 색. 지도는 code와 color만 보고 칠하면 된다.
export const WEATHER = {
  clear:    { ko: '맑음',      color: '#ffd34d', icon: 'sun' },
  partly:   { ko: '구름많음',  color: '#a9c7dc', icon: 'sun-cloud' },
  overcast: { ko: '흐림',      color: '#7f8f9c', icon: 'cloud' },
  fog:      { ko: '안개',      color: '#c3c9c4', icon: 'fog' },
  dust:     { ko: '황사',      color: '#c79a4b', icon: 'dust' },
  shower:   { ko: '소나기',    color: '#3f8cff', icon: 'shower' },
  rain:     { ko: '비',        color: '#2563eb', icon: 'rain' },
  sleet:    { ko: '비 또는 눈', color: '#7c8cf0', icon: 'sleet' },
  snow:     { ko: '눈',        color: '#e8f1ff', icon: 'snow' },
  thunder:  { ko: '천둥번개',  color: '#8b3fd1', icon: 'thunder' },
  unknown:  { ko: '정보 없음', color: '#4a5560', icon: 'none' },
};
// 1년 내내 같은 색을 쓰는 기온 구간. below 미만이면 그 색.
export const TEMP_BINS = [
  { below: -15, color: '#3b1a7a' }, { below: -10, color: '#5b2a9d' }, { below: -5, color: '#4146c4' },
  { below: 0, color: '#2f6fe0' }, { below: 5, color: '#2f9be8' }, { below: 10, color: '#35bfc9' },
  { below: 15, color: '#5cc98a' }, { below: 20, color: '#b7d65a' }, { below: 25, color: '#f2cf4a' },
  { below: 30, color: '#f59a3c' }, { below: 35, color: '#e8583a' }, { below: null, color: '#b3172b' },
];
export const NO_DATA_COLOR = '#4a5560';
export const tempColor = (t) =>
  t == null ? NO_DATA_COLOR : TEMP_BINS.find((b) => b.below == null || t < b.below).color;
const DIRS = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
export const dirFromText = (s) => { const i = DIRS.indexOf(s); return i < 0 ? null : i * 22.5; };
export const dirToText = (d) => (d == null ? null : DIRS[Math.round(d / 22.5) % 16]);
