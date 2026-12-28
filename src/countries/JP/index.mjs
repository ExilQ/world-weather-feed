// 두 번째 나라를 붙이는 본보기. 한국 파일은 건드리지 않는다. 아직 꺼져 있다(enabled: false).
import { metarCountry } from '../../adapters/metar.mjs';
export default metarCountry({
  code: 'JP', name: '일본', timezone: 'Asia/Tokyo', enabled: false,
  stations: [
    { id: 'RJCC', name: '삿포로', region: '홋카이도', lat: 42.774, lon: 141.693 },
    { id: 'RJTT', name: '도쿄', region: '간토', lat: 35.553, lon: 139.781 },
    { id: 'RJOO', name: '오사카', region: '간사이', lat: 34.784, lon: 135.439 },
    { id: 'ROAH', name: '오키나와', region: '오키나와', lat: 26.196, lon: 127.646 },
  ],
});
