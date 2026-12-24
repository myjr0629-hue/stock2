'use client';

import { useEffect, useRef, useState } from 'react';
import { holdReoffer } from '@/lib/app/reofferPriority';
import { useLocale } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useTier } from '@/contexts/TierContext';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { readAnnualTrialSwitch } from '@/lib/app/annualTrialDefault';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import type { FunnelSrc } from '@/lib/app/funnelSchema';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { getProSnapshot, subscribePro } from '@/lib/app/proEntitlement';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { CODE_MISS_EVENT, codeEntryOpen, redeemReturnActive } from '@/lib/app/redeem';
import { CODE_MISS_INLINE_CLEAR_EVENT, CODE_MISS_INLINE_EVENT } from '@/lib/app/codeMissInline';
import { ONBOARDED_KEY } from '@/lib/app/trialAnnounce';
import { fetchProStatus, isStoreFlowActive, rawProOffers, withTrialsStatus, type PlanOffer } from '@/services/revenueCat';
import type { ProPaywall } from './ProPaywall';

const shownKey = 'signumhq.code_miss.shown_at';
const day = 24 * 60 * 60 * 1000;
// 앱이 백그라운드로 가도 WebView 는 visible 을 유지할 수 있다 — 네이티브 앱 상태를 따로 기억(관문 지적 3)
//   네이티브 리스너 등록이 실패해도 앱 셸의 app:pause/app:resume 문서 이벤트로 같은 상태를 받는다(관문 12080941 ②).
let appActive = true;
if (typeof window !== 'undefined') {
  document.addEventListener('app:pause', () => { appActive = false; });
  document.addEventListener('app:resume', () => { appActive = true; });
  void import('@capacitor/app')
    .then(({ App }) => App.addListener('appStateChange', (st: { isActive: boolean }) => { appActive = !!st?.isActive; }))
    .catch(() => {});
}
const onSettingsPath = (p: string) => /\/app-view\/settings(\/|$)/.test(p);

function skipReason() {
  if (getProSnapshot().isPro || storeProSignal.active()) return 'cm_pro';
  if (proPurchaseState.getSnapshot() || isStoreFlowActive()) return 'cm_busy';
  try {
    if (document.documentElement.classList.contains('app-onboarding-open') ||
        window.localStorage.getItem(ONBOARDED_KEY) !== 'accepted') return 'cm_onb';
    if (!appActive || coveringSheet() || document.visibilityState !== 'visible' || document.querySelector('[aria-modal="true"]')) return 'cm_sheet';
    const last = window.localStorage.getItem(shownKey);
    if (last !== null && Date.now() - Number(last) < day) return 'cm_day';
  } catch { return 'cm_store'; }
  return null;
}

/** 코드 창을 연 결제 화면 위로 돌아왔다 — 앱이 앞에 있고, 결제·구매가 진행 중이 아닐 때만.
 *  결제 화면은 열려 있는 동안 자기 결제 시트 요청 표식(paymentSheetActivity)을 들고 있으므로 그 표식으로는 거르지 않는다(관문 12090705 ①). */
function inlineCandidate() {
  try {
    return appActive && document.visibilityState === 'visible' && !isStoreFlowActive() &&
      !proPurchaseState.getSnapshot() && !!document.querySelector('[data-pro-paywall][aria-modal="true"]');
  } catch { return false; }
}

type Offer = { Sheet: typeof ProPaywall; offers: PlanOffer[]; annualOn: boolean; pathname: string };

