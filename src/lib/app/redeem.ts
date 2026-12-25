'use client';

// ============================================================================
// 앱 안 «🎟 쿠폰 코드 입력» — 아이폰은 애플 코드 사용 시트, 안드로이드는 «앱 안 구독 결제 창» 안내 (공용, 2026-10-05 · 안드 10-06 교체)
// ----------------------------------------------------------------------------
// 부르는 곳(PRO 를 만나는 모든 지점 + 설정): 설정 › SIGNUM Pro 카드 · ProPaywall · ValueWall · 대시보드 게이트 · «내 종목» PRO 시트.
//   대표 10/5: «시그넘앱 설정 부분에 리딤코드 입력 부분을 넣어야 하는 것 아니야?» · «프로 토글 누르면 리딤 입력하는 것 있는 것처럼 — 가장 최적으로».
//
// iOS  : RevenueCat presentCodeRedemptionSheet(앱 안 시스템 시트, 이미 바이너리에 있는 플러그인 13.2.1).
//        애플 창에서 코드를 넣고 «사용»을 누르면 그 자리에서 구독이 시작된다(첫 달 무료 오퍼).
//        맞춤 코드는 «사용 URL» 또는 «앱 안»에서만 쓸 수 있다(REDEEM-CODES F1) — 앱 안 시트가 가장 확실하다.
//        실패하면(옛 바이너리·SDK 미설정) 애플 사용 URL 로 넘어간다.
// Android(2026-10-23 설계 B): 안내 시트 → ① Play 코드 등록 열기 → 사용자 확인 → ② 구독 시작 → RevenueCat 월간 패키지 구매
//        (기존 구매 경로 useProStatus().purchase → services/revenueCat.purchasePro) → 구글 결제 창에서 결제 수단 → «코드 사용» → 번호 → «구독».
//        예전엔 play.google.com/redeem 을 열었다 — 대표 실기기(10/6 00시대): «적용»만 되고 PRO 가 안 켜졌다(Play 콘솔 1/300 사용·주문 0건).
//        구글 공식: 코드를 쓴 «뒤에도» 구독을 구매해야 한다(«they still need to purchase the subscription with the code applied») ·
//        Play 맞춤 코드는 «앱 안에서만»(«Custom codes can be redeemed only from within your app») — developer.android.com/google/play/billing/promo.
//        Play 스토어에서 이미 «적용»해 둔 코드는 앱 안 구매 때 자동 적용된다(RevenueCat google-play-offers 문서 · 구글 도움말 15698521).
// 웹    : 버튼이 안 보인다(canRedeemHere). 프리뷰 확인용으로만 기기 종류에 맞는 주소를 새 탭에.
//        프리뷰 호스트에서 ?sgandroid=1 이면 안드로이드 안내 시트를 브라우저에서 그려 본다(구매는 결제 플러그인이 없어 «실패»로 끝난다).
//
// ★ 돌아오면 PRO 를 바로 보이게 (RevenueCat 문서 확인 2026-10-05):
//   · iOS 시트: SDK 가 거래 큐에서 자동으로 집어 CustomerInfo 를 갱신한다(«we'll automatically refresh CustomerInfo»).
//   · iOS «URL» 로 쓴 경우: 문서가 «앱으로 돌아오면 syncPurchases 를 부르라»고 한다(안 그러면 복원이 필요할 수 있다).
//   · Android: 구매는 앱 안에서 끝나고 결과(CustomerInfo)가 바로 온다. 앱 «밖»(Play 스토어)에서 끝난 구매는
//     lib/app/foregroundProSync.ts 가 복귀 때 syncPurchases 로 올린다(10분에 1번 · PRO 가 아닐 때만).
//   · restorePurchases 는 쓰지 않는다 — 사용자 별칭(다른 익명 ID 로 옮김) 문제가 있고, 문서도 «사용자 동작에서만» 부르라고 한다.
//   앱 복귀(@capacitor/app appStateChange · visibilitychange)에서 invalidateCustomerInfoCache → getCustomerInfo 로 새로 읽고,
//   PRO 면 공용 상태(proEntitlement.notifyProPurchased)에 바로 알린다. useProStatus 쓰는 화면은 SDK 리스너로 같이 바뀐다.
// ============================================================================

