// ============================================================================
// useProStatus — reactive Pro / ad-free entitlement state (SIGNUM HQ)
// ----------------------------------------------------------------------------
// While IAP_LIVE is false this hook is inert: isPro stays false, no SDK calls,
// no listeners — safe to consume anywhere (web or native) with zero effect.
// Once live, it reflects RevenueCat CustomerInfo and updates in real time via
// the customer-info listener (e.g. after a purchase or restore).
// ============================================================================

'use client';

import { isHardGateSource } from '@/lib/app/hardGateAdPass';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { IAP_LIVE, type PlanId } from '@/config/iap';
import { shellPlatform } from '@/lib/app/legalOneTap';
import type { FunnelSrc, PlayNoticeArm, PurchaseDetail } from '@/lib/app/funnelSchema';
import { announceProActivated } from '@/lib/app/ratingMoments';
// ★11/16 밤 — 결제 SDK 가 PRO 를 알리는 «그 순간» 모든 게이트에 공유(게이트의 진행 중 스토어 조회가 옛 무료 결과를 돌려줘도 페이월 금지)
import { storeProSignal } from '@/lib/app/gatePaywall';
import { notifyProPurchased } from '@/lib/app/proEntitlement';

// 퍼널 측정 모듈은 첫 화면 번들에 싣지 않는다(동적 import — 첫 호출 뒤엔 캐시). 실패해도 결제 흐름과 무관.
const funnel = () => import('@/lib/app/funnel');
import {
  initRevenueCat,
  isStoreFlowActive,
  subscribeStoreFlow,
  isProFromCustomerInfo,
  purchasePro,
  restorePro,
  getProOffers,
  rawProOffers,
  withTrials,
  purchaseExpiredOffer,
  type ExpiredOffer,
  type PurchaseOutcome,
  type PlanOffer,
} from '@/services/revenueCat';

