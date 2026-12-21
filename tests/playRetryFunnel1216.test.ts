import assert from 'node:assert/strict';
import { test } from 'node:test';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('사유·재시도 비콘 → 허용 목록 → 날짜별 집계 → 신규·기존 관문별 보고', async t => {
  const cache = new Map<string, number>();
  stub('../src/services/redisClient', { getFromCache: async (k: string) => cache.get(k),
    setInCache: async (k: string, v: number) => cache.set(k, v) });
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { trackFunnel } = require('../src/lib/app/funnelBeacon');
  const urls: string[] = [];
  Object.assign(globalThis, { window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } } });
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return new Response(); });
  const src = 'hard_gate';
  for (const reason of ['payment', 'price', 'more', 'other', 'invalid']) trackFunnel('play_cancel_reason', { src, reason });
  for (const reason of ['payment', 'price', 'more', 'other']) {
    trackFunnel('retry_cta', { src, reason });
    trackFunnel(reason === 'price' ? 'retry_ok' : 'retry_cancel', { src, reason });
  }
  trackFunnel('retry_cta', { src: 'settings', reason: 'payment' });
  trackFunnel('retry_show', { src });
  const existing = 'hard_gate_all';
  trackFunnel('retry_show', { src: existing });
  trackFunnel('retry_show', { src: existing, reason: 'price' });
  for (const stage of ['play_cancel_reason', 'retry_cta', 'retry_cancel']) trackFunnel(stage, { src: existing, reason: 'payment' });
  for (let i = 0; i < 50 && urls.length < 13; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(urls.length, 13);
  for (const url of [...urls, '?st=retry_show&s=hard_gate_all&p=ios', '?st=retry_show&s=hard_gate_all&p=android&reason=price',
    '?st=retry_ok&s=hard_gate_all&p=web&reason=price', '?st=retry_ok&s=first_run&p=ios&reason=price',
    '?st=play_cancel_reason&s=day0&p=android&reason=invalid', '?st=retry_ok&s=day0&p=android&reason=more',
    '?st=retry_ok&s=settings&p=android&reason=price']) {
    await POST(new server.NextRequest(new URL(url, 'https://local.test')));
    await Promise.all(pending.splice(0));
  }
  // 신규 5개, 기존 4개 합계와 공통 사유별 8개. 공용 버전·오류 표는 갱신하지 않는다.
  assert.equal(cache.size, 17);
  assert.deepEqual([...cache].filter(([k]) => k.includes(':hard_gate:')).map(([, n]) => n).sort(), [1, 1, 1, 2, 4]);
  const [ns,,,,date] = [...cache.keys()].find(k => k.includes(':hard_gate:'))!.split(':');
  const { playRetryRow } = require('../scripts/mkt-funnel.js');
  const row = await playRetryRow(ns, [date, 'prior'], (keys: string[]) => keys.map(key => cache.get(key)), { n: 0 });
  assert.match(row, /안드 취소 사유·재시도.*결제 수단 2\/2\/0\/2 · 가격 1\/1\/1\/0 · 더 사용 1 · 기타\/닫기 1/);
  assert.match(row, /신규 관문 재시도.*1\/4\/2\/1\/1/);
  assert.match(row, /기존 관문 재시도.*1\/1\/1\/0\/1/);
  assert.match(await playRetryRow(ns, [date], () => [], { n: 0 }), /기록 없음/);
  assert.match(await playRetryRow(ns, [date], (_: unknown, miss: { n: number }) => { miss.n++; return []; }, { n: 0 }), /미조회/);
});
