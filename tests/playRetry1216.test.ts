import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { hardGateRuns } from '../src/lib/app/hardGateDelay';
import { PLAY_RETRY_MORE_SRCS } from '../src/lib/app/funnelSchema';
import { expectPlayReturn, keepPlayRetryOnReturn, readPlayRetrySwitch } from '../src/lib/app/playRetry';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('Play 재시도 스위치 3개 독립 · 명시적 1만 허용, HTTP·본문·저장소 실패는 off', async t => {
  let value: unknown;
  let existing: unknown;
  let more: unknown;
  stub('@upstash/redis', { Redis: { fromEnv: () => ({ get: async (k: string) => {
    if (k === 'play-retry:more:on') {
      if (more instanceof Error) throw more;
      return more;
    }
    if (k === 'play-retry:existing:on') {
      if (existing instanceof Error) throw existing;
      return existing;
    }
    assert.equal(k, 'play-retry:on');
    if (value instanceof Error) throw value;
    return value;
  } }) } });
  const { GET } = require('../src/app/api/app/play-retry/route');
  const request = t.mock.method(globalThis, 'fetch', async () => GET());
  for (value of [null, undefined, true, 0, '0', 'on', 1, '1', new Error()]) {
    assert.equal(await readPlayRetrySwitch(), value === 1 || value === '1');
    existing = value;
    assert.equal(await readPlayRetrySwitch('hard_gate_all'), value === 1 || value === '1');
    more = value;
    assert.equal(await readPlayRetrySwitch('wl_paywall'), value === 1 || value === '1');
  }
  value = 1;
  assert.deepEqual(await (await GET()).json(), { on: true, existing: false, more: false });
  existing = 1;
  value = new Error();
  assert.deepEqual(await (await GET()).json(), { on: false, existing: true, more: false });
  existing = new Error();
  more = '1';
  assert.deepEqual(await (await GET()).json(), { on: false, existing: false, more: true });
  assert.equal((await GET()).headers.get('cache-control'), 'no-store');
  for (const reply of [() => new Response('{'), () => Response.json({ on: 'true', more: 'true' }),
    () => Response.json({ on: true, existing: true, more: true }, { status: 503 }), () => { throw Error(); }]) {
    request.mock.mockImplementation(async () => reply());
    assert.equal(await readPlayRetrySwitch(), false);
    assert.equal(await readPlayRetrySwitch('hard_gate_all'), false);
    assert.equal(await readPlayRetrySwitch('gate_first'), false);
  }
  request.mock.mockImplementation(async () => Response.json({ on: true, existing: true }));
  assert.equal(await readPlayRetrySwitch('daily_open'), false);
});

test('취소·관리 복귀의 두 이벤트만 유지하고 다음 복귀와 무관한 시트에는 적용하지 않는다', t => {
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  const offers: never[] = [];
  expectPlayReturn(offers);
  assert.equal(keepPlayRetryOnReturn([]), false);
  assert.ok(keepPlayRetryOnReturn(offers));
  now += 2000;
  assert.equal(keepPlayRetryOnReturn(offers), false);
  expectPlayReturn(offers, true);
  now += 60_000;
  assert.ok(keepPlayRetryOnReturn(offers));
  now += 100;
  assert.ok(keepPlayRetryOnReturn(offers));
  now += 2000;
  assert.equal(keepPlayRetryOnReturn(offers), false);
  expectPlayReturn(offers, true);
  now += 31 * 60_000;
  assert.equal(keepPlayRetryOnReturn(offers), false);
});

const monthly = { plan: 'monthly', priceString: '$9.99', pkg: { product: { identifier: 'monthly' } } };
const annual = { plan: 'annual', priceString: '$71.88', pricePerMonthString: '$5.99', trialDays: 7,
  pkg: { product: { identifier: 'annual', defaultOption: { freePhase: { billingPeriod: { iso8601: 'P1W' } } } } } };
