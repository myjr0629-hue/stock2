import type { TRIAL_ROUTES } from './funnelSchema';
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

// 구매 후 권한 읽기(6초)·시트 정리(3초)·라우터 반영까지 기다리되 구매를 막지 않는다.
// 이동 자격과 독립적으로 스토어가 확인한 체험을 센다. 원래 내 종목인 경우는 이동에서 분리한다.
const ROUTE_WINDOW_MS = 12_000;
const LAST_TRIAL = 'signumhq.trialStartRoute.v1';
let lastTrial: string | undefined;

export function observeTrialRoute(info: CustomerInfo, product: string, started: number) {
  const pro = info?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
  if (!pro?.isActive || pro.periodType !== 'TRIAL' || pro.ownershipType !== 'PURCHASED' || pro.isSandbox ||
      (pro.store !== 'PLAY_STORE' && pro.store !== 'APP_STORE') || !sameTrialProduct(product, pro)) return;
  const latest = Date.parse(pro.latestPurchaseDate);
  const original = Date.parse(pro.originalPurchaseDate);
  if (!Number.isFinite(original) || !(latest >= started - 60_000 && latest <= Date.now() + 60_000)) return;
  const marker = `${pro.store}:${original}`;
  if (lastTrial === marker) return;
  try {
    if (window.localStorage.getItem(LAST_TRIAL) === marker) return;
    window.localStorage.setItem(LAST_TRIAL, marker);
  } catch { /* 저장소를 쓸 수 없으면 이번 실행에서만 중복 방지 */ }
  lastTrial = marker;
  const onList = () => WATCHLIST_PATH.test(window.location.pathname);
  const send = (src: typeof TRIAL_ROUTES[number]) => {
    void import('./funnelBeacon').then(m => m.trackFunnel('trial_start_route', { src })).catch(() => {});
  };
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
