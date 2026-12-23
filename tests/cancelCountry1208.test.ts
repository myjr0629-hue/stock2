import assert from 'node:assert/strict';
import type Module from 'node:module';
import test from 'node:test';
import { cancelCountry, etDay, PREPAID_HIDDEN_REASONS, PREPAID_SKIP_REASONS } from '../src/lib/app/funnelSchema';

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

test('Android 구매 취소는 기존 buy_cancel 을 즉시 보내고 국가는 별도 cancel_country 로, 1.5초 뒤 늦은 응답은 xx', async t => {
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
      ['buy_cancel', 'hard_gate_onestock', null],
      ...(os === 'android' ? [['cancel_country', 'hard_gate_onestock', 'IN']] : []),
    ]);
    assert.equal(calls, Number(os === 'android'));
  }
  const { trackFunnelOutcome } = require('../src/lib/app/funnel');
  read = async () => ({ countryCode: 'CAN' });
  trackFunnelOutcome('buy', cancelled);
  await flush();
  read = async () => { throw Error(); };
  trackFunnelOutcome('buy', cancelled);
  await flush();
  let finish!: (v: { countryCode: string }) => void;
  read = () => new Promise(resolve => { finish = resolve; });
  assert.equal(trackFunnelOutcome('buy', cancelled), undefined);
  await flush();
  // The existing cancel beacon left immediately, before the storefront answered.
  assert.deepEqual(beacons.map(q => q.get('st')), ['buy_cancel', 'cancel_country', 'buy_cancel', 'cancel_country', 'buy_cancel']);
  t.mock.timers.tick(1499);
  await flush();
  assert.equal(beacons.length, 5);
  t.mock.timers.tick(1);
  await flush();
  finish({ countryCode: 'US' });
  await flush();
  assert.deepEqual(beacons.filter(q => q.get('st') === 'cancel_country').map(q => q.get('country')), ['CA', 'xx', 'xx']);
});

