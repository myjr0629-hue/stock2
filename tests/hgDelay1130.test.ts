import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test, type TestContext } from 'node:test';
import { fromMain } from './helpers/fromMain';
import { withTrialCopy } from './helpers/hardGateNotice';
import { act, createElement as h, lazy, Profiler, Suspense, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { HARD_GATE_RUNS_KEY, createHardGateRuns, hardGateDelay, hardGateDue, hardGateRunSrc } from '../src/lib/app/hardGateDelay';
import { HARD_GATE_KEY } from '../src/lib/app/hardGate';
import { ONB_DRAFT_SESSION_KEY } from '../src/lib/app/onboardingConfig';
import { ONBOARDED_KEY } from '../src/lib/app/trialAnnounce';

const start = Date.UTC(2026, 10, 30);
const minute = 60_000;
const ageLimit = 72 * 60 * minute;

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

test('콜드 스타트·재마운트·정확히 30분·중복 복귀·3번째 도달', () => {
  const store = memory();
  const first = createHardGateRuns().enter(store, false, start);
  const secondWebView = createHardGateRuns();
  const second = secondWebView.enter(store, false, start + 1);
  assert.deepEqual([first.count, second.count], [1, 2]);
  for (const run of [first, second]) assert.equal(hardGateDue(run, 3), 'pass');
  secondWebView.leave(second.at);
  assert.equal(secondWebView.enter(store, true, second.at + 30 * minute), second);
  secondWebView.leave(second.at + 31 * minute);
  secondWebView.leave(second.at + 32 * minute);
  assert.equal(secondWebView.enter(store, false, second.at + 33 * minute), second);
  const third = secondWebView.enter(store, true, second.at + 61 * minute + 1);
  assert.equal(third.count, 3);
  assert.equal(secondWebView.enter(store, true, third.at + 1), third);
  assert.equal(hardGateDue(third, 3), 'runs');
  assert.equal(hardGateDue(third, 4), 'pass');
  assert.deepEqual([1, 2, 3, 4, 5, null].map(hardGateRunSrc),
    ['hg_run1', 'hg_run2', 'hg_run3', 'hg_run4p', 'hg_run4p', 'hg_run_unknown']);
});

test('횟수 기록 예외·무효 쓰기·손상·전체 차단은 통과, 별도 표식 시각 72시간 경계', () => {
  for (const failure of ['throw', 'noop', 'invalid']) {
    const store = memory();
    if (failure === 'invalid') store.setItem(HARD_GATE_RUNS_KEY, 'bad');
    const failed = { ...store, setItem(k: string, v: string) {
      if (k !== HARD_GATE_RUNS_KEY) store.setItem(k, v);
      else if (failure === 'throw') throw Error('storage');
    } };
    for (const [at, reason] of [[start, 'pass'], [start + ageLimit - 1, 'pass'], [start + ageLimit, 'age']] as const) {
      const run = createHardGateRuns().enter(failed, false, at);
      assert.equal(run.count, null);
      assert.equal(hardGateDue(run, 3), reason);
      assert.equal(hardGateDue(run, 1), 'runs');
    }
  }
  const run = createHardGateRuns().enter(null, false, start);
  assert.equal(hardGateDue(run, 3), 'pass');
  assert.equal(hardGateDue({ ...run, at: start + ageLimit, count: 2 }, 3), 'age');
});

function mockModule(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('GET 설정 1~5·미설정 기본 3, delay 읽기 실패는 503', async () => {
  let delay: unknown;
  mockModule('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    if (key === 'hard-gate:on') return { ok: true, value: 1 };
    assert.equal(key, 'hard-gate:delay');
    if (delay instanceof Error) throw delay;
    return { ok: true, value: delay };
  } });
  const { GET } = require('../src/app/api/app/hard-gate/route');
  for (const n of [1, 2, 3, 4, 5]) for (delay of [n, String(n)]) {
    assert.deepEqual(await (await GET()).json(), { ok:true, on: true, delay: n });
  }
  for (delay of [null, true, 0, 6, 1.5, '2.5']) {
    assert.equal(hardGateDelay(delay), 3);
    assert.deepEqual(await (await GET()).json(), { ok:true, on: true, delay: 3 });
  }
  delay = Error('read');
  const failed = await GET();
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { on:false, ok:false });
});

