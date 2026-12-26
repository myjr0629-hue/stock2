// ============================================================================
// 퍼널 비콘 «핵심» — 부작용 없는 모듈 (2026-10-12 funnel.ts 에서 떼어 냄)
// ----------------------------------------------------------------------------
// funnel.ts 는 읽히는 순간 «내 종목» 시트 전송기(setWatchlistAnalyticsTransport)를 꽂는다. 푸시 탭·하루 활성 비콘
// (app-view/layout.tsx)이 그 부작용 없이 같은 전송 규칙(닫힌 목록 · 안드로이드 앱 제외 · 앱 버전)을 쓰게 여기로 옮겼다.
// funnel.ts 가 전부 다시 내보낸다 — 기존 호출부·시험은 그대로.
// ============================================================================

import { earnSession, EARN_SRC, newbieD2Session, NEWBIE_D2_SRC } from './earnPush';
import { reverse24, type ReverseMoment } from './reverse24';
import { reverse24Metric, isSandboxStage } from './funnelSchema';
import { claimLegalTiming } from './legalTiming';
import { type PlayCancelReason, isPlayRetryStage, validGateAsk, validPlayRetry, day0OpenRoute, type Day0Route, playNoticeArm, purchaseDetail, type PurchaseDetail, type PlayNoticeArm, cancelCountry, isAndroidLegalEvent, isPrepaidHiddenReason, isPrepaidSkipReason, type PrepaidHiddenReason, type PrepaidSkipReason, isFirstAction, type FirstAction, type GateOffer, gateOfferAtOpen, gateFunnelDetail, notifMystockDetail, normalizeCode, normalizeVersion, isFunnelSrc, type GateVariant, type GateLocale, type FunnelSrc, type FunnelStage, type FunnelPlatform } from '@/lib/app/funnelSchema';
import { shellPlatform } from './legalOneTap';
import { rewardFollowUp } from '@/lib/app/adUnlockScope';

/**
 * 안드로이드 «앱»도 보낸다 (2026-10-14 켬).
 *   9/30 에는 Play 데이터 보안에 «앱 활동 › 앱 상호작용»이 선언돼 있지 않아 껐다(구글 정의상 익명·집계여도 «수집»은 신고 대상이고
 *   웹뷰 전송도 포함). 10/14 대표 권한(«신고 갱신이던 무엇이던 전권»)으로 Play Console › 앱 콘텐츠 › 데이터 보안에
 *   «앱 상호작용 — 수집 — 분석 — 공유 안 함»(+ 기타 사용자 생성 콘텐츠·구매 기록·기기 ID 목적)을 더해 «심사 제출»한 뒤 켠다.
 *   (안드로이드 «웹 브라우저»는 web 이라 해당 없음) 되돌리려면 false — 게이트 코드(trackFunnel)는 그대로다.
 */
export const FUNNEL_SEND_ANDROID = true;

// ProPaywall은 출처와 무관하게 실제 표시 시각을 기록한다. 별도 판매 시트의 열림만 보충한다.
// 설정 변경(promo_on/off), 오퍼 없음, 안내 줄·실험군 노출도 같은 open 단계를 쓴다.
const standaloneSheets = new Set<FunnelSrc>([
  'wl_limit', 'wl_upsell', 'bf_sheet', 'bf_line', 'bf_and', 'bf_and_line', 'warm_bf', 'warm_bf_plans', 'warm_bf_and', 'tk_bf',
]);
let paymentSeen = false;
export const paymentSeenThisLaunch = () => paymentSeen;

let lastSrc: FunnelSrc = 'other';
/** 페이월·판매 시트를 연 화면을 적어 둔다 — 결과(구매·복원)가 출처 없이 들어올 때 이것을 쓴다. */
export function noteFunnelSrc(src: FunnelSrc) { lastSrc = src; }
export function currentFunnelSrc(): FunnelSrc { return lastSrc; }

let nativePlatform: Exclude<FunnelPlatform, 'web'> | undefined;

// 앱 시작 때 확인한 셸을 비콘에 보존한다. 화면의 자격 판정에는 현재 브리지 값을 돌려준다.
/** 비콘이 실제로 붙이는 플랫폼(앱 시작 때 본 셸 우선) — 화면 계측을 그 비콘의 open 과 같은 플랫폼으로 묶을 때 */
export function beaconPlatform(): FunnelPlatform { return nativePlatform ?? observeFunnelPlatform(); }