const cancelled = { ok: false, isPro: false, cancelled: true };
const events: string[] = [];
const exposures: string[] = [];
const purchases: unknown[][] = [];
const discounted: unknown[] = [];
const free = { entitlements: { active: {}, all: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
const deal = { platform: 'android', priceString: '$4.99', regularPriceString: monthly.priceString, pct: 50,
  pkg: { identifier: 'monthly', offeringIdentifier: 'default', product: { identifier: 'monthly', currencyCode: 'USD' } },
  option: { id: 'monthly:discount', storeProductId: 'monthly', productId: 'subscription', isBasePlan: false } };
let fresh: object | null = deal;
let customer: () => Promise<object> = async () => free;
stub('@capacitor/core', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
stub('@revenuecat/purchases-capacitor', { Purchases: {
  syncPurchases: async () => {},
  invalidateCustomerInfoCache: async () => {}, getCustomerInfo: async () => ({ customerInfo: await customer() }),
} });
stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async () => ({ platform: 'android', customerInfo: free }) });
stub('../src/services/indiaPrepaid', { loadIndiaPrepaid: async () => 'not_in' });
let result: object = cancelled;
let managed = '', sharedPro = false, inStore = false, isPro = false, purchasePending = false;
stub('next/navigation', { useRouter: () => ({}) });
stub('../src/hooks/useProStatus', { useProStatus: () => ({
  isPro, ready: true, purchasePending, storeFlowActive: inStore,
  purchase: async (...args: unknown[]) => { purchases.push(args); return result; },
  purchaseOffer: async (offer: unknown) => { discounted.push(offer); return cancelled; },
}) });
stub('../src/lib/app/proEntitlement', { previewFlag: () => false, getProSnapshot: () => ({ isPro: sharedPro }) });
stub('../src/services/revenueCat', { initRevenueCat: async () => true, isStoreFlowActive: () => inStore, loadExpiredOffer: async () => fresh,
  isProFromCustomerInfo: (info: any) => !!info.entitlements.active.pro });
stub('../src/lib/native/capacitorBridge', { openExternalUrl: async (url: string) => { managed = url; } });
stub('../src/lib/app/funnel', { noteFunnelSrc() {}, trackFunnel: (stage: string, opts: any) => {
  if (stage === 'retry_show') exposures.push(opts.src);
  else if (stage.startsWith('retry_') || stage === 'play_cancel_reason') events.push([stage, opts.src, opts.reason].join('/'));
} });
stub('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
stub('../src/components/app/RedeemCodeLink', { RedeemCodeLink: ({ children }: { children: unknown }) => children });
for (const name of ['TrialReminderLine', 'IndiaPrepaidCard']) {
  stub('../src/components/app/' + name, { [name]: () => null });
}
require.extensions['.css'] = m => { m.exports = { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) }; };
const { ProPaywall } = require('../src/components/app/ProPaywall');

function mount(platform: string) {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  Object.assign(doc, { visibilityState: 'visible', addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target) });
  const proto = Object.getPrototypeOf(doc.documentElement);
  Object.assign(proto, { addEventListener() {}, removeEventListener() {}, dataset: {}, style: {}, focus() {} });
  doc.defaultView = { document: doc, Capacitor: { getPlatform: () => platform, isNativePlatform: () => platform !== 'web' },
    HTMLIFrameElement: class {}, location: { pathname: '', hostname: 'app.test' }, setTimeout, clearTimeout };
  Object.assign(globalThis, { window: doc.defaultView, document: doc, HTMLElement: proto.constructor, IS_REACT_ACT_ENVIRONMENT: true });
  const el = doc.createElement('div');
  const root = createRoot(el);
  const button = (name: string) => Array.from(el.getElementsByTagName('button') as ArrayLike<Element>)
    .find(b => b.textContent === name || b.getAttribute('class') === name || b.getAttribute('data-plan') === name);
  const tap = async (name: string, twice = false) => {
    const b = button(name);
    assert.ok(b, name);
    assert.equal(b.hasAttribute('disabled'), false);
    const click = (b as any)[Object.keys(b).find(k => k.startsWith('__reactProps$'))!].onClick;
    await act(async () => { const first = click(); if (twice) await click(); await first; });
  };
  return { root, el, button, tap };
}

