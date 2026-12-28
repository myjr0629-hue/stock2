import { headers, cookies } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { locales, type Locale } from '@/i18n/routing';
import { ConsentGuard } from '@/components/ConsentGuard';
import { AuthGuard } from '@/components/AuthGuard';
import { DeactivationGuard } from '@/components/DeactivationGuard';
import { TierProvider } from '@/contexts/TierContext';
import { DeviceProvider } from '@/contexts/DeviceContext';
import { WebSocketProvider } from '@/providers/WebSocketProvider';

import {
    LandingHeader, StickyFoundingBar, Footer, CustomTickerBar, AdminVisitorWidget,
    MobileHeader, MobileBottomNav, MobileLegalFooter,
} from '@/components/LocaleWebChrome';
import { appGuardMessages } from '@/i18n/AppPageMessages';
import { AppViewMessages } from '@/i18n/AppViewMessages';

// Native App (Capacitor — no-op on web)
import { NativeAppProvider } from '@/components/native/NativeAppProvider';
import { NativePullToRefresh } from '@/components/native/NativePullToRefresh';
import { ChunkErrorRecovery } from '@/components/ChunkErrorRecovery';

// ★ 로케일 홈의 메타데이터 (2026-08-22 실측으로 추가)
//   루트 layout 의 `title: "SIGNUM HQ"` 가 전 페이지에 그대로 깔려 있었다.
//   사이트에서 «권위가 가장 높은» 홈이 아무 검색어도 겨냥하지 않고 있었고,
//   /how-it-works 와 /pricing 은 홈과 제목·설명이 «완전히 중복»이라
//   구글이 저품질 중복으로 볼 수 있었다.
//   page.tsx 가 'use client' 라 메타데이터를 export 할 수 없어 레이아웃에서 준다(UC 와 같은 패턴).
//   ★지금은 홈이 (home)/layout.tsx 에서 자기 메타를 갖는다 — 여기 값은 «자기 메타가 없는» 화면(앱 화면 app-view·ticker·watchlist 등)의 기본 제목이다.
//   ★2026-11-16 대표 «주식 전반을 아우르는 앱» → 다크풀·맥스페인 제목을 «미국 주식 앱» 제목으로(다크풀·옵션 페이지는 각자 메타가 있어 영향 없음).
const HOME_META: Record<string, { title: string; desc: string }> = {
  ko: {
    title: 'SIGNUM HQ — 미국주식 실시간 주가·AI 분석 앱',
    desc: '내 종목 실시간 주가(정규장), 지금 볼 포인트를 AI가 한 줄로 해석, 미국 증시 뉴스, AI 브리핑, 장마감 리포트, 실적 일정, 알림. 무료로 시작하세요. 투자 자문이 아닌 정보 제공입니다.',
  },
  en: {
    title: 'SIGNUM HQ — Real-Time Stock Prices & AI Stock Analysis',
    desc: 'Real-time stock prices during market hours, a one-line AI read on what to watch in each of your stocks, market news, AI briefings, a closing report, the earnings calendar and alerts. Start free. Information, not investment advice.',
  },
  ja: {
    title: 'SIGNUM HQ — 米国株の株価リアルタイム・AI分析アプリ',
    desc: 'マイ銘柄の株価をリアルタイムで（通常取引時間）、いま見るべきポイントをAIが一行で分析。ニュース、AIブリーフ、引け後レポート、決算日程、通知。無料で始められます。投資助言ではなく情報提供です。',
  },
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const m = HOME_META[locale] || HOME_META.en;
  return {
    title: m.title,
    description: m.desc,
    // RSS 자동발견 — 이 <link> 가 없으면 Feedly 등 리더가 URL 을 직접 쳐야만 찾는다.
    // 즉 피드를 만들어도 «발견»되지 않는다.
    alternates: {
      types: { 'application/rss+xml': [{ url: `/${locale}/feed.xml`, title: m.title }] },
    },
  };
}


export function generateStaticParams() {
    return locales.map((locale) => ({ locale }));
}

type Props = {
    children: React.ReactNode;
    params: Promise<{ locale: string }>;
};

