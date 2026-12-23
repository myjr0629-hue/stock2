import assert from 'node:assert/strict';
import { test } from 'node:test';

function stub(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule;
}

test('설치 시각으로 양군 고정 · 읽기·쓰기 실패는 대조군', () => {
  const { assignPlayNotice } = require('../src/lib/app/playNotice');
  const counts = { c: 0, t: 0 };
  for (let i = 0; i < 200; i++) {
    const data = new Map([['signum_app_first_run_at', String(1800000000000 + i)]]);
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) };
    const arm: 'c' | 't' = assignPlayNotice(store);
    counts[arm]++;
    assert.equal(data.size, 2);
    data.delete('signum_app_first_run_at');
    assert.equal(assignPlayNotice(store), arm);
    data.set('signum_app_first_run_at', String(1800000000000 + i));
    for (const k of data.keys()) if (k !== 'signum_app_first_run_at') data.delete(k);
    assert.equal(assignPlayNotice(store), arm);
    assert.equal(assignPlayNotice({ setItem() { throw Error(); }, getItem: (k: string) => k === 'signum_app_first_run_at' ? String(1800000000000 + i) : null }), 'c');
  }
  assert.ok(Math.abs(counts.t - counts.c) < 24);
  assert.equal(assignPlayNotice({ getItem() { throw Error(); } }), 'c');
  assert.equal(assignPlayNotice({ getItem: () => null, setItem() {} }), 'c');
});

test('공개 스위치는 EC2의 명시적 1만 켠다', async () => {
  let value: unknown;
  stub('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    assert.equal(key, 'gate:playnotice:on');
    if (value instanceof Error) throw value;
    return { ok: true, value };
  } });
  const { GET } = require('../src/app/api/app/play-notice/route');
  for (value of [null, undefined, '0', 'true', new Error(), '1', 1]) {
    const res = await GET();
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { on: value === 1 || value === '1' });
  }
});

test('기존 결과 비콘 → 라우트 → 일별 보고 · 노출 이중 집계와 웹·코드 arm 제외', async t => {
  const data = new Map<string, any>();
  stub('../src/services/redisClient', { getFromCache: async (k: string) => data.get(k), setInCache: async (k: string, v: unknown) => data.set(k, v) });
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const urls: string[] = [];
  const { trackFunnel, trackFunnelOutcome } = require('../src/lib/app/funnel');
  Object.assign(globalThis, { window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } } });
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return new Response(); });
  const src = 'hard_gate_all';
  trackFunnel('open', { src });
  trackFunnel('open', { src, arm: 't' });
  trackFunnel('cta', { src, arm: 't' });
  for (const outcome of [{ ok: true, isPro: true }, { ok: false, cancelled: true }, { ok: false }]) {
    trackFunnelOutcome('buy', outcome, src, { plan: 'annual', trial: 1, currency: 'INR', locale: 'ja', arm: 't' });
  }
  for (let i = 0; i < 40 && urls.length < 6; i++) await new Promise(r => setTimeout(r, 5));
  for (const url of urls.filter(s => !s.includes('st=cancel_country'))) {
    const q = new URL(url, 'https://local.test');
    if (q.searchParams.get('st')?.startsWith('buy_')) {
      for (const [k, v] of Object.entries({ plan: 'annual', trial: '1', currency: 'INR', locale: 'ja', arm: 't' })) assert.equal(q.searchParams.get(k), v, k);
    }
    await POST(new server.NextRequest(q)); await Promise.all(pending.splice(0));
  }
  const main = [...data.keys()].find(k => /:open:hard_gate_all:android:[0-9-]+$/.test(k))!;
  assert.equal(data.get(main), 1);
  const [ns,,,, day] = main.split(':');
  for (const [plat, source] of [['ios', src], ['web', src], ['android', 'code_miss']]) {
    await POST(new server.NextRequest('https://local.test/?st=buy_ok&s=' + source + '&p=' + plat + '&plan=monthly&trial=0&currency=USD&locale=en&arm=t'));
    await Promise.all(pending.splice(0));
  }
  assert.ok([...data.keys()].some(k => k.includes('buy_ok:ios:') && /:purchase:(monthly|annual|lifetime)$/.test(k)));
  const { playNoticeRows } = require('../scripts/mkt-funnel.js');
  const rows = await playNoticeRows(ns, [day, 'prior'], async (keys: string[]) => keys.map(k => data.get(k) ?? null), { n: 0 });
  assert.match(rows[0], /안드 결제창 취소 세부.*annual.*1.*INR.*ja.*1\/1/);
  for (const [read, label] of [
    [(keys: string[]) => keys.map(() => null), '기록 없음'],
    [(keys: string[], miss: { n: number }) => { miss.n++; return keys.map(() => null); }, '미조회'],
  ] as const) {
    const empty = await playNoticeRows(ns, [day], read, { n: 0 });
    assert.ok(empty.every((row: string) => row.endsWith(label)));
  }
  assert.match(rows[1], /결제 수단 예고 실험.*c 0\/0\/0\/0\/0.*t 1\/1\/1\/1\/1/);
});

