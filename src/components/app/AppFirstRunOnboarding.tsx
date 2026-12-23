'use client';

import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useTier } from '@/contexts/TierContext';
import { cloneElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from '@/i18n/routing';
import { resolveAppLocale } from '@/lib/appLocale';
import { readStoredPushPrefs } from '@/lib/push/prefs';
import { markPushPermOff, markSignalSynced, saveDevicePushToken, signalSyncExtras } from '@/lib/app/signalSync';
import dynamic from 'next/dynamic';
import { reverse24 } from '@/lib/app/reverse24';
import { useReverse24Offer } from './useReverse24Offer';
import { return2 } from '@/lib/app/return2';
import type { S1Outcome } from '@/lib/app/funnelSchema';
import { observeFunnelPlatform, trackFunnel } from '@/lib/app/funnelBeacon';
import {
  androidProgress, pendingAndroidAgreement, saveAndroidProgress, ONB_LOCALE_WAIT_MS, ONB_NUMBERED_STEPS, claimOnbShow, clearOnbDraft, isNativeShell, onbLocalePending, onbStepNo, permSrc,
  readOnbDraftForLocaleSwitch, stepAfterLegal, stepAfterValue, stepSrc, writeOnbDraft,
  type OnbMode, type OnbStep, type PushResult,
} from '@/lib/app/onboardingConfig';
import { firstRunCopy, type NotifStock } from '@/lib/app/firstRunCopy';
import { legalContinueBlocked, legalPinNext, measureLegalAckCovered, nudgeLegalAck } from '@/lib/app/legalNudge';
import { LEGAL_LOCALE_DONE_GUARD, legalDoneLocaleSrc, legalLocaleSrc, legalSeenBefore, rememberLegalShownLocale } from '@/lib/app/legalDiag';
import { loadOnbMode, useOnbMode } from './onboardingMode';
import { anyPaywallMounted } from '@/lib/app/paywallPresence';
import { gateConfigUnresolved, gateJudgeRemaining, gatePrefetchWanted, newGateBudget, hardGateCohort, hardGateConfig, retryHardGateConfig, type HardGateSkipReason } from '@/lib/app/hardGate';
import { foregroundSyncState } from '@/lib/app/foregroundProSync';
import { isAppInForeground } from '@/lib/native/appActivity';
import { getProSnapshot } from '@/lib/app/proEntitlement';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { isStoreFlowActive } from '@/services/revenueCat';
import { fullScreenAds } from '@/services/fullScreenAdSession';
import { redeemReturnActive } from '@/lib/app/redeem';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { prepareScheduledGate } from '@/lib/app/hardGateStore';
import { createChunkLoader, onGateIdle } from '@/lib/app/gateChunk';
import { createGateRetry, createRetryDashboard, gateRetryBlocked, gateRetryKind, type GateRetryResult } from '@/lib/app/hardGateRetry';
import { hardGateDue, hardGateRuns, openedHardGateRuns, type HardGateRun } from '@/lib/app/hardGateDelay';
import { flushPreviousGateReach, gateReachBlocker, noteGateBlocker, reportGateUnopened, reportGateDecision, beginGateJudgement, settleGatePhases, timeGatePhase, watchGateReach } from '@/lib/app/hardGateReach';
import { readGateValue, type GateValue } from '@/lib/app/gateValue';
import { myGateTickers } from '@/lib/app/watchlist';
import { withinDeadline } from '@/lib/app/requestDeadline';
import type { PlanOffer } from '@/services/revenueCat';
import { useHardGateAdPass } from './useHardGateAdPass';
import { ExistingHardGate } from './ExistingHardGate';
import { day0Activity, day0Attempt, day0ResumeTarget, day0Target, rememberDay0, isDay0Dashboard, type Day0Attempt } from '@/lib/app/day0';
import { oneStockProgress, oneStockRun, type AskMoment, type OneStockSession } from '@/lib/app/oneStock';
import { adPassDay, adPassGranted } from '@/lib/app/hardGateAdPass';
import { useDashboardAsk, useOneStockOffer, usePublishedOneStock } from './useOneStock';
import { useOneStockAutoOpen } from './useOneStockAutoOpen';
import { useHardGateTier } from './useHardGateTier';
import type { HardGatePaywall } from './HardGatePaywall';
import { markLegalReady } from '@/lib/app/legalTiming';
import { ONB_BACK_EVENT } from '@/lib/app/onbBack';
import { legalAgreeLabel, legalOneTapOn, shellPlatform } from '@/lib/app/legalOneTap';
// 가치·알림 단계(카드·시세·레벨·AI 줄)는 이 오버레이를 «이미 마친 기기»(대부분의 사용자)에는 한 바이트도 싣지 않도록 필요할 때만 불러온다 —
// 법적 고지의 동의 체크를 누르면 ValuePrefetch 가 같은 조각을 미리 불러오고 데이터도 미리 받는다.
// 미리받기 실패가 고지까지 내리지 않도록 한다. 실제 진입 때는 진행 중인 요청을 공유하고 실패한 요청만 한 번 다시 받는다.
const valueChunk = createChunkLoader(() => import('./FirstRunValueStep'));
const loadValueSteps = () => valueChunk.get().catch(() => valueChunk.get());
const ValuePrefetch = dynamic(() => valueChunk.get().then(m => m.ValuePrefetch, () => () => null), { ssr: false, loading: () => null });
const ValueLoading = () => <div className={styles.localeWait} aria-busy="true" />;
const FirstRunValueStep = dynamic(() => loadValueSteps().then(m => m.FirstRunValueStep), { ssr: false, loading: ValueLoading });
const FirstRunNotifStep = dynamic(() => loadValueSteps().then(m => m.FirstRunNotifStep), { ssr: false, loading: ValueLoading });
// ★11/16 첫 실행이 끝난 직후 1회 «7일 무료 체험» 페이월 — 마친 순간에만 불러온다(lib/app/firstRunPaywall · 조건 아니면 아무것도 안 그림)
const ReofferPaywall = dynamic(() => import('./ReofferPaywall').then(m => m.ReofferPaywall), { ssr: false, loading: () => null });
const Day0TrialPaywall = dynamic(() => import('./Day0TrialPaywall').then(m => m.Day0TrialPaywall), { ssr: false, loading: () => null });
const FirstRunTrialPaywall = dynamic(() => import('./FirstRunTrialPaywall').then((m) => m.FirstRunTrialPaywall), { ssr: false, loading: () => null });
import { LegalWhyPeek } from './LegalWhyPeek';
import styles from './AppFirstRunOnboarding.module.css';

type OnboardingCopy = {
  kicker: string;
  legalTitle: string;
  legalSubtitle: string;
  legalBody: string;
  legalStep: string;
  alertStep: string;
  bullets: string[];
  ack: string;
  terms: string;
  privacy: string;
  continue: string;
  back: string;
  start: string;
  alertTitle: string;
  alertSubtitle: string;
  alertBody: string;
  alertPills: Array<{ title: string; text: string }>;
};

const STORAGE_KEY = 'signumhq.app.onboarding.v1';

// ★12/20 관문 화면 모듈 — 앱 시작 선로딩과 판정이 같은 약속을 쓴다(lib/app/gateChunk).
const gateChunk = createChunkLoader(() => import('./HardGatePaywall'));
// ★12/20 관문 회차의 설정 실패·판정 시간 초과 뒤 같은 세션 1회 재시도(lib/app/hardGateRetry) — 실행(WebView)당 한 번.
const gateRetry = createGateRetry();

function gateAccessActive() {
  return storeProSignal.active() || getProSnapshot().isPro ||
    proPurchaseState.getSnapshot() || isStoreFlowActive() || fullScreenAds.isBusy();
}

// 같은 회차의 React 재마운트에서도 실패 안전·권한 확인 결과를 유지한다.
let finishedHardGateRun: HardGateRun | null = null;
const reportedRuns = new WeakSet<HardGateRun>();
const s1Started = new WeakSet<HardGateRun>();
const s1Results = new WeakSet<HardGateRun>();
const S1_CARD_WAIT_MS = 600;
// 상품 준비가 처음 보인 시각 — 같은 준비 결과로 다시 렌더돼도 기한을 늘리지 않는다.
const s1ReadySeen = new WeakMap<object, number>();
function s1ReadyAt(prepared: object): number {
  let at = s1ReadySeen.get(prepared);
  if (at === undefined) { at = Date.now(); s1ReadySeen.set(prepared, at); }
  return at;
}
// 첫 실행 제안과 정규 관문 모두 담기 이후의 현재 목록을 쓴다. 삭제한 종목은 선택 순서 기록에서 되살리지 않는다.
function readNewGateCard(locale: string) {
  return readGateValue(locale, false, myGateTickers(), undefined, true);
}
const s1Cards = new WeakMap<HardGateRun, Promise<{ value: GateValue | null; at: number }>>();
function s1CardFor(run: HardGateRun, locale: string) {
  let card = s1Cards.get(run);
  if (!card) {
    card = readNewGateCard(locale).then(value => ({ value, at: Date.now() }));
    s1Cards.set(run, card);
  }
  return card;
}

function reportS1(run: HardGateRun, src: S1Outcome) {
  if (run !== hardGateRuns.current || s1Results.has(run)) return;
  s1Results.add(run);
  trackFunnel('s1_offer_reach', { src });
}
let skipReported = false;
function reportHardGateSkip(run: HardGateRun | null, src: HardGateSkipReason) {
  if (run !== hardGateRuns.current || skipReported || (run && openedHardGateRuns.has(run))) return;
  skipReported = true;
  reportGateDecision(run, src);
}

// ★12/6 종목 1개 무료 진단 — 실행당 단계마다 한 번(onestock_why). 화면·흐름은 바꾸지 않는다.
const oneStockWhy = new WeakMap<HardGateRun, Set<string>>();
const publishedSessions = new WeakSet<OneStockSession>();
function reportOneStockWhy(run: HardGateRun, src: 'os_target' | 'os_switch_off' | 'os_switch_fail' | 'os_tier' | 'os_session' | 'os_fallback' | 'os_skip' | 'os_adpass') {
  const seen = oneStockWhy.get(run) ?? new Set<string>();
  if (seen.has(src)) return;
  seen.add(src); oneStockWhy.set(run, seen);
  trackFunnel('onestock_why', { src });
}
export type NewGatePaywalls = 'normal' | 'daily' | 'none';
type GateSheet = { onShown?: () => void; ask?: AskMoment; blockedSession?: OneStockSession; oneStockTicker?: string | null; Sheet: typeof HardGatePaywall; gateValue: GateValue | null; offers: PlanOffer[]; annualOn: boolean };

/** sessionStorage — 막혀 있으면 null(진행 상태 보존·노출 가드가 예전 동작으로 돌아간다) */
function sessionStore(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

/** localStorage — 막혀 있으면 null(★11/20 법적 고지 재노출 표식만 쓴다) */
function localStore(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

const COPY: Record<string, OnboardingCopy> = {
  ko: {
    kicker: 'SIGNUM HQ APP',
    legalTitle: '금융 데이터 고지',
    legalSubtitle: 'SIGNUM HQ는 교육과 리서치를 위한 시장 데이터 앱입니다.',
    legalBody:
      '지표, AI 요약, 알림은 투자 조언이나 매수/매도 권유가 아닙니다. 정확성, 수익, 손실 회피를 보장하지 않으며 모든 투자 판단과 책임은 사용자에게 있습니다.',
    legalStep: '1 / 2 · 필수 고지',
    alertStep: '2 / 2 · 알림 설정',
    bullets: [
      '투자 조언 또는 매수/매도 권유가 아닙니다.',
      '교육, 리서치, 시장 데이터 참고용입니다.',
      '정확성, 수익, 손실 회피를 보장하지 않습니다.',
      '광고 시청은 데이터 접근 권한만 해제하며 수익 가능성을 의미하지 않습니다.',
    ],
    ack: 'SIGNUM HQ 앱 약관과 금융 고지를 읽고 동의합니다.',
    terms: '앱 약관',
    privacy: '앱 개인정보 처리방침',
    continue: '계속',
    back: '이전',
    start: '시작하기',
    alertTitle: '리포트 알림',
    alertSubtitle: '장마감 리포트와 주요 시장 브리핑이 생성되면 알림을 받을 수 있습니다.',
    alertBody:
      '알림은 정보 제공 목적의 리마인더입니다. 개인화된 투자 추천이나 매매 신호가 아니며, 언제든 기기 설정에서 변경할 수 있습니다.',
    alertPills: [
      { title: '장마감 리포트', text: '섹터 및 핵심 종목 브리핑' },
      { title: '시장 브리프', text: '리스크와 매크로 요약' },
      { title: '데이터 잠금해제', text: '광고 기반 미리보기 안내' },
    ],
  },
  en: {
    kicker: 'SIGNUM HQ APP',
    legalTitle: 'Financial Data Notice',
    legalSubtitle: 'SIGNUM HQ is a market data app for education and research.',
    legalBody:
      'Indicators, AI summaries, and notifications in this app are not investment advice or buy/sell recommendations. Accuracy, returns, and loss avoidance are not guaranteed. All investment decisions remain your responsibility.',
    legalStep: '1 / 2 · Required notice',
    alertStep: '2 / 2 · Notifications',
    bullets: [
      'Not investment advice or a buy/sell recommendation.',
      'For education, research, and market-data reference only.',
      'Accuracy, returns, and loss avoidance are not guaranteed.',
      'Watching ads unlocks data access only; it does not imply profit potential.',
    ],
    ack: 'I confirm that I have read and agree to the SIGNUM HQ app terms and financial disclaimer.',
    terms: 'App Terms',
    privacy: 'App Privacy Policy',
    continue: 'Continue',
    back: 'Back',
    start: 'Start',
    alertTitle: 'Report Alerts',
    alertSubtitle: 'Get notified when closing reports and major market briefings are generated.',
    alertBody:
      'Notifications are informational reminders. They are not personalized investment recommendations or trading signals, and can be changed in settings at any time.',
    alertPills: [
      { title: 'Closing Reports', text: 'Sector and key ticker briefings' },
      { title: 'Market Briefs', text: 'Risk and macro summaries' },
      { title: 'Data Unlocks', text: 'Ad-supported preview access' },
    ],
  },
  ja: {
    kicker: 'SIGNUM HQ APP',
    legalTitle: '金融データに関する注意',
    legalSubtitle: 'SIGNUM HQは教育とリサーチのための市場データアプリです。',
    legalBody:
      '指標、AI要約、通知は投資助言または売買推奨ではありません。正確性、収益、損失回避は保証されず、すべての投資判断と責任は利用者本人にあります。',
    legalStep: '1 / 2 · 必須確認',
    alertStep: '2 / 2 · 通知設定',
    bullets: [
      '投資助言または売買推奨ではありません。',
      '教育、リサーチ、市場データの参照用です。',
      '正確性、収益、損失回避を保証しません。',
      '広告視聴はデータアクセスを解除するだけで、利益可能性を示すものではありません。',
    ],
    ack: 'SIGNUM HQアプリ利用規約および金融データに関する注意を読み、同意します。',
    terms: 'アプリ利用規約',
    privacy: 'アプリプライバシーポリシー',
    continue: '続ける',
    back: '戻る',
    start: '開始',
    alertTitle: 'レポート通知',
    alertSubtitle: '引け後レポートや主要な市場ブリーフィングが生成されたときに通知を受け取れます。',
    alertBody:
      '通知は情報提供目的のリマインダーです。個別の投資推奨や取引シグナルではなく、いつでも端末設定で変更できます。',
    alertPills: [
      { title: '引け後レポート', text: 'セクターと主要銘柄のブリーフィング' },
      { title: '市場ブリーフ', text: 'リスクとマクロの要約' },
      { title: 'データ解除', text: '広告サポート付きプレビュー案内' },
    ],
  },
};

/**
 * 푸시 권한을 요청하고, 허용되면 토큰을 서버에 등록한다(네이티브만). 옛 흐름의 [시작하기]와 새 흐름의 [알림 받기]가 같은 함수를 쓴다.
 * 돌려주는 값: 'granted' · 'denied' · 'na'(네이티브가 아니거나 플러그인이 없다) — 계측(onb_perm)에만 쓴다.
 * (finish() 안에 있던 코드를 그대로 옮겼다 — 동작은 같다.)
 */
export async function requestPushAndRegister(quiet = false): Promise<PushResult> {
  let result: PushResult = 'na';
  // Request push notification permissions (native only)
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const platform = Capacitor.getPlatform();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      // @ts-ignore — @capacitor/push-notifications is installed at native build time
      const PushMod: any = await import('@capacitor/push-notifications');
      const PushNotifications = PushMod.PushNotifications;

      // The server routes by platform: Android sends the FCM token that the
      // 'registration' event yields, iOS sends the raw APNs hex token and the
      // server pushes to APNs directly with the .p8 key. (FCM->iOS silently
      // failed in this Capacitor+Firebase setup, which is why iOS moved off it.)
      // @capacitor-community/fcm is therefore dead weight in both binaries, but
      // AppDelegate.swift still imports FirebaseCore/FirebaseMessaging through it,
      // so dropping the package breaks the iOS build. Removing it means editing
      // the push-registration path of a live app — worth doing, but only with a
      // real-device push test, which a simulator cannot give us. Left in place.
      const postToken = (token: string, attempt = 0) => {
        if (!token) return;
        saveDevicePushToken(token);
        // Retry with backoff: a single fire-and-forget POST is lost if the
        // first-launch network blips, and onboarding never re-runs — so the
        // device would never register. Retry a few times before giving up.
        // ★2026-10-13 «내 종목 이상 신호»: 기기의 내 종목 이름 목록(최대 100)·시간대·알림 권한(허용됨)을 같은 등록 POST 에 얹는다(lib/app/signalSync)
        const extras = signalSyncExtras();
        fetch('/api/push/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            platform,
            locale: resolveAppLocale(),
            preferences: readStoredPushPrefs() ?? undefined,
            ...extras,
            notifPerm: true,
          }),
        })
          .then(res => {
            if (!res.ok) throw new Error(`register ${res.status}`);
            markSignalSynced(extras.tickers, token);
          })
          .catch(() => {
            if (attempt < 4) {
              setTimeout(() => postToken(token, attempt + 1), 2000 * (attempt + 1));
            }
          });
      };

      // ★12/19 quiet — iOS [나중에]: 권한 창 없이 «조용히 배달»(provisional)만 받는다(앱 안 QuietPush 플러그인, 1.10.13~).
      //   플러그인이 없는 옛 앱·안드·이미 정해진 권한은 아무것도 하지 않는다(창을 띄우지 않는다).
      let receive: string;
      if (quiet) {
        if (platform !== 'ios' || !Capacitor.isPluginAvailable('QuietPush')) return 'na';
        const quietPush = Capacitor.registerPlugin<{ requestProvisional(): Promise<{ status: string }> }>('QuietPush');
        const r = await quietPush.requestProvisional();
        if (r.status !== 'provisional') return 'na';
        receive = 'granted';
      } else {
        return2.permission(true);
        let permResult;
        try { permResult = await PushNotifications.requestPermissions(); }
        finally { return2.permission(false); }
        receive = permResult.receive;
      }
      result = receive === 'granted' ? 'granted' : 'denied';
      if (receive === 'granted') {
        // Attach listeners BEFORE register() — register() resolves the token
        // asynchronously, so a listener added afterwards can miss it.
        PushNotifications.addListener('registrationError', (err: { error: string }) => {
          console.warn('[Push] registration error:', err?.error);
        });

        // The 'registration' event value is the device token: an FCM token on
        // Android, the raw APNs token on iOS. The server routes by platform
        // (Android → FCM, iOS → APNs directly), so both just post the value.
        PushNotifications.addListener('registration', (token: { value: string }) => {
          console.log('[Push] token registered (' + platform + ')');
          postToken(token.value);
        });

        await PushNotifications.register();
      }
    }
  } catch {
    // Push not available (web preview or plugin missing)
  }
  return result;
}

