// Railway에서 한 번 실행: 지난 결과 받기 → 모으기 → data 가지에 최신본 하나로 올리기. 다 되면 스스로 끝난다.
// 올리는 열쇠는 환경 변수 DATA_PUSH_TOKEN에서만 읽는다. 명령줄, 주소, 기록에는 남기지 않는다.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// 전국 자료나 촘촘한 자료의 관측 시각이 3시간보다 오래됐는가 (파일이 없거나 못 읽어도 참)
export function tooOld(out, now = Date.now()) {
  try {
    const seen = [JSON.parse(readFileSync(join(out, 'v1/index.json'), 'utf8')).countries.map((c) => c.observed_at), JSON.parse(readFileSync(join(out, 'v1/KR/levels.json'), 'utf8')).observed_at].flat();
    return !seen.every((t) => now - Date.parse(t) <= 3 * 3600000);
  } catch { return true; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.DATA_PUSH_TOKEN?.trim(), out = mkdtempSync(join(tmpdir(), 'weather-'));
  const { DATA_PUSH_TOKEN: _, ...env } = process.env;
  try {
    const seen = pull(REMOTE, out);
    const collect = () => spawnSync(process.execPath, [new URL('./run.mjs', import.meta.url).pathname], { stdio: 'inherit', timeout: 10 * 60000, env: { ...env, OUT_DIR: out } }).status;
    let status = collect();
    if (status === 2) { // 기상청 화면이 잠깐 빌 때가 있어 2분 뒤 한 번 더 모은다
      console.log('일부를 못 모아 2분 뒤 다시 모음');
      await new Promise((r) => setTimeout(r, 120000));
      status = collect();
    }
    if (status === null) throw new Error('모으기가 10분 안에 끝나지 않음');
    // 일부만 모았어도 모은 만큼은 올린다. 실패로 알리는 것은 프로그램이 멈췄거나 값이 정말 오래됐을 때뿐이다.
    if (status !== 0 && (status !== 2 || tooOld(out))) process.exitCode = 1;
    if (!token) console.log('시험 실행: DATA_PUSH_TOKEN이 없어서 올리지 않음');
    else console.log(publish(REMOTE, out, seen, token) === 'newer' ? '그사이 더 새 결과가 올라와 있어서 그대로 둠' : 'data 가지에 올림');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  rmSync(out, { recursive: true, force: true });
}
