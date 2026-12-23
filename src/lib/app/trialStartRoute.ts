import type { TRIAL_DROPS, TRIAL_ROUTES } from './funnelSchema';
import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import { PRO_ENTITLEMENT_ID } from '@/config/iap';

export const WATCHLIST_PATH = /\/app-view\/watchlist\/?$/;

/** Play의 상품:기본요금제와 두 필드 표기를 모두 받되, 서로 모순된 요금제는 거부한다. */
export function sameTrialProduct(product: string, pro: {
  store: string; productIdentifier: string; productPlanIdentifier?: string | null;
}, strict = false): boolean {
  if (!product || !pro.productIdentifier) return false;
  if (pro.store !== 'PLAY_STORE' || !pro.productPlanIdentifier) return product === pro.productIdentifier;
  const [id, suffix, extra] = pro.productIdentifier.split(':');
  if (!id || extra !== undefined || (suffix !== undefined && suffix !== pro.productPlanIdentifier)) return false;
  // 이동(strict)은 기본 요금제를 밝힌 패키지만 일치로 본다 — 접미사 없는 패키지는 다른 요금제와 구분할 수 없다(관문 12171343 ①).
  // 계측은 예전처럼 상품 ID만으로도 센다.
  if (strict) return product === `${id}:${pro.productPlanIdentifier}`;
  return product === pro.productIdentifier || product === `${id}:${pro.productPlanIdentifier}`;
}

/** 가족 공유가 아닌 본인 구매인가 — ownershipType 은 iOS 값이라(RevenueCat 문서) Play 구독은 UNKNOWN 으로 올 수 있다. iOS 는 PURCHASED 만. */
export function isOwnStorePurchase(pro: { store: string; ownershipType: string }): boolean {
  if (pro.store === 'PLAY_STORE') return pro.ownershipType !== 'FAMILY_SHARED';
  return pro.store === 'APP_STORE' && pro.ownershipType === 'PURCHASED';
}

// 구매 후 권한 읽기(6초)·시트 정리(3초)·라우터 반영까지 기다리되 구매를 막지 않는다.
// 이동 자격과 독립적으로 스토어가 확인한 체험을 센다. 원래 내 종목인 경우는 이동에서 분리한다.
const ROUTE_WINDOW_MS = 12_000;
const LAST_TRIAL = 'signumhq.trialStartRoute.v1';
const LAST_DROP = 'signumhq.trialStartDrop.v1';
const claimed = new Map<string, string>();
function claimOnce(key: string, marker: string): boolean {
  if (claimed.get(key) === marker) return false;
  try {
    if (window.localStorage.getItem(key) === marker) return false;
    window.localStorage.setItem(key, marker);
  } catch { /* 저장소를 쓸 수 없으면 이번 실행에서만 중복 방지 */ }
  claimed.set(key, marker);
  return true;
}
const beacon = (stage: 'trial_start_route' | 'trial_start_drop', src: typeof TRIAL_ROUTES[number] | typeof TRIAL_DROPS[number]) => {
  void import('./funnelBeacon').then(m => m.trackFunnel(stage, { src })).catch(() => {});
};

export function observeTrialRoute(info: CustomerInfo, product: string, started: number) {
  const pro = info?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
  if (!pro?.isActive || pro.periodType !== 'TRIAL') return;
  const latest = Date.parse(pro.latestPurchaseDate);
  const original = Date.parse(pro.originalPurchaseDate);
  const marker = `${pro.store}:${original}`;
  // 체험인데 세지 않은 까닭은 닫힌 값 하나로만 남긴다(권한 원문은 싣지 않는다).
  const drop: typeof TRIAL_DROPS[number] | null =
    pro.store !== 'PLAY_STORE' && pro.store !== 'APP_STORE' ? 'tsd_store'
      : !isOwnStorePurchase(pro) ? (pro.ownershipType === 'FAMILY_SHARED' ? 'tsd_own_shared' : 'tsd_own_unknown')
      : pro.isSandbox ? 'tsd_sandbox'
      : !sameTrialProduct(product, pro) ? 'tsd_product'
      : !Number.isFinite(original) || !(latest >= started - 60_000 && latest <= Date.now() + 60_000) ? 'tsd_time' : null;
  if (drop) {
    if (claimOnce(LAST_DROP, marker)) beacon('trial_start_drop', drop);
    return;
  }
  if (!claimOnce(LAST_TRIAL, marker)) return;
  if (pro.ownershipType !== 'PURCHASED') beacon('trial_start_drop', 'tsd_pass_unknown'); // 실제 Play 응답 값 확인용
  const onList = () => WATCHLIST_PATH.test(window.location.pathname);
  const send = (src: typeof TRIAL_ROUTES[number]) => beacon('trial_start_route', src);
  if (onList()) { send('trial_already'); return; }
  const until = Date.now() + ROUTE_WINDOW_MS;
  const finish = () => {
    window.clearInterval(timer);
    window.removeEventListener('pagehide', finish);
    send(onList() ? 'trial_watchlist' : 'trial_other');
  };
  const timer = window.setInterval(() => {
    if (onList() || Date.now() >= until) finish();
  }, 250);
  window.addEventListener('pagehide', finish, { once: true });
}