import { initRevenueCat, isProFromCustomerInfo } from '@/services/revenueCat';
import { PRO_ENTITLEMENT_ID } from '@/config/iap';
import { openExternalUrl } from '@/lib/native/capacitorBridge';
import { notifyProPurchased, isPreviewHost, previewFlag } from '@/lib/app/proEntitlement';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { announceProActivated } from '@/lib/app/ratingMoments';
import { couponGuide } from '@/lib/app/couponGuide';
import { beginPaymentSheetRequest, notifyPaymentSheetActivity } from './paymentSheetActivity';
import type { FunnelSrc } from '@/lib/app/funnelSchema';

export const APPLE_REDEEM_URL = 'https://apps.apple.com/redeem?ctx=offercodes&id=6783130444';
/** Play 코드 등록 화면 — 안드로이드 쿠폰 시트 ① · 프리뷰 웹의 새 탭 · 옛 import 경로 호환 */
export const PLAY_REDEEM_URL = 'https://play.google.com/redeem';

/** 같은 문구를 모든 지점에서 — «코드가 있으신가요?» 결의 작은 링크 + 설정 행 이름 */
export const REDEEM_COPY = {
  ko: { label: '🎟 쿠폰 코드 입력', ask: '코드가 있으신가요?' },
  en: { label: '🎟 Redeem a code', ask: 'Have a code?' },
  ja: { label: '🎟 クーポンコードを使う', ask: 'コードをお持ちですか？' },
} as const;
export function redeemCopy(locale: string) {
  return REDEEM_COPY[locale === 'ko' || locale === 'ja' ? locale : 'en'];
}

/** sheet = iOS 애플 시트 · url = iOS 애플 사용 URL · guide = 안드로이드 안내 시트(→ 앱 안 구독 결제 창) · web = 프리뷰 새 탭 */
export type RedeemPath = 'sheet' | 'url' | 'guide' | 'web';

function platformOf(): 'ios' | 'android' | 'web' {
  try {
    const cap = require('@capacitor/core').Capacitor;
    if (cap?.isNativePlatform?.()) return cap.getPlatform() === 'ios' ? 'ios' : 'android';
  } catch { /* web */ }
  // 프리뷰 호스트(*.vercel.app·localhost)에서만 켜지는 확인용 — 운영 도메인에선 previewFlag 가 항상 false
  if (previewFlag('sgandroid')) return 'android';
  return 'web';
}

/** 지금 안드로이드 앱(또는 프리뷰의 안드로이드 확인 모드)인가 — 설정 행 아래 안내 줄(«Play 스토어 → 결제 및 정기 결제 → 코드 사용»)을 고른다 */
export function redeemIsAndroid(): boolean {
  return platformOf() === 'android';
}

// 퍼널 측정 모듈은 동적 import(첫 화면 번들에 싣지 않는다). 실패해도 코드 입력과 무관.
const funnel = () => import('@/lib/app/funnel');

// ── 돌아왔을 때 PRO 새로 읽기(iOS) ───────────────────────────────────────────
const TOUCH_RETURN_MS = 5000;
const RETURN_WINDOW_MS = 30 * 60_000;   // 코드 입력을 연 뒤 30분 안의 «앱 복귀»만 본다
// wasNonPro = 코드 화면을 열기 «전» SDK 가 성공적으로 읽어 PRO 아님이었는가. 이미 PRO 였던 사람(열었다 닫음·화면 연 사이 자동 갱신)을
//   평점 «체험 시작» 순간으로 세지 않는다(관문 11111208 ①·11111224). 복원된 옛 구독은 아래 proPurchasedSince 가 거른다.
// warm = ★11/24 웜 블프 카드(lib/app/warmBf) — 원래 PRO(코드·체험)인 사람이라 «PRO 확인»이 아니라 «자동 갱신 켜짐»일 때만 code_pro 를 센다
//   warmCount = 열기 직전 «자동 갱신 꺼짐»이 확인됐나 — 아니면 웜 경로는 code_pro 를 아예 세지 않는다(관문 11240028 ①)
export const CODE_MISS_EVENT = 'signum:ios-code-miss';
/** ★12/26 안드로이드 — 코드 안내 시트를 PRO 없이 직접 닫았다. 14일 실측: 관문에서 코드 열기 15 → 계속 3 → PRO 0 인데, 닫으면 아무 말 없이 원래 화면이었다.
 *  아이폰과 같은 길로 알린다: 열린 체험 화면이 있을 때만(early = 새 시트는 띄우지 않고, 못 띄운 까닭도 세지 않는다) 자격·가격·PRO 를 다시 확인해 한 줄을 보인다. */
