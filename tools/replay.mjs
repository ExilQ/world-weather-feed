// 저장해 둔 원문으로 실제 실행과 똑같이 돌려 본다: node tools/replay.mjs 20261228-20 [결과 폴더]
import { readFileSync, existsSync } from 'node:fs';
import { runAll } from '../src/run.mjs';
const [, , tag, out = 'out'] = process.argv;
const p = (n) => new URL(`../test/fixtures/${n}`, import.meta.url);
const io = { getText: async (u) => { const f = u.includes('/XML/') ? p(`kma-${tag}.xml`) : p(`kma-table-${tag}.html`); if (!existsSync(f)) throw new Error('저장된 원문 없음'); return readFileSync(f, 'utf8'); } };
const [y, m, d, h] = [tag.slice(0, 4), tag.slice(4, 6), tag.slice(6, 8), tag.slice(9)];
const [doc] = await runAll({ out, now: Date.parse(`${y}-${m}-${d}T${h}:12:00+09:00`), io });
console.log(doc.status, doc.observed_at, doc.coverage, doc.problems); console.log(doc.summary.nation); for (const [r, s] of Object.entries(doc.summary.regions)) console.log(`${r}: ${s}`);