export function CodeMissTrialHost() {
  const locale = useLocale();
  const pathname = usePathname();
  const { tier, isLoggedIn, loading } = useTier();
  const accountPro = isLoggedIn && (tier === 'pro' || tier === 'elite');
  const [offer, setOffer] = useState<Offer | null>(null);
  const earlyShown = useRef(0);   // 3초 재조회 뒤 먼저 안내를 받은 시도(연 시각) — 마지막 확인에서 같은 시도를 두 번 띄우거나 세지 않는다
  // 설정 화면은 화면 전체가 이미 배너를 내려 두었다(훅의 개수 세기 밖) — 여기서 걸면 닫힐 때 설정 위로 배너가 다시 뜬다(관문 지적 2)
  useBannerSuppression(!!offer && offer.pathname === pathname && !onSettingsPath(pathname));
  // ★12/9 c29 — 앱 공유 PRO 가 참이 되면 열린 화면 안의 안내를 바로 거둔다(관문 12090755 ①)
  useEffect(() => subscribePro(() => {
    if (getProSnapshot().isPro) document.dispatchEvent(new Event(CODE_MISS_INLINE_CLEAR_EVENT));
  }), []);

  useEffect(() => {
    let active = true;
    let seq = 0;   // ★12/9 c29 — 인라인은 가장 최근 코드 복귀의 조회 결과만 쓴다(먼저 시작한 느린 조회가 나중 결과를 덮지 않게, 관문 12090737 ①)
    setOffer(null);
    const check = async (ev?: Event) => {
      const { path: from, at = 0, early = false } = (ev as CustomEvent<{ path?: string; at?: number; early?: boolean }> | undefined)?.detail ?? {};
      if (!early && at && earlyShown.current === at) return;
      // 먼저 보는 회차는 띄우지 못한 까닭을 세지 않는다 — 마지막 확인이 다시 판정하고 센다
      const skip = (src: FunnelSrc) => { if (!early) trackFunnel('fr_judge', { src }); };
      const my = ++seq;
      const startedAt = Date.now();   // 화면은 마지막 «코드 입력» 탭 뒤에 시작한 조회만 받는다(관문 12090742 ①)
      // 코드 입력을 연 화면을 떠났으면(예: 설정 → 이용약관) 그 화면 위에 결제창을 띄우지 않는다(관문 12080941 ③)
      if (from && from !== window.location.pathname) { skip('cm_sheet'); return; }
      const before = accountPro ? 'cm_pro' : loading ? 'cm_unknown' : skipReason();
      // ★12/9 c29 — 코드 창을 연 결제 화면이 아직 떠 있으면(첫 실행 체험 페이월 등) 새 시트 대신 그 화면 안에 같은 안내를 보인다.
      //   자격·가격·PRO 는 아래와 똑같이 지금 다시 확인하고, 화면이 받아 주지 않으면 예전처럼 cm_sheet 로 센다.
      const inline = before === 'cm_sheet' && inlineCandidate();
      if (before && !inline) { skip(before); return; }
      if (early && !inline) return;   // 새 시트는 지금처럼 마지막 확인 뒤에만
      const release = inline ? undefined : holdReoffer();
      // 인라인 판정이 안내 없이 끝나면(자격 없음·가격 없음·PRO·조회 실패·화면 거절) 이미 떠 있는 안내도 거둔다
      const dropInline = () => { if (inline) document.dispatchEvent(new Event(CODE_MISS_INLINE_CLEAR_EVENT)); };
      try {
        const [trials, annualOn, { ProPaywall: Sheet }] = await Promise.all([
          rawProOffers().then(withTrialsStatus), readAnnualTrialSwitch(), import('./ProPaywall'),
        ]);
        if (!active || (inline && my !== seq)) return;
        // 가격 문자열이 없는 상품은 시트에 넣지 않는다 — 갱신 금액 빈 채로 구매 버튼이 켜지면 안 됨(관문 지적 1)
        const priced = trials.list.filter(p => !!p.priceString);
        if (!priced.some(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0)) {
          const eligibleNoPrice = trials.list.some(p => p.plan !== 'lifetime' && (p.trialDays ?? 0) > 0);
          skip(trials.unknown ? 'cm_unknown' : !trials.list.length || eligibleNoPrice ? 'cm_noprice' : 'cm_noelig');
          dropInline();
          return;
        }
        const pro = await fetchProStatus();
        if (!active || (inline && my !== seq)) return;
        if (inline) {
          // 늦게 온 무료 응답보다 앱이 그 사이 받은 PRO 신호를 우선(관문 12090724 ②)
          const late = pro || getProSnapshot().isPro || storeProSignal.active() ? 'cm_pro' : codeEntryOpen() || !inlineCandidate() ? 'cm_sheet' : null;
          if (late) { skip(late); dropInline(); return; }
          // 받아 준 화면이 보임·계측(cm_inline)을 맡는다 — 이 기기 24시간 1회 시트 기록은 건드리지 않는다
          // 방금 다시 받은 플랜별 체험 일수를 함께 보낸다 — 화면은 자기 체험 플랜의 일수가 같을 때만 받는다(관문 12090705 ②)
          const detail = { startedAt, trials: priced.map(p => ({ plan: p.plan, product: p.pkg?.product?.identifier ?? '', trialDays: p.trialDays ?? 0 })) };
          const accepted = !document.dispatchEvent(new CustomEvent(CODE_MISS_INLINE_EVENT, { cancelable: true, detail }));
          if (!accepted) { skip('cm_sheet'); dropInline(); }
          else if (early) earlyShown.current = at;
          return;
        }
        const reason = pro ? 'cm_pro' : redeemReturnActive() ? 'cm_sheet' : skipReason();
        if (reason) { trackFunnel('fr_judge', { src: reason }); return; }
        const stamp = String(Date.now());
        try {
          window.localStorage.setItem(shownKey, stamp);
          if (window.localStorage.getItem(shownKey) !== stamp) throw Error();
        } catch { trackFunnel('fr_judge', { src: 'cm_store' }); return; }
        setOffer({ Sheet, offers: priced, annualOn, pathname });
      } catch { if (active) { skip('cm_unknown'); dropInline(); } }
      finally { release?.(); }
    };
    // 계정이 PRO 로 바뀌면 열린 화면 안의 안내를 거둔다(관문 12090737 ②)
    if (accountPro) document.dispatchEvent(new Event(CODE_MISS_INLINE_CLEAR_EVENT));
    document.addEventListener(CODE_MISS_EVENT, check);
    return () => { active = false; document.removeEventListener(CODE_MISS_EVENT, check); };
  }, [pathname, accountPro, loading]);

  if (!offer || accountPro || loading || offer.pathname !== pathname) return null;
  return <offer.Sheet locale={locale} src="code_miss" trialHead annualTrialDefault={offer.annualOn}
    offers={offer.offers} onClose={() => setOffer(null)} />;
}
