// src/app/ticker/page.tsx
// [PERF V73] ZERO BLANK SCREEN — 4-Tier SSR Data Pipeline
// Tier 1: Redis (0ms) → Tier 2: DynamoDB Unified Cache (~50ms) → Tier 3: DynamoDB Snapshots (~200ms) → Tier 4: Safe fallback
// LiveTickerDashboard uses useFlowData (SWR) internally for all price data.

import { editionLevels } from '@/services/optionMetricsService';
import { TickerPageClient } from "./TickerPageClient";
import { TerminalGateWrapper } from '@/components/gate/TerminalGateWrapper';
import { getFromCache, setInCache } from '@/services/redisClient';
import { getStockDataLight } from '@/services/marketDataLight';
import { getStockChartData } from '@/services/stockApi';
import { calculateWhaleIndex } from '@/services/alphaEngine';
import EarningsAppBar from '@/components/seo/EarningsAppBar';
import { EP_COPY } from '@/lib/seo/earningsPage';
import { toLoc } from '@/lib/earningsWeek';

export const dynamic = 'force-dynamic';

interface Props {
    params: Promise<{ locale: string }>;
    searchParams: Promise<{ ticker?: string; range?: string; extended?: string }>;
}

export default async function TickerPage({ params, searchParams }: Props) {
    const resolvedParams = await searchParams;
    const routeParams = await params;
    const ticker = resolvedParams.ticker?.toUpperCase();
    const range = resolvedParams.range || "1d";
    const locale = routeParams.locale || "en";

    if (!ticker) {
        return (
            <div className="min-h-screen font-sans bg-slate-950 text-slate-200">
                <main className="mx-auto max-w-5xl px-6 pb-12">
                    <div className="border border-slate-800 bg-slate-900/50 rounded-lg p-6">
                        <div className="text-lg font-bold mb-2 text-white">Ticker required</div>
                        <div className="text-sm text-slate-400">Example: /ticker?ticker=NVDA</div>
                    </div>
                </main>
            </div>
        );
    }

    // [SSR HYDRATION] Pre-fetch stock data, unified cache, and chart — ALL in parallel
    // [V5.1 FIX] Chart timeout 2500ms (was 1500ms) — prevents blank chart SSR miss
    // 1500ms was causing frequent timeouts → initialChartData=null → 2-3s client-side SWR delay
    const chartWithTimeout = Promise.race([
        getStockChartData(ticker, (range || '1d') as any).catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 2500))
    ]);

    const [initialStockData, rawUnifiedData, rawOverviewData, initialChartData] = await Promise.all([
        getStockDataLight(ticker).catch(() => null),
        getFromCache<any>(`cache:command:unified:v5:${ticker}`).catch(() => null),         // Language-independent data
        getFromCache<any>(`cache:command:overview:${ticker}:${locale}`).catch(() => null), // Language-specific overview
        chartWithTimeout,
    ]);

    // ═══════════════════════════════════════════════════════════════
    // [V73] 4-TIER SSR DATA PIPELINE — guarantees data for every load
    // ═══════════════════════════════════════════════════════════════
    let initialUnifiedData = rawUnifiedData ? { ...rawUnifiedData, overview: rawOverviewData || rawUnifiedData.overview || null } : null;

    // ── Tier 2: DynamoDB Unified Cache (2s timeout — DynamoDB can hang on Vercel) ──
    if (!initialUnifiedData) {
        try {
            const dynamoUnified = await Promise.race([
                import('@/lib/aws/unifiedCacheProvider').then(m => m.getUnifiedCache(ticker, locale)),
                new Promise<null>(r => setTimeout(() => r(null), 2000))
            ]);
            if (dynamoUnified && (dynamoUnified.structure || dynamoUnified.options)) {
                const { overview: _discard, ...dynData } = dynamoUnified;
                const dynOverview = rawOverviewData || await getFromCache<any>(`cache:command:overview:${ticker}:${locale}`).catch(() => null);
                initialUnifiedData = { ...dynData, overview: dynOverview || null };
                setInCache(`cache:command:unified:v5:${ticker}`, dynData, 1800).catch(() => {});
            }
        } catch { /* DynamoDB Unified Cache unavailable */ }
    }

    // ── Tier 3: DynamoDB Individual Snapshots (2s timeout) ──
    if (!initialUnifiedData) {
        try {
            const snapResult = await Promise.race([
                import('@/lib/aws/dynamoDataProvider').then(async m => {
                    const snap = await m.getTickerSnapshot(ticker);
                    return { snap, isDataFresh: m.isDataFresh };
                }),
                new Promise<null>(r => setTimeout(() => r(null), 2000))
            ]);
            if (snapResult) {
                const { snap, isDataFresh } = snapResult;
                if (snap.price && (isDataFresh(snap.price.date) || isWithin3Days(snap.price.date))) {
                const gex = snap.gex;
                const p = snap.price as any;
                // [FIX] Get expiration and alpha from analysis cache (warm-analysis stores it)
                let ssrExpiration: string | null = null;
                let ssrAlpha: any = null;
                let ssrSmartFlow: number = 0;
                try {
                    const { getAnalysisCacheForTickers } = await import('@/services/analysisCache');
                    const acMap = await getAnalysisCacheForTickers([ticker]);
                    const ac = acMap[ticker.toUpperCase()];
                    if (ac?.expiration) ssrExpiration = ac.expiration;
                    if (ac?.alphaSnapshot) ssrAlpha = ac.alphaSnapshot;
                    ssrSmartFlow = calculateWhaleIndex(ac?.gex, ac?.darkPoolPct, null, ac?.netPremium);
                } catch { /* non-critical */ }
                initialUnifiedData = {
                    structure: gex ? {
                        options_status: 'OK', netGex: gex.gex, maxPain: gex.maxPain,
                        pcRatio: gex.pcr, levels: { callWall: gex.callWall, putFloor: gex.putFloor },
                        gammaFlipLevel: gex.flipLevel, gammaRegime: gex.gammaRegime,
                        totalContracts: gex.totalContracts, totalCallOI: gex.totalCallOI, totalPutOI: gex.totalPutOI,
                        expiration: ssrExpiration,
                        validation: { confidence: 'HIGH', source: 'ssr-dynamodb' },
                    } : null,
                    options: gex ? { pcr: gex.pcr } : null,
                    alpha: ssrAlpha ? { score: ssrAlpha.score, grade: ssrAlpha.grade } : null,
                    smartFlow: ssrSmartFlow,
                    sma: p.sma50 && p.sma200 ? { ticker, cross: p.cross || 'NONE', crossType: p.crossType || '', sma50: p.sma50, sma200: p.sma200, distance: Math.round(((p.sma50 - p.sma200) / p.sma200) * 10000) / 100, isImminent: Math.abs(((p.sma50 - p.sma200) / p.sma200) * 100) < 0.5, phase: 'NEUTRAL', label: '' } : null,
                    earnings: snap.earnings ? { ticker, nextEarningsDate: snap.earnings.nextDate, daysUntilEarnings: snap.earnings.daysUntil || 0, daysLabel: (snap.earnings.daysUntil || 0) <= 0 ? 'today' : `D-${snap.earnings.daysUntil}`, hasData: true } : null,
                    analyst: snap.analyst ? { ticker, consensus: snap.analyst.consensus || 'N/A', totalAnalysts: snap.analyst.totalAnalysts || 0, bullishPct: snap.analyst.bullishPct || 0, breakdown: snap.analyst.breakdown || {} } : null,
                    fundamentals: snap.fundamentals ? {
                        ticker, name: snap.fundamentals.name || ticker,
                        marketCap: snap.fundamentals.marketCap, sector: snap.fundamentals.sector,
                        score: snap.fundamentals.score ?? null, grade: snap.fundamentals.grade ?? null,
                        pe: snap.fundamentals.pe ?? null, roe: snap.fundamentals.roe ?? null,
                        de: snap.fundamentals.de ?? null, revenueGrowth: snap.fundamentals.revenueGrowth ?? null,
                        netMargin: snap.fundamentals.netMargin ?? null, breakdown: snap.fundamentals.breakdown ?? null,
                    } : null,
                    related: snap.related?.tickers ? {
                        ticker, count: snap.related.tickers.length,
                        topRelated: snap.related.tickers.slice(0, 4).map((t: string) => ({ ticker: t, price: 0, change: 0, logo: null })),
                        relatedTickers: snap.related.tickers, allTickers: snap.related.tickers,
                    } : null,
                    _dynamoPrice: { price: p.close, open: p.open, high: p.high, low: p.low, volume: p.volume, changePct: p.changePct },
                    timestamp: Date.now(), _source: 'ssr-dynamodb',
                };
                }
            }
        } catch { /* DynamoDB unavailable in SSR — continue without initial data */ }
    }

    // ── [극강 Layer 3] SSR Direct Build — server fetches unified API if ALL caches miss ──
    // 3-second timeout: if Polygon is slow, fall through to client SWR (current behavior)
    if (!initialUnifiedData) {
        try {
            const headers = new Headers();
            headers.set('x-ssr-direct', '1'); // Tag for logging
            const baseUrl = process.env.VERCEL_URL
                ? `https://${process.env.VERCEL_URL}`
                : `http://localhost:${process.env.PORT || 3000}`;

            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 3000); // 3s timeout

            const ssrRes = await fetch(
                `${baseUrl}/api/command/unified?t=${ticker}&lang=${locale}`,
                { signal: controller.signal, cache: 'no-store' }
            );
            clearTimeout(timeout);

            if (ssrRes.ok) {
                const ssrData = await ssrRes.json();
                if (ssrData && (ssrData.structure || ssrData.options)) {
                    initialUnifiedData = ssrData;
                    console.log(`[SSR] 극강 Layer 3: Direct build for ${ticker} succeeded`);
                }
            }
        } catch (e: any) {
            // AbortError = timeout (safe, expected), other errors = also safe
            if (e?.name !== 'AbortError') {
                console.warn(`[SSR] Layer 3 direct build failed for ${ticker}:`, e?.message);
            } else {
                console.log(`[SSR] Layer 3 timeout for ${ticker} (3s) — client SWR will handle`);
            }
        }
    }

    // ★★ [2026-09-25] 옵션 레벨은 구조 한 벌로 덮는다 — API 출구(command/unified)와 같은 함수.
    //   위 캐시 층(Redis·DynamoDB unified·스냅샷)은 수집 Lambda 가 다른 정의로 쓴 값을 줄 수 있다
    //   (MU 9/25: 콜월 1000·풋플로어 600·감마플립 800 = 벽 중간값). 첫 화면(그리고 검색엔진이 읽는 HTML)도 같은 숫자여야 한다.
    if (initialUnifiedData?.structure) {
        try {
            const { levelsForExit, applyLevelsToUnified } = await import('@/services/structureService');
            const prefetched = (await levelsForExit([ticker])).get(ticker.toUpperCase());
            // 관문 10200735 ①: API 출구와 같은 판본 — 최신 판본(structure:v3)의 현물로 레벨 위·아래를 판정하고 그 판본의 GEX·IV·집중도를 얹는다.
            //   판본을 못 읽으면 예전 그대로(캐시 값 + 레벨만).
            const edition = await import('@/services/optionMetricsService')
                .then(m => m.readOptionEditions([ticker.toUpperCase()])).then(e => e.get(ticker.toUpperCase())).catch(() => undefined);
            const lv = editionLevels(edition?.metrics, prefetched);
            // [2026-09-29] 저장본이 없으면 null(원래 값 아님) + 정의 게이트 — API 출구와 같은 함수.
            initialUnifiedData = applyLevelsToUnified(initialUnifiedData, lv, edition?.regime?.underlyingPrice ?? undefined, 'ticker-ssr');
            if (edition) {
                // structure 없거나 실패(PENDING 등)인 카드도 같은 판본 현물·레벨로(API 출구와 같은 함수, 관문 10200851 ①).
                if (edition.regime) {
                    const { applyLevelsToVolatilityCard } = await import('@/services/structureService');
                    initialUnifiedData = applyLevelsToVolatilityCard(initialUnifiedData, lv, edition.regime.underlyingPrice, 'ticker-ssr');
                }
                const { applyUnifiedOptionMetrics } = await import('@/lib/optionMetrics');
                applyUnifiedOptionMetrics(initialUnifiedData, edition.metrics, edition.regime ?? null);
            }
        } catch {
            // 저장본을 못 읽었으면 레벨을 «모른다» — 캐시 층의 다른 정의 값을 첫 화면(HTML)에 싣지 않는다.
            try {
                const { applyLevelsToUnified } = await import('@/services/structureService');
                initialUnifiedData = applyLevelsToUnified(initialUnifiedData, null);
            } catch { /* 모듈 로드 실패 — 원래 값 */ }
        }
    }

    // ★★ [2026-09-30] 실적일도 공용 규칙 하나로 덮는다(lib/earningsDate — FMP 실적 캘린더 우선) — API 출구(command/unified)와 같은 함수.
    //   캐시 층(Redis·DynamoDB unified·스냅샷)의 실적일은 수확 Lambda 가 Finnhub 에서 적은 값이고(NKE 12/16 — 공식 10/1),
    //   daysUntil 은 «적던 날» 기준이다. 첫 화면(검색엔진이 읽는 HTML)도 앱·실적 캘린더와 같은 날짜여야 한다.
    if (initialUnifiedData?.earnings) {
        try {
            const { resolveEarningsCard } = await import('@/services/earningsCalendarService');
            initialUnifiedData = { ...initialUnifiedData, earnings: await resolveEarningsCard(ticker, initialUnifiedData.earnings, { waitMs: 800 }) };
        } catch { /* 캘린더 모듈을 못 읽었다 — 원래 값 */ }
    }

    // [T12 · M1] 재무도 API 출구(command/unified jsonResponse)와 같은 함수 — 저장된 직접 재무 API 항목(더 늦게 읽은 것)으로 맞춘다.
    if (initialUnifiedData?.fundamentals) {
        try {
            const { alignFundamentalsToSource } = await import('@/services/fundamentalsSession');
            const fundamentals = await alignFundamentalsToSource(initialUnifiedData.fundamentals, ticker, Date.now(), 500);
            if (fundamentals !== initialUnifiedData.fundamentals) initialUnifiedData = { ...initialUnifiedData, fundamentals };
        } catch { /* 모듈을 못 읽었다 — 원래 값 */ }
    }

    // [T12 · M9] 연관 종목도 API 출구(command/unified jsonResponse)와 같은 함수 — 끝난 세션을 보여 줄 시간엔 그 세션의 공식 종가 한 쌍.
    if (initialUnifiedData?.related) {
        try {
            const { officialCloseRelated } = await import('@/services/stalePriceRepair');
            const related = await officialCloseRelated(initialUnifiedData.related, Date.now(), 800);
            if (related !== initialUnifiedData.related) initialUnifiedData = { ...initialUnifiedData, related };
        } catch { /* 모듈을 못 읽었다 — 원래 값 */ }
    }

    // [FINAL SSR BYPASS] Guarantee Alpha and SmartFlow injection for all Cache combinations
    if (initialUnifiedData) {
        try {
            const { getAnalysisCache } = await import('@/services/analysisCache');
            const ac = await getAnalysisCache(ticker);
            if (ac) {
                if (ac.alphaSnapshot && !initialUnifiedData.alpha) initialUnifiedData.alpha = ac.alphaSnapshot;
                // [FIX 2026-05-07] Always recalculate via V2 — cached whaleIndex may be stale
                const ssrWhale = calculateWhaleIndex(ac.gex, ac.darkPoolPct, null, ac.netPremium);
                if (initialUnifiedData.smartFlow === undefined || initialUnifiedData.smartFlow === 100) initialUnifiedData.smartFlow = ssrWhale;
            }
        } catch { /* safe */ }

        // [FIX] Cross-reference: inject atmIV into structure from volatility
        // SSR reads directly from Redis (bypasses /api/command/unified which does this injection).
        // Without this, structure.atmIV is undefined -> effectiveVol computes iv=0 -> VOL REGIME shows IV 0%.
        if (initialUnifiedData.structure && !initialUnifiedData.structure.atmIV && initialUnifiedData.volatility?.iv > 0) {
            initialUnifiedData.structure = { ...initialUnifiedData.structure, atmIV: initialUnifiedData.volatility.iv / 100 };
        }
    }

    // ── Apply DynamoDB price to stockData if Polygon failed ──
    // This prevents the price=0 loading gate deadlock
    const dynamoPrice = initialUnifiedData?._dynamoPrice;
    const safeStockData = initialStockData || (dynamoPrice?.price > 0 ? {
        symbol: ticker,
        name: ticker,
        price: dynamoPrice.price,
        change: 0,
        changePercent: dynamoPrice.changePct || 0,
        prevClose: 0,
        vwap: 0,
        currency: "USD",
        history: [],
        session: 'closed',
    } : {
        symbol: ticker,
        name: ticker,
        price: 0,
        change: 0,
        changePercent: 0,
        currency: "USD",
        history: [],
    });

    // 폰 웹에는 앱으로 가는 길이 없었다 — 실적 화면과 같은 하단 «앱 받기» 띠(폰에서만, 앱 안·닫은 뒤 7일은 안 그린다)
    const appLoc = toLoc(locale);
    const appBar = EP_COPY[appLoc];

    return (
        <TerminalGateWrapper pageName="COMMAND">
            <div className="min-h-screen h-full selection:bg-emerald-500/30 selection:text-emerald-200 font-sans bg-[#050a14] text-slate-200">
                <main className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 pb-24 md:pb-48 space-y-4 bg-[#050a14]">
                    <TickerPageClient
                        ticker={ticker}
                        range={range}
                        initialStockData={safeStockData}
                        initialUnifiedData={initialUnifiedData || undefined}
                        initialChartData={initialChartData || undefined}
                    />
                </main>
            </div>
            <EarningsAppBar href={`/app?from=web_ticker_sticky&l=${appLoc}`} line={appBar.stickyHubLine} sub={appBar.stickySub} button={appBar.stickyBtn} closeLabel={appBar.stickyClose} />
        </TerminalGateWrapper>
    );
}

// Helper: Check if date string is within 3 days (covers weekends/holidays)
function isWithin3Days(dateStr: string): boolean {
    if (!dateStr) return false;
    const dataDate = new Date(dateStr + 'T12:00:00-05:00');
    const diffDays = (Date.now() - dataDate.getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays < 3.5;
}