export function announceGuideDismissed(): void {
  if (typeof document === 'undefined') return;
  const detail = { path: window.location.pathname, at: Date.now(), early: true };
  setTimeout(() => document.dispatchEvent(new CustomEvent(CODE_MISS_EVENT, { detail })), 0);   // 안내 시트가 걷힌 뒤
}
type RedeemReturn = { codeEntry?: boolean; fromPath?: string; path: 'sheet' | 'url'; at: number; src?: FunnelSrc; wasNonPro: boolean; warm?: boolean; warmCount?: boolean; purchaseOnly?: boolean; onPurchased?: () => void };
let pending: RedeemReturn | null = null;

/** 코드 화면을 열기 직전 — SDK 가 «성공적으로» 읽어 PRO 아님일 때만 true(못 읽으면 false). 열기를 오래 막지 않게 1.5초 상한. */
export async function confirmedNonProNow(sdkPro?: () => Promise<boolean | null>, capMs = 1500): Promise<boolean> {
  const read = sdkPro ?? (async () => {
    if (!(await initRevenueCat())) return null;
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    const { customerInfo } = await Purchases.getCustomerInfo();
    return isProFromCustomerInfo(customerInfo);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const capped = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), capMs); });
    return (await Promise.race([read(), capped])) === false;
  } catch { return false; } finally { if (timer) clearTimeout(timer); }
}

/**
 * 평점 «좋은 순간»(11/11) 판정 — 코드 사용으로 «새로» 생긴 PRO 인가.
 *   (열기 전 PRO 아님 확인 wasNonPro 와 함께) PRO 권한의 최근 구매 시각(latestPurchaseDate = 체험 시작·구매)이 코드 화면을 연 시각(since) 이후일 때만 true.
 *   이미 PRO 였던 사람이 열었다 닫은 경우·복귀 동기화가 기존 구독을 «복원»한 경우는 옛 시각이라 false(관문 11111208 ①·11111214 ①·11111218).
 *   오차 허용 없음(관문 11111221) — 기기 시계가 빠르면 진짜 코드 사용을 놓칠 수 있으나, 잘못 묻는 쪽보다 낫다. 시각을 못 읽으면 false.
 */
export function proPurchasedSince(info: unknown, since: number): boolean {
  try {
    const ent = (info as { entitlements?: { active?: Record<string, { latestPurchaseDateMillis?: number; latestPurchaseDate?: string } | undefined> } } | null)
      ?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
    if (!ent) return false;
    const ms = typeof ent.latestPurchaseDateMillis === 'number' && ent.latestPurchaseDateMillis > 0
      ? ent.latestPurchaseDateMillis
      : Date.parse(ent.latestPurchaseDate ?? '');
    return Number.isFinite(ms) && ms >= since;
  } catch { return false; }
}

async function codeStartedProSince(since: number): Promise<boolean> {
  try {
    if (!(await initRevenueCat())) return false;
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    await Purchases.invalidateCustomerInfoCache();
    const { customerInfo } = await Purchases.getCustomerInfo();
    return proPurchasedSince(customerInfo, since);
  } catch { return false; }
}
let listening = false;
let refreshing = false;
// 결과 확인(최대 11초) 중에 다른 번호를 시도하고 돌아온 복귀 — 버리지 않고 확인이 끝나면 이어서 본다(12/22)
let returnedDuring: RedeemReturn | null = null;

