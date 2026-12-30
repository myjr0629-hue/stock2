import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Module from 'node:module';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

function mockModule(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('iOS 코드 복귀 → 체험 제안 → 기존 결제 퍼널', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = Date.UTC(2026, 11, 8);
  t.mock.method(Date, 'now', () => now);
  const values = new Map<string, string>();
  const storage = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => { values.set(k, v); },
  };
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const documentEvents = new EventTarget();
  doc.addEventListener = documentEvents.addEventListener.bind(documentEvents);
  doc.removeEventListener = documentEvents.removeEventListener.bind(documentEvents);
  doc.dispatchEvent = documentEvents.dispatchEvent.bind(documentEvents);
  doc.documentElement.classList = { contains: () => false };
  doc.visibilityState = 'visible';
  let modal = false;
  doc.querySelector = () => modal ? doc.documentElement : null;
  const element = Object.getPrototypeOf(doc.documentElement);
  Object.assign(element, { addEventListener() {}, removeEventListener() {}, focus() {}, dataset: {}, style: {} });
  const container = doc.createElement('main');
  doc.documentElement.appendChild(container);
  const cap = { isNativePlatform: () => true, getPlatform: () => 'ios' };
  const location = { hostname: 'app.test', pathname: '/ko/app-view/settings' };
  const win = { document: doc, localStorage: storage, Capacitor: cap, location,
    HTMLIFrameElement: class {}, setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, localStorage: storage, HTMLElement: element.constructor, Capacitor: cap, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['window', 'document', 'localStorage', 'HTMLElement', 'Capacitor', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });

  let locale = 'ko';
  let accountPro = false;
  let pro = false;
  let eligibility = 2;
  let purchase: 'ok' | 'cancel' | 'error' = 'ok';
  let duringEligibility: (() => void) | undefined;
  const resumeCbs: ((s: { isActive: boolean }) => void)[] = [];
  const onResume = (st: { isActive: boolean }) => resumeCbs.forEach(cb => cb(st));
  const events: string[] = [];
  const offer = { plan: 'monthly', priceString: '$9.99', pkg: { product: { identifier: 'monthly',
    introPrice: { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7 } } } };
  let offers: typeof offer[] = [offer];
  require.extensions['.css'] = m => { m.exports = { __esModule: true, default: new Proxy({}, { get: (_, k) => k }) }; };
  mockModule('../src/contexts/TierContext', { useTier: () => ({ tier: accountPro ? 'pro' : 'guest', isLoggedIn: accountPro, loading: false }) });
  mockModule('next-intl', { useLocale: () => locale });
  mockModule('next/navigation', { usePathname: () => location.pathname, useRouter: () => ({ push() {} }) });
  mockModule('@capacitor/core', { Capacitor: cap });
  mockModule('@capacitor/app', { App: { addListener: async (_: string, cb: typeof onResume) => { resumeCbs.push(cb); } } });
  mockModule('@revenuecat/purchases-capacitor', { Purchases: {
    presentCodeRedemptionSheet: async () => {}, invalidateCustomerInfoCache: async () => {},
    syncPurchases: async () => {}, addCustomerInfoUpdateListener: async () => 'test', removeCustomerInfoUpdateListener: async () => {},
    getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: pro ? { pro: { isActive: true } } : {} } } }),
    checkTrialOrIntroductoryPriceEligibility: async () => { duringEligibility?.(); return { monthly: { status: eligibility } }; },
  } });
  const rc = require('../src/services/revenueCat');
  mockModule('../src/services/revenueCat', { ...rc, initRevenueCat: async () => true,
    rawProOffers: async () => offers, fetchProStatus: async () => pro,
    purchasePro: async (_plan: string, pkg: unknown) => {
      assert.equal(pkg, offer.pkg);
      return { ok: purchase === 'ok', isPro: purchase === 'ok', cancelled: purchase === 'cancel' };
    } });
  mockModule('../src/lib/app/annualTrialDefault', { ...require('../src/lib/app/annualTrialDefault'), readAnnualTrialSwitch: async () => false });
  mockModule('../src/lib/app/funnelBeacon', { noteFunnelSrc() {},
    trackFunnel: (stage: string, { src }: { src: string }) => events.push(stage + '/' + src) });
  mockModule('../src/lib/native/capacitorBridge', { openExternalUrl: async () => {} });
  mockModule('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
  mockModule('../src/components/app/BlackFridayLine', { BlackFridayLine: () => null });
  mockModule('../src/lib/app/blackFriday', { ...require('../src/lib/app/blackFriday'), bfRedeemUrl: () => 'about:blank', bfLive: () => true });
  mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
  const redeem = require('../src/lib/app/redeem');
  const { CodeMissTrialHost } = require('../src/components/app/CodeMissTrialHost');
  const { beginPaymentSheetRequest } = require('../src/lib/app/paymentSheetActivity');
  const { ONBOARDED_KEY } = require('../src/lib/app/trialAnnounce');
  const stamp = 'signumhq.code_miss.shown_at';
  const draw = () => act(async () => root.render(createElement(CodeMissTrialHost)));
  const tick = (ms: number) => act(async () => { now += ms; t.mock.timers.tick(ms); });
  const open = (callback?: () => void) => act(async () => { assert.equal(await redeem.openRedeem('settings', locale, callback), 'sheet'); });
  const backgroundTrip = async () => {
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    onResume({ isActive: false });
    await act(async () => {
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      onResume({ isActive: true });
    });
  };
  const finishChecks = async () => { await backgroundTrip(); await tick(3000); await tick(8000); };
  const shown = () => container.getElementsByTagName('h1').length;
  const count = (s: string) => events.filter(e => e === s).length;
  const click = async (find: (el: Element) => boolean) => {
    const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(find);
    assert.ok(button);
    const key = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
    await act(async () => (button as any)[key].onClick());
  };
  const close = () => click(el => !!el.getAttribute('aria-label'));
  const onboard = () => storage.setItem(ONBOARDED_KEY, 'accepted');
  onboard();
  await draw();

  await t.test('자격 있음 · 마지막 재조회 뒤에만 한 번 · 3개 언어 · 코드 재시도', async () => {
    await open();
    await backgroundTrip(); await tick(3000); await tick(7999);
    assert.equal(shown(), 0);
    await tick(1);
    for (const [lang, line] of Object.entries({
      ko: '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.',
      en: "Code didn't work? Try all of PRO free for 7 days instead.",
      ja: 'コードが使えませんでしたか？代わりにPROの全機能を7日間無料でお試しください。',
    })) {
      locale = lang; await draw();
      assert.equal(shown(), 1);
      assert.ok(container.textContent.includes(line));
      assert.match(container.toString(), /data-trial-steps/);
      assert.match(container.toString(), /data-redeem-link/);
    }
    assert.equal(count('open/code_miss'), 1);
    await click(el => el.textContent === redeem.redeemCopy('ja').label);
    await finishChecks();
    assert.equal(count('fr_judge/cm_sheet'), 1);
    await close(); locale = 'ko';
  });

  await t.test('12/22 결과 확인(11초) 중 다른 번호를 시도하고 돌아와도 그 결과를 이어서 확인', async () => {
    const keep = storage.getItem(stamp); values.delete(stamp); await draw();
    const base = shown();
    await open(); await backgroundTrip(); await tick(2000);
    await open();                                   // 두 번째 번호 — 아직 돌아오지 않음
    await tick(1000); await tick(8000);             // 첫 확인이 끝나도 진행 중 시도 위에는 띄우지 않는다
    assert.equal(shown(), base);
    assert.equal(redeem.redeemReturnActive(), true);
    await finishChecks();
    assert.equal(shown(), base + 1);
    await close(); values.delete(stamp);
    await open(); await backgroundTrip(); await tick(2000);
    await open(); await backgroundTrip();           // 확인 중에 돌아옴 — 예전엔 이 복귀가 버려졌다
    await tick(1000); await tick(8000);
    assert.equal(shown(), base);
    await tick(3000); await tick(8000);
    assert.equal(shown(), base + 1);
    assert.equal(redeem.redeemReturnActive(), false);
    await close(); values.delete(stamp); if (keep) storage.setItem(stamp, keep);
  });
  await t.test('24시간 내 두 번째 미노출 · 정확히 24시간 후 다시 가능', async () => {
    const first = Number(storage.getItem(stamp));
    now = first + 86_400_000 - 11_001;
    await open(); await finishChecks();
    assert.equal(count('fr_judge/cm_day'), 1);
    assert.equal(shown(), 0);
    now = first + 86_400_000 - 11_000;
    await open(); await finishChecks();
    assert.equal(shown(), 1); await close();
  });

  await t.test('자격 없음·UNKNOWN · purchaseOnly 복귀는 뒤늦게 자격이 생겨도 미노출', async () => {
    values.delete(stamp);
    for (const [status, reason] of [[1, 'cm_noelig'], [0, 'cm_unknown']] as const) {
      eligibility = status;
      await open(() => {}); await finishChecks();
      assert.equal(shown(), 0); assert.equal(count('fr_judge/' + reason), 1);
      eligibility = 2;
      await finishChecks();
      assert.equal(shown(), 0);
    }
  });
  await t.test('가격 문자열 없는 상품만 있으면 미노출 · cm_noprice', async () => {
    values.delete(stamp); eligibility = 2;
    offers = [{ ...offer, priceString: '' }];
    await open(); await finishChecks();
    assert.equal(shown(), 0); assert.equal(count('fr_judge/cm_noprice'), 1);
    assert.equal(values.has(stamp), false);
    offers = [offer];
  });
  await t.test('앱 비활성(웹뷰는 visible 유지) 중 판정되면 미노출·표식 없음', async () => {
    values.delete(stamp); eligibility = 2;
    const before = count('fr_judge/cm_sheet');
    await open(); await backgroundTrip(); await tick(3000);
    onResume({ isActive: false });
    await tick(8000);
    assert.equal(shown(), 0); assert.equal(values.has(stamp), false);
    assert.equal(count('fr_judge/cm_sheet'), before + 1);
    onResume({ isActive: true });
    values.delete(stamp);
  });
  await t.test('네이티브 리스너 없이도 app:pause 문서 이벤트로 비활성 판정 (관문 12080941 ②)', async () => {
    values.delete(stamp); eligibility = 2;
    const before = count('fr_judge/cm_sheet');
    await open(); await backgroundTrip(); await tick(3000);
    doc.dispatchEvent(new Event('app:pause'));
    await tick(8000);
    assert.equal(shown(), 0); assert.equal(values.has(stamp), false);
    assert.equal(count('fr_judge/cm_sheet'), before + 1);
    doc.dispatchEvent(new Event('app:resume'));
  });
  await t.test('코드 입력을 연 화면을 떠나면(설정 → 약관) 미노출 (관문 12080941 ③)', async () => {
    values.delete(stamp); eligibility = 2;
    const before = count('fr_judge/cm_sheet');
    await open();
    location.pathname = '/ko/app-view/legal/terms'; await draw();
    await finishChecks();
    assert.equal(shown(), 0); assert.equal(values.has(stamp), false);
    assert.equal(count('fr_judge/cm_sheet'), before + 1);
    location.pathname = '/ko/app-view/settings'; await draw();
  });
  await t.test('열기 직전 권한 조회 실패 → 제안 없이 cm_unknown 으로 셈 (관문 12080941 ④)', async () => {
    values.delete(stamp); eligibility = 2;
    const before = count('fr_judge/cm_unknown');
    const sdk = require('@revenuecat/purchases-capacitor').Purchases;
    const original = sdk.getCustomerInfo;
    sdk.getCustomerInfo = async () => { throw Error('unavailable'); };
    await open(); sdk.getCustomerInfo = original;
    await finishChecks();
    assert.equal(shown(), 0);
    assert.equal(count('fr_judge/cm_unknown'), before + 1);
  });
  await t.test('열기 전 조회 중 다른 화면으로 가도 «누른 화면» 기준 (관문 12080958 ③)', async () => {
    values.delete(stamp); eligibility = 2;
    const before = count('fr_judge/cm_sheet');
    const sdk = require('@revenuecat/purchases-capacitor').Purchases;
    const original = sdk.getCustomerInfo;
    sdk.getCustomerInfo = async () => { location.pathname = '/ko/app-view/legal/terms'; return original(); };
    await open(); sdk.getCustomerInfo = original;
    await draw(); await finishChecks();
    assert.equal(shown(), 0); assert.equal(count('fr_judge/cm_sheet'), before + 1);
    location.pathname = '/ko/app-view/settings'; await draw();
  });
  await t.test('웜 코드 복귀와 열기 전 PRO였던 경우 미노출', async () => {
    assert.ok(await redeem.openWarmBfRedeem('annual'));
    await finishChecks(); assert.equal(shown(), 0);
    pro = true; await open(); pro = false;
    await finishChecks(); assert.equal(shown(), 0);
  });
  await t.test('시트 요청·자격 조회 중 열린 모달·온보딩·결제 중·저장 실패 시 버림', async () => {
    const sheetBase = count('fr_judge/cm_sheet');   // 앞선 시험들이 남긴 cm_sheet 는 빼고 센다
    await open(); const finish = beginPaymentSheetRequest();
    await finishChecks(); finish();
    assert.equal(shown(), 0);
    duringEligibility = () => { modal = true; };
    await open(); await finishChecks(); modal = false; duringEligibility = undefined;
    assert.equal(count('fr_judge/cm_sheet'), sheetBase + 2);   // 결제 시트 요청 중 1 + 자격 조회 중 모달 1
    values.delete(ONBOARDED_KEY);
    await open(); await finishChecks(); onboard();
    assert.equal(count('fr_judge/cm_onb'), 1);
    await rc.withStoreFlow(async () => { await open(); await finishChecks(); });
    assert.equal(count('fr_judge/cm_busy'), 1);
    const writer = t.mock.method(storage, 'setItem', (key: string, value: string) => {
      if (key !== stamp) values.set(key, value);
    });
    await open(); await finishChecks(); writer.mock.restore();
    assert.equal(count('fr_judge/cm_store'), 1);
    assert.equal(shown(), 0);
    assert.equal(storage.getItem(stamp), null);
  });
  await t.test('코드로 PRO 전환 시 체험 미노출', async () => {
    await open(); pro = true; await finishChecks();
    assert.equal(shown(), 0);
    assert.equal(count('fr_judge/cm_pro'), 1);
    assert.equal(count('code_pro/settings'), 1);
    pro = false;
    require('../src/lib/app/proEntitlement').confirmExpiredStorePro(++now);
  });
  await t.test('로그인 계정의 PRO 등급도 미노출', async () => {
    accountPro = true; await draw();
    await open(); await finishChecks();
    assert.equal(shown(), 0);
    assert.equal(count('fr_judge/cm_pro'), 2);
    accountPro = false; await draw();
  });
  await t.test('취소·오류 후 재시도, 성공 시 닫힘과 buy_ok(code_miss)', async () => {
    await open(); await finishChecks();
    for (const [result, stage] of [['cancel', 'buy_cancel'], ['error', 'buy_err'], ['ok', 'buy_ok']] as const) {
      purchase = result;
      assert.equal(shown(), 1);
      await click(el => el.textContent === '7일 무료로 시작');
      assert.equal(count(stage + '/code_miss'), 1);
    }
    assert.equal(shown(), 0);
    assert.equal(count('cta/code_miss'), 3);
    // 구매 성공은 이제 앱 전체에 바로 공유된다(12/23) — 다음 시험을 위해 만료로 되돌린다
    assert.equal(require('../src/lib/app/proEntitlement').getProSnapshot().isPro, true);
    require('../src/lib/app/proEntitlement').confirmExpiredStorePro(++now);
    assert.equal(require('../src/lib/app/proEntitlement').getProSnapshot().isPro, false);
  });
  await t.test('12/9 c29 실제 조합: 호스트 + 열린 첫 실행 체험 페이월(자기 결제 시트 표식 포함) → 코드 복귀 → 화면 안 안내', async () => {
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const { Fragment } = require('react');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    locale = 'ko'; eligibility = 2; pro = false; values.delete(stamp);
    const sheetBase = count('fr_judge/cm_sheet'); const inlineBase = count('fr_judge/cm_inline');
    modal = true;
    await act(async () => root.render(createElement(Fragment, null, createElement(CodeMissTrialHost),
      createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} }))));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);
    await finishChecks(); await tick(1);
    assert.ok(container.textContent.includes(line), events.slice(-6).join(' '));
    assert.equal(count('fr_judge/cm_inline'), inlineBase + 1);
    assert.equal(count('fr_judge/cm_sheet'), sheetBase);
    assert.equal(shown(), 1);   // 새 시트 없이 열린 화면 하나
    assert.equal(values.get(stamp), undefined);
    modal = false; await draw();
  });
  await t.test('12/9 c29 열린 결제 화면 위 복귀 → 자격·PRO 재확인 뒤 그 화면이 받음(새 시트·24시간 기록 없음), 안 받으면 cm_sheet', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    let taken = 0; let take = true;
    const listener = (ev: Event) => { if (take) { ev.preventDefault(); taken++; } };
    doc.addEventListener(CODE_MISS_INLINE_EVENT, listener);
    values.delete(stamp);
    const sheetBase = count('fr_judge/cm_sheet');
    modal = true;
    await open(); await finishChecks();
    assert.equal(taken, 1); assert.equal(shown(), 0); assert.equal(values.get(stamp), undefined);
    assert.equal(count('fr_judge/cm_sheet'), sheetBase);
    eligibility = 1;   // 지금은 체험 자격 없음 → 안내 0 + 떠 있던 안내 거두기
    let cleared = 0; const onClear = () => { cleared++; };
    doc.addEventListener(require('../src/lib/app/codeMissInline').CODE_MISS_INLINE_CLEAR_EVENT, onClear);
    await open(); await finishChecks();
    assert.ok(cleared >= 1);
    doc.removeEventListener(require('../src/lib/app/codeMissInline').CODE_MISS_INLINE_CLEAR_EVENT, onClear);
    assert.equal(taken, 1); assert.equal(count('fr_judge/cm_noelig') >= 1, true);
    eligibility = 2;
    const mark = events.length;
    take = false;   // 받는 화면이 없음(체험 화면 아님) → 예전처럼 cm_sheet
    await open(); await finishChecks();
    assert.equal(count('fr_judge/cm_sheet'), sheetBase + 1, events.slice(mark).join(' '));
    take = true;   // 복귀 뒤 재조회 중 앱이 뒤로 감 → 안내 0
    await open(); await backgroundTrip(); await tick(2999);
    doc.dispatchEvent(new Event('app:pause'));   // 12/25 부터 3초에 먼저 안내하므로 그 전에 뒤로 간 경우를 본다
    await tick(1); await tick(8000);
    assert.equal(taken, 1);
    doc.dispatchEvent(new Event('app:resume'));
    modal = false; doc.removeEventListener(CODE_MISS_INLINE_EVENT, listener);
  });
  await t.test('12/9 c29 첫 실행 체험 페이월이 받음 → 기존 안내 한 줄·cm_inline → 체험 버튼 cm_inline_cta → 코드 다시 열면 지움', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    locale = 'ko'; purchase = 'cancel';
    const inlineBase = count('fr_judge/cm_inline'); const ctaBase = count('fr_judge/cm_inline_cta');
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);   // 이 화면에서 코드 입력 1회
    assert.equal(container.textContent.includes(line), false);
    // 방금 다시 받은 체험 일수가 화면과 다르면(3일) 받지 않는다
    const evDiff = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 3 }] } });
    await act(async () => { doc.dispatchEvent(evDiff); });
    assert.equal(evDiff.defaultPrevented, false);
    assert.equal(container.textContent.includes(line), false);
    const ev = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev); });
    assert.equal(ev.defaultPrevented, true);
    assert.ok(container.textContent.includes(line));
    await tick(1);
    assert.equal(count('fr_judge/cm_inline'), inlineBase + 1);
    await click(el => el.textContent === '7일 무료로 시작');
    assert.equal(count('fr_judge/cm_inline_cta'), ctaBase + 1);
    await click(el => el.textContent === redeem.redeemCopy('ko').label);
    assert.equal(container.textContent.includes(line), false);
    // 12/22 여러 번호를 이어서 시도하는 사람 — 앞 시도의 늦은 결과는 받지 않고, 마지막 시도가 실패하면 다시 안내한다
    const lateResult = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now() - 60_000, trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(lateResult); });
    assert.equal(lateResult.defaultPrevented, false);
    assert.equal(container.textContent.includes(line), false);
    const again = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(again); });
    assert.equal(again.defaultPrevented, true);
    assert.ok(container.textContent.includes(line));
    await tick(1);
    // 체험 머리 없는 화면(내 종목 한도 등)은 받지 않는다
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'wl_limit', offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    const ev2 = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev2); });
    assert.equal(ev2.defaultPrevented, false);
    assert.equal(count('fr_judge/cm_inline'), inlineBase + 2);
    // 12/30 설정에서 연 코드 창은 같은 안내를 받는다
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'settings', offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    const ev3 = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev3); });
    assert.equal(ev3.defaultPrevented, true);
    assert.ok(container.textContent.includes(line));
    assert.equal(count('fr_judge/cm_inline'), inlineBase + 3);
    purchase = 'ok'; await draw();
  });
  await t.test('12/9 c29 상품 식별자가 다르면(다른 월간 상품의 자격) 받지 않음', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);   // 이 화면에서 코드 입력 1회
    const ev = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly_b', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev); });
    assert.equal(ev.defaultPrevented, false);
    await draw();
  });
  await t.test('12/9 c29 계정이 PRO 로 바뀌면(클리어 이벤트) 안내를 거둠', async () => {
    const { CODE_MISS_INLINE_EVENT, CODE_MISS_INLINE_CLEAR_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);   // 이 화면에서 코드 입력 1회
    const ev = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev); });
    assert.ok(container.textContent.includes(line));
    await act(async () => { doc.dispatchEvent(new Event(CODE_MISS_INLINE_CLEAR_EVENT)); });
    assert.equal(container.textContent.includes(line), false);
    await draw();
  });
  await t.test('12/9 c29 마지막 코드 입력 탭 전에 시작한 조회는 받지 않음 · 거두기는 플랜과 무관하게 늘 들음', async () => {
    const { CODE_MISS_INLINE_EVENT, CODE_MISS_INLINE_CLEAR_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    // 코드를 연 적 없는 화면은 받지 않는다
    const none = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(none); });
    assert.equal(none.defaultPrevented, false);
    const startedBefore = Date.now();
    await tick(5);
    await click(el => el.textContent === redeem.redeemCopy('ko').label);
    const stale = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: startedBefore, trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(stale); });
    assert.equal(stale.defaultPrevented, false);
    assert.equal(container.textContent.includes(line), false);
    await tick(5);
    const fresh = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(fresh); });
    assert.ok(container.textContent.includes(line));
    await act(async () => { doc.dispatchEvent(new Event(CODE_MISS_INLINE_CLEAR_EVENT)); });
    assert.equal(container.textContent.includes(line), false);
    await draw();
  });
  await t.test('12/9 c29 다른 모달이 위에 있으면 받지 않음', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} })));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);   // 이 화면에서 코드 입력 1회
    const overlay = container.firstChild;
    const other = doc.createElement('div');
    (doc as any).querySelectorAll = () => [overlay, other];
    const ev = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev); });
    assert.equal(ev.defaultPrevented, false);
    (doc as any).querySelectorAll = () => [other, overlay];
    const ev2 = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ev2); });
    assert.equal(ev2.defaultPrevented, true);
    delete (doc as any).querySelectorAll;
    await draw();
  });
  await t.test('12/9 c29 다른 플랜의 재조회 일수가 화면과 다르면(연간 3일) 받지 않음 · 같으면 플랜 바꿔도 유지', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    const annual = { plan: 'annual', priceString: '$74.99', trialDays: 7, pkg: { product: { identifier: 'annual',
      introPrice: { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7 } } } };
    await act(async () => root.render(createElement(ProPaywall, { locale: 'ko', src: 'first_run', trialHead: true,
      offers: [{ ...offer, trialDays: 7 }, annual], onClose() {} })));
    await click(el => el.textContent === redeem.redeemCopy('ko').label);   // 이 화면에서 코드 입력 1회
    const pick = (word: string) => click(el => (el.textContent ?? '').startsWith(word));
    await pick('월간');
    const ev = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true,
      detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }, { plan: 'annual', product: 'annual', trialDays: 3 }] } });
    await act(async () => { doc.dispatchEvent(ev); });
    assert.equal(ev.defaultPrevented, false);
    assert.equal(container.textContent.includes(line), false);
    const ok = new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true,
      detail: { startedAt: Date.now(), trials: [{ plan: 'monthly', product: 'monthly', trialDays: 7 }, { plan: 'annual', product: 'annual', trialDays: 7 }] } });
    await act(async () => { doc.dispatchEvent(ok); });
    assert.equal(ok.defaultPrevented, true);
    assert.ok(container.textContent.includes(line));
    await pick('연간');
    assert.ok(container.textContent.includes(line));
    await draw();
  });
  await t.test('12/26 안드로이드: 코드 안내를 닫으면 열린 체험 화면이 같은 안내를 보임 · 화면이 없으면 새 시트 없음 · 자격 없으면 없음', async () => {
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const { Fragment } = require('react');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    const old = cap.getPlatform; (cap as any).getPlatform = () => 'android';
    // Play 는 자격 있는 사람에게만 무료 단계가 든 기본 옵션을 준다
    const withPlay = (free: boolean) => { (offer.pkg.product as any).defaultOption = free ? { freePhase: { billingPeriod: { unit: 'DAY', value: 7 } } } : {}; };
    withPlay(true);
    await tick(31 * 60_000); assert.equal(redeem.codeEntryOpen(), false);   // 앞 iOS 시험의 «코드 창 열림» 표시가 끝난 뒤(안드로이드에는 이 표시가 없다)
    const paywall = () => act(async () => root.render(createElement(Fragment, null, createElement(CodeMissTrialHost),
      createElement(ProPaywall, { locale: 'ko', src: 'hard_gate', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} }))));
    const dismiss = async () => { await act(async () => { redeem.announceGuideDismissed(); }); await tick(1); await tick(1); };
    try {
      locale = 'ko'; eligibility = 2; pro = false; values.delete(stamp); modal = false; await draw();
      const all = () => ['cm_inline', 'cm_sheet', 'cm_noelig', 'code_miss'].map(k => count('fr_judge/' + k)).join();
      const base = all();
      await dismiss();
      assert.ok(!container.textContent.includes(line), '열린 결제 화면이 없으면 아무것도 띄우지 않는다'); assert.equal(all(), base);
      modal = true; await paywall();
      const inline = count('fr_judge/cm_inline');
      await dismiss();
      assert.ok(!container.textContent.includes(line), '이 화면에서 코드를 연 적이 없으면 받지 않는다');
      await click(el => el.textContent === redeem.redeemCopy('ko').label);
      await dismiss();
      assert.ok(container.textContent.includes(line)); assert.equal(count('fr_judge/cm_inline'), inline + 1);
      await click(el => el.textContent === redeem.redeemCopy('ko').label);
      assert.ok(!container.textContent.includes(line), '다시 열면 거둔다');
      withPlay(false); await dismiss();
      assert.ok(!container.textContent.includes(line)); assert.equal(count('fr_judge/cm_inline'), inline + 1);
    } finally { (cap as any).getPlatform = old; delete (offer.pkg.product as any).defaultOption; modal = false; await draw(); }
  });
  await t.test('12/25 열린 결제 화면은 3초 재조회 뒤 먼저 안내 · 마지막 확인에서 두 번 세지 않음 · PRO 확인되면 거둠', async () => {
    const { ProPaywall } = require('../src/components/app/ProPaywall');
    const { Fragment } = require('react');
    const line = '코드가 적용되지 않았나요? 대신 PRO 전체를 7일 무료로 써 보세요.';
    const paywall = () => act(async () => root.render(createElement(Fragment, null, createElement(CodeMissTrialHost),
      createElement(ProPaywall, { locale: 'ko', src: 'hard_gate', trialHead: true, offers: [{ ...offer, trialDays: 7 }], onClose() {} }))));
    const tap = () => click(el => el.textContent === redeem.redeemCopy('ko').label);
    const touch = () => act(async () => { doc.dispatchEvent(new Event('pointerdown')); });
    locale = 'ko'; eligibility = 2; pro = false; values.delete(stamp); modal = true;
    await paywall();
    const inline = count('fr_judge/cm_inline'), back = count('fr_judge/cm_back'), byTouch = count('fr_judge/cm_touch'), sheet = count('fr_judge/cm_sheet');
    await tap(); await backgroundTrip(); await tick(2999);
    assert.ok(!container.textContent.includes(line));
    await tick(1); await tick(1);
    assert.ok(container.textContent.includes(line));
    assert.equal(count('fr_judge/cm_inline'), inline + 1);
    await tick(8000); await tick(1);
    assert.ok(container.textContent.includes(line));
    assert.equal(count('fr_judge/cm_inline'), inline + 1);
    assert.equal(count('fr_judge/cm_back'), back + 1);
    assert.equal(count('fr_judge/cm_sheet'), sheet);

    // 복귀 신호가 오지 않는 앱 안 시트: 5초 전 터치는 무시, 그 뒤 첫 터치를 복귀로 본다
    await tap(); await tick(4999); await touch(); await tick(3000); await tick(1);
    assert.equal(count('fr_judge/cm_touch'), byTouch);
    await touch(); await touch(); await tick(3000); await tick(1);
    assert.equal(count('fr_judge/cm_touch'), byTouch + 1);
    assert.equal(count('fr_judge/cm_inline'), inline + 2);
    await tick(8000);
    await touch();   // 끝난 시도는 다시 확인하지 않는다
    assert.equal(count('fr_judge/cm_touch'), byTouch + 1);

    // 먼저 보는 회차가 자격 없음이면 세지 않고, 마지막 확인에서 한 번만 센다
    eligibility = 1; const noelig = count('fr_judge/cm_noelig');
    await paywall(); await tap(); await backgroundTrip(); await tick(3000); await tick(1);
    assert.equal(count('fr_judge/cm_noelig'), noelig);
    await tick(8000); await tick(1);
    assert.equal(count('fr_judge/cm_noelig'), noelig + 1);
    eligibility = 2;

    // 먼저 안내한 뒤 늦게 PRO 가 확인되면 안내를 거둔다
    await tap(); await backgroundTrip(); await tick(3000); await tick(1);
    assert.ok(container.textContent.includes(line));
    pro = true; await tick(8000); await tick(1);
    assert.ok(!container.textContent.includes(line));
    pro = false; modal = false; await draw();
  });
  await t.test('12/9 c29 코드로 PRO 가 되면 안내 0 (맨 끝 — 앱 공유 PRO 신호가 남는다)', async () => {
    const { CODE_MISS_INLINE_EVENT } = require('../src/lib/app/codeMissInline');
    let taken = 0;
    const listener = (ev: Event) => { ev.preventDefault(); taken++; };
    doc.addEventListener(CODE_MISS_INLINE_EVENT, listener);
    values.delete(stamp); eligibility = 2; modal = true; pro = true;
    await open(); await finishChecks();
    assert.equal(taken, 0);
    pro = false; modal = false; doc.removeEventListener(CODE_MISS_INLINE_EVENT, listener);
  });
});
