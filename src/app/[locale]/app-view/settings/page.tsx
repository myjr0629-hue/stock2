'use client';

import { HARD_GATE_KEY } from '@/lib/app/hardGate';
import { HARD_GATE_RUNS_KEY, HARD_GATE_MARKED_AT_KEY } from '@/lib/app/hardGateDelay';
import { AD_PASS_PERSIST_KEYS } from '@/lib/app/hardGateAdPass';
import { GATE_ASK_PERSIST_KEYS } from '@/lib/app/gateAsk';
import { ONE_STOCK_AUTO_OPEN_KEY } from '@/lib/app/oneStockAutoOpen';
import { ONE_STOCK_KEY, ONE_STOCK_PICKS_KEY } from '@/lib/app/oneStock';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ProPaywall } from '@/components/app/ProPaywall';
import { AdFreeIcon } from '@/components/app/AdFreeIcon';
import { useProStatus } from '@/hooks/useProStatus';
import { openRedeem, redeemCopy, redeemIsAndroid, showRedeemEntry } from '@/lib/app/redeem';
import { canPresentCancelReason, canShowCancelReason } from '@/lib/app/cancelReason';
import { CancelReasonFlow } from '@/components/app/CancelReasonFlow';
import { openAfterCancelReason } from '@/components/app/CancelReasonSheet';
import { openSubscriptionManagement } from '@/lib/app/subscriptionManagement';
import { couponGuideCopy } from '@/lib/app/couponGuide';
import { GIFT_COPY, toGiftLang } from '@/lib/gift/gift';
import { useGiftShare } from '@/lib/gift/useGift';
import { GiftIcon } from '@/components/app/GiftIcon';
import { InviteBoxSheet } from '@/components/app/InviteBoxSheet';
import { INVITE_COPY } from '@/lib/invite/copy';
import { toInviteLang } from '@/lib/invite/kinds';
import { useInviteConfig } from '@/lib/invite/useInvite';
import { fetchInbox, markSeen, readBoxCache, type BoxState } from '@/lib/invite/inboxClient';
import { isPreviewHost } from '@/lib/app/proEntitlement';
import { WATCHLIST_PERSIST_KEYS } from '@/lib/app/watchlist';
import { TRIAL_PUSH_OPTIN_KEY } from '@/lib/app/trialPushOptIn';
import { openExternalUrl, openStoreReview, getNativeAppVersion, hapticImpact, isNativeApp, platform as nativePlatform } from '@/lib/native/capacitorBridge';
import { promoShown, promoToast, toPromoLoc } from '@/lib/push/promoConsent';
import { askLoudPushIfQuiet } from '@/lib/native/pushLoud';
import s from './settings.module.css';

