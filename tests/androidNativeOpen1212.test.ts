import assert from 'node:assert/strict';
import fs from 'node:fs';
import type Module from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { etDay } from '../src/lib/app/funnelSchema';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('수신 확인, 허용목록, ET 기간과 버전별 안드 신규 표식', async t => {
  const cache = new Map<string, unknown>();
  let readable = true, writable = true;
  const pending: Promise<void>[] = [];
  mockModule('../src/services/redisClient', {
    getAuthoritativeCache: async (key: string) => ({ ok: readable, value: cache.get(key) ?? null }),
    setAuthoritativeCache: async (key: string, value: unknown) => writable && !!cache.set(key, value),
    getFromCache: async (key: string) => cache.get(key),
    setInCache: async (key: string, value: unknown) => cache.set(key, value),
  });
  mockModule('next/server', { NextResponse: Response, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { androidFirstOpenRow } = require('../scripts/mkt-funnel.js');
  async function hit(st = 'native_open', s = 'app', p = 'android', v = '1.3.2', ua = 'SIGNUM-Android') {
    const response = await POST({ headers: new Headers({ 'user-agent': ua }),
      nextUrl: { searchParams: new URLSearchParams({ st, s, p, v }) } });
    await Promise.all(pending.splice(0));
    return response;
  }
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T04:59:59Z') });
  const read = async (keys: string[]) => keys.map(key => cache.get(key));
  const row = (dates: string[]) => androidFirstOpenRow('fxp', dates, read, { n: 0 });
  const receipt = 'X-Signum-Native-Open';
  for (const args of [
    ['native_open', 'app', 'ios'], ['native_open', 'app', 'web'], ['native_open', 'other'],
    ['native_open', 'app', 'android', 'bad'], ['unknown'], ['native_open', 'app', 'android', '1', 'Googlebot/2.1'],
  ]) assert.equal((await hit(...args)).headers.get(receipt), null);
  readable = false;
  assert.equal((await hit()).status, 503);
  readable = true;
  writable = false;
  assert.equal((await hit()).status, 503);
  assert.equal(cache.size, 0);
  writable = true;
  const accepted = await hit();
  assert.equal(accepted.status, 204);
  assert.equal(accepted.headers.get(receipt), '1');
  const previous = etDay();
  t.mock.timers.tick(1000);
  const today = etDay();
  assert.notEqual(today, previous);
  await hit();
  await hit('fr_judge', 'hg_mark');
  await hit('fr_judge', 'hg_mark', 'ios');
  await hit('fr_judge', 'fr_try');
  await hit('fr_judge', 'hg_mark', 'android', 'na');
  await hit('native_open', 'app', 'android', '2.0');
  assert.equal(await row([previous]), '안드 native_open → hg_mark  1.3.2 1→0');
  assert.equal(await row([previous, today]), '안드 native_open → hg_mark  1.3.2 2→1 · 2.0 1→0 · na 0→1');
  assert.equal(await row([]), '안드 native_open → hg_mark  기록 없음');
  const miss = { n: 0 };
  assert.match(await androidFirstOpenRow('fxp', [today], async (_: unknown, m: { n: number }) => {
    m.n++; return [];
  }, miss), /미조회$/);
  assert.equal(miss.n, 1);
});

test('번들 안내에서 복구 이벤트와 수동 재시도는 설정한 시작 URL로 한 번만 이동한다', () => {
  const html = fs.readFileSync('capacitor-shell/index.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const url = 'https://preview.invalid/en/app-view/dash?from=shell';
  for (const trigger of ['early-online', 'online', 'click']) {
    const handlers: Record<string, () => void> = {};
    const listen = (name: string, fn: () => void) => { handlers[name] = fn; };
    const button = { hidden: true, textContent: '', addEventListener: listen };
    const window = { addEventListener: listen } as { addEventListener: typeof listen; setRetryUrl: (url: string) => void };
    const navigations: string[] = [];
    runInNewContext(script, { window, document: { getElementById: () => button }, navigator: { language: 'ko-KR' },
      location: { replace: (dest: string) => navigations.push(dest) } });
    if (trigger === 'early-online') handlers.online();
    assert.equal(button.hidden, true);
    assert.deepEqual(navigations, []);
    window.setRetryUrl(url);
    assert.equal(button.textContent, '다시 시도');
    assert.equal(button.hidden, false);
    if (trigger !== 'early-online') {
      assert.deepEqual(navigations, []);
      handlers[trigger]();
    }
    handlers.click();
    handlers.online();
    assert.deepEqual(navigations, [url]);
  }
});
