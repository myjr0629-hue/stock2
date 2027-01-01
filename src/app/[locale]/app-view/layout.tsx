'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppBottomNav } from '@/components/app/AppBottomNav';
import { NetworkStatus } from '@/components/app/NetworkStatus';
import { noteOneStockDestination, setPushListening } from '@/lib/app/oneStockAutoOpen';
import { AppFirstRunOnboarding, type NewGatePaywalls } from '@/components/app/AppFirstRunOnboarding';
import { AppAnchorAd } from '@/components/app/AppAnchorAd';
import { WatchlistHost } from '@/components/app/watchlist/WatchlistHost';
import { countRatingPush, ratingSessionEligible, RATING_MOMENT_PUSH, RATING_PUSH_MIN } from '@/lib/app/ratingMoments';
import { promptRatingMoment } from '@/lib/native/capacitorBridge';
import { ReviewPromptMoments } from '@/components/app/ReviewPromptMoments';
import { CodeMissTrialHost } from '@/components/app/CodeMissTrialHost';
import { CouponGuideHost } from '@/components/app/CouponGuideHost';
import { GiftAnnounceHost } from '@/components/app/GiftAnnounceHost';
import { InviteHost } from '@/components/app/InviteHost';
import { TrialAnnounceHost } from '@/components/app/TrialAnnounceHost';
import { PriceOfferReturnHost } from '@/components/app/PriceOfferReturnHost';
import { TrialPushOptInHost } from '@/components/app/TrialPushOptInHost';
import { BlackFridayHost } from '@/components/app/BlackFridayHost';
import { DailyPaywallHost } from '@/components/app/DailyPaywallHost';
import { WarmBfHost } from '@/components/app/WarmBfHost';
import { AndroidBfHost } from '@/components/app/AndroidBfHost';
import { PromoAskHost } from '@/components/app/PromoAskHost';
import { WATCHLIST_ALERTS_BUILD_FLAG } from '@/lib/app/watchlistFlags';
import { usePathname } from '@/i18n/routing';
import { notePushFocus } from '@/lib/app/gateValue';
import { marketEventTap, yearRecapTap, closingTap, morningTap, nightPushPath, reportPushPath, weeklyTap, REPORT_OPEN_EVENT } from '@/lib/app/reportLink';
import { resolveAppLocale } from '@/lib/appLocale';
import { watchBottomSafe } from '@/utils/androidBottomInset';
import { claimScreenView } from '@/lib/app/screenView';
import { earnSession, earnTapPath, EARN_SRC, newbieD2Session } from '@/lib/app/earnPush';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { etDay } from '@/lib/app/funnelSchema';
import { getWatchlistStore, WATCHLIST_CHANGE_EVENT } from '@/lib/app/watchlist';
import { syncSignalWatchlist } from '@/lib/app/signalSync';
import { newbieTap, notifyOpenFlow, signalFunnelSrc, signalTapPath } from '@/lib/app/signalTap';
import { ANNOUNCE_PUSH_TYPE, announceTapPath } from '@/lib/app/announceTap';
import { TRIAL_VALUE_PUSH_TYPE, trialTapSource, trialValueTapPath } from '@/lib/app/trialValueTap';
import { COMEBACK_PUSH_TYPE } from '@/lib/app/comebackOffer';
import { registerAppStatusTap } from '@/lib/app/statusTap';
import '@/styles/app-tokens.css';
import '@/styles/app-view.css';

/**
 * «내 종목» 알림 푸시의 목적지 — 서버가 준 경로를 그대로 믿지 않는다(앱 안 화면 넷만 · 쿼리는 안전한 글자만).
 * 알림 서버(feat/watchlist-alerts)는 종목 알림에 /app-view/flow?t=NVDA&from=alert,
 * 묶음 요약에 /app-view/dash?from=alert 를 싣는다.
 */
function watchlistAlertPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return /^\/app-view\/(flow|cmd|watchlist|dash)(\?[A-Za-z0-9=&%._\-]*)?$/.test(raw) ? raw : null;
}