export function observeFunnelPlatform(): FunnelPlatform {
  const platform = shellPlatform();
  if (platform !== 'web') nativePlatform ??= platform;
  return platform;
}

let versionP: Promise<string> | null = null;
/** 바이너리 버전(@capacitor/app). 네이티브가 아니거나 1.5초 안에 못 재면 'na' — 지어내지 않는다. */
function appVersion(platform: FunnelPlatform): Promise<string> {
  if (versionP) return versionP;
  versionP = (async () => {
    if (platform === 'web') return 'na';
    try {
      const { App } = await import('@capacitor/app');
      const info = await Promise.race([
        App.getInfo(),
        new Promise<null>((r) => setTimeout(() => r(null), 1500)),
      ]);
      return normalizeVersion(info && (info as { version?: string }).version);
    } catch { return 'na'; }
  })();
  return versionP;
}

async function androidCancelCountry() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = import('@revenuecat/purchases-capacitor').then(({ Purchases }) => Purchases.getStorefront());
    const storefront = await Promise.race([read, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 1500);
    })]);
    return cancelCountry(storefront?.countryCode);
  } catch { return 'xx'; }
  finally { clearTimeout(timer); }
}

type FunnelOptions = Partial<PurchaseDetail> & { gateOffer?: GateOffer; reverseMoment?: ReverseMoment; day0Route?: Day0Route; cohort?: string; arm?: PlayNoticeArm; detail?: { mystock: 0 | 1 }; remind_line?: 1; sandbox?: boolean; action?: FirstAction; src?: FunnelSrc; code?: string; locale?: GateLocale; wide?: 1; variant?: GateVariant; rcpt?: 1; reason?: PrepaidSkipReason | PrepaidHiddenReason | PlayCancelReason };
type Return2Stage = 'return2_enrolled' | 'return2_open_72h';