for (const scenario of ['payment', 'price', 'more', 'more ad', 'required ad', 'day0 close', 'other', 'hardware back', 'required', 'error', 'retry error', 'no trial', 'no monthly price',
  'no free phase', 'not seven', 'ios', 'web', 'off', 'offline', 'existing', 'pro', 'pending', 'store', 'late pro', 'busy result', 'remount'] as const) {
  test('실제 ProPaywall · ' + scenario, async t => {
    hardGateRuns.leave(1);
    hardGateRuns.enter(null, true, 2_000_000);
    events.length = purchases.length = 0;
    sharedPro = false;
    isPro = scenario === 'pro';
    inStore = scenario === 'store';
    purchasePending = scenario === 'pending';
    result = scenario === 'error' ? { ok: false } : scenario === 'busy result' ? { busy: true, cancelled: true } : cancelled;
    const src = scenario === 'price' || scenario === 'day0 close' ? 'day0' : scenario === 'payment' ? 'reoffer' : scenario === 'other' ? 'reverse24' :
      scenario === 'existing' ? 'hard_gate_all' : ['required', 'required ad', 'remount', 'off', 'ios'].includes(scenario) ? 'hard_gate' :
      scenario.startsWith('more') ? 'hard_gate_onestock' : 'first_run';
    const platform = scenario === 'ios' || scenario === 'web' ? scenario : 'android';
    let reads = 0, closed = 0, dismissed = 0, exits = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url !== '/api/app/play-retry') return Response.json({ on: false });
      reads++;
      if (scenario === 'offline') throw Error();
      return Response.json({ on: scenario !== 'off' });
    });
    const offers = [monthly, scenario === 'no trial' ? { ...annual, trialDays: null } :
      scenario === 'no monthly price' ? { ...annual, pricePerMonthString: ' ' } :
      scenario === 'no free phase' ? { ...annual, pkg: monthly.pkg } :
      scenario === 'not seven' ? { ...annual, trialDays: 14 } : annual];
    const { root, el, button, tap } = mount(platform);
    const eligible = scenario === 'more ad' || scenario === 'required ad';
    const ad = { eligible, busy: false, label: '광고 보고 오늘 하루 이용', start: t.mock.fn() };
    t.after(async () => { await act(async () => root.unmount()); });
    const render = (key = '1') => act(async () => root.render(createElement(ProPaywall, {
      key, offers, src, locale: 'ko', trialHead: true, hardGate: src.startsWith('hard_gate'),
      gateExit: { tryOpen() { exits++; } }, onClose: () => closed++,
      adPass: src.startsWith('hard_gate') ? ad : undefined,
      dismissAsk: scenario.startsWith('more') ? () => dismissed++ : undefined,
    })));
    await render();
    const shown = () => el.toString().includes('data-play-retry=');
    assert.equal(shown(), false);
    if (scenario === 'store' || scenario === 'pending') {
      assert.ok(button('cta')?.hasAttribute('disabled'));
      assert.equal(purchases.length, 0);
      return;
    }
    if (scenario === 'price') await tap('monthly');
    const before = el.toString();
    if (scenario === 'late pro') sharedPro = true;
    await tap('cta');
    if (['ios', 'web', 'pro'].includes(scenario)) assert.equal(reads, 0);
    if (scenario === 'existing') assert.ok(reads > 0);
    if (['ios', 'web', 'existing', 'pro', 'late pro', 'busy result', 'off', 'offline', 'error'].includes(scenario)) {
      assert.equal(shown(), false);
      assert.deepEqual(events, []);
      if (scenario === 'ios' || scenario === 'off') {
        assert.equal(exits, 1);
        assert.equal(el.toString(), before);
      }
      return;
    }
    assert.ok(shown());
    assert.equal(exits, 0);
    if (scenario.startsWith('no ') || scenario === 'not seven') {
      assert.equal(button('가격이 부담돼요'), undefined);
      return;
    }
    if (scenario === 'day0 close') {
      await tap('아직 더 써 보고 싶어요');
      assert.equal(closed, 1);
      assert.deepEqual(events, ['play_cancel_reason/day0/more']);
    } else if (scenario === 'hardware back') {
      await act(async () => { assert.equal(document.dispatchEvent(new Event('app:prepaid-back', { cancelable: true })), false); });
      assert.deepEqual(events, ['play_cancel_reason/first_run/other']);
    } else if (eligible) {
      const target = button(ad.label)!;
      const actions: string[] = [];
      for (const method of ['scrollIntoView', 'focus']) Object.assign(target, { [method]: () => {
        assert.equal(shown(), false);
        for (let node: Element | null = target; node; node = node.parentElement ?? node.parentNode as Element | null)
          assert.equal(node.hasAttribute('inert'), false);
        actions.push(method);
      } });
      await tap('아직 더 써 보고 싶어요', true);
      assert.deepEqual(actions, ['scrollIntoView', 'focus']);
      assert.equal(dismissed + closed + exits + ad.start.mock.callCount(), 0);
      assert.deepEqual(events, ['play_cancel_reason/' + src + '/more']);
      await tap(ad.label);
      assert.equal(ad.start.mock.callCount(), 1);
    } else if (scenario === 'more' || scenario === 'required') {
      await tap('아직 더 써 보고 싶어요');
      assert.equal(dismissed, Number(scenario === 'more'));
      assert.equal(closed + exits, 0);
      assert.deepEqual(events, ['play_cancel_reason/' + src + '/more']);
    } else if (scenario === 'other' || scenario === 'remount') {
      await tap('기타 / 닫기');
      assert.deepEqual(events, ['play_cancel_reason/' + src + '/other']);
      if (scenario === 'remount') { await render('2'); await tap('cta'); assert.equal(exits, 1); }
    } else if (scenario === 'price') {
      await tap('가격이 부담돼요');
      assert.ok(el.textContent.includes('연간 · 월 $5.99'));
      assert.ok(el.textContent.includes('연 $71.88'));
      result = { ok: true, isPro: true };
      await tap('retryPrimary', true);
      assert.equal(purchases.length, 2);
      assert.equal(purchases[0][2], monthly.pkg);
      assert.equal(purchases[1][2], annual.pkg);
      assert.deepEqual(events, ['play_cancel_reason/day0/price', 'retry_cta/day0/price', 'retry_ok/day0/price']);
    } else {
      await tap('결제 수단이 없어요', true);
      await tap('Play 결제 수단 관리');
      assert.equal(managed, 'https://play.google.com/store/paymentmethods');
      assert.ok(keepPlayRetryOnReturn(offers as any));
      if (scenario === 'retry error') result = { ok: false, isPro: false };
      await tap('다시 시도', true);
      assert.equal(keepPlayRetryOnReturn(offers as any), false);
      assert.equal(purchases.length, 2);
      assert.equal(purchases[0][2], purchases[1][2]);
      assert.deepEqual(events, ['play_cancel_reason/' + src + '/payment', 'retry_cta/' + src + '/payment',
        ...(scenario === 'payment' ? ['retry_cancel/' + src + '/payment'] : [])]);
      result = cancelled;
      await tap('cta');
    }
    assert.equal(shown(), false);
  });
}

