import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY0_KEY, claimDay0, day0Attempt, day0Blocker, day0Target, day0Timing, rememberDay0, day0ResumeTarget } from '@/lib/app/day0';
import { PAYWALL_OPEN_KEY } from '@/lib/app/trialAnnounce';
import { DAY0_ROUTES, day0OpenRoute, codePurchaseSrc, gateFunnelDetail, isFunnelSrc, isFunnelStage, funnelKeys } from '@/lib/app/funnelSchema';

const run = { count: 1, at: 1000, markedAt: 1000 };

test('신규 관문 표식의 첫 회차 · 셸만 허용', () => {
  for (const platform of ['ios', 'android']) {
    assert.ok(day0Target(run, platform));
    for (const count of [null, 0, 2, 3]) assert.ok(!day0Target({ ...run, count }, platform));
    assert.ok(!day0Target(null, platform));
  }
  assert.ok(!day0Target(run, 'web'));
});

test('실제 같은 종목 열람 시각부터 18초 · 대시보드나 다른 탭 이탈 즉시 · 미선택 45초', () => {
  const read = { detailTicker: 'AMD', detailAt: 1000 };
  const time = (page: string, now: number, resumed = false) =>
    day0Timing('/ko/app-view/' + page, 'AMD', 0, read, resumed, now);
  for (const page of ['terms', 'privacy', 'onboarding']) {
    assert.equal(time(page, 60000), null);
    assert.equal(time(page, 60000, true), null);
  }
  for (const page of ['cmd', 'settings', 'flow', 'dash']) {
    const path = '/app-view/' + page;
    assert.equal(day0Timing(path, 'AMD', 60000, {}, false), null);
    assert.equal(day0Timing(path, 'MSFT', 60000, read, false), null);
    assert.deepEqual(time(page, 1001, true), { route:'resume', delay:0 });
    if (page !== 'dash') assert.equal(day0Timing(path, null, 60000, {}, false), null);
  }
  assert.deepEqual(time('cmd', 18999), { route:'detail_timer', delay:1 });
  assert.deepEqual(time('cmd', 19000), { route:'detail_timer', delay:0 });
  assert.deepEqual(time('flow', 1001), { route:'detail_leave', delay:0 });
  assert.deepEqual(time('dash/', 1001), { route:'dashboard', delay:0 });
  for (const elapsed of [44999, 45000]) assert.deepEqual(day0Timing('/app-view/dash', null, elapsed, {}, false),
    { route:'no_stock_timer', delay:45000 - elapsed });
});

test('당일 무료 세션만 재실행 대상 · 이전 회차 다른 결제 열림·다음날·이미 본 기기 제외', () => {
  const device = new Map<string, string>();
  const store = { getItem: (k: string) => device.get(k) ?? null, setItem: (k: string, v: string) => { device.set(k, v); } };
  const next = { ...run, count: 2, at: 5000 };
  assert.ok(!day0ResumeTarget(next, store, 5000));
  rememberDay0(run, store);
  assert.ok(day0ResumeTarget(next, store, 5000));
  assert.ok(!day0ResumeTarget(next, store, 86401000));
  device.set(PAYWALL_OPEN_KEY, '2000');
  assert.ok(!day0ResumeTarget(next, store, 5000));
  device.delete(PAYWALL_OPEN_KEY);
  assert.ok(claimDay0(store));
  assert.ok(!day0ResumeTarget(next, store, 5000));
});