test('신규 관문의 첫 체험 안내·콜드 스타트·백그라운드 복귀', async t => {
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  function resetDocumentEvents() {
    const target = new EventTarget();
    doc.addEventListener = target.addEventListener.bind(target);
    doc.removeEventListener = target.removeEventListener.bind(target);
    doc.dispatchEvent = target.dispatchEvent.bind(target);
  }
  resetDocumentEvents();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const schedule = globalThis.setTimeout;
  const cancelRealTimer = globalThis.clearTimeout;
  t.mock.method(globalThis, 'setTimeout', (...args: Parameters<typeof setTimeout>) => {
    const timer = schedule(...args);
    timers.add(timer);
    return timer;
  });
  // 다음 하위 시험이 가상 시계로 바뀐 뒤에도 이전 WebView의 실제 카드 만료 타이머를 해제한다.
  const discardTimers = () => { timers.forEach(cancelRealTimer); timers.clear(); };
  doc.documentElement.classList = { toggle() {}, remove() {}, add() {} };
  doc.visibilityState = 'visible';
  const element = Object.getPrototypeOf(doc.documentElement);
  element.addEventListener = () => {};
  element.removeEventListener = () => {};
  element.focus = () => {};
  element.addEventListener = () => {};
  element.removeEventListener = () => {};
  element.dataset = {};
  element.style = {};
  const storage = memory();
  const session = memory();
  let platform = 'android';
  const cap = { isNativePlatform: () => true, getPlatform: () => platform };
  const windowEvents = new EventTarget();
  const win = { addEventListener: windowEvents.addEventListener.bind(windowEvents), removeEventListener: windowEvents.removeEventListener.bind(windowEvents), document: doc, localStorage: storage, sessionStorage: session, Capacitor: cap,
    HTMLIFrameElement: class {}, location: { hostname: 'app.test', pathname: '/ko/app-view/dash', get href() { return 'https://app.test' + this.pathname; } }, setTimeout, clearTimeout };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, localStorage: storage, document: doc, HTMLElement: element.constructor, Capacitor: cap, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    discardTimers();
    for (const k of ['window', 'localStorage', 'document', 'HTMLElement', 'Capacitor', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  let now = start;
  let delay = 3;
  let enabled = true;
  let configUnavailable = false;
  let failNextConfig = false;
  // GET 구현을 거쳐 Redis 실패와 앱 건너뜀 계측을 함께 확인한다.
  mockModule('../src/services/redisClient', {
    getAuthoritativeCache: async (key: string) => key === 'hard-gate:on'
      ? { ok:false, value:null } : { ok:true, value:delay },
  });
  for (const file of ['../src/services/gateConfigRead', '../src/app/api/app/hard-gate/route']) {
    delete require.cache[require.resolve(file)];
  }
  const failedGateGET = require('../src/app/api/app/hard-gate/route').GET;
  let oneStock = false;
  let ask = false;
  let autoOpen = false;
  let day0 = false;
  let day0Card = true;
  let day0Response: Promise<Response> | null = null;
  let day0Reads = 0;
  let refreshes = 0;
  let infoReads = 0;
  let launchUrl: Promise<{ url: string } | undefined> = Promise.resolve(undefined);
  let weeklyCardDelay: Promise<void> | null = null;
  let missingCard = false;
  const pushes: string[] = [];
  let widgetEvent: ((event: { url: string }) => void) | undefined;
  let testPushListener = false;
  let receivePush: ((action: object) => void) | undefined;
  const router = { push(path: string) {
    pushes.push(path);
    // 시험이 page를 바꿀 때 카드 목적지의 경로 커밋이 끝난다.
    if (!path.includes('/cmd?')) route = path.split('?')[0];
  } };
  let cardReads = 0;
  let cardExpiry: number | undefined;
  let cardDelay: Promise<void> | null = null;
  let purchaseApproved = false;
  let storeEntitled = false;
  let stripeEntitled = false;
  let tierLoading = false;
  let adPassRequired = 0;
  let route = '/app-view/dash';
  let showNav = false;
  let page: null | string = null;

  const dialogs = () => Array.from(container.getElementsByTagName('div') as ArrayLike<Element>)
    .filter(el => el.getAttribute('role') === 'dialog').length;
  let maxDialogs = 0;
  let wall = false;
  let quoteReady = true;
  let storeResponse: Promise<boolean> | null = null;
  let infoResponse: Promise<void> | null = null;
  let queriedStore = 0;
  let hasOffers = true;
  let purchasePending = false;
  const flowListeners = new Set<() => void>();
  let checks = 0;
  let configReads = 0;
  let losePlatform = false;
  let configDelay: Promise<void> | null = null;
  let commandReads = 0;
  const events: string[] = [];
  // ★12/6 진단 onestock_why 는 흐름 순서 비교에서 빼고 따로 모은다(화면·흐름 무관).
  const why: string[] = [];
  const day0Routes: string[] = [];
  let s1 = false;
  const s1Requests: string[] = [];
  const firstOffers: unknown[] = [];
  let canPay = true;
  let reverseOn = false;
  let reverseResponse: Promise<Response> | null = null;
  const trackFunnel = (st: string, options: { src: string; day0Route?: string }) => {
    const { src, day0Route } = options;
    if (st === 'hg_offer_at_open') firstOffers.push(options);
    if (st === 'open' && src === 'day0') day0Routes.push(day0Route!);
    return st === 'onestock_why' ? why.push(src) : events.push(st + '/' + src);
  };
  const offers = ['monthly', 'annual'].map(plan => ({ plan, priceString: '₩100', trialDays: 7, pkg: { product: { identifier: plan } } }));
  t.mock.method(Date, 'now', () => now);
  t.mock.method(performance, 'now', () => now - start);
  const appFetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('/api/funnel-hit?')) return new Response();
    if (url === '/api/app/play-retry') return Response.json({ on: false });
    if (url === '/api/app/reverse24') return reverseResponse ?? Response.json({ on: reverseOn, ...(s1 && { s1 }) });
    if (url === '/api/app/day0') return day0Response ?? Response.json({ on: day0 });
    if (s1 && url.startsWith('/api/today-picks?loc=ko&gateValue=1') && !url.includes('ask=1')) {
      s1Requests.push(url);
      const mine = new URL(url, 'https://local.test').searchParams.get('t') === 'MSFT';
      await cardDelay;
      return Response.json({ card: { locale:'ko', ticker: mine ? 'MSFT' : 'AAA', why:'시험 데이터',
        kind: mine ? 'mine' : undefined, expiresAt:cardExpiry } });
    }
    if (day0 && url.startsWith('/api/today-picks?loc=ko&gateValue=1') && !url.includes('ask=1')) {
      day0Reads++;
      await cardDelay;
      return Response.json({ card:day0Card ? { locale:'ko', ticker:'MSFT', why:'시험 데이터' } : null });
    }
    if (url === '/api/app/hard-gate-adpass') return Response.json({ required: adPassRequired });
    if (url === '/api/app/one-stock-card') {
      await weeklyCardDelay;
      return Response.json(missingCard ? null : { ticker: 'MSFT', date: '2027-01-04', hour: 'bmo', pct: 4.75 });
    }
    if (url === '/api/today-picks?loc=ko&gateValue=1&ask=1' && ask) {
      cardReads++;
      await cardDelay;
      return Response.json({ card:{ locale:'ko', ticker:'MSFT', why:'시험 데이터', expiresAt:cardExpiry } });
    }
    if (url === '/api/app/one-stock-autoopen') return Response.json({ autoOpen });
    if (url === '/api/app/one-stock-switch') return Response.json({ on: oneStock, ask });
    assert.equal(url, '/api/app/hard-gate');
    configReads++;
    if (losePlatform) platform = 'web';
    if (configDelay) await configDelay;
    if (configUnavailable || failNextConfig) {
      failNextConfig = false;
      const failed = await failedGateGET();
      assert.equal(failed.status, 503);
      return failed;
    }
    return Response.json({ on: enabled, delay });
  });
  require.extensions['.css'] = m => { m.exports = {}; };
  mockModule('next-intl', { useLocale: () => 'ko' });
  mockModule('next/link', ({ href, children }: { href: string; children: React.ReactNode }) => h('a', { href }, children));
  const pathname = () => /\/(terms|privacy)$/.test(route) ? route : page && page !== 'dash' ? '/app-view/cmd' : route;
  mockModule('next/navigation', { usePathname: pathname, useRouter: () => router });
  mockModule('next/dynamic', (load: () => Promise<ComponentType>) => lazy(async () => ({ default: await load() })));
  mockModule('../src/lib/appLocale', { resolveAppLocale: () => 'ko' });
  mockModule('../src/i18n/routing', { usePathname: pathname,
    useRouter: () => ({ replace(path: string) { route = path; } }) });
  mockModule('../src/hooks/useInterstitialAd', { useInterstitialAd: () => ({ onTabSwitch() {} }) });
  const beaconPath = require.resolve('../src/lib/app/funnelBeacon');
  let collectBeacons = false;
  let sheetBeacon!: typeof trackFunnel;
  mockModule('../src/lib/app/funnel', { trackFunnel, noteFunnelSrc() {} });
  mockModule('../src/contexts/TierContext', { useTier: () => ({
    isLoggedIn: stripeEntitled || tierLoading, loading: tierLoading, tier: stripeEntitled ? 'pro' : 'guest',
    confirmedFree: !stripeEntitled && !tierLoading,
  }) });
  mockModule('../src/components/app/useHardGateTier', { useHardGateTier: () => tierLoading ? 'loading' : stripeEntitled ? 'entitled' : 'revenuecat' });
  mockModule('../src/components/app/onboardingMode', { useOnbMode: () => 'v2' });
  mockModule('../src/hooks/useBannerSuppression', { useBannerSuppression() {} });
  mockModule('../src/components/app/BlackFridayLine', { BlackFridayLine: () => null });
  mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {}, useLayer: () => true, useBackToClose() {} });
  mockModule('../src/services/adManager', { adManager: { setBannerSuppressed() {}, isProActive: () => false } });
  mockModule('../src/hooks/useProStatus', { useProStatus: () => ({ ready: true, trialsReady: true, isPro: false, iapAvailable: true, offers,
    purchase: async () => ({ ok:purchaseApproved, isPro:false, cancelled:!purchaseApproved }),
    restore: async () => ({ ok:true, isPro:false }) }) });
  mockModule('../src/lib/app/annualTrialDefault', { ...require('../src/lib/app/annualTrialDefault'), readAnnualTrialSwitch: async () => true });
  mockModule('../src/services/revenueCat', { fetchProStatus: async () => { queriedStore++; return (await storeResponse) ?? false; }, initRevenueCat: async () => canPay,
    isProFromCustomerInfo: () => storeEntitled, isStoreFlowActive: () => purchasePending, subscribeStoreFlow(fn: () => void) { flowListeners.add(fn); return () => flowListeners.delete(fn); }, getProOffers: async () => { checks++; return hasOffers ? offers.map(offer => ({ ...offer })) : []; } });
  mockModule('@capacitor/core', { Capacitor: cap });
  mockModule('@revenuecat/purchases-capacitor', { Purchases: { presentCodeRedemptionSheet: async () => {}, invalidateCustomerInfoCache: async () => { refreshes++; }, getCustomerInfo: async () => { infoReads++; await infoResponse; return { customerInfo: { entitlements: { active: {} } } }; } } });
  let finish!: () => void;
  let allow!: () => Promise<void>;
  mockModule('../src/components/app/FirstRunValueStep', { FirstRunNotifStep: ({ onLater, onAllow }: { onLater: () => void; onAllow: () => Promise<void> }) => {
    finish = onLater; allow = onAllow; return null;
  } });
  let policy = '';
  const scroller = Object.assign(new EventTarget(), { scrollHeight: 1200, clientHeight: 700, scrollTop: 0 });
  doc.querySelector = (selector: string) => selector === '.app-main' ? scroller : null;
  function DashboardWall() {
    const gate = require('../src/components/app/ValueWall').useAdUnlockGate('ko');
    return h('div', null, h('button', { onClick: () => { void gate.handleUnlockPress(); } }, 'ad-test'),
      h('button', { onClick: gate.openPaywall }, 'pro-test'), gate.portals);
  }
  function LayoutEffects() {
    // 레이아웃의 네이티브 리스너를 마운트한다. 화면 자식은 아래 draw가 각각 그린다.
    require('../src/app/[locale]/app-view/layout').default({ children:null });
    return null;
  }
  const draw = async () => {
    const { AppFirstRunOnboarding } = require('../src/components/app/AppFirstRunOnboarding');
    const { OneStockCard } = require('../src/components/app/OneStockCard');
    const { useOneStockCommand, useOneStockCommandBlocked } = require('../src/components/app/useOneStock');
    function Command({ ticker }: { ticker: string }) {
      const blocked = useOneStockCommandBlocked(ticker);
      require('react').useEffect(() => { if (!blocked) commandReads++; }, [blocked, ticker]);
      return h('b', { 'data-access': useOneStockCommand(ticker, !blocked && quoteReady) ? 'sample-open' : 'sample-locked' });
    }
    await act(async () => root.render(h(Profiler, { id: 'payment', onRender: () => { if (wall) maxDialogs = Math.max(maxDialogs, dialogs()); } }, h(Suspense, null,
      testPushListener && h(LayoutEffects),
      wall && h(DashboardWall),
      showNav && h(require('../src/components/app/AppBottomNav').AppBottomNav),
      showNav && h(require('../src/components/app/CouponGuideHost').CouponGuideHost),
      page === null ? null : page === 'dash' ? h(OneStockCard, { locale: 'ko' }) : h(Command, { ticker: page }),
      h(AppFirstRunOnboarding, {
        onExistingGateSwitch() {}, onNewGatePaywalls: (v: string) => { policy = v; },
      })))));
  };
  const renderCold = async (baseline: boolean | 'beforeS1' = false) => {
    await act(async () => root.render(null));
    // 콜드 스타트에는 이전 WebView의 타이머와 문서 리스너가 넘어가지 않는다.
    discardTimers();
    resetDocumentEvents();
    // 같은 모듈을 참조하는 기능·비콘도 새 WebView의 역체험 상태를 구독한다.
    const { reverse24, createReverse24 } = require('../src/lib/app/reverse24');
    Object.assign(reverse24, baseline === 'beforeS1' ? fromMain('src/lib/app/reverse24.ts').createReverse24() : createReverse24());
    delete require.cache[beaconPath];
    const beacon = require(beaconPath);
    sheetBeacon = beacon.trackFunnel;
    if (!collectBeacons) mockModule(beaconPath, { ...beacon, trackFunnel });
    for (const path of ['../src/lib/app/foregroundProSync', '../src/lib/app/hardGateStore', '../src/lib/app/hardGateReach', '../src/lib/app/hardGateDelay', '../src/lib/app/hardGate', '../src/components/app/ProPaywall',
      '../src/components/app/HardGatePaywall', '../src/components/app/Day0TrialPaywall', '../src/components/app/AppFirstRunOnboarding',
      '../src/components/app/useOneStock', '../src/components/app/OneStockCard',
      '../src/lib/app/oneStockAutoOpen', '../src/components/app/useOneStockAutoOpen']) delete require.cache[require.resolve(path)];
    if (baseline === 'beforeS1') {
      for (const file of ['ProPaywall.tsx', 'HardGatePaywall.tsx', 'useOneStock.ts', 'AppFirstRunOnboarding.tsx']) {
        mockModule('../src/components/app/' + file, fromMain('src/components/app/' + file, 'ac5e017ff'));
      }
    } else if (baseline) {
      for (const file of ['lib/app/hardGate.ts', 'components/app/useOneStockAutoOpen.ts', 'components/app/OneStockCard.tsx', 'components/app/AppFirstRunOnboarding.tsx']) {
        // 역체험 추가 전의 요청 순서 대조. origin/main에는 이미 reverse24가 포함되어 있다.
        mockModule('../src/' + file, fromMain('src/' + file, '1b5b50922'));
      }
    }
    if (autoOpen) {
      if (testPushListener) {
        delete require.cache[require.resolve('../src/app/[locale]/app-view/layout')];
        mockModule('@capacitor/push-notifications', { PushNotifications: {
          checkPermissions: async () => ({ receive:'denied' }),
          addListener: async (name: string, fn: (action: object) => void) => {
            assert.equal(name, 'pushNotificationActionPerformed');
            receivePush = fn;
            return { remove() {} };
          },
        } });
      } else require('../src/lib/app/oneStockAutoOpen').setPushListening(true);
      // 앱 셸의 콜드 스타트. 위젯은 실제 처리기를 통해 네이티브 응답을 기다린다.
      delete require.cache[require.resolve('../src/lib/app/widgetBridge')];
      mockModule('@capacitor/core', { Capacitor: { ...cap, isPluginAvailable: () => true },
        registerPlugin: () => ({ setWatchlist: async () => {} }) });
      mockModule('@capacitor/app', { App: { addListener: async (name: string, listener: typeof widgetEvent) => {
        if (name === 'appUrlOpen') widgetEvent = listener;
        return { remove() {} };
      }, getLaunchUrl: () => launchUrl } });
      require('../src/lib/app/widgetBridge').startWidgetBridge({ locale:'ko', navigate: (p: string) => pushes.push(p) });
    }
    await draw();
  };
  const backgroundTrip = async (duration: number, source: 'both' | 'native' | 'visibility' = 'both') => {
    await act(async () => {
      if (source !== 'visibility') doc.dispatchEvent(new Event('app:pause'));
      if (source !== 'native') {
        doc.visibilityState = 'hidden';
        doc.dispatchEvent(new Event('visibilitychange'));
      }
    });
    now += duration;
    await act(async () => {
      if (source !== 'visibility') doc.dispatchEvent(new Event('app:resume'));
      if (source !== 'native') {
        doc.visibilityState = 'visible';
        doc.dispatchEvent(new Event('visibilitychange'));
      }
    });
  };
  // 언어 이동 직후의 실제 알림 단계에서 [나중에]를 선택한다.
  session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
  await renderCold();
  assert.equal(storage.getItem(HARD_GATE_KEY), '1');
  await act(async () => finish());
  await act(async () => { await new Promise(r => setTimeout(r, 300)); });
  // ★12/19 대표 «2~3번까지는 광고만» — 관문을 늦춘 신규 설치는 1회차 체험 결제 화면(first_run)을 띄우지 않는다.
  assert.doesNotMatch(container.toString(), /role="dialog"/);
  assert.doesNotMatch(container.toString(), /7일 무료로 시작/);
  assert.equal(checks, 0);
  assert.ok(!events.includes('open/first_run'));
  await backgroundTrip(30 * minute);
  assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '1');
  await backgroundTrip(30 * minute + 1);
  // ★12/19 관문 전 회차는 하루 1회 자동 결제 화면도 띄우지 않는다(대표 «2~3번까지는 광고만»).
  assert.equal(policy, 'none');
  assert.doesNotMatch(container.toString(), /role="dialog"/);
  assert.equal(checks, 0);
  await backgroundTrip(31 * minute);
  assert.equal(checks, 1);
  const gateHtml = container.toString();
  assert.match(gateHtml, /data-hard-gate/);
  assert.doesNotMatch(gateHtml, /aria-label="닫기"/);
  assert.equal(policy, 'none');
  assert.equal(events.filter(e => e === 'fr_judge/hg_pass12').length, 2);
  assert.equal(events.filter(e => e === 'fr_judge/hg_reach3').length, 1);
  assert.ok(events.includes('fr_judge/hg_run3'));
  storage.removeItem(HARD_GATE_RUNS_KEY);
  delay = 1;
  await renderCold();
  assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '1');
  assert.equal(container.toString(), gateHtml);
  assert.ok(events.includes('fr_judge/hg_run1'));
  delay = 3;
  now = start + ageLimit;
  await renderCold();
  assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
  assert.equal(container.toString(), gateHtml);
  assert.ok(events.includes('fr_judge/hg_age72'));
  enabled = false;
  await renderCold();
  assert.equal(policy, 'normal');
  assert.doesNotMatch(container.toString(), /role="dialog"/);

  for (const scenario of ['콜드 스타트 2', '31분 복귀', '29분 복귀', '실패 안전 후 다음 회차'] as const) {
    await t.test('delay=2 · ' + scenario, async () => {
      await act(async () => root.render(null));
      storage.clear();
      session.clear();
      events.length = 0;
      checks = configReads = 0;
      platform = scenario === '콜드 스타트 2' ? 'ios' : 'android';
      delay = 2;
      enabled = true;
      hasOffers = true;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
      await renderCold();
      await act(async () => finish());
      assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '1');
      assert.equal(storage.getItem(ONBOARDED_KEY), 'accepted');
      assert.equal(checks, 0);
      assert.deepEqual(events.filter(e => e.endsWith('/hg_pass12')), ['fr_judge/hg_pass12']);
      if (scenario === '콜드 스타트 2') {
        session.clear(); // 새 JS 실행에는 같은 origin의 localStorage만 남는다.
        await renderCold();
      } else if (scenario === '29분 복귀') {
        now += 2 * 60 * minute; // 앞에서 쓴 시간이 길어도 백그라운드는 29분뿐이다.
        await backgroundTrip(29 * minute);
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '1');
        assert.equal(configReads, 1);
        assert.equal(checks, 0);
        assert.ok(!events.includes('fr_judge/hg_reach3'));
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        return;
      } else {
        hasOffers = scenario !== '실패 안전 후 다음 회차';
        await backgroundTrip(31 * minute, scenario === '31분 복귀' ? 'native' : 'visibility');
      }
      assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
      assert.equal(configReads, 2);
      assert.equal(checks, 1);
      assert.deepEqual(events.filter(e => e.endsWith('/hg_reach3')), ['fr_judge/hg_reach3']);
      if (scenario === '실패 안전 후 다음 회차') {
        assert.ok(!events.includes('fr_judge/hg_nooffer'));
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        hasOffers = true;
        await backgroundTrip(31 * minute);
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '3');
        assert.equal(checks, 2);
        assert.equal(events.filter(e => e === 'fr_judge/hg_nooffer').length, 1);
        assert.ok(events.includes('fr_judge/hg_run3'));
      } else {
        assert.ok(events.includes('fr_judge/hg_run2'));
      }
      assert.ok(events.includes('open/hard_gate'));
      assert.match(container.toString(), /data-hard-gate=/);
      assert.doesNotMatch(container.toString(), /aria-label="닫기"/);
      if (scenario === '31분 복귀') {
        const sheet = container.getElementsByTagName('button')[0];
        purchasePending = true;
        await backgroundTrip(31 * minute);
        assert.equal(container.getElementsByTagName('button')[0], sheet, '진행 중 결제 화면을 유지한다');
        purchasePending = false;
        await backgroundTrip(31 * minute);
        assert.equal(checks, 2, '이미 관문 회차를 넘겼어도 스토어를 다시 확인한다');
        assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
        enabled = false;
        await backgroundTrip(31 * minute);
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        enabled = true;
        await backgroundTrip(31 * minute);
        assert.equal(checks, 3);
        assert.ok(events.includes('fr_judge/hg_run4p'));
      }
    });
  }
  await t.test('종목 1개 무료 · 실제 첫 실행 마침→카드→cmd→두 번째 관문→2회차', async () => {
    await act(async () => root.render(null));
    storage.clear();
    session.clear();
    events.length = 0;
    why.length = 0;
    Object.assign(win, { addEventListener() {}, removeEventListener() {} });
    platform = 'ios';
    oneStock = enabled = hasOffers = true;
    delay = 2;
    page = 'dash';
    session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
    await renderCold();
    const readsBeforeFinish = configReads;
    assert.doesNotMatch(container.toString(), /무료로 열기/);
    await act(async () => finish());
    assert.equal(configReads, readsBeforeFinish);
    assert.match(container.toString(), /무료 PRO 분석 1회/);
    assert.match(container.toString(), /±4\.8%/);
    const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === '무료로 열기')!;
    const props = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
    await act(async () => (button as any)[props].onClick());
    page = 'MSFT';
    await draw();
    assert.match(container.toString(), /sample-open/);
    assert.equal(JSON.parse(storage.getItem('signumhq.app.oneStock.v1')!).ticker, page);
    page = 'dash';
    await draw();
    assert.doesNotMatch(container.toString(), /무료로 열기|role="dialog"/);
    page = 'MSFT';
    await draw();
    assert.match(container.toString(), /sample-open/);
    page = 'NVDA';
    await draw();
    assert.match(container.toString(), /방금 본 MSFT 분석/);
    assert.doesNotMatch(container.toString(), /aria-label="닫기"|sample-open/);
    await draw();
    assert.deepEqual(events.filter(e => e.startsWith('onestock_')), [
      'onestock_card_shown/card', 'onestock_open/card', 'onestock_gate/hard_gate_onestock',
    ]);
    assert.equal(events.filter(e => e === 'open/hard_gate_onestock').length, 1);
    assert.equal(events.filter(e => e === 'open/hard_gate' || e.startsWith('fr_judge/hg_run')).length, 0);
    // ★12/6 진단: 대상 → 무료 종목 준비 → 화면에 걸림. 카드 후보가 있었으니 os_nocard 없음.
    // 자동 열기 스위치가 꺼진 시나리오 — 시도·꺼짐 진단이 함께 찍힌다(12/10)
    assert.deepEqual([...why].sort(), ['os_ao_off', 'os_ao_try', 'os_card_tap', 'os_pub', 'os_session', 'os_target']);
    assert.ok(!events.includes('open/first_run'));
    let respond!: () => void;
    configDelay = new Promise<void>(resolve => { respond = resolve; });
    const beforeResume = commandReads;
    await backgroundTrip(31 * minute);
    assert.match(container.toString(), /방금 본 MSFT 분석/);
    assert.equal(commandReads, beforeResume, '새 설정 대기 중 cmd 데이터 훅 차단');
    await act(async () => respond());
    configDelay = null;
    assert.match(container.toString(), /data-hard-gate/);
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    assert.deepEqual(events.filter(e => e.startsWith('fr_judge/hg_run')), ['fr_judge/hg_run2']);
    assert.equal(commandReads, beforeResume, '연속된 관문 아래 차단 유지');
    enabled = false;
    await backgroundTrip(31 * minute);
    assert.doesNotMatch(container.toString(), /data-hard-gate=/);
    assert.equal(commandReads, beforeResume + 1);
    enabled = true;
    page = 'MSFT';
    await renderCold();
    assert.ok(events.includes('open/hard_gate'));
    assert.doesNotMatch(container.toString(), /방금 본 MSFT 분석|sample-open/);
  });

  for (const [scenario, outcome] of [
    ['켜짐', 'os_autoopen'], ['꺼짐', null], ['2회차', null], ['기존 완료', null],
    ['PRO', 'os_auto_blocked'], ['결제', 'os_auto_blocked'], ['광고', 'os_auto_blocked'],
    ['딥링크', 'os_auto_route'], ['다른 종목에서 복귀', 'os_auto_route'], ['종목 열람 표식', 'os_auto_used'],
    ['기기 표식', 'os_auto_used'], ['카드 없음', 'os_auto_nocard'], ['1499ms 준비', 'os_autoopen'],
    ['준비 시간 초과', 'os_auto_timeout'], ['카드 시간 초과', 'os_auto_timeout'],
  ] as const) {
    await t.test('온보딩 직후 자동 열기 · ' + scenario, async t => {
      // Node MockTimers can fire the cleared switch timer before the replacement card
      // timer at the same deadline. Exercise real cancellation in this one case.
      const realDeadline = scenario === '카드 시간 초과';
      if (!realDeadline) t.mock.timers.enable({ apis: ['setTimeout'] });
      await act(async () => root.render(null));
      storage.clear(); session.clear(); pushes.length = why.length = events.length = 0;
      platform = 'ios'; page = 'dash'; route = '/app-view/dash';
      autoOpen = scenario !== '꺼짐';
      oneStock = enabled = hasOffers = true;
      stripeEntitled = scenario === 'PRO';
      purchasePending = scenario === '결제';
      missingCard = scenario === '카드 없음';
      let release = () => {};
      if (scenario === '카드 시간 초과') weeklyCardDelay = new Promise<void>(r => { release = r; });
      if (scenario === '준비 시간 초과' || scenario === '1499ms 준비') infoResponse = new Promise<void>(r => { release = r; });
      const mark = 'signumhq.app.oneStock.autoOpen.v1';
      if (scenario === '기기 표식') storage.setItem(mark, '1');
      if (scenario === '종목 열람 표식') storage.setItem('signumhq.app.oneStock.v1', JSON.stringify({ ticker:'AMD', at:now }));
      if (scenario === '광고') storage.setItem('signumhq.app.hardGate.adPass.granted', require('../src/lib/app/hardGateAdPass').adPassDay());
      if (scenario === '2회차') storage.setItem(HARD_GATE_RUNS_KEY, '1');
      if (scenario === '기존 완료') {
        storage.setItem(HARD_GATE_KEY, '1');
        storage.setItem(ONBOARDED_KEY, 'accepted');
      }
      if (scenario === '딥링크') win.location.pathname = '/ko/app-view/guardian';
      if (scenario === '다른 종목에서 복귀') page = 'AMD';
      t.after(() => {
        win.location.pathname = '/ko/app-view/dash'; route = '/app-view/dash'; page = 'dash';
        autoOpen = missingCard = stripeEntitled = purchasePending = false;
        weeklyCardDelay = infoResponse = null;
      });
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      assert.deepEqual(pushes, []);
      if (scenario === '딥링크' || scenario === '다른 종목에서 복귀') {
        win.location.pathname = '/ko/app-view/dash'; page = 'dash'; await draw();
      }
      if (scenario !== '기존 완료') await act(async () => finish());
      if (weeklyCardDelay || infoResponse) {
        assert.deepEqual(pushes, []);
        const elapsed = scenario === '1499ms 준비' ? 1499 : 1501;
        now += elapsed;
        await act(async () => {
          if (realDeadline) await new Promise(resolve => schedule(resolve, elapsed));
          else t.mock.timers.tick(elapsed);
        });
        if (scenario === '준비 시간 초과') assert.match(container.toString(), /aria-busy="true"/);
        await act(async () => release());
      }
      const opened = outcome === 'os_autoopen';
      assert.deepEqual(pushes, opened ? ['/ko/app-view/cmd?t=MSFT'] : []);
      assert.deepEqual(why.filter(src => src.startsWith('os_auto')), outcome ? [outcome] : []);
      // ★12/10 조용히 끝나던 경로 진단 — 시도 시작은 첫 회차 대상마다, 꺼짐은 os_ao_off
      if (scenario === '꺼짐') assert.deepEqual(why.filter(src => src.startsWith('os_ao_')), ['os_ao_try', 'os_ao_off']);
      if (outcome) assert.deepEqual(why.filter(src => src.startsWith('os_ao_')), ['os_ao_try']);
      if (scenario === '2회차' || scenario === '기존 완료') assert.deepEqual(why.filter(src => src.startsWith('os_ao_')), [], '비대상은 진단 0');
      assert.ok(why.filter(src => src.startsWith('os_auto') || src === 'os_ao_off' || src === 'os_ao_wait').length <= 1, '시도당 종료 기록 1회 이하');
      if (outcome) assert.ok(require('../src/lib/app/funnelSchema').isFunnelSrc(outcome));
      assert.equal(storage.getItem(mark), opened || scenario === '기기 표식' ? '1' : null);
      if (opened) {
        page = 'MSFT'; await draw();
        assert.ok(events.includes('onestock_open/card'));
        route = '/app-view/dash'; page = 'dash'; await draw();
        await renderCold();
        assert.equal(pushes.length, 1);
      }
    });
  }

  for (const scenario of ['광고 스토어 조회', '내 종목 시트', '웹 PRO 지연', '위젯 주소 지연', '위젯 없음 지연',
    '가디언 이동 중', '같은 카드 재탭', '권한 1501ms와 잠긴 기능',
    '준비 중 푸시', '자동 열기 뒤 푸시', '자동 열기 뒤 위젯', '무료 웹 등급 1499ms', '웹 무료 확인 실패'] as const) {
    await t.test('관문 재현 · ' + scenario, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await act(async () => root.render(null));
      storage.clear(); session.clear(); pushes.length = events.length = why.length = 0;
      platform = 'ios'; page = 'dash'; route = '/app-view/dash'; delay = 2;
      enabled = ask = autoOpen = oneStock = hasOffers = true;
      const ui = require('../src/lib/app/watchlistUI').wlUI;
      let release!: () => void;
      let resolveLaunch!: (value?: { url: string }) => void;
      testPushListener = scenario.endsWith('푸시');
      const widget = scenario.startsWith('위젯');
      if (widget) launchUrl = new Promise(resolve => { resolveLaunch = resolve; });
      if (scenario === '권한 1501ms와 잠긴 기능') infoResponse = new Promise(r => { release = r; });
      else weeklyCardDelay = new Promise(r => { release = r; });
      wall = scenario === '광고 스토어 조회' || scenario === '권한 1501ms와 잠긴 기능';
      showNav = scenario === '가디언 이동 중';
      if (showNav) t.mock.method(require('../src/i18n/routing'), 'useRouter', () => ({
        replace: (path: string) => pushes.push(path),
      }));
      if (scenario === '웹 무료 확인 실패') {
        t.mock.method(require('../src/contexts/TierContext'), 'useTier', () => ({
          tier:'free', isLoggedIn:true, loading:false, confirmedFree:false,
        }));
      }
      const mockTier = require('../src/components/app/useHardGateTier');
      if (scenario === '웹 PRO 지연' || scenario === '무료 웹 등급 1499ms') {
        tierLoading = true;
        delete require.cache[require.resolve('../src/components/app/useHardGateTier')];
      }
      t.after(async () => {
        await act(async () => root.render(null));
        ui.closeSheet();
        mockModule('../src/components/app/useHardGateTier', mockTier);
        weeklyCardDelay = infoResponse = storeResponse = null;
        launchUrl = Promise.resolve(undefined);
        testPushListener = wall = showNav = tierLoading = stripeEntitled = ask = autoOpen = false;
        receivePush = undefined;
        route = '/app-view/dash';
      });
      const press = (el: any) => act(async () => {
        const props = el[Object.keys(el).find(k => k.startsWith('__reactProps$'))!];
        props.onClick({ stopPropagation() {} });
      });
      const button = (label: string) => Array.from(container.getElementsByTagName('button') as ArrayLike<Element>)
        .find(b => b.textContent === label);
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      if (tierLoading) {
        now += 2001;
        await act(async () => t.mock.timers.tick(2001));
      }
      await act(async () => finish());
      if (scenario === '광고 스토어 조회') {
        storeResponse = new Promise(() => {});
        await press(button('ad-test'));
        assert.ok(require('../src/lib/app/trialAnnounce').gateSheetRequestPending());
      }
      if (scenario === '내 종목 시트') await act(async () => ui.openSheet({ kind:'mapInfo' }));
      if (showNav) {
        doc.dispatchEvent(new Event('pointerdown'));
        await press(container.getElementsByTagName('nav')[0].getElementsByTagName('button')[1]);
      }
      if (infoResponse) {
        now += 1501;
        await act(async () => t.mock.timers.tick(1501));
        assert.match(container.toString(), /aria-busy="true"/);
      }
      const tapPush = () => act(async () => {
        assert.ok(receivePush);
        receivePush({ notification:{ data:{ type:'weekly' } } });
      });
      if (scenario === '준비 중 푸시') await tapPush();
      await act(async () => release());
      if (scenario === '자동 열기 뒤 푸시') await tapPush();
      if (scenario === '자동 열기 뒤 위젯') {
        await act(async () => widgetEvent?.({ url:'signumhq-app://watchlist' }));
      }
      if (scenario === '같은 카드 재탭') await press(button('무료로 열기'));
      if (widget) {
        assert.deepEqual(pushes, []);
        await act(async () => resolveLaunch(scenario === '위젯 주소 지연' ? { url:'signumhq-app://watchlist' } : undefined));
      }
      if (tierLoading) {
        assert.deepEqual(pushes, []);
        now += 1499;
        await act(async () => t.mock.timers.tick(1499));
        tierLoading = false; stripeEntitled = scenario === '웹 PRO 지연'; await draw();
      }
      if (infoResponse) {
        const row = require('../src/components/app/TodayPicksCard').TodayPickRow({
          p:{ kind:'econ', ticker:'', label:'', what:'', why:'' }, ui:{}, locale:'ko', locked:true, onOpen:assert.fail,
        });
        await act(async () => row.props.onClick());
        assert.match(container.toString(), /data-hard-gate=/);
        assert.ok(why.includes('os_ask_b_show'));
        assert.ok(!events.includes('open/value_wall'));
      }
      const cmd = '/ko/app-view/cmd?t=MSFT';
      const expected: Partial<Record<typeof scenario, string[]>> = {
        '가디언 이동 중':['/app-view/guardian'], '위젯 주소 지연':['/ko/app-view/watchlist'], '같은 카드 재탭':[cmd],
        '위젯 없음 지연':[cmd], '무료 웹 등급 1499ms':[cmd], '준비 중 푸시':['/ko/app-view/earnings'],
        '자동 열기 뒤 푸시':[cmd, '/ko/app-view/earnings'], '자동 열기 뒤 위젯':[cmd, '/ko/app-view/watchlist'],
      };
      assert.deepEqual(pushes, expected[scenario] ?? []);
    });
  }

  await t.test('종목 스위치 OFF 첫 실행 · 온보딩 전후 HTML 및 순서별 전체 요청을 main과 대조', async t => {
    t.mock.timers.enable({ apis:['setTimeout'] });
    platform = 'ios'; page = 'dash'; route = '/app-view/dash';
    delay = 2; enabled = hasOffers = true; oneStock = ask = autoOpen = false;
    const capture = async (baseline: boolean) => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); appFetch.mock.resetCalls();
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold(baseline);
      const onboarding = container.toString();
      await act(async () => finish());
      await act(async () => t.mock.timers.tick(1501));
      return { onboarding, html:container.toString(), urls:appFetch.mock.calls.map(call => call.arguments[0]) };
    };
    const before = await capture(true);
    const after = await capture(false);
    assert.ok(after.urls.includes('/api/app/one-stock-switch'));
    assert.ok(!after.urls.includes('/api/app/one-stock-autoopen'));
    // 신규 스위치 1회만 추가된다. 기존 요청은 순서·횟수까지 같아야 한다.
    assert.equal(after.urls.filter(url => url === '/api/app/reverse24').length, 1);
    assert.equal(after.urls.filter(url => url === '/api/app/day0').length, 1);
    // ★12/19 대표 «2~3번까지는 광고만» — 관문 전 신규 설치는 first_run 없음.
    // main(1b5b50922)은 1회차에 first_run 체험 시트를 열고 그 시트만의 요청 3개를 끝에 보냈다. 지금은 시트·요청 모두 없다.
    const firstRunOnly = ['/api/today-picks?loc=ko&gateValue=1', '/api/app/trial-reminder', '/api/app/bf-pw'];
    assert.match(before.html, /aria-label="PRO 7일 무료 체험"/);
    assert.deepEqual(before.urls.slice(-firstRunOnly.length), firstRunOnly);
    assert.doesNotMatch(after.html, /role="dialog"/);
    assert.equal(after.html, '<main xmlns="http://www.w3.org/1999/xhtml"></main>');
    assert.deepEqual({ ...after, urls: after.urls.filter(url => url !== '/api/app/reverse24') },
      { ...before, html: after.html, urls: before.urls.slice(0, -firstRunOnly.length) });
    t.diagnostic('종목 OFF 첫 실행 ' + after.urls.join(' → '));
  });

  await t.test('day0 OFF · 자동 열기와 상세 복귀의 HTML·기존 요청·관문 이벤트를 main과 대조', async t => {
    t.after(() => { ask = autoOpen = false; });
    platform = 'ios'; delay = 2; oneStock = ask = autoOpen = true;
    const capture = async (baseline: boolean) => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); appFetch.mock.resetCalls();
      // 두 비교본 모두 광고 하루 이용 스위치의 10초 캐시 밖에서 시작한다.
      now += minute;
      page = 'dash'; route = '/app-view/dash'; pushes.length = why.length = events.length = 0;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold(baseline);
      await act(async () => finish());
      assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
      page = 'MSFT'; await draw();
      const detail = container.toString();
      page = 'dash'; await draw();
      const urls = appFetch.mock.calls.map(call => call.arguments[0]);
      assert.equal(urls.filter(url => url === '/api/app/day0').length, 1);
      assert.equal(events.filter(e => e === 'fr_judge/d0_off').length, 1);
      assert.equal(urls.filter(url => url === '/api/app/reverse24').length, baseline ? 0 : 1);
      return { detail, dash:container.toString(), urls:urls.filter(url => url !== '/api/app/day0' && url !== '/api/app/reverse24'),
        events:events.filter(e => e !== 'fr_judge/d0_off'), why:[...why] };
    };
    const main = await capture(true);
    assert.deepEqual(await capture(false), main);
  });

  function installClock(t: TestContext) {
    // 이전 WebView의 clearTimeout과 새 가상 타이머의 번호가 겹치지 않게 객체로 구분한다.
    const clock = new Map<object, { at: number; fire(): void }>();
    t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms = 0) => {
      const id = {};
      clock.set(id, { at: now + ms, fire: fn });
      return id;
    });
    t.mock.method(globalThis, 'clearTimeout', (id: object) => clock.delete(id));
    return async (ms: number) => {
      now += ms;
      await act(async () => {
        for (const [id, entry] of [...clock].sort((a, b) => a[1].at - b[1].at)) {
          if (entry.at <= now && clock.delete(id)) entry.fire();
        }
      });
    };
  }

  for (const mode of ['off', 'c', '늦은 r', '시간 초과']) {
    await t.test('역체험 스위치 지연 · ' + mode + ' · main과 같은 자동 열기 1회', async t => {
      const tick = installClock(t);
      const { reverseArm, REVERSE24_PERSIST_KEYS, reverse24 } = require('../src/lib/app/reverse24');
      t.after(() => { reverseResponse = null; ask = autoOpen = false; });
      platform = 'ios'; delay = 2; oneStock = ask = autoOpen = enabled = hasOffers = true;
      page = 'dash'; route = '/app-view/dash';
      const capture = async (baseline: boolean) => {
        await act(async () => root.render(null));
        storage.clear(); session.clear(); pushes.length = why.length = events.length = 0;
        storage.setItem(REVERSE24_PERSIST_KEYS[1], ['test-0', 'test-1'].find(id => reverseArm(id) === (mode === 'c' ? 'c' : 'r'))!);
        session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
        let release!: (value: Response) => void;
        reverseResponse = new Promise(resolve => { release = resolve; });
        await renderCold(baseline);
        await act(async () => finish());
        await tick(mode === '시간 초과' ? 2100 : 1600);
        assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
        await act(async () => release(Response.json({ on: mode !== 'off' })));
        await tick(500);
        assert.equal(why.filter(src => src === 'os_autoopen').length, 1);
        if (!baseline) {
          assert.equal(JSON.parse(storage.getItem(REVERSE24_PERSIST_KEYS[0])!).arm, 'none');
          assert.equal(reverse24.arm(), undefined);
          assert.ok(!events.includes('reverse24_assign/app'));
          assert.equal(reverse24.active(), false);
          assert.equal(events.includes('reverse24_start/app'), false);
        }
        return { pushes: [...pushes], why: [...why], html: container.toString(),
          events: events.filter(e => !e.startsWith('reverse24_')) };
      };
      const main = await capture(true);
      assert.deepEqual(await capture(false), main);
    });
  }

  for (const scenario of ['결제 취소', '복원 종료', '조회 중 복원', '지연 중 화면 이동', '광고 패스 후 복귀', '장시간 복귀 결제', '장시간 복귀 복원', '31분 복귀 지연', '저장 약관 왕복', '조회 중 광고 패스']) {
    await t.test('역체험 만료 · ' + scenario, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = why.length = refreshes = 0;
      const tick = installClock(t);
      const { reverseArm, REVERSE24_MS, REVERSE24_PERSIST_KEYS, reverse24 } = require('../src/lib/app/reverse24');
      const { adPassDay, recordAdPassReward } = require('../src/lib/app/hardGateAdPass');
      const { proPurchaseState } = require('../src/lib/app/proPurchaseState');
      const grant = () => assert.equal(recordAdPassReward({ day: adPassDay(), required: 1 }, 'hard_gate'), 'granted');
      storage.setItem(REVERSE24_PERSIST_KEYS[1], ['test-0', 'test-1'].find(id => reverseArm(id) === 'r')!);
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      platform = 'ios'; page = 'dash'; route = '/app-view/dash'; delay = 2;
      reverseOn = enabled = hasOffers = true;
      ask = oneStock = autoOpen = day0 = false;
      adPassRequired = 1;
      let release!: () => void;
      const flow = (on: boolean) => { purchasePending = on; flowListeners.forEach(fn => fn()); };
      t.after(async () => {
        await act(async () => { root.render(null); release?.(); flow(false); });
        reverseOn = false; reverseResponse = infoResponse = null; adPassRequired = 0;
        route = '/app-view/dash';
      });
      await renderCold();
      assert.equal(reverse24.active(), true);
      await act(async () => finish());
      const reads = () => appFetch.mock.calls.filter(c => c.arguments[0] === '/api/app/reverse24').length;
      const assignedReads = reads();
      if (scenario === '광고 패스 후 복귀') {
        await backgroundTrip(REVERSE24_MS + 1);
        await act(async () => grant());
        await tick(3500);
        assert.equal(reverse24.phase(), 'done');
        assert.equal(refreshes, 0);
        assert.doesNotMatch(container.toString(), /data-hard-gate/);
        assert.ok(!events.includes('open/reverse24'));
        return;
      }
      if (scenario === '31분 복귀 지연') {
        reverseResponse = new Promise(resolve => setTimeout(() => resolve(Response.json({ on:true })), 1000));
        const before = appFetch.mock.calls.length;
        await backgroundTrip(31 * minute);
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
        for (const ms of [0, 1000, 5000]) {
          await tick(ms);
          assert.ok(reverse24.active());
          assert.equal(reads(), assignedReads);
          assert.doesNotMatch(container.toString(), /data-hard-gate/);
          assert.ok(!events.includes('open/hard_gate'));
          assert.ok(!events.includes('open/reoffer'));
        }
        assert.ok(!appFetch.mock.calls.slice(before).some(c => c.arguments[0] === '/api/app/reoffer'));
        return;
      }
      if (scenario === '저장 약관 왕복') {
        infoResponse = new Promise<void>(resolve => { release = resolve; });
        const before = infoReads;
        await act(async () => reverse24.saved());
        await tick(500);
        for (let i = 0; i < 3; i++) {
          route = '/app-view/terms';
          await draw();
          await tick(500);
          route = '/app-view/dash';
          await draw();
          await tick(500);
          assert.equal(refreshes, 1);
          assert.equal(infoReads - before, 1);
        }
        await act(async () => release());
        await tick(500);
        assert.equal(events.filter(e => e === 'open/reverse24').length, 1);
        assert.equal(reads(), assignedReads);
        return;
      }
      if (scenario.startsWith('장시간 복귀')) {
        const pending = new Promise<void>(resolve => { release = resolve; });
        await act(async () => {
          if (scenario.endsWith('복원')) flow(true);
          else void proPurchaseState.run(async () => {
            await pending;
            return { ok:false, isPro:false, cancelled:true };
          }, async () => false);
        });
        reverseResponse = new Promise(() => {});
        await backgroundTrip(REVERSE24_MS + minute);
        await tick(8500);
        assert.equal(reads(), assignedReads);
        assert.equal(reverse24.pending(), 'expiry');
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
        assert.doesNotMatch(container.toString(), /data-hard-gate/);
        route = '/app-view/terms';
        await draw();
        await act(async () => { release(); flow(false); });
        await tick(500);
        assert.equal(reverse24.pending(), 'expiry');
        route = '/app-view/dash';
        await draw();
        await tick(500);
        assert.equal(reverse24.phase(), 'done');
        assert.equal(refreshes, 0);
        assert.ok(!events.includes('open/reverse24'));
        assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
        assert.match(container.toString(), /data-hard-gate/);
        return;
      }
      await backgroundTrip(31 * minute);
      assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
      const pending = new Promise<void>(resolve => { release = resolve; });
      const duringRead = scenario.startsWith('조회 중') || scenario === '지연 중 화면 이동';
      if (duringRead) infoResponse = pending;
      else if (scenario === '결제 취소') {
        await act(async () => {
          void proPurchaseState.run(async () => {
            await pending;
            return { ok:false, isPro:false, cancelled:true };
          }, async () => false);
        });
      } else await act(async () => flow(true));
      await tick(REVERSE24_MS - 31 * minute);
      await tick(400);
      assert.equal(reverse24.pending(), 'expiry');
      assert.equal(refreshes, duringRead ? 1 : 0);
      if (scenario === '지연 중 화면 이동') {
        for (const path of ['flow', 'terms', 'dash', 'watchlist']) {
          route = '/app-view/' + path;
          await draw();
          await tick(path === 'watchlist' ? 199 : 800);
          assert.equal(refreshes, 1);
        }
        assert.equal(reverse24.pending(), 'expiry');
        await tick(1);
        assert.equal(reverse24.phase(), 'done');
        assert.match(container.toString(), /data-hard-gate/);
        await act(async () => release());
      } else if (scenario === '조회 중 광고 패스') {
        await act(async () => { grant(); release(); });
        await tick(500);
        assert.equal(reverse24.phase(), 'done');
        assert.doesNotMatch(container.toString(), /data-hard-gate/);
        assert.ok(!events.includes('open/reverse24'));
        return;
      } else {
        if (duringRead) await act(async () => { flow(true); release(); });
        await tick(8500);
        assert.equal(reverse24.pending(), 'expiry');
        assert.doesNotMatch(container.toString(), /data-hard-gate/);
        await act(async () => { release(); flow(false); });
      }
      await tick(500);
      assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
      assert.equal(reverse24.pending(), null);
      assert.equal(refreshes, duringRead ? 1 : 0);
      assert.ok(!events.includes('open/reverse24'));
      assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
      assert.match(container.toString(), /data-hard-gate/);
    });
  }

  for (const scenario of ['c', '저장', '스토어 PRO', '웹 PRO', '결제 중', '체험 없음', '스토어 미확인']) {
    await t.test('역체험 첫 실행 · ' + scenario, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = why.length = 0;
      const tick = installClock(t);
      const { reverseArm, REVERSE24_PERSIST_KEYS, reverse24 } = require('../src/lib/app/reverse24');
      const arm = scenario === 'c' ? 'c' : 'r';
      storage.setItem(REVERSE24_PERSIST_KEYS[1], ['test-0', 'test-1'].find(id => reverseArm(id) === arm)!);
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      platform = 'ios'; page = 'dash'; route = '/app-view/dash'; delay = 2;
      reverseOn = day0 = enabled = hasOffers = oneStock = true;
      ask = autoOpen = false;
      t.after(() => {
        reverseOn = day0 = storeEntitled = stripeEntitled = purchasePending = false;
        offers.forEach(offer => { offer.trialDays = 7; });
      });
      const signal = require('../src/lib/app/gatePaywall').storeProSignal;
      const entitlement = require('../src/lib/app/proEntitlement');
      if (scenario === '스토어 미확인') t.mock.method(signal, 'latest', () => null);
      if (scenario === '스토어 PRO') {
        storeEntitled = true;
        signal.mark(++now);
        entitlement.notifyProPurchased(true);
        t.after(async () => { await act(async () => entitlement.confirmExpiredStorePro(++now)); });
      }
      stripeEntitled = scenario === '웹 PRO';
      purchasePending = scenario === '결제 중';
      await renderCold();
      assert.equal(events.includes('reverse24_start/app'), false);
      await act(async () => finish());
      await draw();
      assert.equal(events.filter(e => e === 'reverse24_assign/app').length, 1);
      const starts = scenario === '저장' || scenario === '체험 없음';
      assert.equal(events.filter(e => e === 'reverse24_start/app').length, starts ? 1 : 0);
      if (scenario === '스토어 미확인') return;
      assert.equal(why.includes('os_pub'), arm === 'c');
      if (arm === 'c') {
        await tick(45_000);
        assert.ok(events.includes('open/day0'));
        return;
      }
      assert.equal(policy, 'none');
      if (scenario === '체험 없음') offers.forEach(offer => { offer.trialDays = 0; });
      await draw();
      const { createWatchlistStore } = require('../src/lib/app/watchlist');
      const list = createWatchlistStore({ storage: () => storage, onAdded: reverse24.saved });
      await act(async () => { list.add('MSFT', 'star', 5); });
      await tick(500);
      await tick(45_000);
      assert.deepEqual(events.filter(e => e.startsWith('open/')), scenario === '저장' ? ['open/reverse24'] : []);
      if (scenario === '저장') {
        assert.match(container.toString(), /7일 무료로 시작/);
        assert.match(container.toString(), /aria-label="닫기"/);
      }
    });
  }

  await t.test('day0 · 종목 OFF·준비 실패 시 스위치와 무관하게 main과 같은 시각·HTML·열림 횟수', async t => {
    const tick = installClock(t);
    t.after(() => { day0Response = null; oneStock = false; hasOffers = true; });
    page = 'dash'; route = '/app-view/dash'; delay = 2;
    enabled = true; ask = autoOpen = false;
    const capture = async (baseline: boolean, mode: string) => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = 0;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      let release!: (value: Response) => void;
      day0Response = mode === '지연' || mode === '시간 초과' ? new Promise(resolve => { release = resolve; })
        : mode === '실패' ? Promise.resolve(new Response(null, { status: 503 }))
        : Promise.resolve(Response.json({ on: mode === '켜짐' }));
      await renderCold(baseline);
      await tick(500);
      await act(async () => finish());
      const frames = [];
      for (const ms of [0, 249, 1, 1250, 45000]) {
        await tick(ms);
        frames.push({ html:container.toString(), opens:events.filter(e => e.startsWith('open/')), dialogs:dialogs() });
        if (ms === 1 && mode === '지연') await act(async () => release(Response.json({ on:true })));
      }
      return frames;
    };
    for (platform of ['ios', 'android']) for (oneStock of [false, true]) {
      hasOffers = !oneStock; // 무료 세션 준비 실패 뒤 기존 체험 훅은 정상 응답
      const main = await capture(true, '꺼짐');
      assert.deepEqual(main.map(f => f.dialogs), [0, 0, 1, 1, 1]);
      assert.deepEqual(main.at(-1)?.opens, ['open/first_run']);
      // ★12/19 대표 «2~3번까지는 광고만» — 관문 전 신규 설치는 first_run 없음.
      // main은 1250ms 시점부터 first_run을 열었다. 지금은 모든 시점이 첫 화면(시트 없음)과 같고, day0 스위치와 무관한 점은 그대로다.
      assert.equal(main[0].dialogs, 0);
      assert.deepEqual(main[0].opens, []);
      const noFirstRun = main.map(() => ({ ...main[0] }));
      for (const mode of ['지연', '실패', '꺼짐', '시간 초과', '켜짐']) {
        assert.deepEqual(await capture(false, mode), noFirstRun, platform + '/' + oneStock + '/' + mode);
      }
    }
  });

  await t.test('S1 OFF · 신뢰 문구 외 첫 안내·무료 열람·A 화면과 요청·이벤트 동일', async t => {
    const before = now;
    t.after(() => { now = before; ask = autoOpen = false; });
    platform = 'ios'; delay = 2; enabled = oneStock = ask = autoOpen = true;
    const capture = async (baseline: false | 'beforeS1') => {
      await act(async () => root.render(null));
      now += minute;
      storage.clear(); session.clear(); appFetch.mock.resetCalls();
      page = 'dash'; route = '/app-view/dash'; pushes.length = why.length = events.length = 0;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold(baseline);
      const onboarding = container.toString();
      await act(async () => finish());
      page = 'MSFT'; await draw();
      const detail = container.toString();
      page = 'dash'; await draw();
      assert.ok(why.includes('os_ask_a_show'));
      return { onboarding, detail, dash:container.toString(), urls:appFetch.mock.calls.map(c => c.arguments[0]),
        pushes:[...pushes], events:[...events], why:[...why] };
    };
    const main = await capture('beforeS1');
    const oldLine = '<p data-trust-line="">오늘은 결제되지 않아요 · 언제든 해지 가능</p>';
    assert.ok(main.dash.includes(oldLine));
    main.dash = withTrialCopy(main.dash.replace(oldLine, '<p lang="ko" data-trust-line="">오늘은 결제되지 않아요</p>'));
    assert.deepEqual(await capture(false), main);
  });

  for (const scenario of ['닫기', '무료 보기', '종목 스위치 OFF', '스토어 PRO', '웹 PRO', '결제 중', '체험 없음', '다른 기간', '상품 없음', '결제 불가', '숨김', '약관', '지연', '스위치 지연', '재마운트', '회차 교체',
    '상품 준비 후 599ms', '상품 준비 후 600ms']) {
    await t.test('S1 · ' + scenario, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); pushes.length = why.length = events.length = 0;
      // 기존 day0 시나리오가 ET 자정을 넘지 않도록 각 설치의 가상 시계를 복구한다.
      const before = now;
      platform = ['무료 보기', '결제 중', '숨김', '지연'].includes(scenario) ? 'android' : 'ios';
      const tick = installClock(t);
      page = 'dash'; route = '/app-view/dash'; delay = 2;
      enabled = day0 = autoOpen = reverseOn = s1 = ask = true;
      oneStock = scenario !== '종목 스위치 OFF';
      stripeEntitled = scenario === '웹 PRO';
      storeEntitled = scenario === '스토어 PRO';
      hasOffers = scenario !== '상품 없음';
      canPay = scenario !== '결제 불가';
      offers[0].trialDays = scenario === '체험 없음' ? 0 : scenario === '다른 기간' ? 14 : 7;
      offers[1].trialDays = 0;
      let deliver!: (response: Response) => void;
      if (scenario === '스위치 지연') reverseResponse = new Promise(resolve => { deliver = resolve; });
      let release!: () => void;
      const delayedProduct = scenario.startsWith('상품 준비 후') || scenario === '상품 대기 중 복귀 3회';
      if (delayedProduct || ['지연', '회차 교체'].includes(scenario)) infoResponse = new Promise(resolve => { release = resolve; });
      t.after(async () => {
        await act(async () => root.render(null));
        reverseOn = s1 = ask = day0 = autoOpen = storeEntitled = stripeEntitled = purchasePending = false;
        now = before; reverseResponse = infoResponse = null; hasOffers = canPay = true; doc.visibilityState = 'visible';
        offers.forEach(o => { o.trialDays = 7; });
      });
      const opens = () => events.filter(e => e.startsWith('open/'));
      const results = () => events.filter(e => e.startsWith('s1_offer_reach/') && !e.endsWith('/s1_start'));
      const cardWait = scenario.startsWith('상품 준비 후') || ['카드 대기 중 복귀 3회', '기한 지난 복귀'].includes(scenario);
      const timedOut = ['상품 준비 후 600ms', '카드 대기 중 복귀 3회', '기한 지난 복귀'].includes(scenario);
      const mine = cardWait || ['닫기', '무료 보기', '약관', '지연'].includes(scenario);
      const expired = scenario === '약관';
      const watchlist = require('../src/lib/app/watchlist');
      const store = watchlist.createWatchlistStore({ storage: () => storage });
      watchlist._setWatchlistStoreForTest(store);
      t.after(() => { watchlist._setWatchlistStoreForTest(null); cardExpiry = undefined; cardDelay = null; });
      firstOffers.length = s1Requests.length = 0;
      let releaseCard!: () => void;
      if (scenario === '닫기' || cardWait) cardDelay = new Promise(resolve => { releaseCard = resolve; });
      if (expired) cardExpiry = now;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      assert.deepEqual(results(), []);
      assert.deepEqual(opens(), []);
      assert.equal(s1Requests.length, 0);
      if (mine) require('../src/lib/app/firstRunValue').commitPicks(store, ['MSFT'], 5, storage);
      assert.equal(require('../src/lib/app/reverse24').reverse24.arm(), undefined);
      if (scenario === '숨김') doc.visibilityState = 'hidden';
      if (scenario === '결제 중') purchasePending = true;
      const prior = { checks, refreshes, infoReads };
      await act(async () => finish());
      if (delayedProduct) {
        await tick(800);
        assert.deepEqual(opens(), []);
        if (scenario === '상품 대기 중 복귀 3회') {
          for (let i = 0; i < 3; i++) await backgroundTrip(100);
          assert.equal(checks, prior.checks);
        }
        await act(async () => release());
      }
      if (releaseCard) {
        assert.deepEqual(opens(), []);
        if (cardWait) {
          const repeated = scenario === '카드 대기 중 복귀 3회';
          if (repeated) for (let i = 0; i < 3; i++) await backgroundTrip(100);
          await tick(repeated ? 299 : 599);
          assert.match(container.toString(), /aria-busy="true"/);
          assert.deepEqual(opens(), []);
          assert.deepEqual(pushes, []);
          assert.equal(require('../src/lib/app/oneStock').currentOneStock(), null);
          if (timedOut) {
            if (scenario === '기한 지난 복귀') await backgroundTrip(500);
            else await tick(1);
            assert.deepEqual(opens(), ['open/hard_gate']);
            assert.doesNotMatch(container.toString(), /data-gate-value|aria-busy="true"/);
            assert.match(container.toString(), /data-s1-free/);
          }
        }
        await act(async () => releaseCard());
      }
      if (cardWait || delayedProduct) {
        assert.deepEqual([s1Requests.length, checks - prior.checks, refreshes - prior.refreshes, infoReads - prior.infoReads], [1, 1, 1, 1]);
      }
      if (deliver) {
        // 응답 전에는 OFF와 같은 자동 이동. 상세에 도착해도 S1은 한 번만 표시하고 닫을 때 다시 이동하지 않는다.
        assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
        page = 'MSFT'; await draw();
        await act(async () => deliver(Response.json({ on:true, s1:true })));
        // ★12/17 안내를 마친 뒤 늦게 온 S1 은 쓰지 않는다 — 기존 흐름(자동 이동) 그대로, S1 계측·화면 없음.
        assert.equal(events.filter(e => e.startsWith('s1_offer_reach/')).length, 0);
        assert.doesNotMatch(container.toString(), /data-s1-free/);
        return;
      }
      assert.equal(events.filter(e => e === 's1_offer_reach/s1_start').length, 1);
      if (scenario === '숨김') {
        assert.deepEqual(results(), []);
        doc.visibilityState = 'visible';
        await act(async () => { doc.dispatchEvent(new Event('visibilitychange')); });
      }
      if (release && !delayedProduct) {
        assert.deepEqual(opens(), []);
        if (scenario === '회차 교체') await backgroundTrip(31 * minute);
        await act(async () => release());
        if (scenario === '회차 교체') {
          assert.deepEqual(results(), []);
          assert.deepEqual(opens(), ['open/hard_gate']);
          assert.doesNotMatch(container.toString(), /data-s1-free/);
          return;
        }
      }
      const skip = ({ '스토어 PRO':'pro', '웹 PRO':'pro', '결제 중':'pending', '체험 없음':'no_trial',
        '다른 기간':'no_trial', '상품 없음':'nooffer', '결제 불가':'noiap' } as Record<string,string>)[scenario];
      if (skip) {
        await tick(50000);
        assert.deepEqual(results(), ['s1_offer_reach/s1_' + skip]);
        assert.deepEqual(opens(), []);
        assert.equal(dialogs(), 0);
        return;
      }
      assert.deepEqual(results(), ['s1_offer_reach/s1_shown']);
      assert.deepEqual(opens(), ['open/hard_gate']);
      assert.deepEqual(s1Requests, ['/api/today-picks?loc=ko&gateValue=1' + (mine ? '&t=MSFT' : '')
        + (mine ? '&preferMine=1' : '')]);
      assert.equal(container.toString().includes('data-gate-value'), !expired && !timedOut);
      assert.deepEqual(firstOffers, [{ src:'hard_gate', locale:'ko', variant: expired || timedOut ? 'base' : mine ? 'mine' : 'value',
        gateOffer: { phase:'s1', plan:'monthly', trial:'week' } }]);
      assert.equal(dialogs(), 1);
      assert.match(container.toString(), /aria-checked="true" data-plan="monthly"/);
      assert.match(container.toString(), /data-trust-line/);
      assert.match(container.toString(), /7일 무료로 시작/);
      assert.match(container.toString(), /먼저 1개 무료로 보기/);
      if (!deliver) assert.deepEqual(pushes, []);
      if (scenario === '약관') {
        route = '/app-view/terms'; await draw();
        route = '/app-view/dash'; await draw();
      }
      await backgroundTrip(minute);
      const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b =>
        scenario === '무료 보기' ? b.hasAttribute('data-s1-free') : b.getAttribute('aria-label') === '닫기')!;
      const key = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
      await act(async () => (button as any)[key].onClick());
      assert.equal(dialogs(), 0);
      assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
      if (scenario === '재마운트') {
        await act(async () => root.render(null));
        await draw();
      }
      page = 'MSFT'; await draw();
      assert.match(container.toString(), /sample-open/);
      const stock = require('../src/lib/app/oneStock').currentOneStock();
      assert.equal(stock.askC, null);
      assert.equal(stock.requestAsk('a'), false);
      await tick(50000);
      page = 'dash'; await draw();
      await backgroundTrip(minute);
      await tick(50000);
      assert.equal(dialogs(), 0);
      assert.deepEqual(results(), ['s1_offer_reach/s1_shown']);
      assert.deepEqual(opens(), ['open/hard_gate']);
      assert.equal(firstOffers.length, 1);
      assert.equal(why.some(e => /^os_ask_[ac]_show/.test(e)), false);
      if (scenario === '무료 보기') {
        page = 'AMD'; await draw();
        assert.match(container.toString(), /sample-locked/);
        assert.match(container.toString(), /방금 본 MSFT 분석/);
        return;
      }
      await backgroundTrip(31 * minute);
      assert.deepEqual(opens(), ['open/hard_gate', 'open/hard_gate']);
      assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
      assert.doesNotMatch(container.toString(), /data-s1-free|aria-label="닫기"/);
    });
  }

  for (const scenario of ['체험 소멸', '상품 소멸', '패키지 교체', '안내 중 PRO', '권한 오류', '권한 시간 초과',
    '자동 OFF 무료 보기', '자동 OFF 닫기', '자동 만료', '카드 없음', '두 번째 종목', '늦은 delay=1']) {
    await t.test('S1 재검토 · ' + scenario, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); pushes.length = why.length = events.length = 0;
      const before = now;
      const tick = installClock(t);
      const lateSwitch = ['체험 소멸', '상품 소멸', '패키지 교체', '자동 만료'].includes(scenario);
      const status = ['안내 중 PRO', '권한 오류', '권한 시간 초과'].includes(scenario);
      const regular = scenario === '늦은 delay=1';
      platform = 'ios'; page = 'dash'; route = '/app-view/dash'; delay = regular ? 1 : 2;
      enabled = oneStock = s1 = hasOffers = true;
      autoOpen = scenario === '자동 만료';
      missingCard = scenario === '카드 없음';
      let deliver!: (res: Response) => void, release!: () => void, fail!: (err: Error) => void;
      if (lateSwitch) reverseResponse = new Promise(resolve => { deliver = resolve; });
      if (regular) configDelay = new Promise(resolve => { release = resolve; });
      if (autoOpen) weeklyCardDelay = new Promise(resolve => { release = resolve; });

      // 실제 상태 훅의 마운트 조회와 구매 요청까지 포함한다. 스토어만 모의 구현한다.
      const hook = require.resolve('../src/hooks/useProStatus');
      const previous = require.cache[hook];
      delete require.cache[hook];
      const rc = require('../src/services/revenueCat');
      const purchases = require('@revenuecat/purchases-capacitor').Purchases;
      const bought: unknown[] = [];
      rc.purchasePro = async (_: string, pkg: unknown) => {
        bought.push(pkg);
        return { ok: false, isPro: false, cancelled: true };
      };
      rc.rawProOffers = async () => offers;
      rc.withTrials = async (list: unknown) => list;
      purchases.addCustomerInfoUpdateListener = async () => 'test';
      purchases.removeCustomerInfoUpdateListener = async () => {};
      const first = offers[0];
      t.after(async () => {
        await act(async () => root.render(null));
        require.cache[hook] = previous;
        delete rc.purchasePro; delete rc.rawProOffers; delete rc.withTrials;
        delete purchases.addCustomerInfoUpdateListener; delete purchases.removeCustomerInfoUpdateListener;
        offers[0] = first; offers.forEach(o => { o.trialDays = 7; });
        reverseResponse = configDelay = weeklyCardDelay = infoResponse = null;
        storeEntitled = missingCard = autoOpen = oneStock = s1 = false;
        hasOffers = true; now = before; delay = 2;
      });
      const reach = () => events.filter(e => e.startsWith('s1_offer_reach/')).map(e => e.split('/')[1]);
      const opens = () => events.filter(e => e.startsWith('open/'));
      const click = async (select: (b: Element) => boolean) => {
        const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(select);
        assert.ok(button && !button.hasAttribute('disabled'));
        const key = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
        await act(async () => (button as any)[key].onClick());
      };
      const buy = () => click(b => b.textContent === '7일 무료로 시작');
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      const priorChecks = checks;
      await renderCold();
      if (lateSwitch) assert.equal(checks, priorChecks + 1);
      if (status) {
        await backgroundTrip(minute);
        storeEntitled = scenario === '안내 중 PRO';
        infoResponse = new Promise((resolve, reject) => { release = resolve; fail = reject; });
      }
      const priorRefreshes = refreshes;
      await act(async () => finish());
      if (regular) {
        assert.deepEqual(reach(), []);
        await act(async () => release());
        assert.deepEqual(opens(), ['open/hard_gate']);
        assert.deepEqual(reach(), []);
        assert.doesNotMatch(container.toString(), /data-s1-free/);
        return;
      }
      if (lateSwitch) {
        if (autoOpen) {
          await tick(1600);
          assert.ok(why.includes('os_auto_timeout'));
        }
        if (scenario === '체험 소멸') offers.forEach(o => { o.trialDays = 0; });
        if (scenario === '상품 소멸') hasOffers = false;
        if (scenario === '패키지 교체') {
          offers[0] = { ...first, priceString: '₩250', pkg: { product: { identifier: 'new-monthly' } } };
          offers[1].trialDays = 0;
        }
        await act(async () => deliver(Response.json({ on:false, s1:true })));
        // ★12/17 늦은 S1 응답은 쓰지 않는다 — 체험 소멸·상품 소멸·패키지 교체·자동 만료 모두 S1 화면·구매 0.
        assert.deepEqual(reach(), []);
        assert.doesNotMatch(container.toString(), /data-s1-free/);
        assert.deepEqual(bought, []);
        return;
      }
      assert.equal(refreshes, priorRefreshes + 1);
      if (status) {
        assert.deepEqual(reach(), ['s1_start']);
        assert.deepEqual(opens(), []);
        assert.equal(checks, priorChecks);
        assert.doesNotMatch(container.toString(), /data-s1-free|7일 무료로 시작/);
        if (scenario === '권한 시간 초과') {
          await tick(8001);
          assert.deepEqual(reach(), ['s1_start', 's1_status']);
        }
        await act(async () => scenario === '권한 오류' ? fail(Error('offline')) : release());
      }
      if (status || scenario.endsWith('소멸')) {
        const reason = scenario === '안내 중 PRO' ? 's1_pro' : status ? 's1_status' :
          scenario === '상품 소멸' ? 's1_nooffer' : 's1_no_trial';
        assert.deepEqual(reach(), ['s1_start', reason]);
        assert.deepEqual(opens(), []);
        assert.doesNotMatch(container.toString(), /data-s1-free|7일 무료로 시작/);
        assert.deepEqual(bought, []);
        return;
      }
      assert.deepEqual(reach(), ['s1_start', 's1_shown']);
      assert.deepEqual(opens(), ['open/hard_gate']);
      if (scenario === '패키지 교체') {
        assert.match(container.toString(), /₩250/);
        await buy();
        assert.equal(bought.length, 1);
        assert.equal(bought[0], offers[0].pkg);
        return;
      }
      const requests = appFetch.mock.calls.length;
      await click(b => scenario === '자동 OFF 닫기' || scenario === '두 번째 종목'
        ? b.getAttribute('aria-label') === '닫기' : b.hasAttribute('data-s1-free'));
      if (autoOpen) await act(async () => release());
      assert.ok(!appFetch.mock.calls.slice(requests).some(c => c.arguments[0] === '/api/app/one-stock-autoopen'));
      assert.equal(dialogs(), 0);
      assert.deepEqual(pushes, missingCard ? [] : ['/ko/app-view/cmd?t=MSFT']);
      if (scenario === '두 번째 종목') {
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        page = 'AMD'; await draw();
        assert.match(container.toString(), /sample-locked/);
        await buy();
        await draw();
        assert.deepEqual(opens(), ['open/hard_gate', 'open/hard_gate_onestock']);
        assert.deepEqual(events.filter(e => /^(onestock_gate|cta)\//.test(e)), ['onestock_gate/hard_gate_onestock', 'cta/hard_gate_onestock']);
        assert.equal(bought.length, 1);
      }
    });
  }

  for (const scenario of ['복귀 동기화 PRO', '복귀 동기화 무료', '복귀 동기화 실패', '열린 뒤 공용 PRO', '열린 뒤 스토어 PRO', '조회 중 결제', '복귀 자격 소멸', '최초 자격 실패', '자격 재시도',
    '3초 반복 복귀', '진행 중 반복 복귀', '한도 시트 닫기', 'PRO 안내 닫기', '당일 노출 후 재실행', '상세 18초', '상세 시트', '상세 이탈', '카드 재시도', '결제 중', '긴 복귀', '콜드 재실행', '재실행 OFF', '자동 열기', '권한 지연', '수동 열기', '45초', '시트', '백그라운드', '기존 결제 화면', '카드 없음', '회차 교체', '코드 PRO', '조회 중 시트',
    '이용약관', '개인정보처리방침', '다른 종목 B', '조회 중 왕복', '미열람 왕복', '다른 탭', '저장된 종목', '시트 중간 진입', '체험 없음', '연간 단독 실제 훅']) {
    await t.test('day0 · ' + scenario, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); pushes.length = why.length = events.length = 0;
      platform = scenario === '자동 열기' ? 'ios' : 'android';
      page = 'dash'; route = '/app-view/dash';
      const tick = installClock(t);
      const startChecks = checks;
      day0Routes.length = day0Reads = refreshes = 0;
      day0 = enabled = hasOffers = true;
      ask = oneStock = true;
      if (scenario === '저장된 종목') storage.setItem('signumhq.app.oneStock.v1', JSON.stringify({ ticker:'MSFT', at: now }));
      if (scenario === '최초 자격 실패' || scenario === '체험 없음') {
        offers.forEach(offer => { offer.trialDays = 0; });
        t.after(() => { offers.forEach(offer => { offer.trialDays = 7; }); });
      }
      if (scenario === '연간 단독 실제 훅') {
        // 주입 상품이 월간을 포함하지 않아도 마운트와 refreshOffers 양쪽에서 재조회하지 않는다.
        const hook = require.resolve('../src/hooks/useProStatus');
        const previousHook = require.cache[hook];
        const monthly = offers.shift()!;
        delete require.cache[hook];
        const rc = require('../src/services/revenueCat');
        const purchases = require('@revenuecat/purchases-capacitor').Purchases;
        let reads = 0, listeners = 0;
        rc.rawProOffers = async () => { reads++; return []; };
        purchases.addCustomerInfoUpdateListener = async () => { listeners++; return 'test'; };
        purchases.removeCustomerInfoUpdateListener = async () => {};
        t.after(async () => {
          await act(async () => root.render(null));
          require.cache[hook] = previousHook;
          offers.unshift(monthly);
          delete rc.rawProOffers;
          delete purchases.addCustomerInfoUpdateListener;
          delete purchases.removeCustomerInfoUpdateListener;
          assert.deepEqual([reads, listeners], [0, 1]);
        });
      }
      day0Card = scenario !== '카드 없음' && scenario !== '카드 재시도';
      const relaunch = ['긴 복귀', '콜드 재실행', '재실행 OFF'].includes(scenario);
      delay = relaunch ? 3 : 2;
      autoOpen = scenario === '자동 열기' || scenario === '권한 지연';
      const { beginPaymentSheetRequest } = require('../src/lib/app/paymentSheetActivity');
      let endSheet = () => {};
      t.after(() => {
        endSheet();
        ask = day0 = autoOpen = storeEntitled = purchasePending = false;
        day0Card = true; cardDelay = weeklyCardDelay = null; doc.visibilityState = 'visible';
      });
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      if (scenario === '권한 지연') {
        let answer!: () => void;
        const permission = new Promise<void>(resolve => { answer = resolve; });
        mockModule('@capacitor/push-notifications', { PushNotifications: {
          requestPermissions: async () => { await permission; return { receive: 'denied' }; },
        } });
        let done!: Promise<void>;
        await act(async () => { done = allow(); });
        await tick(50000);
        assert.ok(!events.includes('open/day0'));
        let release!: () => void;
        weeklyCardDelay = new Promise<void>(resolve => { release = resolve; });
        await act(async () => { answer(); await done; });
        assert.ok(!events.includes('open/day0'));
        await act(async () => release());
        assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
        weeklyCardDelay = null;
        await tick(50000); // router.push 뒤 경로 커밋 지연은 권한 대기와 별개
        assert.equal(day0Reads, 0);
      } else await act(async () => finish());
      const opens = () => events.filter(e => e.startsWith('open/'));
      assert.deepEqual(opens(), []);
      if (scenario === '저장된 종목') {
        await tick(60000);
        assert.deepEqual(opens(), []);
      }
      let expectedRoute = 'no_stock_timer';
      const signal = require('../src/lib/app/gatePaywall').storeProSignal;
      const entitlement = require('../src/lib/app/proEntitlement');
      const { DAY0_KEY } = require('../src/lib/app/day0');
      if (scenario.startsWith('복귀 동기화')) {
        const sync = require('../src/lib/app/foregroundProSync');
        const rc = require('@revenuecat/purchases-capacitor').Purchases;
        let finishSync!: () => void;
        rc.syncPurchases = async () => {
          await new Promise<void>(resolve => { finishSync = resolve; });
          if (scenario === '복귀 동기화 실패') throw Error('sync failed');
        };
        t.after(async () => {
          delete rc.syncPurchases;
          await act(async () => entitlement.confirmExpiredStorePro(++now));
        });
        await sync.startForegroundProSync();
        await backgroundTrip(3000);
        assert.equal(sync.foregroundSyncState(), 'pending');
        await tick(3000);
        assert.deepEqual([opens(), day0Reads, refreshes], [[], 0, 0]);
        await act(async () => { storeEntitled = scenario === '복귀 동기화 PRO'; finishSync(); });
        assert.equal(entitlement.getProSnapshot().isPro, storeEntitled);
        await tick(400);
        if (scenario === '복귀 동기화 무료') {
          assert.deepEqual([opens(), day0Reads, refreshes], [['open/day0'], 1, 1]);
          return;
        }
        if (scenario === '복귀 동기화 실패') {
          await backgroundTrip(3000);
          assert.equal(sync.foregroundSyncState(), 'failed');
        } else assert.equal(sync.foregroundSyncState(), 'idle');
        await tick(50000);
        assert.deepEqual([opens(), dialogs(), storage.getItem(DAY0_KEY)], [[], 0, null]);
        return;
      }
      if (scenario === '조회 중 결제') {
        let release!: () => void;
        cardDelay = new Promise(resolve => { release = resolve; });
        await backgroundTrip(3000);
        assert.equal(day0Reads, 1);
        const state = require('../src/lib/app/proPurchaseState').proPurchaseState;
        let cancel!: () => void;
        await act(async () => {
          state.runPrepaid(() => new Promise<void>(resolve => { cancel = resolve; }));
          release();
        });
        assert.deepEqual([opens(), dialogs(), storage.getItem(DAY0_KEY)], [[], 0, null]);
        await act(async () => cancel());
        return;
      }
      if (scenario === '진행 중 반복 복귀' || scenario === '3초 반복 복귀') {
        let release!: () => void;
        if (scenario === '진행 중 반복 복귀') {
          infoResponse = new Promise(resolve => { release = resolve; });
          t.after(() => { infoResponse = null; release(); });
        } else day0Card = false;
        await tick(45000);
        for (let i = 1; i <= 12; i++) {
          await backgroundTrip(3000);
          await tick(0); // 복귀 동안 만료된 타이머도 실행한다.
          const count = scenario === '3초 반복 복귀' && i >= 10 ? 2 : 1;
          assert.deepEqual([day0Reads, refreshes], [count, count]);
        }
        if (infoResponse) {
          await act(async () => release());
          infoResponse = null;
        }
        assert.deepEqual(opens(), []);
        day0Card = true;
        await backgroundTrip(30000);
        assert.deepEqual(opens(), ['open/day0']);
        assert.equal(day0Reads, scenario === '3초 반복 복귀' ? 3 : 2);
        assert.equal(refreshes, day0Reads);
        return;
      }
      if (scenario === '한도 시트 닫기' || scenario === 'PRO 안내 닫기') {
        const { wlUI } = require('../src/lib/app/watchlistUI');
        const limit = scenario === '한도 시트 닫기';
        await tick(44000);
        await act(async () => {
          wlUI.openSheet({ kind: limit ? 'limit' : 'proGeneric', ticker: 'MSFT', src: 'test' });
          sheetBeacon('open', { src: limit ? 'wl_limit' : 'wl_upsell' });
        });
        assert.ok(require(beaconPath).paymentSeenThisLaunch());
        await tick(50000);
        assert.deepEqual([opens(), day0Reads, storage.getItem(DAY0_KEY)], [[], 0, null]);
        await act(async () => wlUI.closeSheet());
        // 12/15 관문 2차: 같은 실행에서 판매 시트를 본 사용자에게는 day0을 다시 띄우지 않는다.
        await tick(60000);
        assert.deepEqual([opens(), day0Reads], [[], 0]);
        return;
      }
      if (scenario === '복귀 자격 소멸' || scenario === '최초 자격 실패' || scenario === '자격 재시도') {
        t.after(() => { offers.forEach(offer => { offer.trialDays = 7; }); });
        offers.forEach(offer => { offer.trialDays = scenario === '최초 자격 실패' ? 7 : 0; });
        await backgroundTrip(3000);
        assert.equal(checks - startChecks, 2);
        if (scenario !== '최초 자격 실패') {
          assert.deepEqual([opens(), dialogs(), storage.getItem(DAY0_KEY)], [[], 0, null]);
          assert.ok(events.includes('fr_judge/d0_trial'));
          if (scenario === '복귀 자격 소멸') return;
          offers.forEach(offer => { offer.trialDays = 7; });
          await backgroundTrip(30000);
          assert.equal(checks - startChecks, 3);
        }
        assert.deepEqual(opens(), ['open/day0']);
        assert.match(container.toString(), /7일 무료로 시작/);
        return;
      }
      if (relaunch) {
        route = '/app-view/guardian';
        if (scenario === '긴 복귀') await backgroundTrip(31 * minute);
        else {
          if (scenario === '재실행 OFF') day0 = false;
          await renderCold();
        }
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
        assert.equal(require('../src/lib/app/oneStock').currentOneStock(), null);
        if (!day0) { assert.deepEqual(opens(), []); assert.equal(day0Reads, 0); return; }
        expectedRoute = 'resume';
      } else if (scenario.startsWith('상세 ')) {
        page = 'MSFT'; await draw();
        await tick(17999);
        assert.deepEqual(opens(), []);
        if (scenario === '상세 이탈') {
          page = 'dash'; route = '/app-view/guardian'; await draw();
          expectedRoute = 'detail_leave';
        } else {
          if (scenario === '상세 시트') endSheet = beginPaymentSheetRequest();
          await tick(1);
          if (scenario === '상세 시트') {
            await tick(5000);
            assert.deepEqual(opens(), []);
            await act(async () => endSheet());
          }
          expectedRoute = 'detail_timer';
        }
      } else if (autoOpen || ['수동 열기', '다른 종목 B', '조회 중 왕복', '저장된 종목', '이용약관', '개인정보처리방침'].includes(scenario)) {
        if (autoOpen) assert.deepEqual(pushes, ['/ko/app-view/cmd?t=MSFT']);
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        expectedRoute = 'dashboard';
        await tick(17000);
        await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
        assert.deepEqual(opens(), []);
        let release!: () => void;
        if (scenario === '조회 중 왕복') cardDelay = new Promise(resolve => { release = resolve; });
        page = 'dash'; await draw();
        if (scenario === '조회 중 왕복') {
          for (let i = 0; i < 5; i++) {
            assert.deepEqual(opens(), []);
            page = 'MSFT'; await draw();
            if (i === 4) await act(async () => release());
            assert.deepEqual(opens(), []);
            page = 'dash'; await draw();
          }
          cardDelay = null;
          // 상세 화면에 있을 때 끝난 응답은 재사용하지 않는다.
          assert.deepEqual(opens(), []);
          await tick(30000);
        }
        assert.ok(appFetch.mock.calls.some(c => String(c.arguments[0]).includes('sample=MSFT')));
      } else {
        if (scenario === '다른 탭' || scenario === '미열람 왕복') {
          await tick(44000);
          if (scenario === '다른 탭') {
            require('../src/instrumentation-client').onRouterTransitionStart('/ko/app-view/guardian');
            await tick(60000);
            assert.deepEqual(opens(), []);
            route = '/app-view/guardian';
          }
          else { quoteReady = false; page = 'MSFT'; }
          await draw(); await tick(60000);
          assert.deepEqual(opens(), []);
          route = '/app-view/dash'; page = 'dash'; quoteReady = true;
          await draw();
        }
        if (scenario === '시트 중간 진입') {
          await tick(42000);
          endSheet = beginPaymentSheetRequest();
          await tick(500);
          endSheet();
        }
        await tick(44999);
        assert.deepEqual(opens(), []);
        if (scenario === '기존 결제 화면') storage.setItem('signumhq.paywall.open_at', String(now));
        if (scenario === '코드 PRO') storeEntitled = true;
        if (scenario === '결제 중') purchasePending = true;
        if (scenario === '시트') endSheet = beginPaymentSheetRequest();
        if (scenario === '백그라운드' || scenario === '회차 교체') doc.dispatchEvent(new Event('app:pause'));
        let release = () => {};
        if (scenario === '조회 중 시트') cardDelay = new Promise<void>(resolve => { release = resolve; });
        await tick(1);
        if (scenario === '조회 중 시트') {
          endSheet = beginPaymentSheetRequest();
          await act(async () => release());
        }
        if (scenario === '시트' || scenario === '조회 중 시트') {
          await tick(2000);
          assert.deepEqual(opens(), []);
          endSheet();
          await tick(44999);
          assert.deepEqual(opens(), []);
          await tick(1);
        }
        if (scenario === '백그라운드' || scenario === '회차 교체') {
          assert.deepEqual(opens(), []);
          if (scenario === '회차 교체') now += 31 * minute;
          await act(async () => { doc.dispatchEvent(new Event('app:resume')); });
          if (scenario === '백그라운드') expectedRoute = 'resume';
        }
        if (scenario === '회차 교체') { assert.deepEqual(opens(), ['open/hard_gate']); return; }
        if (scenario === '체험 없음') {
          assert.deepEqual(opens(), []);
          assert.ok(events.includes('fr_judge/d0_trial'));
          return;
        }
        if (scenario === '카드 재시도') {
          assert.deepEqual(opens(), []);
          assert.ok(events.includes('fr_judge/d0_nocard'));
          day0Card = true;
          await backgroundTrip(minute);
          expectedRoute = 'resume';
        }
        if (['기존 결제 화면', '코드 PRO', '결제 중', '카드 없음'].includes(scenario)) {
          assert.deepEqual(opens(), []);
          assert.ok(events.includes('fr_judge/' + (['코드 PRO', '결제 중'].includes(scenario) ? 'd0_pro' : day0Card ? 'd0_seen' : 'd0_nocard')));
          return;
        }
      }
      assert.deepEqual(opens(), ['open/day0']);
      assert.match(container.toString(), /시험 데이터/);
      assert.equal(dialogs(), 1);
      assert.deepEqual(day0Routes, [expectedRoute]);
      const requests = ['카드 재시도', '조회 중 왕복', '조회 중 시트'].includes(scenario) ? 2 : 1;
      assert.deepEqual([checks - startChecks, day0Reads, refreshes], [1 + requests, requests, requests]);
      assert.equal(storage.getItem(DAY0_KEY), '1');
      if (scenario === '열린 뒤 공용 PRO' || scenario === '열린 뒤 스토어 PRO') {
        await act(async () => {
          if (scenario === '열린 뒤 공용 PRO') entitlement.notifyProPurchased(true);
          else signal.mark(++now);
        });
        assert.equal(dialogs(), 0);
        assert.doesNotMatch(container.toString(), /7일 무료로 시작/);
        await act(async () => entitlement.confirmExpiredStorePro(++now));
        assert.equal(dialogs(), 0);
        return;
      }
      if (scenario === '당일 노출 후 재실행') {
        delay = 3;
        storage.removeItem('signumhq.paywall.open_at'); // day0 자체의 영구 기록만 남긴다.
        await renderCold();
        await tick(50000);
        assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '2');
        assert.deepEqual([opens(), dialogs(), day0Reads], [['open/day0'], 0, 1]);
        return;
      }
      if (scenario === '연간 단독 실제 훅') {
        assert.match(container.toString(), /7일 무료로 시작/);
        return;
      }
      if (scenario === '이용약관' || scenario === '개인정보처리방침') {
        const link = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === scenario)!;
        const props = Object.keys(link).find(k => k.startsWith('__reactProps$'))!;
        await act(async () => (link as any)[props].onClick());
        assert.equal(route, '/ko/app-view/' + (scenario === '이용약관' ? 'terms' : 'privacy'));
        await draw();
        assert.equal(dialogs(), 0);
        route = '/app-view/dash'; await draw();
        assert.equal(dialogs(), 0);
        assert.deepEqual(opens(), ['open/day0']);
        return;
      }
      if (scenario === '수동 열기') {
        const cta = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === '7일 무료로 시작')!;
        const click = Object.keys(cta).find(k => k.startsWith('__reactProps$'))!;
        await act(async () => (cta as any)[click].onClick());
        assert.ok(events.includes('cta/day0'));
      }
      const close = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.getAttribute('aria-label') === '닫기')!;
      const props = Object.keys(close).find(k => k.startsWith('__reactProps$'))!;
      await act(async () => (close as any)[props].onClick());
      assert.equal(dialogs(), 0);
      assert.ok(events.includes('close/day0'));
      if (scenario === '다른 종목 B') {
        page = 'AMD'; await draw();
        assert.deepEqual(opens(), ['open/day0', 'open/hard_gate_onestock']);
        assert.match(container.toString(), /방금 본 MSFT 분석/);
        return;
      }
      await tick(50000);
      await backgroundTrip(minute);
      page = 'MSFT'; await draw(); page = 'dash'; await draw();
      assert.deepEqual(opens(), ['open/day0']);
      await backgroundTrip(31 * minute);
      assert.deepEqual(opens(), ['open/day0', 'open/hard_gate']);
    });
  }

  for (const trigger of ['이동', '하단', '잠금', '다른 종목', '늦은 카드', 'A 만료', 'B 만료'] as const) {
    await t.test('ask=true 실제 첫 실행 · ' + trigger, async () => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = why.length = 0;
      const replacement = trigger === '다른 종목';
      const expired = trigger === 'A 만료' || trigger === 'B 만료';
      const locked = replacement || trigger === '잠금' || trigger === '늦은 카드' || trigger === 'B 만료';
      cardExpiry = expired ? now + 60_000 : undefined;
      cardReads = 0;
      let deliverCard!: () => void;
      cardDelay = trigger === '늦은 카드' ? new Promise(resolve => { deliverCard = resolve; }) : null;
      platform = trigger === '하단' ? 'android' : 'ios';
      ask = oneStock = enabled = hasOffers = true;
      delay = 2;
      page = 'dash';
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      await act(async () => finish());
      if (cardExpiry !== undefined) now = cardExpiry + 1000;
      const locks = require('../src/lib/app/watchlistUI').wlUI;
      if (locked) {
        const { gateLockedFeature } = require('../src/lib/app/oneStock');
        purchasePending = true;
        assert.equal(gateLockedFeature(), false);
        purchasePending = false;
        const { adPassDay } = require('../src/lib/app/hardGateAdPass');
        const grant = 'signumhq.app.hardGate.adPass.granted';
        storage.setItem(grant, adPassDay());
        assert.equal(gateLockedFeature(), false);
        storage.removeItem(grant);
        const { TodayPickRow } = require('../src/components/app/TodayPicksCard');
        if (replacement) {
          page = 'MSFT';
          await draw();
          assert.match(container.toString(), /sample-open/);
        }
        const tapped = TodayPickRow({ p:{ kind:replacement ? 'earnings' : 'econ', ticker:replacement ? 'AMD' : '', label:'', what:'', why:'' }, ui:{}, locale:'ko', locked:true, onOpen:assert.fail });
        await act(async () => { tapped.props.onClick(); tapped.props.onClick(); });
        assert.equal(locks.getSnapshot().paywall, null);
        assert.equal(locks.getSnapshot().sheet, null);
      } else {
        page = 'MSFT';
        await draw();
        assert.match(container.toString(), /sample-open/);
        if (trigger === '이동' || trigger === 'A 만료') {
          page = 'dash';
          await draw();
        } else {
          scroller.scrollTop = 500;
          now += 10_000;
          await backgroundTrip(25_000, 'native');
          await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
          assert.doesNotMatch(container.toString(), /data-hard-gate=/);
          now += 19999;
          await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
          assert.doesNotMatch(container.toString(), /data-hard-gate=/);
          now++;
          await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
        }
      }
      assert.match(container.toString(), /data-hard-gate=/);
      assert.match(container.toString(), /7일 무료로 시작/);
      assert.equal(cardReads, 1);
      if (expired) assert.doesNotMatch(container.toString(), /data-gate-value/);
      if (locked) {
        assert.doesNotMatch(container.toString(), /aria-label="닫기"/);
        if (trigger === '늦은 카드') {
          assert.doesNotMatch(container.toString(), /data-gate-value/);
          assert.deepEqual(why.filter(e => e.startsWith('os_ask')), ['os_ask_b_show']);
          doc.visibilityState = 'hidden';
          await act(async () => deliverCard());
          assert.equal(events.includes('gate_value_shown/hard_gate_onestock'), false);
          await backgroundTrip(1000, 'visibility');
        }
        if (!expired) assert.match(container.toString(), /data-gate-value/);
        await draw();
        assert.equal(events.filter(e => e === 'open/hard_gate_onestock').length, 1);
        assert.equal(events.filter(e => e === 'gate_value_shown/hard_gate_onestock').length, Number(!expired));
        assert.equal(events.filter(e => e === 'onestock_gate/hard_gate_onestock').length, Number(replacement));
        const tapButton = async (find: (el: Element) => boolean) => {
          const el = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(find)!;
          const props = Object.keys(el).find(k => k.startsWith('__reactProps$'))!;
          await act(async () => (el as any)[props].onClick());
        };
        for (let i = 0; i < 2; i++) {
          await tapButton(b => b.getAttribute('data-plan') === 'monthly');
          await tapButton(b => b.textContent === '구매 복원');
          await tapButton(b => b.textContent === '7일 무료로 시작');
        }
        purchaseApproved = true;
        await tapButton(b => b.textContent === '7일 무료로 시작');
        purchaseApproved = false;
        assert.deepEqual(why.filter(e => e.startsWith('os_ask')), ['os_ask_b_show', 'os_ask_b_monthly', 'os_ask_b_restore', 'os_ask_b_cta', 'os_ask_b_buy']);
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
      } else {
        const close = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.hasAttribute('data-ask-dismiss'))!;
        const props = Object.keys(close).find(k => k.startsWith('__reactProps$'))!;
        await act(async () => (close as any)[props].onClick());
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        now += 25000;
        await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
        page = 'dash'; await draw();
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        page = 'AMD'; await draw();
        assert.match(container.toString(), /data-hard-gate=/);
        assert.doesNotMatch(container.toString(), /data-ask-dismiss|sample-open/);
        assert.deepEqual(why.filter(e => e.startsWith('os_ask')), ['os_ask_a_show', 'os_ask_a_close']);
      }
      ask = false;
    });
  }
  for (const trigger of ['대시보드 대기', '탭', '첫 탭 연속 누름', '목적지 변경', '백그라운드', '네이티브 단독 복귀', '가시성 단독 복귀', '쿠폰 뒤 종목 변경', '쿠폰 닫고 열람', '쿠폰 뒤 남은 시트', '약관', '개인정보', '시트', '결제', 'PRO', 'ask 꺼짐', '무료 카드', '광고 응답 대기', '다른 구독 시트', 'iOS 쿠폰 복귀', '첫 종목분석 탭', 'C 뒤 실제 열람', 'C 뒤 A', 'iOS 쿠폰 닫고 종목']) {
    await t.test('제안 C · ' + trigger, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = why.length = 0;
      ask = trigger !== 'ask 꺼짐';
      oneStock = enabled = hasOffers = showNav = true;
      delay = trigger === '대시보드 대기' ? 3 : 2;
      platform = trigger === '탭' || trigger.startsWith('쿠폰') ? 'android' : 'ios';
      page = 'dash'; route = '/app-view/dash';
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      const tick = async (ms: number) => {
        now += ms;
        await act(async () => t.mock.timers.tick(ms));
      };
      const click = async (find: (el: Element) => boolean) => {
        const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(find)!;
        const props = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
        await act(async () => (button as any)[props].onClick());
      };
      const tab = async (index: number) => {
        const nav = container.getElementsByTagName('nav')[0];
        await click(el => el === nav.getElementsByTagName('button')[index]);
      };
      const reachGuardian = async () => { await tab(1); page = null; await draw(); };
      const holdOtherModal = () => {
        let otherModal = true;
        let notify!: () => void;
        const query = doc.querySelector.bind(doc);
        t.mock.method(doc, 'querySelector', (sel: string) => sel === '[aria-modal="true"]' && otherModal ? container : query(sel));
        const observer = globalThis.MutationObserver;
        Object.assign(globalThis, { MutationObserver: class {
          constructor(fn: () => void) { notify = fn; }
          observe() {}
          disconnect() {}
        } });
        t.after(() => { if (observer) globalThis.MutationObserver = observer; else Reflect.deleteProperty(globalThis, 'MutationObserver'); });
        return async () => { otherModal = false; await act(async () => notify()); };
      };
      const shown = () => why.filter(e => e === 'os_ask_c_show').length;
      const signal = require('../src/lib/app/gatePaywall').storeProSignal;
      t.after(() => {
        ask = showNav = purchasePending = wall = false;
        storeResponse = infoResponse = null; quoteReady = true;
        route = '/app-view/dash';
        if (trigger === 'PRO') signal.revoke(++now);
      });
      wall = trigger === '광고 응답 대기' || trigger === '다른 구독 시트';
      await renderCold();
      await tick(45_000);
      assert.equal(shown(), 0, '온보딩 중 시간 제외');
      await act(async () => finish());
      assert.match(container.toString(), /무료로 열기/);
      if (trigger === '무료 카드') {
        await click(el => el.textContent === '무료로 열기');
        await tick(45_000);
        page = 'MSFT'; await draw();
        await tick(45_000);
        assert.match(container.toString(), /sample-open/);
        assert.equal(shown(), 0);
        return;
      }
      await tab(0); await draw();
      await tick(44_999);
      assert.equal(shown(), 0);
      maxDialogs = 0;
      const initialReads = [checks, cardReads];
      if (['광고 응답 대기', '다른 구독 시트', 'iOS 쿠폰 복귀', 'iOS 쿠폰 닫고 종목', '첫 종목분석 탭', 'C 뒤 실제 열람', 'C 뒤 A'].includes(trigger)) {
        t.after(() => assert.deepEqual([checks, cardReads], initialReads, '기존 오퍼·카드 재조회 없음'));
      }
      if (trigger === '대시보드 대기') {
        await tick(60_000);
        assert.equal(shown(), 0, '탭 이동 없이 C 노출 없음');
        await reachGuardian();
      }
      if (trigger === '첫 탭 연속 누름' || trigger === '목적지 변경') {
        await tab(1);
        await tab(trigger === '첫 탭 연속 누름' ? 1 : 3);
        page = null; await draw();
        assert.equal(shown(), trigger === '첫 탭 연속 누름' ? 1 : 0);
        return;
      }
      if (trigger === '광고 응답 대기') {
        let answer!: (free: boolean) => void;
        storeResponse = new Promise(r => { answer = r; });
        const before = queriedStore;
        await click(el => el.textContent === 'ad-test');
        assert.equal(queriedStore, before + 1);
        await reachGuardian();
        await tick(1);
        const whileWaiting = shown();
        await act(async () => answer(false));
        assert.deepEqual([whileWaiting, shown(), dialogs(), maxDialogs], [0, 0, 1, 1]);
        assert.ok(events.includes('open/gate_first'));
        return;
      }
      if (trigger === '다른 구독 시트') {
        await tab(1); page = null; await draw();
        assert.equal(shown(), 1);
        await click(el => el.textContent === 'pro-test');
        assert.deepEqual([dialogs(), maxDialogs], [1, 1]);
        assert.doesNotMatch(container.toString(), /data-ask-dismiss/);
        assert.ok(events.includes('open/value_wall'));
        return;
      }
      if (trigger === 'iOS 쿠폰 복귀') {
        const redeem = require('../src/lib/app/redeem');
        await act(async () => assert.equal(await redeem.openRedeem('settings', 'ko'), 'sheet'));
        let answer!: () => void;
        infoResponse = new Promise(r => { answer = r; });
        await reachGuardian();
        await backgroundTrip(2);
        assert.equal(redeem.redeemReturnActive(), true);
        await tick(1);
        const duringRefresh = shown();
        storeEntitled = true;
        try {
          await act(async () => answer());
          assert.equal(redeem.redeemReturnActive(), false);
          assert.deepEqual([duringRefresh, shown()], [0, 0]);
        } finally { storeEntitled = false; await act(async () => require('../src/lib/app/proEntitlement').confirmExpiredStorePro(++now)); }
        return;
      }
      if (trigger === 'iOS 쿠폰 닫고 종목') {
        // 관문 12/8 02:58 높음: C의 쿠폰 입력을 구매 없이 닫고 NVDA 를 열면 재조회 중이라 잠기고, MSFT 가 첫 무료로 기록되던 경로
        await reachGuardian();
        assert.equal(shown(), 1);
        const redeem = require('../src/lib/app/redeem');
        await act(async () => assert.equal(await redeem.openRedeem('settings', 'ko'), 'sheet'));
        let answer!: () => void;
        infoResponse = new Promise(r => { answer = r; });
        await backgroundTrip(2);
        assert.equal(redeem.redeemReturnActive(), true);
        if (/data-ask-dismiss/.test(container.toString())) await click(el => el.hasAttribute('data-ask-dismiss'));
        const marker = require('../src/lib/app/oneStock').ONE_STOCK_KEY;
        page = 'NVDA'; await draw();
        assert.equal(JSON.parse(storage.getItem(marker)!).ticker, 'NVDA', '재조회 중에도 보고 있는 종목이 무료 열람');
        assert.match(container.toString(), /sample-open/);
        page = 'MSFT'; await draw();
        assert.equal(JSON.parse(storage.getItem(marker)!).ticker, 'NVDA', '재조회 중 다른 종목 이동이 첫 무료를 바꾸지 않음');
        // 재조회 종료 뒤 상태는 'iOS 쿠폰 복귀'가 검증한다. 이 시나리오는 목록 맨 끝(복귀 창이 다른 시나리오로 새지 않게).
        return;
      }
      if (trigger === '첫 종목분석 탭') {
        await tab(2);
        await tick(1);
        assert.equal(shown(), 0, '종목분석 이동 도중 45초 경과');
        quoteReady = false;
        page = 'NVDA'; await draw();
        const mark = require('../src/lib/app/oneStock').ONE_STOCK_KEY;
        assert.equal(storage.getItem(mark), null);
        quoteReady = true; await draw();
        if (shown()) {
          await click(el => el.hasAttribute('data-ask-dismiss'));
          page = 'MSFT'; await draw();
          assert.doesNotMatch(container.toString(), /data-hard-gate=/, '가려진 NVDA 때문에 MSFT가 잠김');
        }
        assert.equal(shown(), 0);
        assert.match(container.toString(), /sample-open/);
        assert.deepEqual(events.filter(e => e.startsWith('onestock_open')), ['onestock_open/self']);
        return;
      }
      if (trigger === 'C 뒤 실제 열람') {
        await tab(1); page = null; await draw();
        assert.equal(shown(), 1);
        page = 'NVDA'; await draw();
        assert.equal(storage.getItem(require('../src/lib/app/oneStock').ONE_STOCK_KEY), null);
        assert.ok(!events.includes('onestock_open/self'));
        page = 'dash'; await draw();
        await click(el => el.hasAttribute('data-ask-dismiss'));
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        assert.deepEqual(events.filter(e => e.startsWith('onestock_open')), ['onestock_open/self']);
        return;
      }
      if (trigger.startsWith('쿠폰') || trigger === '약관' || trigger === '개인정보') {
        await reachGuardian();
        assert.equal(shown(), 1);
        quoteReady = false; page = 'NVDA'; await draw();
        const marker = require('../src/lib/app/oneStock').ONE_STOCK_KEY;
        if (trigger.startsWith('쿠폰')) {
          await click(el => !!el.textContent?.includes('쿠폰 코드 입력'));
          assert.match(container.toString(), /data-coupon-close/);
          assert.doesNotMatch(container.toString(), /data-ask-dismiss/);
          quoteReady = true; await draw();
          assert.equal(storage.getItem(marker), null, '쿠폰 안내 뒤 도착한 시세');
          assert.equal(events.filter(e => e.startsWith('onestock_open')).length, 0);
          if (trigger === '쿠폰 뒤 종목 변경') {
            page = 'MSFT'; await draw();
            assert.equal(storage.getItem(marker), null);
          }
          if (trigger === '쿠폰 뒤 남은 시트') {
            const closeLastModal = holdOtherModal();
            await click(el => el.hasAttribute('data-coupon-close'));
            assert.equal(storage.getItem(marker), null, '마지막 시트가 보이는 동안 보류');
            await act(async () => doc.dispatchEvent(new Event('app:pause')));
            await closeLastModal();
            assert.equal(storage.getItem(marker), null, '가림이 사라져도 백그라운드에서는 보류');
            await act(async () => doc.dispatchEvent(new Event('app:resume')));
          } else {
            await click(el => el.hasAttribute('data-coupon-close'));
          }
        } else {
          await click(el => el.textContent === (trigger === '약관' ? '이용약관' : '개인정보처리방침'));
          assert.ok(route.endsWith(trigger === '약관' ? '/terms' : '/privacy'));
          quoteReady = true; await draw();
          assert.equal(storage.getItem(marker), null);
          page = 'MSFT'; route = '/app-view/cmd'; await draw();
          assert.equal(storage.getItem(marker), null, '문서에서 돌아온 뒤 C가 아직 열려 있음');
          await click(el => el.hasAttribute('data-ask-dismiss'));
        }
        assert.equal(JSON.parse(storage.getItem(marker)!).ticker, page);
        assert.match(container.toString(), /sample-open/);
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        assert.deepEqual(events.filter(e => e.startsWith('onestock_open')), ['onestock_open/self']);
        return;
      }
      if (trigger === 'C 뒤 A') {
        await reachGuardian();
        await click(el => el.hasAttribute('data-ask-dismiss'));
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        page = 'dash'; await draw();
        assert.equal(why.filter(e => e === 'os_ask_a_show').length, 1);
        assert.match(container.toString(), /data-ask-dismiss/);
        return;
      }
      if (trigger === '탭' || !ask) {
        await tab(1);
        assert.equal(shown(), 0, '탭 목적지 도착 전');
        page = null; await draw();
      }
      if (trigger.endsWith('단독 복귀')) {
        await tab(1);
        route = '/app-view/terms'; page = null; await draw();
        await act(async () => doc.dispatchEvent(new Event('app:pause')));
        route = '/app-view/guardian'; await draw();
        await tick(60_000);
        assert.equal(shown(), 0);
        const event = trigger === '네이티브 단독 복귀' ? 'app:resume' : 'visibilitychange';
        await act(async () => doc.dispatchEvent(new Event(event)));
        assert.equal(shown(), 1, '단일 복귀에서 바로 노출');
        await act(async () => doc.dispatchEvent(new Event(event)));
        assert.equal(shown(), 1);
        return;
      }
      if (trigger === '백그라운드') {
        await act(async () => doc.dispatchEvent(new Event('app:pause')));
        await reachGuardian();
        await tick(1);
        assert.equal(shown(), 0, '문서가 visible이어도 네이티브 pause면 보류');
        doc.visibilityState = 'hidden';
        await act(async () => doc.dispatchEvent(new Event('app:resume')));
        assert.equal(shown(), 0, '문서가 hidden인 동안 보류');
        doc.visibilityState = 'visible';
        await act(async () => doc.dispatchEvent(new Event('visibilitychange')));
      } else if (trigger === '시트') {
        const closeOtherModal = holdOtherModal();
        await reachGuardian();
        assert.equal(shown(), 0);
        await closeOtherModal();
      } else if (trigger === '결제') {
        await act(async () => { purchasePending = true; flowListeners.forEach(fn => fn()); });
        await reachGuardian();
        await tick(1);
        assert.equal(shown(), 0);
        await act(async () => { purchasePending = false; flowListeners.forEach(fn => fn()); });
      } else if (trigger === 'PRO') {
        await act(async () => signal.mark(now));
        await tick(1);
        await tab(1); page = null; await draw();
        assert.equal(shown(), 0);
        return;
      } else if (trigger !== '탭') {
        await tick(1);
      }
      if (!ask) { assert.equal(shown(), 0); return; }
      assert.equal(shown(), 1);
      assert.match(container.toString(), /7일 무료로 시작/);
      if (trigger === '탭') {
        await click(el => el.textContent === '7일 무료로 시작');
        purchaseApproved = true;
        try { await click(el => el.textContent === '7일 무료로 시작'); }
        finally { purchaseApproved = false; }
        assert.deepEqual(why.filter(e => e.startsWith('os_ask')), ['os_ask_c_show', 'os_ask_c_cta', 'os_ask_c_buy']);
      } else {
        await click(el => el.hasAttribute('data-ask-dismiss'));
        route = '/app-view/dash'; page = 'dash'; await draw();
        assert.match(container.toString(), /무료로 열기/);
        await tab(1); page = null; await draw();
        await tick(45_000);
        assert.doesNotMatch(container.toString(), /data-hard-gate=/);
        page = 'MSFT'; await draw();
        assert.match(container.toString(), /sample-open/);
        assert.deepEqual(why.filter(e => e.startsWith('os_ask')), ['os_ask_c_show', 'os_ask_c_close']);
      }
    });
  }
  for (const scenario of ['스토어 PRO', '공유·코드 PRO', '계정 PRO', '스토어 구매 중', '광고 하루 이용', '표식 저장 거부']) {
    await t.test('첫 실행 종목 실험 제외 · ' + scenario, async () => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = 0;
      page = 'dash';
      ask = oneStock = enabled = hasOffers = true;
      platform = 'android';
      delay = 2;
      storeEntitled = scenario === '스토어 PRO';
      stripeEntitled = scenario === '계정 PRO';
      purchasePending = scenario === '스토어 구매 중';
      const signal = require('../src/lib/app/gatePaywall').storeProSignal;
      if (scenario === '공유·코드 PRO') signal.mark(now);
      if (scenario === '광고 하루 이용') {
        storage.setItem('signumhq.app.hardGate.adPass.granted', require('../src/lib/app/hardGateAdPass').adPassDay());
      }
      const oldSet = storage.setItem;
      if (scenario === '표식 저장 거부') storage.setItem = (k, v) => {
        if (k.startsWith('signumhq.app.oneStock.')) throw Error('blocked');
        oldSet(k,v);
      };
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
      await renderCold();
      await act(async () => finish());
      page = 'AMD';
      await draw();
      assert.equal(storage.getItem('signumhq.app.oneStock.v1'), null);
      assert.doesNotMatch(container.toString(), /무료로 열기|sample-open|방금 본/);
      assert.deepEqual(events.filter(e => e.startsWith('onestock_')), []);
      if (scenario === '표식 저장 거부') {
        // ★12/19 대표 «2~3번까지는 광고만» — 관문 전 신규 설치는 first_run 없음(실험 제외 뒤 체험 시트로 넘기지 않는다).
        await act(async () => { await new Promise(r => setTimeout(r, 300)); });
        assert.doesNotMatch(container.toString(), /role="dialog"/);
      }
      assert.ok(!events.includes('open/first_run'));
      if (scenario === '스토어 구매 중') {
        await act(async () => { purchasePending = false; flowListeners.forEach(fn => fn()); });
        await draw();
        assert.match(container.toString(), /sample-open/, '취소 후 첫 분석');
        page = 'MSFT';
        await draw();
        assert.match(container.toString(), /방금 본 AMD 분석/, '취소 후 두 번째 종목 관문');
      }
      ask = false;
      storage.setItem = oldSet;
      now += 1;
      signal.revoke(now);
    });
  }

  for (const reason of ['hg_ent_pro', 'hg_ent_shared', 'hg_ent_pending', 'hg_off_mark', 'hg_off_switch', 'hg_off_plat']) {
    await t.test('신규 관문 판정 1회 · 재마운트와 짧은 복귀 중복 없음 · ' + reason, async t => {
      await act(async () => root.render(null));
      storage.clear(); session.clear(); events.length = 0;
      page = null;
      platform = 'ios';
      oneStock = stripeEntitled = false;
      delay = 1;
      enabled = reason !== 'hg_off_switch';
      storeEntitled = reason === 'hg_ent_pro';
      purchasePending = reason === 'hg_ent_pending';
      losePlatform = reason === 'hg_off_plat';
      now++;
      if (reason === 'hg_ent_shared') {
        const shared = require('../src/lib/app/gatePaywall').storeProSignal;
        shared.mark(now);
        t.after(() => shared.revoke(++now));
      }
      let markAttempts = 0;
      if (reason === 'hg_off_mark') {
        session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
        const setItem = storage.setItem;
        t.mock.method(storage, 'setItem', (k: string, v: string) => {
          if (k === HARD_GATE_KEY) markAttempts++;
          else setItem(k, v);
        });
      } else {
        storage.setItem(HARD_GATE_KEY, '1');
        storage.setItem(ONBOARDED_KEY, 'accepted');
      }
      await renderCold();
      await act(async () => root.render(null));
      platform = 'ios';
      if (reason === 'hg_off_mark') {
        session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
      }
      await draw();
      await backgroundTrip(minute);
      if (reason === 'hg_off_mark') assert.equal(markAttempts, 2);
      const skips = () => events.filter(e => /^fr_judge\/hg_(ent_|off_)/.test(e));
      if (['hg_ent_pro', 'hg_ent_shared', 'hg_ent_pending', 'hg_off_plat'].includes(reason)) {
        assert.deepEqual(skips(), []);
        enabled = false;
        await backgroundTrip(31 * minute);
        assert.equal(skips().filter(hit => hit === 'fr_judge/' + reason).length, 1);
      } else {
        assert.deepEqual(skips(), ['fr_judge/' + reason]);
      }
      assert.ok(!events.includes('open/hard_gate'));
      if (reason === 'hg_off_switch') {
        await backgroundTrip(31 * minute);
        assert.deepEqual(skips(), ['fr_judge/hg_off_switch', 'fr_judge/hg_off_switch']);
      }
    });
  }

  const skips = () => events.filter(e => /^fr_judge\/hg_(ent_|off_|cfg_)/.test(e));
  const resetInstall = async () => {
    await act(async () => root.render(null));
    storage.clear(); session.clear(); events.length = 0;
    platform = 'ios';
    page = null;
    delay = 3;
    enabled = hasOffers = true;
    losePlatform = oneStock = purchasePending = storeEntitled = stripeEntitled = configUnavailable = false;
    checks = 0;
  };
  const seedCompletedRuns = (count: number) => {
    storage.setItem(HARD_GATE_KEY, '1');
    storage.setItem(ONBOARDED_KEY, 'accepted');
    if (count > 0) storage.setItem(HARD_GATE_RUNS_KEY, String(count));
  };
  for (const os of ['ios', 'android']) {
    await t.test(os + ' 3회차 · 정규 관문은 담은 종목 우선 요청', async t => {
      await resetInstall();
      platform = os;
      seedCompletedRuns(2);
      const watchlist = require('../src/lib/app/watchlist');
      const store = watchlist.createWatchlistStore({ storage: () => storage });
      watchlist._setWatchlistStoreForTest(store);
      t.after(() => watchlist._setWatchlistStoreForTest(null));
      store.add('MU', 'onb', watchlist.FREE_LIMIT);
      const start = appFetch.mock.calls.length;
      await renderCold();
      const cards = appFetch.mock.calls.slice(start).map(call => call.arguments[0])
        .filter(url => url.startsWith('/api/today-picks?'));
      assert.deepEqual(cards, ['/api/today-picks?loc=ko&gateValue=1&t=MU&preferMine=1']);
      assert.ok(events.includes('open/hard_gate'));
    });
  }
  await t.test('안드 유휴 예약은 앱 정지 때 취소하고 복귀해도 권한을 다시 확인한다', async t => {
    await resetInstall();
    seedCompletedRuns(1);
    platform = 'android';
    let idle: (() => void) | undefined;
    Object.assign(win, {
      requestIdleCallback(fn: () => void) { idle = fn; return 1; },
      cancelIdleCallback() { idle = undefined; },
    });
    t.after(() => {
      Reflect.deleteProperty(win, 'requestIdleCallback');
      Reflect.deleteProperty(win, 'cancelIdleCallback');
      purchasePending = false;
    });
    await renderCold();
    assert.equal(typeof idle, 'function');
    await act(async () => doc.dispatchEvent(new Event('app:pause')));
    assert.equal(typeof idle, 'undefined');
    await act(async () => doc.dispatchEvent(new Event('app:resume')));
    assert.equal(typeof idle, 'function');
    purchasePending = true;
    await act(async () => idle!());
    assert.ok(!require.cache[require.resolve('../src/components/app/HardGatePaywall')]?.loaded);
    assert.equal(checks, 0);
  });
  await t.test('안드 설정 대기 중 종목으로 이동하면 대시보드 복귀 때 처음 판정한다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    route = '/app-view/dash';
    let respond!: () => void;
    configDelay = new Promise(resolve => { respond = resolve; });
    t.after(() => { configDelay = null; route = '/app-view/dash'; });
    await renderCold();
    route = '/app-view/cmd'; await draw();
    await act(async () => respond());
    assert.equal(checks, 0);
    assert.doesNotMatch(container.toString(), /data-hard-gate|aria-busy="true"/);
    route = '/app-view/dash'; await draw();
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
  });
  await t.test('안드 화면이 뒤에서 시작하면 복귀 전에는 설정 기한을 쓰지 않는다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    const before = configReads;
    doc.visibilityState = 'hidden';
    t.after(() => { doc.visibilityState = 'visible'; });
    await renderCold();
    assert.equal(configReads, before);
    await backgroundTrip(1000, 'visibility');
    assert.equal(configReads, before + 1);
  });
  await t.test('안드 관문 첫 응답이 2초를 넘겨도 진행 중인 요청을 버리지 않는다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    const tick = installClock(t);
    let respond!: () => void;
    configDelay = new Promise(resolve => { respond = resolve; });
    t.after(() => { configDelay = null; respond(); });
    const before = configReads;
    await renderCold();
    await tick(2500);
    await act(async () => respond());
    assert.equal(configReads - before, 1);
    assert.ok(!events.includes('fr_judge/hg_cfg_gate_timeout'));
    assert.ok(events.includes('open/hard_gate'));
  });
  for (const completed of [0, 1]) {
    await t.test('안드 유예 회차는 유휴 시간에 화면만 준비 · ' + (completed + 1), async t => {
      await resetInstall();
      seedCompletedRuns(completed);
      platform = 'android';
      const tick = installClock(t);
      const loaded = () => !!require.cache[require.resolve('../src/components/app/HardGatePaywall')]?.loaded;
      await renderCold();
      assert.equal(loaded(), false);
      await tick(4000);
      assert.equal(loaded(), true);
      assert.equal(checks, 0);
      assert.ok(!events.includes('open/hard_gate'));
    });
  }
  for (const platformUnderTest of ['android', 'ios']) {
    await t.test(platformUnderTest + ' 3회차 화면 모듈 대기 중 스토어 판정 병행', async t => {
      await resetInstall();
      seedCompletedRuns(2);
      platform = platformUnderTest;
      const tick = installClock(t);
      const budget = platform === 'android' ? 16_000 : 8_000;
      const loaders = require('../src/lib/app/gateChunk');
      const create = loaders.createChunkLoader;
      let release!: () => void;
      const slow = new Promise<void>(resolve => { release = resolve; });
      t.mock.method(loaders, 'createChunkLoader', (load: () => Promise<object>) =>
        create(async () => { const mod = await load(); await slow; return mod; }));
      let respond!: () => void;
      infoResponse = new Promise(resolve => { respond = resolve; });
      t.after(() => { infoResponse = null; release(); respond(); });
      await renderCold();
      assert.equal(checks, 1, '청크를 기다리는 동안 상품을 한 번 읽는다');
      assert.ok(!events.includes('open/hard_gate'));
      await tick(budget * 0.6);
      await act(async () => release());
      assert.ok(!events.includes('open/hard_gate'));
      await tick(budget * 0.1);
      await act(async () => respond());
      await tick(0);
      assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
      assert.equal(checks, 1);
    });
    await t.test(platformUnderTest + ' 설정 재시도 4.8초 뒤 권한 조회 7초', async t => {
      await resetInstall();
      seedCompletedRuns(2);
      platform = platformUnderTest;
      const tick = installClock(t);
      const before = now;
      let releaseConfig!: () => void, releaseInfo!: () => void;
      configDelay = new Promise(resolve => { releaseConfig = resolve; });
      infoResponse = new Promise(resolve => { releaseInfo = resolve; });
      t.after(() => { configDelay = infoResponse = null; now = before; });
      const reads = configReads;
      await renderCold();
      await tick(platform === 'android' ? 3000 : 2000);
      assert.equal(configReads - reads, 2);
      await tick(platform === 'android' ? 1800 : 2800);
      await act(async () => releaseConfig());
      assert.ok(events.includes('fr_judge/hg_cfg_gate_timeout'));
      assert.equal(events.includes('open/hard_gate'), false);
      await tick(7000);
      await act(async () => releaseInfo());
      assert.equal(events.includes('open/hard_gate'), platform === 'android');
    });
  }
  for (const mode of ['정규', 'S1', 'S1 체험 소멸']) {
    await t.test('안드 안내 15초 뒤 상품 교체 · ' + mode, async t => {
      await resetInstall();
      const before = now;
      const tick = installClock(t);
      platform = 'android';
      s1 = mode.startsWith('S1');
      delay = s1 ? 2 : 1;
      const original = offers.slice();
      const rc = require('../src/services/revenueCat');
      let rawReads = 0;
      rc.rawProOffers = async () => { rawReads++; return offers.slice(); };
      rc.withTrials = async (plans: unknown) => plans;
      t.after(async () => {
        await act(async () => root.render(null));
        delete rc.rawProOffers; delete rc.withTrials;
        offers.splice(0, offers.length, ...original);
        s1 = false; now = before;
      });
      const previousRefreshes = refreshes;
      session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted:true, step:'notif', loc:'en' }));
      await renderCold();
      await tick(15000);
      assert.ok(require.cache[require.resolve('../src/components/app/HardGatePaywall')]?.loaded);
      assert.equal(rawReads, 0);
      assert.equal(checks, 0);
      assert.equal(refreshes, previousRefreshes);
      assert.ok(!events.includes('open/hard_gate'));
      const trialDays = mode === 'S1' ? 7 : 0;
      offers.splice(0, offers.length, ...original.map(({ plan }) => ({
        plan, priceString: '₩250', trialDays, pkg: { product: { identifier: 'new-' + plan } },
      })));
      await act(async () => finish());
      const html = container.toString();
      assert.ok(!html.includes('₩100'), '이전 상품 가격이 남아 있음');
      assert.equal(html.includes('data-trial-days="7"'), trialDays === 7);
      if (mode === 'S1 체험 소멸') {
        assert.ok(events.includes('s1_offer_reach/s1_no_trial'));
        assert.ok(!events.includes('open/hard_gate'));
        assert.doesNotMatch(html, /data-s1-free/);
      } else {
        assert.ok(events.includes('open/hard_gate'));
        assert.match(html, /₩250/);
      }
      assert.equal(rawReads, 0);
      assert.equal(checks, 1);
      assert.equal(refreshes - previousRefreshes, s1 ? 1 : 0);
    });
  }
  await t.test('iOS 설정 저장 실패 후 31분 복귀 · 503 두 번이면 3회차 관문을 열지 않는다', async t => {
    await resetInstall();
    seedCompletedRuns(1);
    const key = 'signumhq.app.hardGate.config.v1.hard-gate';
    const setItem = storage.setItem;
    let failures = 0;
    t.mock.method(storage, 'setItem', (k: string, value: string) => {
      if (k === key) { failures++; throw Error('storage'); }
      setItem(k, value);
    });
    await renderCold();
    assert.equal(failures, 1);
    assert.equal(storage.getItem(key), null);
    assert.ok(events.includes('fr_judge/hg_pass12'));
    const before = configReads;
    configUnavailable = true;
    await backgroundTrip(31 * minute);
    assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '3');
    assert.equal(configReads - before, 2);
    assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
    assert.equal(checks, 0);
    assert.ok(!events.includes('open/hard_gate'));
    assert.doesNotMatch(container.toString(), /data-hard-gate=/);
  });
  for (const reason of ['hg_nr_onb', 'hg_nr_tier', 'hg_nr_granted', 'hg_nr_doc', 'hg_nr_unmount'] as const) {
    await t.test('iOS 도달 뒤 떠난 화면의 사유를 재실행 때 한 번만 기록 · ' + reason, async () => {
      await resetInstall();
      seedCompletedRuns(2);
      if (reason === 'hg_nr_onb') {
        storage.removeItem(ONBOARDED_KEY);
        session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
      }
      tierLoading = reason === 'hg_nr_tier' || reason === 'hg_nr_unmount';
      route = reason === 'hg_nr_doc' ? '/app-view/terms' : '/app-view/dash';
      adPassRequired = reason === 'hg_nr_granted' ? 1 : 0;
      if (adPassRequired) {
        storage.setItem('signumhq.app.hardGate.adPass.granted', require('../src/lib/app/hardGateAdPass').adPassDay());
      }
      now += minute; // 광고 스위치의 10초 캐시 밖
      await renderCold();
      assert.equal(events.filter(e => e === 'fr_judge/hg_reach3').length, 1);
      assert.ok(!events.includes('open/hard_gate'));
      assert.deepEqual(events.filter(e => e.includes('/hg_nr_')), []);
      if (reason === 'hg_nr_unmount') await act(async () => root.render(null));
      doc.dispatchEvent(new Event('app:pause'));
      doc.dispatchEvent(new Event('app:pause'));
      assert.deepEqual(events.filter(e => e.includes('/hg_nr_')), []);
      await renderCold();
      await backgroundTrip(minute);
      assert.deepEqual(events.filter(e => e.includes('/hg_nr_')), ['fr_judge/' + reason]);
      tierLoading = false;
      route = '/app-view/dash';
      adPassRequired = 0;
      now += minute;
    });
  }
  for (const scenario of ['설정 대기 중 끊김과 복구', '상품 조회 중 끊김', '백그라운드 뒤 표시', '표시 직후 백그라운드', '빈 상품'] as const) {
    await t.test('iOS 도달 뒤 브리지 소실 · ' + scenario, async t => {
      await resetInstall();
      seedCompletedRuns(2);
      const hits: string[] = [];
      const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
        sendBeacon(url: string) {
          const q = new URL(url, 'https://app.test').searchParams;
          hits.push([q.get('p'), q.get('st'), q.get('s')].join('/'));
          return true;
        },
      } });
      t.after(() => {
        if (nav) Object.defineProperty(globalThis, 'navigator', nav);
        else Reflect.deleteProperty(globalThis, 'navigator');
      });
      collectBeacons = true;
      require('../src/lib/app/adUnlockScope').noteRewardForFollow(storage, now);
      t.mock.method(require('../src/lib/app/gateValue'), 'readGateValue', async () => ({ locale: 'ko', ticker: 'MSFT', why: 'test' }));
      const funnelModule = require('../src/lib/app/funnel');
      let release!: () => void;
      const loading = new Promise<void>(resolve => { release = resolve; });
      mockModule('../src/lib/app/funnel', { ...funnelModule, __esModule: true,
        then(resolve: (value: unknown) => void) {
          void loading.then(() => resolve({ ...funnelModule, trackFunnel: require(beaconPath).trackFunnel, beaconPlatform: require(beaconPath).beaconPlatform }));
        },
      });
      t.after(() => { release(); collectBeacons = false; mockModule('../src/lib/app/funnel', funnelModule); });

      let ready!: () => void;
      const waiting = new Promise<void>(resolve => { ready = resolve; });
      if (scenario === '설정 대기 중 끊김과 복구') {
        losePlatform = true;
        configDelay = waiting;
      }
      t.mock.method(require('../src/services/revenueCat'), 'getProOffers', async () => {
        if (scenario === '상품 조회 중 끊김' || scenario === '빈 상품') platform = 'web';
        if (scenario === '백그라운드 뒤 표시') await waiting;
        return scenario === '빈 상품' ? [] : offers;
      });
      await renderCold();
      if (configDelay) {
        assert.equal(platform, 'web');
        const beacon = require(beaconPath);
        const send = beacon.trackFunnel;
        t.mock.method(beacon, 'trackFunnel', (stage: string, opts: { src: string }) => {
          send(stage, opts);
          if (opts.src === 'hg_reach3') platform = 'ios';
        });
        await act(async () => ready());
        configDelay = null;
        losePlatform = false;
      }
      if (scenario === '백그라운드 뒤 표시') {
        assert.ok(!container.toString().includes('data-pro-paywall'));
        await backgroundTrip(1000); // 8초짜리 실제 상품 조회 기한 안에 복귀
        await act(async () => ready());
      }
      assert.equal(container.toString().includes('data-pro-paywall'), scenario !== '빈 상품');
      if (scenario === '표시 직후 백그라운드') {
        platform = 'web';
        doc.visibilityState = 'hidden';
        doc.dispatchEvent(new Event('visibilitychange'));
        doc.dispatchEvent(new Event('app:pause'));
      }
      release();
      await act(async () => { await loading; });
      doc.visibilityState = 'visible';
      const gateHits = () => hits.filter(hit => /\/(?:hg_(?:reach3|run3|nr_.*|nooffer)|hard_gate|rw_open)$/.test(hit) && !/\/hg_ios_/.test(hit)).sort();
      // ★12/10 iOS 체험 표시 계측은 열린 순간 브리지가 ios 일 때만 1회(브리지가 사라진 순간이면 0) — 따로 본다.
      const iosTrialHits = () => hits.filter(hit => /\/hg_ios_(?:trial|plain)\//.test(hit));
      const expected = ['ios/fr_judge/hg_reach3'];
      if (scenario !== '빈 상품') expected.push('ios/open/hard_gate', 'ios/fr_judge/hg_run3',
        'ios/gate_value_shown/hard_gate', 'ios/hg_offer_at_open/hard_gate', 'ios/rw_then/rw_open', 'ios/trial_default_annual/hard_gate');
      assert.deepEqual(gateHits(), expected.sort());
      // 열린 관문 수만큼 정확히(열린 순간 iOS 였으면 브리지가 뒤에 끊겨도 누락 0 · 관문 12100706 ②)
      assert.deepEqual(iosTrialHits(), hits.filter(hit => /\/open\/hard_gate$/.test(hit)).map(() => 'ios/hg_ios_trial/hard_gate'));
      if (scenario !== '빈 상품') platform = 'ios';
      enabled = false;
      await backgroundTrip(31 * minute);
      await backgroundTrip(minute);
      if (scenario === '빈 상품') expected.push('ios/fr_judge/hg_nooffer');
      assert.deepEqual(gateHits(), expected.sort());
      // 열린 관문 수만큼 정확히(열린 순간 iOS 였으면 브리지가 뒤에 끊겨도 누락 0 · 관문 12100706 ②)
      assert.deepEqual(iosTrialHits(), hits.filter(hit => /\/open\/hard_gate$/.test(hit)).map(() => 'ios/hg_ios_trial/hard_gate'));
    });
  }
  await t.test('iOS 안내 마침 순간 브리지가 응답하지 않아도 복귀 회차에서 관문을 연다', async t => {
    await resetInstall();
    delay = 2;
    session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
    await renderCold();
    const bridge = t.mock.method(cap, 'isNativePlatform', () => false);
    await act(async () => finish());
    assert.equal(storage.getItem(ONBOARDED_KEY), 'accepted');
    bridge.mock.restore();
    await backgroundTrip(31 * minute);
    assert.equal(events.filter(e => e === 'fr_judge/hg_reach3').length, 1);
    assert.deepEqual(events.filter(e => /fr_judge\/hg_(nr_|ent_|off_|no|cfg_|timeout|error|status)/.test(e)), []);
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    assert.match(container.toString(), /data-pro-paywall/);
  });
  await t.test('계정 PRO는 3회차 도달 시 관문 없이 본인 PRO 사유 한 번', async () => {
    await resetInstall();
    stripeEntitled = true;
    // 2회차 유예에서는 건너뜀 사유를 세지 않는다.
    seedCompletedRuns(1);
    await renderCold();
    assert.deepEqual(skips(), []);
    await backgroundTrip(31 * minute);
    await act(async () => root.render(null));
    await draw();
    assert.equal(events.filter(e => e === 'fr_judge/hg_reach3').length, 1);
    assert.deepEqual(skips(), []);
    enabled = false;
    await renderCold();
    assert.equal(skips().filter(hit => hit === 'fr_judge/hg_ent_pro').length, 1);
    assert.equal(checks, 0);
    assert.ok(!events.includes('open/hard_gate'));
  });
  await t.test('3회차에 열린 관문 뒤 계정 PRO 확인과 재마운트에서 건너뜀 0회', async () => {
    await resetInstall();
    seedCompletedRuns(2);
    await renderCold();
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    stripeEntitled = true;
    await draw();
    await act(async () => root.render(null));
    await draw();
    assert.deepEqual(skips(), []);
  });
  await t.test('1회차 설정 503 두 번과 저장값 없음은 유예·스위치 꺼짐을 집계하지 않는다', async () => {
    await resetInstall();
    seedCompletedRuns(0);
    configUnavailable = true;
    const before = configReads;
    await renderCold();
    assert.equal(configReads - before, 2);
    assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
    assert.ok(!events.includes('fr_judge/hg_pass12'));
  });
  await t.test('1회차 첫 GET 503 뒤 delay=1 재시도 성공은 유예 없이 관문을 연다', async () => {
    await resetInstall();
    seedCompletedRuns(0);
    delay = 1;
    failNextConfig = true;
    const before = configReads;
    await renderCold();
    assert.equal(configReads - before, 2);
    assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503', 'fr_judge/hg_cfg_retry_ok']);
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    assert.ok(!events.includes('fr_judge/hg_pass12'));
  });
  await t.test('3회차 설정 GET 503은 설정 조회 실패로 한 번 기록', async () => {
    await resetInstall();
    seedCompletedRuns(2);
    configUnavailable = true;
    await renderCold();
    await backgroundTrip(minute);
    assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
    assert.equal(checks, 0);
    assert.equal(policy, 'normal');
    assert.doesNotMatch(container.toString(), /data-hard-gate=/);
    assert.ok(require('../src/lib/app/funnelSchema').isFunnelSrc('hg_cfg_fail'));
  });
  // ★12/20 관문 회차 설정 실패·저장값 없음 / 판정 시간 초과 → 같은 세션 25초 뒤 1회 재시도
  const retries = () => events.filter(e => /^fr_judge\/hg_rt_/.test(e));
  for (const platformUnderTest of ['android', 'ios']) {
    await t.test(platformUnderTest + ' 3회차 설정 실패·저장값 없음은 25초 뒤 한 번 다시 읽어 관문을 연다', async t => {
      await resetInstall();
      seedCompletedRuns(2);
      platform = platformUnderTest;
      const tick = installClock(t);
      configUnavailable = true;
      const reads = configReads;
      await renderCold();
      await tick(5000);
      assert.equal(configReads - reads, 2);
      assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
      assert.deepEqual(retries(), ['fr_judge/hg_rt_cfg']);
      // 선로딩은 앱 시작 때 한 번(저장값 없음 + 3회차)
      assert.deepEqual(events.filter(e => e.startsWith('fr_judge/hg_pf_')), ['fr_judge/hg_pf_start', 'fr_judge/hg_pf_lt2']);
      assert.ok(!events.includes('open/hard_gate'));
      configUnavailable = false;
      await tick(19_000);
      assert.equal(configReads - reads, 2);
      assert.ok(!events.includes('open/hard_gate'));
      await tick(1000);
      await tick(0);
      assert.equal(configReads - reads, 3);
      assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
      assert.deepEqual(retries(), ['fr_judge/hg_rt_cfg', 'fr_judge/hg_rt_open']);
      assert.match(container.toString(), /data-hard-gate/);
      // 설정 읽기 비콘은 회차당 1회 그대로 · 선로딩 비콘도 다시 없음
      assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
      assert.equal(events.filter(e => e.startsWith('fr_judge/hg_pf_')).length, 2);
    });
  }
  for (const scenario of ['종목', '이동 시작', '권한 변경', '광고 이용권', '앱 정지', '판정 중 이동']) {
    await t.test('안드 시간 초과 후 대시보드 복귀 · ' + scenario, async t => {
      await resetInstall();
      seedCompletedRuns(2);
      platform = 'android';
      route = '/app-view/dash';
      const tick = installClock(t);
      let release!: () => void;
      infoResponse = new Promise(resolve => { release = resolve; });
      t.after(() => { infoResponse = null; release(); route = '/app-view/dash'; });
      await renderCold();
      await tick(16000);
      if (scenario === '이동 시작') doc.dispatchEvent(new Event('app:dashboard-leave'));
      else { route = '/app-view/cmd'; await draw(); }
      if (scenario !== '판정 중 이동' && scenario !== '앱 정지') await act(async () => release());
      await tick(25000);
      assert.equal(checks, 1, '종목을 읽는 동안 재판정하지 않는다');
      assert.doesNotMatch(container.toString(), /data-hard-gate|aria-busy="true"/);
      if (scenario === '이동 시작') { route = '/app-view/cmd'; await draw(); }
      if (scenario === '권한 변경') storeEntitled = true;
      if (scenario === '광고 이용권') storage.setItem('signumhq.app.hardGate.adPass.granted', require('../src/lib/app/hardGateAdPass').adPassDay());
      route = '/app-view/dash';
      await draw();
      await tick(0);
      if (scenario === '판정 중 이동' || scenario === '앱 정지') {
        assert.equal(checks, 2);
        if (scenario === '앱 정지') doc.dispatchEvent(new Event('app:pause'));
        else { route = '/app-view/cmd'; await draw(); }
        await act(async () => release());
      }
      const opens = scenario === '종목' || scenario === '이동 시작';
      assert.equal(events.filter(e => e === 'open/hard_gate').length, opens ? 1 : 0);
      if (!opens) assert.doesNotMatch(container.toString(), /data-hard-gate|aria-busy="true"/);
    });
  }
  await t.test('안드 3회차 판정 시간 초과는 25초 뒤 한 번 재판정 — 기다리는 동안 앱 화면을 가리지 않고, 시간 초과는 한 번만 센다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    const tick = installClock(t);
    let releaseInfo!: () => void;
    infoResponse = new Promise(resolve => { releaseInfo = resolve; });
    t.after(() => { infoResponse = null; });
    await renderCold();
    await tick(16_000);
    await tick(0);
    // 시간 초과는 도달 기록의 사유로 남는다(다음 실행에 비콘) — 재판정은 그 사유를 다시 쓰지 않는다
    const pendingKey = 'signumhq.app.hardGate.pendingReason.v1';
    assert.equal(storage.getItem(pendingKey), 'hg_timeout');
    assert.deepEqual(retries(), ['fr_judge/hg_rt_to']);
    assert.doesNotMatch(container.toString(), /aria-busy="true"/);
    await tick(25_000);
    assert.equal(checks, 1, '복귀 전에는 타이머만으로 재판정하지 않는다');
    route = '/app-view/cmd'; await draw();
    route = '/app-view/dash'; await draw();
    // 재판정 중(권한 조회 대기) — 로딩 고리 오버레이 없이 앱 화면 그대로
    assert.doesNotMatch(container.toString(), /aria-busy="true"/);
    assert.ok(!events.includes('open/hard_gate'));
    await act(async () => releaseInfo());
    await tick(0);
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    assert.deepEqual(retries(), ['fr_judge/hg_rt_to', 'fr_judge/hg_rt_open']);
    // 열렸으면 도달 기록이 닫혀 미열림 사유가 남지 않는다 · 즉시 비콘된 시간 초과도 없다
    assert.equal(storage.getItem(pendingKey), null);
    assert.ok(!events.includes('fr_judge/hg_timeout'));
  });
  await t.test('3회차 시간 초과 재판정 중 잠긴 기능을 누르면 준비 중인 gate_first만 열린다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    wall = true;
    const tick = installClock(t);
    let releaseInfo!: () => void;
    let releaseStore!: (pro: boolean) => void;
    infoResponse = new Promise(resolve => { releaseInfo = resolve; });
    t.after(() => { wall = false; infoResponse = storeResponse = null; });
    await renderCold();
    await tick(16_000);
    await tick(0);
    await tick(25_000);
    assert.equal(checks, 1, '복귀 전에는 타이머만으로 재판정하지 않는다');
    route = '/app-view/cmd'; await draw();
    route = '/app-view/dash'; await draw();
    assert.deepEqual(retries(), ['fr_judge/hg_rt_to']);
    storeResponse = new Promise(resolve => { releaseStore = resolve; });
    const button = Array.from(container.getElementsByTagName('button') as ArrayLike<Element>).find(b => b.textContent === 'ad-test')!;
    const props = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
    await act(async () => (button as any)[props].onClick());
    assert.ok(require('../src/lib/app/trialAnnounce').gateFlowActive());
    assert.equal(dialogs(), 0);
    await act(async () => releaseInfo());
    await tick(0);
    await act(async () => releaseStore(false));
    assert.deepEqual(events.filter(e => e.startsWith('open/')), ['open/gate_first']);
    assert.deepEqual(retries(), ['fr_judge/hg_rt_to', 'fr_judge/hg_rt_busy']);
    assert.equal(dialogs(), 1);
  });
  await t.test('재판정 상품 준비 뒤 표시 직전 PRO 확인으로 닫히면 재시도 열림도 기록하지 않는다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'android';
    const tick = installClock(t);
    let releaseInfo!: () => void;
    infoResponse = new Promise(resolve => { releaseInfo = resolve; });
    t.after(() => { infoResponse = null; });
    await renderCold();
    await tick(16_000);
    await tick(0);
    await tick(25_000);
    assert.equal(checks, 1, '복귀 전에는 타이머만으로 재판정하지 않는다');
    route = '/app-view/cmd'; await draw();
    route = '/app-view/dash'; await draw();
    const pro = t.mock.method(require('../src/lib/app/proEntitlement'), 'useWatchlistPro', () => ({ isPro: true }));
    await act(async () => releaseInfo());
    await tick(0);
    assert.ok(pro.mock.callCount() > 0);
    assert.ok(!events.includes('open/hard_gate'));
    assert.deepEqual(retries(), ['fr_judge/hg_rt_to', 'fr_judge/hg_rt_off']);
  });
  await t.test('1~2회차 설정 실패는 재시도를 예약하지 않는다', async t => {
    const tick = installClock(t);
    for (const completed of [0, 1]) {
      await resetInstall();
      seedCompletedRuns(completed);
      platform = 'android';
      configUnavailable = true;
      const reads = configReads;
      await renderCold();
      configUnavailable = false;
      await tick(5000);
      await tick(60_000);
      assert.deepEqual(retries(), []);
      assert.equal(configReads - reads, 2);
      assert.ok(!events.includes('open/hard_gate'));
      assert.doesNotMatch(container.toString(), /data-hard-gate/);
    }
  });
  // ★12/20 설정 읽기 실패·저장값 없음 — 신규 설치 1~2회차(횟수 모름 포함)는 자동 결제·체험 화면 없이 닫힌 쪽으로
  const reofferReads = (from: number) => appFetch.mock.calls.slice(from).filter(c => c.arguments[0] === '/api/app/reoffer').length;
  for (const scenario of ['1회차(첫 실행 마침)', '2회차', '횟수 모름'] as const) for (const platformUnderTest of ['android', 'ios']) {
    await t.test(`${platformUnderTest} ${scenario} 설정 실패·저장값 없음은 자동 결제 화면을 열지 않는다`, async () => {
      await resetInstall();
      platform = platformUnderTest;
      configUnavailable = true;
      if (scenario === '1회차(첫 실행 마침)') session.setItem(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'notif', loc: 'en' }));
      else seedCompletedRuns(scenario === '2회차' ? 1 : 0);
      if (scenario === '횟수 모름') storage.setItem(HARD_GATE_RUNS_KEY, 'broken');
      const before = appFetch.mock.calls.length;
      await renderCold();
      if (scenario === '1회차(첫 실행 마침)') {
        await act(async () => finish());
        await act(async () => { await new Promise(r => setTimeout(r, 300)); });
      }
      await act(async () => { await new Promise(r => setTimeout(r, 50)); });
      assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503']);
      assert.equal(policy, 'none');   // 하루 1회 페이월·체험 안내·가격 제안 호스트를 띄우지 않는다
      assert.doesNotMatch(container.toString(), /role="dialog"/);
      assert.equal(reofferReads(before), 0);
      assert.deepEqual(events.filter(e => e.startsWith('open/')), []);
      assert.equal(checks, 0);
      assert.deepEqual(events.filter(e => /^fr_judge\/hg_rt_/.test(e)), []);
    });
  }
  await t.test('3회차 이상 설정 실패·저장값 없음과 저장값(꺼짐) 사용·기존 설치는 예전 그대로(normal)', async () => {
    await resetInstall();
    seedCompletedRuns(2);
    configUnavailable = true;
    await renderCold();
    assert.equal(policy, 'normal');
    // 2회차라도 24시간 안 저장값(꺼짐)이 있으면 확정 꺼짐으로 예전 그대로
    await resetInstall();
    seedCompletedRuns(1);
    storage.setItem('signumhq.app.hardGate.config.v1.hard-gate', JSON.stringify({ on: false, at: now }));
    configUnavailable = true;
    await renderCold();
    assert.deepEqual(skips(), ['fr_judge/hg_cfg_fail', 'fr_judge/hg_cfg_gate_503', 'fr_judge/hg_cfg_cached']);
    assert.equal(policy, 'normal');
    // 기존 설치(관문 표식 없음)는 설정과 무관하게 예전 그대로
    await resetInstall();
    storage.setItem(ONBOARDED_KEY, 'accepted');
    configUnavailable = true;
    const reads = configReads;
    await renderCold();
    assert.equal(storage.getItem(HARD_GATE_KEY), null);
    assert.equal(configReads, reads);
    assert.equal(policy, 'normal');
  });
  await t.test('재시도 때 다른 결제 화면이 떠 있으면 건너뛰고, 같은 세션에 다시 예약하지 않는다', async t => {
    await resetInstall();
    seedCompletedRuns(2);
    platform = 'ios';
    const tick = installClock(t);
    configUnavailable = true;
    const reads = configReads;
    await renderCold();
    await tick(5000);
    configUnavailable = false;
    const release = require('../src/lib/app/paywallPresence').paywallMounted();
    t.after(release);
    await tick(20_000);
    await tick(0);
    assert.deepEqual(retries(), ['fr_judge/hg_rt_cfg', 'fr_judge/hg_rt_busy']);
    assert.equal(configReads - reads, 2);
    release();
    await backgroundTrip(minute);   // 같은 회차의 짧은 복귀
    await tick(60_000);
    assert.deepEqual(retries(), ['fr_judge/hg_rt_cfg', 'fr_judge/hg_rt_busy']);
    assert.ok(!events.includes('open/hard_gate'));
  });
  await t.test('열린 관문에서 결제 중 31분 복귀하면 같은 화면 유지, 건너뜀 0회', async () => {
    await resetInstall();
    seedCompletedRuns(2);
    await renderCold();
    const button = container.getElementsByTagName('button')[0];
    assert.ok(button);
    purchasePending = true;
    await backgroundTrip(31 * minute);
    assert.equal(container.getElementsByTagName('button')[0], button);
    assert.equal(events.filter(e => e === 'open/hard_gate').length, 1);
    assert.deepEqual(skips(), []);
  });
  await t.test('표식 쓰기 실패 후 같은 실행에서 저장 성공해도 최초 사유만 집계', async t => {
    await resetInstall();
    delay = 1;
    storeEntitled = true;
    const setItem = storage.setItem;
    let attempts = 0;
    t.mock.method(storage, 'setItem', (key: string, value: string) => {
      if (key === HARD_GATE_KEY && ++attempts === 1) throw Error('storage');
      setItem(key, value);
    });
    const draft = JSON.stringify({ accepted: true, step: 'notif', loc: 'en' });
    session.setItem(ONB_DRAFT_SESSION_KEY, draft);
    await renderCold();
    assert.deepEqual(skips(), ['fr_judge/hg_off_mark']);
    await act(async () => root.render(null));
    session.setItem(ONB_DRAFT_SESSION_KEY, draft);
    await draw();
    await act(async () => finish());
    assert.equal(attempts, 2);
    assert.equal(storage.getItem(HARD_GATE_RUNS_KEY), '1');
    assert.equal(checks, 1);
    assert.deepEqual(skips(), ['fr_judge/hg_off_mark']);
    await backgroundTrip(31 * minute);
    assert.deepEqual(skips(), ['fr_judge/hg_off_mark', 'fr_judge/hg_ent_pro']);
  });

});