test('실제 카드 조회에서 사유를 구분하되 오퍼링·패키지·상품 문제는 기존 prepaid_hidden_mismatch 합계를 유지하고 재마운트는 한 번만 센다', async t => {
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
  function mount() {
    assert.equal(IndiaPrepaidCard({ shown: { current: false } }), null);
    return effect();
  }
  for (const os of ['ios', 'web']) {
    platform(os);
    const cleanup = mount();
    await flush();
    cleanup();
  }
  assert.deepEqual([storefrontReads, offeringReads, events.length], [0, 0, 0]);
  platform('android');
  for (const reason of [...PREPAID_SKIP_REASONS, ...PREPAID_HIDDEN_REASONS]) {
    mode = reason;
    mount()(); // StrictMode cleanup before the load settles: no report.
    // The card mounts again after each cancel: one report per settled lookup, as on origin/main.
    for (let attempt = 0; attempt < 2; attempt++) {
      const cleanup = mount();
      await flush();
      doc.dispatchEvent(new Event('visibilitychange'));
      cleanup();
    }
    const one = [(PREPAID_SKIP_REASONS as readonly string[]).includes(reason) ? 'prepaid_skip' : 'prepaid_hidden_mismatch', reason];
    assert.deepEqual(events.splice(0), [one, one]);
  }
  assert.deepEqual(displayed, []);
  mode = 'valid';
  const cleanup = mount(); // A previous skip must still allow a later valid offer to appear.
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
  const openKey = `fxp:open:other:android:${first}`;
  await hit('open'); await hit('open', 'remind_line=1');
  assert.equal(writes.get(openKey), 1);
  assert.equal(writes.get(openKey + ':remind_line:1'), 1);
  await hit('cancel_country', 'country=IND');
  await hit('prepaid_skip', 'reason=not_in');
  // Before any country event: the row says «no record», not a column of zeros.
  {
    const rows = await androidCancelRows('fxp', ['2026-01-01'], async (keys: string[]) => keys.map(k => writes.get(k)), { n: 0 });
    assert.match(rows[0], /기록 없음/); assert.match(rows[1], /기록 없음/);
  }
  t.mock.timers.tick(86400000);
  const today = etDay();
  const allowed = 'IN US KR JP ID PH BR GB DE VN PK BD NG EG TR MX CA AU'.split(' ');
  for (const country of allowed) {
    assert.equal(cancelCountry(country.toLowerCase()), country);
    await hit('cancel_country', 'country=' + country);
  }
  assert.deepEqual(['CAN', 'aus', 'FRA'].map(cancelCountry), ['CA', 'AU', 'other']);
  await hit('cancel_country', 'country=FR');
  await hit('cancel_country'); // No field → xx.
  await hit('buy_cancel', 'country=KR'); // The cancel beacon itself never writes a country.
  for (const reason of PREPAID_SKIP_REASONS) await hit('prepaid_skip', 'reason=' + reason);
  for (const reason of PREPAID_HIDDEN_REASONS) await hit('prepaid_hidden_mismatch', 'reason=' + reason);
  await hit('prepaid_hidden_mismatch');
  await hit('cancel_country', 'country=US', 'ios');
  await hit('buy_ok', 'country=IN&reason=error');
  const snapshot = new Map(writes);
  await hit('prepaid_skip', 'reason=not_android');
  await hit('prepaid_skip', 'reason=arbitrary');
  await hit('prepaid_skip', 'reason=error', 'ios');
  await hit('prepaid_skip', 'reason=no_offering');
  assert.deepEqual(writes, snapshot);
  assert.equal(writes.get('fxp:prepaid_hidden_mismatch:other:android:' + today), 4, 'existing total keeps offering/package/product problems');
  assert.equal(writes.get('fxp:buy_cancel:other:android:' + today), 1);
  for (const days of [1, 7]) {
    const dates = Array.from({ length: days }, (_, i) => etDay(new Date(Date.now() - i * 86400000)));
    assert.equal(dates.includes(first), days === 7);
    const rows = await androidCancelRows('fxp', dates, async (keys: string[]) => keys.map(k => writes.get(k)), { n: 0 });
    const india = days === 7 ? 2 : 1;
    assert.deepEqual(rows, [
      '안드 결제창 취소 국가: ' + [...allowed, 'other', 'xx'].map(cc => cc + ' ' + (cc === 'IN' ? india : 1)).join(' · '),
      '인도 선불 미노출 이유: not_in ' + india + ' · error 1 · no_offering 1 · no_package 1 · mismatch 1',
    ]);
  }
  // The country breakdown never rewrites the shared version table (the buy_cancel entry survives).
  assert.ok(!Object.keys((writes.get('fxp:v:' + today) as Record<string, number>) || {}).some(f => f.startsWith('cancel_country|') || f.startsWith('prepaid_skip|')));
  assert.equal(Object.entries(writes.get('fxp:v:' + today) as Record<string, number>).filter(([f]) => f.startsWith('buy_cancel|android|')).reduce((n, [, c]) => n + c, 0), 1);
  // Midnight: cancel at 23:59:59.6 ET, country 1s later with lag=1000 → same day as the cancel.
  const jp = (day: string) => Number(writes.get('fxp:buy_cancel:android:' + day + ':country:JP')) || 0;
  const [d8, d9] = [jp('2026-12-08'), jp('2026-12-09')];
  t.mock.timers.setTime(new Date('2026-12-09T05:00:00.600Z').getTime());
  await hit('cancel_country', 'country=JP&lag=1000');
  assert.deepEqual([jp('2026-12-08') - d8, jp('2026-12-09') - d9], [1, 0]);
  // lag is clamped to 5s: a forged huge lag cannot move it further back.
  await hit('cancel_country', 'country=JP&lag=99999999');
  assert.deepEqual([jp('2026-12-08') - d8, jp('2026-12-09') - d9], [2, 0]);
  t.mock.timers.setTime(new Date('2026-12-09T05:00:06Z').getTime());
  await hit('cancel_country', 'country=JP&lag=99999999');
  assert.deepEqual([jp('2026-12-08') - d8, jp('2026-12-09') - d9], [2, 1]);
});