test('PRO·구매·광고·다른 페이월·시트·백그라운드, 기기 1회 및 저장 실패', t => {
  t.mock.method(Date, 'now', () => run.at);
  const device = new Map<string, string>();
  const store = { getItem: (k: string) => device.get(k) ?? null, setItem: (k: string, v: string) => { device.set(k, v); } };
  const base = { store, run, pro: false, pending: false, adPass: false, otherPaywall: false, sheet: false, foreground: true };
  assert.equal(day0Blocker(base), null);
  for (const f of ['pro', 'pending', 'adPass']) assert.equal(day0Blocker({ ...base, [f]: true }), 'd0_pro');
  assert.equal(day0Blocker({ ...base, sheet: true }), 'd0_sheet');
  assert.equal(day0Blocker({ ...base, foreground: false }), 'd0_bg');
  assert.equal(day0Blocker({ ...base, otherPaywall: true }), 'd0_seen');
  device.set(PAYWALL_OPEN_KEY, '1000');
  assert.equal(day0Blocker(base), 'd0_seen');
  device.set(PAYWALL_OPEN_KEY, '999');
  assert.equal(day0Blocker(base), null);
  assert.equal(day0Blocker({ ...base, store: null }), 'unavailable');
  assert.equal(day0Blocker({ ...base, store: { ...store, getItem() { throw Error(); } } }), 'unavailable');
  assert.ok(!claimDay0(null));
  assert.ok(!claimDay0({ ...store, setItem() {} }));
  assert.ok(!claimDay0({ ...store, getItem() { throw Error(); } }));
  assert.ok(claimDay0(store));
  assert.equal(device.get(DAY0_KEY), '1');
  assert.ok(!claimDay0(store));
  assert.equal(day0Blocker(base), 'd0_seen');
});

test('GET은 Upstash 1만 허용하고 오류·시간 초과·미설정은 캐시 없이 꺼짐', async t => {
  const { Redis } = require('@upstash/redis');
  let value: unknown;
  const reads: string[] = [];
  t.mock.method(Redis, 'fromEnv', () => ({ get: async (key: string) => {
    reads.push(key);
    if (value === 'fail') throw Error();
    if (value === 'slow') return new Promise(() => {});
    return value;
  } }));
  const { GET } = require('../src/app/api/app/day0/route');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (value of [1, '1', 0, true, null, undefined, 'fail', 'slow']) {
    const result = GET();
    if (value === 'slow') t.mock.timers.tick(1500);
    const r = await result;
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { on: value === 1 || value === '1' });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reads.splice(0), ['gate:day0:on']);
  }
});

test('클라이언트는 회차당 한 번 읽고 이전 켜짐을 재사용하지 않음', async t => {
  let result: Response | null;
  const fetch = t.mock.method(globalThis, 'fetch', async () => { if (!result) throw Error(); return result; });
  for (result of [Response.json({ on: true }), Response.json({ on: 1 }), Response.json({ on: true }, { status: 503 }), new Response('{'), null]) {
    const next = { ...run };
    const a = day0Attempt(next);
    assert.equal(day0Attempt(next), a);
    assert.equal(await a.enabled, fetch.mock.callCount() === 1);
  }
  assert.equal(fetch.mock.callCount(), 5);
});

test('두 플랫폼의 day0 단계·카드·보고서 출처', () => {
  const report = require('../scripts/mkt-funnel.js');
  assert.ok(isFunnelSrc('day0') && report.SRCS.includes('day0'));
  for (const platform of ['ios', 'android'] as const) {
    for (const stage of ['open', 'cta', 'close', 'buy_ok', 'buy_err', 'buy_cancel'] as const) {
      assert.ok(isFunnelStage(stage) && report.STAGES.includes(stage));
      assert.equal(funnelKeys('fx', 'd', stage, 'day0', platform).main, ['fx', stage, 'day0', platform, 'd'].join(':'));
    }
  }
  assert.deepEqual(gateFunnelDetail('gate_value_shown', 'day0', 'ko', 'mine'), { locale: 'ko', variant: 'mine' });
});

test('설정 변경·안내·실험 차원은 결제 열람에서 제외하고 별도 판매 시트는 포함', async t => {
  Object.assign(globalThis, { window: {} });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  t.mock.method(globalThis, 'fetch', async () => new Response());
  const { trackFunnel, paymentSeenThisLaunch } = require('../src/lib/app/funnelBeacon');
  for (const src of ['promo_on', 'promo_off', 'bf_and_noopt', 'bf_pw']) trackFunnel('open', { src });
  trackFunnel('open', { src: 'day0', remind_line: 1 });
  trackFunnel('open', { src: 'day0', arm: 't' });
  assert.equal(paymentSeenThisLaunch(), false);
  trackFunnel('open', { src: 'wl_upsell' });
  assert.equal(paymentSeenThisLaunch(), true);
  await new Promise(resolve => setImmediate(resolve));
});