export default async function LocaleLayout({ children, params }: Props) {
    const { locale } = await params;

    // Validate locale
    if (!locales.includes(locale as Locale)) {
        notFound();
    }

    // Load messages for the current locale
    const allMessages = await getMessages();

    // ⚠️ [2026-09-01] 클라이언트로 «사전 전체»를 넘기고 있었다.
    //
    //   실측: /en/flow/NVDA 의 HTML 372KB 중 **332KB(90%)가 이 플라이트 데이터**였다.
    //   실제 마크업은 32KB 뿐이다. 그리고 이 보일러플레이트는 티커 3,585개
    //   페이지에 «똑같이» 실린다 → 구글에겐 전부 중복 페이지로 보이고,
    //   크롤 예산도 거기서 탄다(색인 531/960 · 중복 156 의 유력한 원인).
    //
    //   아래 묶음들은 how-it-works 페이지에서만 쓰이고 그 페이지들은 전부
    //   **서버 컴포넌트**(getTranslations)다 — 클라이언트 프로바이더에 넣을
    //   이유가 없다. 73개 클라이언트 파일이 쓰는 네임스페이스를 전수 조사해
    //   확인했다.
    //
    //   ⚠️ 새 클라이언트 컴포넌트가 이 중 하나를 쓰게 되면 «조용히» 빈 문자열이
    //      된다. 그때는 여기서 빼면 된다.
    const SERVER_ONLY_NAMESPACES = [
        'commandGuide', 'flowGuide', 'guardianGuide', 'intelGuide',
        'dashboardGuide', 'portfolioGuide', 'watchlistGuide',
        'flowRadarGuide', 'howItWorks',
    ];
    //   한 걸음 더: «순수 SEO 경로»(티커 3,585개 · 학습 · 다크풀 등)는 앱 UI
    //   컴포넌트를 아예 렌더하지 않는다. 그 경로에서는 앱 전용 묶음도 뺀다.
    //   ⚠️ `/flow` (티커 없음)는 앱 화면이므로 «제외하지 않는다» —
    //      `/flow/NVDA` 처럼 티커가 붙은 것만 SEO 경로다.
    const seoPath = await (async () => {
        const h = await headers();
        return h.get('x-pathname') || '';
    })();
    const isSeoRoute = /^\/(?:en|ko|ja)?\/?(?:flow\/[A-Z][A-Z0-9.\-]{0,6}|learn|dark-pool|options-flow|tickers|how-it-works|rankings|earnings-week|market-hours|santa-rally|heatmap|earnings-moves|best-stocks-2026|korean-investors-2026|january-effect|ces-2027-stocks|nasdaq-100-changes|anthropic-lockup|spacex-lockup|openai-ipo|sp500-dividend-stocks|dogs-of-the-dow-2027|sp500-forecast-2027|tools\/average-price|tools\/stock-profit|tools\/wash-sale|tools\/superficial-loss|stock-price-on-date|stock-splits-2027|stock-split-history|sp500-stocks-2026|my-2026|today|s\/(?:pick|line|earn)\/[A-Z][A-Z0-9.\-]{0,6})(?:\/|$)/.test(seoPath);
    const APP_ONLY_NAMESPACES = [
        'flowRadarUI', 'sectorSession', 'dashboard', 'signalCoreV3',
        'guardian', 'intel', 'alphaReport', 'tacticalReport', 'command', 'pricing',
    ];
    const dropped = new Set([
        ...SERVER_ONLY_NAMESPACES,
        ...(isSeoRoute ? APP_ONLY_NAMESPACES : []),
    ]);
    // Match the requested route only. Native cookies and referers can also occur on web pages.
    const appRoute = /^\/(?:en|ko|ja)\/app-view(?:\/|$)/.test(seoPath);
    const messages = appRoute ? appGuardMessages(allMessages) : Object.fromEntries(
        Object.entries(allMessages as Record<string, unknown>).filter(([k]) => !dropped.has(k)),
    );

    // SERVER-SIDE MOBILE DETECTION (Absolute DOM Bifurcation)
    // Avoids hydration mismatch and heavy desktop CSS fetching on mobile.
    const headersList = await headers();
    const userAgent = headersList.get('user-agent') || '';
    const isMobileDevice = /iPhone|iPad|iPod|Android|Mobile/i.test(userAgent);

    // [APP-VIEW DETECT] 앱 전용 뷰에서는 모든 웹용 헤더/푸터 및 불필요한 레이아웃 요소를 감추어 모바일 화면을 순수 보장
    const nextUrl = headersList.get('x-middleware-request-next-url') || '';
    const referer = headersList.get('referer') || '';
    const customPathname = headersList.get('x-pathname') || '';
    // The native SIGNUM shell sets a `sig_native` cookie (NativeAppProvider). It is a
    // stable, header-independent app signal that survives client (RSC) re-renders —
    // critical because the iOS WKWebView UA lacks "Capacitor", so a cross-locale
    // push deep-link re-render could otherwise re-evaluate isAppView from ambiguous
    // headers and flash the web site chrome. Web users never set this cookie.
    const nativeCookie = (await cookies()).get('sig_native')?.value === '1';
    const isAppView = nextUrl.includes('/app-view') || referer.includes('/app-view') || customPathname.includes('/app-view') || userAgent.includes('Capacitor') || nativeCookie;

    // [UNDERCURRENT PROTO] The spin-off prototype route renders bare (no site
    // header/footer) but must NOT get the is-app-view class (different theme).
    // Pathname-scoped only (no referer matching) — every existing route keeps
    // identical behavior (hideChrome === isAppView for them).
    const isUndercurrent = nextUrl.includes('/undercurrent') || customPathname.includes('/undercurrent');
    // [WIM PROTO] Why'd It Move? — same isolation as Undercurrent (bare shell,
    // own bright theme, no SIGNUM chrome/ad stack). Pathname-scoped only.
    const isWim = nextUrl.includes('/wim') || customPathname.includes('/wim');
    // [RADAR PROTO] 기관 레이더 — same bare isolation (own dark theme).
    const isRadar = nextUrl.includes('/radar') || customPathname.includes('/radar');
    const hideChrome = isAppView || isUndercurrent || isWim || isRadar;

    const shell = (
            <div lang={locale} className={`flex flex-col min-h-screen ${locale === 'en' ? 'font-jakarta' : 'font-body'} ${isAppView ? 'is-app-view' : ''}`}>
                <ChunkErrorRecovery />
                <ConsentGuard>
                    <TierProvider>
                        <DeviceProvider isMobile={isMobileDevice}>
                        <AuthGuard>
                            <DeactivationGuard>
                                
                                {/* 1. HEADER (Bifurcated) */}
                                {!hideChrome && (
                                    isMobileDevice ? (
                                        <MobileHeader />
                                    ) : (
                                        <div className="sticky top-0 z-50">
                                            <LandingHeader />
                                            <CustomTickerBar />
                                        </div>
                                    )
                                )}

                                {/* 2. MAIN CONTENT
                                    Undercurrent is a SEPARATE app with its own shell logic
                                    (locale bootstrap, back handling, LIGHT theme, own ad stack).
                                    NativeAppProvider is SIGNUM-app-only — inside the Undercurrent
                                    shell it initialized SIGNUM's ads (surprise ATT prompt), forced
                                    a dark status bar and double-handled Android back. Skip it. */}
                                <WebSocketProvider>
                                    {isUndercurrent || isWim || isRadar ? (
                                        children
                                    ) : (
                                        <NativeAppProvider>
                                            <NativePullToRefresh>
                                                {children}
                                            </NativePullToRefresh>
                                        </NativeAppProvider>
                                    )}
                                </WebSocketProvider>

                                {/* 3. FOOTER / BOTTOM NAV (Bifurcated) */}
                                {!hideChrome && (
                                    isMobileDevice ? (
                                        <>
                                            <MobileLegalFooter />
                                            <MobileBottomNav />
                                            {/* ★2026-10-06 폰에도 띄운다 — 폰 UA 에선 «앱으로 무료 시작»(홈만, 탭바 위) · 대표 10/6 «폰에서만 «앱으로 무료 시작»».
                                                그전엔 PC 가지에만 있어 실제 폰(이 가지)엔 띠 자체가 없었다. components/landing/StickyFoundingBar.tsx */}
                                            <StickyFoundingBar />
                                        </>
                                    ) : (
                                        <>
                                            <Footer />
                                            <AdminVisitorWidget />
                                            <StickyFoundingBar />
                                        </>
                                    )
                                )}
                                
                            </DeactivationGuard>
                        </AuthGuard>
                        </DeviceProvider>
                    </TierProvider>
                </ConsentGuard>
            </div>
    );
    return (
        <NextIntlClientProvider messages={messages}>
            {appRoute ? <AppViewMessages>{shell}</AppViewMessages> : shell}
        </NextIntlClientProvider>
    );
}
