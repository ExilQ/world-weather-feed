// 한 번 실행: 켜진 나라마다 모으기 → 검사 → 정리 → 요약 → 저장. 한 나라가 실패해도 다른 나라는 계속한다.
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildCountry, toGeoJSON, SCHEMA } from './core/build.mjs';
import { runUnits } from './core/detail.mjs';
import { WEATHER, TEMP_BINS, NO_DATA_COLOR } from './core/weather.mjs';
import { buildFacts } from './summary/facts.mjs';
import { writeSummary } from './summary/claude.mjs';

const readJson = async (p) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; } };
const save = async (p, v) => { await writeFile(`${p}.tmp`, JSON.stringify(v)); await rename(`${p}.tmp`, p); };
export async function loadCountries() {
  const dir = new URL('./countries/', import.meta.url);
  const out = [];
  for (const d of (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort()) out.push((await import(new URL(`${d}/index.mjs`, dir))).default);
  return out;
}
// 지역 이름에 들어 있는 지점 이름(서울, 부산…)은 AI 문장에 나와도 된다
const stationNames = (cfg) => cfg.stations.map((s) => s.name).filter((n) => !cfg.stations.some((s) => s.region.includes(n)));
export async function runCountry(cfg, { out, now = Date.now(), io, summary } = {}) {
  const dir = `${out}/v1/${cfg.code}`;
  await mkdir(dir, { recursive: true });
  const prev = await readJson(`${dir}/latest.json`);
  let got;
  try { got = await cfg.collect(io); } catch (e) { got = { observations: [], notes: [], sources: [{ id: cfg.code, ok: false, error: String(e.message).slice(0, 200) }] }; }
  const doc = buildCountry(cfg, got, prev, now);
  const facts = buildFacts(doc);
  const key = createHash('sha256').update(JSON.stringify([doc.observed_at, facts])).digest('hex').slice(0, 16);
  if (!facts.nation) doc.summary = null;
  // 같은 시각 자료면 지난 요약을 다시 쓴다(AI를 또 부르지 않음)
  else if (prev?.summary && prev.summary.key === key && !(prev.summary.ai_error)) doc.summary = prev.summary;
  else doc.summary = { observed_at: doc.observed_at, ...(await writeSummary(facts, stationNames(cfg), summary)), key };
  await save(`${dir}/latest.json`, doc);
  await save(`${dir}/latest.geojson`, toGeoJSON(doc));
  // 촘촘한 단위는 따로 모은다. 여기서 실패해도 위의 전국 자료는 이미 저장됐다.
  if (cfg.units) try { doc.detail = await runUnits(cfg, { dir, now, io, doc, readJson, save }); } catch (e) { doc.detail = { error: String(e.message).slice(0, 200) }; }
  return doc;
}
export async function runAll({ out = 'out', only, countries, ...opt } = {}) {
  const now = opt.now ?? Date.now();
  const list = (countries ?? (await loadCountries())).filter((c) => (only ? only.includes(c.code) : c.enabled));
  const docs = [];
  for (const c of list) docs.push(await runCountry(c, { ...opt, now, out }));
  await mkdir(`${out}/v1`, { recursive: true });
  await save(`${out}/v1/index.json`, {
    schema: SCHEMA, generated_at: new Date(now).toISOString(), interval_min: 60,
    countries: docs.map((d) => ({ code: d.country, name: d.name, status: d.status, observed_at: d.observed_at, fresh_until: d.fresh_until, stale_after: d.stale_after, hide_after: d.hide_after, coverage: d.coverage, data: `${d.country}/latest.json`, geojson: `${d.country}/latest.geojson`, attribution: d.attribution, ...(d.detail?.levels && { levels: `${d.country}/levels.json` }) })),
    legend: { weather: WEATHER, temp_c: TEMP_BINS, no_data: NO_DATA_COLOR },
  });
  return docs;
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const docs = await runAll({ out: process.env.OUT_DIR || 'out', only: process.argv[2]?.split(',') });
  for (const d of docs) {
    console.log(`${d.name} ${d.status} 관측 ${d.observed_at ?? '없음'} 전체 ${d.coverage.total} / 최신 ${d.coverage.fresh} / 늦음 ${d.coverage.late} / 오래됨 ${d.coverage.stale} / 없음 ${d.coverage.missing} 요약:${d.summary?.written_by ?? '-'}`);
    for (const s of d.sources) console.log(`  ${s.id}: ${s.ok ? `받음 ${s.count}곳` : `실패 ${s.error}`}`);
    for (const p of d.problems) console.log(`  ! ${p}`);
    if (d.detail?.error) console.log(`  !! 촘촘한 단위 실패: ${d.detail.error}`);
    else if (d.detail) {
      const c = d.detail.coverage;
      console.log(`  관측소 ${c.total}곳: 최신 ${c.fresh} / 늦음 ${c.late} / 오래됨 ${c.stale} / 없음 ${c.missing}, 관측 ${d.detail.observed_at}`);
      for (const l of d.detail.levels) console.log(`  ${l.name} ${l.units}개: 잰 값 ${l.basis.measured} / 어림 ${l.basis.estimated} / 없음 ${l.basis.none}`);
      const h = d.detail.history, w = d.detail.forecast;
      if (h) console.log(h.error ? `  !! 지난 시각 실패: ${h.error}` : `  지난 시각 ${h.hours}개 (${h.from} ~ ${h.to}), 남은 빈 시각 ${h.waiting}${h.notes.length ? ', ' + h.notes.join(', ') : ''}`);
      if (w) console.log(w.error ? `  !! 예보 실패: ${w.error}` : `  예보 ${w.units}개 단위${w.reused ? ' (지난번 것)' : ''}, 지금 관측과 견줌 ${JSON.stringify(w.check)}`);
      for (const p of d.detail.problems.slice(0, 15)) console.log(`  ! ${p}`);
    }
    if (d.summary?.rejected) console.log(`  AI 문장 버림: ${d.summary.rejected.join(' / ')}`);
    if (d.summary?.ai_error) console.log(`  AI 요약 실패: ${d.summary.ai_error}`);
  }
  // 하나도 못 모은 나라가 있으면 실행을 실패로 표시한다(결과 파일은 이미 저장됨)
  if (docs.some((d) => !d.collected || d.detail?.error || d.detail?.collected === false)) process.exitCode = 2;
}