/** ★11/23 코드 입력 창을 열고 돌아올 때까지(30분 상한)·돌아와 PRO 재조회 중인가 — 하루 첫 페이월(daily_open)이 이 사이엔 뜨지 않게 읽는다(동작 변화 없음) */
export function redeemReturnActive(now = Date.now()): boolean {
  return refreshing || codeEntryOpen(now);
}
/** 코드 창을 열고 아직 돌아오지 않은 시도가 있나 — 돌아온 시도의 PRO 재조회 중(refreshing)은 넣지 않는다 */
export function codeEntryOpen(now = Date.now()): boolean {
  return !!pending && !pending.purchaseOnly && now - pending.at <= RETURN_WINDOW_MS;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 코드·구매 뒤 PRO 확인 — 순서는 위 머리말 그대로(시험용으로 단계를 주입할 수 있게 deps 를 받는다).
 *   ① 캐시 무효화 → getCustomerInfo ② (iOS URL 경로) syncPurchases → 다시 ③ 3초·8초 뒤 다시
 *   안드로이드 안내 시트도 «결제는 됐는데 권한이 아직»(noent)일 때 'sheet' 순서로 다시 읽는다(lib/app/couponGuide.ts).
 */
export async function refreshProAfterRedeem(path: 'sheet' | 'url', deps?: {
  check: () => Promise<boolean>;
  sync: () => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  /** «1년 PRO 이용권(자동 갱신 없음)» — 서버가 RC 기록을 보고 «구매 + 365일» PRO 를 붙인다(lib/promoYear/core). 다시 읽기 직전마다 1번. */
  claim?: () => Promise<void>;
}, withPromoClaim = false, onProInfo?: (info: unknown) => void, onEarlyMiss?: () => void): Promise<boolean> {
  let d = deps;
  if (!d) {
    if (!(await initRevenueCat())) return false;
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    d = {
      check: async () => {
        try { await Purchases.invalidateCustomerInfoCache(); } catch { /* 없어도 다음 줄은 돈다 */ }
        try {
          const askedAt = Date.now();
          const { customerInfo } = await Purchases.getCustomerInfo();
          const pro = isProFromCustomerInfo(customerInfo);
          // ★11/16 스토어 응답을 이 조회의 시작 시각으로 공유 신호에(useProStatus 와 같은 규칙 — 가장 최신 응답이 이긴다).
          //   PRO → 대가 렌즈·게이트 즉시 열림 · 무료(만료·회수) → 즉시 반영. 조회 실패는 기록하지 않는다(PRO 보호)
          if (pro) storeProSignal.mark(askedAt); else storeProSignal.revoke(askedAt);
          if (pro) onProInfo?.(customerInfo);
          return pro;
        } catch { return false; }
      },
      sync: async () => { try { await Purchases.syncPurchases(); } catch { /* 무해 */ } },
      // 코드 화면에서 돌아온 경우만(onAppActive) — 결제 지연 재조회(useProStatus·안드 안내 시트)는 서버를 부르지 않는다
      claim: withPromoClaim ? () => claimPromoYear(async () => (await Purchases.getAppUserID()).appUserID) : undefined,
    };
  }
  const wait = d.wait ?? sleep;
  if (await d.check()) return true;
  if (path === 'url') {
    await d.sync();
    if (await d.check()) return true;
  }
  if (d.claim) { await d.claim(); if (await d.check()) return true; }
  for (const ms of [3000, 8000]) {
    await wait(ms);
    if (d.claim) await d.claim();
    if (await d.check()) return true;
    if (ms === 3000) onEarlyMiss?.();
  }
  return false;
}

/**
 * «1년 PRO 이용권(자동 갱신 없음 · com.signumhq.app.pro.year.promo)» 코드 사용 직후 — 서버에 «내 RC 기록을 보고 붙여 달라»(POST /api/app/promo-year).
 *   서버는 RC 기록에 그 상품 구매가 있을 때만 «구매 + 365일» 프로모셔널 PRO 를 붙인다(다른 코드·취소면 아무 일 없음). 실패해도 무해(웹훅이 같은 일을 한다).
 */
export async function claimPromoYear(appUserId: () => Promise<string | null | undefined>, fetchImpl: typeof fetch = fetch, timeoutMs = 6000): Promise<void> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : undefined;
  try {
    const uid = await appUserId();
    if (!uid) return;
    await fetchImpl('/api/app/promo-year', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ rcAppUserId: uid }), signal: ctrl?.signal,
    });
  } catch { /* 무해 */ } finally { if (timer) clearTimeout(timer); }
}

