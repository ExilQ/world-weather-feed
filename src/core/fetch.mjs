// 원문 받기: 시간 제한, 크기 제한, 짧은 재시도. 4xx는 다시 두드리지 않는다.
const UA = 'world-weather-feed/0.1 (hourly public weather collector)';
export async function getText(url, { timeoutMs = 20000, tries = 3, maxBytes = 5_000_000, waitMs = 2000, fetchImpl = fetch } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs * i));
    try {
      const res = await fetchImpl(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`);
        if (res.status < 500 && res.status !== 429) e.final = true;
        throw e;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw Object.assign(new Error('응답이 너무 큼'), { final: true });
      const head = buf.subarray(0, 200).toString('latin1') + (res.headers?.get?.('content-type') ?? '');
      return new TextDecoder(/euc-kr|ks_c_5601/i.test(head) ? 'euc-kr' : 'utf-8').decode(buf);
    } catch (e) { last = e; if (e.final) break; }
  }
  throw new Error(`${new URL(url).host}: ${last.message}`);
}