test('1·2회차에 시작한 실제 스토어 체험만 기록 · 일반 구매·공유·복원·3회차 제외', async t => {
  const cap = { isNativePlatform: () => true, getPlatform: () => 'android' };
  Object.assign(globalThis, { window: { Capacitor: cap } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  let count: number | null = 1;
  let grants = { store: 'PLAY_STORE', productPlanIdentifier: 'annual-base', periodType: 'TRIAL', ownershipType: 'PURCHASED', isActive: true, productIdentifier: 'annual',
    latestPurchaseDate: new Date().toISOString() };
  const events: string[] = [];
  mockModule('../src/lib/app/hardGate', { activeHardGateRun: () => ({ count, due: 'pass' }) });
  mockModule('../src/lib/app/funnelBeacon', { trackFunnel: (_: string, { src }: { src: string }) => events.push(src) });
  mockModule('../src/config/iap', { ...require('../src/config/iap'), IAP_LIVE: true, RC_API_KEY_ANDROID: 'fixture' });
  mockModule('@capacitor/core', { Capacitor: cap });
  const info = async () => ({ customerInfo: { entitlements: { active: { pro: grants } } } });
  mockModule('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: {
    setLogLevel() {}, configure() {}, purchasePackage: info, restorePurchases: info,
  } });
  delete require.cache[require.resolve('../src/services/revenueCat')];
  const { purchasePro, restorePro, subscribeStoreFlow, isStoreFlowActive } = require('../src/services/revenueCat');
  const transitions: boolean[] = [];
  const unsubscribe = subscribeStoreFlow(() => transitions.push(isStoreFlowActive()));
  t.after(unsubscribe);
  const pkg = { packageType: 'ANNUAL', product: { identifier: 'annual' } };
  const purchase = async () => {
    assert.deepEqual(await purchasePro('annual', pkg), { ok: true, isPro: true });
    await new Promise<void>(r => setImmediate(r));
  };
  await purchase();
  count = 2;
  pkg.product.identifier = 'annual:annual-base';
  await purchase();
  await restorePro();
  assert.deepEqual(transitions, [true, false, true, false, true, false]);
  for (count of [3, 4, null]) await purchase();
  count = 1;
  grants = { ...grants, ownershipType: 'UNKNOWN' };
  await purchase();
  assert.deepEqual(events.splice(2), ['hg_trial12'], 'Play 는 소유 구분이 비어도 본인 구매');
  grants = { ...grants, store: 'APP_STORE', productIdentifier: 'annual:annual-base' };
  await purchase();
  grants = { ...grants, store: 'PLAY_STORE', productIdentifier: 'annual', ownershipType: 'FAMILY_SHARED' };
  await purchase();
  grants = { ...grants, ownershipType: 'PURCHASED', periodType: 'NORMAL' };
  await purchase();
  assert.deepEqual(events, ['hg_trial12', 'hg_trial12']);
});

