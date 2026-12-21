import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PRO_MONTHLY_PRODUCT_ID as monthly, PRO_ANNUAL_PRODUCT_ID as annual } from '../src/config/iap';
import { claimPriceOffer, priceOfferState, rememberPriceTrial } from '../src/lib/app/priceOffer';
import { reofferBlocked } from '../src/lib/app/reofferPriority';

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
const values = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) },
  document: { visibilityState: 'visible' },
});

let flag: unknown = true, readable = true;
global.fetch = async () => {
  if (!readable) throw new Error();
  return Response.json({ on: flag });
};
const start = Date.now() - 86400000, end = Date.now() + 86400000;
let now = start + 5000;
Date.now = () => now;
function snapshot(platform = 'ios', product = monthly, active = true, renew = false, plan = 'monthly') {
  const pro = { isSandbox: false, ownershipType: 'PURCHASED', billingIssueDetectedAt: null, periodType: 'TRIAL',
    store: platform === 'ios' ? 'APP_STORE' : 'PLAY_STORE', isActive: active, willRenew: renew, productIdentifier: product,
    productPlanIdentifier: platform === 'android' ? plan : null,
    latestPurchaseDate: new Date(start).toISOString(), originalPurchaseDate: new Date(start).toISOString(), expirationDate: new Date(end).toISOString() };
  return { platform, customerInfo: { entitlements: { all: { pro }, active: active ? { pro } : {} },
    activeSubscriptions: active ? [product] : [], allPurchasedProductIdentifiers: [product], nonSubscriptionTransactions: [] } };
}
let snap = snapshot(), available = true, reads = 0, offerReads = 0, priceString = 'STORE-D';
stub('../src/services/trialRenewalOff', { readTrialRenewalOff: async (fresh: boolean) => { assert.equal(fresh, true); reads++; return snap; } });
stub('../src/services/revenueCat', { loadExpiredOffer: async () => { offerReads++; return available ? {
  platform: snap.platform, pkg: { product: { currencyCode: 'USD' } }, priceString, regularPriceString: 'STORE-R',
} : null; } });
const hits: string[] = [];
const skips: string[] = [];
stub('../src/lib/app/funnel', { trackFunnel: (stage: string, detail: { src: string }) => {
  hits.push(stage);
  if (stage === 'price_offer_skip') skips.push(detail.src);
} });
const { preparePriceAnswer, returningPriceOffer, buyPriceOffer } = require('../src/services/priceOffer');

test('스위치 비활성·오류·모양 불일치, 오퍼 없음, 기간 불일치, 미해지', async () => {
  for (const on of [false, undefined, '1', true]) {
    flag = on; readable = on !== true;
    assert.equal(await preparePriceAnswer(), null);
  }
  assert.deepEqual(skips, ['po_off', 'po_error', 'po_error', 'po_error']);
  assert.equal(reads, 0); assert.equal(priceOfferState(), null);
  flag = readable = true;
  assert.equal(await preparePriceAnswer('another-period'), null);
  assert.equal(priceOfferState(), null);
  snap = snapshot('ios', monthly, true, true);
  assert.equal(await preparePriceAnswer(), null); assert.equal(offerReads, 0);
  assert.equal(await returningPriceOffer(snap), null);
  snap = snapshot(); available = false;
  assert.equal(await preparePriceAnswer(), null);
  assert.match(priceOfferState()!, /^pending/);
  available = true;
});

test('고객 조회 예외·시간 초과는 각각 po_nosnap 한 번, 설정 HTTP 오류는 po_error', async t => {
  const before = skips.length;
  for (const error of [new Error('sdk'), new Error('timeout')]) {
    const read = t.mock.method(require('../src/services/trialRenewalOff'), 'readTrialRenewalOff', async () => { throw error; });
    assert.equal(await preparePriceAnswer(), null);
    read.mock.restore();
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ on: false }, { status: 503 }));
  assert.equal(await preparePriceAnswer(), null);
  assert.deepEqual(skips.slice(before), ['po_nosnap', 'po_nosnap', 'po_error']);
});