/** 퍼널 이벤트 하나. 재실행 계측은 전송 큐 수락 여부를 확인한다. */
export function trackFunnel(stage: Return2Stage, opts: FunnelOptions): Promise<boolean> | undefined;
export function trackFunnel(stage: FunnelStage, opts?: FunnelOptions): void;
export function trackFunnel(stage: FunnelStage, opts: FunnelOptions = {}) {
  if (typeof window === 'undefined') return;
  try {
    if (stage === 'open' && opts.src && standaloneSheets.has(opts.src) && !opts.arm && !opts.remind_line) paymentSeen = true;
    const plat = nativePlatform ?? observeFunnelPlatform();
    if (plat === 'android' && !FUNNEL_SEND_ANDROID) return;
    const src = isFunnelSrc(opts.src) ? opts.src : lastSrc; // 핸들러로 잘못 넘어온 클릭 이벤트 등은 버린다
    const cohort = stage === 'return2_enrolled' || stage === 'return2_open_72h';
    if (cohort && (plat === 'web' || src !== 'app' || !/^\d{4}-\d{2}-\d{2}$/.test(opts.cohort ?? ''))) return;
    const cohortParam = cohort ? `&cohort=${opts.cohort}` : '';
    const code = opts.code ? normalizeCode(opts.code, stage) : '';
    const route = day0OpenRoute(stage, src, opts.day0Route);
    const offer = stage === 'hg_offer_at_open' ? gateOfferAtOpen(src, plat, opts.locale, opts.variant,
      opts.gateOffer?.phase, opts.gateOffer?.plan, opts.gateOffer?.trial) : null;
    if (stage === 'hg_offer_at_open' && !offer) return;
    const gate = gateFunnelDetail(stage, src, opts.locale, opts.variant, opts.rcpt);
    if (stage === 'gate_value_shown' && !gate) return;
    if (stage === 'first_act' && !isFirstAction(opts.action)) return;
    if ((stage === 'gate_ask_show' || stage === 'gate_ask_pick') && !validGateAsk(stage, src, plat)) return;
    const arm = playNoticeArm(stage, src, plat, opts.arm);
    const buy = purchaseDetail(stage, plat, opts.plan, opts.trial, opts.currency, opts.locale);
    const buyParams = buy ? `&plan=${buy.plan}&trial=${buy.trial}&currency=${buy.currency}&locale=${buy.locale}` : '';
    const sandboxParam = opts.sandbox === true && plat !== 'web' && isSandboxStage(stage) ? '&sb=1' : '';
    const armParam = arm ? `&arm=${arm}` : '';
    const reminder = stage === 'open' && opts.remind_line === 1 && plat !== 'web' ? '&remind_line=1' : '';
    const reverse = !reminder && !(arm && stage === 'open') && reverse24Metric(stage, src, plat, reverse24.arm(), opts.reverseMoment);
    const reverseParam = reverse ? '&r24=' + reverse.arm + (reverse.route ? '&moment=' + reverse.route : '') : '';
    const mystock = notifMystockDetail(stage, src, opts.detail?.mystock);
    const stockParam = mystock === null ? '' : `&mystock=${mystock}`;
    const action = stage === 'first_act' ? `&act=${opts.action}` : '';
    const detail = offer ? `&locale=${offer.locale}&variant=${offer.variant}&phase=${offer.phase}&plan=${offer.plan}&trial=${offer.trial}`
      : gate ? `&locale=${gate.locale}&variant=${gate.variant}${gate.rcpt ? '&rcpt=1' : ''}` : '';
    if ((stage === 'prepaid_skip' || stage === 'cancel_country') && plat !== 'android') return;
    if (stage === 'prepaid_skip' && !isPrepaidSkipReason(opts.reason)) return;
    const retry = isPlayRetryStage(stage);
    if (retry && !validPlayRetry(stage, src, plat, opts.reason)) return;
    const reason = ((retry && stage !== 'retry_show') || stage === 'prepaid_skip' || (stage === 'prepaid_hidden_mismatch' && plat === 'android' && isPrepaidHiddenReason(opts.reason)))
      ? `&reason=${opts.reason}` : '';
    const elapsed = isAndroidLegalEvent(stage, src, plat) ? claimLegalTiming(stage) : null;
    if (elapsed === false) return;
    const timing = elapsed ? `&elapsed=${elapsed}` : '';
    const send = (q: string) => {
      try { if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(q)) return true; } catch { /* 폴백 */ }
      return fetch(q, { method: 'POST', keepalive: true }).then(r => r.ok, () => false);
    };
    const earn = stage === 'push_open' && src === EARN_SRC ? `&locale=${opts.locale ?? 'en'}${opts.wide === 1 ? '&w=1' : ''}`
      : stage === 'push_open' && src === 'push_weekly' && opts.wide === 1 ? '&w=1'
      : plat !== 'web' && !reminder && !arm && earnSession.take(src, stage, Date.now()) ? '&via=push_earn'
      : plat !== 'web' && !reminder && !arm && newbieD2Session.take(src, stage, Date.now()) ? `&via=${NEWBIE_D2_SRC}` : '';
    const queued = appVersion(plat).then((v) =>
      send(`/api/funnel-hit?st=${stage}&s=${src}&p=${plat}&v=${encodeURIComponent(v)}${code ? `&c=${code}` : ''}${detail}${action}${reason}${timing}${reminder}${stockParam}${buyParams}${sandboxParam}${armParam}${reverseParam}${cohortParam}${earn}${route ? '&route=' + route : ''}`)
    ).catch(() => false);
    if (cohort) return queued;
    // ★12/8 The existing buy_cancel beacon above leaves without waiting. The store country
    // travels separately (≤1.5s later) so a slow storefront lookup never delays or drops it.
    if (reminder || (arm && stage === 'open')) return; // Dimension-only impression, after the original paywall open.
    if (stage === 'buy_cancel' && plat === 'android') {
      const cancelledAt = performance.now();
      void Promise.all([appVersion(plat), androidCancelCountry()]).then(([v, cc]) => {
        const lag = Math.max(0, Math.round(performance.now() - cancelledAt));
        send(`/api/funnel-hit?st=cancel_country&s=${src}&p=android&v=${encodeURIComponent(v)}&country=${cc}&lag=${lag}`);
      }).catch(() => {});
    }
    // ★11/20 광고 잠금해제 뒤 24시간 안의 첫 페이월 열림·버튼·결제 — 기기 안에서만 잇는다(lib/app/adUnlockScope). rw_then 은 다시 여기로 오지 않는다(open·cta·buy_ok·prepaid_success 만 본다)
    let follow: ReturnType<typeof rewardFollowUp> = null;
    try { follow = rewardFollowUp(window.localStorage, stage, Date.now()); } catch { /* 저장소 막힘 */ }
    if (follow) trackFunnel('rw_then', { src: follow });
  } catch { /* 측정이 기능을 깨뜨리지 않는다 */ }
}