async function cancelledSheet(t: import('node:test').TestContext, discount = false) {
  const gate = require('../src/lib/app/gatePaywall');
  const previous = gate.storeProSignal;
  gate.storeProSignal = gate.createStoreProSignal();
  t.after(() => { gate.storeProSignal = previous; });
  hardGateRuns.leave(1);
  hardGateRuns.enter(null, true, 2_000_000);
  events.length = purchases.length = discounted.length = 0;
  sharedPro = isPro = inStore = purchasePending = false;
  result = cancelled;
  customer = async () => free;
  fresh = deal;
  let on = true;
  t.mock.method(globalThis, 'fetch', async (url: string) => Response.json({ on: url === '/api/app/play-retry' && on }));
  const view = mount('android');
  t.after(async () => { await act(async () => view.root.unmount()); });
  const render = (offers: object[] = [monthly, annual], show = discount) => act(async () => {
    view.root.render(createElement(ProPaywall, {
      offers, src: 'hard_gate', locale: 'ko', hardGate: true, trialHead: true, onClose() {},
      gateExit: { offer: show ? deal : null, stillShowing: () => show, tryOpen() {} },
    }));
  });
  await render();
  if (discount) await view.tap('monthly-offer');
  await view.tap('cta');
  const shown = () => view.el.toString().includes('data-play-retry=');
  assert.ok(shown());
  const resume = async () => act(async () => { document.dispatchEvent(new Event('app:resume')); });
  return { ...view, render, shown, resume, off: () => { on = false; } };
}

