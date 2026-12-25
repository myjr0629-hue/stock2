/** Offline component exercise: real JSX/handlers and URL bridge; stubbed React hooks, SDK and platform APIs. */
import assert from 'node:assert/strict';
import Module from 'node:module';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
const React = require('react');
let cursor = 0;
let slots: any[] = [];
mock('react', {
  ...React,
  useState: (initial: any) => {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (next: any) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  },
  useRef: (initial: any) => {
    const i = cursor++;
    if (!(i in slots)) slots[i] = { current: initial };
    return slots[i];
  },
  useCallback: (fn: any) => fn,
  useEffect: () => {},
  useId: () => 'coupon-test',
});
require.extensions['.css'] = (mod) => { mod.exports = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }; };

const purchases: unknown[] = [];
const opened: string[] = [];
const fallbackOpened: string[] = [];
let openFails = false, offerAvailable = true, preview = false;
let monthlyPrice = 'store-price';
let fallbackResult: object | null = null, fallbackThrows = false;
let openGate: (() => Promise<void>) | null = null;
let purchaseOutcome: { ok: boolean; isPro: boolean; cancelled?: boolean; error?: string } = { ok: false, isPro: false, cancelled: true };
let closed = 0;
mock('../src/hooks/useProStatus', { useProStatus: () => ({
  isPro: false, ready: true, iapAvailable: !preview,
  offers: [
    { plan: 'annual', priceString: 'annual-price-must-not-appear' },
    ...(offerAvailable ? [{ plan: 'monthly', priceString: monthlyPrice }] : []),
  ],
  refreshOffers: async () => {},
  purchase: async (...args: unknown[]) => { purchases.push(args); return purchaseOutcome; },
}) });
mock('../src/hooks/useBannerSuppression', { useBannerSuppression: () => {} });
mock('../src/components/app/watchlist/BottomSheet', { useBackToClose: () => {}, useLayer: () => () => true });

// 실제 openExternalUrl의 네이티브 실패 → window.open 폴백까지 실행한다.
(globalThis as any).window = {
  location: { pathname: '/ko/app-view/settings' },
  open: (url: string) => {
    fallbackOpened.push(url);
    if (fallbackThrows) throw new Error('offline');
    return fallbackResult;
  },
};
mock('@capacitor/core', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
mock('@capacitor/browser', { Browser: { open: async ({ url }: { url: string }) => {
  opened.push(url);
  if (openGate) await openGate();
  if (openFails) throw new Error('offline');
} } });
mock('../src/lib/app/proEntitlement', { isPreviewHost: () => preview, notifyProPurchased: () => {} });
mock('../src/lib/app/funnel', { trackFunnel: () => {} });

const redeemModule = require('../src/lib/app/redeem');
let dismissed = 0;
mock('../src/lib/app/redeem', { ...redeemModule, refreshProAfterRedeem: async () => false, announceGuideDismissed: () => { dismissed++; } });
const { CouponGuideSheet } = require('../src/components/app/CouponGuideSheet');
const { couponGuideCopy } = require('../src/lib/app/couponGuide');
const { renderToStaticMarkup } = require('react-dom/server');
function render(locale = 'ko', src = 'settings') {
  cursor = 0;
  return CouponGuideSheet({ req: { id: 1, locale, src, trigger: null }, onClose: () => { closed++; } });
}
function elements(tree: any): any[] {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...React.Children.toArray(tree.props?.children).flatMap(elements)];
}
const redeem = (tree: any) => elements(tree).find((el) => 'data-coupon-redeem' in (el.props || {}));
const subscribe = (tree: any) => elements(tree).find((el) => 'data-coupon-subscribe' in (el.props || {}));
const checkbox = (tree: any) => elements(tree).find((el) => el.type === 'input' && el.props.type === 'checkbox');
function reset() {
  slots = []; purchases.length = 0; opened.length = 0; closed = 0;
  fallbackOpened.length = 0; fallbackResult = null; fallbackThrows = false; openGate = null;
  openFails = false; offerAvailable = true; preview = false;
  monthlyPrice = 'store-price';
  purchaseOutcome = { ok: false, isPro: false, cancelled: true };
}
let count = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  reset(); await fn(); count++; console.log(`  ✓ ${name}`);
}