test('day0 전용 모의 집계 · CTA 가시성·첫 동작·iOS 영수증 및 Play 실험 양군', async () => {
  const { gateReceiptRow, paywallCtaRows } = require('../scripts/mkt-funnel.js');
  const { playNoticeArm } = require('../src/lib/app/funnelSchema');
  const data = new Map([
    ['fx:gate_value_shown:day0:ios:d:rcpt:1', 4], ['fx:cta:day0:ios:d:rcpt:1', 2],
    ['fx:cta_seen:day0:android:d', 3], ['fx:cta_below:day0:android:d', 2],
    ['fx:cta_scrolled:day0:android:d', 1], ['fx:first_act:day0:android:d:act:restore', 2],
  ]);
  const read = (keys: string[]) => keys.map(k => data.get(k));
  assert.match(await gateReceiptRow('fx', ['d'], read), /4 → 2 .*50%/);
  const rows = await paywallCtaRows('fx', ['d'], read);
  assert.ok(rows.some((row: string) => /day0 · android .*3\/2\/1 .*restore 2/.test(row)));
  for (const arm of ['c', 't']) for (const stage of ['open', 'cta', 'buy_ok', 'buy_cancel', 'buy_err']) {
    assert.equal(playNoticeArm(stage, 'day0', 'android', arm), arm);
    assert.equal(playNoticeArm(stage, 'day0', 'ios', arm), undefined);
  }
});

test('day0 열림만 경로 허용 · 두 플랫폼별 옛 키와 분리된 코드 구매 결과', async () => {
  const { day0Row, gatePurchaseRows, SRCS } = require('../scripts/mkt-funnel.js');
  for (const route of DAY0_ROUTES) {
    assert.equal(day0OpenRoute('open', 'day0', route), route);
    assert.equal(day0OpenRoute('cta', 'day0', route), undefined);
    assert.equal(day0OpenRoute('open', 'first_run', route), undefined);
  }
  assert.equal(day0OpenRoute('open', 'day0', 'unknown'), undefined);
  for (const platform of ['ios', 'android']) {
    const data = new Map(DAY0_ROUTES.map((route, i) => ['fx:open:day0:' + platform + ':d:route:' + route, i + 1]));
    data.set('fx:close:day0:' + platform + ':c', 7);
    const row = await day0Row('fx', ['c','d'], platform, (keys: string[]) => keys.map(k => data.get(k)));
    DAY0_ROUTES.forEach((route, i) => assert.ok(row.includes(route + ' ' + (i + 1))));
    assert.match(row, /닫기 7/);
    for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock', 'first_run', 'day0', 'trial_expired'] as const) {
      const code = codePurchaseSrc(src);
      assert.equal(code, src + '_code');
      assert.ok(isFunnelSrc(code) && SRCS.includes(code));
      const agg = { [src]: { [platform]: { buy_ok:1, buy_cancel:2, buy_err:3 } },
        [code]: { [platform]: { buy_ok:4, buy_cancel:5, buy_err:6 } } };
      assert.ok(gatePurchaseRows(agg, platform).includes(platform + ' ' + src + ' · 일반 CTA 1/2/3 · 코드 경로 4/5/6'));
    }
  }
  assert.equal(codePurchaseSrc(), 'coupon_code');
});

test('구독 합계는 일반 버튼과 코드 계속을 각각 분모로 쓴다', () => {
  const { funnelTotalRows } = require('../scripts/mkt-funnel.js');
  for (const [cta, code_cta, regularRate, codeRate] of [[1, 1, '100%', '100%'], [2, 4, '50%', '25%'], [0, 0, '—', '—']]) {
    const [regular, code] = funnelTotalRows([
      ['hard_gate_onestock', 'ios', { open: 2, cta, buy_ok: 1, buy_cancel: 2 }],
      ['trial_expired', 'android', { code_cta }],
      ['trial_expired_code', 'android', { buy_ok: 1, buy_err: 3 }],
      ['coupon_code', 'android', { buy_cancel: 4 }],
    ]);
    assert.ok(regular.endsWith(regularRate + ' (일반 성공/버튼)'));
    assert.ok(code.endsWith(codeRate + ' (성공/코드계속)'));
    assert.match(regular, /^합계\s+2\s+\d+\s+1\s+2\s+0\s/);
    assert.match(code, /코드 합계\s+0\s+0\s+1\s+4\s+3\s/);
  }
});