test('iOS 표시에 확인된 체험 자격, SDK에 넘어간 상품 통화, 할인 플랜을 결과에 보존', async () => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const product = { identifier: 'annual', currencyCode: 'JPY', introPrice: { price: 0 } };
  const pkg = { product };
  let outcome: any;
  const results: any[] = [];
  stub('../src/lib/app/funnel', { trackFunnelOutcome: (...args: unknown[]) => results.push(args) });
  stub('../src/services/revenueCat', { ...require('../src/services/revenueCat'),
    purchasePro: async (_plan: string, _shown: unknown, _src: unknown, observe: (p: unknown) => void) => {
      observe(pkg); return outcome;
    },
    purchaseExpiredOffer: async () => outcome,
  });
  (globalThis as any).window = { location: { hostname: 'www.signumhq.com' }, Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } };
  const { useProStatus } = require('../src/hooks/useProStatus');
  for (const trialDays of [7, null]) {
    let hook: ReturnType<typeof useProStatus>;
    renderToStaticMarkup(createElement(function Screen() {
      hook = useProStatus('ja', [{ plan: 'annual', pkg, trialDays }]); return null;
    }));
    for (outcome of [{ ok: true, isPro: true }, { ok: false, isPro: false, cancelled: true }, { ok: false, isPro: false }]) {
      await hook.purchase('annual', 'settings', pkg);
      await new Promise(r => setImmediate(r));
      assert.deepEqual(results.pop(), ['buy', outcome, 'settings', { plan: 'annual', trial: trialDays ? 1 : 0,
        currency: 'JPY', locale: 'ja', arm: undefined }]);
      await hook.purchaseOffer({ platform: 'ios', kind: 'codeuser_week', pkg }, 'codeuser_week');
      await new Promise(r => setImmediate(r));
      assert.deepEqual(results.pop(), ['buy', outcome, 'codeuser_week', { plan: 'monthly', trial: 1, currency: 'JPY', locale: 'ja' }]);
    }
    await hook.purchaseOffer({ platform: 'ios', pkg }, 'trial_expired_offer');
    await new Promise(r => setImmediate(r));
    assert.deepEqual(results.pop(), ['buy', outcome, 'trial_expired_offer', { plan: 'monthly', trial: 0, currency: 'JPY', locale: 'ja' }]);
  }
});

// ── 관문 12102003 수리 시험 ──
test('예고 문구는 해지 기한을 말하지 않는다(기존 «종료 24시간 전» 안내와 충돌 금지)', () => {
  const { PLAY_NOTICE_COPY } = require('../src/lib/app/playNotice');
  for (const text of Object.values(PLAY_NOTICE_COPY) as string[]) {
    assert.doesNotMatch(text, /7|해지|cancel|解約|charge|청구|請求/i);
    assert.match(text, /Google Play/);
  }
});

test('스위치는 한 페이지에서 한 번만 읽는다(플랜 왕복에도 GET 1회)', async t => {
  const mod = require('../src/lib/app/playNotice');
  mod.resetPlayNoticeSwitchForTest();
  const data = new Map<string, string>();
  Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) } } });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response(JSON.stringify({ on: false })); });
  for (let i = 0; i < 4; i++) assert.equal(await mod.readPlayNoticeArm(), undefined);
  assert.equal(calls, 1);
  mod.resetPlayNoticeSwitchForTest();
});

test('다른 플랜 구매 결과가 동시에 와도 상세가 서로 덮이지 않는다', async () => {
  const data = new Map<string, any>();
  stub('../src/services/redisClient', { getFromCache: async (k: string) => { await new Promise(r => setTimeout(r, 1)); return data.get(k); }, setInCache: async (k: string, v: unknown) => data.set(k, v) });
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  delete require.cache[require.resolve('../src/app/api/funnel-hit/route')];
  const { POST } = require('../src/app/api/funnel-hit/route');
  await Promise.all([
    POST(new server.NextRequest('https://local.test/?st=buy_ok&s=hard_gate&p=android&plan=monthly&trial=1&currency=INR&locale=en')),
    POST(new server.NextRequest('https://local.test/?st=buy_ok&s=hard_gate&p=android&plan=annual&trial=1&currency=INR&locale=en')),
  ]);
  await Promise.all(pending.splice(0));
  const keys = [...data.keys()].filter(k => /:buy_ok:android:[0-9-]+:purchase:/.test(k));
  assert.deepEqual(keys.map(k => k.split(':').pop()).sort(), ['annual', 'monthly']);
  for (const k of keys) assert.deepEqual(data.get(k), { '1|INR|en': 1 });
});
