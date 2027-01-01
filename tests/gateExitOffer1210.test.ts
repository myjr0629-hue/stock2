import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRO_MONTHLY_PRODUCT_ID } from '../src/config/iap';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const clean = { entitlements: { all: {}, active: {} }, activeSubscriptions: [], allPurchasedProductIdentifiers: [], nonSubscriptionTransactions: [] };
const cap = { platform: 'android', isNativePlatform: () => cap.platform !== 'web', getPlatform: () => cap.platform };
const values = new Map<string, string>();
const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
Object.assign(globalThis, { window: { Capacitor: cap, localStorage: storage }, document: { visibilityState: 'visible' } });
const plan = { platform: 'android', pkg: { product: { currencyCode: 'USD' } }, priceString: 'D', regularPriceString: 'R' };
let info: unknown = clean, option: unknown = plan, prepaid: unknown = 'not_in', reads = 0, pending = false;
stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async () => ({ platform: cap.platform, customerInfo: info }) });
stub('../src/services/revenueCat', { loadExpiredOffer: async () => { reads++; return option; }, isStoreFlowActive: () => pending });
stub('../src/services/indiaPrepaid', { loadIndiaPrepaid: async () => prepaid });
const hits: string[] = [];
stub('../src/lib/app/funnel', { trackFunnel: (stage: string, p: {src: string}) => hits.push(stage + '/' + p.src) });
const api = () => require('../src/services/gateExitOffer');

test('Android 거절 순간 1 GET, 확정 무료·이력·선불·Play 옵션, off/실패/1.5초 제한', async t => {
  let requests = 0, response: () => Promise<Response> = async () => Response.json({ on: true });
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.equal(url, '/api/app/exit-offer'); assert.equal(init.method ?? 'GET', 'GET'); requests++; return response();
  });
  const { prepareGateExitOffer } = api();
  const prepare = (free = true) => prepareGateExitOffer(() => free);
  cap.platform = 'web'; assert.equal(await prepare(), null);
  // iOS 새 설치(이력 없음)는 스위치만 1회 읽고 애플 오퍼 대상 아님 → null, 오퍼 읽기 0(12/10)
  cap.platform = 'ios'; assert.equal(await prepare(), null); assert.equal(requests, 1); assert.equal(reads, 0);
  requests = 0; values.clear();
  cap.platform = 'android';
  assert.equal(await prepare(false), null);
  pending = true; assert.equal(await prepare(), null); pending = false;
  const { proPurchaseState } = require('../src/lib/app/proPurchaseState');
  await proPurchaseState.run(async () => {
    assert.equal(await prepare(), null);
    return { ok: false, isPro: false, cancelled: true };
  }, async () => false);
  assert.equal(requests, 0);
  for (response of [async () => Response.json({ on: false }), async () => { throw Error(); }, () => new Promise(() => {})]) {
    const before = requests;
    assert.equal(await prepare(), null); assert.equal(requests, before + 1);
  }
  assert.equal(reads, 0);
  response = async () => Response.json({ on: true });
  for (info of [null, {}, { ...clean, activeSubscriptions: ['pro'] }, { ...clean, entitlements: { active: { pro: {} }, all: {} } },
    { ...clean, allPurchasedProductIdentifiers: ['paid'] }, { ...clean, nonSubscriptionTransactions: [{}] }]) {
    assert.equal(await prepare(), null);
  }
  info = clean; prepaid = {}; assert.equal(await prepare(), null);
  prepaid = 'not_in'; option = null; assert.equal(await prepare(), null);
  option = plan; assert.deepEqual(await prepare(), plan);
  const trial = { productIdentifier: PRO_MONTHLY_PRODUCT_ID, isActive: false, periodType: 'TRIAL', willRenew: false, store: 'PLAY_STORE',
    originalPurchaseDate: '2026-01-01', latestPurchaseDate: '2026-01-01' };
  info = { ...clean, entitlements: { all: { pro: trial }, active: {} }, allPurchasedProductIdentifiers: [PRO_MONTHLY_PRODUCT_ID] };
  assert.deepEqual(await prepare(), plan);
  info = clean;
});

test('기기 저장소의 당일 중복·평생 4번째·손상 차단', t => {
  const { claimGateExitOffer } = api();
  let now = Date.UTC(2026, 11, 10, 12);
  t.mock.method(Date, 'now', () => now);
  for (let i = 0; i < 3; i++, now += 86400000) {
    assert.equal(claimGateExitOffer(), true);
    assert.equal(claimGateExitOffer(), false);
  }
  assert.equal(claimGateExitOffer(), false);
  for (const key of values.keys()) values.set(key, 'invalid');
  assert.equal(claimGateExitOffer(), false);
  values.clear();
});