test('Play 월간 즉시 · 연간/다른 기본 요금제는 같은 기간 만료 첫 복귀 · 노출 한 번', async () => {
  values.clear(); snap = snapshot('android');
  assert.ok(await preparePriceAnswer());
  for (const [product, plan] of [[annual, 'annual'], [monthly, 'another-plan']]) {
    values.clear(); snap = snapshot('android', product, true, false, plan); now = start + 5000;
    const before = offerReads;
    assert.equal(await preparePriceAnswer(), null);
    assert.equal(await returningPriceOffer(snap), null); assert.equal(offerReads, before);
    now = end + 1; snap = snapshot('android', product, false, false, plan);
    flag = false; assert.equal(await returningPriceOffer(snap), null);
    flag = true; available = false; assert.equal((await returningPriceOffer(snap)).offer, null);
    available = true; const returned = await returningPriceOffer(snap);
    assert.ok(returned.offer); assert.equal(returned.trial.phase, 'expired');
    assert.equal(claimPriceOffer(returned.trial.key), true); rememberPriceTrial(returned.trial.key);
    assert.equal(claimPriceOffer(returned.trial.key), false);
    assert.equal((await returningPriceOffer(snap)).offer, null);
    assert.equal(await returningPriceOffer(snapshot('ios', product, false)), null);
  }
});

test('탭 이후 스위치·자격·가격 변경·오퍼 소실·닫힘은 구매 호출 0, 결과는 매번 1개', async () => {
  now = start + 5000; snap = snapshot(); values.clear();
  const p = await preparePriceAnswer(); assert.ok(p); assert.ok(claimPriceOffer(p.key));
  let calls = 0, outcome = { ok: true, isPro: true, cancelled: false };
  const buy = async (open = true) => buyPriceOffer(p, 'trial_off', async (offer: unknown) => { calls++; assert.deepEqual(offer, p.offer); return outcome; }, () => open);
  flag = false; assert.equal((await buy()).ok, false);
  flag = true; available = false; assert.equal((await buy()).ok, false);
  available = true; priceString = 'CHANGED'; assert.equal((await buy()).ok, false);
  priceString = 'STORE-D'; snap = snapshot('ios', monthly, true, true); assert.equal((await buy()).ok, false);
  snap = snapshot(); assert.equal((await buy(false)).ok, false); assert.equal(calls, 0);
  for (const result of ['success', 'cancel', 'error']) {
    outcome = { ok: result === 'success', isPro: result === 'success', cancelled: result === 'cancel' };
    hits.length = 0; await buy();
    assert.deepEqual(hits, ['price_offer_tap', 'price_offer_' + result]);
  }
  assert.equal(calls, 3);
});

test('세 언어 실제 카드 마크업에 첫 달·스토어 두 가격·자동 갱신·해지·CTA', () => {
  stub('../src/lib/native/capacitorBridge', { isNativeApp: true });
  stub('../src/hooks/useProStatus', { useProStatus: () => ({}) });
  stub('../src/components/app/ProPaywall.module.css', {});
  stub('../src/components/app/watchlist/BottomSheet', { BottomSheet: ({ children }: any) => children({ titleId: 'title' }) });
  const { ActivePriceCard } = require('../src/components/app/CancelReasonFlow');
  for (const [locale, period, renew, cancel] of [['ko', '첫 1개월', '자동 갱신', '해지'], ['ja', '最初の1か月', '自動更新', '解約'], ['en', 'first month', 'Renews automatically', 'Cancel']]) {
    const html = renderToStaticMarkup(createElement(ActivePriceCard, { locale, prepared: { key: 'test', offer: { priceString: 'STORE-D', regularPriceString: 'STORE-R' } }, onClose() {} }));
    for (const text of ['SIGNUM PRO', period, renew, cancel, 'STORE-D', 'STORE-R']) assert.ok(html.includes(text), text);
    assert.match(html, /<button[^>]*>[^<]*STORE-D/);
  }
});

test('권위 저장소의 숫자·문자 1만 on, 실패·무응답은 off', async () => {
  let reply: () => Promise<unknown>;
  stub('../src/services/redisClient', { getAuthoritativeCache: (key: string) => { assert.equal(key, 'price-offer:on'); return reply(); } });
  const { GET } = require('../src/app/api/app/price-offer/route');
  for (const value of [0, null, true, 'yes', 1, '1']) {
    reply = async () => ({ ok: true, value });
    const response = await GET();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { on: value === 1 || value === '1' });
  }
  for (const failure of [async () => ({ ok: false, value: 1 }), async () => { throw new Error(); }, () => new Promise(() => {})]) {
    reply = failure;
    const response = await GET();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { on: false });
  }
});

