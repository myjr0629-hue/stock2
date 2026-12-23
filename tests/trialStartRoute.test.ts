import assert from 'node:assert/strict';
import { test } from 'node:test';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('체험 경로 비콘 → 허용 목록 → 하루 합계 → 읽기 보고 · 경로 원문·구매 정보 없음', async t => {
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
  for (const src of ['trial_watchlist', 'trial_other', 'trial_already']) trackFunnel('trial_start_route', { src });
  for (let i = 0; i < 50 && urls.length < 3; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(urls.length, 3);
  for (const u of urls) assert.match(u, /^\/api\/funnel-hit\?st=trial_start_route&s=trial_(watchlist|other|already)&p=android&v=[.\w]+$/);
  for (const url of [...urls, '?st=trial_start_route&s=trial_watchlist&p=ios', '?st=trial_start_route&s=trial_other&p=web',
    '?st=trial_start_route&s=settings&p=ios', '?st=trial_start_route&s=arbitrary&p=android']) {
    await POST(new server.NextRequest(new URL(url, 'https://local.test')));
    await Promise.all(pending.splice(0));
  }
  assert.equal(cache.size, 4);
  const [ns,,,,day] = [...cache.keys()][0].split(':');
  const { trialRouteRow } = require('../scripts/mkt-funnel.js');
  const row = await trialRouteRow(ns, [day, 'prior'], (keys: string[]) => keys.map(key => cache.get(key)), { n: 0 });
  assert.match(row, /ios 1\/0\/0 · android 1\/1\/1/);
  assert.match(await trialRouteRow(ns, [day], () => [], { n: 0 }), /기록 없음/);
  assert.match(await trialRouteRow(ns, [day], (_: unknown, miss: { n: number }) => { miss.n++; return []; }, { n: 0 }), /미조회/);
});

test('체험 제외 까닭 → 닫힌 값만, 웹은 버리고 버전표는 건드리지 않는다 → 읽기 보고', async () => {
  const cache = new Map<string, number>();
  stub('../src/services/redisClient', { getFromCache: async (k: string) => cache.get(k),
    setInCache: async (k: string, v: number) => cache.set(k, v) });
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  delete require.cache[require.resolve('../src/app/api/funnel-hit/route')];
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { TRIAL_DROPS } = require('../src/lib/app/funnelSchema');
  for (const q of [...TRIAL_DROPS.map((s: string) => `s=${s}&p=android`), 's=tsd_time&p=ios', 's=tsd_time&p=web', 's=trial_other&p=ios', 's=UNKNOWN&p=ios']) {
    await POST(new server.NextRequest(new URL('/api/funnel-hit?st=trial_start_drop&v=1.3.6&' + q, 'https://local.test')));
    await Promise.all(pending.splice(0));
  }
  assert.equal(cache.size, 8);
  assert.ok([...cache.keys()].every(k => k.includes(':trial_start_drop:tsd_')));
  const [ns,,,,day] = [...cache.keys()][0].split(':');
  const { trialDropRow } = require('../scripts/mkt-funnel.js');
  const row = await trialDropRow(ns, [day, 'prior'], (keys: string[]) => keys.map(key => cache.get(key)), { n: 0 });
  assert.match(row, /ios 본인 구매 미확인 0\/.*시각 불일치 1.* · android 본인 구매 미확인 1\/가족 공유 1\/시험 구매 1\/상품 불일치 1\/시각 불일치 1\/다른 스토어 1\/Play 소유 미상\(제외 아님\) 1$/);
  assert.match(await trialDropRow(ns, [day], () => [], { n: 0 }), /기록 없음/);
  assert.match(await trialDropRow(ns, [day], (_: unknown, miss: { n: number }) => { miss.n++; return []; }, { n: 0 }), /미조회/);
});

test('Play 기본 요금제를 밝히지 않은 패키지는 다른 요금제 권한과 일치로 보지 않는다(관문 12171343 ①)', () => {
  const { sameTrialProduct } = require('../src/lib/app/trialStartRoute');
  const play = (productIdentifier: string, productPlanIdentifier: string | null) => ({ store: 'PLAY_STORE', productIdentifier, productPlanIdentifier });
  assert.equal(sameTrialProduct('signum_pro', play('signum_pro', 'yearly'), true), false);
  assert.equal(sameTrialProduct('signum_pro:monthly', play('signum_pro', 'yearly'), true), false);
  assert.equal(sameTrialProduct('signum_pro:monthly', play('signum_pro', 'monthly')), true);
  assert.equal(sameTrialProduct('signum_pro:monthly', play('signum_pro:monthly', 'monthly')), true);
  assert.equal(sameTrialProduct('signum_pro:monthly', play('signum_pro:yearly', 'monthly')), false);
  assert.equal(sameTrialProduct('signum_pro', play('signum_pro', 'yearly')), true);
  assert.equal(sameTrialProduct('pro_monthly', { store: 'APP_STORE', productIdentifier: 'pro_monthly' }, true), true);
});
