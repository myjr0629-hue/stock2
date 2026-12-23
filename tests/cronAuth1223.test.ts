// 크론 주소는 모두 비밀키가 있어야 한다 — 없으면 누구나 구조 계산·예열·기록 쓰기를 반복시킬 수 있었다(12/23 야간 검토)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir = 'src/app/api/cron';
const guard = /CRON_SECRET|adminAuthorized|cronAuthorized|authorizeCron|checkAuth\(request\)/;

test('모든 크론 라우트가 비밀키를 확인한다', () => {
  const open = fs.readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith('route.ts'))
    .filter(f => !guard.test(fs.readFileSync(dir + '/' + f, 'utf8')));
  assert.deepEqual(open, []);
});

test('열려 있던 7개는 첫 줄에서 막고, 내부 호출은 x-cron-secret 을 붙인다(다른 주소로 넘어가도 떨어지지 않는 머리말)', () => {
  for (const r of ['13f-cache', 'app-warm', 'harvest-history', 'market-feed', 'ranking-build', 'signum-warm', 'structure-build']) {
    const s = fs.readFileSync(`${dir}/${r}/route.ts`, 'utf8');
    assert.match(s, /export async function GET\((\w+): (?:Next)?Request\) \{\n    if \(!adminAuthorized\(\1\.headers\)\) return NextResponse\.json\(\{ error: 'Unauthorized' \}, \{ status: 401 \}\);/, r);
  }
  for (const f of ['src/app/api/cron/structure-build/route.ts', 'src/app/api/market/index-close/route.ts', 'src/services/macroHubProvider.ts']) {
    assert.match(fs.readFileSync(f, 'utf8'), /'x-cron-secret': process\.env\.CRON_SECRET/, f);
  }
});