export default function AppViewLayout({ children }: { children: React.ReactNode }) {
  const [newGatePaywalls, setNewGatePaywalls] = useState<NewGatePaywalls>('normal');
  const [existingGateOn, setExistingGateOn] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const isDocumentRoute = pathname?.includes('/app-view/terms') ||
    pathname?.includes('/app-view/privacy') ||
    pathname?.includes('/app-view/onboarding');
  const isSettingsRoute = pathname?.includes('/app-view/settings');
  const hideAd = isDocumentRoute || isSettingsRoute;

  // @capacitor/status-bar iOS emits this window event. One listener for every app page.
  useEffect(() => registerAppStatusTap(), []);

  // ── Native-only: start in the device's language (or the user's saved choice). ──
  // IMPORTANT: this performs only a SAME-ORIGIN client navigation. It never makes the
  // WebView's initial server.url load return a redirect, so the in-app browser / Safari
  // can never be triggered (that was the failure mode of a server-side 307). Web is
  // untouched (guarded by isNativePlatform). Loop-safe: after redirecting, current===desired.
  useEffect(() => {
    let isNative = false;
    try { isNative = require('@capacitor/core').Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!isNative) return;

    const SUPPORTED = ['ko', 'en', 'ja'];
    const path = window.location.pathname;
    const seg = path.split('/')[1];
    const current = SUPPORTED.includes(seg) ? seg : 'en';

    // The user's EXPLICIT in-app choice wins; otherwise device language, else 'en'.
    // Single source of truth (resolveAppLocale) — same resolution the push deep-link
    // uses, so the app never disagrees with itself about which locale to be in.
    const desired = resolveAppLocale();

    if (desired !== current) {
      const rest = path.replace(/^\/(ko|en|ja)(?=\/|$)/, '') || '/app-view/dash';
      // Use the Next.js router (client-side SPA navigation) — NOT window.location,
      // which Capacitor treats as a top-level navigation and opens in an in-app
      // Safari. A router push/replace stays inside the WebView (same mechanism the
      // in-app language switcher uses).
      router.replace(`/${desired}${rest}${window.location.search}`);
    }
  }, [router]);

  // ── Native-only: deep-link when a push notification is tapped. ──
  // closing report → Intel page, morning brief → Guardian page.
  useEffect(() => {
    let isNative = false;
    try { isNative = require('@capacitor/core').Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!isNative) return;

    let disposed = false;
    let remove: (() => void) | undefined;
    (async () => {
      try {
        // @ts-ignore — native-only plugin
        const PushMod: any = await import('@capacitor/push-notifications');
        const handle = await PushMod.PushNotifications.addListener(
          'pushNotificationActionPerformed',
          (action: { notification?: { data?: Record<string, string> } }) => {
            noteOneStockDestination();
            const type = action?.notification?.data?.type;
            // Resolve the deep-link locale from the SAVED choice, NEVER from
            // window.location: on a cold-start push tap the path is still the shell's
            // boot /en (server.url), so reading it opened the report in English even
            // for Korean users. This was the market-close-report language bug.
            const loc = resolveAppLocale();
            const morning = morningTap(action?.notification?.data, loc);
            const closing = closingTap(action?.notification?.data, loc);
            // ★2026-10-12 계측 — 모닝·마감 푸시를 눌러 연 횟수(/api/funnel-hit · push_open · 하루 합계만, 식별자 없음).
            //   안드로이드 앱도 funnelBeacon.ts 가 보낸다(Play 데이터 보안 «앱 상호작용» 선언·제출 뒤 FUNNEL_SEND_ANDROID=true, 10/14). 읽기: scripts/mkt-push.js
            if (type === 'morning' || type === 'closing') {
              import('@/lib/app/funnelBeacon')
                .then((m) => m.trackFunnel('push_open', { src: closing?.src ?? morning?.src ?? 'push_morning' }))
                .catch(() => {});
            }
            // ★2026-10-13 «내 종목 이상 신호» 푸시 탭 계측 — 종류별 출처(push_sig_*)로 하루 합계만(식별자 없음). 안드로이드 앱도 funnelBeacon 이 보낸다(10/14~).
            if (type === 'wl_signal') {
              const sigSrc = signalFunnelSrc(action?.notification?.data?.src);
              if (sigSrc) import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('push_open', { src: sigSrc })).catch(() => {});
            }
            // «내 종목» 알림(PRO · NEXT_PUBLIC_WATCHLIST_ALERTS) — data.path 예: /app-view/flow?t=NVDA&from=alert
            const wlPath = type === 'watchlist_alert' && WATCHLIST_ALERTS_BUILD_FLAG
              ? watchlistAlertPath(action?.notification?.data?.path)
              : null;
            const earnTarget = earnTapPath(action?.notification?.data, loc);
            if (earnTarget) {
              earnSession.tap(Date.now());
              trackFunnel('push_open', { src: EARN_SRC, locale: loc, ...(action?.notification?.data?.w === '1' ? { wide: 1 as const } : {}) });
            } else earnSession.clear();
            const newbie = newbieTap(action?.notification?.data, loc);
            if (newbie) trackFunnel('push_open', { src: newbie.src });
            if (newbie && 'd2' in newbie) newbieD2Session.tap(Date.now());
            else newbieD2Session.clear();
            const sigPath = type === 'wl_signal' ? signalTapPath(action?.notification?.data?.path) : null;
            // ★2026-11-11 체험 종료 D-2 푸시(/api/cron/trial-push) — 탭 계측(push_trial) 뒤 대시보드로. 대시보드의 체험 종료 안내가
            //   «오늘 이미 봤음»을 한 번 건너뛰고 뜨도록 세션 표식을 남긴다(갱신을 이미 켰으면 안내는 뜨지 않는다).
            const trialPath = type === 'trial_end' ? '/app-view/dash' : null;
            if (trialPath) {
              import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('push_open', { src: 'push_trial' })).catch(() => {});
              try { sessionStorage.setItem('signumhq.trialSave.push', '1'); } catch { /* storage off */ }
            }
            // ★2026-11-14 관리자 공지 푸시(/api/admin/announce) — 닫힌 목록의 앱 화면으로만 연다(lib/app/announceTap) · 탭 계측 push_announce(하루 합계만)
            const annPath = type === ANNOUNCE_PUSH_TYPE ? announceTapPath(action?.notification?.data?.path) : null;
            if (annPath) import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('push_open', { src: 'push_announce' })).catch(() => {});
            // ★2026-11-19 체험 중 가치 알림(/api/cron/trial-push · lib/push/trialValuePush) — 변형(v)으로 닫힌 목록의 화면만 연다 · 탭 계측 push_trial_d3/d6(하루 합계만)
            const tvVariant = type === TRIAL_VALUE_PUSH_TYPE ? action?.notification?.data?.v : null;
            const tvPath = tvVariant ? trialValueTapPath(tvVariant) : null;
            const tapSource = trialTapSource(tvVariant);
            if (tapSource) import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('push_open', { src: tapSource })).catch(() => {});
            // ★2026-11-21 체험 만료 다음 날 «다시 시작» 할인 코드 푸시(/api/cron/trial-push · lib/push/comebackPush) — 탭 계측 push_comeback 뒤
            //   코드를 미리 채운 애플 적용 화면을 연다(코드는 데이터 c — 형식 검사 · 화면 이동 없음). 아이폰이 아니면 아무것도 하지 않는다
            // ★2026-11-26 블프 «앱 밖» 안내 푸시(/api/cron/bf-push · lib/push/bfPush) — 탭 계측 push_bf 뒤 대시보드에서 그 플랫폼의 블프 시트(lib/app/bfPushTap)
            if (type === 'bf_offer') {
              let plat: string | null = null;
              try { plat = require('@capacitor/core').Capacitor.getPlatform(); } catch { /* web */ }
              import('@/lib/app/bfPushTap').then((m) => m.handleBfPushTap({ loc, platform: plat, navigate: (p) => router.push(p) })).catch(() => {});
              return;
            }
            if (type === COMEBACK_PUSH_TYPE) {
              import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('push_open', { src: 'push_comeback' })).catch(() => {});
              import('@/lib/app/redeem').then((m) => m.openComebackRedeem(action?.notification?.data?.c, 'push_comeback')).catch(() => {});
              return;
            }
            const weekly = type === 'weekly' ? weeklyTap(loc, action?.notification?.data?.path) : null;
            if (weekly) trackFunnel('push_open', { src: 'push_weekly', wide: weekly.wide });
            if (type === 'night') trackFunnel('push_open', { src: 'push_night' });
            const recap = yearRecapTap(action?.notification?.data, loc);
            if (recap) trackFunnel('push_open', { src: 'push_year' });
            const marketEvent = marketEventTap(action?.notification?.data, loc);
            if (marketEvent) trackFunnel('push_open', { src: 'push_event' });
            const target = weekly?.target
              || (type === 'night' ? nightPushPath(loc, getWatchlistStore().tickers()) : null)
              || (type === 'futures_shock' ? `/${loc}/app-view/dash#futures-shock` : null)
              || recap
              || marketEvent
              || morning?.target
              || closing?.target
              || reportPushPath(type, loc, action?.notification?.data?.date)
              || earnTarget
              || newbie?.target
              || (sigPath ? `/${loc}${sigPath}` : wlPath ? `/${loc}${wlPath}` : trialPath ? `/${loc}${trialPath}` : annPath ? `/${loc}${annPath}` : tvPath ? `/${loc}${tvPath}` : null);
            if (!target) return;
            try {
              if (countRatingPush(type, localStorage, sessionStorage) >= RATING_PUSH_MIN) {
                // 평점 «좋은 순간» (b) — 가치 알림(내 종목 신호·내 종목 알림·모닝·마감) 탭으로 연 세션(★11/20 3번째 → 첫 번째부터, lib/app/ratingMoments).
                // 기존 마일스톤과 따로 판정(관문 11050112 ①) · 냉시작 탭이면 시작 시트가 닫힌 뒤 다시(retryOnModal)
                promptRatingMoment(RATING_MOMENT_PUSH, 3000, () => ratingSessionEligible(localStorage, sessionStorage), { retryOnModal: true });
              }
            } catch { /* storage unavailable */ }
            // Re-tapping the same report URL must also close an open sector sheet.
            if (closing?.report || newbie?.report) window.dispatchEvent(new Event(REPORT_OPEN_EVENT));
            // Persist the target so a COLD-start tap survives the root→/dash launch
            // redirect that would otherwise clobber this navigation. The plugin buffers
            // this action (retainUntilConsumed:true), so on cold start it fires only once
            // the app-view layout has mounted — i.e. right after the dash redirect. The
            // consumer in NativeAppProvider (alive since the root) re-applies the target.
            try { sessionStorage.setItem('signumhq.pendingDeepLink', target); } catch { /* storage off */ }
            notePushFocus(target);
            notifyOpenFlow(target);
            router.push(target);
          },
        );
        remove = () => { try { handle.remove(); } catch {} };
        if (disposed) remove();
        else setPushListening(true);
      } catch { /* plugin unavailable (web) */ }
    })();
    return () => { disposed = true; setPushListening(false); remove?.(); };
  }, [router]);

  // ── Native-only: 하루 활성 기기 수(2026-10-12 계측) ──
  useEffect(() => {
    const view = () => {
      if (!pathname || document.visibilityState !== 'visible') return;
      try {
        const src = claimScreenView(pathname, etDay(), window.localStorage);
        if (src) trackFunnel('view', { src });
      } catch { /* Storage unavailable. */ }
    };
    view();
    document.addEventListener('visibilitychange', view);
    document.addEventListener('app:resume', view);
    return () => {
      document.removeEventListener('visibilitychange', view);
      document.removeEventListener('app:resume', view);
    };
  }, [pathname]);

  // 기기마다 ET 하루 1회만 /api/funnel-hit 에 «active» 하나를 보낸다. 중복은 기기 안(localStorage 의 날짜)에서 거른다 —
  // 서버에는 식별자 없이 «하루 합계 숫자»만 남는다. 앱을 켤 때 + 배경에서 돌아올 때(날이 바뀌었으면) 확인한다.
  // 안드로이드 앱도 funnelBeacon.ts 가 보낸다(Play 데이터 보안 선언 뒤, 10/14). 읽기: scripts/mkt-push.js
  useEffect(() => {
    let isNative = false;
    try { isNative = require('@capacitor/core').Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!isNative) return;
    const KEY = 'signumhq.active.day';
    const ping = () => {
      if (document.visibilityState === 'hidden') return;
      const day = etDay();
      try {
        if (window.localStorage.getItem(KEY) === day) return;
        window.localStorage.setItem(KEY, day);
      } catch { return; } // 저장소가 없으면 중복을 거를 수 없다 — 보내지 않는다
      import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('active', { src: 'app' })).catch(() => {});
    };
    ping();
    document.addEventListener('visibilitychange', ping);
    return () => document.removeEventListener('visibilitychange', ping);
  }, []);

  // ── Native-only: 내 종목 이름 목록을 서버 사본에 맞춘다(2026-10-13, 내 종목 이상 신호) ──
  // 앱을 켤 때의 등록 POST(AppFirstRunOnboarding)가 목록을 올린다. 여기서는 «앱을 쓰는 중에» 목록이 바뀌면 5초 뒤 한 번 다시 보낸다.
  // 같은 내용·같은 토큰·같은 날이면 보내지 않는다(lib/app/signalSync.needsSync). 알림 권한이 없으면 묻지 않고 아무 일도 하지 않는다.
  useEffect(() => {
    let isNative = false;
    try { isNative = require('@capacitor/core').Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!isNative) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void syncSignalWatchlist(); }, 5000);
    };
    window.addEventListener(WATCHLIST_CHANGE_EVENT, schedule);
    window.addEventListener('storage', schedule);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(WATCHLIST_CHANGE_EVENT, schedule);
      window.removeEventListener('storage', schedule);
    };
  }, []);

  // ── Native-only: tactile feedback on every interactive tap (iOS + Android). ──
  // iOS has no Web Vibration API (navigator.vibrate is a no-op), so taps felt
  // "dead" vs Android. Capacitor Haptics works on both. One delegated listener
  // covers all buttons/tabs/links/ⓘ — fires a Light impact on each genuine tap.
  useEffect(() => {
    let isNative = false;
    try { isNative = require('@capacitor/core').Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!isNative) return;

    let impact: ((opts: { style: unknown }) => Promise<void>) | null = null;
    let lightStyle: unknown = undefined;
    let disposed = false;
    (async () => {
      try {
        // @ts-ignore — native-only plugin
        const m: any = await import('@capacitor/haptics');
        if (disposed) return;
        impact = (opts) => m.Haptics.impact(opts);
        lightStyle = m.ImpactStyle.Light;
      } catch { /* plugin unavailable */ }
    })();

    const onTap = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest('button, a, [role="button"], [role="tab"], .info-btn, [data-haptic]')) return;
      impact?.({ style: lightStyle }).catch(() => {});
    };
    document.addEventListener('click', onTap, true);
    return () => { disposed = true; document.removeEventListener('click', onTap, true); };
  }, []);

  // ── 안드로이드: 이미 인셋된 웹뷰에 내비바 높이를 «또» 더하는 것을 막는다 ──────
  // --sig-bottom-floor 는 네이티브 셸이 게시하는데, «웹뷰가 시스템 바 아래까지
  // 그릴 때만» 더해야 맞는 값이다. 셸 버전에 따라 이미 인셋된 웹뷰에도 내비바
  // 높이를 실어 보내면 이중 인셋이 되어 탭바가 화면 중간에 뜬 것처럼 보인다.
  // (같은 폰에서 WIM(최신 셸)은 정상인데 SIGNUM 만 떠 보인 정황 — 2026-08-06)
  //
  // ⚠️ 판단이 안 서면 «건드리지 않는다». 화면보다 웹뷰가 확실히 작을 때만 0 으로
  //    눌러쓴다. screen.height 가 실제보다 작게 보고되는 기기에서는 조건이 성립하지
  //    않아 아무 일도 일어나지 않는다(= 지금 동작 유지). 반대로 잘못 0 을 넣어
  //    탭바가 내비바 밑으로 숨는 일은 생기지 않는다.
  //
  // ★ 2026-08-06 실기기 실측(UC 진단 표시)로 원인이 하나 더 나왔다:
  //   셸이 --*-bottom-floor 를 **물리 픽셀**로 게시하는 빌드가 있다(126px = 48dp×2.625).
  //   같은 화면에서 env() 는 48px 로 정확했다. 그래서 «env() 우선 + 셸 값은 단위 보정»
  //   규칙을 utils/androidBottomInset 으로 뽑아 UC 와 공유한다.
  //
  // 🐛 2026-08-06 회귀 — 여기서 `classList.contains('native-android')` 로 판정했더니
  //   **아무것도 안 돌았다.** 그 클래스는 NativeAppProvider 가 비동기 import 후에
  //   붙이는데, 이 이펙트는 마운트 시점에 «한 번» 검사하고 early return 했기 때문.
  //   (예전 코드는 검사가 sync() 안에 있어서 늦게 붙어도 잡혔다. 공용 함수로 빼면서
  //    검사를 밖으로 올린 것이 실수.) → Capacitor.getPlatform() 은 동기라 안전하다.
  //   에뮬레이터는 CSS 기본값이 이미 0 이라 «가드가 안 돌아도» 똑같이 보여 못 잡았다.
  useEffect(() => {
    let isAndroid = false;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      isAndroid = require('@capacitor/core').Capacitor?.getPlatform?.() === 'android';
    } catch { /* web */ }
    if (!isAndroid) return;
    return watchBottomSafe('--sig-bottom-floor', (px) => {
      const vp = document.querySelector('.app-viewport') as HTMLElement | null;
      if (vp) vp.style.setProperty('--app-bottom-safe', `${px}px`);
    });
  }, []);

  // Tag html element for app-only CSS (fallback for :has() on older WebViews)
  // + block pull-to-refresh at JS level
  useEffect(() => {
    document.documentElement.classList.add('is-app-view');

    let startY = 0;
    let startedOnControl = false;
    const onTouchStart = (e: TouchEvent) => {
      startY = e.touches[0].clientY;
      // Remember if the touch began on an interactive control. We must NEVER
      // preventDefault during a tap on a control: on iOS that cancels the
      // synthesized click, which made the bottom nav, page tabs and ⓘ buttons
      // tap unreliably ("works off-centre, not dead-centre"). Android is unaffected.
      const t = e.target as HTMLElement | null;
      startedOnControl = !!t?.closest('button, a, [role="button"], [role="tab"], input, select, label, .info-btn');
    };
    const onTouchMove = (e: TouchEvent) => {
      if (startedOnControl) return; // taps on controls are sacred — never block them
      const y = e.touches[0].clientY;
      if (y - startY <= 10) return; // ignore tiny wobble of a tap; only act on a real drag
      // Block the pull only when the ACTUAL scroller under the finger is at its top.
      // Walk up to the nearest vertically-scrollable ancestor so custom scrollers that are
      // decoupled from .app-main (e.g. the market-movers list .viewport/.scroll) keep working.
      let el = e.target as HTMLElement | null;
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.scrollHeight > el.clientHeight) {
          const oy = getComputedStyle(el).overflowY;
          if (oy === 'auto' || oy === 'scroll') {
            if (el.scrollTop <= 0) e.preventDefault();
            return;
          }
        }
        el = el.parentElement;
      }
      // No scrollable ancestor → block to prevent document-level rubber-band/refresh.
      e.preventDefault();
    };
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      document.documentElement.classList.remove('is-app-view');
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  return (
    <div className={`app-viewport ${isDocumentRoute ? 'app-document-route' : ''}`}>
      <main className="app-main">
        {children}
      </main>
      {!hideAd && <AppAnchorAd />}
      <AppBottomNav />
      {/* «내 종목» 토스트·시트는 하나만 — .app-viewport 안이라 탭바·광고 높이 변수가 살아 있다 */}
      <WatchlistHost />
      {/* 스토어 평점 요청 «순간»(앱 세션 3·10번째 · 내 종목 2번째 담기) — 화면에 아무것도 그리지 않는다(lib/app/reviewMoments.ts) */}
      <ReviewPromptMoments />
      {/* 안드로이드 «🎟 쿠폰 코드 입력» 안내(→ 앱 안 구독 결제 창) — 하나만. 열릴 때만 시트를 불러온다(lib/app/couponGuide.ts) */}
      <CouponGuideHost />
      <CodeMissTrialHost />
      {/* «🎁 친구에게 PRO 1개월 선물» 앱 내 1회 안내(대시보드·기기마다 1회 · 평점 회차·다른 시트와 겹치지 않게) — lib/gift/giftAnnounce.ts */}
      <GiftAnnounceHost />
      {/* 추천 보상 — 새 설치의 «도착» 알림(화면 없음) + 초대자의 «친구가 설치했어요» 선물함 알림(앱 안 알림·번호마다 한 번) — lib/invite · components/app/InviteHost */}
      <InviteHost />
      {/* ★11/16 밤 기존 무료 사용자 «새로 생긴 PRO 7일 무료 체험» 1회(앱 안 시트만 · 체험 자격·이력 0 확인 · 다른 안내와 같은 날 겹치지 않게) — lib/app/trialAnnounce */}
      {newGatePaywalls === 'normal' && <TrialAnnounceHost />}
      {/* ★11/18 체험자 알림 권한 다시 묻기 — 체험 첫 AI 한 줄(또는 다음 날 첫 실행)에 기기당 1회 · OS 권한 미결정만 — lib/app/trialPushOptIn */}
      <TrialPushOptInHost />
      {!isDocumentRoute && !pathname?.endsWith('/dash') && newGatePaywalls === 'normal' && !existingGateOn && <PriceOfferReturnHost />}
      {/* ★11/22 블랙프라이데이 할인 코드 안내(iOS 앱 · 돈 내는 PRO 아님 · 기기당 자동 1회 + 페이월·설정 블프 줄) — lib/app/blackFriday */}
      <BlackFridayHost />
      {/* ★11/23 무료 네이티브 사용자 «하루 한 번» 앱 열 때 체험 페이월(첫 실행 직후 세션 제외 · 닫기 즉시 · 다른 시트와 같은 날 겹치지 않게 · 끄기 레디스 daily-paywall:off) — lib/app/dailyPaywall */}
      {newGatePaywalls !== 'none' && !existingGateOn && <DailyPaywallHost />}
      {/* ★11/24 웜 블프 카드(iOS 코드·체험 PRO 중 자동 갱신 꺼진 사람 · 블프 기간 · 이틀에 한 번 · 다른 시트와 같은 날 겹치지 않게 · 끄기 레디스 warm-bf:off) — lib/app/warmBf */}
      <WarmBfHost />
      {/* ★11/24 오후 안드로이드 블프 «진짜 할인»(Play 개발자 결정 오퍼 bf-annual-50·expired-50-1m · 무료 = 1회 시트 · 체험 갱신 끔 = 이틀에 한 번 웜 카드 · 블프 줄 · 끄기 레디스 warm-bf:off='android') — lib/app/androidBf */}
      <AndroidBfHost />
      {/* ★11/27 혜택·할인 알림(광고성 푸시) 동의 한 번 묻기(iOS·한국 안드 · OS 알림 허용 · 유료 PRO 아님 · 다른 시트가 없고 조용할 때 · 기기당 1번 + 거절 30일 뒤 1번) — lib/app/promoAsk */}
      <PromoAskHost />
      <NetworkStatus />
      <AppFirstRunOnboarding onExistingGateSwitch={setExistingGateOn} onNewGatePaywalls={setNewGatePaywalls} />
    </div>
  );
}
