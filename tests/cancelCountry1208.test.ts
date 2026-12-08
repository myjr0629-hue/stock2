import assert from 'node:assert/strict';
import type Module from 'node:module';
import test from 'node:test';
import { cancelCountry, etDay, PREPAID_SKIP_REASONS } from '../src/lib/app/funnelSchema';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
function platform(name: string) {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    Capacitor: { isNativePlatform: () => name !== 'web', getPlatform: () => name },
  } });
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test('Android 구매 취소 결과 한 건에만 국가를 붙이고, 1.5초 뒤 늦은 응답은 무시한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  mockModule('@capacitor/app', { App: { getInfo: async () => ({ version: '1.2' }) } });
  const beacons: URLSearchParams[] = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    sendBeacon(url: string) { beacons.push(new URL(url, 'https://local.test').searchParams); return true; },
  } });
  let read = async () => ({ countryCode: ' ind ' });
  let calls = 0;
  mockModule('@revenuecat/purchases-capacitor', { Purchases: { getStorefront() { calls++; return read(); } } });
  const cancelled = { ok: false, isPro: false, cancelled: true };
  for (const os of ['web', 'ios', 'android']) {
    platform(os);
    for (const module of ['../src/lib/app/funnelBeacon', '../src/lib/app/funnel']) delete require.cache[require.resolve(module)];
    const { trackFunnelOutcome } = require('../src/lib/app/funnel');
    trackFunnelOutcome('restore', cancelled, 'settings');
    trackFunnelOutcome('buy', { ok: true, isPro: true }, 'settings');
    trackFunnelOutcome('buy', cancelled, 'hard_gate_onestock');
    await flush();
    assert.deepEqual(beacons.splice(0).map(q => [q.get('st'), q.get('s'), q.get('country')]), [
      ['restore_err', 'settings', null], ['buy_ok', 'settings', null],
      ['buy_cancel', 'hard_gate_onestock', os === 'android' ? 'IN' : null],
    ]);
    assert.equal(calls, Number(os === 'android'));
  }
  const { trackFunnelOutcome } = require('../src/lib/app/funnel');
  read = async () => ({ countryCode: 'CA' });
  trackFunnelOutcome('buy', cancelled);
  await flush();
  read = async () => { throw Error(); };
  trackFunnelOutcome('buy', cancelled);
  await flush();
  let finish!: (v: { countryCode: string }) => void;
  read = () => new Promise(resolve => { finish = resolve; });
  assert.equal(trackFunnelOutcome('buy', cancelled), undefined);
  await flush();
  t.mock.timers.tick(1499);
  await flush();
  assert.equal(beacons.length, 2);
  t.mock.timers.tick(1);
  await flush();
  finish({ countryCode: 'US' });
  await flush();
  assert.deepEqual(beacons.map(q => q.get('country')), ['other', 'xx', 'xx']);
});

test('실제 카드 조회에서 네 사유와 상품 불일치를 구분하고 같은 시트 재마운트는 한 번만 센다', async t => {
  const react = require('react');
  const events: unknown[][] = [];
  const displayed: unknown[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  let effect!: () => () => void;
  t.mock.method(react, 'useEffect', (fn: typeof effect) => { effect = fn; });
  t.mock.method(react, 'useLayoutEffect', () => {});
  t.mock.method(react, 'useRef', (current: unknown) => ({ current }));
  t.mock.method(react, 'useState', () => [null, (offer: unknown) => displayed.push(offer)]);
  mockModule('@capacitor/app', { App: { getInfo: async () => ({ version: '1.2' }) } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    sendBeacon(url: string) {
      const q = new URL(url, 'https://local.test').searchParams;
      events.push([q.get('st'), q.get('reason')]);
      return true;
    },
  } });
  require.extensions['.css'] = () => {};
  const { IndiaPrepaidCard } = require('../src/components/app/IndiaPrepaidCard');
  let mode = '';
  let storefrontReads = 0, offeringReads = 0;
  const id = 'com.signumhq.app.pro.monthly';
  const option = { productId: id, id: 'prepaid-1w-in', storeProductId: id + ':prepaid-1w-in', isBasePlan: true, isPrepaid: true, billingPeriod: { iso8601: 'P1W' } };
  const product = { identifier: option.storeProductId, currencyCode: 'INR', priceString: '₹60', defaultOption: option };
  mockModule('@revenuecat/purchases-capacitor', { Purchases: {
    getStorefront() { storefrontReads++; return { countryCode: mode === 'not_in' ? 'US' : 'IN' }; },
    getOfferings() {
      offeringReads++;
      if (mode === 'error') throw Error();
      if (mode === 'no_offering') return { all: {} };
      const packages = mode === 'no_package' ? [] : [{ identifier: 'india_prepaid_7d', product: mode === 'mismatch' ? {} : product }];
      return { all: { india_prepaid: { availablePackages: packages } } };
    },
  } });
  function mount(hiddenReported: { current: boolean }) {
    assert.equal(IndiaPrepaidCard({ hiddenReported, shown: { current: false } }), null);
    return effect();
  }
  for (const os of ['ios', 'web']) {
    platform(os);
    const cleanup = mount({ current: false });
    await flush();
    cleanup();
  }
  assert.deepEqual([storefrontReads, offeringReads, events.length], [0, 0, 0]);
  platform('android');
  for (const reason of [...PREPAID_SKIP_REASONS, 'mismatch']) {
    mode = reason;
    const sheet = { current: false };
    mount(sheet)(); // StrictMode cleanup before the load settles.
    for (let attempt = 0; attempt < 2; attempt++) {
      const cleanup = mount(sheet);
      await flush();
      doc.dispatchEvent(new Event('visibilitychange'));
      cleanup();
    }
    assert.deepEqual(events.splice(0), [[reason === 'mismatch' ? 'prepaid_hidden_mismatch' : 'prepaid_skip', reason]]);
  }
  assert.deepEqual(displayed, []);
  mode = 'valid';
  const cleanup = mount({ current: true }); // A previous skip must still allow a later valid offer to appear.
  await flush();
  cleanup();
  assert.deepEqual(displayed, [{ option, priceString: product.priceString }]);
  assert.deepEqual(events, []);
});