function onAppActive(byTouch = false) {
  const p = pending;
  if (refreshing) { returnedDuring = p; return; }   // 복귀 신호는 겹쳐 온다 — 어느 시도의 복귀인지까지 기억한다
  if (!p) return;
  if (Date.now() - p.at > RETURN_WINDOW_MS) { pending = null; return; }
  const purchaseOnly = p.purchaseOnly === true;
  // 마지막 재조회에도 미반영이면 다음 복귀에서 구매 시각만 확인한다(프로모션 재청구 없음).
  if (p.wasNonPro && p.onPurchased) p.purchaseOnly = true;
  else pending = null;
  refreshing = true;
  notifyPaymentSheetActivity();
  let freshPurchase = false;
  let codeMiss = false;
  const codeReturn = !!p.codeEntry && !p.warm && !purchaseOnly;
  if (codeReturn) void funnel().then(m => m.trackFunnel('fr_judge', { src: byTouch ? 'cm_touch' : 'cm_back' })).catch(() => {});
  const miss = (early: boolean) => {
    if (!pending || pending === p) document.dispatchEvent(new CustomEvent(CODE_MISS_EVENT, { detail: { path: p.fromPath, at: p.at, early } }));
  };
  // 이미 열린 결제 화면에는 3초 재조회 뒤 먼저 알린다(12/25) — 마지막 확인(11초+)까지 기다리면 화면을 떠난 뒤라 안내가 뜨지 못했다.
  //   그 뒤 PRO 가 확인되면 기존 거두기(CODE_MISS_INLINE_CLEAR_EVENT)가 바로 지운다.
  const confirmation = purchaseOnly ? codeStartedProSince(p.at)
    : refreshProAfterRedeem(p.path, undefined, true, info => { freshPurchase = proPurchasedSince(info, p.at); },
      codeReturn && p.wasNonPro ? () => miss(true) : undefined);
  void confirmation
    .then((pro) => {
      if (codeReturn && (!pending || pending === p)) {
        if (pro) void funnel().then(m => m.trackFunnel('fr_judge', { src: 'cm_pro' })).catch(() => {});
        else if (p.wasNonPro) codeMiss = true;
        // 열기 직전 권한 조회가 실패해 «원래 무료였나»를 모르면 제안하지 않는다 — 대신 미노출 사유로 센다(관문 12080941 ④)
        else void funnel().then(m => m.trackFunnel('fr_judge', { src: 'cm_unknown' })).catch(() => {});
      }
      if (!pro) return;
      if (pending === p) pending = null;
      notifyProPurchased(true);
      if (p.wasNonPro && (purchaseOnly || freshPurchase)) {
        announceProActivated();
        p.onPurchased?.();
      }
      if (p.warm && !p.warmCount) return;
      if (p.warm) { void warmRenewConfirmed().then((ok) => { if (ok) void funnel().then((m) => m.trackFunnel('code_pro', { src: p.src })).catch(() => {}); }).catch(() => {}); return; }
      void funnel().then((m) => m.trackFunnel('code_pro', { src: p.src })).catch(() => {});
    })
    .catch(() => {
      // 복귀 재조회 자체가 실패(RevenueCat 초기화 거절 등) — 제안 없이 미노출 사유로 센다(관문 12080958 ④)
      if (codeReturn) void funnel().then(m => m.trackFunnel('fr_judge', { src: 'cm_unknown' })).catch(() => {});
    })
    .finally(() => {
      refreshing = false;
      if (codeMiss) miss(false);
      notifyPaymentSheetActivity();
      const again = !!pending && pending !== p && returnedDuring === pending;
      returnedDuring = null;
      if (again) onAppActive();
    });
}