for (const change of ['removed', 'ineligible', 'package', 'product', 'offering', 'option', 'price', 'same'] as const) {
  test('관문 할인 취소 → 결제 수단 관리 → ' + change, async t => {
    const { tap, button, render, resume, shown } = await cancelledSheet(t, true);
    assert.equal(button('가격이 부담돼요'), undefined);
    await tap('결제 수단이 없어요');
    await tap('Play 결제 수단 관리');
    if (change === 'removed') await render([monthly, annual], false);
    if (change === 'ineligible') fresh = null;
    if (change === 'package') fresh = { ...deal, pkg: { ...deal.pkg, identifier: 'other' } };
    if (change === 'product') fresh = { ...deal, pkg: { ...deal.pkg, product: { ...deal.pkg.product, identifier: 'other' } } };
    if (change === 'offering') fresh = { ...deal, pkg: { ...deal.pkg, offeringIdentifier: 'other' } };
    if (change === 'option') fresh = { ...deal, option: { ...deal.option, id: 'monthly:other' } };
    if (change === 'price') fresh = { ...deal, priceString: '$5.99' };
    if (change === 'same') fresh = structuredClone(deal);
    await resume();
    if (change !== 'removed') await tap('다시 시도', true);
    assert.equal(purchases.length, 0);
    assert.equal(discounted.length, change === 'same' ? 2 : 1);
    assert.equal(button('다시 시도'), undefined);
    assert.equal(button('Play 결제 수단 관리'), undefined);
    if (change === 'same') assert.equal(discounted[1], fresh);
    else {
      assert.ok(shown());
      assert.deepEqual(events, ['play_cancel_reason/hard_gate/payment']);
      await tap('닫기');
    }
    assert.equal(shown(), false);
  });
}

for (const change of ['sdk', 'shared during read', 'sdk error', 'discount pro', 'switch off', 'resume off', 'dismiss during read'] as const) {
  test('재시도 직전 확인 · ' + change, async t => {
    const { tap, shown, resume, off, button } = await cancelledSheet(t, change === 'discount pro');
    await tap('결제 수단이 없어요');
    await tap('Play 결제 수단 관리');
    if (change === 'resume off') off();
    await resume();
    if (change === 'switch off') off();
    let reads = 0;
    let release: () => void = () => {};
    customer = async () => {
      reads++;
      if (change === 'sdk error') throw Error();
      if (change === 'shared during read') sharedPro = true;
      if (change === 'dismiss during read') await new Promise<void>(resolve => { release = resolve; });
      return change === 'sdk' || change === 'discount pro' ? { entitlements: { active: { pro: {} } } } : free;
    };
    if (change === 'dismiss during read') {
      const btn = button('다시 시도') as any;
      let done: Promise<void>;
      await act(async () => { done = btn[Object.keys(btn).find(k => k.startsWith('__reactProps$'))!].onClick(); });
      assert.ok(button('다시 시도')?.hasAttribute('disabled'));
      await tap('닫기');
      await act(async () => { release(); await done; });
    } else if (change !== 'resume off') await tap('다시 시도', true);
    assert.equal(reads, change === 'resume off' ? 0 : 1);
    if (change === 'sdk' || change === 'discount pro') assert.ok(require('../src/lib/app/gatePaywall').storeProSignal.active());
    assert.equal(shown(), false);
    assert.equal(purchases.length + discounted.length, 1);
    assert.deepEqual(events, ['play_cancel_reason/hard_gate/payment']);
  });
}