(async () => {
  await test('Android 뒤로가기 한 번은 A·B 위의 쿠폰 안내만 닫는다', () => {
    const { handleGateBack } = require('../src/components/native/NativeAppProvider');
    for (const ask of ['a', 'b']) {
      const tree = render('ko', 'hard_gate_onestock');
      const closeButton = elements(tree).find(el => el.props?.['data-coupon-close'] === '');
      assert.equal(tree.props['data-coupon-guide'], '');
      let couponOpen = true;
      let gateClosed = 0;
      const guide = { querySelector: (s: string) => s === '[data-coupon-close]' ? {
        click() { closeButton.props.onClick(); couponOpen = false; },
      } : null };
      const top = { closest: (s: string) => s === '[data-coupon-guide]' && couponOpen ? guide : null };
      const dismiss = { closest: (s: string) => s === '[data-pro-paywall]' ? { contains: () => !couponOpen } : null,
        click() { gateClosed++; } };
      Object.assign(globalThis, { document: {
        querySelector: (s: string) => s === '[data-hard-gate]' ? { querySelector: () => ask === 'a' ? dismiss : null } : null,
        elementFromPoint: () => top,
      } });
      const before = closed;
      assert.equal(handleGateBack(), true);
      assert.equal(closed, before + 1);
      assert.equal(gateClosed, 0);
      assert.equal(handleGateBack(), true);
      assert.equal(closed, before + 1);
      assert.equal(gateClosed, Number(ask === 'a'));
    }
    Reflect.deleteProperty(globalThis, 'document');
  });
  await test('ko/en/ja: 미적용 상태에도 두 단추는 보임 · 구매 비활성 · 경고 · 조건부 무료 요약', async () => {
    for (const locale of ['ko', 'en', 'ja']) {
      slots = [];
      const tree = render(locale), copy = couponGuideCopy(locale, undefined, monthlyPrice);
      const html = renderToStaticMarkup(tree);
      assert.equal(redeem(tree).props.disabled, false);
      assert.equal(subscribe(tree).props.disabled, true);
      assert.equal(checkbox(tree).props.checked, false);
      assert.equal(checkbox(tree).props.disabled, true);
      assert.ok(html.includes(copy.warning));
      assert.ok(copy.confirm && html.includes(copy.confirm), '확인 체크의 굵은 줄(등록을 마쳤다)이 체크 상자 옆에 보인다');
      assert.equal(subscribe(tree).props['aria-describedby'], 'coupon-test-warning');
      const nodes = elements(tree);
      const warning = nodes.find((el) => el.props?.id === 'coupon-test-warning');
      assert.equal(warning.props.className, 'warning');
      assert.ok(html.includes('</p><button type="button" class="cta ctaTall"'));
      assert.equal(nodes[nodes.findIndex((el) => 'data-coupon-subscribe' in (el.props || {})) - 1].props.id, warning.props.id, '경고는 구매 단추 바로 위');
      assert.equal(copy.freeHead, copy.steps[2]);
      assert.ok(html.indexOf('data-coupon-redeem') < html.indexOf('data-coupon-subscribe'));
      await subscribe(tree).props.onClick();
      assert.equal(purchases.length, 0, '비활성 단추 핸들러 직접 호출도 차단');
    }
  });
  await test('KRW/JPY/USD/빈 가격: ko/en/ja 경고와 갱신 줄이 같은 월간 가격 사용 · 오퍼 갱신 반영', () => {
    for (const locale of ['ko', 'en', 'ja']) {
      reset();
      for (const price of ['₩11,900', '¥1,280', 'US$9.99', '', '  ']) {
        monthlyPrice = price;
        const nodes = elements(render(locale));
        const warning = nodes.find((el) => el.props?.id === 'coupon-test-warning');
        const copy = couponGuideCopy(locale, undefined, price);
        assert.equal(warning.props.children, copy.warning);
        assert.ok(nodes.some((el) => el.props?.className === 'after' && el.props.children === copy.after(price)));
        assert.ok(!warning.props.children.includes('annual-price-must-not-appear'));
        if (price.trim()) assert.ok(warning.props.children.includes(price));
        else assert.ok(!/[₩¥$]|11,900|1,280|9\.99/.test(warning.props.children));
      }
    }
  });
  await test('월간 상품 없음: 연간 가격·프리뷰 자리표시자를 경고에 쓰지 않음 · 재수신 시 현지 가격 반영', () => {
    for (const locale of ['ko', 'en', 'ja']) for (const isPreview of [false, true]) {
      reset(); offerAvailable = false; preview = isPreview;
      const warning = elements(render(locale)).find((el) => el.props?.id === 'coupon-test-warning');
      assert.equal(warning.props.children, couponGuideCopy(locale).warning);
      assert.ok(!/[₩¥$]|annual-price|store-price/.test(warning.props.children));
      offerAvailable = true; monthlyPrice = '¥1,280';
      assert.equal(elements(render(locale)).find((el) => el.props?.id === 'coupon-test-warning').props.children,
        couponGuideCopy(locale, undefined, monthlyPrice).warning);
    }
  });
  await test('등록 화면을 열기 전 사용자 확인 핸들러를 호출해도 구독 불가', async () => {
    checkbox(render()).props.onChange({ target: { checked: true } });
    assert.equal(subscribe(render()).props.disabled, true);
    await subscribe(render()).props.onClick();
    assert.equal(purchases.length, 0);
  });
  await test('구매 완료 → PRO면 닫힘; 실패·권한 지연이면 기존 안내', async () => {
    for (const outcome of [{ ok: true, isPro: true }, { ok: true, isPro: false }, { ok: false, isPro: false }]) {
      reset(); purchaseOutcome = outcome;
      await redeem(render()).props.onClick();
      checkbox(render()).props.onChange({ target: { checked: true } });
      await subscribe(render()).props.onClick();
      assert.deepEqual(purchases, [['monthly', 'settings_code']]);
      assert.equal(closed, outcome.isPro ? 1 : 0);
      if (!outcome.isPro) {
        const copy = couponGuideCopy('ko');
        const status = elements(render()).find((el) => el.props?.role === 'status');
        assert.equal(status.props.children, outcome.ok ? copy.pending : copy.failed);
      }
    }
  });
  await test('등록 화면만 열거나 복귀해도 체크·구매·PRO 완료 없음', async () => {
    await redeem(render()).props.onClick();
    const tree = render();
    assert.deepEqual(opened, ['https://play.google.com/redeem']);
    assert.equal(checkbox(tree).props.checked, false);
    assert.equal(checkbox(tree).props.disabled, false);
    assert.equal(subscribe(tree).props.disabled, true);
    await subscribe(tree).props.onClick();
    assert.equal(purchases.length, 0); assert.equal(closed, 0);
  });
  await test('코드 등록 후 사용자 확인 → 기존 월간 구매 · 취소 시 다시 확인 필요', async () => {
    await redeem(render()).props.onClick();
    checkbox(render()).props.onChange({ target: { checked: true } });
    const tree = render();
    assert.equal(subscribe(tree).props.disabled, false);
    await subscribe(tree).props.onClick();
    assert.deepEqual(purchases, [['monthly', 'settings_code']]);
    assert.equal(subscribe(render()).props.disabled, true);
    assert.equal(closed, 0);
  });
  await test('안드 체험 만료 화면의 쿠폰 구매는 원래 출처를 보존한다', async () => {
    const expired = () => render('ko', 'trial_expired');
    await redeem(expired()).props.onClick();
    checkbox(expired()).props.onChange({ target: { checked: true } });
    await subscribe(expired()).props.onClick();
    assert.deepEqual(purchases, [['monthly', 'trial_expired_code']]);
  });
  for (const src of ['hard_gate', 'hard_gate_all', 'hard_gate_onestock']) {
    await test(`${src} 광고 하루 이용 켜짐 · 쿠폰 결제 취소 뒤 위에 남은 안내 시트를 닫는다`, async () => {
      require('../src/lib/app/hardGateAdPass').noteAdPassSwitch(2);
      const gate = () => render('ko', src);
      await redeem(gate()).props.onClick();
      checkbox(gate()).props.onChange({ target: { checked: true } });
      await subscribe(gate()).props.onClick();
      assert.deepEqual(purchases, [['monthly', src + '_code']]);
      assert.equal(closed, 1);
    });
    await test(`${src} 광고 하루 이용 꺼짐 · 쿠폰 결제 취소 뒤 같은 안내에서 다시 확인해 재시도`, async () => {
      require('../src/lib/app/hardGateAdPass').noteAdPassSwitch(0);
      const gate = () => render('ko', src);
      await redeem(gate()).props.onClick();
      checkbox(gate()).props.onChange({ target: { checked: true } });
      await subscribe(gate()).props.onClick();
      assert.deepEqual(purchases, [['monthly', src + '_code']]);
      assert.equal(closed, 0);
      assert.equal(subscribe(gate()).props.disabled, true);
      checkbox(gate()).props.onChange({ target: { checked: true } });
      assert.equal(subscribe(gate()).props.disabled, false);
    });
  }
  for (const locale of ['ko', 'en', 'ja']) {
    for (const fallback of ['null', 'object', 'throw'] as const) {
      await test(`${locale}: 실제 URL 함수의 네이티브 실패 + 폴백 ${fallback} → 지정 안내 · 구독 비활성 · 구매 0`, async () => {
        openFails = true;
        fallbackResult = fallback === 'object' ? {} : null;
        fallbackThrows = fallback === 'throw';
        const continueBeforeOpen = subscribe(render(locale)).props.onClick;
        await redeem(render(locale)).props.onClick();
        const tree = render(locale);
        assert.deepEqual(opened, ['https://play.google.com/redeem']);
        assert.deepEqual(fallbackOpened, opened);
        assert.equal(checkbox(tree).props.disabled, true);
        assert.equal(checkbox(tree).props.checked, false);
        assert.equal(subscribe(tree).props.disabled, true);
        assert.equal(redeem(tree).props.disabled, true);
        const statuses = elements(tree).filter((el) => el.props?.role === 'status');
        assert.deepEqual(statuses.map((el) => el.props.children), [couponGuideCopy(locale).redeemUnavailable]);
        checkbox(tree).props.onChange({ target: { checked: true } });
        await continueBeforeOpen();
        await redeem(render(locale)).props.onClick();
        assert.equal(opened.length, 1, '실패한 시트는 안내로 끝낸다');
        assert.equal(subscribe(render(locale)).props.disabled, true);
        assert.equal(purchases.length, 0); assert.equal(closed, 0);
      });
    }
  }
  await test('이전 등록·체크 성공 후 다시 열기 실패: 이전 활성 구매 핸들러도 차단', async () => {
    await redeem(render()).props.onClick();
    checkbox(render()).props.onChange({ target: { checked: true } });
    const continueBeforeFailure = subscribe(render()).props.onClick;
    openFails = true;
    await redeem(render()).props.onClick();
    await continueBeforeFailure();
    assert.equal(checkbox(render()).props.checked, false);
    assert.equal(subscribe(render()).props.disabled, true);
    assert.equal(purchases.length, 0);
  });
  await test('열기 응답 10초 확인 불가 → 안내 · 구독 비활성; 뒤늦은 성공도 구매 허용 안 함', async () => {
    let release!: () => void, expire!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    openGate = () => gate;
    const schedule = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, ms: number) => {
      assert.equal(ms, 10_000); expire = fn; return 1;
    }) as any;
    try {
      const opening = redeem(render()).props.onClick();
      assert.equal(redeem(render()).props.disabled, true);
      await redeem(render()).props.onClick();
      expire(); await opening;
      assert.equal(subscribe(render()).props.disabled, true);
      assert.ok(renderToStaticMarkup(render()).includes(couponGuideCopy('ko').redeemUnavailable));
      release(); await gate; await Promise.resolve(); await Promise.resolve();
      assert.equal(subscribe(render()).props.disabled, true);
      assert.equal(checkbox(render()).props.disabled, true);
      assert.equal(opened.length, 1); assert.equal(purchases.length, 0);
    } finally { globalThis.setTimeout = schedule; release(); }
  });
  await test('ko/en/ja: 등록 → 확인 → 경고 바로 아래 단추 → 월간 구매, 중복 호출 차단', async () => {
    for (const locale of ['ko', 'en', 'ja']) {
      reset();
      await redeem(render(locale)).props.onClick();
      checkbox(render(locale)).props.onChange({ target: { checked: true } });
      const tree = render(locale), btn = subscribe(tree);
      assert.equal(btn.props.disabled, false);
      const nodes = elements(tree);
      assert.equal(nodes[nodes.findIndex((el) => 'data-coupon-subscribe' in (el.props || {})) - 1].props.children, couponGuideCopy(locale, undefined, monthlyPrice).warning);
      await Promise.all([btn.props.onClick(), btn.props.onClick()]);
      assert.deepEqual(purchases, [['monthly', 'settings_code']]);
      assert.equal(subscribe(render(locale)).props.disabled, true);
    }
  });
  await test('A·B 출처를 시트 요청에 고정하고 취소·실패 뒤 승인된 월간 구매만 한 번 집계', async () => {
    const { couponGuide } = require('../src/lib/app/couponGuide');
    for (const moment of ['a', 'b']) {
      reset();
      const events: string[] = [];
      const onPurchased = () => events.push('os_ask_' + moment + '_buy');
      assert.equal(await redeemModule.openRedeem('hard_gate_onestock', 'ko', onPurchased), 'guide');
      const req = couponGuide.getSnapshot();
      couponGuide.close(req.id);
      const draw = () => { cursor = 0; return CouponGuideSheet({ req, onClose() {} }); };
      await redeem(draw()).props.onClick();
      for (const outcome of [{ ok:false, cancelled:true }, { ok:false }, { ok:true }]) {
        purchaseOutcome = { ...outcome, isPro:false };
        checkbox(draw()).props.onChange({ target:{ checked:true } });
        const buy = subscribe(draw()).props.onClick;
        await Promise.all([buy(), buy()]);
        assert.deepEqual(events, outcome.ok ? ['os_ask_' + moment + '_buy'] : []);
      }
      assert.deepEqual(purchases, Array(3).fill(['monthly', 'hard_gate_onestock_code']));
    }
  });
  await test('새 안내 문구만 ko/en/ja에 추가', () => {
    assert.equal(couponGuideCopy('ko').redeemUnavailable, '코드 등록 화면을 열 수 없습니다 — Play 스토어 앱에서 직접 등록');
    assert.equal(couponGuideCopy('en').redeemUnavailable, 'Cannot open the code redemption screen — redeem directly in the Play Store app');
    assert.equal(couponGuideCopy('ja').redeemUnavailable, 'コード登録画面を開けません — Playストアアプリで直接登録してください');
  });
  await test('다시 등록을 열면 이전 사용자 확인 초기화', async () => {
    await redeem(render()).props.onClick();
    checkbox(render()).props.onChange({ target: { checked: true } });
    await redeem(render()).props.onClick();
    assert.equal(checkbox(render()).props.checked, false);
    assert.equal(subscribe(render()).props.disabled, true);
  });
  await test('상품 없음: 등록과 사용자 확인 후에도 구매 비활성', async () => {
    offerAvailable = false;
    await redeem(render()).props.onClick();
    checkbox(render()).props.onChange({ target: { checked: true } });
    assert.equal(subscribe(render()).props.disabled, true);
    await subscribe(render()).props.onClick();
    assert.equal(purchases.length, 0, '상품이 없으면 핸들러 직접 호출도 구매하지 않음');
  });
  await test('프리뷰도 미확인 구매 차단', async () => {
    offerAvailable = false; preview = true;
    assert.equal(subscribe(render()).props.disabled, true);
    await subscribe(render()).props.onClick();
    assert.equal(purchases.length, 0);
  });
  await test('시트를 다시 열면 등록·사용자 확인 초기화', async () => {
    await redeem(render()).props.onClick();
    checkbox(render()).props.onChange({ target: { checked: true } });
    assert.equal(subscribe(render()).props.disabled, false);
    slots = [];
    assert.equal(checkbox(render()).props.disabled, true);
    assert.equal(subscribe(render()).props.disabled, true);
  });
  await test('12/26 사람이 닫으면(✕·바깥) 닫고 «대신 7일 무료» 신호 1번 · 등록 열기만으로는 신호 없음', async () => {
    const n = dismissed, c = closed;
    await redeem(render()).props.onClick();
    assert.equal(dismissed, n);
    elements(render()).find((el: any) => el.props?.['data-coupon-close'] !== undefined).props.onClick();
    assert.equal(dismissed, n + 1); assert.equal(closed, c + 1);
    const box = elements(render()).find((el: any) => el.props?.['data-coupon-guide'] !== undefined), self = {};
    box.props.onClick({ target: {}, currentTarget: self });
    assert.equal(dismissed, n + 1, '안쪽을 누른 것은 닫기가 아니다');
    box.props.onClick({ target: self, currentTarget: self });
    assert.equal(dismissed, n + 2);
  });
  console.log(`\n✅ couponGuideSheet: ${count}건 통과`);
})().catch((error) => { console.error(error); process.exit(1); });