/** ★11/24 웜 카드에서 돌아온 뒤 — 캐시를 비운 새 읽기로 «자동 갱신 켜짐»을 0·3·8초에 확인(애플 → RC 반영 지연). 못 읽으면 false */
async function warmRenewConfirmed(): Promise<boolean> {
  try {
    if (!(await initRevenueCat())) return false;
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    const { warmConverted, WARM_BF_CONFIRM_WAITS } = await import('@/lib/app/warmBf');
    for (const ms of WARM_BF_CONFIRM_WAITS) {
      if (ms) await sleep(ms);
      try { await Purchases.invalidateCustomerInfoCache(); } catch { /* 없어도 읽는다 */ }
      try {
        const { customerInfo } = await Purchases.getCustomerInfo();
        if (warmConverted(customerInfo as unknown as Parameters<typeof warmConverted>[0])) return true;
      } catch { /* 다음 회차 */ }
    }
  } catch { /* 모름 = 안 셈 */ }
  return false;
}

function armReturn(request: Omit<RedeemReturn, 'at'>) {
  pending = { ...request, at: Date.now() };
  notifyPaymentSheetActivity();
  if (listening || typeof window === 'undefined') return;
  listening = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onAppActive(); });
  // 네이티브 리스너 등록이 실패해도 앱 셸의 복귀 이벤트로 재조회를 시작한다(관문 12080958 ②) — onAppActive 는 중복 호출에 안전(refreshing)
  document.addEventListener('app:resume', () => onAppActive());
  // 애플 코드 창은 앱 «안» 시트라 닫혀도 복귀 신호가 오지 않을 수 있다 — 시트가 떠 있으면 우리 화면은 만질 수 없으므로 첫 터치를 복귀로 본다(12/25).
  //   시트가 뜨기 전의 터치를 복귀로 착각하지 않게 연 뒤 5초부터만.
  document.addEventListener('pointerdown', () => {
    if (pending?.codeEntry && pending.path === 'sheet' && codeEntryOpen() && Date.now() - pending.at >= TOUCH_RETURN_MS) onAppActive(true);
  }, true);
  void import('@capacitor/app')
    .then(({ App }) => App.addListener('appStateChange', (s: { isActive: boolean }) => { if (s?.isActive) onAppActive(); }))
    .catch(() => { /* 웹·플러그인 없음 — visibilitychange 만 */ });
}

/**
 * 코드 입력 열기. src = 누른 자리(퍼널 측정 — 설정·페이월·가치 벽·게이트·«내 종목» 시트), locale = 안내 시트 언어(없으면 화면 경로의 언어).
 * 어떤 경로로 열었는지 돌려준다.
 */