function deviceTz(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

// ── Translations ──
const T: Record<string, {
  title: string;
  language: string;
  notifications: string;
  notifSub: string;
  morning: string;
  morningSub: string;
  closing: string;
  closingSub: string;
  signals: string;
  signalsSub: string;
  promo: string;
  promoSub: string;
  cache: string;
  cacheSub: string;
  rate: string;
  rateSub: string;
  terms: string;
  privacy: string;
  adPrivacy: string;
  cacheDialogTitle: string;
  cacheDialogText: string;
  cacheCancel: string;
  cacheConfirm: string;
  cacheToast: string;
  proTitle: string;
  /* ⚠️ 여기에 가격을 쓰지 말 것. 애플·구글은 «사용자 스토어 계정 국가 통화»로 청구한다
     (한국은 ₩13,000). 실제 청구액과 다른 통화 표시는 애플 3.1.1 / 한국 전자상거래법
     위반이다. 가격은 스토어가 준 priceString 을 ProPaywall 이 보여준다.
     ValueWall 에서 같은 버그를 2026-09-02 에 고쳤는데 여기가 남아 있었다. */
  proUpgradeSub: string;
  proActiveSub: string;
  proCta: string;
  proRestore: string;
  proManage: string;
  proActiveBadge: string;
  proRestoredToast: string;
  proNothingToRestoreToast: string;
  proErrorToast: string;
  ucSub: string;
  wimSub: string;
}> = {
  ko: {
    title: '설정',
    language: '언어',
    notifications: '알림',
    notifSub: '푸시 알림을 설정합니다',
    morning: '모닝 브리핑',
    morningSub: '장 전 시장 요약 알림',
    closing: '장마감 리포트',
    closingSub: '장마감 후 분석 리포트 알림',
    signals: '내 종목 이상 신호',
    signalsSub: '내 종목의 다크풀·Max Pain·실적 등 변화 알림',
    promo: '혜택·할인 알림',
    promoSub: '할인·이벤트 등 광고성 정보를 푸시로 받아요(언제든 끌 수 있어요)',
    cache: '캐시 초기화',
    cacheSub: '임시 데이터를 삭제합니다',
    rate: '앱 평가하기',
    rateSub: 'App Store에서 별점 남기기',
    terms: '이용약관',
    privacy: '개인정보 처리방침',
    adPrivacy: '광고 개인정보 설정',
    cacheDialogTitle: '캐시 초기화',
    cacheDialogText: '캐시된 데이터가 삭제됩니다. 앱이 다시 로드됩니다.',
    cacheCancel: '취소',
    cacheConfirm: '초기화',
    cacheToast: '캐시가 초기화되었습니다',
    proTitle: 'SIGNUM Pro',
    proUpgradeSub: '광고 없이 · 월 구독',
    proActiveSub: '광고 없이 이용 중',
    proCta: '광고 끄기',
    proRestore: '구매 복원',
    proManage: '구독 관리',
    proActiveBadge: '활성',
    proRestoredToast: '구매가 복원되었습니다',
    proNothingToRestoreToast: '복원할 구매 내역이 없어요',
    proErrorToast: '구매를 완료하지 못했어요',
    ucSub: '뉴스 뒤의 돈 · 무료',
    wimSub: '오늘 왜 움직였는지 퀴즈로 · 무료',
  },
  en: {
    title: 'Settings',
    language: 'Language',
    notifications: 'Notifications',
    notifSub: 'Configure push notifications',
    morning: 'Morning Briefing',
    morningSub: 'Pre-market summary alert',
    closing: 'Closing Report',
    closingSub: 'Post-market analysis alert',
    signals: 'Watchlist Signals',
    signalsSub: 'Unusual moves in your watchlist',
    promo: 'Offers & Discounts',
    promoSub: 'Promotional pushes about discounts (turn off anytime)',
    cache: 'Clear Cache',
    cacheSub: 'Delete temporary data',
    rate: 'Rate SIGNUM HQ',
    rateSub: 'Leave a rating on the App Store',
    terms: 'Terms of Service',
    privacy: 'Privacy Policy',
    adPrivacy: 'Ad privacy settings',
    cacheDialogTitle: 'Clear Cache',
    cacheDialogText: 'Cached data will be deleted. The app will reload.',
    cacheCancel: 'Cancel',
    cacheConfirm: 'Clear',
    cacheToast: 'Cache cleared successfully',
    proTitle: 'SIGNUM Pro',
    proUpgradeSub: 'Ad-free · monthly',
    proActiveSub: 'Ad-free is active',
    proCta: 'Turn off ads',
    proRestore: 'Restore purchase',
    proManage: 'Manage subscription',
    proActiveBadge: 'Active',
    proRestoredToast: 'Purchase restored',
    proNothingToRestoreToast: 'No previous purchase to restore',
    proErrorToast: "Couldn't complete the purchase",
    ucSub: 'The news behind the money · Free',
    wimSub: 'Daily market-move quiz · Free',
  },
  ja: {
    title: '設定',
    language: '言語',
    notifications: '通知',
    notifSub: 'プッシュ通知の設定',
    morning: 'モーニングブリーフ',
    morningSub: 'プレマーケットサマリー通知',
    closing: 'クロージングレポート',
    closingSub: '引け後の分析レポート通知',
    signals: 'マイ銘柄の異常シグナル',
    signalsSub: 'マイ銘柄の異変を通知',
    promo: 'お得な情報の通知',
    promoSub: '割引などの広告・宣伝の通知(いつでもオフにできます)',
    cache: 'キャッシュクリア',
    cacheSub: '一時データを削除します',
    rate: 'アプリを評価',
    rateSub: 'App Storeで評価する',
    terms: '利用規約',
    privacy: 'プライバシーポリシー',
    adPrivacy: '広告プライバシー設定',
    cacheDialogTitle: 'キャッシュクリア',
    cacheDialogText: 'キャッシュデータが削除されます。アプリが再読み込みされます。',
    cacheCancel: 'キャンセル',
    proTitle: 'SIGNUM Pro',
    proUpgradeSub: '広告なし · 月額',
    proActiveSub: '広告なしで利用中',
    proCta: '広告を消す',
    proRestore: '購入を復元',
    proManage: 'サブスク管理',
    proActiveBadge: '有効',
    proRestoredToast: '購入を復元しました',
    proNothingToRestoreToast: '復元できる購入履歴がありません',
    proErrorToast: '購入を完了できませんでした',
    cacheConfirm: 'クリア',
    cacheToast: 'キャッシュをクリアしました',
    ucSub: 'ニュースの裏側のお金 · 無料',
    wimSub: '値動きの理由をクイズで · 無料',
  },
};

// Order: English → Japanese → Korean
const LANGS = [
  { code: 'en', flag: '🇺🇸', name: 'English' },
  { code: 'ja', flag: '🇯🇵', name: '日本語' },
  { code: 'ko', flag: '🇰🇷', name: '한국어' },
];

const PREFS_KEY = 'signumhq.push.prefs';

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { signals: true, ...JSON.parse(raw) };   // 2026-10-13 옛 저장값엔 signals 가 없다 — 기본 켜짐
  } catch {}
  return { enabled: true, morning: true, closing: true, signals: true };
}

function savePrefs(prefs: { enabled: boolean; morning: boolean; closing: boolean; signals: boolean; promo?: boolean }) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

function getCurrentLang(locale: string) {
  return LANGS.find(l => l.code === locale) ?? LANGS[0];
}