test('할인 버튼이 기존 구매 경로에서 가격·자격 재확인, 결과별 계측 1회, 스위치 재조회 0', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('구매 중 스위치 요청'));
  const { buyPriceOffer } = require('../src/services/priceOffer');
  let calls = 0;
  const src = 'gate_exit_offer';
  for (const outcome of ['changed', 'history', 'cancel', 'error', 'success']) {
    hits.length = 0;
    option = outcome === 'changed' ? { ...plan, priceString: 'D2' } : plan;
    info = outcome === 'history' ? { ...clean, allPurchasedProductIdentifiers: ['paid'] } : clean;
    const result = await buyPriceOffer({ offer: plan }, src, async (fresh: unknown, source: string) => {
      assert.equal(source, src); assert.equal(fresh, plan); calls++;
      return { ok: outcome === 'success', isPro: outcome === 'success', cancelled: outcome === 'cancel' };
    }, () => true);
    assert.equal(result.ok, outcome === 'success');
    assert.deepEqual(hits, ['price_offer_tap/' + src, 'price_offer_' + (['changed', 'history'].includes(outcome) ? 'error' : outcome) + '/' + src]);
  }
  assert.equal(calls, 3);
});

test('독립 GET은 권위 키 하나만 읽고 on 한 필드만 응답한다', async () => {
  let value: unknown;
  stub('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    assert.equal(key, 'gate:exitoffer:on');
    if (value instanceof Error) throw value;
    return { ok: true, value };
  } });
  const { GET } = require('../src/app/api/app/exit-offer/route');
  for (value of [null, true, 0, 1, '1', new Error()]) {
    const r = await GET();
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(await r.text(), JSON.stringify({ on: value === 1 || value === '1' }));
  }
});

test('가격 응답 보고서와 구독 본표가 기존 만료 할인과 같은 방식으로 합산한다', async () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const report = readFileSync('scripts/mkt-funnel.js', 'utf8');
  const rows: string[] = [];
  const counts: Record<string, number> = { open: 2, cta: 3, buy_ok: 1, buy_cancel: 1, buy_err: 1,
    price_offer_shown: 2, price_offer_tap: 3, price_offer_success: 1, price_offer_cancel: 1, price_offer_error: 1 };
  const read = (keys: string[]) => keys.map(key => {
    const [, stage, src, platform, , detail] = key.split(':');
    return !detail && ['gate_exit_offer', 'trial_expired_offer'].includes(src) && platform === 'android' ? counts[stage] ?? 0 : 0;
  });
  await runInNewContext(report + '\nproxyKey = () => ""; mget = read; allTags = () => []; main()', {
    require: (id: string) => id === 'path' ? require('path') : {}, module: {}, __dirname: '.', process: { argv: ['', '', '1'] },
    read, console: { log: (...args: unknown[]) => rows.push(args.join(' ')) },
  });
  for (const src of ['gate_exit_offer', 'trial_expired_offer']) {
    const row = rows.find(line => line.startsWith(src));
    assert.match(row!, /android\s+2\s+3\s+1\s+1\s+1\s/);
    assert.ok(rows.includes('android ' + src + ' shown 2 · tap 3 · success 1 · cancel 1 · error 1'));
  }
  assert.match(rows.find(line => line.startsWith('합계'))!, /합계\s+4\s+6\s+2\s+2\s+2\s/);
});

test('iOS 관문 — 끝난 무료 코드·체험 이력(결제 0)만 애플 프로모션 오퍼, 선불 판정 안 부름(12/10)', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ on: true }));
  const { readGateExitOffer } = api();
  cap.platform = 'ios';
  const day = 864e5, at = new Date(Date.now() - 40 * day).toISOString();
  const pro = (o: object) => ({ isActive: false, willRenew: false, periodType: 'TRIAL', store: 'APP_STORE', productIdentifier: PRO_MONTHLY_PRODUCT_ID,
    originalPurchaseDate: at, latestPurchaseDate: at, ...o });
  const lapsed = (o: object = {}, bought = [PRO_MONTHLY_PRODUCT_ID]) => ({ entitlements: { active: {}, all: { pro: pro(o) } }, activeSubscriptions: [],
    allPurchasedProductIdentifiers: bought, nonSubscriptionTransactions: [] });
  const iosOffer = { ...plan, platform: 'ios' };
  option = iosOffer; prepaid = 'error';   // iOS 는 선불 판정을 쓰지 않는다 — 'error' 여도 영향 없음
  info = lapsed(); assert.equal(await readGateExitOffer(() => true), iosOffer);
  for (const bad of [lapsed({ periodType: 'NORMAL' }), lapsed({ periodType: 'INTRO' }), lapsed({ store: 'PLAY_STORE' }), lapsed({ isActive: true }), lapsed({ willRenew: true }),
    lapsed({ ownershipType: 'FAMILY_SHARED' }), lapsed({ isSandbox: true }),
    lapsed({ latestPurchaseDate: new Date().toISOString() }), lapsed({}, [PRO_MONTHLY_PRODUCT_ID, 'com.signumhq.app.pro.annual']), clean]) {
    info = bad; assert.equal(await readGateExitOffer(() => true), null);
  }
  // 12/30 이미 끝난 권한의 결제 문제 표식(한국 전환 동의 없음 포함)은 할인을 막지 않는다
  info = lapsed({ billingIssueDetectedAt: at }); assert.equal(await readGateExitOffer(() => true), iosOffer);
  info = lapsed(); option = plan; assert.equal(await readGateExitOffer(() => true), null, 'Play 옵션은 iOS 에 안 씀');
  option = null; assert.equal(await readGateExitOffer(() => true), null, '애플 서명 없음 → 카드 없음');
  info = clean; option = plan; prepaid = 'not_in'; cap.platform = 'android';
});