export async function openRedeem(src?: FunnelSrc, locale?: string, onPurchased?: () => void): Promise<RedeemPath> {
  void funnel().then((m) => m.trackFunnel('code_open', { src })).catch(() => {});
  const p = platformOf();
  if (p === 'ios') return whileOpeningRedeem(() => openIosRedeem(src, onPurchased));
  if (p === 'android') {
    // 안내 시트 → ① 등록 열기·사용자 확인 → ② 구독 시작. 구매·계측·PRO 갱신은 시트가 맡는다(components/app/CouponGuideSheet).
    couponGuide.open({ src, locale, onPurchased });
    return 'guide';
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  window.open(/iPhone|iPad|iPod/i.test(ua) ? APPLE_REDEEM_URL : PLAY_REDEEM_URL, '_blank', 'noopener');
  return 'web';
}

async function whileOpeningRedeem<T>(open: () => Promise<T>): Promise<T> {
  const finish = beginPaymentSheetRequest();
  try { return await open(); } finally { finish(); }
}

async function openIosRedeem(src?: FunnelSrc, onPurchased?: () => void): Promise<RedeemPath> {
  let wasNonPro = false;
  // 누른 화면 — 열기 전 권한 조회(최대 1.5초) 사이에 다른 화면으로 가도 «누른 곳»으로 기억한다(관문 12080958 ③)
  const fromPath = window.location.pathname;
  try {
    if (await initRevenueCat()) {
      const { Purchases } = await import('@revenuecat/purchases-capacitor');
      wasNonPro = await confirmedNonProNow();
      armReturn({ path: 'sheet', src, wasNonPro, onPurchased, codeEntry: true, fromPath });
      await Purchases.presentCodeRedemptionSheet();
      return 'sheet';
    }
  } catch { /* 플러그인에 메서드가 없는 빌드 — URL 로 */ }
  armReturn({ path: 'url', src, wasNonPro, onPurchased, codeEntry: true, fromPath });
  void openExternalUrl(APPLE_REDEEM_URL);
  return 'url';
}

/**
 * ★11/21 «다시 시작» 할인 코드 푸시 탭(lib/push/comebackPush) — 코드를 미리 채운 애플 적용 주소를 연다(아이폰만).
 *   코드는 푸시 데이터(c)에서 받되 형식 검사만 통과하면 애플 적용 주소(고정 앞부분)에만 넣는다 — 서버가 준 주소는 받지 않는다. 돌아오면 URL 경로와 같은 PRO 재확인(armReturn('url')).
 */
export async function openComebackRedeem(code: unknown, src?: FunnelSrc): Promise<boolean> {
  return whileOpeningRedeem(() => presentComebackRedeem(code, src));
}

async function presentComebackRedeem(code: unknown, src?: FunnelSrc): Promise<boolean> {
  if (platformOf() !== 'ios') return false;
  const { comebackRedeemUrl } = await import('@/lib/app/comebackOffer');
  const url = comebackRedeemUrl(code);
  if (!url) return false;
  void funnel().then((m) => m.trackFunnel('code_open', { src })).catch(() => {});
  let wasNonPro = false;
  try { if (await initRevenueCat()) wasNonPro = await confirmedNonProNow(); } catch { /* 확인 못 해도 연다 */ }
  armReturn({ path: 'url', src, wasNonPro });
  void openExternalUrl(url);
  return true;
}

/** 코드 입력 버튼을 보일 수 있는 곳인가(네이티브 — 웹에선 코드를 쓸 곳이 없다) */
export function canRedeemHere(): boolean {
  return platformOf() !== 'web';
}

/** 화면 확인용 — 네이티브이거나 프리뷰 호스트(*.vercel.app·localhost)면 보인다. 운영 웹(signumhq.com)에서는 절대 안 보인다. */
export function showRedeemEntry(): boolean {
  return canRedeemHere() || isPreviewHost();
}

/**
 * ★11/22 블랙프라이데이 할인 코드(연간 첫 1년 50% · 월간 첫 3개월 50%) — 코드를 미리 채운 애플 적용 주소를 연다(lib/app/blackFriday).
 *   아이폰 앱만. 프리뷰 호스트(?sgbf=1 확인 모드)는 새 탭으로 주소만 연다. 돌아오면 URL 경로와 같은 PRO 재확인(armReturn('url') → syncPurchases·다시 읽기).
 */
export async function openBlackFridayRedeem(plan: 'annual' | 'monthly', src?: FunnelSrc): Promise<boolean> {
  return whileOpeningRedeem(() => presentBlackFridayRedeem(plan, src));
}

async function presentBlackFridayRedeem(plan: 'annual' | 'monthly', src?: FunnelSrc): Promise<boolean> {
  const { bfRedeemUrl } = await import('@/lib/app/blackFriday');
  const url = bfRedeemUrl(plan);
  if (!url) return false;
  void funnel().then((m) => m.trackFunnel('code_open', { src })).catch(() => {});
  if (platformOf() !== 'ios') {
    if (isPreviewHost()) { window.open(url, '_blank', 'noopener'); return true; }
    return false;
  }
  let wasNonPro = false;
  // ★11/26 이미 PRO(체험·코드 체험)인데 자동 갱신이 꺼져 있던 사람은 돌아와 «PRO 확인»만으론 전환이 아니다(원래 PRO) — 웜 카드와 같이
  //   «자동 갱신 켜짐»일 때만 code_pro 를 센다. 11/25 bf_sm code_pro 1 은 이 구분이 없던 때라 체험 중이던 사람의 «PRO 확인»일 수 있다. 두 읽기는 동시에(각 1.5초 상한)
  let renewOff = false;
  try {
    if (await initRevenueCat()) [wasNonPro, renewOff] = await Promise.all([confirmedNonProNow(), warmRenewOffNow().catch(() => false)]);
  } catch { /* 확인 못 해도 연다 */ }
  if (!wasNonPro && renewOff) armReturn({ path: 'url', src, wasNonPro: false, warm: true, warmCount: true });
  else armReturn({ path: 'url', src, wasNonPro });
  void openExternalUrl(url);
  return true;
}

/**
 * ★11/24 웜 블프 카드(lib/app/warmBf — 코드·체험 PRO 중 자동 갱신 꺼진 사람) — 블프 코드를 채운 애플 적용 주소를 연다(아이폰만, 프리뷰는 새 탭).
 *   openBlackFridayRedeem 과 같은 주소·같은 복귀 재조회. 다른 점은 성공 계측뿐: 돌아온 뒤 «자동 갱신 켜짐»일 때만 code_pro(src).
 */
export async function openWarmBfRedeem(plan: 'annual' | 'monthly', src?: FunnelSrc): Promise<boolean> {
  return whileOpeningRedeem(() => presentWarmBfRedeem(plan, src));
}

async function presentWarmBfRedeem(plan: 'annual' | 'monthly', src?: FunnelSrc): Promise<boolean> {
  const { bfRedeemUrl } = await import('@/lib/app/blackFriday');
  const url = bfRedeemUrl(plan);
  if (!url) return false;
  void funnel().then((m) => m.trackFunnel('code_open', { src })).catch(() => {});
  if (platformOf() !== 'ios') {
    if (isPreviewHost()) { window.open(url, '_blank', 'noopener'); return true; }
    return false;
  }
  // 열기 직전 «자동 갱신 꺼짐»이 새 읽기로 확인된 경우만 전환을 센다 — 이미 켠 사람이 열었다 닫은 것을 전환으로 세지 않게(관문 11240021 ③)
  let wasOff = false;
  try { wasOff = await warmRenewOffNow(); } catch { wasOff = false; }
  // 기다리는 사이 블프 기간이 끝났으면 만료된 코드 창을 열지 않는다(관문 11240041 ①)
  const { bfLive } = await import('@/lib/app/blackFriday');
  if (!bfLive(Date.now())) return false;
  armReturn({ path: 'url', src, wasNonPro: false, warm: true, warmCount: wasOff });
  void openExternalUrl(url);
  return true;
}

/** 열기 직전 PRO 권한이 활성 + 자동 갱신 꺼짐인가(캐시를 비운 새 읽기 · 1.5초 상한) — 모르면 false */
async function warmRenewOffNow(capMs = 1500): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = (async () => {
      if (!(await initRevenueCat())) return false;
      const { Purchases } = await import('@revenuecat/purchases-capacitor');
      await Purchases.invalidateCustomerInfoCache();
      const { customerInfo } = await Purchases.getCustomerInfo();
      const ent = (customerInfo as unknown as { entitlements?: { active?: Record<string, { isActive?: boolean; willRenew?: boolean } | undefined> } })?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
      return !!ent && ent.isActive === true && ent.willRenew === false;
    })();
    const capped = new Promise<false>((r) => { timer = setTimeout(() => r(false), capMs); });
    return await Promise.race([read, capped]);
  } catch { return false; } finally { if (timer) clearTimeout(timer); }
}
