// ============================================================================
// AdManager — SIGNUM HQ 모바일 광고 관리 서비스
// 3단계 광고 파이프라인: Banner / Interstitial / Rewarded Video
// 금융 카테고리 eCPM 최적화 ($15~$30 보상형 비디오)
// ============================================================================

'use client';

import { unitsFor, hasRealUnits, adsAllowed, testUnits } from '@/config/admob';
import { fullScreenAds, FULL_SCREEN_AD_TIMEOUT_MS, FULL_SCREEN_AD_VIEW_TIMEOUT_MS } from './fullScreenAdSession';
import { isFirstRunGraceActive } from './interstitialFirstRun';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export interface AdConfig {
  bannerId: string;
  interstitialId: string;
  rewardedId: string;
  testMode: boolean;
}

export type AdFormat = 'banner' | 'interstitial' | 'rewarded';

export interface RewardResult {
  type: string;
  amount: number;
}

interface UnlockState {
  unlockedUntil: number; // timestamp
  tier: 'basic' | 'premium';
}

// ---------------------------------------------------------------------------
// 유닛 ID 정본은 src/config/admob.ts 하나뿐이다 (2026-08-13).
// 애드몹 계정을 갈아탈 때 그 파일 하나만 고치면 3앱이 동시에 따라온다.
// 유닛 ID 는 플랫폼별로 다르므로 런타임에 Capacitor.getPlatform() 으로 고른다.
// 이 값들은 «공개 식별자»다 — 비밀이 아니다.
// ---------------------------------------------------------------------------
const SIGNUM_UNITS = unitsFor('signum');
const SIGNUM_REAL = hasRealUnits('signum');

const pick = (p: 'ios' | 'android'): AdConfig => ({
  bannerId: SIGNUM_UNITS.banner[p],
  interstitialId: SIGNUM_UNITS.interstitial[p],
  rewardedId: SIGNUM_UNITS.rewarded[p],
  testMode: !SIGNUM_REAL,
});

const PROD_AD_IDS_IOS: AdConfig = pick('ios');
const PROD_AD_IDS_ANDROID: AdConfig = pick('android');

/**
 * 강제 테스트 모드용 설정 — «구글 테스트 유닛»을 쓴다.
 *
 * ⛔ 2026-08-19 정정. 예전에는 여기서 unitsFor() 결과를 그대로 썼는데, 실유닛을
 *    채우는 순간 그게 «실유닛 + 테스트 요청»이 되어버린다. 그건 무효 트래픽이고,
 *    수익이 아니라 애드몹 계정을 잃는 길이다. 테스트 경로는 반드시 테스트 유닛으로.
 */
function testAdConfig(p: 'ios' | 'android'): AdConfig {
  const t = testUnits();
  return {
    bannerId: t.banner[p],
    interstitialId: t.interstitial[p],
    rewardedId: t.rewarded[p],
    testMode: true,
  };
}

// Pick the right ad unit IDs for the current platform. Set
// NEXT_PUBLIC_ADMOB_TEST_MODE=true to force Google test ads in QA builds.
function resolvePlatformAdConfig(platform: string): AdConfig {
  const p: 'ios' | 'android' = platform === 'ios' ? 'ios' : 'android';
  if (process.env.NEXT_PUBLIC_ADMOB_TEST_MODE === 'true') {
    return testAdConfig(p);
  }
  return p === 'ios' ? { ...PROD_AD_IDS_IOS } : { ...PROD_AD_IDS_ANDROID };
}

/**
 * init() 전까지 쓰이는 «빈» 자리표시자.
 *
 * ⛔ 예전에는 여기서 환경변수를 읽고, 없으면 실유닛을 집으면서 testMode 만 true 로
 *    올렸다. 「실유닛 + 테스트 요청」 — 8/18 에 라이브 앱에 "Test mode" 배너를
 *    내보낸 것과 정확히 같은 짝이다. 환경변수 3개는 어디에도 설정된 적이 없어
 *    사실상 «항상» 그 분기로 갔다.
 *    이제는 아무 유닛도 담지 않는다. init() 이 resolvePlatformAdConfig() 로 덮어쓰며,
 *    혹시 init() 이 안 돌면 아래 «ID 없음» 가드가 광고를 아예 끈다.
 */
function resolveDefaultAdConfig(): AdConfig {
  return { bannerId: '', interstitialId: '', rewardedId: '', testMode: false };
}

// ---------------------------------------------------------------------------
// LocalStorage Keys
// ---------------------------------------------------------------------------
const UNLOCK_KEY = 'signum_ad_unlock';
const AD_STATS_KEY = 'signum_ad_stats';
const INTERSTITIAL_FREQUENCY_KEY = 'signum_interstitial_frequency';

/**
 * 배너를 «CSS 가 비워둔 자리»에 정확히 앉힌다 — 상수로 두지 않는 이유가 있다.
 *
 * ⛔ 2026-08-19 양 플랫폼 실측으로 잡은 버그. 기존 값은 iOS 124 / Android 94 였고
 *    «iOS 104 는 홈 인디케이터 34 를 포함한 값»이라는 주석이 붙어 있었다. 둘 다 틀렸다.
 *    플러그인 원본을 열어 보면 마진의 «기준선»이 플랫폼마다 다르다:
 *      · iOS     BannerExecutor.swift → `toItem: view.safeAreaLayoutGuide, attribute: .bottom`
 *                즉 세이프에어리어가 «이미» 빠져 있다. 여기에 34 를 또 더해 이중 차감이 됐다.
 *      · Android BannerExecutor.java  → 컨테이너 바닥 기준(엣지투엣지라 내비바 «아래»까지).
 *                내비바 높이를 안 더해 배너가 탭바를 덮었다.
 *    실측(2026-08-19): iOS 배너 하단이 화면 바닥에서 158pt(있어야 할 곳 126pt, +32 높음),
 *    Android 96dp(있어야 할 곳 140dp, −44 낮아 탭바를 36dp 가림).
 *
 * 그래서 숫자를 고치는 대신 «레이아웃이 실제로 쓰는 변수»에서 계산한다. 이러면 탭바 높이나
 * 리프트를 바꿔도 배너가 저절로 따라오고, 두 값이 어긋날 방법이 없다.
 * 기준선 차이만 플랫폼 분기로 남긴다 — 그건 플러그인의 사실이지 우리 선택이 아니다.
 */
/** 레이아웃 CSS 변수를 px 숫자로 읽는다 (.app-viewport 기준, 없으면 fallback) */
function px(name: string, fallback: number): number {
  try {
    const el = document.querySelector('.app-viewport') || document.documentElement;
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  } catch { return fallback; }
}

