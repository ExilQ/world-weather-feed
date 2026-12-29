import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pull, publish } from '../src/railway.mjs';
const tmp = () => mkdtempSync(join(tmpdir(), 'wt-'));
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

test('Railway: 처음 올리기, 이어받기, 커밋은 늘 하나', () => {
  const remote = tmp(); g(remote, 'init', '-q', '--bare');
  const a = tmp(); assert.equal(pull(remote, a), '');
  writeFileSync(join(a, 'x.json'), '1'); assert.equal(publish(remote, a, '', null), 'published');
  const b = tmp(), seen = pull(remote, b);
  assert.equal(readFileSync(join(b, 'x.json'), 'utf8'), '1');
  writeFileSync(join(b, 'x.json'), '2'); assert.equal(publish(remote, b, seen, null), 'published');
  assert.equal(g(remote, 'show', 'data:x.json'), '2'); assert.equal(g(remote, 'rev-list', '--count', 'data'), '1');
});
test('Railway: 그사이 다른 실행이 올린 더 새 결과는 덮지 않는다', () => {
  const remote = tmp(); g(remote, 'init', '-q', '--bare');
  const a = tmp(); pull(remote, a); writeFileSync(join(a, 'x.json'), '1'); publish(remote, a, '', null);
  const slow = tmp(), seen = pull(remote, slow), fast = tmp(); pull(remote, fast);
  writeFileSync(join(fast, 'x.json'), 'new'); publish(remote, fast, seen, null);
  writeFileSync(join(slow, 'x.json'), 'old'); assert.equal(publish(remote, slow, seen, null), 'newer');
  assert.equal(g(remote, 'show', 'data:x.json'), 'new');
});