test('수집 경로의 닫힌 값만 1일·7일 두 줄에 합산하고 구매 직전 불일치를 미노출에서 제외한다', async t => {
  const writes = new Map<string, unknown>();
  const pending: Promise<void>[] = [];
  mockModule('../src/services/redisClient', {
    getFromCache: async (key: string) => writes.get(key),
    setInCache: async (key: string, value: unknown) => writes.set(key, value),
  });
  mockModule('next/server', { NextResponse: Response, after: (f: () => Promise<void>) => pending.push(f()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { androidCancelRows } = require('../scripts/mkt-funnel.js');
  async function hit(stage: string, fields = '', os = 'android') {
    const q = new URLSearchParams('st=' + stage + '&s=other&p=' + os + '&' + fields);
    assert.equal((await POST({ nextUrl: { searchParams: q }, headers: new Headers() })).status, 204);
    await Promise.all(pending.splice(0));
  }
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T15:00:00Z') });
  const first = etDay();
  await hit('buy_cancel', 'country=IND');
  await hit('prepaid_skip', 'reason=not_in');
  t.mock.timers.tick(86400000);
  const today = etDay();
  const allowed = 'IN US KR JP ID PH BR GB DE VN PK BD NG EG TR MX'.split(' ');
  for (const country of allowed) {
    assert.equal(cancelCountry(country.toLowerCase()), country);
    await hit('buy_cancel', 'country=' + country);
  }
  await hit('buy_cancel', 'country=FR');
  await hit('buy_cancel'); // Older shell with no field.
  for (const reason of PREPAID_SKIP_REASONS) await hit('prepaid_skip', 'reason=' + reason);
  await hit('prepaid_hidden_mismatch', 'reason=mismatch');
  await hit('prepaid_hidden_mismatch');
  await hit('buy_cancel', 'country=US', 'ios');
  await hit('buy_ok', 'country=IN&reason=error');
  const snapshot = new Map(writes);
  await hit('prepaid_skip', 'reason=not_android');
  await hit('prepaid_skip', 'reason=arbitrary');
  await hit('prepaid_skip', 'reason=error', 'ios');
  assert.deepEqual(writes, snapshot);
  assert.equal(writes.get('fxp:prepaid_hidden_mismatch:other:android:' + today), 2);
  for (const days of [1, 7]) {
    const dates = Array.from({ length: days }, (_, i) => etDay(new Date(Date.now() - i * 86400000)));
    assert.equal(dates.includes(first), days === 7);
    const rows = await androidCancelRows('fxp', dates, async (keys: string[]) => keys.map(k => writes.get(k)), { n: 0 });
    const india = days === 7 ? 2 : 1;
    assert.deepEqual(rows, [
      '안드 결제창 취소 국가: ' + [...allowed, 'other', 'xx'].map(cc => cc + ' ' + (cc === 'IN' ? india : 1)).join(' · '),
      '인도 선불 미노출 이유: not_in ' + india + ' · no_offering 1 · no_package 1 · error 1 · mismatch 1',
    ]);
  }
});