test('복귀 동기화 중 잠금 → 무료 확인 뒤에만 재시도', async t => {
  const { tap, button, resume } = await cancelledSheet(t);
  await tap('결제 수단이 없어요');
  const sync = require('../src/lib/app/foregroundProSync');
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(require('../src/services/revenueCat'), 'initRevenueCat', async () => { await waiting; return true; });
  const config = require('../src/config/iap');
  const initial = config.IAP_LIVE;
  config.IAP_LIVE = true;
  t.after(() => { config.IAP_LIVE = initial; });
  await sync.startForegroundProSync();
  await resume();
  assert.ok(button('다시 시도')?.hasAttribute('disabled'));
  assert.equal(purchases.length, 1);
  await act(async () => { release(); });
  assert.equal(button('다시 시도')?.hasAttribute('disabled'), false);
  await tap('다시 시도');
  assert.equal(purchases.length, 2);
});

for (const mode of ['exact', 'next off', 'next on', 'stale choice'] as const) {
  test('장기 복귀 · ' + mode, async t => {
    const { tap, shown, button, render, resume, off } = await cancelledSheet(t);
    const old = button('결제 수단이 없어요') as any;
    const stale = old[Object.keys(old).find(k => k.startsWith('__reactProps$'))!].onClick;
    if (mode !== 'stale choice') await tap('결제 수단이 없어요');
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    document.dispatchEvent(new Event('app:pause'));
    hardGateRuns.leave(now);
    now += 30 * 60_000 + Number(mode !== 'exact');
    hardGateRuns.enter(null, true, now);
    if (mode === 'next off') off();
    await resume();
    await render();
    assert.equal(shown(), false);
    await act(async () => stale());
    assert.equal(events.length, Number(mode !== 'stale choice'));
    await tap('cta');
    assert.equal(shown(), mode !== 'next off');
    if (shown()) {
      await tap('기타 / 닫기', true);
      await tap('cta');
      assert.equal(shown(), false);
      assert.equal(events.length, mode === 'stale choice' ? 1 : 2);
    }
  });
}

test('가격 사유 선택 후 7일 체험 소실 · 빈 가격과 버튼이 남거나 다시 나타나지 않는다', async t => {
  const { tap, button, shown, render } = await cancelledSheet(t);
  await tap('가격이 부담돼요');
  const old = button('retryPrimary') as any;
  const retry = old[Object.keys(old).find(k => k.startsWith('__reactProps$'))!].onClick;
  await render([monthly]);
  assert.equal(shown(), false);
  assert.equal(button('retryPrimary'), undefined);
  await render();
  await act(async () => retry());
  assert.equal(shown(), false);
  assert.equal(purchases.length, 1);
  assert.deepEqual(events, ['play_cancel_reason/hard_gate/price']);
});

test('할인 취소 · 표시 때와 최초 구매 때의 옵션이 다르면 재시도 없음', async t => {
  const { tap, shown, render } = await cancelledSheet(t);
  await tap('기타 / 닫기');
  hardGateRuns.leave(1);
  hardGateRuns.enter(null, true, 2_000_000);
  fresh = { ...deal, option: { ...deal.option, id: 'monthly:another' } };
  await render([monthly, annual], true);
  await tap('monthly-offer');
  await tap('cta');
  assert.equal(discounted.length, 1);
  assert.equal(shown(), false);
});

test('공유 PRO가 시트 표시 중 먼저 도착하면 닫고 이전 버튼도 무효', async t => {
  const { tap, shown, button } = await cancelledSheet(t);
  await tap('결제 수단이 없어요');
  const b = button('다시 시도') as any;
  const retry = b[Object.keys(b).find(k => k.startsWith('__reactProps$'))!].onClick;
  await act(async () => { require('../src/lib/app/gatePaywall').storeProSignal.mark(); });
  assert.equal(shown(), false);
  await act(async () => retry());
  assert.equal(purchases.length, 1);
});