// ⚠️ 폴백 숫자는 app-view.css 의 --app-tabbar-height 와 «같이» 움직여야 한다.
//    2026-09-06 탭바를 72 → 60 으로 줄였다(내용에 맞춤). 폴백이 72 로 남으면
//    CSS 를 못 읽는 순간 배너가 12px 떠서 탭바와 벌어진다 — 대표가 예전에 잡았던 그 증상이다.
function computeBannerMargin(platform: string): number {
  const lift = px('--app-tabbar-lift', 12);
  const tabbar = px('--app-tabbar-height', 60);
  const gap = px('--app-anchor-ad-gap', 8);
  const safe = px('--app-bottom-safe', 0);

  // 탭바 상단은 «웹뷰 바닥»에서 (lift + safe + tabbar) 위에 있다.
  // 배너 하단은 그보다 gap 만큼 더 위여야 한다. 남는 건 «마진의 기준선»뿐이다.
  //
  // ★ 2026-08-20 양 플랫폼 실측으로 확정. 기준선이 다르다:
  //   iOS     safeAreaLayoutGuide.bottom → 세이프가 이미 빠져 있다 → safe 를 더하면 이중.
  //           실측: 마진 92 → 배너 하단 131.7pt (목표 126, 탭바와 8pt) ✓
  //   Android 플러그인 컨테이너 바닥. 이 컨테이너는 «이미 내비바만큼 인셋»돼 있다.
  //           실측(API 35, 패치 적용): 마진 134 → 배너 하단 181.7dp = 134 + 내비바 48.
  //           즉 화면 바닥 기준이 아니다. 내비바를 따로 더하면 그만큼 배너가 뜬다
  //           — 대표 Android 13 실기기에서 SIGNUM 만 벌어져 보이던 원인이 이것이다.
  //           웹뷰 바닥과 컨테이너 바닥이 같으므로 safe 는 그대로 더한다.
  return Math.round(lift + tabbar + gap + (platform === 'android' ? safe : 0));
}

/**
 * 설정 화면 진단용 — 배너 위치 계산에 «실제로» 들어간 값들.
 * 에뮬로 재현이 안 되는 기기 차이(안드로이드 버전별 엣지투엣지)를 한 장의 스크린샷으로
 * 받기 위한 창구다. 숫자를 추측하지 않으려고 만든다.
 */
export function bannerGeometryDiag(platform: string): string {
  const safe = px('--app-bottom-safe', 0);
  const inset = (window.screen?.height ?? 0) - (window.innerHeight ?? 0);
  return [
    `lift ${px('--app-tabbar-lift', 12)}`,
    `tab ${px('--app-tabbar-height', 60)}`,
    `gap ${px('--app-anchor-ad-gap', 8)}`,
    `safe ${safe}`,
    `inset ${inset}`,
    `adH ${px('--app-anchor-ad-height', 50)}`,
    `→ margin ${computeBannerMargin(platform)}`,
  ].join(' · ');
}

/** app-view.css 의 --app-anchor-ad-height 기본값과 같아야 한다. */
const AD_SLOT_DEFAULT_PX = 50;

/**
 * 전면·보상형 «준비(prepare)» 한 건의 상한 — 표시 세션 밖의 사전 로드에도 건다.
 *
 * ★2026-10-24 (TRACKER T23): 사전 로드 Promise 가 끝나지 않으면 interstitialPreparation 이 영원히 남아
 *   ① 표시 판정(interstitialLoaded=false) ② 앱 복귀 재준비(«진행 중»이라 건너뜀) ③ 실패 재시도(거절이 없어 예약 0)
 *   셋이 한꺼번에 막혀 그 JS 수명 내내 전면이 0 이 된다. 안드로이드는 프로세스·웹뷰가 며칠씩 살아 있어
 *   한 번 막히면 오래간다. 상한에 닿으면 «로드 실패»로 보고 기존 백오프 재시도에 태운다.
 *   값은 표시 세션의 시작 상한(FULL_SCREEN_AD_TIMEOUT_MS 120초)과 같다 — 더 짧으면 세션이 받아 주던
 *   «느리지만 정상인 로드»(예: 110초 뒤 도착한 보상형, regressions slow-load-earned-reward)를 끊는다.
 *   상한은 네이티브 요청을 취소하지 않으므로 늦은 성공도 준비 완료로 받아들인다.
 */
export const FULL_SCREEN_PREPARE_TIMEOUT_MS = FULL_SCREEN_AD_TIMEOUT_MS;

function withDeadline<T>(work: Promise<T>, ms: number, label: string, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error(label));
    }, ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// Ad Manager Singleton
// ---------------------------------------------------------------------------
class AdManagerService {
  private config: AdConfig = resolveDefaultAdConfig();
  private initialized = false;
  private interstitialLoaded = false;
  private rewardedLoaded = false;
  // 네이티브는 형식별 마지막 로드 1개만 보관한다. 표시 전 세대의 성공은 재사용하지 않는다.
  private interstitialGeneration = 0;
  private rewardedGeneration = 0;
  private interstitialPreparation?: Promise<void>;
  private rewardedPreparation?: Promise<void>;
  private rewardedRetry?: ReturnType<typeof setTimeout>;
  // 전면 사전 로드 실패 재시도(지수 백오프). 자동 전면은 «준비된 광고»만 쓰므로
  // 실패한 로드를 다시 걸 경로가 없으면 그 JS 수명 내내 전면이 0 이 된다.
  private interstitialRetry?: ReturnType<typeof setTimeout>;
  private interstitialLoadFailures = 0;
  private bannerSuppressed = false;
  private privacyOptionsRequired = false; // 구글 UMP 가 «철회 진입점»을 요구하는가
  private storeSubscriber = false;
  private proActive = false; // Pro (ad-free) subscriber → suppress banner + interstitial
  private proKnown = false; // true once Pro status has been reported at least once (setPro called)
  private wantBanner = false; // derived desired banner visibility (recomputeWantBanner)
  // 네이티브 배너 «뷰»의 상태 — 억제가 풀릴 때 «새 요청 없이 되살릴 수 있는가»를 가른다.
  //   'none' 뷰 없음(처음·로드 실패) · 'loading' 요청 중 · 'live' 광고가 실려 있다.
  private bannerView: 'none' | 'loading' | 'live' = 'none';
  // 실패 이벤트와 showBanner 거부는 같은 실패일 수 있다. 요청 표식으로 한 번만 처리한다.
  private bannerRequest?: object;
  private bannerRetry?: ReturnType<typeof setTimeout>;
  private bannerLoadFailures = 0;
  private bannerRetryAt = 0;
  private readonly BANNER_RETRY_BASE_MS = 30_000;
  private readonly BANNER_RETRY_MAX_MS = 10 * 60_000;
  private readonly BANNER_RETRY_MAX_ATTEMPTS = 6;
  private listeners: Map<string, Set<Function>> = new Map();

