// Railway에서 한 번 실행: 지난 결과 받기 → 모으기 → data 가지에 최신본 하나로 올리기. 다 되면 스스로 끝난다.
// 올리는 열쇠는 환경 변수 DATA_PUSH_TOKEN에서만 읽는다. 명령줄, 주소, 기록에는 남기지 않는다.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const REMOTE = 'https://github.com/ExilQ/world-weather-feed.git';
const git = (cwd, args, env = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } }).trim();
const auth = (token) => ({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` });

// 지난 결과를 out에 풀고, 그때의 커밋 번호를 돌려준다. data 가지가 아직 없으면 ''
export function pull(remote, out) {
  const sha = git(out, ['ls-remote', remote, 'refs/heads/data']).split(/\s/)[0];
  if (!sha) return '';
  git(out, ['init', '-q', '-b', 'data']);
  git(out, ['fetch', '-q', '--depth=1', remote, 'refs/heads/data']);
  git(out, ['checkout', '-q', 'FETCH_HEAD']);
  const got = git(out, ['rev-parse', 'FETCH_HEAD']);
  rmSync(join(out, '.git'), { recursive: true });
  return got;
}
// 시작할 때 본 것과 그대로일 때만 바꾼다. 그사이 다른 실행이 더 새 결과를 올렸으면 그대로 둔다('newer')
export function publish(remote, out, seen, token, now = new Date()) {
  writeFileSync(join(out, '.nojekyll'), '');
  git(out, ['init', '-q', '-b', 'data']);
  git(out, ['add', '-A']);
  git(out, ['-c', 'user.name=weather-bot', '-c', 'user.email=weather-bot@users.noreply.github.com', 'commit', '-qm', `weather ${now.toISOString().slice(0, 16)}Z`]);
  try { git(out, ['push', '-q', `--force-with-lease=refs/heads/data:${seen}`, remote, 'HEAD:refs/heads/data'], token ? auth(token) : {}); } catch (e) {
    if (/stale info/.test(String(e.stderr))) return 'newer';
    throw new Error(`올리기 실패: ${String(e.stderr).trim().slice(0, 300)}`);
  }
  return 'published';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.DATA_PUSH_TOKEN?.trim(), out = mkdtempSync(join(tmpdir(), 'weather-'));
  const { DATA_PUSH_TOKEN: _, ...env } = process.env;
  try {
    const seen = pull(REMOTE, out);
    const run = spawnSync(process.execPath, [new URL('./run.mjs', import.meta.url).pathname], { stdio: 'inherit', timeout: 15 * 60000, env: { ...env, OUT_DIR: out } });
    if (run.status === null) throw new Error('모으기가 15분 안에 끝나지 않음');
    if (run.status !== 0) process.exitCode = 1; // 일부만 모았어도 모은 만큼은 올린다
    if (!token) console.log('시험 실행: DATA_PUSH_TOKEN이 없어서 올리지 않음');
    else console.log(publish(REMOTE, out, seen, token) === 'newer' ? '그사이 더 새 결과가 올라와 있어서 그대로 둠' : 'data 가지에 올림');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  rmSync(out, { recursive: true, force: true });
}