test('★12/19 관문 전 신규 설치는 ReofferPaywall·first_run 체험 시트를 마운트하지 않는다', () => {
  // ★12/19 대표 «2~3번까지는 광고만» — 관문 전 신규 설치는 first_run 없음.
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/components/app/AppFirstRunOnboarding.tsx'), 'utf8') as string;
  assert.match(src, /const delayedCohort = !!run && config\?\.on === true;/);
  assert.match(src, /const preGate = \(delayedCohort && due === 'pass'\) \|\| readFailClosed;/);
  // ★12/20 설정 읽기 실패·저장값 없음의 1~2회차(횟수 모름 포함)도 관문 전 회차로 닫는다.
  assert.match(src, /const readFailClosed = !!run && !!config\?\.readFailed && gateConfigUnresolved\(run\) && \(run\.count === null \|\| run\.count <= 2\);/);
  // 기존 설치(existing)는 그대로, 신규 설치는 관문 회차 전이면 재제안을 띄우지 않는다.
  assert.match(src, /\(existing \|\| \(!!run && gateSwitch === false && !preGate\)\)\s*\?\s*<ReofferPaywall /);
  assert.equal(src.match(/<ReofferPaywall /g)?.length, 1, 'ReofferPaywall 마운트 지점은 reoffer 하나');
  assert.match(src, /const firstRunAllowed = !delayedCohort && !readFailClosed;/);
});