test('체험 구매 전 SDK 확인은 한 번만 하고 구매 후에는 다시 읽는다', async t => {
  const { tap } = await cancelledSheet(t);
  window.location.pathname = '/ko/app-view';
  await tap('가격이 부담돼요');
  const reads: number[] = [];
  customer = async () => { reads.push(purchases.length); return free; };
  result = { ok: true, isPro: true };
  await tap('retryPrimary');
  assert.deepEqual(reads, [1, 2]);
  assert.equal(purchases[1][2], annual.pkg);
});

test('재시도 SDK 대기 중 연간 체험이 사라지면 구매가 시작되지 않는다', async t => {
  const { tap, button, shown, render } = await cancelledSheet(t);
  await tap('가격이 부담돼요');
  let release!: () => void;
  customer = async () => { await new Promise<void>(resolve => { release = resolve; }); return free; };
  const btn = button('retryPrimary') as any;
  let done!: Promise<void>;
  await act(async () => { done = btn[Object.keys(btn).find(k => k.startsWith('__reactProps$'))!].onClick(); });
  await render([monthly]);
  await act(async () => { release(); await done; });
  assert.equal(shown(), false);
  assert.equal(purchases.length, 1);
});

const weekModes = ['payment', 'price', 'off', 'switch off', 'pro', 'late pro', 'sdk pro', 'pending', 'sync failed', 'hidden',
  'covered', 'no trial', 'no phase', 'discount', 'price changed', 'product changed', 'option changed', 'expired', 'remount', 'error', 'another source'] as const;