  // --- Interstitial frequency governance (shared across ALL triggers) ---
  // Every trigger (tab-switch, sector-report open, …) funnels through
  // maybeShowInterstitial() so the user never sees back-to-back full-screen ads,
  // and store policy (no ad on cold start, sane cadence) is respected globally.
  private interstitialDay = '';
  private interstitialShownToday = 0;
  private interstitialFrequencyRestored = false;
  private interstitialPending = false;
  private lastInterstitialAt = 0;
  private readonly sessionStartedAt = Date.now();
  private readonly INTERSTITIAL_COLD_START_GRACE_MS = 60_000;  // no ad in first minute
  private readonly INTERSTITIAL_MIN_INTERVAL_MS = 180_000;     // ≥3 min between ads
  private readonly INTERSTITIAL_MAX_PER_DAY = 6;              // device local date
  // Load-failure retry: 30s → 60s → 2m → 4m → 8m → 15m, then stop until the next
  // foreground return. At most 6 extra requests per failure streak (no-fill storm guard).
  private readonly INTERSTITIAL_RETRY_BASE_MS = 30_000;
  private readonly INTERSTITIAL_RETRY_MAX_MS = 15 * 60_000;
  private readonly INTERSTITIAL_RETRY_MAX_ATTEMPTS = 6;

  // --- Initialization ---
  async init(customConfig?: Partial<AdConfig>) {
    if (this.initialized) return;
    if (typeof window === 'undefined') return;

    // ⛔ 실유닛이 없으면 여기서 끝낸다 — 플러그인도 안 부르고, 배너·전면·보상형
    //    어느 것도 요청하지 않는다. 아래 모든 노출 경로가 this.initialized 를
    //    보고 있으므로 이 한 줄이 광고 전체를 끈다.
    //
    //    2026-08-18: 이게 없어서 구 계정 폐쇄(유닛 전부 null) 뒤 «구글 테스트
    //    배너»가 라이브 SIGNUM 앱에 그대로 나갔다. 수익 0인데 화면만 가렸다.
    //    SIGNUM 은 UC(ADS_LIVE)·WIM(WIM_ADS_LIVE) 과 달리 마스터 스위치가
    //    없었는데, 그 빈자리를 config/admob.ts 의 adsAllowed() 가 메운다.
    if (!adsAllowed('signum')) {
      console.log('[AdManager] 실유닛 없음 — 광고 비활성 (테스트 광고를 프로덕션에 내보내지 않는다)');
      return;
    }

    // Check if running in Capacitor native + select platform-specific ad IDs
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (!Capacitor.isNativePlatform()) {
        console.log('[AdManager] Web mode — ads disabled');
        return;
      }
      // Real production ad unit IDs differ between iOS and Android — pick the
      // correct set for this platform (or Google test ads if test mode is forced).
      this.config = resolvePlatformAdConfig(Capacitor.getPlatform());
      // 온보딩·동의 대기 전에 첫 실행의 기준 시각을 기록한다.
      isFirstRunGraceActive();
    } catch {
      console.log('[AdManager] Capacitor not available');
      return;
    }

    // Merge custom config
    if (customConfig) {
      this.config = { ...this.config, ...customConfig };
    }

    if (!this.config.bannerId || !this.config.interstitialId || !this.config.rewardedId) {
      console.warn('[AdManager] AdMob unit IDs are missing; native ads disabled.');
      return;
    }