test('실제 사유 완료 핸들러에서 가격 외 응답·닫기·프리뷰·웹은 오퍼 조회 0', async () => {
  const { readFileSync } = require('node:fs');
  const ts = require('typescript');
  const vm = require('node:vm');
  const js = ts.transpileModule(readFileSync('src/components/app/CancelReasonFlow.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  let preparations = 0, completed = 0;
  const native = { isNativeApp: true };
  const localRequire = (name: string) => {
    if (name === 'react') return { useState: (v: unknown) => [v, () => {}], useRef: (current: unknown) => ({ current }), useEffect() {} };
    if (name.includes('capacitorBridge')) return native;
    if (name.includes('services/priceOffer')) return { preparePriceAnswer: async () => { preparations++; return null; } };
    if (name.includes('BottomSheet')) return { afterSheetHistory: () => Promise.resolve() };
    return name === 'react/jsx-runtime' ? require(name) : {};
  };
  const out: any = {};
  vm.runInThisContext('(function(exports, require) {' + js + '\n})')(out, localRequire);
  const answer = (code: string, preview = false) => out.CancelReasonFlow({ locale: 'en', preview, onDone() { completed++; } }).props.onDone(code !== 'skip', code);
  for (const reason of ['not_used', 'missing_feature', 'other_app', 'other', 'skip']) answer(reason);
  answer('price', true); native.isNativeApp = false; answer('price');
  assert.equal(preparations, 0); assert.equal(completed, 7);
  native.isNativeApp = true; answer('price');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(preparations, 1); assert.equal(completed, 8);
});

test('만료 첫 복귀 호스트가 같은 Play 체험의 실구매 옵션을 기존 만료 화면에 전달한다', async () => {
  const ts = require('typescript');
  const vm = require('node:vm');
  const { readFileSync } = require('node:fs');
  const effects: Array<() => () => void> = [];
  const views: any[] = [];
  const source = readFileSync('src/components/app/TrialRenewalOffNotice.tsx', 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const localRequire = (name: string) => {
    if (name === 'react') return { useState: () => [null, (v: unknown) => views.push(v)], useRef: (current: unknown) => ({ current }),
      useEffect: (f: () => () => void) => effects.push(f), useCallback: (fn: unknown) => fn };
    if (name === 'next/dynamic') return { default: () => () => null };
    if (name === '@capacitor/app') return { App: { addListener: async () => ({ remove() {} }) } };
    if (name.includes('services/codeuserWeek')) return { resolveCodeuserWeek: async () => null };
    if (name.includes('services/trialRenewalOff')) return { beginTrialRenewalOffEntry() {}, loadFreshTrialRenewalOff: async () => snap };
    if (name === 'react/jsx-runtime' || name.includes('lib/app/priceOffer') || name.includes('services/priceOffer') ||
        name.includes('lib/app/trialExpired') || name.includes('lib/app/reofferPriority')) return require(name);
    return {};
  };
  const out: any = {};
  vm.runInThisContext('(function(exports, require) {' + js + '\n})')(out, localRequire);
  Object.assign(document, { querySelector: () => null, addEventListener() {}, removeEventListener() {} });
  Object.assign(globalThis, { location: { search: '' } });
  values.clear(); now = start + 5000; snap = snapshot('android', annual, true, false, 'annual');
  await preparePriceAnswer();
  now = end + 1; snap = snapshot('android', annual, false, false, 'annual');
  const enter = async () => {
    const before = views.length;
    out.TrialRenewalOffNotice({ locale: 'ja', priceOnly: true });
    const cleanup = effects.shift()!();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reofferBlocked(), views.length > before);
    cleanup();
    assert.ok(!reofferBlocked());
  };
  flag = false; await enter(); assert.deepEqual(views, []);
  flag = true; available = false; await enter(); assert.deepEqual(views, []);
  available = true; await enter(); assert.equal(views.length, 1);
  const notice = views[0];
  assert.equal(notice.expiresAt, end); assert.equal(notice.priceAnswer.offer.platform, 'android');
  assert.equal(notice.offerEligible, true); assert.ok(claimPriceOffer(notice.priceAnswer.key));
  const result = await buyPriceOffer(notice.priceAnswer, 'trial_expired_offer', async () => ({ ok: true, isPro: true }), () => true);
  assert.equal(result.ok, true);
  await enter(); assert.equal(views.length, 1);
});