for (const src of ['hard_gate_all', ...PLAY_RETRY_MORE_SRCS] as const) {
  const existing = src === 'hard_gate_all';
  const trialHead = existing || src === 'daily_open' || src === 'trial_announce';
  const modes = existing || src === 'wl_paywall' ? weekModes : ['payment', 'off'] as const;
  for (const mode of modes) test(src + ' · ' + mode, async t => {
    // 기존 설치는 신규 회차를 생성하지 않는다.
    t.mock.getter(hardGateRuns, 'current', () => null);
    const gate = require('../src/lib/app/gatePaywall');
    const prev = gate.storeProSignal;
    gate.storeProSignal = gate.createStoreProSignal();
    t.after(() => { gate.storeProSignal = prev; });
    exposures.length = events.length = purchases.length = discounted.length = 0;
    sharedPro = inStore = false;
    isPro = mode === 'pro';
    purchasePending = mode === 'pending';
    result = mode === 'error' ? { ok: false, isPro: false } : cancelled;
    customer = async () => mode === 'sdk pro' ? { entitlements: { active: { pro: {} } } } : free;
    fresh = deal;
    const week = { ...monthly, trialDays: 7, pkg: { product: { ...annual.pkg.product, identifier: 'monthly' } } };
    const offers = [mode === 'no trial' ? monthly : mode === 'no phase' ? { ...monthly, trialDays: 7 } : week, annual];
    const refreshed = structuredClone(offers);
    if (mode === 'price changed') refreshed[0].priceString = '$11';
    if (mode === 'product changed') refreshed[0].pkg.product.identifier = 'changed';
    if (mode === 'option changed') Object.assign(refreshed[0].pkg.product, { defaultOption: { ...annual.pkg.product.defaultOption, id: 'changed' } });
    if (mode === 'expired') Object.assign(refreshed[0], { trialDays: null });
    const rc = require('../src/services/revenueCat');
    rc.getProOffers = async () => refreshed;
    if (mode === 'sync failed') t.mock.method(require('../src/lib/app/foregroundProSync'), 'foregroundSyncState', () => 'failed');
    let enabled = mode !== 'off', exits = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(url === '/api/app/play-retry'
      ? { on: !enabled, existing: existing ? enabled : !enabled, more: existing ? !enabled : enabled } : { on: false }));
    const { root, tap, el, button } = mount('android');
    t.after(async () => { await act(async () => root.unmount()); });
    const render = (key: string) => act(async () => root.render(createElement(ProPaywall, {
      key, offers, ...(src === 'wl_paywall' ? { lead: 'watchlist' } : { src }),
      hardGate: existing, trialHead, locale: 'ko', onClose() {},
      gateExit: { offer: mode === 'discount' ? deal : null, stillShowing: () => true, tryOpen() { exits++; } },
    })));
    const shown = () => el.toString().includes('data-play-retry=');
    await render('a');
    if (mode === 'pending') { assert.ok(button('cta')?.hasAttribute('disabled')); return; }
    if (mode === 'discount') await tap('monthly-offer');
    else if (!trialHead || mode === 'no trial' || mode === 'no phase') await tap('monthly');
    if (mode === 'late pro') sharedPro = true;
    if (mode === 'hidden') Object.assign(document, { visibilityState: 'hidden' });
    if (mode === 'covered') Object.assign(document, { querySelectorAll: () => [{}] });
    await tap('cta');
    if (['off', 'error', 'pro', 'late pro', 'sync failed', 'hidden', 'covered', 'no trial', 'no phase', 'discount'].includes(mode)) {
      assert.equal(shown(), false);
      assert.deepEqual(exposures, []);
      if (mode === 'off') assert.equal(exits, existing ? 1 : 0);
      if (mode === 'discount') assert.equal(discounted.length, 1);
      return;
    }
    assert.ok(shown());
    assert.equal(exits, 0);
    assert.deepEqual(exposures, [src]);
    assert.equal(purchases.length, 1);
    if (mode === 'another source') {
      await tap('기타 / 닫기');
      t.mock.method(globalThis, 'fetch', async () => Response.json({ on: true, existing: true, more: true }));
      await act(async () => root.render(createElement(ProPaywall, {
        key: 'other', offers, src: existing ? 'daily_open' : 'hard_gate_all', hardGate: !existing, trialHead: true, locale: 'ko', onClose() {},
      })));
      await tap('cta');
      assert.equal(purchases.length, 2);
      assert.equal(shown(), false);
      assert.deepEqual(exposures, [src]);
      return;
    }
    if (mode === 'remount') {
      await tap('기타 / 닫기');
      await render('b');
      let now = Date.now();
      t.mock.method(Date, 'now', () => now);
      for (const gap of [1000, 30 * 60_000]) {
        document.dispatchEvent(new Event('app:pause'));
        now += gap;
        await act(async () => { document.dispatchEvent(new Event('app:resume')); });
        await tap('cta');
        assert.equal(shown(), gap > 1000);
      }
      assert.equal(exposures.length, 2);
      await act(async () => root.render(null));
      document.dispatchEvent(new Event('app:pause'));
      now += 31 * 60_000;
      document.dispatchEvent(new Event('app:resume'));
      await render('c');
      await tap('cta');
      assert.equal(shown(), true);
      assert.equal(exposures.length, 3);
      return;
    }
    const price = mode === 'price';
    await tap(price ? '가격이 부담돼요' : '결제 수단이 없어요');
    assert.equal(purchases.length, 1);
    if (mode === 'switch off') enabled = false;
    if (price) result = { ok: true, isPro: true };
    await tap('retryPrimary', true);
    assert.equal(shown(), false);
    const bought = price || mode === 'payment';
    assert.equal(purchases.length, bought ? 2 : 1);
    if (bought) assert.equal(purchases[1][2], refreshed[Number(price)].pkg);
    assert.deepEqual(events.map(e => e.split('/').slice(0, 2).join('/')), ['play_cancel_reason/' + src,
      ...(bought ? ['retry_cta/' + src, (price ? 'retry_ok/' : 'retry_cancel/') + src] : [])]);
  });
}

test('만료 체험자 할인 카드 취소는 관문 밖 재시도에서 제외', async t => {
  exposures.length = purchases.length = discounted.length = 0;
  sharedPro = isPro = inStore = purchasePending = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ on: true, existing: true, more: true }));
  const { root, tap, el } = mount('android');
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(createElement(ProPaywall, {
    offers: [monthly, annual], src: 'trial_expired', locale: 'ko', onClose() {},
    context: { title: '', lede: '', cta: '', sections: [] }, discountOffer: deal,
  })));
  await tap('cta');
  assert.deepEqual(discounted, [deal]);
  assert.equal(purchases.length, 0);
  assert.deepEqual(exposures, []);
  assert.doesNotMatch(el.toString(), /data-play-retry=/);
});