export function useProStatus(screenLocale?: string, shownOffers?: readonly PlanOffer[], reuseShownOffers = false) {
  const locale = screenLocale === 'ko' || screenLocale === 'ja' ? screenLocale : 'en';
  const [isPro, setIsPro] = useState(false);
  const storeFlowActive = useSyncExternalStore(subscribeStoreFlow, isStoreFlowActive, () => false);
  const purchasePending = useSyncExternalStore(proPurchaseState.subscribe, proPurchaseState.getSnapshot, () => false);
  /**
   * «여기서 실제로 구매가 되는가».
   *
   * IAP_LIVE 만으로는 부족하다 — 앱과 웹이 **같은 URL** 이라 플래그를 켜면
   * 브라우저 방문자에게도 업그레이드 버튼이 뜬다. 결제 플러그인은 네이티브
   * 전용이므로 그 버튼은 «가격 없음 · 비활성»으로 끝난다. 살릴 수 없는 버튼은
   * 아예 보이지 않는 편이 낫다.
   */
  const [iapAvailable, setIapAvailable] = useState(false);
  const [ready, setReady] = useState(!IAP_LIVE);
  /** 페이월에 그릴 플랜들. 가격 문자열은 «스토어가 준 현지화 값»이다 —
      우리가 "$9.99" 를 하드코딩하면 통화·세금이 다른 나라에서 거짓말이 되고,
      스토어 심사(가격 표시 의무)에서도 걸린다. */
  const [offers, setOffers] = useState<PlanOffer[]>([]);
  /** ★11/16 체험 자격(trialDays) 확인이 끝났다 — 첫 실행 체험 페이월이 이것을 기다린다(그 전엔 «체험 없음»으로 단정하지 않는다) */
  const [trialsReady, setTrialsReady] = useState(!IAP_LIVE);
  // day0은 표시 직전에 재확인한 체험 상품을 쓴다. 권한 조회·리스너는 유지한다.
  const [prepared] = useState(() => reuseShownOffers && shownOffers?.length ? [...shownOffers] : null);

  useEffect(() => {
    if (!IAP_LIVE) return;
    let alive = true;
    (async () => {
      const { Capacitor } = await import('@capacitor/core');
      if (alive) setIapAvailable(Capacitor.isNativePlatform());
    })().catch(() => { });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!IAP_LIVE) return;

    let cancelled = false;
    let listenerId: string | null = null;

    // at = 이 응답을 낸 조회의 시작 시각(리스너 알림 = 지금). 이 훅의 동작은 그대로 두고, 응답을 게이트 공유 신호에 «기록만» 한다
    //   (게이트는 가장 최신 응답을 따른다 — lib/app/gatePaywall storeProSignal).
    const apply = (info: unknown, at: number = Date.now()) => {
      if (cancelled) return;
      const pro = isProFromCustomerInfo(info as Parameters<typeof isProFromCustomerInfo>[0]);
      if (pro) proPurchaseState.confirm();
      if (pro) storeProSignal.mark(at); else storeProSignal.revoke(at);
      setIsPro(pro);
    };

    (async () => {
      const ok = await initRevenueCat().catch(() => false);
      if (cancelled || !ok) {
        if (!cancelled) setReady(true);
        return;
      }
      const { Purchases } = await import('@revenuecat/purchases-capacitor');
      try {
        const askedAt = Date.now();
        const { customerInfo } = await Purchases.getCustomerInfo();
        apply(customerInfo, askedAt);
      } catch {
        // leave isPro false
      }
      if (prepared) {
        if (!cancelled) { setOffers(prepared); setReady(true); setTrialsReady(true); }
      } else {
        let raw: PlanOffer[] = [];
        try {
          raw = await rawProOffers();
          if (!cancelled) setOffers(raw);
        } catch {
          // 오퍼링을 못 받으면 페이월이 «구매 불가» 상태로 그려진다 (가격 거짓말 금지)
        }
        if (!cancelled) setReady(true);
        // ★11/16 체험 자격은 ready 뒤에 붙인다(iOS 자격 조회 최대 3초가 PRO·광고 상태 확정을 늦추지 않게 — 관문 11161258)
        void Promise.resolve().then(() => withTrials(raw))
          .then((list) => { if (!cancelled && list.length && list.some((o) => o.trialDays)) setOffers((cur) => (cur === raw ? list : cur)); })
          .catch(() => {})
          .finally(() => { if (!cancelled) setTrialsReady(true); });
      }
      if (cancelled) return;
      const id = await Purchases.addCustomerInfoUpdateListener((info) => apply(info));
      if (cancelled) await Purchases.removeCustomerInfoUpdateListener({ listenerToRemove: id });
      else listenerId = id;
    })().catch(() => { if (!cancelled) setReady(true); });

    return () => {
      cancelled = true;
      if (listenerId) {
        import('@revenuecat/purchases-capacitor')
          .then(({ Purchases }) =>
            Purchases.removeCustomerInfoUpdateListener({ listenerToRemove: listenerId as string }),
          )
          .catch(() => {});
      }
    };
  }, [prepared]);

  // src = 이 결제·복원을 부른 화면(퍼널 측정용). 없으면 가장 최근에 연 페이월·시트(funnel.ts noteFunnelSrc).
  //   결과는 여기 «한 곳»에서 센다 — 호출부가 4곳(페이월·가치 벽·«내 종목» 시트·설정)이라 빠지는 곳이 없게.
  // 퍼널 모듈을 첫 화면 뒤에 미리 받아 둔다 — 평가되는 순간 «내 종목» 시트 이벤트 전송기가 꽂힌다(시트는 사용자가 연다)
  useEffect(() => { void funnel().catch(() => {}); }, []);

  // 구매·복원 응답으로 이미 확인한 권한은 SDK 변경 알림이 늦어도 기능 화면에 바로 반영한다.
  const confirmStorePro = useCallback((result: PurchaseOutcome) => {
    if (!result.ok || !result.isPro) return;
    proPurchaseState.confirm();
    setIsPro(true);
    storeProSignal.mark();
    notifyProPurchased(true);
  }, []);

  const purchase = useCallback(async (plan: PlanId = 'monthly', src?: FunnelSrc, pkg?: PlanOffer['pkg'], arm?: PlayNoticeArm): Promise<PurchaseOutcome> => {
    // ★11/16 pkg = 페이월이 체험을 그린 그 패키지(있을 때만 — 없으면 예전처럼 플랜으로 다시 찾는다)
    // 결과 비콘만 코드 경로를 분리한다. 광고 패스 등 스토어 동작에는 원래 관문을 전달한다.
    const gate = src?.endsWith('_code') ? src.slice(0, -5) : src;
    const detail: PurchaseDetail & { arm?: PlayNoticeArm } = { plan, locale, arm, trial: 0, currency: 'xx' };
    const platform = shellPlatform();
    const recordPackage = (actual: PlanOffer['pkg']) => {
      const offer = (shownOffers?.length ? shownOffers : offers).find(o => o.plan === plan &&
        (o.pkg === actual || o.pkg?.product?.identifier === actual.product?.identifier));
      detail.currency = actual.product?.currencyCode || 'xx';
      detail.trial = (platform === 'android' ? !!actual.product?.defaultOption?.freePhase : !!offer?.trialDays) ? 1 : 0;
    };
    if (pkg) recordPackage(pkg); // 스토어 초기화 전 오류도 버튼에 표시한 패키지 기준으로 센다.
    const result = await proPurchaseState.run(() => purchasePro(plan, pkg, isHardGateSource(gate) ? gate : undefined, recordPackage), async onProInfo => {
      // 권한 지연 때만 기존 재조회 경로를 읽는다. 정상 구매·초기 화면에는 추가 조회가 없다.
      const { refreshProAfterRedeem } = await import('@/lib/app/redeem');
      return refreshProAfterRedeem('sheet', undefined, false, onProInfo);
    });
    // 결제·체험 시작 성공 = 평점 «좋은 순간»(11/11) — 표식만 남기고, 요청은 페이월이 닫힌 뒤 앱 레이아웃이 한다(복원은 제외)
    confirmStorePro(result);
    if (result.ok && result.isPro) announceProActivated();
    void funnel().then((m) => m.trackFunnelOutcome('buy', result, src, detail)).catch(() => {});
    return result;
  }, [offers, shownOffers, locale, confirmStorePro]);

  /** ★11/12 체험 만료자 첫 달 할인 — 만료 1회 페이월만 부른다(ProPaywall discountOffer). 결과·권한 지연 처리는 purchase 와 같다 */
  const purchaseOffer = useCallback(async (offer: ExpiredOffer, src?: FunnelSrc): Promise<PurchaseOutcome> => {
    const result = await proPurchaseState.run(() => purchaseExpiredOffer(offer), async onProInfo => {
      const { refreshProAfterRedeem } = await import('@/lib/app/redeem');
      return refreshProAfterRedeem('sheet', undefined, false, onProInfo);
    });
    confirmStorePro(result);
    if (result.ok && result.isPro) announceProActivated();
    const detail: PurchaseDetail = { plan: 'plan' in offer && offer.plan === 'annual' ? 'annual' : 'monthly',
      trial: offer.kind === 'codeuser_week' ? 1 : 0, currency: offer.pkg?.product?.currencyCode || 'xx', locale };
    void funnel().then((m) => m.trackFunnelOutcome('buy', result, src, detail)).catch(() => {});
    return result;
  }, [locale, confirmStorePro]);

  const restore = useCallback(async (src?: FunnelSrc): Promise<PurchaseOutcome> => {
    const result = await restorePro().catch((): PurchaseOutcome => ({ ok: false, isPro: false, error: 'restore_failed' }));
    confirmStorePro(result);
    void funnel().then((m) => m.trackFunnelOutcome('restore', result, src)).catch(() => {});
    return result;
  }, [confirmStorePro]);

  /**
   * 오퍼링 다시 받기.
   *
   * 마운트 때 한 번만 받으면, 콜드스타트에 네트워크가 한 번 미끄러진 사용자는
   * 그 세션 내내 페이월이 «가격 없음 · 구매 불가»로 남는다. 사용자는 그걸
   * «구독이 안 되는 앱»으로 읽고 다시 안 온다. 페이월을 열 때마다 비어 있으면
   * 다시 받는다 — 성공했으면 아무 일도 하지 않는다.
   */
  const refreshOffers = useCallback(async () => {
    if (!IAP_LIVE || prepared) return;
    try {
      const list = await getProOffers();
      if (list.length) setOffers(list);
    } catch {
      // 실패하면 «가격 없음»을 유지한다. 지어낸 가격을 보여주지 않는다.
    }
  }, [prepared]);

  return { isPro, ready, offers, purchase, purchaseOffer, purchasePending, storeFlowActive, restore, iapAvailable, refreshOffers, trialsReady };
}
