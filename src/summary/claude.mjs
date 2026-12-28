// AI 부분. 열쇠(ANTHROPIC_API_KEY)가 있을 때만 돈다. 숫자는 쓰지 못하고 {hot} 같은 자리표시만 쓴다.
import { tokens, fill } from './facts.mjs';
import { checkText } from './check.mjs';
import { WEATHER } from '../core/weather.mjs';
import { templateSummary } from './template.mjs';

export const MODEL = process.env.WEATHER_MODEL || 'claude-haiku-5-5';
const SYSTEM = `너는 날씨 지도에 붙는 짧은 한국어 요약을 쓴다. 입력은 방금 관측된 사실표다.
- 표에 있는 사실만 쓴다. 예보, 어제와의 비교, 특보, 조언, 원인 추측은 쓰지 않는다.
- 숫자, 단위, 지점 이름은 직접 쓰지 않는다. 필요하면 그 칸의 tokens에 있는 자리표시를 {hot}처럼 그대로 쓴다. 자리표시는 "지점 이름 + 값"으로 바뀐다. 다른 칸의 자리표시는 쓰지 않는다.
- 자리표시 뒤에는 "로", "이/가"가 어색하지 않도록 쉼표나 "까지", "입니다"로 이어라.
- kinds에 없는 날씨는 말하지 않는다. rain은 오늘 0시부터 내린 양이라서 지금 비가 온다는 뜻이 아니다. snow는 이미 쌓여 있는 눈이다.
- nation은 두 문장, 각 지역은 한 문장. 눈에 띄는 점부터, 쉬운 말로, "~입니다" 말투로 쓴다.`;
const schema = (regions) => ({
  type: 'object', additionalProperties: false, required: ['nation', 'regions'],
  properties: { nation: { type: 'string' }, regions: { type: 'object', additionalProperties: false, required: regions, properties: Object.fromEntries(regions.map((r) => [r, { type: 'string' }])) } },
});
const view = (f) => ({ kinds: Object.fromEntries(Object.entries(f.kinds).map(([k, n]) => [WEATHER[k].ko, n])), places: f.places, tokens: tokens(f) });

async function callClaude(facts, regions) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ timeout: 60_000, maxRetries: 2 });
  const res = await client.messages.create({
    model: MODEL, max_tokens: 8000, system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: schema(regions) } },
    messages: [{ role: 'user', content: JSON.stringify({ nation: view(facts.nation), regions: Object.fromEntries(regions.map((r) => [r, view(facts.regions[r])])) }) }],
  });
  if (res.stop_reason !== 'end_turn') throw new Error(`AI 응답이 끝까지 오지 않음(${res.stop_reason})`);
  return { data: JSON.parse(res.content.find((b) => b.type === 'text').text), usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
}

export async function writeSummary(facts, names, { ask = callClaude, enabled = !!process.env.ANTHROPIC_API_KEY } = {}) {
  const base = templateSummary(facts);
  if (!enabled) return base;
  try {
    const regions = Object.keys(facts.regions);
    const { data, usage } = await ask(facts, regions);
    const rejected = [];
    const pick = (label, text, f, fallback) => {
      const bad = checkText(text, f, names);
      if (bad.length) { rejected.push(`${label}: ${bad.join(', ')}`); return fallback; }
      return fill(text, f);
    };
    const nation = pick('전국', data?.nation, facts.nation, base.nation);
    const out = Object.fromEntries(regions.map((r) => [r, pick(r, data?.regions?.[r], facts.regions[r], base.regions[r])]));
    const all = regions.length + 1;
    return { written_by: rejected.length === all ? 'code' : rejected.length ? 'ai+code' : 'ai', model: MODEL, usage, ...(rejected.length && { rejected }), nation, regions: out };
  } catch (e) { return { ...base, ai_error: String(e.message).slice(0, 200) }; }
}