export default function SettingsPage() {
  const locale = useLocale();
  const router = useRouter();
  const t = T[locale] ?? T.en;

  const [prefs, setPrefs] = useState<{ enabled: boolean; morning: boolean; closing: boolean; signals: boolean; promo?: boolean }>({ enabled: true, morning: true, closing: true, signals: true });
  const [showCacheDialog, setShowCacheDialog] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [mounted, setMounted] = useState(false);
  // ★11/26 혜택·할인 알림(광고성) — 저장값이 없으면 기본 규칙(lib/push/promoConsent: iOS·한국 = 꺼짐, 그 밖 안드 = 켜짐).
  //   기기 종류·시간대는 서버 렌더에 없으니 마운트 뒤에만 판정(하이드레이션 불일치로 토글 모양이 어긋나지 않게)
  const promoOn = mounted && promoShown(prefs.promo, nativePlatform, toPromoLoc(locale), deviceTz());
  const [closing, setClosing] = useState(false);
  // 구글 UMP: 동의를 «받은» 사용자에게는 철회 진입점이 상시 보여야 한다.
  // 요건이 없는 지역(EEA 밖)에서는 false 라 행 자체가 렌더되지 않는다.
  const [showAdPrivacy, setShowAdPrivacy] = useState(false);

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const { adManager } = await import('@/services/adManager');
        // init 은 NativeAppProvider 가 이미 돌린다. 여기선 결과만 읽는다.
        if (!dead) setShowAdPrivacy(adManager.needsPrivacyOptions());
      } catch { /* 웹 / 광고 비활성 — 행을 숨긴 채로 둔다 */ }
    })();
    return () => { dead = true; };
  }, []);

  /* ── 설정이 열려 있는 동안 «네이티브» 배너를 내린다 (2026-09-07) ────────────
     layout.tsx 의 `hideAd = isSettingsRoute` 는 **웹 슬롯**(<AppAnchorAd/>)만 감춘다.
     실제 광고는 AdMob 네이티브 뷰라 웹뷰 «위에» 그대로 떠 있었고, 설정 시트를 덮었다
     (대표 실기기 확인 2026-09-07).
     끄는 함수는 이미 있다 — 온보딩이 같은 방식으로 쓴다(AppFirstRunOnboarding.tsx:157).
     설정만 이 호출이 빠져 있었다.
     ※ 언마운트에서 false 로 되돌린다. adManager 는 recomputeWantBanner() 로
        Pro 여부까지 함께 보고 결정하므로 여기서 «켠다»가 아니라 «억제를 푼다»가 맞다. */
  useEffect(() => {
    let dead = false;
    const apply = async (suppressed: boolean) => {
      try {
        const { Capacitor } = await import('@capacitor/core');
        if (!Capacitor.isNativePlatform()) return;
        const { adManager } = await import('@/services/adManager');
        await adManager.setBannerSuppressed(suppressed);
      } catch { /* 웹 프리뷰 / 플러그인 없음 */ }
    };
    apply(true);
    return () => { dead = true; void dead; apply(false); };
  }, []);

  // Pro (ad-free) — inert while IAP_LIVE=false (isPro false, no SDK, card hidden).
  const { isPro, restore, iapAvailable } = useProStatus();
  const [proBusy, setProBusy] = useState(false);
  // ★2026-10-05 «🎟 쿠폰 코드 입력» 행 — 네이티브에서만(웹엔 코드를 쓸 곳이 없다). lib/app/redeem.ts
  //   프리뷰 호스트(*.vercel.app·localhost)에서만 PRO 카드·행을 그려 화면을 확인한다 — 운영 웹(signumhq.com)에서는 절대 안 보인다.
  const [showRedeem, setShowRedeem] = useState(false);
  const [previewUi, setPreviewUi] = useState(false);
  // ★2026-10-06 안드로이드는 «쿠폰 = 구독 첫 30일 무료» — 행 아래에 «결제 창에서 코드 입력 → 구독» 한 줄(눌러서 여는 안내 시트와 같은 말)
  const [redeemAndroid, setRedeemAndroid] = useState(false);
  useEffect(() => { setShowRedeem(showRedeemEntry()); setPreviewUi(isPreviewHost()); setRedeemAndroid(redeemIsAndroid()); }, []);
  const handleRedeem = useCallback(() => {
    hapticImpact('light');
    void openRedeem('settings', locale);
  }, [locale]);

  // ★2026-10-06 «친구에게 PRO 1개월 선물» 카드 — 서버가 선물 코드를 켠 때만(GIFT_PROMO_CODE → /api/gift/config) 그려진다.
  //   눌림 = 선물 링크 공유(iOS 시스템 공유 시트 · 안드로이드 셸은 링크 복사 + 아래 토스트). 규칙·집계는 lib/gift 한 곳.
  const gift = useGiftShare(locale, 'gift_set');
  const giftCopy = GIFT_COPY[toGiftLang(locale)];
  const [giftToast, setGiftToast] = useState(false);
  const giftTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(giftTimer.current), []);
  const handleGift = useCallback(async () => {
    const out = await gift.share();
    if (out === 'copied') {
      setGiftToast(true);
      window.clearTimeout(giftTimer.current);
      giftTimer.current = window.setTimeout(() => setGiftToast(false), 2600);
    }
  }, [gift]);

  // ★2026-10-14 «🎁 선물함» — 친구가 내 초대 링크로 앱을 설치하면 PRO 1개월 코드가 온다(lib/invite). 서버가 보상을 켰거나(INVITE_REWARD=1) 이미 받은 번호가 있을 때만 이 행이 선다.
  //   기존 카드는 숨기거나 순서를 바꾸지 않는다 — 선물 카드 바로 아래 새 카드 «하나».
  const inviteCfg = useInviteConfig();
  const inviteCopy = INVITE_COPY[toInviteLang(locale)].box;
  const [boxState, setBoxState] = useState<BoxState | null>(null);
  const [boxOpen, setBoxOpen] = useState(false);
  useEffect(() => { setBoxState(readBoxCache()); }, []);
  const boxVisible = inviteCfg?.rewards === true || (boxState?.items.length ?? 0) > 0;
  const openBox = useCallback(() => {
    setBoxOpen(true);
    // 목록을 «본» 번호는 대시보드 알림으로 다시 알리지 않는다(번호마다 한 번)
    void fetchInbox().then((b) => { if (b) { setBoxState(b); markSeen(b.items.map((i) => i.code)); } });
  }, []);

  // 바이너리 실제 버전 (@capacitor/app).
  //
  // ★ [2026-09-09] 폴백이 «같은 버그»를 다시 만들고 있었다.
  //   2026-08-08 에 하드코딩 v1.0.0 이 v1.1 바이너리와 어긋나 고쳤는데,
  //   그 자리를 «그때의 라이브 버전 1.1» 로 채워 두었다. 그 사이 스토어는
  //   iOS 1.7(2026-09-08) · Android 1.2.1 로 갔고, 폴백은 그대로 굳었다.
  //   버전 문자열은 «시간이 지나면 반드시 틀려지는» 상수다.
  //   → 재지 못했으면 표시하지 않는다. 네이티브에서만 진짜 값이 나온다.
  const [appVersion, setAppVersion] = useState<string | null>(null);
  // Companion-app cross-promo — UC·WIM 모두 iOS/Android 라이브 (2026-08-08 전 앱 승인).
  const [showCompanions] = useState(true);

  // ⚠️ 여기서 곧장 purchase() 를 부르면 안 된다 — 결제 «전에» 가격·기간·약관을
  //    보여주지 않는 것이 애플 3.1.2 반려 사유다. 페이월을 먼저 띄운다.
  const [paywallOpen, setPaywallOpen] = useState(false);
  const handleProUpgrade = useCallback(() => {
    if (proBusy || isPro) return;
    setPaywallOpen(true);
  }, [proBusy, isPro]);

  const handleProRestore = useCallback(async () => {
    if (proBusy) return;
    setProBusy(true);
    try {
      const res = await restore('settings');
      // 3-way: restored (ok+Pro) / nothing to restore (ok, no entitlement) / real failure.
      setToastMsg(res.ok && res.isPro ? t.proRestoredToast : res.ok ? t.proNothingToRestoreToast : t.proErrorToast);
    } finally { setProBusy(false); }
  }, [restore, proBusy, t]);

  // ── 하단 정렬 진단 (안드로이드 네이티브 전용, 임시) ───────────────────────
  // 실기기에서만 나는 문제라 «앱 안에 숫자를 찍어» 받는 게 최단거리다(UC 에서 검증됨).
  const [bottomDiag, setBottomDiag] = useState('');
  useEffect(() => {
    let isAndroid = false;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      isAndroid = require('@capacitor/core').Capacitor?.getPlatform?.() === 'android';
    } catch { /* web */ }
    if (!isAndroid) return;
    let bannerDiag = 'banner=?';
    import('@/services/adManager')
      .then(({ bannerGeometryDiag }) => { bannerDiag = bannerGeometryDiag('android'); })
      .catch(() => {});
    const read = () => {
      const vp = document.querySelector('.app-viewport') as HTMLElement | null;
      const cs = getComputedStyle(document.documentElement);
      const vcs = vp ? getComputedStyle(vp) : null;
      const nav = document.querySelector('.app-tabbar');
      const r = nav?.getBoundingClientRect();
      setBottomDiag([
        `inner ${window.innerWidth}x${window.innerHeight}`,
        `screen ${window.screen?.width}x${window.screen?.height}`,
        `dpr ${window.devicePixelRatio}`,
        `floor ${cs.getPropertyValue('--sig-bottom-floor').trim() || '-'}`,
        `safe ${(vcs?.getPropertyValue('--app-bottom-safe') || '').trim() || '-'}`,
        `lift ${(vcs?.getPropertyValue('--app-tabbar-lift') || '').trim() || '-'}`,
        r ? `nav h=${Math.round(r.height)} bottom=${Math.round(r.bottom)} gapToVh=${Math.round(window.innerHeight - r.bottom)}` : 'nav=hidden(설정화면)',
        bannerDiag,
      ].join(' · '));
    };
    const timers = [0, 600, 1600, 3400].map((d) => window.setTimeout(read, d));
    const iv = window.setInterval(read, 4000);
    return () => { timers.forEach(clearTimeout); clearInterval(iv); };
  }, []);

  const [reasonMode, setReasonMode] = useState<'manage' | 'preview' | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV === 'development' && new URLSearchParams(location.search).get('cancelReasonPreview') === '1') setReasonMode('preview');
  }, []);
  const handleManageSub = useCallback(() => {
    if (canShowCancelReason() && canPresentCancelReason()) setReasonMode('manage');
    else void openSubscriptionManagement();
  }, []);

  // Cross-promo → 형제 앱 스토어 (device-aware smart link, ?from tagged for attribution).
  const handleOpenUc = useCallback(() => {
    hapticImpact('light');
    openExternalUrl('https://www.signumhq.com/app-uc?from=signum_app');
  }, []);
  const handleOpenWim = useCallback(() => {
    hapticImpact('light');
    openExternalUrl('https://www.signumhq.com/app-wim?from=signum_app');
  }, []);

  // Swipe-down tracking
  const sheetRef = useRef<HTMLDivElement>(null);
  const startYRef = useRef(0);
  const currentYRef = useRef(0);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    setPrefs(loadPrefs());
    getNativeAppVersion().then(v => { if (v) setAppVersion(v); });
  }, []);

  const updatePrefs = useCallback((patch: Partial<typeof prefs>) => {
    if (Object.values(patch).some(v => v === true)) void askLoudPushIfQuiet();
    setPrefs(prev => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      const token = localStorage.getItem('signumhq.push.token');
      if (token) {
        fetch('/api/push/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, enabled: next.enabled, morning: next.morning, closing: next.closing, signals: next.signals, ...(typeof next.promo === 'boolean' ? { promo: next.promo } : {}) }), // ★2026-10-12 마스터 토글도 서버로(발송이 지킨다) · 2026-10-13 내 종목 이상 신호
        }).catch(() => {});
      }
      return next;
    });
  }, []);

  const handleLangChange = (code: string) => {
    if (code === locale) return;
    setLangOpen(false);
    // Remember the user's EXPLICIT choice so the native app honors it over the
    // device language on the next cold launch (see app-view/layout.tsx).
    try { localStorage.setItem('signumhq.app.locale', code); } catch { /* storage unavailable */ }
    // Keep the PUSH-notification language in sync with the chosen locale: re-register
    // the stored device token so future report pushes arrive in this language too.
    // (Registration otherwise happens only at onboarding, so a later switch would
    // leave the server sending the old language.) Native-only; no-op on web.
    try {
      const token = localStorage.getItem('signumhq.push.token');
      const cap = require('@capacitor/core').Capacitor;
      if (token && cap?.isNativePlatform?.()) {
        fetch('/api/push/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, platform: cap.getPlatform?.() || 'unknown', locale: code }),
        }).catch(() => {});
      }
    } catch { /* plugin unavailable / web */ }
    const currentPath = window.location.pathname;
    const newPath = currentPath.replace(/^\/(ko|en|ja)/, `/${code}`);
    router.push(newPath);
  };

  const handleClearCache = () => {
    setShowCacheDialog(false);
    try {
      // «내 종목»은 기기에만 있다(로그인 없음) — 캐시 지우기가 목록·알림 설정을 날리면 복구할 길이 없다.
      // ★11/18 체험자 알림 다시 묻기의 «기기당 1회» 기록도 지킨다(지우면 같은 기기에 다시 뜬다 · lib/app/trialPushOptIn)
      const keysToKeep: string[] = [HARD_GATE_KEY, HARD_GATE_RUNS_KEY, HARD_GATE_MARKED_AT_KEY, ONE_STOCK_KEY, ONE_STOCK_PICKS_KEY, ONE_STOCK_AUTO_OPEN_KEY, ...AD_PASS_PERSIST_KEYS, ...GATE_ASK_PERSIST_KEYS, 'signumhq.app.onboarding.v1', 'signumhq.push.prefs', 'signumhq.push.token', TRIAL_PUSH_OPTIN_KEY, ...WATCHLIST_PERSIST_KEYS];
      const allKeys = Object.keys(localStorage);
      allKeys.forEach(k => {
        if (!keysToKeep.includes(k)) localStorage.removeItem(k);
      });
    } catch {}
    try { sessionStorage.clear(); } catch {}
    setToastMsg(t.cacheToast);
    setTimeout(() => window.location.reload(), 1500);
  };

  const handleClose = useCallback(() => {
    setClosing(true);
    setTimeout(() => {
      router.push(`/${locale}/app-view/dash`);
    }, 250);
  }, [locale, router]);

  // Touch handlers for swipe-down to dismiss
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const el = sheetRef.current;
    if (!el) return;
    // Only allow drag from top of sheet (scroll position 0)
    if (el.scrollTop > 5) return;
    startYRef.current = e.touches[0].clientY;
    isDraggingRef.current = true;
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isDraggingRef.current) return;
    const delta = e.touches[0].clientY - startYRef.current;
    if (delta < 0) return; // Only track downward swipe
    currentYRef.current = delta;
    const el = sheetRef.current;
    if (el) {
      el.style.transform = `translateY(${delta}px)`;
      el.style.transition = 'none';
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    const el = sheetRef.current;
    if (!el) return;
    
    if (currentYRef.current > 120) {
      // Dismiss
      el.style.transition = 'transform 0.25s ease';
      el.style.transform = 'translateY(100%)';
      setTimeout(() => {
        router.push(`/${locale}/app-view/dash`);
      }, 250);
    } else {
      // Snap back
      el.style.transition = 'transform 0.2s ease';
      el.style.transform = 'translateY(0)';
    }
    currentYRef.current = 0;
  }, [locale, router]);

  const currentLang = getCurrentLang(locale);

  if (!mounted) return <div className={s.page} />;

  return (
    <div className={`${s.overlay} ${closing ? s.overlayClosing : ''}`} onClick={handleClose}>
      <div
        ref={sheetRef}
        className={`${s.sheet} ${closing ? s.sheetClosing : ''}`}
        onClick={e => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* Drag handle */}
        <div className={s.dragHandle}>
          <div className={s.dragBar} />
        </div>

        {/* Header */}
        <div className={s.sheetHeader}>
          <h1 className={s.sheetTitle}>{t.title}</h1>
        </div>

        {/* Content */}
        <div className={s.content}>
          {/* ── SIGNUM Pro (ad-free) — only when IAP is live (non-purchasable price
                fails App Store 3.1.1). Upgrade / status / restore / manage. ── */}
          {(iapAvailable || previewUi) && (
            <div className={s.card}>
              <div
                className={s.row}
                onClick={isPro ? undefined : handleProUpgrade}
                style={{ cursor: isPro ? 'default' : 'pointer' }}
              >
                <div className={s.rowLeft}>
                  <div className={s.rowIcon} style={{ color: '#04140f', background: 'linear-gradient(135deg,#10b981,#06b6d4)' }}>
                    <AdFreeIcon size={16} />
                  </div>
                  <div>
                    <div className={s.rowLabel}>{t.proTitle}</div>
                    <div className={s.rowSub}>{isPro ? t.proActiveSub : t.proUpgradeSub}</div>
                  </div>
                </div>
                {isPro
                  ? <span className={s.rowValue} style={{ color: '#10b981', fontWeight: 700 }}>✓ {t.proActiveBadge}</span>
                  : <span className={s.rowCta}>{proBusy ? '···' : <>{t.proCta}<i>›</i></>}</span>}
              </div>
              {/* ★2026-10-05 🎟 쿠폰 코드 입력 — PRO 가 아닐 때만(이미 구독 중이면 쓸 코드가 없다). iOS = 애플 코드 시트(돌아오면 PRO 를 새로 읽는다) ·
                  안드 = 안내 시트 → 앱 안 구독 결제 창(코드 사용 → 구독, 2026-10-06). lib/app/redeem.ts · lib/app/couponGuide.ts */}
              {!isPro && showRedeem && (
                <div className={s.row} onClick={handleRedeem} style={{ cursor: 'pointer' }} data-redeem-row="">
                  <div className={s.rowLeft}>
                    <div>
                      <div className={s.rowLabel} style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
                        {redeemCopy(locale).label}
                      </div>
                      {redeemAndroid && <div className={s.rowSub} data-redeem-sub="">{couponGuideCopy(locale).settingsSub}</div>}
                    </div>
                  </div>
                  <span className={s.rowChevron}>›</span>
                </div>
              )}
              <div
                className={s.row}
                onClick={isPro ? handleManageSub : handleProRestore}
                style={{ cursor: 'pointer' }}
              >
                <div className={s.rowLeft}>
                  <div className={s.rowLabel} style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
                    {isPro ? t.proManage : t.proRestore}
                  </div>
                </div>
                <span className={s.rowChevron}>›</span>
              </div>
            </div>
          )}

          {/* ── ★2026-10-06 친구에게 PRO 1개월 선물 — 새 카드 «하나»만 SIGNUM Pro 카드 바로 아래에 덧붙인다(기존 카드는 숨기거나 순서를 바꾸지 않는다).
                서버가 선물 코드를 켜지 않았으면(gift.cfg 없음) 아무것도 그리지 않는다. 자동 갱신 고지는 «무료» 문장 안(GIFT_COPY.sub). ── */}
          {gift.cfg && (
            <div className={s.card} data-gift-card="">
              <div
                className={s.row}
                role="button"
                ref={gift.visibleRef}
                tabIndex={0}
                onClick={() => { void handleGift(); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void handleGift(); } }}
                style={{ cursor: 'pointer' }}
              >
                <div className={s.rowLeft}>
                  <div className={s.rowIcon} style={{ color: '#1c1405', background: 'linear-gradient(135deg,#fde68a,#f59e0b)' }}>
                    <GiftIcon size={15} />
                  </div>
                  <div>
                    <div className={s.rowLabel}>{giftCopy.title}</div>
                    {/* word-break:keep-all — 한국어 부제가 «갱/신» 처럼 낱말 가운데서 접히지 않게(이 카드만) */}
                    <div className={s.rowSub} style={{ wordBreak: 'keep-all' }}>{gift.cfg.android ? giftCopy.sub : giftCopy.subIosOnly}</div>
                  </div>
                </div>
                <span className={s.rowCta} style={{ color: '#fbbf24' }}>{giftCopy.cta}<i>›</i></span>
              </div>
            </div>
          )}

          {/* ── ★2026-10-14 선물함 — 선물 카드 바로 아래 새 카드 «하나». 서버가 보상을 켰거나 받은 번호가 있을 때만 ── */}
          {boxVisible && (
            <div className={s.card} data-invite-box-card="">
              <div
                className={s.row}
                role="button"
                tabIndex={0}
                onClick={openBox}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBox(); } }}
                style={{ cursor: 'pointer' }}
              >
                <div className={s.rowLeft}>
                  <div className={s.rowIcon} style={{ color: '#1c1405', background: 'linear-gradient(135deg,#fde68a,#f59e0b)' }}>
                    <GiftIcon size={15} />
                  </div>
                  <div>
                    <div className={s.rowLabel}>{inviteCopy.title}</div>
                    <div className={s.rowSub} style={{ wordBreak: 'keep-all' }}>
                      {(boxState?.items.length ?? 0) > 0 ? inviteCopy.rowSubCodes(boxState!.items.length) : inviteCopy.rowSub}
                    </div>
                  </div>
                </div>
                <span className={s.rowChevron}>›</span>
              </div>
            </div>
          )}

          {/* ── Language (Accordion) ── */}
          <div className={s.card}>
            <div className={s.row} onClick={() => { hapticImpact('light'); setLangOpen(!langOpen); }}>
              <div className={s.rowLeft}>
                <div className={`${s.rowIcon} ${s.rowIconLang}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10A15.3 15.3 0 0 1 12 2Z" stroke="currentColor" strokeWidth="1.8" />
                  </svg>
                </div>
                <div className={s.rowLabel}>{t.language}</div>
              </div>
              <div className={s.rowRight}>
                <span className={s.rowValue}>{currentLang.flag} {currentLang.name}</span>
                <span className={`${s.chevron} ${langOpen ? s.chevronOpen : ''}`}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </div>
            </div>
            {/* Accordion content */}
            <div className={`${s.accordion} ${langOpen ? s.accordionOpen : ''}`}>
              {LANGS.map(lang => (
                <button
                  key={lang.code}
                  className={`${s.langItem} ${locale === lang.code ? s.langItemActive : ''}`}
                  onClick={() => { hapticImpact('light'); handleLangChange(lang.code); }}
                >
                  <span className={s.langFlag}>{lang.flag}</span>
                  <span className={s.langName}>{lang.name}</span>
                  {locale === lang.code && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className={s.langCheck}>
                      <path d="M5 13l4 4L19 7" stroke="var(--cyan)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* ── Notifications ── */}
          <div className={s.card}>
            <div className={s.row} onClick={() => { hapticImpact('light'); updatePrefs({ enabled: !prefs.enabled }); }}>
              <div className={s.rowLeft}>
                <div className={`${s.rowIcon} ${s.rowIconNotif}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9Z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </div>
                <div>
                  <div className={s.rowLabel}>{t.notifications}</div>
                  <div className={s.rowSub}>{t.notifSub}</div>
                </div>
              </div>
              <button className={`${s.toggle} ${prefs.enabled ? s.toggleOn : ''}`} />
            </div>
            <div className={`${s.accordion} ${prefs.enabled ? `${s.accordionOpen} ${s.accordionOpenTall}` : ''}`}>
              <div className={s.subRow}>
                <div>
                  <div className={s.subLabel}>{t.morning}</div>
                  <div className={s.subNote}>{t.morningSub}</div>
                </div>
                <button
                  className={`${s.toggle} ${prefs.morning ? s.toggleOn : ''}`}
                  onClick={() => { hapticImpact('light'); updatePrefs({ morning: !prefs.morning }); }}
                />
              </div>
              <div className={s.subRow}>
                <div>
                  <div className={s.subLabel}>{t.closing}</div>
                  <div className={s.subNote}>{t.closingSub}</div>
                </div>
                <button
                  className={`${s.toggle} ${prefs.closing ? s.toggleOn : ''}`}
                  onClick={() => { hapticImpact('light'); updatePrefs({ closing: !prefs.closing }); }}
                />
              </div>
              <div className={s.subRow}>
                <div>
                  <div className={s.subLabel}>{t.signals}</div>
                  <div className={s.subNote}>{t.signalsSub}</div>
                </div>
                <button
                  className={`${s.toggle} ${prefs.signals ? s.toggleOn : ''}`}
                  onClick={() => { hapticImpact('light'); updatePrefs({ signals: !prefs.signals }); }}
                />
              </div>
              <div className={s.subRow}>
                <div>
                  <div className={s.subLabel}>{t.promo}</div>
                  <div className={s.subNote}>{t.promoSub}</div>
                </div>
                <button
                  className={`${s.toggle} ${promoOn ? s.toggleOn : ''}`}
                  onClick={() => {
                    hapticImpact('light');
                    const next = !promoOn;
                    updatePrefs({ promo: next });
                    const msg = promoToast(toPromoLoc(locale), next, new Date());
                    setToastMsg(msg);
                    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? '' : cur)), 3500);
                    void import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel('open', { src: next ? 'promo_on' : 'promo_off' })).catch(() => {});
                  }}
                />
              </div>
            </div>
          </div>

          {/* ── General ── */}
          <div className={s.card}>
            <div className={s.row} onClick={() => { hapticImpact('light'); setShowCacheDialog(true); }}>
              <div className={s.rowLeft}>
                <div className={`${s.rowIcon} ${s.rowIconCache}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div>
                  <div className={s.rowLabel}>{t.cache}</div>
                  <div className={s.rowSub}>{t.cacheSub}</div>
                </div>
              </div>
              <span className={s.rowChevron}>›</span>
            </div>
            {/* Rate app — 항상 렌더(조건부 삽입이 마운트 후 레이아웃을 밀어 iOS 터치
                어긋남 보고의 유력 원인이었다). 탭 = openStoreReview: iOS 는 스토어
                리뷰 딥링크(항상 시트가 뜸 — 조용한 SKStoreReviewController 는 애플이
                억제해 «안 눌리는» 것처럼 보였음), Android 는 인앱 시트→Play 폴백. */}
            <div className={s.row} onClick={() => { hapticImpact('light'); openStoreReview(); }}>
              <div className={s.rowLeft}>
                <div className={s.rowIcon} style={{ color: '#04140f', background: 'linear-gradient(135deg,#fbbf24,#f59e0b)' }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2l2.9 6.3 6.9.6-5.2 4.5 1.6 6.7L12 17.3 5.8 20.6l1.6-6.7L2.2 8.9l6.9-.6L12 2Z" />
                  </svg>
                </div>
                <div>
                  <div className={s.rowLabel}>{t.rate}</div>
                  <div className={s.rowSub}>{nativePlatform === 'android' ? t.rateSub.replace('App Store', 'Google Play') : t.rateSub}</div>
                </div>
              </div>
              <span className={s.rowChevron}>›</span>
            </div>
            <div className={s.row} onClick={() => { hapticImpact('light'); router.push(`/${locale}/app-view/terms`); }}>
              <div className={s.rowLeft}>
                <div className={`${s.rowIcon} ${s.rowIconLegal}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </div>
                <div className={s.rowLabel}>{t.terms}</div>
              </div>
              <span className={s.rowChevron}>›</span>
            </div>
            <div className={s.row} onClick={() => { hapticImpact('light'); router.push(`/${locale}/app-view/privacy`); }}>
              <div className={s.rowLeft}>
                <div className={`${s.rowIcon} ${s.rowIconLegal}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className={s.rowLabel}>{t.privacy}</div>
              </div>
              <span className={s.rowChevron}>›</span>
            </div>
            {showAdPrivacy && (
              <div
                className={s.row}
                onClick={async () => {
                  hapticImpact('light');
                  const { adManager } = await import('@/services/adManager');
                  await adManager.openPrivacyOptions();
                }}
              >
                <div className={s.rowLeft}>
                  <div className={`${s.rowIcon} ${s.rowIconLegal}`}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" stroke="currentColor" strokeWidth="1.8" />
                      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H1a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 2.6 7a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H7a1.7 1.7 0 0 0 1-1.5V1a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V7a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <div className={s.rowLabel}>{t.adPrivacy}</div>
                </div>
                <span className={s.rowChevron}>›</span>
              </div>
            )}
          </div>

          {/* ── Companion apps (cross-promo) — UC·WIM 모두 iOS/Android 라이브. ── */}
          {showCompanions && (
            <div className={s.card}>
              <div className={s.row} onClick={handleOpenUc} style={{ cursor: 'pointer' }}>
                <div className={s.rowLeft}>
                  <div className={s.rowIcon} style={{ background: '#F6F3ED', padding: 4 }}>
                    <img src="/undercurrent-symbol.svg" alt="Undercurrent" width={18} height={18} style={{ objectFit: 'contain', display: 'block' }} />
                  </div>
                  <div>
                    <div className={s.rowLabel}>Undercurrent</div>
                    <div className={s.rowSub}>{t.ucSub}</div>
                  </div>
                </div>
                <span className={s.rowChevron}>›</span>
              </div>
              <div className={s.row} onClick={handleOpenWim} style={{ cursor: 'pointer' }}>
                <div className={s.rowLeft}>
                  <div className={s.rowIcon} style={{ background: '#F4F1FF', padding: 3 }}>
                    <img src="/app-icons/wim.png" alt="Why'd It Move?" width={20} height={20} style={{ objectFit: 'contain', display: 'block', borderRadius: 5 }} />
                  </div>
                  <div>
                    <div className={s.rowLabel}>Why&apos;d It Move?</div>
                    <div className={s.rowSub}>{t.wimSub}</div>
                  </div>
                </div>
                <span className={s.rowChevron}>›</span>
              </div>
            </div>
          )}

          {/* Version — 바이너리 실제 버전 (@capacitor/app). 못 재면 숫자를 내보내지 않는다. */}
          <div className={s.versionBox}>
            <div className={s.versionLogo}>SIGNUM<span>HQ</span></div>
            {appVersion && <div className={s.versionNum}>v{appVersion}</div>}
          </div>

          {/* ── 하단 정렬 진단 (안드로이드 네이티브 전용, 임시) ──────────────
              에뮬레이터와 실기기가 달라 추측으로 여러 번 틀렸다. UC 에 같은 줄을
              넣어 원인(셸이 내비바 높이를 부풀려 게시)을 한 번에 잡았다.
              SIGNUM 도 같은 방식으로 확인한다. 원인 확정 후 제거. */}
          {bottomDiag && (
            <div style={{
              marginTop: 12, padding: '8px 10px', borderRadius: 10,
              background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)',
              fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 9.5, lineHeight: 1.5,
              color: 'var(--text-muted)', wordBreak: 'break-all', textAlign: 'left',
            }}>{bottomDiag}</div>
          )}
        </div>

        {/* Cache Dialog */}
        {showCacheDialog && (
          <div className={s.dialogOverlay} onClick={() => setShowCacheDialog(false)}>
            <div className={s.dialog} onClick={e => e.stopPropagation()}>
              <div className={s.dialogTitle}>{t.cacheDialogTitle}</div>
              <div className={s.dialogText}>{t.cacheDialogText}</div>
              <div className={s.dialogActions}>
                <button className={s.dialogCancel} onClick={() => setShowCacheDialog(false)}>
                  {t.cacheCancel}
                </button>
                <button className={s.dialogConfirm} onClick={handleClearCache}>
                  {t.cacheConfirm}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Toast */}
        {toastMsg && (
          <div className={s.toast}>✓ {toastMsg}</div>
        )}
        {boxOpen && <InviteBoxSheet locale={locale} box={boxState} notice={false} onClose={() => setBoxOpen(false)} />}
        {giftToast && (
          // 기본 .toast 는 left:50% 라 긴 문구가 반쪽 폭에서 «친구/에게» 로 접힌다 — 이 토스트만 폭을 문구에 맞춘다
          <div className={s.toast} role="status" aria-live="polite"
               style={{ width: 'max-content', maxWidth: 'calc(100vw - 32px)', textAlign: 'center', lineHeight: 1.4, wordBreak: 'keep-all' }}>
            ✓ {giftCopy.copied}
          </div>
        )}
      </div>

      {reasonMode && <CancelReasonFlow locale={locale} preview={reasonMode === 'preview'} onDone={(button) => {
        const manage = reasonMode === 'manage';
        setReasonMode(null);
        if (manage) {
          if (isNativeApp) openAfterCancelReason(() => { void openSubscriptionManagement(); });
          else if (button) void openSubscriptionManagement();
        }
      }} />}

      {/* 구독 페이월 — 결제 «전에» 가격·기간·약관을 보여준다(애플 3.1.2 / Play 고지)
          ★2026-10-06 페이월은 이 바깥막(onClick={handleClose}) «안»에 그려져, 페이월 안 어디를 눌러도 클릭이 바깥막까지 올라가
          설정이 닫히고 대시보드로 옮겨 갔다(9/2 부터 — 구매 버튼·구매 복원·약관·닫기·«🎟 쿠폰 코드 입력» 모두. 로컬 실측 10/6:
          «구매 복원» → /app-view/dash). 안드로이드 쿠폰 안내 시트는 열리자마자 화면 이동으로 닫혔다. 여기서 멈춘다. */}
      {(iapAvailable || previewUi) && paywallOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <ProPaywall locale={locale} src="settings" onClose={() => setPaywallOpen(false)} />
        </div>
      )}
    </div>
  );
}