    try {
      const { AdMob, AdmobConsentStatus } = await import('@capacitor-community/admob');

      // ── ATT (iOS 14+) — MUST be the standalone plugin call. The old
      // `initialize({ requestTrackingAuthorization: true })` option was REMOVED
      // in plugin v5 and is silently ignored, so the ATT dialog never appeared
      // (App Review 2.1 rejection, iOS 26.5.2, 2026-07-08). Request it explicitly
      // BEFORE consent/initialize, with a short delay because iOS silently skips
      // the dialog when asked while the app window is not active yet (launch/splash).
      try {
        const { Capacitor } = await import('@capacitor/core');
        if (Capacitor.getPlatform() === 'ios') {
          const att = await AdMob.trackingAuthorizationStatus();
          if (att.status === 'notDetermined') {
            await new Promise((r) => setTimeout(r, 900));
            await AdMob.requestTrackingAuthorization();
          }
        }
      } catch (attErr) {
        console.warn('[AdManager] ATT request skipped:', attErr);
      }

      // ── UMP consent (GDPR/EEA) — must run BEFORE initialize / loading ads. ──
      // Outside the EEA/UK the status resolves to NOT_REQUIRED and no form is shown.
      // Wrapped so a consent failure never blocks the app.
      try {
        const consentInfo = await AdMob.requestConsentInfo();
        if (
          consentInfo.isConsentFormAvailable &&
          consentInfo.status === AdmobConsentStatus.REQUIRED
        ) {
          await AdMob.showConsentForm();
        }
        // ★ 동의를 받은 뒤에는 «철회 진입점»이 앱 안에 상시 있어야 한다(구글 UMP 요건).
        //   2026-08-10 감사 S1-5: SIGNUM 배포 번들에 showPrivacyOptionsForm 이 0건이라
        //   동의만 받고 되돌릴 길이 없었다. 광고를 켜기 «전에» 메워야 하는 구멍이다.
        this.privacyOptionsRequired =
          (consentInfo as { privacyOptionsRequirementStatus?: string })
            .privacyOptionsRequirementStatus === 'REQUIRED';
      } catch (consentErr) {
        console.warn('[AdManager] UMP consent flow skipped:', consentErr);
      }

      const { BannerAdPluginEvents } = await import('@capacitor-community/admob');
      await AdMob.initialize({
        testingDevices: this.config.testMode ? ['EMULATOR'] : [],
        initializeForTesting: this.config.testMode,
      });

      // 배너 «실제» 높이를 레이아웃에 알려준다. --app-anchor-ad-height 는 50px 고정이었는데
      // 적응형 배너의 실측 높이는 iOS 63pt / Android 64dp 였다(2026-08-19). 14 만큼 덜 비워
      // 끝까지 스크롤하면 마지막 콘텐츠가 배너에 가렸다. 기기·화면폭마다 다른 값이라
      // 상수로는 맞출 수 없어, 플러그인이 알려주는 값을 그대로 쓴다.
      try {
        AdMob.addListener(BannerAdPluginEvents.SizeChanged, (info: { height?: number }) => {
          const h = Number(info?.height);
          if (!Number.isFinite(h) || h <= 0) return;
          if (this.proActive) return;   // 구독자는 자리를 다시 열지 않는다
          this.setAdSlotHeight(h);
        });
      } catch { /* 이벤트가 없는 플러그인 버전 — 기본 50px 로 동작 */ }

      // ★2026-09-29 — 배너 뷰의 생사를 듣고, 광고가 실릴 때마다 표시 상태를 «지금 원하는 상태»로 맞춘다.
      //   팝업이 열린 동안 배너를 내렸다가(setBannerSuppressed) 닫힐 때 되살리려면 둘 다 필요하다.
      //   플러그인 원본(8.0.0)을 보면 구멍이 플랫폼마다 다르다:
      //   · iOS     BannerExecutor.swift — 뷰는 광고가 «도착해야» 화면에 붙는다. 요청 중에 온
      //             hideBanner 는 숨길 뷰가 없어 허공에 가고, 도착하는 순간 팝업 위에 배너가 뜬다.
      //   · Android BannerExecutor.java — 뷰가 이미 있으면 showBanner 는 새 광고만 싣고(updateExistingAdView)
      //             hideBanner 가 걸어 둔 GONE 을 풀지 않는다 → 배너가 돌아오지 않는다.
      try {
        AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
          this.bannerView = 'live';
          this.bannerRequest = undefined;
          this.bannerLoadFailures = 0;
          this.bannerRetryAt = 0;
          clearTimeout(this.bannerRetry);
          this.bannerRetry = undefined;
          void this.syncLoadedBanner();
        });
        AdMob.addListener(BannerAdPluginEvents.FailedToLoad, () => { this.recordBannerLoadFailure(); });
      } catch { /* 이벤트가 없는 플러그인 버전 — 한 번 띄운 뒤엔 'loading' 에 머물러 resume 으로 되살린다 */ }

      this.initialized = true;
      // Pro 판정이 먼저 끝났을 때만 로드한다. 늦으면 setPro()가 시작한다.
      this.preloadInterstitial();
      this.preloadRewarded();

      console.log('[AdManager] ✅ Initialized successfully');
      // Apply the banner state requested via setPro() before init finished. The
      // banner is intentionally NOT shown here unconditionally — it appears only
      // once Pro status is known (wantBanner), so a subscriber never sees a flash.
      // ★2026-09-21 — 포그라운드 복귀 시 배너를 되살리는 리스너(안드로이드에서 배너가
      //   백그라운드 전환에 사라지던 문제). init 성공 뒤 한 번만 건다.
      // Android 기존 뷰 경로는 showBanner Promise가 끝나지 않을 수 있으므로 먼저 등록한다.
      void this.bindResumeHook();
      if (this.wantBanner) await this.showBanner();
    } catch (err) {
      console.error('[AdManager] ❌ Init failed:', err);
    }
  }

  // --- Banner Ad (하단 고정) ---
  async showBanner() {
    if (!this.initialized) return;
    if (this.bannerSuppressed || this.proActive) return;
    // import 전부터 잠근다. 네이티브 호출 완료와 실제 로드 완료는 서로 다른 시점이다.
    if (this.bannerRequest || this.bannerView === 'loading') return;
    if (Date.now() < this.bannerRetryAt) { this.scheduleBannerRetry(); return; }
    clearTimeout(this.bannerRetry);
    this.bannerRetry = undefined;
    const request = {};
    this.bannerRequest = request;
    // 뜨기 «전에» 자리를 열어둔다 — 배너가 그려지고 나서 열면 콘텐츠가 한 번 튄다.
    this.setAdSlotHeight(AD_SLOT_DEFAULT_PX);
    try {
      const { AdMob, BannerAdSize, BannerAdPosition } = await import('@capacitor-community/admob');
      const { Capacitor } = await import('@capacitor/core');
      const bottomMargin = computeBannerMargin(Capacitor.getPlatform());
      // ★2026-09-29 — 위 두 await 사이에 팝업이 열려 억제가 걸렸을 수 있다(같은 틱의 «닫힘→열림»).
      //   숨기기가 이미 나간 뒤라 여기서 보내면 배너가 팝업 위에 뜬다 — 보내기 직전에 다시 본다.
      if (this.bannerSuppressed || this.proActive) return;
      this.bannerView = 'loading';

      await AdMob.showBanner({
        adId: this.config.bannerId,
        adSize: BannerAdSize.ADAPTIVE_BANNER,
        position: BannerAdPosition.BOTTOM_CENTER,
        margin: bottomMargin,
        isTesting: this.config.testMode,
      });
      this.trackImpression('banner');
      console.log('[AdManager] 📢 Banner shown');
    } catch (err) {
      if (this.bannerRequest === request) this.recordBannerLoadFailure();
      console.error('[AdManager] Banner error:', err);
    } finally {
      if (this.bannerRequest === request) this.bannerRequest = undefined;
    }
  }

  /** 30초 → 60초 → 120초 → … → 최대 10분. 실제 Loaded만 실패 연속을 초기화한다. */
  private recordBannerLoadFailure() {
    if (!this.bannerRequest && this.bannerView === 'none' && this.bannerRetryAt > 0) return;
    this.bannerView = 'none';
    this.bannerRequest = undefined;
    const delay = Math.min(
      this.BANNER_RETRY_BASE_MS * 2 ** this.bannerLoadFailures,
      this.BANNER_RETRY_MAX_MS,
    );
    // 전면과 같이 자동 재시도는 6회까지. 이후 복귀도 10분 백오프를 지켜야 한다.
    this.bannerLoadFailures = Math.min(this.bannerLoadFailures + 1, this.BANNER_RETRY_MAX_ATTEMPTS + 1);
    this.bannerRetryAt = Date.now() + delay;
    this.scheduleBannerRetry();
  }

  /** 복귀·팝업 닫힘·Pro 재판정도 같은 시각을 지킨다. 예약은 항상 하나뿐이다. */
  private scheduleBannerRetry() {
    if (!this.initialized || !this.wantBanner || this.bannerRetry) return;
    if (this.bannerLoadFailures > this.BANNER_RETRY_MAX_ATTEMPTS) return;
    this.bannerRetry = setTimeout(() => {
      this.bannerRetry = undefined;
      if (!this.wantBanner || this.bannerView !== 'none') return;
      void this.showBanner();
    }, Math.max(0, this.bannerRetryAt - Date.now()));
  }

  /**
   * 하단 광고 «자리»의 높이를 레이아웃에 알려준다.
   *
   * ★ 이 변수는 기본값이 50px 이다. 배너가 안 뜨는 사람(구독자)에게도 그 50px 가
   *   그대로 비워져 하단에 «죽은 띠»가 남는다. 광고를 없앴는데 자리가 남으면
   *   광고를 없앤 것이 아니다. 배너를 감출 때 0 으로 접는다.
   */
  private setAdSlotHeight(px: number) {
    if (typeof document === 'undefined') return;
    const el = (document.querySelector('.app-viewport') as HTMLElement) || document.documentElement;
    el.style.setProperty('--app-anchor-ad-height', `${Math.max(0, Math.round(px))}px`);
  }

  async hideBanner() {
    // 자리를 접는 것은 «구독자»일 때만이다. 모달 때문에 잠깐 감추는 경우까지
    // 접으면 레이아웃이 튄다 — 잠깐의 빈 띠가 화면이 들썩이는 것보다 낫다.
    // 구독은 영구 상태이므로 접는 것이 맞다.
    if (this.proActive) this.setAdSlotHeight(0);
    // ★ 2026-09-12: 여기서 `if (!this.initialized) return;` 으로 빠져나가고 있었다.
    //   그런데 AdMob 배너는 «네이티브 뷰»라 웹뷰가 리로드돼도 화면에 그대로 남는다.
    //   언어 변경처럼 리로드가 일어나면 이 모듈은 initialized=false 로 «새로» 시작하는데,
    //   그 순간 설정 시트가 뜨면서 보낸 숨기기 요청이 조용히 버려져
    //   **이전 세션의 배너가 설정 위에 그대로 떠 있었다**(대표 실기기 재현).
    //   숨기기는 우리 JS 상태와 무관하게 항상 시도한다 — 플러그인이 없으면 catch 가 삼킨다.
    try {
      const { AdMob } = await import('@capacitor-community/admob');
      await AdMob.hideBanner();
    } catch {}
  }

  /**
   * 백그라운드에 갔다 돌아왔을 때 배너를 되살린다.
   *
   * ★2026-09-21 대표 실기기(Android 13) 보고 수리:
   *   「SIGNUM 앱을 켜 두고 다른 앱 보다가 돌아오면 하단 광고가 사라진다 — 안드로이드에서만」.
   *   원인(코드에서 확인): 안드로이드는 앱이 백그라운드로 가면 AdMob 배너 «네이티브 뷰»가
   *   일시정지/제거된다. 플러그인은 그래서 `resumeBanner()` 를 제공하는데,
   *   **이 adManager 에는 그 호출이 아예 없었고**(show/hide 뿐) 복귀를 듣는 리스너도 없었다.
   *   UC 는 자기 ads.ts 에 resumeBanner 를 갖고 있어 같은 증상이 덜 보였다 —
   *   즉 «SIGNUM 에만, 안드로이드에서만» 이라는 관찰과 정확히 맞는다.
   *
   *   wantBanner(구독자 아님 + 억제 아님 + Pro 판정 완료)일 때만 되살린다.
   *   resume 이 실패하면 showBanner 로 다시 그린다(플러그인 상태가 날아간 경우).
   *   (2026-09-29 부터 팝업이 닫힐 때와 같은 revealBanner 한 곳을 탄다.)
   */
  async resumeBanner() {
    if (!this.initialized || !this.wantBanner) return;
    await this.revealBanner();
    console.log('[AdManager] ▶ Banner resumed');
  }

  /**
   * 숨겨 둔 배너를 다시 보인다 — 억제가 풀렸을 때(팝업·설정 닫힘)와 앱이 앞으로 돌아왔을 때 둘 다 여기를 탄다.
   *
   * ★2026-09-29: 억제를 풀 때 예전엔 showBanner 를 불렀다. 플러그인 원본을 보면 그게 틀렸다.
   *   · Android — 뷰가 이미 있으면 새 광고만 싣고 GONE 을 풀지 않는다 → 설정을 한 번 닫으면
   *     배너가 (백그라운드 왕복 전까지) 돌아오지 않았다.
   *   · iOS — 뷰를 지우고 새 요청을 보낸다 → 닫을 때마다 새 광고 요청 + 도착까지 빈 띠.
   *     팝업을 자주 여닫으면 요청이 광고 새로고침 권장 간격(30초 이상)보다 잦아진다.
   *   그래서 살아 있는 뷰는 resume 으로 «새 요청 없이» 숨김만 풀고, 뷰가 없을 때만 새로 띄운다.
   */
  private async revealBanner() {
    if (this.bannerView === 'none') { await this.showBanner(); return; }
    const ok = await this.unhideBanner();
    // 'loading' 에서의 실패는 iOS 가 «아직 붙은 뷰가 없어서»다 — 도착하면 syncLoadedBanner 가 맞춘다.
    // 'live' 인데 실패했다면 뷰가 사라진 것이니 처음부터 다시 띄운다.
    if (!ok && this.bannerView === 'live' && this.wantBanner) await this.showBanner();
  }

  /** 숨긴 배너를 «새 요청 없이» 되살린다(iOS isHidden=false · Android VISIBLE+resume). 성공하면 true. */
  private async unhideBanner(): Promise<boolean> {
    try {
      const { AdMob } = await import('@capacitor-community/admob');
      if (!this.wantBanner) return false; // 가져오는 사이 팝업이 다시 열렸다 — 되살리지 않는다
      await AdMob.resumeBanner();
      return true;
    } catch {
      return false;
    }
  }

  /** 광고가 실릴 때마다(첫 로드·자동 새로고침) 네이티브 표시 상태를 wantBanner 에 맞춘다. init() 의 Loaded 리스너 참고. */
  private async syncLoadedBanner() {
    if (!this.wantBanner) { await this.hideBanner(); return; }
    await this.unhideBanner();
  }

  /**
   * 포그라운드 복귀를 듣고 배너를 되살린다. init() 에서 한 번만 등록한다.
   * ⚠️ 중복 등록되면 복귀마다 resume 이 여러 번 불려 로그가 시끄러워진다 → 가드를 둔다.
   */
  private resumeHookBound = false;
  private async bindResumeHook() {
    if (this.resumeHookBound) return;
    this.resumeHookBound = true;
    try {
      const { App } = await import('@capacitor/app');
      App.addListener('appStateChange', ({ isActive }: { isActive: boolean }) => {
        if (!isActive) return;
        void this.resumeBanner();
        this.refreshInterstitialOnResume();
      });
    } catch { /* 네이티브 아님 — 웹에서는 할 일이 없다 */ }
  }

  /** 구글이 이 사용자에게 «광고 개인정보 설정» 진입점을 요구하는가 */
  needsPrivacyOptions(): boolean {
    return this.initialized && this.privacyOptionsRequired;
  }

  /** 동의를 바꾸거나 철회할 수 있게 구글 폼을 다시 연다 */
  async openPrivacyOptions(): Promise<void> {
    if (!this.initialized) return;
    try {
      const { AdMob } = await import('@capacitor-community/admob');
      await (AdMob as { showPrivacyOptionsForm?: () => Promise<void> }).showPrivacyOptionsForm?.();
    } catch (err) {
      console.warn('[AdManager] privacy options form unavailable:', err);
    }
  }

  // Single source of truth for whether the banner SHOULD be visible. Derived from
  // every input so no path (setPro / setBannerSuppressed) can leave a stale flag:
  // show only once Pro status is known AND the user isn't Pro AND nothing suppresses.
  private recomputeWantBanner() {
    this.wantBanner = this.proKnown && !this.proActive && !this.bannerSuppressed;
  }

  async setBannerSuppressed(suppressed: boolean) {
    this.bannerSuppressed = suppressed;
    this.recomputeWantBanner();
    if (suppressed) {
      clearTimeout(this.bannerRetry);
      this.bannerRetry = undefined;
    }
    // 숨기기는 초기화 전에도 반드시 실행한다(리로드 직후 남아 있는 네이티브 배너를 내리려면
    // 여기서 빠져나가면 안 된다). 보여주기만 init 완료 뒤로 미룬다.
    if (suppressed) { await this.hideBanner(); return; }
    if (!this.initialized) return; // init() 이 끝나면 wantBanner 를 적용한다
    // 되살리기는 showBanner 가 아니라 revealBanner 다 — 이유는 revealBanner 주석(Android 는 show 가 숨김을 안 푼다).
    if (this.wantBanner) await this.revealBanner();
  }

  /**
   * Pro (ad-free) status. Drives banner visibility so the banner is shown ONLY once
   * Pro status is known (never on cold-start before it resolves → no flash for
   * subscribers). Non-Pro → show banner; Pro → hide. Also gates interstitials.
   * Safe to call before init() (the desired state is applied when init finishes).
   */
  async setPro(subscriber: boolean, reverse = false) {
    this.storeSubscriber = subscriber;
    const isPro = subscriber || reverse;
    const startPreloads = !this.proKnown || this.proActive;
    this.proActive = isPro;
    this.proKnown = true;
    this.recomputeWantBanner();
    // 구독자 → 자리까지 접는다. 해지 → 기본 높이로 되돌린다(배너가 뜨면
    // SizeChanged 가 실측값으로 다시 맞춘다).
    this.setAdSlotHeight(isPro ? 0 : AD_SLOT_DEFAULT_PX);
    if (isPro) {
      clearTimeout(this.bannerRetry);
      this.bannerRetry = undefined;
      this.interstitialPending = false;
      clearTimeout(this.interstitialRetry);
      this.interstitialRetry = undefined;
      clearTimeout(this.rewardedRetry);
      this.rewardedRetry = undefined;
    }
    if (!this.initialized) return; // init() applies wantBanner when it finishes
    if (!isPro && startPreloads) {
      if (!this.interstitialLoaded) void this.preloadInterstitial();
      if (!this.rewardedLoaded) void this.preloadRewarded();
    }
    if (this.wantBanner) await this.showBanner();
    else await this.hideBanner();
  }

  isProActive(): boolean {
    // 광고 억제와 스토어 권한 신호를 분리한다.
    return this.storeSubscriber;
  }

  // --- Interstitial Ad (전면, 페이지 전환 시) ---
  private preloadInterstitial(): Promise<void> {
    if (!this.initialized || !this.proKnown || this.proActive) return Promise.resolve();
    if (this.interstitialLoaded) return Promise.resolve();
    if (this.interstitialPreparation) return this.interstitialPreparation;
    clearTimeout(this.interstitialRetry);
    this.interstitialRetry = undefined;
    const generation = this.interstitialGeneration;
    const pending: Promise<void> = withDeadline(import('@capacitor-community/admob').then(async ({ AdMob }) => {
      if (!this.proKnown || this.proActive) return;
      await AdMob.prepareInterstitial({
        adId: this.config.interstitialId,
        isTesting: this.config.testMode,
      });
      // 상한 뒤 늦은 성공도 표시가 시작되기 전 같은 세대라면 사용할 수 있다.
      if (generation === this.interstitialGeneration && this.proKnown && !this.proActive) {
        this.interstitialLoaded = true;
        this.interstitialLoadFailures = 0;
        clearTimeout(this.interstitialRetry);
        this.interstitialRetry = undefined;
        this.emit('interstitialReady');
      }
    }), FULL_SCREEN_PREPARE_TIMEOUT_MS, 'interstitial prepare timeout', () => {
      if (this.interstitialPreparation !== pending) return;
      // 세션 상한도 같은 시각에 끝날 수 있다. 후속 prepare 전에 만료한 요청만 해제한다.
      this.interstitialPreparation = undefined;
      if (!this.interstitialLoaded) this.scheduleInterstitialRetry();
    }).catch(error => {
      if (this.interstitialPreparation === pending && !this.interstitialLoaded) this.scheduleInterstitialRetry();
      throw error;
    }).finally(() => {
      if (this.interstitialPreparation === pending) this.interstitialPreparation = undefined;
    });
    this.interstitialPreparation = pending;
    // Keep the original rejection for a waiting session, but handle background failures.
    void pending.catch(() => {});
    return pending;
  }

  /** 로드 실패(no-fill·네트워크) 뒤 한 번만 예약한다 — 백오프 상한·횟수 상한으로 공급사 과다 요청을 막는다. */
  private scheduleInterstitialRetry() {
    if (!this.proKnown || this.proActive || this.interstitialRetry) return;
    if (this.interstitialLoadFailures >= this.INTERSTITIAL_RETRY_MAX_ATTEMPTS) return;
    const delay = Math.min(
      this.INTERSTITIAL_RETRY_BASE_MS * 2 ** this.interstitialLoadFailures,
      this.INTERSTITIAL_RETRY_MAX_MS,
    );
    this.interstitialLoadFailures++;
    this.interstitialRetry = setTimeout(() => {
      this.interstitialRetry = undefined;
      if (this.proActive || this.interstitialLoaded) return;
      void this.preloadInterstitial();
    }, delay);
  }

  /** 앞으로 돌아왔을 때 준비된 전면이 없고 진행 중인 로드·예약도 없으면 한 번 다시 준비한다. */
  private refreshInterstitialOnResume() {
    if (!this.initialized || !this.proKnown || this.proActive || this.interstitialLoaded) return;
    if (this.interstitialPreparation || this.interstitialRetry) return;
    this.interstitialLoadFailures = 0; // 사람의 복귀 = 새 실패 연속의 시작
    void this.preloadInterstitial();
  }

  /** 특정 요청의 종료 또는 다른 요청의 유효한 성공을 기다린다. 세션 종료 시 구독도 해제한다. */
  private waitForPreparedAd(format: 'interstitial' | 'rewarded') {
    const event = format === 'interstitial' ? 'interstitialReady' : 'rewardedReady';
    const ready = () => format === 'interstitial' ? this.interstitialLoaded : this.rewardedLoaded;
    let notify!: () => void;
    let cancelled = false;
    const cancel = () => { cancelled = true; this.off(event, notify); };
    const promise = new Promise<void>((resolve, reject) => {
      notify = () => { if (ready()) { cancel(); resolve(); } };
      this.on(event, notify);
      const prepare = () => {
        if (cancelled) return;
        const pending = format === 'interstitial' ? this.preloadInterstitial() : this.preloadRewarded();
        void pending.then(() => {
          if (cancelled) return;
          if (ready() || !this.proKnown || this.proActive) { cancel(); resolve(); }
          // 이전 세대의 준비가 끝났다면 현재 세대의 준비까지 기다린다.
          else prepare();
        }, error => {
          cancel();
          if (ready()) resolve();
          else reject(error);
        });
      };
      prepare();
      notify();
    });
    return { promise, cancel };
  }

  /** 종료 후 한 번 재준비한다. 이전 세대의 진행 중 로드는 끝날 때까지 중복 요청하지 않는다. */
  private async prepareNextAd(format: 'interstitial' | 'rewarded'): Promise<void> {
    const interstitial = format === 'interstitial';
    const generation = interstitial ? this.interstitialGeneration : this.rewardedGeneration;
    const pending = interstitial ? this.interstitialPreparation : this.rewardedPreparation;
    if (pending) await pending.catch(() => {});
    if (generation !== (interstitial ? this.interstitialGeneration : this.rewardedGeneration)) return;
    await (interstitial ? this.preloadInterstitial() : this.preloadRewarded()).catch(() => {});
  }

  async showInterstitial(): Promise<boolean> {
    if (!this.initialized || !this.proKnown || this.proActive || fullScreenAds.isBusy()) return false;
    let showAttempted = false;
    let invalidated = false;
    const invalidate = () => {
      if (invalidated) return;
      invalidated = true;
      this.interstitialLoaded = false;
      this.interstitialGeneration++;
    };
    let cancelPrepare = () => {};
    const result = await fullScreenAds.run({
      format: 'interstitial',
      // { ad } 상자로 넘긴다 — 플러그인 자체를 resolve 하면 Capacitor 프록시의 `then` 때문에
      // 영원히 안 끝난다(fullScreenAdSession.ts LoadedFullScreenAd 주석, 10/15~ 노출 0 의 원인).
      load: async () => ({ ad: (await import('@capacitor-community/admob')).AdMob }),
      prepare: async () => {
        if (this.interstitialLoaded) return;
        const waiting = this.waitForPreparedAd('interstitial');
        cancelPrepare = waiting.cancel;
        await waiting.promise;
      },
      canShow: () => {
        showAttempted = !this.proActive && this.interstitialLoaded;
        return showAttempted;
      },
      onShowStarted: invalidate,
    });
    cancelPrepare();
    // 거절·시작 통지 누락도 소비 여부를 알 수 없는 슬롯은 재사용하지 않는다.
    if (showAttempted) invalidate();
    if (result.shown) this.trackImpression('interstitial');
    void this.prepareNextAd('interstitial');
    return result.shown;
  }

  /** True only when a full-screen ad is policy/UX-safe to show right now. */
  canShowInterstitial(): boolean {
    if (!this.initialized || !this.proKnown || this.proActive || !this.interstitialLoaded || fullScreenAds.isBusy()) return false;
    const now = Date.now();
    // ★ 보상형을 본 사용자에게는 1시간 동안 전면광고를 띄우지 않는다 (2026-08-19, 대표 지시).
    //   「광고를 봐서 데이터를 열었는데 전면광고까지 보면 과하다」 — 업계 기준과도 맞는다:
    //   구글 권장은 «사용자당 시간당 전면 1회»이고, 보상형을 본 참여 사용자에게 곧바로
    //   전면을 얹는 건 광고 피로의 대표 사례로 꼽힌다.
    //   언락 자체가 「사용자가 주의를 지불했다」는 신호라 그대로 재사용한다(1시간 동일).
    if (this.isPremiumUnlocked()) return false;
    this.restoreInterstitialFrequency(now);
    return this.interstitialShownToday < this.INTERSTITIAL_MAX_PER_DAY && !this.interstitialTimeBlocked(now);
  }

  private restoreInterstitialFrequency(now: number) {
    if (!this.interstitialFrequencyRestored) {
      this.interstitialFrequencyRestored = true;
      try {
        const saved = JSON.parse(localStorage.getItem(INTERSTITIAL_FREQUENCY_KEY) || '{}');
        if (typeof saved.date === 'string' && Number.isSafeInteger(saved.count) && saved.count >= 0) {
          this.interstitialDay = saved.date;
          this.interstitialShownToday = saved.count;
        }
        if (Number.isFinite(saved.lastShownAt) && saved.lastShownAt >= 0) this.lastInterstitialAt = saved.lastShownAt;
      } catch { /* 저장소 불가·손상 시 메모리 상한은 유지 */ }
    }
    const date = new Date(now);
    const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    if (this.interstitialDay !== day) {
      this.interstitialDay = day;
      this.interstitialShownToday = 0;
    }
  }

  private interstitialTimeBlocked(now: number): boolean {
    return isFirstRunGraceActive()
      || now - this.sessionStartedAt < this.INTERSTITIAL_COLD_START_GRACE_MS
      || (this.lastInterstitialAt > 0 && now - this.lastInterstitialAt < this.INTERSTITIAL_MIN_INTERVAL_MS);
  }

  /** 보류는 최대 하나. 타이머·복귀로 표시하지 않고 다음 탭 전환에서만 재시도한다. */
  async onInterstitialTabSwitch(triggerDue: boolean): Promise<boolean> {
    if (!triggerDue && !this.interstitialPending) return false;
    return this.maybeShowInterstitial();
  }

  /**
   * The ONE entry point every interstitial trigger should call. Applies the
   * shared frequency governance, then shows the ad. Returns whether it showed.
   */
  async maybeShowInterstitial(): Promise<boolean> {
    if (!this.initialized || !this.proKnown || this.proActive || this.isPremiumUnlocked()) return false;
    const now = Date.now();
    this.restoreInterstitialFrequency(now);
    if (this.interstitialShownToday >= this.INTERSTITIAL_MAX_PER_DAY) return false;
    if (this.interstitialTimeBlocked(now)) {
      this.interstitialPending = true;
      return false;
    }
    if (!this.canShowInterstitial()) return false;
    this.interstitialPending = false;
    const shown = await this.showInterstitial();
    if (shown) {
      this.lastInterstitialAt = Date.now();
      // 자정에 걸쳐 본 광고는 표시 완료일에 기록한다(최소 간격은 날짜와 무관).
      this.restoreInterstitialFrequency(this.lastInterstitialAt);
      this.interstitialShownToday++;
      try {
        localStorage.setItem(INTERSTITIAL_FREQUENCY_KEY, JSON.stringify({
          date: this.interstitialDay, count: this.interstitialShownToday, lastShownAt: this.lastInterstitialAt,
        }));
      } catch { /* 저장소 불가 시 같은 JS 수명 안에서 상한 유지 */ }
    }
    return shown;
  }

  // --- Rewarded Video (보상형, 프리미엄 지표 언락) ---
  private preloadRewarded(): Promise<void> {
    if (!this.initialized || !this.proKnown || this.proActive) return Promise.resolve();
    if (this.rewardedLoaded) return Promise.resolve();
    clearTimeout(this.rewardedRetry);
    this.rewardedRetry = undefined;
    if (this.rewardedPreparation) return this.rewardedPreparation;
    const generation = this.rewardedGeneration;
    // 전면과 같은 상한 — 끝나지 않는 준비가 rewardedPreparation 을 붙잡아 다음 시청 시도까지 막지 않게 한다.
    const pending: Promise<void> = withDeadline(import('@capacitor-community/admob').then(async ({ AdMob }) => {
      if (!this.proKnown || this.proActive) return;
      await AdMob.prepareRewardVideoAd({
        adId: this.config.rewardedId,
        isTesting: this.config.testMode,
      });
      if (generation === this.rewardedGeneration && this.proKnown && !this.proActive) {
        this.rewardedLoaded = true;
        this.emit('rewardedReady');
      }
    }), FULL_SCREEN_PREPARE_TIMEOUT_MS, 'rewarded prepare timeout', () => {
      if (this.rewardedPreparation === pending) this.rewardedPreparation = undefined;
    }).finally(() => {
      if (this.rewardedPreparation === pending) this.rewardedPreparation = undefined;
    });
    this.rewardedPreparation = pending;
    void pending.catch(() => {});
    return pending;
  }

  async showRewarded(): Promise<RewardResult | null> {
    const result = await this.presentRewarded();
    if (result.reward) this.grantPremiumAccess();
    return result.reward;
  }

  async showGateRewarded(stillActive: () => boolean = () => true): Promise<'earned' | 'dismissed' | 'unavailable' | 'busy'> {
    if (!stillActive() || this.proActive || fullScreenAds.isBusy()) return 'busy';
    // 12/9: only the gate day pass answers early (its sheet must unlock so trial/restore stay usable).
    const result = await this.presentRewarded(stillActive, FULL_SCREEN_AD_VIEW_TIMEOUT_MS);
    if (result.reward) return 'earned';
    if (this.proActive) return 'busy';
    return result.shown ? 'dismissed' : 'unavailable';
  }

  private async presentRewarded(stillActive?: () => boolean, answerAfterShowedMs?: number) {
    if (!this.proKnown || this.proActive || !this.initialized || fullScreenAds.isBusy()) {
      return { reward: null, shown: false };
    }
    clearTimeout(this.rewardedRetry);
    this.rewardedRetry = undefined;
    let showAttempted = false;
    let invalidated = false;
    const invalidate = () => {
      if (invalidated) return;
      invalidated = true;
      this.rewardedLoaded = false;
      this.rewardedGeneration++;
      this.emit('rewardedReady');
    };
    let cancelPrepare = () => {};
    const result = await fullScreenAds.run({
      format: 'rewarded',
      load: async () => ({ ad: (await import('@capacitor-community/admob')).AdMob }),
      prepare: async () => {
        if (this.rewardedLoaded) return;
        const waiting = this.waitForPreparedAd('rewarded');
        cancelPrepare = waiting.cancel;
        await waiting.promise;
      },
      canShow: () => {
        showAttempted = !this.proActive && this.rewardedLoaded && (stillActive?.() ?? true);
        return showAttempted;
      },
      onShowStarted: invalidate,
      answerAfterShowedMs,
    });
    cancelPrepare();
    if (showAttempted) invalidate();
    if (result.shown) void this.prepareNextAd('rewarded');
    else if (showAttempted && !this.proActive) {
      // One delayed retry after a failed presentation; a failed reload does not
      // schedule another retry. A new user attempt cancels this pending timer.
      this.rewardedRetry = setTimeout(() => {
        this.rewardedRetry = undefined;
        if (!this.proActive && !this.rewardedLoaded) {
          void this.prepareNextAd('rewarded');
        }
      }, 2_000);
    }
    if (result.reward) this.trackImpression('rewarded');
    return result;
  }

  isRewardedReady(): boolean {
    return this.rewardedLoaded;
  }

  // --- Premium Access (보상형 비디오 시청 후 1시간 언락) ---
  private grantPremiumAccess() {
    const UNLOCK_DURATION = 60 * 60 * 1000; // 1시간
    const state: UnlockState = {
      unlockedUntil: Date.now() + UNLOCK_DURATION,
      tier: 'premium',
    };
    try {
      localStorage.setItem(UNLOCK_KEY, JSON.stringify(state));
    } catch {}
    this.emit('unlock', state);
    window.dispatchEvent(new Event('signum:unlock'));
  }

  isPremiumUnlocked(): boolean {
    try {
      const raw = localStorage.getItem(UNLOCK_KEY);
      if (!raw) return false;
      const state: UnlockState = JSON.parse(raw);
      return state.unlockedUntil > Date.now();
    } catch {
      return false;
    }
  }

  getRemainingUnlockTime(): number {
    try {
      const raw = localStorage.getItem(UNLOCK_KEY);
      if (!raw) return 0;
      const state: UnlockState = JSON.parse(raw);
      return Math.max(0, state.unlockedUntil - Date.now());
    } catch {
      return 0;
    }
  }

  // --- Analytics ---
  private trackImpression(format: AdFormat) {
    try {
      const stats = JSON.parse(localStorage.getItem(AD_STATS_KEY) || '{}');
      const today = new Date().toISOString().split('T')[0];
      if (!stats[today]) stats[today] = { banner: 0, interstitial: 0, rewarded: 0 };
      stats[today][format]++;
      localStorage.setItem(AD_STATS_KEY, JSON.stringify(stats));
    } catch {}
  }

  getStats() {
    try {
      return JSON.parse(localStorage.getItem(AD_STATS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  // --- Event System ---
  on(event: string, callback: Function) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(callback);
  }

  off(event: string, callback: Function) {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: string, data?: any) {
    this.listeners.get(event)?.forEach(cb => cb(data));
  }
}

// Singleton export
export const adManager = new AdManagerService();

// React hook for convenience
export function useAdUnlockStatus() {
  if (typeof window === 'undefined') return { unlocked: false, remaining: 0 };
  return {
    unlocked: adManager.isPremiumUnlocked(),
    remaining: adManager.getRemainingUnlockTime(),
  };
}