test('실제 비콘과 수신기 · 열림 총계 1회와 경로 세부 키, 일반·코드 구매 결과 분리', async t => {
  const memory = new Map<string, unknown>();
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  function stub(path: string, exports: object) {
    const id = require.resolve(path);
    const saved = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
    t.after(() => { if (saved) require.cache[id] = saved; else delete require.cache[id]; });
  }
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  stub('../src/services/redisClient', {
    getFromCache: async (key: string) => memory.get(key),
    setInCache: async (key: string, value: unknown) => memory.set(key, value),
  });
  stub('@capacitor/app', { App: { getInfo: async () => ({ version:'1.0' }) } });
  stub('@revenuecat/purchases-capacitor', { Purchases: { getStorefront: async () => ({}) } });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const urls: string[] = [];
  Object.assign(globalThis, { window: { location: { hostname: 'app.test' }, Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } } });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return new Response(); });
  const { trackFunnel } = require('../src/lib/app/funnel');
  const gates: string[] = [];
  let outcome: { ok: boolean; isPro: boolean; cancelled?: boolean };
  stub('../src/services/revenueCat', {
    purchasePro: async (_plan: string, _pkg: unknown, gate: string) => { gates.push(gate); return outcome; },
    isStoreFlowActive: () => false, subscribeStoreFlow: () => () => {},
  });
  const { useProStatus } = require('../src/hooks/useProStatus');
  let purchase!: ReturnType<typeof useProStatus>['purchase'];
  require('react-dom/server').renderToStaticMarkup(require('react').createElement(function Screen() {
    purchase = useProStatus('ko').purchase;
    return null;
  }));
  trackFunnel('open', { src:'reoffer' });
  trackFunnel('open', { src:'day0', day0Route:'detail_timer', locale:'ko', variant:'mine' });
  trackFunnel('open', { src:'day0', day0Route:'detail_timer', arm:'t' });
  trackFunnel('open', { src:'day0', day0Route:'detail_timer', remind_line:1 });
  for (const src of ['hard_gate', codePurchaseSrc('hard_gate')]) {
    for (outcome of [{ ok:true, isPro:true }, { ok:false, isPro:false, cancelled:true }, { ok:false, isPro:false }]) {
      await purchase('monthly', src);
    }
  }
  assert.deepEqual(gates, Array(6).fill('hard_gate'));
  for (outcome of [{ ok:true, isPro:true }, { ok:false, isPro:false, cancelled:true }, { ok:false, isPro:false }]) {
    await purchase('monthly', codePurchaseSrc('trial_expired'));
  }
  assert.deepEqual(gates.slice(6), [undefined, undefined, undefined]);
  await new Promise(resolve => setImmediate(resolve));
  for (const url of urls) {
    await POST(new server.NextRequest(new URL(url, 'https://local.test')));
    await Promise.all(pending.splice(0));
  }
  assert.equal([...memory].find(([key]) => /:open:reoffer:android:[0-9-]+$/.test(key))?.[1], 1);
  const main = [...memory.keys()].find(k => /:open:day0:android:[0-9-]+$/.test(k))!;
  assert.equal(memory.get(main), 1);
  assert.equal(memory.get(main + ':route:detail_timer'), 1);
  assert.equal(memory.get(main + ':gate:ko:mine'), 1);
  for (const src of ['hard_gate', 'hard_gate_code', 'trial_expired_code']) for (const stage of ['buy_ok', 'buy_cancel', 'buy_err']) {
    assert.equal(memory.get(main.replace('open:day0', stage + ':' + src)), 1);
  }
});