export function AppFirstRunOnboarding({ onExistingGateSwitch, onNewGatePaywalls }: {
  onExistingGateSwitch: (on: boolean) => void;
  onNewGatePaywalls?: (policy: NewGatePaywalls) => void;
}) {
  const urlLocale = useLocale();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [notifStock, setNotifStock] = useState<NotifStock | null>(null);
  const mystock = notifStock ? 1 : 0;
  const [step, setStep] = useState<OnbStep>('legal');
  const [accepted, setAccepted] = useState(false);
  // ★11/26 안드 앱만 — 체크 상자 없이 «동의하고 계속» 한 번 누름(lib/app/legalOneTap · 끄기 ANDROID_ONE_TAP_LEGAL). 마운트 때 정해 첫 그림부터 반영.
  //   체크 상자(ackRef)를 그리지 않으므로 고정 체크 줄 판정(measureLegalAckCovered)은 «모름» → 고정 줄도 안 뜬다
  const [oneTap, setOneTap] = useState(false);
  // 안드에서는 주소가 기기 언어로 교체되기 전에도 같은 번역으로 고지와 링크를 그릴 수 있다.
  const locale = visible && oneTap ? resolveAppLocale() : urlLocale;
  const copy = COPY[locale] ?? COPY.en;
  const [oneTapTouched, setOneTapTouched] = useState(false);
  const agreeRef = useRef<HTMLButtonElement | null>(null);
  // ★11/16 첫 실행을 «이번에» 마쳤다(네이티브) → 체험 페이월 판정 1회. 이미 마친 기기·문서 경로는 켜지지 않는다
  const [trialPaywall, setTrialPaywall] = useState(false);
  const [finishedRun, setFinishedRun] = useState(finishedHardGateRun);
  const [run, setRun] = useState<HardGateRun | null>(null);
  const phase = useSyncExternalStore(reverse24.subscribe, reverse24.phase, () => 'off' as const);
  const reverseArm = phase === 'active' || phase === 'expired' || phase === 'done';
  // 관문 설정·무료 종목 준비와 병렬. 재마운트에도 같은 실행의 응답과 마침 여부를 쓴다.
  const [day0Switch, setDay0Switch] = useState<{ attempt: Day0Attempt; on: boolean } | null>(null);
  const [resumeRun, setResumeRun] = useState<HardGateRun | null>(null);
  const day0Run = day0Target(run, shellPlatform()) ? run : resumeRun === run ? resumeRun : null;
  const day0 = day0Run && day0Switch?.attempt.run === day0Run ? day0Switch : null;
  useEffect(() => {
    if (!day0Run) return;
    let live = true;
    const attempt = day0Attempt(day0Run);
    void attempt.enabled.then(on => {
      if (live && hardGateRuns.current === day0Run) setDay0Switch({ attempt, on });
    });
    return () => { live = false; };
  }, [day0Run]);
  const gateFinished = !!run && run === finishedRun;
  const [settings, setSettings] = useState<{ run: HardGateRun; config: Awaited<ReturnType<typeof hardGateConfig>> } | null>(null);
  const config = settings && settings.run === run ? settings.config : null;
  const delayedCohort = !!run && config?.on === true;
  const due = run && config && !config.readFailed ? hardGateDue(run, config.delay) : 'pass';
  // ★12/19 대표 «2~3번까지는 광고만» — 신규 설치가 관문 회차 전이면 자동 체험·재제안 결제 화면을 띄우지 않는다.
  // ★12/20 설정 읽기가 실패했고 저장값도 없는 신규 설치의 1~2회차(횟수 모름 포함)는 관문 전 회차로 «닫힌 쪽»으로 둔다 —
  //   예전에는 {on:false} 로 읽혀 하루 1회·재제안·첫 실행 체험 결제 화면이 열릴 수 있었다. 3회차 이상·기존 설치는 그대로.
  const readFailClosed = !!run && !!config?.readFailed && gateConfigUnresolved(run) && (run.count === null || run.count <= 2);
  const preGate = (delayedCohort && due === 'pass') || readFailClosed;
  const [onboarded, setOnboarded] = useState(false);
  const afterOnboarding = trialPaywall || onboarded;
  const isDocumentRoute = pathname?.includes('/app-view/terms') ||
    pathname?.includes('/app-view/privacy') ||
    pathname?.includes('/app-view/onboarding');
  const { reverseSheet, waitingForStore } = useReverse24Offer(phase, afterOnboarding && !visible,
    !!(run && config && afterOnboarding && !visible && pathname && !isDocumentRoute), locale);
  const reverseHold = phase === 'active' || phase === 'expired' || !!reverseSheet;
  const scheduledGateSwitch = reverseHold ? false : run && !config ? null : delayedCohort && !gateFinished && due !== 'pass';
  const [existing, setExisting] = useState(false);
  const gateStarted = useRef<number | null>(null);
  const [gateSheet, setGateSheet] = useState<GateSheet | null>(null);
  const sheetOpen = useRef(false);
  useLayoutEffect(() => { sheetOpen.current = gateSheet !== null; }, [gateSheet]);
  const finishGate = useCallback(() => {
    if (gateRetry.judging(hardGateRuns.current)) gateRetry.settle(hardGateRuns.current, 'off');
    reportGateUnopened(hardGateRuns.current, 'hg_nr_closed');
    finishedHardGateRun = hardGateRuns.current;
    setFinishedRun(finishedHardGateRun);
    setGateSheet(null);
    setTrialPaywall(false);
  }, []);
  // 첫 실행 «가치 먼저»(v2) — 끄기 스위치(레디스 onb2:off)를 읽는다. 아직 모르면 null → 첫 그림은 v2 로 가정하고,
  // 법적 고지 [계속]을 누를 때 읽기가 끝나기를 기다린다(onLegalNext). 못 읽으면 옛 흐름(legacy).
  const [advancing, setAdvancing] = useState(false);
  // 네이티브 첫 실행: 기기 언어로 바뀌기를 기다리다 시간 상한(ONB_LOCALE_WAIT_MS)이 지났다 → 지금 언어로 법적 고지를 띄운다
  const [localeWaitOver, setLocaleWaitOver] = useState(false);
  const legalDoneCounted = useRef(false);
  const resumeAgreement = useRef(false);
  // ★11/17 회색 [계속]을 누르면 동의 체크 줄로 데려간다(lib/app/legalNudge) — 패널(스크롤)·체크 줄·붙박이 버튼 줄
  const panelRef = useRef<HTMLElement | null>(null);
  const ackRef = useRef<HTMLLabelElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const nudgeCounted = useRef(false);
  // ★11/19 진짜 체크 줄이 버튼 줄 뒤(화면 밖)면 같은 체크 줄을 [계속] 바로 위에 고정해 그린다(lib/app/legalNudge legalPinNext) — 같은 accepted 상태
  const [pinAck, setPinAck] = useState(false);
  const pinRef = useRef<HTMLLabelElement | null>(null);
  const pinCounted = useRef(false);
  // ★11/20 법적 고지 진단 계측(lib/app/legalDiag) — 실행당 한 번씩: 화면 만짐 · 동의 체크 · 마치기 전 앱 떠남
  const tapCounted = useRef(false);
  const checkCounted = useRef(false);
  const hideCounted = useRef(false);
  // 설정 읽기를 기다리는 동안 동의를 풀었는지 — 기다린 뒤 «지금» 값으로 다시 본다(onLegalNext)
  const acceptedRef = useRef(accepted);
  acceptedRef.current = accepted;
  // ★12/8 설정을 기다리는 사이 이 화면이 내려갔으면(언어 자가 이동 재마운트 등) 마침을 세지도 단계를 바꾸지도 않는다 —
  //   새로 올라온 화면이 법적 고지에 머무는데 «마침»만 기록되던 불일치(관문 c28 1차)
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    setMounted(true);
    let show = false;
    let marked = false;
    let classified = false;
    const detect = (resume = false) => {
      const platform = observeFunnelPlatform();
      if (document.visibilityState !== 'hidden') void return2.enter(localStore(), sessionStore(), platform);
      let fresh = false;
      if (!classified && platform !== 'web') {
        if (!hardGateRuns.current) flushPreviousGateReach();
        const cohort = hardGateCohort(localStore(), show, () => reportHardGateSkip(hardGateRuns.current, 'hg_off_mark'));
        classified = true;
        fresh = cohort === 'new';
        marked = cohort !== 'existing';
        setExisting(!marked);
        if (cohort === 'new') trackFunnel('fr_judge', { src: 'hg_mark' });
      }
      if (marked) {
        const previous = hardGateRuns.current;
        const next = hardGateRuns.enter(localStore(), resume);
        // 회차를 정한 직후 첫 요청을 시작한다. 아래 효과와 같은 약속을 공유한다.
        if (platform === 'android' && isAppInForeground()) void hardGateConfig();
        void reverse24.enter(next, localStore(), fresh, platform, () => trackFunnel('reverse24_assign', { src: 'app' }));
        // 첫 회차 객체가 생기기 전에 기록한 표식 실패도 같은 실행의 사유다.
        if (previous && previous !== next) {
          flushPreviousGateReach();
          skipReported = false;
        }
        if (previous !== next || !resume) {
          setResumeRun(day0ResumeTarget(next, localStore()) ? next : null);
        }
        if (resume && day0Activity(next, true)) {
          setDay0Switch(current => current?.on && current.attempt.run === next ? { ...current } : current);
        }
        setRun(next);
      }
    };
    try {
      const acceptedBefore = window.localStorage.getItem(STORAGE_KEY) === 'accepted';
      show = !isDocumentRoute && !acceptedBefore;
      setOnboarded(acceptedBefore);
      detect();
    } catch {
      show = false;
    }
    const foreground = () => detect(true);
    const background = () => {
      return2.leave();
      if (marked) {
        hardGateRuns.leave();
        if (hardGateRuns.current) day0Activity(hardGateRuns.current, false);
      }
    };
    const visibility = () => { if (document.visibilityState === 'hidden') background(); else foreground(); };
    if (document.visibilityState === 'hidden') background();
    // 늦게 주입되는 네이티브 브리지와 중복 복귀 이벤트를 모두 처리한다.
    const retry = !classified ? window.setTimeout(() => detect(), 2000) : undefined;
    document.addEventListener('app:resume', foreground);
    document.addEventListener('app:pause', background);
    document.addEventListener('visibilitychange', visibility);
    setOneTap(legalOneTapOn(shellPlatform()));
    setVisible(show);
    // 언어 자가 이동(/en → /ko·/ja)으로 다시 마운트됐으면 직전 언어에서의 진행(동의 체크·단계)을 이어 간다(onboardingConfig 의 draft 주석)
    if (show) {
      const android = legalOneTapOn(shellPlatform());
      const restored = android ? androidProgress(localStore()) : null;
      const draft = restored ?? (android ? pendingAndroidAgreement(sessionStore()) : null)
        ?? readOnbDraftForLocaleSwitch(sessionStore(), locale);
      resumeAgreement.current = android && draft?.awaitingMode === true;
      if (draft) {
        setAccepted(draft.accepted);
        setNotifStock(draft.stock ?? null);
        setStep(draft.step);
        // 이전 실행에서 마친 고지를 언어별 마침으로 다시 세지 않는다.
        if (!restored && draft.step !== 'legal') legalDoneCounted.current = true;
      }
    }
    return () => {
      if (retry !== undefined) window.clearTimeout(retry);
      document.removeEventListener('app:resume', foreground);
      document.removeEventListener('app:pause', background);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [isDocumentRoute, urlLocale]);

  useEffect(() => {
    if (!run) return;
    let alive = true;
    gateStarted.current = null;
    const start = () => {
      if (run !== hardGateRuns.current || (shellPlatform() === 'android' && !isAppInForeground())) return;
      stop();
      void hardGateConfig().then(config => {
        if (alive && run === hardGateRuns.current) {
          reverse24.decideGate();
          setSettings({ run, config });
        }
      });
    };
    const stop = () => {
      document.removeEventListener('visibilitychange', start);
      document.removeEventListener('app:resume', start);
    };
    document.addEventListener('visibilitychange', start);
    document.addEventListener('app:resume', start);
    start();
    return () => { alive = false; stop(); };
  }, [run]);

  // 네이티브 첫 실행에서 URL 언어(/en)가 아직 기기 언어(/ko·/ja)가 아니면 법적 고지 대신 중립 로딩을 그린다(onbLocalePending 주석)
  const localePending = mounted && visible && !isDocumentRoute && !localeWaitOver
    && onbLocalePending({ native: isNativeShell(), urlLocale: locale, desired: resolveAppLocale() });
  useEffect(() => {
    if (!localePending) return;
    const timer = setTimeout(() => setLocaleWaitOver(true), ONB_LOCALE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [localePending]);

  // 언어 이동 중에는 세션 초안을 유지한다.
  useEffect(() => {
    if (!mounted || !visible || isDocumentRoute) return;
    writeOnbDraft(sessionStore(), { accepted, step, loc: locale, stock: step === 'notif' ? notifStock ?? undefined : undefined,
      ...(oneTap && advancing && step === 'legal' && { awaitingMode: true as const }) });
  }, [mounted, visible, isDocumentRoute, accepted, step, locale, notifStock, oneTap, advancing]);

  useEffect(() => {
    if (!mounted) return;

    document.documentElement.classList.toggle('app-onboarding-open', visible);

    let cancelled = false;
    (async () => {
      try {
        const { Capacitor } = await import('@capacitor/core');
        if (!Capacitor.isNativePlatform() || cancelled) return;

        const { adManager } = await import('@/services/adManager');
        await adManager.setBannerSuppressed(visible);
      } catch {
        // Web preview or plugin unavailable.
      }
    })();

    return () => {
      cancelled = true;
      document.documentElement.classList.remove('app-onboarding-open');
    };
  }, [mounted, visible]);

  // Re-register the push token on EVERY app launch (not just onboarding). Onboarding
  // runs once, so if the server pruned a device token (e.g. the old APNs env bug) or
  // the token rotated, the device would never come back. This re-posts the current
  // token each launch when permission is already granted (does NOT prompt — the first
  // grant stays with onboarding). Idempotent. Native only → web/App Store unaffected.
  useEffect(() => {
    if (!mounted) return;
    let cancelled = false;
    (async () => {
      try {
        const { Capacitor } = await import('@capacitor/core');
        if (!Capacitor.isNativePlatform() || cancelled) return;
        const platform = Capacitor.getPlatform();
        // @ts-ignore — @capacitor/push-notifications is installed at native build time
        const PushMod: any = await import('@capacitor/push-notifications');
        const PushNotifications = PushMod.PushNotifications;
        const perm = await PushNotifications.checkPermissions();
        if (perm?.receive !== 'granted') {
          // ★2026-10-13 시스템 알림 권한이 꺼져 있다고만 서버에 알린다(권한을 묻지 않는다) — 서버는 이 기기에 «내 종목 이상 신호»를 보내지 않는다.
          //   저장된 토큰이 있을 때만(옛 등록 기기). 서버는 모르는 토큰이면 새로 만들지 않는다.
          try {
            const saved = window.localStorage.getItem('signumhq.push.token');
            if (saved && !cancelled) {
              markPushPermOff();
              fetch('/api/push/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: saved, notifPerm: false }) }).catch(() => {});
            }
          } catch { /* 저장소 없음 */ }
          return;
        }
        if (cancelled) return;

        const postToken = (token: string, attempt = 0) => {
          if (!token) return;
          saveDevicePushToken(token);
          // ★2026-10-13 내 종목 이름 목록·시간대·알림 권한(허용됨)도 함께 — 서버가 «내 종목 이상 신호»에 쓴다(lib/app/signalSync)
          const extras = signalSyncExtras();
          fetch('/api/push/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // ★2026-10-12 저장된 알림 선호(설정에서 만졌을 때만)를 함께 — 서버는 새 토큰만 기본값 true, 기존 선호는 지킨다(lib/push/prefs)
            body: JSON.stringify({ token, platform, locale: resolveAppLocale(), preferences: readStoredPushPrefs() ?? undefined, ...extras, notifPerm: true }),
          })
            .then(res => { if (!res.ok) throw new Error(`register ${res.status}`); markSignalSynced(extras.tickers, token); })
            .catch(() => { if (attempt < 4) setTimeout(() => postToken(token, attempt + 1), 2000 * (attempt + 1)); });
        };

        PushNotifications.addListener('registration', (token: { value: string }) => {
          postToken(token.value);
        });
        await PushNotifications.register();
      } catch {
        // web preview / plugin unavailable
      }
    })();
    return () => { cancelled = true; };
  }, [mounted]);

  // 설정은 «보이는 동안만» 읽는다(이미 마친 기기는 요청 0). 동의 체크를 누르면 바로 가치 단계 데이터 미리받기가 시작된다(아래 prefetch)
  const cfgMode: OnbMode | null = useOnbMode(mounted && visible && !isDocumentRoute);
  const mode: OnbMode = step === 'alert' ? 'legacy' : cfgMode ?? 'v2';

  // 모드를 기다리다가 동의를 풀었거나 화면이 내려가면 진행하지 않는다.
  const onLegalNext = async () => {
    if (advancing || !acceptedRef.current) return;
    setAdvancing(true);
    const m = cfgMode ?? (await loadOnbMode());
    if (!alive.current) return;
    setAdvancing(false);
    if (!acceptedRef.current) return;
    if (!legalDoneCounted.current) { legalDoneCounted.current = true; trackFunnel('onb_done', { src: 'onb_legal' }); }
    setStep(stepAfterLegal(m));
    if (oneTap) saveAndroidProgress(localStore(), { accepted: true, step: stepAfterLegal(m), loc: locale });
  };
  useEffect(() => {
    if (!resumeAgreement.current || !oneTap || !visible || !accepted || step !== 'legal' || isDocumentRoute) return;
    resumeAgreement.current = false;
    void onLegalNext();
  }, [oneTap, visible, accepted, step, isDocumentRoute]);

  // ★11/19 고정 체크 줄 판정 — 법적 고지가 그려진 동안만, 그리기 전에(useLayoutEffect · 한 번 띄우면 이 단계 동안 유지 → 다시 재지 않는다)
  const legalOn = mounted && visible && !isDocumentRoute && !localePending && step === 'legal';
  useLayoutEffect(() => {
    if (!legalOn) { setPinAck(false); return; }
    if (pinAck) return;
    const check = () => setPinAck((prev) => legalPinNext(prev, true, measureLegalAckCovered(panelRef.current, ackRef.current, actionsRef.current)));
    check();
    const panel = panelRef.current;
    let ro: ResizeObserver | null = null;
    try {
      window.addEventListener('resize', check);
      panel?.addEventListener('scroll', check, { passive: true });
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(check);
        if (panel) ro.observe(panel);
        if (ackRef.current) ro.observe(ackRef.current);
      }
    } catch { /* 관찰 실패 — 첫 판정만 */ }
    return () => {
      try { window.removeEventListener('resize', check); panel?.removeEventListener('scroll', check); ro?.disconnect(); } catch { /* 무시 */ }
    };
  }, [legalOn, pinAck]);
  useEffect(() => {
    if (legalOn && oneTap && agreeRef.current) return markLegalReady(agreeRef.current);
  }, [legalOn, oneTap]);

  // 계측: 고정 체크 줄이 보였다 — 실행(세션)당 한 번(onb_nudge 와 같은 가드 · 하루 합계 · 식별자 없음)
  useEffect(() => {
    if (!pinAck || pinCounted.current) return;
    pinCounted.current = true;
    if (claimOnbShow('onb_pin', sessionStore())) trackFunnel('onb_pin', { src: 'onb_legal' });
  }, [pinAck]);

  // 계측: 단계가 보였다 — 실행당 단계마다 한 번(하루 합계만 · 식별자 없음)
  const shownSteps = useRef(new Set<string>());
  useEffect(() => {
    if (!mounted || !visible || isDocumentRoute || localePending) return;
    const src = stepSrc(step, mode);
    if (shownSteps.current.has(src)) return;
    shownSteps.current.add(src);
    // 언어 자가 이동(/en → /ko·/ja)으로 다시 마운트돼도 실행당 한 번만 센다(claimOnbShow 주석)
    let ss: Storage | null = null;
    try { ss = window.sessionStorage; } catch { /* 저장소 차단 */ }
    if (!claimOnbShow(src, ss)) return;
    trackFunnel('onb_show', src === 'onb_notif' ? { src, detail: { mystock } } : { src });
    // ★11/20 법적 고지 노출의 언어별 몫 · 이 기기가 전에도 본 노출(재실행)인지 — 같은 가드 안에서 함께 센다
    if (src === 'onb_legal') {
      const ls = legalLocaleSrc(locale);
      rememberLegalShownLocale(ss, ls);   // 마침도 같은 언어에 센다(언어 자가 이동 뒤 마쳐도)
      trackFunnel('onb_show', { src: ls });
      if (legalSeenBefore(localStore())) trackFunnel('onb_show', { src: 'onb_lrep' });
    }
  }, [mounted, visible, isDocumentRoute, localePending, step, mode, locale, mystock]);

  // ★11/20 법적 고지 진단 — 떠 있는 동안 화면을 한 번이라도 만졌나 · 마치기 전에 앱이 뒤로 갔나(실행당 한 번 · 하루 합계 · 식별자 없음)
  //   화면·동작에는 아무 영향이 없다(수동 관찰만 — 캡처 단계 passive 리스너, 기본 동작을 막지 않는다)
  useEffect(() => {
    if (!legalOn) return;
    const onDown = () => {
      if (tapCounted.current) return;
      tapCounted.current = true;
      if (claimOnbShow('onb_tap', sessionStore())) trackFunnel('onb_tap', { src: 'onb_legal' });
    };
    const onVis = () => {
      if (document.visibilityState !== 'hidden' || legalDoneCounted.current || hideCounted.current) return;
      hideCounted.current = true;
      if (claimOnbShow('onb_hide', sessionStore())) trackFunnel('onb_hide', { src: 'onb_legal' });
    };
    try {
      document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
      document.addEventListener('visibilitychange', onVis);
    } catch { /* 관찰 실패 — 세지 않는다 */ }
    return () => {
      try {
        document.removeEventListener('pointerdown', onDown, { capture: true });
        document.removeEventListener('visibilitychange', onVis);
      } catch { /* 무시 */ }
    };
  }, [legalOn]);
  // ★11/26 한 번 누름(안드): 화면을 처음 만지면 가치 단계 미리받기를 시작한다(아래 ValuePrefetch — 예전엔 체크 순간) · 안 만지고 떠나는 기기엔 요청 0
  useEffect(() => {
    if (!legalOn || !oneTap || oneTapTouched) return;
    const onTouch = () => setOneTapTouched(true);
    try { document.addEventListener('pointerdown', onTouch, { capture: true, passive: true, once: true }); } catch { /* 관찰 실패 — 누를 때 받는다 */ }
    return () => { try { document.removeEventListener('pointerdown', onTouch, { capture: true }); } catch { /* 무시 */ } };
  }, [legalOn, oneTap, oneTapTouched]);
  // ★11/22 안드 뒤로 가기(버튼·가장자리 스와이프)가 첫 실행 화면 위에서 눌렸다 — 앱을 닫는 대신 NativeAppProvider 가 이 이벤트를 보낸다(lib/app/onbBack)
  //   법적 고지면 회색 [계속]과 같은 강조(동의 체크 줄로 굴림·깜빡임) · 가치·알림 단계는 그대로 둔다(화면 유지) · 실행당 한 번 센다
  const backCounted = useRef(false);
  const backHandlerRef = useRef<() => void>(() => {});
  backHandlerRef.current = () => {
    // ★11/26 한 번 누름(안드): 굴리지 않고 «동의하고 계속» 버튼을 깜빡인다(동의 문장과 함께 늘 보이는 붙박이 줄)
    if (oneTap && step === 'legal' && !localePending) nudgeLegalAck(agreeRef.current, null, null, { scroll: false });
    else if (step === 'legal' && !localePending) {
      if (pinAck && pinRef.current) nudgeLegalAck(pinRef.current, null, null, { scroll: false });
      else nudgeLegalAck(ackRef.current, panelRef.current, actionsRef.current);
    }
    if (!backCounted.current) {
      backCounted.current = true;
      const src = stepSrc(step, mode);
      if (claimOnbShow('onb_back', sessionStore())) trackFunnel('onb_back', { src });
    }
  };
  const onbOpen = mounted && visible && !isDocumentRoute;
  useEffect(() => {
    if (!onbOpen) return;
    const onBack = (e: Event) => { e.preventDefault(); try { backHandlerRef.current(); } catch { /* 첫 실행 화면을 깨뜨리지 않는다 */ } };
    document.addEventListener(ONB_BACK_EVENT, onBack);
    return () => document.removeEventListener(ONB_BACK_EVENT, onBack);
  }, [onbOpen]);
  // ★11/20 동의 체크를 켰다(실행당 한 번) — 언어 자가 이동 재마운트로 체크가 되살아나도 같은 세션이면 다시 세지 않는다
  useEffect(() => {
    if (!legalOn || !accepted || checkCounted.current) return;
    checkCounted.current = true;
    if (claimOnbShow('onb_check', sessionStore())) trackFunnel('onb_check', { src: 'onb_legal' });
  }, [legalOn, accepted]);
  // ★11/20 법적 고지 마침의 언어별 몫 — onLegalNext 가 onb_done/onb_legal 을 센 뒤 단계가 바뀌면 한 번(재마운트 되살림은 같은 세션 가드로 거른다) · 언어는 «노출 때» 언어(관문 11200634)
  useEffect(() => {
    if (step === 'legal' || !legalDoneCounted.current) return;
    const ss = sessionStore();
    if (claimOnbShow(LEGAL_LOCALE_DONE_GUARD, ss)) trackFunnel('onb_done', { src: legalDoneLocaleSrc(ss, locale) });
  }, [step, locale]);

  const tierDecision = useHardGateTier();
  const webEntitled = tierDecision === 'entitled';
  // ★12/20 관문이 뜰 수 있는 회차면 앱 시작 즉시 화면 모듈을 받기 시작한다(설정 읽기와 병렬 · 안드·iOS · 웹 PRO 제외).
  //   예전에는 안드에서 저장값이 «관문 회차»일 때만 미리 받았고, 그 밖에는 설정 도착 뒤 판정 때 받기 시작했다.
  useEffect(() => {
    if (!run || run !== hardGateRuns.current || webEntitled) return;
    const platform = shellPlatform();
    if ((platform === 'android' || platform === 'ios') && gatePrefetchWanted(run)) {
      gateChunk.prefetch(src => trackFunnel('fr_judge', { src }));
    }
  }, [run, webEntitled]);
  useEffect(() => {
    if (reverseHold || !delayedCohort || !run || reportedRuns.has(run)) return;
    reportedRuns.add(run);
    if (run.count === config?.delay) {
      watchGateReach(run);
      trackFunnel('fr_judge', { src: 'hg_reach3' });
    }
    if (due === 'pass' && (run.count === 1 || run.count === 2)) trackFunnel('fr_judge', { src: 'hg_pass12' });
  }, [reverseHold, delayedCohort, run, due, config]);

  // 신규 관문을 준비하거나 웹 PRO인 동안 자동 페이월이 그 위에 열리지 않게 한다.
  // 유예 중 두 번째 실행부터는 하루 한 번 페이월의 기존 자격·날짜 규칙을 쓴다.
  // 다음 회차의 설정을 읽는 동안 이미 열린 결제 화면은 유지한다.
  // 설정 대기 중에는 다른 자동 제안을 막되 정규 관문 여부가 확정돼야 S1 판정을 시작한다.
  // ★12/17 S1 은 «안내를 마친 순간 이미 S1 로 확정»이고 정규 관문 스위치가 켜져·읽힌 회차에서만(늦은 응답·관문 꺼짐·읽기 실패는 기존 흐름).
  const s1AtFinish = useRef<{ run: HardGateRun; ok: boolean } | null>(null);
  if (afterOnboarding && run && s1AtFinish.current?.run !== run) s1AtFinish.current = { run, ok: phase === 's1' };
  const s1 = phase === 's1' && run?.count === 1 && due === 'pass' && config?.on === true && !config.readFailed
    && !(s1AtFinish.current?.run === run && !s1AtFinish.current.ok);
  const judgingS1 = s1 && !s1Results.has(run);
  const { confirmedFree, loading } = useTier();
  const statusUnknown = config?.readFailed || (tierDecision === 'revenuecat' && (loading || !confirmedFree));
  const oneStockTarget = !reverseArm && !gateFinished && ((s1 && !!config) || oneStockRun(run, config, shellPlatform()));
  const prepareNow = !judgingS1 || (afterOnboarding && !visible && !isDocumentRoute && !statusUnknown);
  const oneStock = useOneStockOffer(run, oneStockTarget && tierDecision === 'revenuecat' && prepareNow,
    config?.ask === true && config.delay === 2, config?.ask === true, judgingS1 ? 's1' : s1 ? 'settled' : 'normal');
  const sample = oneStock.prepared;
  // 표시를 결정한 상품은 복원·결제 중에도 유지한다. 재마운트 때는 같은 회차의 결과를 따른다.
  const [s1Sheet, setS1Sheet] = useState<(NonNullable<typeof sample> & { gateValue: GateValue | null }) | 'done' | null>(null);
  const s1Pending = s1 && afterOnboarding && s1Sheet !== 'done' && (s1Sheet?.run === run || !s1Results.has(run));
  // 기존 체험 판정을 대체하는 무료 종목 세션에서만 A·C를 day0으로 바꾼다.
  const day0Eligible = !s1 && oneStock.replaceTrial && !!sample?.session && scheduledGateSwitch === false && day0?.attempt.completed;
  const day0Active = day0Eligible && day0?.on;
  useLayoutEffect(() => {
    // A·C는 자동 제안 소유자에게 양보한다. 잠긴 기능 B와 두 번째 종목은 그대로다.
    if (s1 && run) oneStockProgress(run).s1 = true;
    if (day0Active && day0Run) {
      oneStockProgress(day0Run).day0 = true;
      rememberDay0(day0Run, localStore());
    }
  }, [day0Active, day0Run, s1, run]);
  useEffect(() => {
    if (!day0Eligible || !day0 || day0.on || day0.attempt.reported.has('d0_off')) return;
    day0.attempt.reported.add('d0_off');
    trackFunnel('fr_judge', { src: 'd0_off' });
  }, [day0, day0Eligible]);
  useEffect(() => {
    if (reverseArm || !run || !config || run.count !== 1 || !config.on || due !== 'pass') return;
    const platform = shellPlatform();
    if (platform !== 'ios' && platform !== 'android') return;
    reportOneStockWhy(run, config.oneStock ? 'os_target' : config.oneStockRead === 'off' ? 'os_switch_off' : 'os_switch_fail');
  }, [reverseArm, run, config, due]);
  useEffect(() => {
    if (run && oneStockTarget && tierDecision !== 'loading' && tierDecision !== 'revenuecat') reportOneStockWhy(run, 'os_tier');
  }, [run, oneStockTarget, tierDecision]);
  useEffect(() => {
    if (!run || !sample || sample.run !== run) return;
    reportOneStockWhy(run, sample.session ? 'os_session' : sample.fallback ? 'os_fallback'
      : adPassGranted(adPassDay()) ? 'os_adpass' : 'os_skip');
  }, [run, sample]);
  const ask = sample?.session?.ask;
  const sampleGate = !!sample?.session?.gated || !!ask;
  const gateSwitch = sampleGate || scheduledGateSwitch;
  const gateActive = afterOnboarding && (gateSwitch ?? (gateSheet !== null));
  const adPass = useHardGateAdPass(gateActive);
  useEffect(() => {
    if (!run || run !== hardGateRuns.current || shellPlatform() !== 'android' ||
        webEntitled || adPass.passed || gateFinished || reverseHold) return;
    // 안내 중에는 화면 모듈만 준비한다. 상품과 체험 자격은 표시 판정 때 함께 읽는다.
    if (!scheduledGateSwitch && !(judgingS1 && visible)) return;
    void gateChunk.get().catch(() => {});
  }, [run, scheduledGateSwitch, judgingS1, visible, webEntitled, adPass.passed, gateFinished, reverseHold]);
  // 유예 회차에는 화면 파일만 미리 받는다. 가격·체험 자격은 관문 회차에서만 읽는다.
  useEffect(() => {
    if (!run || (run.count !== 1 && run.count !== 2) || shellPlatform() !== 'android' ||
        !config?.on || due !== 'pass' || !afterOnboarding || visible || isDocumentRoute ||
        reverseHold || s1 || oneStockTarget || webEntitled || loading || !confirmedFree) return;
    return onGateIdle(() => {
      const connection = (window.navigator as (Navigator & { connection?: { saveData?: boolean } }) | undefined)?.connection;
      if (connection?.saveData || run !== hardGateRuns.current || !isAppInForeground() || adPassGranted(adPassDay()) || gateAccessActive()) return;
      void gateChunk.get().catch(() => {});
    });
  }, [run, config, due, afterOnboarding, visible, isDocumentRoute, reverseHold, s1, oneStockTarget, webEntitled, loading, confirmedFree]);
  const published = afterOnboarding && !s1Pending && !adPass.passed && !webEntitled
    ? (gateActive ? gateSheet?.blockedSession : null) ?? sample?.session ?? null : null;
  usePublishedOneStock(published);
  const { start: autoOpen, openS1Stock, pending: autoOpening } = useOneStockAutoOpen(run, oneStockTarget && (s1 || config?.freshOneStock === true), pathname, afterOnboarding,
    webEntitled || adPass.passed || gateActive || !!(sample && !sample.session), published);
  const s1Skip = webEntitled ? 's1_pro' : statusUnknown ? 's1_status' : oneStock.skip;
  // 담고 계속 뒤 상품과 병렬로 시작한다. 복귀해도 같은 회차의 응답을 기다린다.
  const cardRun = judgingS1 && prepareNow && !s1Skip && oneStock.foreground ? run : null;
  useEffect(() => {
    if (cardRun) void s1CardFor(cardRun, locale);
  }, [cardRun, locale]);
  useLayoutEffect(() => {
    if (!s1Pending || !config || !run || run !== hardGateRuns.current || visible) return;
    if (!s1Started.has(run)) {
      s1Started.add(run);
      trackFunnel('s1_offer_reach', { src: 's1_start' });
    }
    if (webEntitled && s1Results.has(run)) setS1Sheet('done');
    if (s1Results.has(run)) return;
    if (s1Skip) {
      reportS1(run, s1Skip);
      setS1Sheet('done');
      if (sample?.session?.available) autoOpen();
    } else if (sample?.session && cardRun === run && s1Sheet?.run !== run) {
      // 복귀로 기한을 연장하지 않는다. 타이머가 멈췄어도 기한 안에 도착한 카드만 최초 화면에 고정한다.
      const deadline = s1ReadyAt(sample) + S1_CARD_WAIT_MS;
      const remaining = deadline - Date.now();
      const request = s1CardFor(run, locale);
      const result = remaining > 0 ? withinDeadline(() => request, remaining) : Promise.race([request, null]);
      let live = true;
      void result.catch(() => null).then(card => {
        if (live && run === hardGateRuns.current && !s1Results.has(run)) {
          setS1Sheet({ ...sample, gateValue: card && card.at < deadline ? card.value : null });
        }
      });
      return () => { live = false; };
    }
  }, [s1Pending, run, config, visible, webEntitled, s1Skip, sample, autoOpen, cardRun, s1Sheet, locale]);
  // 화면에 걸림은 무료 종목 세션마다 한 번(긴 복귀로 회차가 바뀌어도 같은 세션이면 다시 세지 않는다).
  useEffect(() => {
    if (!published || publishedSessions.has(published)) return;
    publishedSessions.add(published);
    trackFunnel('onestock_why', { src: 'os_pub' });
  }, [published]);
  useLayoutEffect(() => {
    if (!pathname?.endsWith('/app-view/cmd')) published?.takeCardTarget();
  }, [pathname, published]);
  useLayoutEffect(() => {
    if (!day0Run || !pathname) return;
    const progress = oneStockProgress(day0Run);
    if (!isDay0Dashboard(pathname)) { progress.navigating = false; return; }
    const leave = () => { progress.navigating = true; };
    document.addEventListener('app:dashboard-leave', leave);
    return () => document.removeEventListener('app:dashboard-leave', leave);
  }, [day0Run, pathname]);
  const readDetail = useRef<OneStockSession | null>(null);
  useLayoutEffect(() => {
    if (!published?.askEnabled) { readDetail.current = null; return; }
    if (pathname?.endsWith('/app-view/cmd')) {
      if (published.ticker) readDetail.current = published;
    } else if (pathname && readDetail.current === published) {
      readDetail.current = null;
      published.requestAsk('a');
    }
  }, [pathname, published, published?.ticker]);

  const competingSheet = useDashboardAsk(published, pathname);

  const [askValue, setAskValue] = useState<GateValue | null>(null);
  useEffect(() => {
    if (!published || !config?.ask) return;
    let alive = true;
    void readGateValue(locale, true, myGateTickers()).then(value => { if (alive) setAskValue(value); });
    return () => { alive = false; };
  }, [published, locale, config?.ask]);
  useLayoutEffect(() => {
    if (sampleGate && !adPass.passed && sample?.Sheet && sample.plans) {
      setGateSheet({ Sheet: sample.Sheet, offers: sample.plans.offers, annualOn: sample.plans.annualOn,
        ask, gateValue: null, oneStockTicker: sample.session?.ticker, blockedSession: sample.session });
    }
  }, [sampleGate, ask, sample, adPass.passed]);
  const paywalls: NewGatePaywalls = s1 || reverseHold || adPass.passed || readFailClosed ? 'none' : !run || config?.on === false || config?.delay === 1 || gateFinished ? 'normal'
    // ★12/19 대표 «2~3번 들어올 때까지는 광고만, 그 다음에 체험» — 관문 전 회차(1~2회차)는 하루 1회 자동 결제 화면도 띄우지 않는다.
    // 사용자가 잠긴 기능을 눌러 여는 결제 화면은 그대로다.
    : 'none';
  useEffect(() => {
    onNewGatePaywalls?.(paywalls);
    return () => onNewGatePaywalls?.('normal');
  }, [paywalls, onNewGatePaywalls]);

  useEffect(() => {
    if (afterOnboarding && run && config?.on === false && !config.readFailed && due !== 'pass') {
      reportHardGateSkip(run, 'hg_off_switch');
    }
  }, [afterOnboarding, run, config, due]);

  const legalDoc = /\/app-view\/(terms|privacy)\/?$/.test(pathname ?? '');
  // 도달 뒤의 마지막 커밋 상태만 읽는다. 잠깐의 대기 후 정상 열림은 사유로 세지 않는다.
  useEffect(() => {
    const observedRun = run ?? (existing ? hardGateRuns.current : null);
    noteGateBlocker(observedRun, gateReachBlocker({
      existing, afterOnboarding, oneStock: oneStockTarget || sampleGate, passed: adPass.passed,
      gateSwitch, legalDoc, checkingGrant: adPass.checkingGrant, tierLoading: tierDecision === 'loading',
    }));
  }, [run, existing, afterOnboarding, oneStockTarget, sampleGate, adPass.passed, gateSwitch, legalDoc, adPass.checkingGrant, tierDecision]);
  useEffect(() => () => noteGateBlocker(run, 'hg_nr_unmount'), [run]);

  // 설정이 도착하기 전에 이미 본문으로 이동했다면 첫 판정도 복귀까지 미룬다.
  // 이미 열린 시트의 약관 왕복이나 무료 종목의 명시적 잠금에는 적용하지 않는다.
  const [leavingDashboard, setLeavingDashboard] = useState(false);
  const deferScheduled = scheduledGateSwitch === true && shellPlatform() === 'android' && !sampleGate && !gateSheet &&
    !gateRetry.judging(run) && (leavingDashboard || /\/app-view\/cmd\/?$/.test(pathname ?? ''));
  const waitBeforeGate = (waitingForStore && !gateSheet) || deferScheduled;
  const checkGate = !sampleGate && gateSwitch === true && afterOnboarding && !adPass.passed;
  // ★12/20 같은 세션 1회 재시도 — 이번 회차 판정이 시간 초과로 끝났는지(재시도 예약 조건).
  const [timedOutRun, setTimedOutRun] = useState<HardGateRun | null>(null);
  const [retryRun, setRetryRun] = useState<HardGateRun | null>(null);
  const retryCheck = useRef<() => GateRetryResult | null>(() => 'gone');
  useEffect(() => {
    if (waitBeforeGate) { gateStarted.current = null; return; }
    // 재시도 판정의 결과는 한 번만 기록한다(재시도가 아니면 아무것도 하지 않는다).
    const settleRetry = (result: GateRetryResult) => { if (gateRetry.judging(run)) gateRetry.settle(run, result); };
    if (adPass.passed || !afterOnboarding || gateSwitch === false) {
      settleRetry('off');
      setGateSheet(null);
      gateStarted.current = null;
      return;
    }
    if (webEntitled) {
      if (checkGate && run) reportHardGateSkip(run, 'hg_ent_pro');
      settleRetry('off');
      // 웹 권한은 로그인 계정 소유다. 로그아웃 뒤에는 새 시간 예산으로 RC를 확인한다.
      gateStarted.current = null;
      setGateSheet(null);
      return;
    }
    const android = shellPlatform() === 'android';
    if (android && !checkGate) return;
    const judgeNow = performance.now();
    const started = gateStarted.current ??= judgeNow;
    if (!checkGate) return; // iOS는 기존처럼 설정 대기도 경과 시간에 포함
    let alive = true;
    const budget = newGateBudget(android ? 'android' : 'ios');
    const remaining = gateJudgeRemaining(judgeNow - started, budget);
    const value = readNewGateCard(locale);
    const androidRun = android ? run : null;
    const { attempt: gateAttempt, end: endJudgement } = beginGateJudgement(androidRun);
    // 재판정·카드 조회 사이에 잠긴 기능을 누르면 화면이 붙기 전부터 광고·결제 흐름이 진행 중이다.
    const retrying = gateRetry.judging(run);
    const held = () => !sheetOpen.current && (retrying
      ? !gateRetry.judging(run) || retryCheck.current() !== null
      : android && (anyPaywallMounted() || gateAccessActive()));
    // 시간 초과 뒤 재시도는 이미 센 판정 결과(hg_timeout 등)를 다시 세지 않는다. 결과는 hg_rt_* 로 센다.
    const quietRetry = () => gateRetry.judging(run) && gateRetry.kind(run) === 'to';
    void withinDeadline(async () => {
      const sheet = timeGatePhase(gateAttempt, 'chunk', gateChunk.get());
      const { module, verdict } = await prepareScheduledGate(sheet, started, gateAttempt, budget, android && retrying);
      return { Sheet: module.HardGatePaywall, ...verdict };
    }, remaining).then(async result => {
      endJudgement();
      if (!alive || !result || run !== hardGateRuns.current) return;
      settleGatePhases(gateAttempt);   // ★12/11 판정이 끝난 뒤에만 단계별 소요 비콘
      if (result.decision === 'gate') {
        // ★12/18 안드 16초 예산: 판정이 늦게 끝나 이미 다른 결제 화면이 열려 있으면 겹쳐 열지 않는다(origin/main 의 시간 초과와 같은 결과).
        if (held()) {
          reportGateUnopened(run, 'hg_nr_held');
          settleRetry('busy');
          finishGate();   // 시간 초과로 끝난 origin/main 과 같은 뒷정리
          return;
        }
        const gateValue = await value;
        if (!alive || run !== hardGateRuns.current) return;
        // 카드 값을 기다리는 동안 다른 결제 화면이 열렸으면 같은 이유로 열지 않는다.
        if (held()) {
          reportGateUnopened(run, 'hg_nr_held');
          settleRetry('busy');
          finishGate();
          return;
        }
        // 상품이 준비돼도 PRO·이용권 확인으로 표시가 취소될 수 있다. 실제 open과 함께 기록한다.
        const onShown = gateRetry.judging(run) ? () => settleRetry('open') : undefined;
        setGateSheet(previous => ({ ...result, gateValue, onShown, blockedSession: previous?.blockedSession }));
        return;
      }
      if (result.pending && sheetOpen.current) {
        reportGateUnopened(run, 'hg_nr_held');
        settleRetry('busy');
        return;
      }
      if (!quietRetry()) {
        if (result.reason && run) reportHardGateSkip(run, result.reason);
        if (result.decision !== 'off' && result.decision !== 'entitled') {
          reportGateDecision(run, result.decision);
        }
      }
      if (result.decision === 'hg_timeout') setTimedOutRun(run);
      settleRetry(result.decision === 'off' || result.decision === 'entitled' ? 'off' : 'fail');
      finishGate();
    }).catch(error => {
      endJudgement();
      if (!alive || run !== hardGateRuns.current) return;
      alive = false; // 시간 초과 뒤 도착한 스토어 응답으로 다시 열지 않는다.
      const timedOut = error?.name === 'AbortError';
      if (!quietRetry()) reportGateDecision(run, timedOut ? 'hg_timeout' : 'hg_error');
      if (timedOut) setTimedOutRun(run);
      settleRetry('fail');
      settleGatePhases(gateAttempt);
      finishGate();
    });
    return () => { alive = false; endJudgement(); };
  }, [run, afterOnboarding, checkGate, gateSwitch, locale, finishGate, webEntitled, adPass.passed, waitBeforeGate]);

  // 관문 회차의 설정 실패·시간 초과 후 최소 25초를 기다린다. 안드 시간 초과는 실제 대시보드 복귀도 필요하다.
  //   다른 시트·결제 화면·광고·평점 요청과 겹치면 건너뛴다. 재판정 중에는 로딩 고리로 앱 화면을 가리지 않는다.
  const retryDashboard = useMemo(() => createRetryDashboard(), [run]);
  useLayoutEffect(() => {
    if (!run) return;
    const stop = retryDashboard.listen(() => setLeavingDashboard(true));
    return () => {
      stop();
      if (gateRetry.kind(run)) gateRetry.settle(run, 'gone');
    };
  }, [run, retryDashboard]);
  useLayoutEffect(() => {
    setLeavingDashboard(false);
    retryDashboard.visit(pathname);
  }, [retryDashboard, pathname]);
  retryCheck.current = () => {
    if (!run || run !== hardGateRuns.current || !alive.current) return 'gone';
    if (!afterOnboarding || visible || reverseHold || gateSheet !== null || autoOpening) return 'busy';
    if (webEntitled || adPass.passed || adPassGranted(adPassDay()) || gateAccessActive()) return 'off';
    if (!isAppInForeground() || loading || !confirmedFree || coveringSheet() || redeemReturnActive() || foregroundSyncState() !== 'idle') return 'busy';
    if (!retryDashboard.ready() || gateRetryBlocked(pathname ?? '')) return 'busy';
    return null;
  };
  const retryStart = useRef<(next: Awaited<ReturnType<typeof hardGateConfig>> | null) => void>(() => {});
  retryStart.current = next => {
    if (!run) return;
    const why = retryCheck.current();
    if (why) { gateRetry.settle(run, why); return; }
    const settled = next ?? config;
    if (!settled?.on || settled.readFailed || hardGateDue(run, settled.delay) === 'pass') { gateRetry.settle(run, 'off'); return; }
    if (!gateRetry.begin(run, newGateBudget(shellPlatform()) + 5000)) return;
    gateStarted.current = null;
    setRetryRun(run);
    if (next) setSettings({ run, config: next });
    if (finishedHardGateRun === run) {
      finishedHardGateRun = null;
      setFinishedRun(null);
    }
  };
  const retryUnresolved = !!run && !!config?.readFailed && gateConfigUnresolved(run);
  useEffect(() => {
    if (!run || run !== hardGateRuns.current || !afterOnboarding || visible) return;
    const kind = gateRetryKind({ run, platform: shellPlatform(), config, unresolved: retryUnresolved, timedOut: timedOutRun === run });
    if (!kind || gateRetry.used) return;
    if (kind === 'to' && shellPlatform() === 'android') retryDashboard.requireReturn();
    const target = run;
    const fire = () => {
      const why = retryCheck.current();
      if (why === 'gone') return false;
      if (why) { gateRetry.settle(target, why); return true; }
      if (gateRetry.kind(target) === 'to') { retryStart.current(null); return true; }
      void retryHardGateConfig().then(next => {
        if (target !== hardGateRuns.current) gateRetry.settle(target, 'gone');
        else if (!next) gateRetry.settle(target, 'nocfg');
        else retryStart.current(next);
      }, () => gateRetry.settle(target, 'nocfg'));
      return true;
    };
    gateRetry.schedule(target, kind, fire, {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>),
      visible: retryDashboard.ready,
      whenVisible: retryDashboard.whenReady,
      current: () => hardGateRuns.current,
      report: src => trackFunnel('fr_judge', { src }),
    });
  }, [run, config, afterOnboarding, visible, timedOutRun, retryUnresolved, retryDashboard]);
  const retryJudging = !!run && retryRun === run && gateRetry.judging(run);

  // 역체험 중에는 아래 reoffer도 마운트하지 않는다.
  if (mounted && afterOnboarding && !visible && reverseHold) {
    // 약관에서 돌아와도 같은 구매 화면·선택으로 복귀(기존 관문과 같은 방식) — 문서 경로에선 숨기기만 한다.
    return reverseSheet ? <div hidden={isDocumentRoute}>{cloneElement(reverseSheet, { visible: !isDocumentRoute })}</div> : null;
  }

  // 기존 관문은 꺼짐이 확인돼야 children을 렌더한다. 신규 관문·day0도 아래에서 먼저 처리한다.
  const reoffer = !s1 && mounted && onboarded && !visible && !isDocumentRoute && pathname && !webEntitled &&
    !autoOpening && !published && !adPass.passed && (!day0Run || day0?.on === false) &&
    (existing || (!!run && gateSwitch === false && !preGate))
    ? <ReofferPaywall locale={locale} pathname={pathname} /> : null;
  if (mounted && existing && afterOnboarding) {
    return <ExistingHardGate locale={locale} documentRoute={legalDoc} onSwitch={onExistingGateSwitch} tierDecision={tierDecision}>
      {trialPaywall && !visible && !isDocumentRoute
        ? <FirstRunTrialPaywall locale={locale} onDone={() => setTrialPaywall(false)} /> : reoffer}
    </ExistingHardGate>;
  }

  if (s1Pending && s1Sheet?.run === run && s1Sheet.Sheet && s1Sheet.plans && !webEntitled) {
    const close = () => setS1Sheet('done');
    return <div hidden={isDocumentRoute} data-hard-gate={isDocumentRoute ? undefined : ''}>
      <s1Sheet.Sheet locale={locale} visible={!isDocumentRoute} offers={s1Sheet.plans.offers} annualOn={s1Sheet.plans.annualOn}
        gateValue={s1Sheet.gateValue}
        s1={{ onShown: () => reportS1(run, 's1_shown'), onFree: () => { close(); openS1Stock(s1Sheet.session); } }} onDone={close} />
    </div>;
  }
  if (mounted && afterOnboarding && !legalDoc && !webEntitled &&
      (s1Pending || (oneStockTarget && (tierDecision === 'loading' || !sample)))) {
    return <div className={styles.overlay} role="dialog" aria-modal="true" aria-busy="true">
      <div className={styles.shell}><div className={styles.localeWait} aria-hidden="true" /></div>
    </div>;
  }
  if (mounted && gateActive && !adPass.passed) {
    if (webEntitled || (gateSheet?.ask === 'c' && (competingSheet || gateSheet.blockedSession?.ask !== 'c'))) return null;
    // ★12/20 같은 세션 재시도 판정 중에는 로딩 고리로 쓰던 앱 화면을 가리지 않는다(관문이 준비되면 그때 연다).
    if (deferScheduled || (retryJudging && !gateSheet)) return null;
    const currentAskValue = askValue?.expiresAt != null && askValue.expiresAt <= Date.now() ? null : askValue;
    // 문서는 기존 경로에서 읽고, 돌아오면 같은 구매 화면·선택으로 복귀한다.
    return <div hidden={legalDoc} data-hard-gate={legalDoc ? undefined : ''}>
      {gateSheet && !adPass.checkingGrant && tierDecision !== 'loading'
        ? <gateSheet.Sheet key={gateSheet.ask ?? (gateSheet.oneStockTicker ? 'one-stock' : 'scheduled')}
            onGateShown={gateSheet.onShown} ask={gateSheet.ask} askSession={gateSheet.ask ? gateSheet.blockedSession : undefined}
            src={gateSheet.ask || gateSheet.oneStockTicker ? 'hard_gate_onestock' : 'hard_gate'} oneStockTicker={gateSheet.oneStockTicker}
            gateValue={gateSheet.ask ? currentAskValue : gateSheet.gateValue} adPassOffer={adPass.offer} visible={!legalDoc} locale={locale} offers={gateSheet.offers} annualOn={gateSheet.annualOn} onDone={finishGate} />
        : <div className={styles.overlay} role="dialog" aria-modal="true" aria-busy="true">
            <div className={styles.shell}><div className={styles.localeWait} aria-hidden="true" /></div>
          </div>}
    </div>;
  }

  // ★12/19 관문을 늦춘 신규 설치(관문 켬)는 1회차 체험 결제 화면을 띄우지 않는다 — 관문 회차(3회차/72시간)에서 처음 본다.
  const firstRunAllowed = !delayedCohort && !readFailClosed;
  if (!s1 && !reverseArm && !oneStock.replaceTrial && mounted && gateSwitch === false && firstRunAllowed && trialPaywall && !visible && !isDocumentRoute) {
    return <FirstRunTrialPaywall locale={locale} onDone={() => setTrialPaywall(false)} />;
  }

  if (!s1 && !reverseArm && mounted && !visible && afterOnboarding && day0?.on && !autoOpening && !isDocumentRoute && pathname) {
    const props = { attempt: day0.attempt, locale, pathname, resumes: day0.attempt.resumes };
    if (day0Active && published && sample?.plans) {
      return <Day0TrialPaywall {...props} session={published} />;
    }
    if (resumeRun === run && delayedCohort && due === 'pass' && tierDecision === 'revenuecat' && !adPass.passed) {
      return <Day0TrialPaywall {...props} session={null} />;
    }
  }

  if (!mounted || !visible || isDocumentRoute) return reoffer;

  // 기기 언어로 바뀌는 중 — 같은 오버레이 배경 위 글자 없는 로딩 고리(앱 화면은 계속 가려 둔다)
  if (localePending) {
    return (
      <div className={styles.overlay} role="dialog" aria-modal="true" aria-busy="true">
        <div className={styles.shell}>
          <div className={styles.localeWait} aria-hidden="true" />
        </div>
      </div>
    );
  }

  const wl: 'ko' | 'en' | 'ja' = locale === 'ko' || locale === 'ja' ? locale : 'en';

  /** ★11/16 첫 실행을 마친 직후 — 네이티브면 체험 페이월 판정(FirstRunTrialPaywall). 웹·미리보기는 아무 일 없음 */
  const openTrialPaywall = () => {
    // 이미 완료한 안내 상태는 순간적인 브리지 응답과 독립적으로 보존한다.
    setOnboarded(true);
    if (isNativeShell()) {
      if (day0Run && day0Run === hardGateRuns.current) {
        day0Attempt(day0Run).completed = true;
      }
      if (reverse24.phase() !== 's1') {
        if (!reverse24.active()) autoOpen();
        setTrialPaywall(true);
      }
    }
  };

  /** 첫 안내를 마쳤다고 적고 닫는다 — 옛 흐름의 finish() 첫 줄과 같은 저장 */
  const markDone = () => {
    reverse24.finishOnboarding();
    clearOnbDraft(sessionStore());
    if (oneTap) saveAndroidProgress(localStore(), null);
    try {
      const first = window.localStorage.getItem(STORAGE_KEY) !== 'accepted';
      window.localStorage.setItem(STORAGE_KEY, 'accepted');
      if (first) void return2.enroll(localStore(), sessionStore(), observeFunnelPlatform());
    } catch {
      // If storage is unavailable, close for the current session.
    }
  };

  // ── 옛 흐름(legacy)의 [시작하기] — 저장 → 푸시 권한 요청 → 닫기. 순서·동작은 그대로(계측만 추가) ──
  const finish = async () => {
    markDone();
    trackFunnel('onb_done', { src: 'onb_oldalert' });
    const r = await requestPushAndRegister();
    const ps = permSrc(r);
    if (ps) trackFunnel('onb_perm', { src: ps });
    setVisible(false);
    openTrialPaywall();
  };

  // ── 새 흐름(v2) ──
  // 가치 단계가 끝났다(담았거나 건너뛰었다) — 푸시 권한이 있는 네이티브는 알림 단계로, 아니면 끝
  const onValueFinish = (stock: NotifStock | null) => {
    const next = stepAfterValue(isNativeShell());
    if (next === 'done') { markDone(); setVisible(false); openTrialPaywall(); return; }
    if (oneTap) saveAndroidProgress(localStore(), { accepted: true, step: next, loc: locale, stock: stock ?? undefined });
    setNotifStock(stock);
    setStep(next);
  };
  // 알림 단계 [알림 받기] — 이때 OS 권한 창이 뜬다. 거절해도 그대로 앱으로 들어간다
  const onNotifAllow = async () => {
    if (advancing) return;
    setAdvancing(true);
    markDone();
    trackFunnel('onb_done', { src: 'onb_notif', detail: { mystock } });
    const r = await requestPushAndRegister();
    const ps = permSrc(r);
    if (ps) trackFunnel('onb_perm', { src: ps });
    setVisible(false);
    openTrialPaywall();
  };
  // 알림 단계 [나중에] — 권한 창을 열지 않는다(설정에서 언제든 켤 수 있다)
  const onNotifLater = () => {
    trackFunnel('onb_skip', { src: 'onb_notif' });
    markDone();
    setVisible(false);
    openTrialPaywall();
    // ★12/19 iOS [나중에] 66% — 관문이 3회차로 옮겨 재방문 알림이 필요하다. 권한 창 없이 조용히 배달만 받는다(소리·배너 없음).
    void requestPushAndRegister(true).then(r => { if (r === 'granted') trackFunnel('onb_perm', { src: 'onb_quiet' }); }).catch(() => {});
  };

  // ★11/26 안드 한 번 누름 — 누르는 순간이 동의다(같은 동의 문장 copy.ack 가 버튼 바로 위에 늘 보인다). 동의 계측(onb_check)도 이 순간 실행당 한 번
  const onLegalAgree = () => {
    if (advancing) return;
    // ★12/8 상태로도 동의를 남긴다 — ref 만 바꾸면 설정 읽기를 기다리는 동안의 재렌더(setAdvancing)가
    //   acceptedRef 를 false(state)로 되돌려 첫 누름이 멈췄다(두 번째 누름에야 진행 · c28 재현 9/9).
    acceptedRef.current = true;
    setAccepted(true);
    if (!checkCounted.current) { checkCounted.current = true; if (claimOnbShow('onb_check', sessionStore())) trackFunnel('onb_check', { src: 'onb_legal' }); }
    void onLegalNext();
  };

  // 동의 전 회색 [계속]을 눌렀다 — 체크 줄로 굴리고 깜빡인다(실행당 한 번만 센다 · 하루 합계 · 식별자 없음)
  const onBlockedContinue = () => {
    // ★11/19 고정 체크 줄이 떠 있으면(버튼 바로 위 · 늘 보인다) 굴리지 않고 그 줄을 깜빡인다
    if (pinAck && pinRef.current) nudgeLegalAck(pinRef.current, null, null, { scroll: false });
    else nudgeLegalAck(ackRef.current, panelRef.current, actionsRef.current);
    // 언어 자가 이동(/en → /ko·/ja) 재마운트로 ref 가 새로 생겨도 실행(세션)당 한 번 — onb_show 와 같은 sessionStorage 가드(claimOnbShow)
    if (!nudgeCounted.current) { nudgeCounted.current = true; if (claimOnbShow('onb_nudge', sessionStore())) trackFunnel('onb_nudge', { src: 'onb_legal' }); }
  };

  const termsHref = `/${locale}/app-view/terms`;
  const privacyHref = `/${locale}/app-view/privacy`;

  // 새 흐름의 가치·알림 단계는 머리·본문·붙박이 버튼 줄을 스스로 그린다(FirstRunValueStep.tsx)
  if (step === 'value' || step === 'notif') {
    return (
      <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="app-onboarding-title">
        <div className={styles.shell}>
          <section className={styles.panel}>
            {step === 'value' ? (
              <FirstRunValueStep
                loc={wl}
                active
                stepLabel={firstRunCopy(wl).value.stepLabel(onbStepNo('value'), ONB_NUMBERED_STEPS)}
                onFinish={onValueFinish}
              />
            ) : (
              <FirstRunNotifStep
                stock={notifStock}
                loc={wl}
                stepLabel={firstRunCopy(wl).notif.stepLabel()}
                busy={advancing}
                onAllow={onNotifAllow}
                onLater={onNotifLater}
              />
            )}
          </section>
        </div>
      </div>
    );
  }

  const legal = step === 'legal';
  const blocked = legalContinueBlocked(legal, accepted);

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="app-onboarding-title">
      <div className={styles.shell}>
        <section className={styles.panel} ref={panelRef}>
          {/* ⚠ <header> 로 쓰지 않는다 — 앱 화면의 «.is-app-view header:not(.app-header) { display: none }»(웹 사이트 머리 숨기기)에
              걸려 머리(키커·제목·부제)가 통째로 안 보였다(11/12 375폭 웹·안드 실측). FirstRunValueStep 과 같은 처리. */}
          <div className={`${styles.hero} ${locale === 'ja' ? styles.heroJa : ''}`}>
            <span className={styles.kicker}>{copy.kicker}</span>
            <h1 id="app-onboarding-title" className={styles.title}>
              {legal ? ({ ko: '미국주식, 실시간 주가와 AI 한 줄 해석으로 쉽게', en: 'US stocks made easy: live prices and a one-line AI read', ja: '米国株を、リアルタイム株価とAIの一行解説でかんたんに' }[locale as 'ko' | 'en' | 'ja'] || 'US stocks made easy: live prices and a one-line AI read') : copy.alertTitle}
            </h1>
            <p className={styles.subtitle}>
              {legal ? ({ ko: '실시간 주가(정규장)·뉴스·아침 AI 브리핑·장마감 리포트·실적 일정까지.', en: 'Live prices in market hours, news, a morning AI brief, a closing report and the earnings calendar.', ja: 'リアルタイム株価（通常取引時間）・ニュース・朝のAIブリーフ・引け後レポート・決算日程まで。' }[locale as 'ko' | 'en' | 'ja'] || 'Live prices in market hours, news, a morning AI brief, a closing report and the earnings calendar.') : copy.alertSubtitle}
            </p>
          </div>

          <div className={styles.body}>
            <p className={styles.stepLabel}>{legal ? copy.legalStep : copy.alertStep}</p>

            {legal ? (
              <>
                {oneTap && <LegalWhyPeek loc={wl} />}
                <div className={styles.notice}>
                  <p className={styles.noticeTitle}>{copy.legalTitle}</p>
                  <p className={styles.noticeText}>{copy.legalBody}</p>
                </div>
                <ul className={styles.disclaimerList}>
                  {copy.bullets.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                {!oneTap && (
                  <label className={styles.ack} ref={ackRef}>
                    <input
                      type="checkbox"
                      checked={accepted}
                      onChange={event => setAccepted(event.currentTarget.checked)}
                    />
                    <span>{copy.ack}</span>
                  </label>
                )}
              </>
            ) : (
              <>
                <div className={styles.pillGrid}>
                  {copy.alertPills.map(item => (
                    <div className={styles.pill} key={item.title}>
                      <span className={styles.pillStrong}>{item.title}</span>
                      <span className={styles.pillText}>{item.text}</span>
                    </div>
                  ))}
                </div>
                <div className={styles.notice}>
                  <p className={styles.noticeTitle}>{copy.alertTitle}</p>
                  <p className={styles.noticeText}>{copy.alertBody}</p>
                </div>
              </>
            )}

            <div className={styles.links}>
              <Link href={termsHref}>{copy.terms}</Link>
              <Link href={privacyHref}>{copy.privacy}</Link>
            </div>
          </div>

          <div ref={actionsRef} className={`${styles.actions} ${styles.actionsSticky} ${legal ? styles.actionsSingle : ''}`}>
            {/* ★11/19 진짜 체크 줄이 화면 밖일 때만 — 같은 글(copy.ack)·같은 동의 상태(accepted)·라벨 전체가 눌림 */}
            {legal && pinAck && (
              <label className={`${styles.ack} ${styles.ackPin}`} ref={pinRef} data-legal-pin="">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={event => setAccepted(event.currentTarget.checked)}
                />
                <span>{copy.ack}</span>
              </label>
            )}
            {!legal && (
              <button type="button" className={styles.ghostButton} onClick={() => {
                if (oneTap) saveAndroidProgress(localStore(), null);
                setStep('legal');
              }}>
                {copy.back}
              </button>
            )}
            {/* ★11/26 안드 한 번 누름 — 같은 동의 문장(copy.ack)을 버튼 바로 위 글로(체크 상자 없음 · 늘 보임) + 처음부터 켠 «동의하고 계속» */}
            {legal && oneTap && <p className={styles.ackNote} data-legal-onetap="">{copy.ack}</p>}
            {legal && oneTap ? (
              <button
                type="button"
                ref={agreeRef}
                className={styles.primaryButton}
                disabled={advancing}
                onClick={onLegalAgree}
              >
                {legalAgreeLabel(locale)}
              </button>
            ) : (
            <button
              type="button"
              className={styles.primaryButton}
              // 동의 전엔 진짜 disabled 가 아니라 aria-disabled(모양은 같은 회색) — 눌림을 받아 체크 줄로 데려간다(안드 작은 화면에서 체크 줄이 화면 밖)
              disabled={legal && accepted && advancing}
              aria-disabled={blocked || undefined}
              onClick={() => (blocked ? onBlockedContinue() : legal ? onLegalNext() : finish())}
            >
              {legal ? copy.continue : copy.start}
            </button>
            )}
          </div>
        </section>
      </div>
      {/* 동의 체크를 누르면 가치 단계에 쓸 데이터(인기 12종목의 시세·레벨·AI 한 줄)를 미리 받는다 — 화면에는 아무것도 그리지 않는다 */}
      {legal && (accepted || (oneTap && oneTapTouched)) && cfgMode === 'v2' && <ValuePrefetch loc={wl} />}
    </div>
  );
}
