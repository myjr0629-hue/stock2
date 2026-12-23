import { gammaLabel } from '@/lib/gammaModel';
import { editionLevels } from '@/services/optionMetricsService';
import { latestCollectorGexRow } from '@/lib/app/intelOptionsBasis';
import { commandBatchIv } from '@/lib/app/commandIv';
import { readOptionMetrics } from '@/services/optionMetricsService';
import { readOptionAlpha } from '@/services/optionAlphaService';
import { applyOptionMetrics } from '@/lib/optionMetrics';
import { selectVwap } from '@/lib/vwap';
import { DAILY_RSI_BASIS, dailyRsi14Latest, dailyRsiWindow, isCurrentDailyRsiDate } from '@/lib/dailyRsi';
// Watchlist Batch Analyze API - Optimized multi-ticker analysis
// Single request for multiple tickers to reduce HTTP overhead
// [V5] Uses Alpha Engine V5 (calculateAlphaScore) with FULL data enrichment
// [V5] Macro + Flow + Catalyst data = absolute alpha scores identical to reports

import { getOptionsData } from '@/services/stockApi';
import { calculateAlphaScore, calculateWhaleIndex, computeIVSkew, computeImpliedMovePct, type AlphaSession } from '@/services/alphaEngine';
import { getStructureData, prefetchLevelsForExit, applyLevelsToRealtime } from '@/services/structureService';
import { fetchMassive } from '@/services/massiveClient';
import { getAnalysisCacheForTickers, patchAnalysisCache, writeAnalysisCache } from '@/services/analysisCache';
import { getMacroSnapshotSSOT } from '@/services/macroHubProvider';
import { fetchTradeData, fetchShortVolumeData } from '@/services/realtimeMetricsService';
import { getFromCache, setInCache } from '@/services/redisClient';
import { peekExtendedSessionClosesAndWarm, isTradeInExtSession, runAfterResponse, type ExtSessionClose } from '@/services/extendedSessionClose';
import { cashSessionPhaseAt, etDateOf, isNonTradingDay, shownRegularSessionDate } from '@/lib/marketCalendar';
import { recordAlphaDaily } from '@/lib/aws/historyMiddleware';
import { IMPLIED_MOVE_DEF, impliedMoveFields, readImpliedMoveFields, stampOptionMoveFields, wallRangePct } from '@/lib/impliedMove';
import { impliedMoveOfStructure, peekStoredStructure } from '@/services/impliedMoveService';

// [S-76] Edge cache for 30 seconds - faster repeat loads
export const revalidate = 30;

type WatchlistBatchMode = 'full' | 'price' | 'price-dp' | 'ssr';

const EC2_REDIS_PROXY = process.env.EC2_REDIS_PROXY_URL || "http://52.23.98.13:8081";
const EC2_REDIS_PROXY_KEY = process.env.EC2_REDIS_PROXY_KEY || process.env.REDIS_PROXY_KEY || "";
const INST_LAST_PREFIX = 'cache:inst-last:';
const INST_LAST_TTL = 259200;

/**
 * 틱 데이터(체결/호가) 공급 여부.
 *
 * ⚠️ Intrinio Startup 플랜에는 틱이 없어 다크풀·블록거래를 **측정할 수 없다.**
 *    그런데 `cache:inst-last:*` 에 Massive 시절 값이 남아 있어서,
 *    앱 Intel 화면에 「D.POOL 53.6%」 같은 숫자가 **현재 사실처럼** 나갔다
 *    (2026-08-29 실화면 확인). 나이 검사만으로는 못 막는다 —
 *    캐시를 채우는 쪽이 살아 있으면 계속 새 타임스탬프로 되살아난다.
 *    → 읽는 입구에서 아예 차단한다.
 */
function tickDataAvailable(): boolean {
    return process.env.ENABLE_MASSIVE_TICKS === '1';
}

async function readLastKnownTradeData(ticker: string) {
    if (!tickDataAvailable()) return null;
    try {
        const lastKnown = await getFromCache<any>(`${INST_LAST_PREFIX}${ticker}`);
        if (!lastKnown) return null;
        const darkPoolPercent = typeof lastKnown.darkPool?.percent === 'number' ? lastKnown.darkPool.percent : 0;
        const blockTrades = typeof lastKnown.blockTrade?.count === 'number' ? lastKnown.blockTrade.count : 0;
        if (darkPoolPercent <= 0 && blockTrades <= 0) return null;
        return {
            darkPoolPercent,
            blockTrades,
            blockVolume: typeof lastKnown.blockTrade?.volume === 'number' ? lastKnown.blockTrade.volume : 0,
            netBuyValue: typeof lastKnown.darkPool?.netBuyValue === 'number' ? lastKnown.darkPool.netBuyValue : 0,
        };
    } catch {
        return null;
    }
}

function normalizeTradeMetrics(rawMetrics: any) {
    if (!tickDataAvailable()) return null;
    if (!rawMetrics) return null;
    const metrics = typeof rawMetrics === 'string' ? JSON.parse(rawMetrics) : rawMetrics;
    const darkPoolPercent = typeof metrics.darkPool?.percent === 'number' ? metrics.darkPool.percent : 0;
    const blockTrades = typeof metrics.blockTrade?.count === 'number' ? metrics.blockTrade.count : 0;
    if (darkPoolPercent <= 0 && blockTrades <= 0) return null;

    return {
        darkPoolPercent,
        blockTrades,
        blockVolume: typeof metrics.blockTrade?.volume === 'number' ? metrics.blockTrade.volume : 0,
        netBuyValue: typeof metrics.darkPool?.netBuyValue === 'number' ? metrics.darkPool.netBuyValue : 0,
    };
}

/** 틱 게이트를 통과한 경우에만 캐시된 거래 데이터를 돌려준다 */
async function fetchCachedTradeDataOnly(ticker: string): Promise<any> {
    if (!tickDataAvailable()) return null;
    return await fetchCachedTradeDataOnly_inner(ticker);
}

function normalizeTradeData(tradeData: Awaited<ReturnType<typeof fetchTradeData>>) {
    if (!tickDataAvailable()) return null;
    if (!tradeData) return null;
    if ((tradeData.darkPoolPercent ?? 0) <= 0 && (tradeData.blockTrades ?? 0) <= 0) return null;

    return {
        darkPoolPercent: tradeData.darkPoolPercent ?? 0,
        blockTrades: tradeData.blockTrades ?? 0,
        blockVolume: tradeData.blockVolume ?? 0,
        netBuyValue: tradeData.netBuyValue ?? 0,
    };
}

async function fetchCachedTradeDataOnly_inner(ticker: string, timeoutMs = 3200) {
    try {
        const lastKnownPromise = readLastKnownTradeData(ticker);
        let payload = normalizeTradeMetrics(await getFromCache<any>(`rt-metrics:${ticker}`).catch(() => null));

        if (!payload) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), timeoutMs);

            try {
                const proxyRes = await fetch(
                    `${EC2_REDIS_PROXY}/get?key=${encodeURIComponent(`rt-metrics:${ticker}`)}`,
                    {
                        headers: { 'Authorization': `Bearer ${EC2_REDIS_PROXY_KEY}` },
                        signal: controller.signal,
                        cache: 'no-store',
                    }
                );

                if (proxyRes.ok) {
                    const proxyData = await proxyRes.json();
                    payload = normalizeTradeMetrics(proxyData?.result);
                }
            } catch {
                // Fall through to the last known institutional snapshot below.
            } finally {
                clearTimeout(timeout);
            }
        }

        if (!payload) {
            const lastKnown = await lastKnownPromise;
            if (lastKnown) return lastKnown;

            const tradeDeadline = new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs + 1200));
            payload = normalizeTradeData(await Promise.race([
                fetchTradeData(ticker).catch(() => null),
                tradeDeadline,
            ]));
        }

        if (!payload) return null;

        const lastKnown = await lastKnownPromise;
        const mergedPayload = {
            darkPoolPercent: payload.darkPoolPercent > 0 ? payload.darkPoolPercent : (lastKnown?.darkPoolPercent ?? 0),
            blockTrades: payload.blockTrades > 0 ? payload.blockTrades : (lastKnown?.blockTrades ?? 0),
            blockVolume: payload.blockVolume > 0 ? payload.blockVolume : (lastKnown?.blockVolume ?? 0),
            netBuyValue: payload.netBuyValue !== 0 ? payload.netBuyValue : (lastKnown?.netBuyValue ?? 0),
        };

        if (mergedPayload.darkPoolPercent > 0 || mergedPayload.blockTrades > 0) {
            await setInCache(`${INST_LAST_PREFIX}${ticker}`, {
                darkPool: { percent: mergedPayload.darkPoolPercent, netBuyValue: mergedPayload.netBuyValue },
                blockTrade: { count: mergedPayload.blockTrades, volume: mergedPayload.blockVolume },
                _ts: Date.now(),
                _source: 'ec2-flow-accumulator',
            }, INST_LAST_TTL).catch(() => {});
            return mergedPayload;
        }

        return null;
    } catch {
        return readLastKnownTradeData(ticker);
    }
}

// [PERF] Lightweight stock data fetcher - skips chart data entirely
// Same data sources as getStockData(), minus getStockChartData() (which downloads 1000+ minute bars)
// RSI는 live/ticker와 같은 완료 일봉·Wilder 14 함수로 계산한다.
// rescued = 공급사가 늦어 허브 체결로 만든 정규장 스냅샷(regularRescue) — 있으면 같은 스냅샷을 공급사에 다시 묻지 않는다.
async function getStockDataLight(symbol: string, rescued?: any) {
    const to = new Date().toISOString().split('T')[0];
    const fromDate = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0]; // 30 days for SMA20
    const rsiWindow = dailyRsiWindow();

    // 일봉 요청 범위만 확장한다. 별도 RSI 호출을 제거해 공급사 호출은 4 → 3회.
    const [snapRes, dailyAggs, macdRes] = await Promise.all([
        // 1. Snapshot: price, change, volume, VWAP, prevClose (same as getStockData)
        rescued?._rescued ? Promise.resolve({ ticker: rescued }) : fetchMassive(`/v2/snapshot/locale/us/markets/stocks/tickers/${symbol}`),
        // 3. Daily aggregates: for 3D return + sparkline (same as getAggregates in getStockData)
        fetchMassive(`/v2/aggs/ticker/${symbol}/range/1/day/${rsiWindow.from}/${to}`, { limit: '500', adjusted: 'true', sort: 'asc' }).catch(() => null),
        // 4. [V5.5+] MACD: for trend crossover detection in Momentum pillar
        fetchMassive(`/v1/indicators/macd/${symbol}`, { timespan: 'day', short_window: '12', long_window: '26', signal_window: '9', limit: '1' }).catch(() => null)
    ]);

    let t = snapRes?.ticker;
    if (!t) return null;
    let unverified = false;
    // 정규장인데 실시간이 실패해 저장본·일봉으로 채운 스냅샷이면 고친다(고칠 수 없으면 가격이 빈다 — 어제 등락을 오늘 값으로 내지 않는다)
    if (!t._eodDate && (!t.lastTrade?.p || t._rtStale || t.lastTrade.basis === 'eod_close') && cashSessionPhaseAt(Date.now()) === 'regular') {
        try { t = await (await import('@/services/regularRescue')).repairTickerSnapshot(symbol, t, Date.now()); unverified = !t?.lastTrade?.p; } catch { /* 받은 그대로 */ }
    }

    // Session detection (same logic as getStockData lines 800-838)
    const { getETNow } = await import('@/services/timezoneUtils');
    const et = getETNow();
    const etTime = et.hour + et.minute / 60;

    let session: 'pre' | 'reg' | 'post' = 'reg';
    if (!et.isWeekend) {
        if (etTime >= 4 && etTime < 9.5) session = 'pre';
        else if (etTime >= 16 && etTime < 20) session = 'post';
        else if (etTime >= 9.5 && etTime < 16) session = 'reg';
        else session = (etTime >= 20 || etTime < 4) ? 'post' : 'reg';
    }

    // Price calculation (same logic as getStockData lines 842-868)
    const prevClose = t?.prevDay?.c || 0;
    const todayClose = t?.day?.c || prevClose;
    const latestPrice = unverified ? 0 : t?.lastTrade?.p || t?.min?.c || t?.day?.c || t?.prevDay?.c || 0;

    let changeBase = prevClose;
    if (session === 'post') changeBase = todayClose;

    const isExtended = session !== 'reg';
    const extChange = isExtended ? (latestPrice - changeBase) : undefined;
    const extChangePercent = isExtended ? (changeBase !== 0 ? ((latestPrice - changeBase) / changeBase) * 100 : 0) : undefined;
    const regChange = t?.todaysChange || (todayClose - prevClose);
    const regChangePercent = t?.todaysChangePerc || (prevClose !== 0 ? ((todayClose - prevClose) / prevClose) * 100 : 0);

    // 마감 직후 완료 세션 일봉 도착 전에는 직전 거래일까지로 계산한다(빈칸 방지). rsi14Date = 실제 계산일.
    const { rsi14: rsi, date: rsi14Date } = dailyRsi14Latest(dailyAggs?.results || [], rsiWindow.to);

    // 3D Return + Sparkline from daily aggregates (same calculation as getStockData lines 870-908)
    const dailyResults = (dailyAggs?.results || []).filter((r: any) => Number.isFinite(new Date(r.t).getTime()) && new Date(r.t).toISOString().slice(0, 10) >= fromDate)
        .map((r: any) => ({ close: r.c, volume: r.v || 0 }));
    let return3d = 0;
    if (dailyResults.length >= 4) {
        const recentCandles = dailyResults.slice(-4);
        const price3dAgo = recentCandles[0].close;
        const currentClose = recentCandles[recentCandles.length - 1].close;
        return3d = ((currentClose - price3dAgo) / price3dAgo) * 100;
    }

    // Sparkline: last 20 daily closes (shows ~1 month trend at watchlist scale)
    const sparkline = dailyResults.slice(-20).map((d: any) => d.close);

    // [V5] PM extended change calculation for PM Gate 11
    // ★ [2026-09-25] 시간외 체결일 때만 계산한다(지연 피드는 04:0x 에 어제 애프터, 16:0x 에 정규장 체결을 준다).
    //   PRE 기준 = 마지막 정규장 종가(프리마켓의 day.c) — prevDay.c 는 그 하나 앞이라 한 세션 밀린다.
    //   POST 기준 = 오늘 정규장 종가(day.c). 휴장일은 시계로 모른다 → 달력으로 거른다.
    const lastTradeMs = Number(t?.lastTrade?.t) > 0 ? Math.round(Number(t.lastTrade.t) / 1e6) : 0;
    const lastP = Number(t?.lastTrade?.p) || 0;
    let extendedChangePct: number | null = null;
    if (!isNonTradingDay(et.dateString) && lastP > 0) {
        const preBase = Number(t?.day?.c) || prevClose;
        if (session === 'pre' && preBase > 0 && isTradeInExtSession(lastTradeMs, et.dateString, 'pre')) {
            extendedChangePct = ((lastP - preBase) / preBase) * 100;
        } else if (session === 'post' && todayClose > 0 && isTradeInExtSession(lastTradeMs, et.dateString, 'post')) {
            extendedChangePct = ((lastP - todayClose) / todayClose) * 100;
        }
    }

    return {
        symbol,
        price: latestPrice,
        change: isExtended ? (extChange || 0) : (regChange || 0),
        changePercent: isExtended ? (extChangePercent || 0) : (regChangePercent || 0),
        volume: t?.day?.v,
        prevClose,
        prevDayVolume: t?.prevDay?.v || 0, // [V3.2] For relVol calculation
        session,
        rsi,
        rsi14Date,
        rsi14Basis: DAILY_RSI_BASIS,
        return3d,
        vwap: selectVwap(t?.day?.vw, t?.prevDay?.vw),  // [FIX] Fallback to prev-day VWAP during pre-market
        history: sparkline.map((close: number) => ({ close })), // Compatible format
        dailyResults, // [V3.2] For session-aware changePct/relVol
        extendedChangePct, // [V5] For PM Gate 11 (preMarketChangePct)
        // [V5.5+] MACD histogram for trend crossover
        macdHistogram: macdRes?.results?.values?.[0]?.histogram ?? null,
    };
}

const SKEW_HEAL_GAP_MS = 10 * 60_000;
const skewHealAt = new Map<string, number>();
/** 응답 뒤 채우기는 종목당 10분에 한 번 — 채워지지 않는 종목이 새로고침마다 체인을 다시 부르지 않게. */
function claimSkewHeal(ticker: string) {
    const now = Date.now();
    if (now - (skewHealAt.get(ticker) ?? 0) < SKEW_HEAL_GAP_MS) return false;
    skewHealAt.set(ticker, now);
    return true;
}

/**
 * ★★ [2026-09-29] 옵션 «폭» 필드는 모든 덮어쓰기가 끝난 «뒤» 한 곳에서 찍는다(stampOptionMoveFields).
 *   · wallRangePct = 나가는 콜월·풋플로어·가격으로 계산 — 출구에서 레벨을 다시 덮는 수리와 합쳐져도 화면의 벽과 같다.
 *   · 예상 변동은 «정의 표식»이 있는 값만 남긴다 — 표식 없는 옛 값(벽 사이 폭·전일 종가 스트래들)은 나가지 않는다.
 */
export async function processWatchlistBatch(tickers: string[], mode: WatchlistBatchMode = 'full') {
    const metrics = await readOptionMetrics(tickers);
    const payload = await processWatchlistBatchCore(tickers, mode, metrics);
    const fallbacks = new Map((payload.results as any[]).map(r => [r.ticker, { ...r.realtime, alphaSnapshot: r.alphaSnapshot }]));
    const alpha = await readOptionAlpha(tickers, metrics, fallbacks);
    for (const r of payload.results as any[]) {
        if (!r?.realtime) continue;
        applyOptionMetrics(r.realtime, metrics.get(r.ticker));
        r.alphaSnapshot = alpha.get(r.ticker) ?? null;
        r.realtime.whaleIndex = calculateWhaleIndex(r.realtime.gex, r.realtime.darkPoolPct, r.realtime.blockTrades, r.realtime.netPremium);
    }
    stampOptionMoveFields(payload.results);
    // 정규장에 확인하지 못한 가격·등락은 0 이 아니라 null 로 내보낸다(missingFields 표식은 그대로) — 화면은 이전 값을 잇거나 «—»
    for (const r of payload.results as any[]) {
        const rt = r?.realtime;
        if (rt?.session !== 'reg' || !Array.isArray(rt.missingFields)) continue;
        for (const f of ['price', 'changePct']) if (rt.missingFields.includes(f)) rt[f] = null;
    }
    return payload;
}

// ============================================================================
// CORE BATCH PROCESSING LOGIC
// Exported separately so it can be called seamlessly during SSR (Server Components)
// without creating mock Request objects or failing on absolute URL resolution
// ============================================================================
async function processWatchlistBatchCore(tickers: string[], mode: WatchlistBatchMode = 'full', metrics = new Map<string, import('@/lib/optionMetrics').OptionMetrics>()) {
    const startTime = Date.now();
    if (!tickers || tickers.length === 0) return { results: [], meta: { count: 0, elapsed: 0, source: 'empty' } };

    // 1. Fetch Cache for all requested tickers (Non-blocking fallback to empty if Redis fails)
    // 옵션 레벨(구조 한 벌) 저장본 읽기를 지금 걸어 둔다 — 출구에서 받는다(structureService.prefetchLevelsForExit).
    const finishLevels = prefetchLevelsForExit(tickers);
    const cached = await getAnalysisCacheForTickers(tickers).catch(() => ({} as Record<string, any>));
    const missingTickers = tickers.filter(t => !cached[t]);

    // 2. Fetch Snapshot for ALL tickers (we need live prices for Cached ones AND Missing ones in 'ssr'/'price' mode)
    // In 'full' mode, getStockDataLight also fetches snapshots, but we need it here for the cached ones anyway.
    const snapshotPromise: Promise<any> = fetchMassive(`/v2/snapshot/locale/us/markets/stocks/tickers`, { tickers: tickers.join(',') }).catch(() => null);
    let snapshotMap: Record<string, any> = {};

    const { getMarketStatusSSOT } = await import('@/services/marketStatusProvider');
    const marketStatus = await getMarketStatusSSOT();
    const currentSession = marketStatus.session; // 'pre', 'regular', 'post', 'closed'

    // [2026-12-24] 정규장 공급사 조회의 마감 시간(4~6초) — live/quotes 와 같은 규칙(services/regularRescue). 정규장 밖은 예전 그대로 기다린다.
    let vendorLate = false;
    const bySymbol = snapshotPromise.then((d) => new Map<string, any>((d?.tickers || []).map((t: any) => [t.ticker, t])));
    const regular = currentSession === 'regular'
        ? await import('@/services/regularRescue').then((m) => m.loadRegularSnapshots(tickers, tickers.map((t) => bySymbol.then((m2) => m2.get(t) ?? null)))).catch(() => null)
        : null;
    if (regular) {
        snapshotMap = regular.map;
        vendorLate = regular.late;
        if (vendorLate) runAfterResponse(regular.pending);
    } else {
        snapshotMap = Object.fromEntries(await bySymbol);
    }
    /**
     * 정규장에 종목마다 더 하는 공급사 조회(일봉·옵션 복구·유동성)의 상한 — 스냅샷이 이미 늦었거나 가격 전용 요청이면 요청 시작 뒤 8초, 아니면 20초.
     *   넘기면 fallback 으로 답하고, 이미 지났으면 조회를 시작하지 않는다(밀린 대기열에 더 얹지 않게). 정규장 밖은 상한 없음.
     */
    const vendorUntil = currentSession === 'regular' ? startTime + (vendorLate || mode !== 'full' ? 8_000 : 20_000) : Infinity;
    const boundedVendor = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => {
        if (vendorUntil === Infinity) return run();
        const left = vendorUntil - Date.now();
        if (left <= 0) return fallback;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try { return await Promise.race([run(), new Promise<T>((r) => { timer = setTimeout(() => r(fallback), left); })]); } finally { clearTimeout(timer); }
    };

    // [V8 UNIFIED] Always fetch macro data — needed for V4.6 Alpha Score in BOTH cache hit and miss paths
    // Regime pillar (15점) requires VIX, NDX, TLT, GLD regardless of cache status
    let macroData: any = null;
    let fearGreedScore: number | null = null;
    if (mode === 'full') {
        try {
            const macro = await getMacroSnapshotSSOT();
            // ★ [2026-10-24 감사 M8] 아래 calculateAlphaScore 4곳은 매크로 «원래 키»(nqChangePercent·vix·factors.vix.chgPct·
            //   realYield.stance)로 읽는데 여기서 ndxChangePct·vixValue… 로 이름을 바꿔 담아 NDX·VIX·금리가 늘 null 이었다
            //   («NDX 데이터 없음»·«VIX 추정»). 종목 화면(live/ticker)과 같은 입력이 되도록 원래 키로 담는다.
            //   금리 완화는 매크로 'LOOSE' → 엔진 'EASY'(live/ticker 와 같은 변환 — 완화를 0점으로 읽지 않게).
            const stance = macro.realYield?.stance ?? null;
            macroData = {
                nqChangePercent: macro.nqChangePercent ?? null,
                vix: macro.vix ?? null,
                factors: { vix: { chgPct: macro.factors?.vix?.chgPct ?? null } },
                tltChangePct: macro.tltChangePct ?? null,
                gldChangePct: macro.gldChangePct ?? null,
                dxy: macro.dxy ?? null,
                realYield: { stance: stance === 'LOOSE' ? 'EASY' : stance },
            };
        } catch (e) { console.warn('[Watchlist Batch] Macro fetch failed:', e); }

        try {
            const fgData = await getFromCache<{ score: number; rating: string }>('cnn:feargreed');
            fearGreedScore = fgData?.score ?? null;
        } catch { /* ignore */ }

        // [V5.5+] Read VIX3M from Redis for term structure analysis
        try {
            const vix3mData = await getFromCache<{ price: number; changePct: number }>('yahoo:vix3m');
            if (vix3mData?.price) {
                if (macroData) macroData.vix3mValue = vix3mData.price;
            }
        } catch { /* ignore */ }
    }

    // ★ [2026-09-25] 시간외 기준 날짜 + 마감 뒤 애프터 «종가»(날짜 키). 저장값은 즉시, 없는 것만 뒤에서 계산.
    const extNowMs = Date.now();
    const extTodayET = etDateOf(extNowMs);
    const extShownDate = shownRegularSessionDate(extNowMs);
    const postCloseMap: Record<string, ExtSessionClose | null | undefined> = {};
    if (currentSession === 'closed') {
        try {
            const { values, warm } = await peekExtendedSessionClosesAndWarm(tickers, extShownDate, 'post', 3);
            tickers.forEach((t, i) => { postCloseMap[t] = values[i]; });
            runAfterResponse(warm);
        } catch { /* 없으면 POST 를 비운다 — 날짜 없는 값으로 메우지 않는다 */ }
    }

    // [STEP 1] Concurrency Control: Progressive Batching to prevent Vercel TCP connection drops
    // Processes up to 10 tickers at a time in parallel
    const results: any[] = [];
    const concurrencyLimit = 10;
    
    for (let i = 0; i < tickers.length; i += concurrencyLimit) {
        const chunk = tickers.slice(i, i + concurrencyLimit);
        const chunkResults = await Promise.all(chunk.map(async (ticker) => {
        const analysis = cached[ticker] ? { ...cached[ticker], ...metrics.get(ticker) } : null;
        // Lambda 분석 캐시는 표식이 없으므로 기존 RSI를 그대로 운반한다(실제 0/null 포함).
        // 두 표식이 있는 새 저장본만 완료 세션·계산 기준을 검증한다. 추가 공급사 조회는 하지 않는다.
        if (analysis?.rsi14Date && analysis.rsi14Basis
            && (!isCurrentDailyRsiDate(analysis.rsi14Date, dailyRsiWindow().to) || analysis.rsi14Basis !== DAILY_RSI_BASIS)) {
            analysis.rsi = null;
        }
        const snap = snapshotMap[ticker];

        // --- Helper to build Base Price Object from Snapshot ---
        // ★ Command 페이지와 동일한 방식:
        //   메인 가격 = 항상 본장 가격 (regular: liveTick, pre/post: dayClose)
        //   changePct = 항상 본장 등락 (dayClose vs prevDayClose)
        //   extendedPrice = PRE/POST 가격 (별도 표시)
        // [FIX 2026-05-06] dailyCloses 파라미터 추가:
        //   PRE 마켓에서 Polygon day.c=0이면 daily aggs[-2].c를 사용하여
        //   정확한 본장 등락률 계산 (Yahoo Finance와 동일)
        const buildBasePrice = (dailyCloses?: number[]) => {
            // [10/19] 값 모양(0)은 그대로 두고 «못 잰 칸»만 missingFields 로 싣는다 — 스냅샷이 없으면 가격·등락 0 은 결측이다(src/lib/app/intelMissing.ts)
            if (!snap) return { displayPrice: 0, changePct: 0, extendedPrice: null, extendedChangePct: null, extendedLabel: undefined, vwap: null, volume: 0, prevDayClose: 0, missingFields: ['price', 'changePct'] as Array<'price' | 'changePct'> };

            const liveLast = snap.lastTrade?.p || 0;
            const dayClose = snap.day?.c || 0;
            const prevDayClose = snap.prevDay?.c || 0;
            const volume: number | null = snap.day?.v || (snap._rescued ? null : 0);   // 허브 체결로 만든 행은 거래량을 모른다
            const vwap = snap.day?.vw || null;

            // ★ 메인 가격: regular=실시간, pre/post=본장 종가(dayClose)
            let displayPrice = 0;
            if (currentSession === 'regular') {
                displayPrice = liveLast || dayClose || prevDayClose;
            } else {
                // PRE/POST/CLOSED: 항상 본장 종가를 메인으로
                displayPrice = dayClose || prevDayClose;
            }

            // ★ changePct: 항상 본장 등락 (dayClose vs prevDayClose)
            // [FIX] PRE 마켓에서 day.c=0이면 daily aggs에서 정확한 본장% 계산
            let changePct = 0;
            let changeMeasured = false;   // [10/19] 아래 폴백 0 은 «못 잼»(missingFields) — 실제 보합 0 과 구분
            if (currentSession === 'regular') {
                // Regular: 실시간 가격 기준
                if (liveLast > 0 && prevDayClose > 0) {
                    changePct = ((liveLast - prevDayClose) / prevDayClose) * 100;
                    changeMeasured = true;
                } else {
                    changePct = snap.todaysChangePerc || 0;
                    changeMeasured = typeof snap.todaysChangePerc === 'number' && Number.isFinite(snap.todaysChangePerc);
                }
            } else {
                // PRE/POST: 본장 종가 vs 전일 종가
                if (dayClose > 0 && prevDayClose > 0) {
                    changePct = ((dayClose - prevDayClose) / prevDayClose) * 100;
                    changeMeasured = true;
                } else if (dailyCloses && dailyCloses.length >= 2) {
                    // [FIX] day.c=0 (PRE 마켓): daily aggs에서 본장 등락률 계산
                    // dailyCloses[-1] = 어제 종가, dailyCloses[-2] = 2거래일 전 종가
                    const prev1 = dailyCloses[dailyCloses.length - 1];
                    const prev2 = dailyCloses[dailyCloses.length - 2];
                    if (prev2 > 0) {
                        changePct = ((prev1 - prev2) / prev2) * 100;
                        changeMeasured = Number.isFinite(changePct);
                    }
                } else {
                    // 최후 폴백: 0 반환 (todaysChangePerc는 PRE 가격 포함이라 사용 금지)
                    changePct = 0;
                }
            }

            // ★ Extended: PRE/POST 가격은 별도 필드로 (Command 페이지의 서브 라인)
            // ★ [2026-09-25] «세션·날짜·체결 시각»으로 고른다. 예전엔 시각을 안 본 마지막 체결이라
            //   04:0x 엔 어제 애프터가 PRE 로, 16:0x 엔 정규장 체결이 POST 로, 애프터 거래가 없던 날
            //   마감 뒤엔 Cboe 정규장 마지막 체결(공식 종가와 몇 센트 차이)이 «POST −0.01%» 로 나갔다.
            //   snap.min.c 는 어댑터에서 «정규장 종가»라 시간외 가격이 아니다.
            let extendedPrice: number | null = null;
            let extendedLabel: string | undefined = undefined;
            let extendedChangePct: number | null = null;
            const lastTradeMs = Number(snap.lastTrade?.t) > 0 ? Math.round(Number(snap.lastTrade.t) / 1e6) : 0;
            if (currentSession === 'pre') {
                if (liveLast > 0 && liveLast !== displayPrice && isTradeInExtSession(lastTradeMs, extTodayET, 'pre')) {
                    extendedPrice = liveLast;
                    extendedLabel = 'PRE';
                    extendedChangePct = displayPrice > 0 ? ((liveLast - displayPrice) / displayPrice) * 100 : 0;
                }
            } else if (currentSession === 'post' || currentSession === 'closed') {
                const pc = currentSession === 'closed' ? postCloseMap[ticker] : undefined;
                const postPrice = (pc && pc.price > 0) ? pc.price
                    : (liveLast > 0 && isTradeInExtSession(lastTradeMs, currentSession === 'post' ? extTodayET : extShownDate, 'post') ? liveLast : 0);
                if (postPrice > 0 && postPrice !== displayPrice) {
                    extendedPrice = postPrice;
                    extendedLabel = 'POST';
                    extendedChangePct = displayPrice > 0 ? ((postPrice - displayPrice) / displayPrice) * 100 : 0;
                }
            }

            const missingFields: Array<'price' | 'changePct'> = [];
            if (!(displayPrice > 0)) missingFields.push('price');
            if (!changeMeasured) missingFields.push('changePct');
            return { displayPrice, changePct, extendedPrice, extendedChangePct, extendedLabel, vwap, volume, prevDayClose, missingFields };
        };
        /** [10/19] realtime 에 덧붙이는 결측 표식 — 없으면 필드를 싣지 않는다(기존 응답 모양 그대로) */
        const missingOf = (b: { missingFields: Array<'price' | 'changePct'> }) => (b.missingFields.length ? { missingFields: b.missingFields } : {});

        // ============================================
        // A. CACHE HIT: V4.6 RECALCULATION (ONE ENGINE, ONE RESULT)
        // [V8 UNIFIED] Lambda alphaSnapshot을 무시하고, 캐시된 raw 데이터 + live 가격으로
        // Vercel V4.6 엔진으로 재계산. 유니버스/비유니버스/CACHE HIT/MISS 모두 동일 결과.
        // ============================================
        // [V3.1 FIX] Removed broken isStaleV3Cache logic.
        // Lambda v8 doesn't write shortVolPct to cache:analysis, so checking for it
        // causes the frontend to constantly throw away perfectly good caches.
        if (analysis) {
            const base = buildBasePrice(analysis.sparkline);

            // [SELF-HEAL] Sparkline이 오염(빈 배열)된 캐시 자동 복구
            // 이전 DynamoDB Fallback 버그로 sparkline:[]이 Redis에 저장된 경우 대비
            // getStockDataLight(~500ms)로 보충 후 캐시 업데이트 — 1회만 발생, 이후 캐시 정상
            if (!analysis.sparkline || analysis.sparkline.length === 0) {
                try {
                    const healData = await boundedVendor(() => getStockDataLight(ticker, snap).catch(() => null), null);
                    if (healData) {
                        const freshSparkline = healData.history?.slice(-20).map((h: any) => h.close) || [];
                        if (freshSparkline.length > 0) {
                            analysis.sparkline = freshSparkline;
                            // 새 계산이 숫자를 낼 때만 RSI·표식을 바꾼다. 새 계산 결측으로 기존 값을 지우지 않는다.
                            if (healData.rsi != null) {
                                analysis.rsi = healData.rsi;
                                analysis.rsi14Date = healData.rsi14Date;
                                analysis.rsi14Basis = healData.rsi14Basis;
                            }
                            analysis.return3d = healData.return3d ?? analysis.return3d;
                            // Update Redis cache with healed sparkline (fire-and-forget)
                            writeAnalysisCache(ticker, analysis as any).catch(() => {});
                        }
                    }
                } catch { /* silent — proceed with empty sparkline */ }
            }

            // [SELF-HEAL] ivSkew 오염 자동 복구
            // Lambda harvest가 impliedMovePct를 ivSkew에 기록한 경우 (ivSkew > 2.0은 불가능)
            // getOptionsData로 rawContracts 가져와 computeIVSkew로 정확한 값 재계산 — 1회만 발생
            // [2026-12-24] 정규장의 가격 전용 요청은 옵션 체인을 기다리지 않는다 — 가격을 먼저 보내고 응답 뒤에 채운다(다음 요청부터 보인다).
            const healIvSkew = async (load: () => Promise<any>, save: () => Promise<unknown>) => {
                try {
                    const healOpts: any = await load();
                    if (healOpts?.rawContracts?.length > 0) {
                        const currentPrice = analysis.sparkline?.length > 0
                            ? analysis.sparkline[analysis.sparkline.length - 1]
                            : 0;
                        if (currentPrice > 0) {
                            const freshIvSkew = computeIVSkew(healOpts.rawContracts, currentPrice);
                            if (freshIvSkew != null && freshIvSkew <= 2.0) {
                                analysis.ivSkew = freshIvSkew;
                                save().catch(() => {});
                            }
                        }
                    }
                } catch { /* silent — proceed with null ivSkew */ }
            };
            if (analysis.ivSkew == null || analysis.ivSkew > 2.0) {
                const load = () => getOptionsData(ticker).catch(() => null);
                if (mode === 'full' || currentSession !== 'regular') await healIvSkew(() => boundedVendor<any>(load, null), () => writeAnalysisCache(ticker, analysis as any));
                else if (claimSkewHeal(ticker)) runAfterResponse(healIvSkew(load, () => patchAnalysisCache(ticker, { ivSkew: analysis.ivSkew })));   // 늦게 쓰므로 그 칸만 고친다
            }

            // 🔥 [SSR FAST-TRACK / STEP 3] SSR initial render: Bypass heavy computations & EC2 calls
            // Returns the Stale cache natively in 0.05s to eliminate Skeleton Hang completely
            if (mode === 'ssr' || mode === 'price' || mode === 'price-dp') {
                const refPrice = base.extendedPrice || base.displayPrice;
                const cachedTradeData = mode === 'price-dp'
                    ? await fetchCachedTradeDataOnly(ticker)
                    : null;
                const fastDarkPoolPct = (cachedTradeData?.darkPoolPercent && cachedTradeData.darkPoolPercent > 0)
                    ? cachedTradeData.darkPoolPercent
                    // analysis 캐시에도 Massive 시절 값이 남아 있다 → 게이트 뒤로
                    : (tickDataAvailable() ? (analysis.darkPoolPct ?? null) : null);
                const fastBlockTrades = cachedTradeData?.blockTrades ?? null;
                const fastWhaleIndex = calculateWhaleIndex(
                    analysis.gex,
                    fastDarkPoolPct,
                    fastBlockTrades,
                    analysis.netPremium
                );
                return {
                    ticker,
                    alphaSnapshot: analysis.alphaSnapshot || null,
                    realtime: {
                        price: base.displayPrice,
                        changePct: base.changePct,
                        ...missingOf(base),
                        session: currentSession === 'regular' ? 'reg' : currentSession,
                        rsi: analysis.rsi ?? null,
                        return3d: analysis.return3d ?? null,
                        sparkline: analysis.sparkline ?? [],
                        maxPain: analysis.maxPain ?? null,
                        maxPainDist: (analysis.maxPain && refPrice) ? Number(((analysis.maxPain - refPrice) / refPrice * 100).toFixed(2)) : null,
                        gex: metrics.get(ticker)?.gex ?? null,
                        gexM: analysis.gexM ?? null,
                        pcr: analysis.pcr ?? null,
                        whaleIndex: fastWhaleIndex,
                        whaleConfidence: analysis.whaleConfidence ?? 'NONE',
                        darkPoolPct: fastDarkPoolPct,
                        squeezeScore: analysis.squeezeScore ?? null,
                        ivSkew: (analysis.ivSkew != null && analysis.ivSkew <= 2.0) ? analysis.ivSkew : null,
                        // 예상 변동 = 정의 표식이 있는 값만(표식 없는 옛 값 = 벽 사이 폭 등은 버린다)
                        ...readImpliedMoveFields(analysis),
                        gammaFlipLevel: analysis.gammaFlipLevel ?? null,
                        iv: analysis.iv ?? null,
                        // Never date a cached IV with the quote/response/cache-write clock.
                        ivSourceDate: (analysis as any).ivSourceDate ?? null,
                        ivObservedAt: (analysis as any).ivObservedAt ?? null,
                        vwap: base.vwap ?? null,
                        vwapDist: (base.vwap && refPrice) ? Number(((refPrice - base.vwap) / base.vwap * 100).toFixed(2)) : null,
                        callWall: analysis.callWall ?? null,
                        putFloor: analysis.putFloor ?? null,
                        netPremium: analysis.netPremium ?? null,
                        blockTrades: fastBlockTrades,
                        blockVolume: cachedTradeData?.blockVolume ?? null,
                        netBuyValue: cachedTradeData?.netBuyValue ?? null,
                        volume: base.volume,
                        relVol: analysis.relVol ?? 0,
                        extendedPrice: base.extendedPrice ?? null,
                        extendedChangePct: base.extendedChangePct ?? null,
                        extendedLabel: base.extendedLabel ?? undefined,
                    }
                };
            }

            // [V5.0] ALWAYS fetch live dark pool from EC2 ElastiCache (100% accuracy, ~3ms)
            // Previous: only fetched when cache was 0 → stale Polygon samples persisted
            let liveDarkPoolPct: number | null = tickDataAvailable() ? (analysis.darkPoolPct ?? null) : null;
            try {
                const tradeData = await fetchTradeData(ticker);
                if (tradeData && tradeData.darkPoolPercent > 0) {
                    liveDarkPoolPct = tradeData.darkPoolPercent;
                }
            } catch { /* silent — keep cached value */ }

            const finalChangePct = base.changePct;
            const refPrice = base.extendedPrice || base.displayPrice;

            // [FIX 2026-05-04] Score Consistency: Use cached snapshot when market is CLOSED/POST
            // Recalculating with CLOSED session applies momentum penalties → lower score
            // Only recalculate during active market (REG/PRE) for live accuracy
            const sessionMap: Record<string, AlphaSession> = { pre: 'PRE', regular: 'REG', post: 'POST', closed: 'CLOSED' };
            const alphaSession: AlphaSession = sessionMap[currentSession] || 'CLOSED';
            let alphaSnapshotV4: any = analysis.alphaSnapshot; // default: use cached snapshot (SSOT)

            // 정규장에 가격을 확인하지 못했으면 점수를 다시 만들지도 저장하지도 않는다(가격 0 으로 계산한 점수가 된다)
            if (alphaSession === 'PRE' || (alphaSession === 'REG' && base.displayPrice > 0)) {
              try {
                const alphaResult = calculateAlphaScore({
                    ticker: ticker.toUpperCase(),
                    session: alphaSession,
                    price: base.displayPrice,
                    prevClose: base.prevDayClose || 0,
                    changePct: finalChangePct,
                    vwap: base.vwap ?? null,
                    return3D: analysis.return3d ?? null,
                    rsi14: analysis.rsi ?? null,
                    pcr: analysis.pcr ?? null,
                    gex: metrics.get(ticker)?.gex ?? null,
                    callWall: analysis.callWall ?? null,
                    putFloor: analysis.putFloor ?? null,
                    gammaFlipLevel: analysis.gammaFlipLevel ?? null,
                    squeezeScore: analysis.squeezeScore ?? null,
                    atmIv: analysis.iv ?? null,
                    ivSkew: (analysis.ivSkew != null && analysis.ivSkew <= 2.0) ? analysis.ivSkew : null,
                    darkPoolPct: liveDarkPoolPct,
                    shortVolPct: analysis.shortVolPct ?? null,
                    whaleIndex: analysis.whaleIndex ?? 0,
                    relVol: analysis.relVol ?? null,
                    netFlow: analysis.netPremium ?? null,
                    blockTrades: null,
                    impliedMovePct: readImpliedMoveFields(analysis).impliedMovePct,
                    ndxChangePct: macroData?.nqChangePercent ?? null,
                    vixValue: macroData?.vix ?? null,
                    vixChangePct: macroData?.factors?.vix?.chgPct ?? null,
                    tltChangePct: macroData?.tltChangePct ?? null,
                    gldChangePct: macroData?.gldChangePct ?? null,
                    dxy: macroData?.dxy ?? null,
                    realYieldStance: macroData?.realYield?.stance ?? null,
                    fearGreedScore,
                    vix3mValue: macroData?.vix3mValue ?? null,
                });
                alphaSnapshotV4 = {
                    score: alphaResult.score,
                    grade: alphaResult.grade,
                    action: alphaResult.action,
                    actionKR: alphaResult.actionKR,
                    whyKR: alphaResult.whyKR,
                    confidence: Math.round(alphaResult.dataCompleteness),
                    triggers: alphaResult.triggerCodes,
                    pillars: {
                        momentum: alphaResult.pillars.momentum.score,
                        structure: alphaResult.pillars.structure.score,
                        flow: alphaResult.pillars.flow.score,
                        regime: alphaResult.pillars.regime.score,
                        catalyst: alphaResult.pillars.catalyst.score,
                    },
                    gatesApplied: alphaResult.gatesApplied,
                    engineVersion: alphaResult.engineVersion, modelVersion: metrics.get(ticker)?.modelVersion, scoreGex: metrics.get(ticker)?.gex,
                    capturedAt: new Date().toISOString(),
                };

                // 🔥 [ROOT FIX] WRITING BACK THE RECALCULATED SCORE TO CACHE — ONLY during active market
                // This upgrades the Lambda's simplified score to the HD V4.6 Sector Grid score globally
                // [FIX] Sanitize ivSkew: Lambda may have written impliedMovePct into ivSkew field
                const sanitizedIvSkew = (analysis.ivSkew != null && analysis.ivSkew <= 2.0) ? analysis.ivSkew : null;
                const updatedAnalysis = { ...analysis, alphaSnapshot: alphaSnapshotV4, ivSkew: sanitizedIvSkew };
                import('@/services/analysisCache').then(m => m.writeAnalysisCache(ticker, updatedAnalysis as any).catch(() => {}));
              } catch (e) {
                console.warn(`[Watchlist CACHE HIT] V4.6 recalc failed for ${ticker}, using cached:`, e);
              }
            }

            return {
                ticker,
                alphaSnapshot: alphaSnapshotV4,
                realtime: {
                    price: base.displayPrice,
                    changePct: finalChangePct,
                    ...missingOf(base),
                    session: currentSession === 'regular' ? 'reg' : currentSession,
                    rsi: analysis.rsi,
                    return3d: analysis.return3d,
                    sparkline: analysis.sparkline,
                    maxPain: analysis.maxPain,
                    maxPainDist: (analysis.maxPain && refPrice) ? Number(((analysis.maxPain - refPrice) / refPrice * 100).toFixed(2)) : null,
                    gex: analysis.gex,
                    gexM: analysis.gexM,
                    pcr: analysis.pcr,
                    whaleIndex: calculateWhaleIndex(analysis.gex, liveDarkPoolPct, null, analysis.netPremium),
                    whaleConfidence: analysis.whaleConfidence,
                    darkPoolPct: liveDarkPoolPct,
                    squeezeScore: analysis.squeezeScore,
                    ivSkew: (analysis.ivSkew != null && analysis.ivSkew <= 2.0) ? analysis.ivSkew : null,
                    ...readImpliedMoveFields(analysis),
                    gammaFlipLevel: analysis.gammaFlipLevel,
                    iv: analysis.iv,
                    vwap: base.vwap,
                    vwapDist: (base.vwap && refPrice) ? Number(((refPrice - base.vwap) / base.vwap * 100).toFixed(2)) : null,
                    callWall: analysis.callWall,
                    putFloor: analysis.putFloor,
                    netPremium: analysis.netPremium,
                    volume: base.volume,
                    relVol: analysis.relVol ?? 0,
                    extendedPrice: base.extendedPrice,
                    extendedChangePct: base.extendedChangePct,
                    extendedLabel: base.extendedLabel,
                }
            };
        }

        // ============================================
        // B. CACHE MISS & FAST MODE (PRICE | SSR)
        // ============================================
        if (mode === 'price' || mode === 'price-dp' || mode === 'ssr') {
            const base = buildBasePrice();  // CACHE MISS + fast mode: no dailyCloses available, falls back to 0
            const cachedTradeData = mode === 'price-dp'
                ? await fetchCachedTradeDataOnly(ticker)
                : null;
            const fastDarkPoolPct = (cachedTradeData?.darkPoolPercent && cachedTradeData.darkPoolPercent > 0)
                ? cachedTradeData.darkPoolPercent
                : null;   // 측정 불가는 0 이 아니라 없음
            const fastBlockTrades = cachedTradeData?.blockTrades ?? null;

            return {
                ticker,
                realtime: {
                    price: base.displayPrice,
                    changePct: base.changePct,
                    ...missingOf(base),
                    session: currentSession === 'regular' ? 'reg' : currentSession,
                    extendedPrice: base.extendedPrice,
                    extendedChangePct: base.extendedChangePct,
                    extendedLabel: base.extendedLabel,
                    volume: base.volume,
                    vwap: base.vwap,
                    whaleIndex: calculateWhaleIndex(null, fastDarkPoolPct, fastBlockTrades, null),
                    darkPoolPct: fastDarkPoolPct,
                    blockTrades: fastBlockTrades,
                    blockVolume: cachedTradeData?.blockVolume ?? null,
                    netBuyValue: cachedTradeData?.netBuyValue ?? null,
                }
            };
        }

        // ============================================
        // C. CACHE MISS & FULL MODE — AWS-FIRST STRATEGY
        // Step 1: Try DynamoDB unified-cache (Lambda saves all 1000 tickers here)
        // Step 2: Only fall back to Polygon if DynamoDB also misses (non-universe tickers)
        // ============================================
        // [Step 1] DynamoDB Fallback (~50ms vs Polygon 5-280s)
        try {
            const { getUnifiedCache } = await import('@/lib/aws/unifiedCacheProvider');
            const dynamoData = await Promise.race([
                getUnifiedCache(ticker, 'en'),
                new Promise<null>(r => setTimeout(() => r(null), 3000)) // 3s safety timeout
            ]).catch(() => null);

            if (dynamoData) {
                const dynAny = dynamoData as any;
                const gd = dynAny.structure;
                
                // [2026-09-29] 예상 변동은 구조 한 벌(주간 만기 ATM 스트래들)에서 온다 — DynamoDB 행에는 없다.
                //   저장된 구조 사본을 «읽기만» 한다(peekStoredStructure — 계산·배경 갱신 없음 = Redis 쓰기 0).
                //   시세·체결 조회와 동시에 건다 — 사용자 경로에 시간을 더하지 않게. 1초 상한.
                const structureForImPromise = Promise.race([
                    peekStoredStructure(ticker).catch(() => null),
                    new Promise<null>((r) => setTimeout(() => r(null), 1000)),
                ]);
                // [FIX] DB에 존재하는 유니버스 종목이 비-유니버스 종목보다 스파크라인 표출에 불이익을 받는 모순 해결.
                // 빠른 응답을 유지하되, Polygon의 가벼운 Price+Aggs 데이터만 추가 병렬 호출하여 스파크라인과 3D리턴 복구.
                const stockData = await boundedVendor(() => getStockDataLight(ticker, snap).catch(() => null), null);
                const base = buildBasePrice(stockData?.dailyResults?.map((d: any) => d.close));
                const dynamoCachedTradeData = await fetchCachedTradeDataOnly(ticker);
                const dynamoDarkPoolPct = (dynamoCachedTradeData?.darkPoolPercent && dynamoCachedTradeData.darkPoolPercent > 0)
                    ? dynamoCachedTradeData.darkPoolPercent
                    // DynamoDB 의 institutional 은 Massive 시절 잔재다. 게이트가 꺼져 있으면 쓰지 않는다.
                    : (tickDataAvailable() ? (dynAny.institutional?.darkPool?.percent ?? null) : null);
                const dynamoBlockTrades = dynamoCachedTradeData?.blockTrades ?? null;
                // 구조 사본에 impliedMove 가 아직 없으면(이 수리 전 사본) 같은 체인을 읽어 같은 정의로 — impliedMoveService
                const dynamoImRaw = await impliedMoveOfStructure(ticker, await structureForImPromise, base.displayPrice || null);
                const dynamoIm = impliedMoveFields(dynamoImRaw);   // [10/4] 화면 필드 = 실시간 값, 장외엔 EOD 값 + 세션(impliedMoveSession)
                const dynamoImForAlpha: number | null =
                    dynamoImRaw?.def === IMPLIED_MOVE_DEF && Number(dynamoImRaw.pct) > 0 ? Number(dynamoImRaw.pct) : null;

                // Build analysisEntry from DynamoDB data and write to Redis cache
                const dynamoAnalysis: Record<string, any> = {
                    ticker,
                    timestamp: Date.now(),
                    // 새 계산이 없으면 기존처럼 DynamoDB 저장 RSI를 운반한다(표식 없음 = 원천 미상).
                    rsi: stockData?.rsi ?? dynAny._dynamoPrice?.rsi ?? null,
                    rsi14Date: stockData?.rsi != null ? stockData.rsi14Date : null,
                    rsi14Basis: stockData?.rsi != null ? stockData.rsi14Basis : null,
                    return3d: stockData?.return3d ?? dynAny._dynamoPrice?.return3d ?? null,
                    sparkline: stockData?.history?.map((h: any) => h.close) ?? [],
                    relVol: null,
                    expiration: gd?.expiration || null,
                    maxPain: gd?.maxPain || null,
                    gex: gd?.netGex || null,
                    gexM: gd?.netGex ? Math.round(gd.netGex / 1000000 * 10) / 10 : null,
                    pcr: gd?.pcRatio || null,
                    callWall: gd?.levels?.callWall || null,
                    putFloor: gd?.levels?.putFloor || null,
                    gammaFlipLevel: gd?.gammaFlipLevel || null,
                    squeezeScore: dynAny.squeeze?.riskScore ?? null,
                    iv: dynAny.volatility?.iv || null,
                    whaleIndex: calculateWhaleIndex(gd?.netGex, dynamoDarkPoolPct, dynamoBlockTrades, null),
                    whaleConfidence: (gd?.netGex != null) ? 'MED' : 'NONE',
                    darkPoolPct: dynamoDarkPoolPct,
                    blockTrades: dynamoBlockTrades,
                    blockVolume: dynamoCachedTradeData?.blockVolume ?? null,
                    netBuyValue: dynamoCachedTradeData?.netBuyValue ?? null,
                    netPremium: null,
                    vwapDist: null,
                    volume: base.volume || null,
                    ivSkew: null,
                    ...dynamoIm,
                    shortVolPct: dynAny.squeeze?.shortVolPercent || null,
                    vwap: base.vwap || null,
                    volumePcr: null,
                    volumePcrCallVol: null,
                    volumePcrPutVol: null,
                    impliedMoveDir: null,
                    zeroDtePct: null,
                };

                // V4.6 Alpha recalculation (same as CACHE HIT path)
                const sessionMap2: Record<string, AlphaSession> = { pre: 'PRE', regular: 'REG', post: 'POST', closed: 'CLOSED' };
                const alphaSession2: AlphaSession = sessionMap2[currentSession] || 'CLOSED';
                let alphaSnapshot2: any = { score: 50, grade: 'C', action: 'HOLD' };
                try {
                    const ar = calculateAlphaScore({
                        ticker: ticker.toUpperCase(),
                        session: alphaSession2,
                        price: base.displayPrice,
                        prevClose: base.prevDayClose || 0,
                        changePct: base.changePct,
                        vwap: base.vwap ?? null,
                        return3D: dynamoAnalysis.return3d ?? null,
                        rsi14: dynamoAnalysis.rsi ?? null,
                        pcr: dynamoAnalysis.pcr ?? null,
                        gex: metrics.get(ticker)?.gex ?? null,
                        callWall: dynamoAnalysis.callWall ?? null,
                        putFloor: dynamoAnalysis.putFloor ?? null,
                        gammaFlipLevel: dynamoAnalysis.gammaFlipLevel ?? null,
                        squeezeScore: dynamoAnalysis.squeezeScore ?? null,
                        atmIv: dynamoAnalysis.iv ?? null,
                        darkPoolPct: dynamoAnalysis.darkPoolPct ?? null,
                        shortVolPct: dynamoAnalysis.shortVolPct ?? null,
                        whaleIndex: calculateWhaleIndex(dynamoAnalysis.gex, dynamoAnalysis.darkPoolPct, null, dynamoAnalysis.netPremium),
                        relVol: dynamoAnalysis.relVol ?? null,
                        netFlow: dynamoAnalysis.netPremium ?? null,
                        blockTrades: null,
                        impliedMovePct: dynamoImForAlpha,
                        ndxChangePct: macroData?.nqChangePercent ?? null,
                        vixValue: macroData?.vix ?? null,
                        vixChangePct: macroData?.factors?.vix?.chgPct ?? null,
                        tltChangePct: macroData?.tltChangePct ?? null,
                        gldChangePct: macroData?.gldChangePct ?? null,
                        dxy: macroData?.dxy ?? null,
                        realYieldStance: macroData?.realYield?.stance ?? null,
                        fearGreedScore,
                        vix3mValue: macroData?.vix3mValue ?? null,
                    });
                    alphaSnapshot2 = {
                        score: ar.score, grade: ar.grade, action: ar.action,
                        actionKR: ar.actionKR,
                        confidence: Math.min(100, Math.max(0, Math.abs(ar.score - 50) * 2)),
                        triggers: [],
                        engineVersion: ar.engineVersion, modelVersion: metrics.get(ticker)?.modelVersion, scoreGex: metrics.get(ticker)?.gex,
                    };
                } catch { /* use default */ }

                // Write to Redis cache for next time (CACHE HIT path)
                //   정규장에 가격이나 일봉을 못 받은 채로 만든 행은 저장하지 않는다 — 다음 요청이 온전히 다시 만든다
                const partial = currentSession === 'regular' && (!stockData || !(base.displayPrice > 0));
                if (partial && !(base.displayPrice > 0)) alphaSnapshot2 = null;
                dynamoAnalysis.alphaSnapshot = alphaSnapshot2;
                if (!partial) writeAnalysisCache(ticker, dynamoAnalysis as any).catch(() => {});

                // [FIX] Return structure MUST match Path A (Cache Hit) format
                // Frontend parser requires: apiData.alphaSnapshot && apiData.realtime.sparkline
                const refPriceC = base.extendedPrice || base.displayPrice;
                return {
                    ticker,
                    alphaSnapshot: alphaSnapshot2,
                    realtime: {
                        price: base.displayPrice,
                        changePct: base.changePct,
                        ...missingOf(base),
                        session: currentSession === 'regular' ? 'reg' : currentSession,
                        rsi: dynamoAnalysis.rsi,
                        return3d: dynamoAnalysis.return3d,
                        sparkline: dynamoAnalysis.sparkline,
                        maxPain: dynamoAnalysis.maxPain,
                        maxPainDist: (dynamoAnalysis.maxPain && refPriceC) ? Number(((dynamoAnalysis.maxPain - refPriceC) / refPriceC * 100).toFixed(2)) : null,
                        gex: dynamoAnalysis.gex,
                        gexM: dynamoAnalysis.gexM,
                        pcr: dynamoAnalysis.pcr,
                        whaleIndex: calculateWhaleIndex(dynamoAnalysis.gex, dynamoAnalysis.darkPoolPct, null, dynamoAnalysis.netPremium),
                        whaleConfidence: dynamoAnalysis.whaleConfidence ?? 'NONE',
                        darkPoolPct: dynamoAnalysis.darkPoolPct ?? null,
                        squeezeScore: dynamoAnalysis.squeezeScore,
                        ivSkew: (dynamoAnalysis.ivSkew != null && dynamoAnalysis.ivSkew <= 2.0) ? dynamoAnalysis.ivSkew : null,
                        ...dynamoIm,
                        gammaFlipLevel: dynamoAnalysis.gammaFlipLevel,
                        iv: dynamoAnalysis.iv,
                        vwap: base.vwap,
                        vwapDist: (base.vwap && refPriceC) ? Number(((refPriceC - base.vwap) / base.vwap * 100).toFixed(2)) : null,
                        callWall: dynamoAnalysis.callWall,
                        putFloor: dynamoAnalysis.putFloor,
                        netPremium: dynamoAnalysis.netPremium,
                        volume: base.volume,
                        relVol: dynamoAnalysis.relVol ?? 0,
                        extendedPrice: base.extendedPrice,
                        extendedChangePct: base.extendedChangePct,
                        extendedLabel: base.extendedLabel,
                    }
                };
            }
        } catch { /* DynamoDB unavailable, continue to Polygon */ }

        // [Step 2] Polygon Full Compute (original path — only reaches here if DynamoDB also missed)
        try {
            // [PERF] 2-Phase Progressive Loading for non-universe tickers
            // All 5 calls start SIMULTANEOUSLY. Phase 1 awaits only getStockDataLight (~500ms for sparkline).
            // Phase 2: heavy calls get a 2.5s competitive deadline — fast ones (trade ~1s, shortVol ~1s) usually arrive;
            // slow ones (options ~5s) gracefully timeout as null. Total max: ~3s vs previous 5-15s.
            // Existing processing code handles null gracefully (?? null, || null everywhere).
            const stockDataPromise = boundedVendor(() => getStockDataLight(ticker, snap).catch(() => null), null);
            const optionsPromise = getOptionsData(ticker).catch(() => null);
            const structurePromise = getStructureData(ticker).catch(() => null);
            const tradePromise = fetchTradeData(ticker).catch(() => null);
            const shortVolPromise = fetchShortVolumeData(ticker).catch(() => null);

            // Phase 1: Await sparkline data (fast, ~500ms)
            const stockData = await stockDataPromise;

            // Phase 2: Competitive deadline — heavy calls already running since Phase 1 started
            const ENRICHMENT_DEADLINE_MS = 2500;
            const deadline = new Promise<null>(r => setTimeout(() => r(null), ENRICHMENT_DEADLINE_MS));
            const [optionsData, structureRes, tradeData, shortVolData] = await Promise.all([
                Promise.race([optionsPromise, deadline]),
                Promise.race([structurePromise, deadline]),
                Promise.race([tradePromise, deadline]),
                Promise.race([shortVolPromise, deadline]),
            ]);

            if (!stockData || (currentSession === 'regular' && !(stockData.price > 0))) return { ticker, error: 'Stock data unavailable' };

            const sessionMap: Record<string, AlphaSession> = { pre: 'PRE', reg: 'REG', post: 'POST' };
            const alphaSession: AlphaSession = sessionMap[stockData.session] || 'CLOSED';
            const isREG = alphaSession === 'REG';
            const dailyResults = stockData.dailyResults || [];

            // [FIX] Use getStockDataLight's changePct directly (snapshot-based, always correct)
            // Previously: dailyResults[-2] could be wrong date due to weekends/holidays
            const changePct = stockData.changePercent || 0;

            let relVol: number | null = null;
            if (isREG) {
                const dayVol = stockData.volume || 0;
                const prevVol = stockData.prevDayVolume || 1;
                relVol = dayVol > 0 ? dayVol / prevVol : null;
            } else if (dailyResults.length >= 2) {
                const lastVol = dailyResults[dailyResults.length - 1]?.volume || 0;
                const prevVol = dailyResults[dailyResults.length - 2]?.volume || 1;
                relVol = lastVol > 0 ? lastVol / prevVol : null;
            }

            let return3D = stockData.return3d ?? null;
            if (!isREG && dailyResults.length >= 4) {
                const lastClose = dailyResults[dailyResults.length - 1]?.close;
                const close4dAgo = dailyResults[dailyResults.length - 4]?.close;
                if (lastClose && close4dAgo) {
                    return3D = ((lastClose - close4dAgo) / close4dAgo) * 100;
                }
            }

            let sma20: number | null = null;
            const dailyCloses = dailyResults.map((d: any) => d.close).filter(Boolean);
            if (dailyCloses.length >= 20) {
                const last20 = dailyCloses.slice(-20);
                sma20 = parseFloat((last20.reduce((a: number, b: number) => a + b, 0) / 20).toFixed(2));
            }

            const opts = optionsData as any;
            const alphaGex = metrics.get(ticker)?.gex ?? null;
            const alphaPcr = metrics.get(ticker)?.pcr ?? null;
            const alphaGammaFlip = structureRes?.gammaFlipLevel ?? opts?.gems?.gammaFlipLevel ?? null;

            const alphaSqueezeScore = metrics.get(ticker)?.squeezeScore ?? null;

            const rawContracts = opts?.rawContracts || [];
            const currentPrice = stockData.price || 0;
            const ivSkew = computeIVSkew(rawContracts, currentPrice);

            let maxCallOI = 0, maxPutOI = 0;
            let directCallWall = 0, directPutFloor = 0;
            for (const c of rawContracts) {
                const oi = c.open_interest || 0;
                const strike = c.strike_price || 0;
                if (c.contract_type === 'call' && oi > maxCallOI) { maxCallOI = oi; directCallWall = strike; }
                if (c.contract_type === 'put' && oi > maxPutOI) { maxPutOI = oi; directPutFloor = strike; }
            }

            // ★★ [2026-09-29] 여기서 «예상 변동»이라 부르던 값은 (콜월 − 풋플로어) ÷ 가격 — 벽 사이 «폭»이었다
            //   (화면·AI 프롬프트가 «±x%»로 읽었다). 두 개념을 나눈다:
            //   · 예상 변동 = 구조 한 벌의 주간 만기 ATM 스트래들(structureRes.impliedMove — src/lib/impliedMove.ts).
            //     rawContracts(stockApi)에는 가격이 없다 — 예전 computeImpliedMovePct 폴백은 여기서 늘 null 이었다.
            //   · 벽 사이 폭 = 나가는 콜월·풋플로어로 출구에서 찍는다(stampOptionMoveFields → realtime.wallRangePct).
            //   알파 입력은 기준(live/eod)과 상관없이 스트래들 값 — 화면 필드(imFields)는 [10/4] EOD 값도 세션과 함께 싣는다.
            const structureIm = await impliedMoveOfStructure(ticker, structureRes, currentPrice);   // 전환기엔 수집기 체인으로
            const imFields = impliedMoveFields(structureIm);
            const impliedMovePct: number | null =
                structureIm?.def === IMPLIED_MOVE_DEF && Number(structureIm.pct) > 0 ? Number(structureIm.pct) : null;

            const darkPoolPct = tradeData?.darkPoolPercent ?? null;
            const shortVolPct = shortVolData?.shortVolPercent ?? null;
            const blockTradesCount = tradeData?.blockTrades ?? null;

            // [V3 FIX] Volume P/C Ratio — from rawContracts volume (same source as structureService)
            let volumePcrVal: number | null = null;
            let volumePcrCallVolVal: number | null = null;
            let volumePcrPutVolVal: number | null = null;
            if (rawContracts.length > 0) {
                let callVol = 0, putVol = 0;
                let callOI = 0, putOI = 0;
                for (const c of rawContracts) {
                    const vol = c.day?.volume || c.volume || 0;
                    const oi = c.open_interest || 0;
                    if (c.contract_type === 'call') { callVol += vol; callOI += oi; }
                    else if (c.contract_type === 'put') { putVol += vol; putOI += oi; }
                }
                // Primary: volume-based PCR. Fallback: OI-based PCR (for pre-market when volume=0)
                if (callVol > 0) {
                    volumePcrVal = parseFloat((putVol / callVol).toFixed(3));
                    volumePcrCallVolVal = callVol;
                    volumePcrPutVolVal = putVol;
                } else if (callOI > 0) {
                    // [FIX] Pre-market fallback: use OI when no volume yet
                    volumePcrVal = parseFloat((putOI / callOI).toFixed(3));
                    volumePcrCallVolVal = callOI;
                    volumePcrPutVolVal = putOI;
                }
            }

            // [V3 FIX] 0DTE Options % — OI of today's expiry / total OI
            let zeroDtePctVal: number | null = null;
            if (rawContracts.length > 0) {
                const today = new Date().toISOString().split('T')[0];
                let todayOI = 0, totalOI = 0;
                for (const c of rawContracts) {
                    const oi = c.open_interest || 0;
                    totalOI += oi;
                    const exp = c.details?.expiration_date || c.expiration_date || '';
                    if (exp === today) todayOI += oi;
                }
                if (totalOI > 0) {
                    zeroDtePctVal = parseFloat(((todayOI / totalOI) * 100).toFixed(1));
                }
            }

            // [V3 FIX] Implied Move Direction — call vs put volume bias
            let impliedMoveDirVal: string | null = null;
            if (volumePcrCallVolVal && volumePcrPutVolVal) {
                const ratio = volumePcrPutVolVal / volumePcrCallVolVal;
                if (ratio > 1.3) impliedMoveDirVal = 'PUT';
                else if (ratio < 0.7) impliedMoveDirVal = 'CALL';
                else impliedMoveDirVal = 'NEUTRAL';
            }
            const netPremium = structureRes?.netPremium ?? null;
            const whaleIndex = calculateWhaleIndex(alphaGex, darkPoolPct, blockTradesCount, netPremium);

            let alphaResult;
            try {
                alphaResult = calculateAlphaScore({
                    ticker: ticker.toUpperCase(),
                    session: alphaSession,
                    price: currentPrice,
                    prevClose: stockData.prevClose || 0,
                    changePct,
                    vwap: stockData.vwap ?? null,
                    return3D,
                    rsi14: stockData.rsi ?? null,
                    pcr: alphaPcr,
                    gex: alphaGex,
                    rawChain: rawContracts,
                    callWall: directCallWall || structureRes?.callWall || null,
                    putFloor: directPutFloor || structureRes?.putFloor || null,
                    gammaFlipLevel: alphaGammaFlip,
                    squeezeScore: alphaSqueezeScore,
                    relVol,
                    preMarketChangePct: (stockData as any).extendedChangePct ?? null,
                    ndxChangePct: macroData?.nqChangePercent ?? null,
                    vixValue: macroData?.vix ?? null,
                    vixChangePct: macroData?.factors?.vix?.chgPct ?? null,
                    tltChangePct: macroData?.tltChangePct ?? null,
                    gldChangePct: macroData?.gldChangePct ?? null,
                    dxy: macroData?.dxy ?? null,
                    realYieldStance: macroData?.realYield?.stance ?? null,
                    darkPoolPct, shortVolPct, blockTrades: blockTradesCount,
                    whaleIndex, netFlow: netPremium, sma20, ivSkew, impliedMovePct,
                    atmIv: structureRes?.atmIv ?? null, fearGreedScore,
                    // [V5.5+] MACD + VIX Term Structure
                    macdHistogram: (stockData as any).macdHistogram ?? null,
                    vix3mValue: macroData?.vix3mValue ?? null,
                });
            } catch (e) {
                console.error(`[Watchlist Batch] V5 Engine failed for ${ticker}:`, e);
                alphaResult = calculateAlphaScore({
                    ticker: ticker.toUpperCase(), session: alphaSession, price: currentPrice,
                    prevClose: stockData.prevClose || 0, changePct,
                    preMarketChangePct: (stockData as any).extendedChangePct ?? null,
                    ndxChangePct: macroData?.nqChangePercent ?? null, vixValue: macroData?.vix ?? null,
                    tltChangePct: macroData?.tltChangePct ?? null, gldChangePct: macroData?.gldChangePct ?? null,
                });
            }

            const { score, grade, action, actionKR, whyKR, triggerCodes: triggers, dataCompleteness: confidence } = alphaResult;

            const hasOptionsData = opts && (opts?.maxPain || opts?.gems?.gex || opts?.gex);
            const maxPain = hasOptionsData ? (opts?.maxPain || null) : null;
            const rawGex = opts?.gems?.gex || opts?.gex;
            const gex = hasOptionsData ? (rawGex || null) : null;

            let whaleConfidence: 'HIGH' | 'MED' | 'LOW' | 'NONE' = 'NONE';
            const pcr = opts?.putCallRatio || 1;
            if (gex !== null && gex !== undefined) {
                if (gex > 0 && pcr < 0.8) whaleConfidence = 'HIGH';
                else if (gex > 0 && pcr <= 1.2) whaleConfidence = 'MED';
                else whaleConfidence = 'LOW';
            }

            const gammaFlipLevel = structureRes?.gammaFlipLevel ?? null;
            const structureGexM = structureRes?.netGex ? Number((structureRes.netGex / 1000000).toFixed(2)) : null;
            const structureMaxPain = structureRes?.maxPain ?? null;
            const iv = structureRes?.atmIv ?? opts?.gems?.iv ?? opts?.iv ?? null;

            const finalMaxPain = structureMaxPain ?? maxPain;
            const finalMaxPainDist = (finalMaxPain && currentPrice) ? Number(((finalMaxPain - currentPrice) / currentPrice * 100).toFixed(2)) : null;

            const fullObj = {
                ticker,
                alphaSnapshot: {
                    score, grade, action, actionKR, whyKR, confidence: Math.round(confidence),
                    triggers, pillars: alphaResult.pillars, gatesApplied: alphaResult.gatesApplied,
                    engineVersion: alphaResult.engineVersion, modelVersion: metrics.get(ticker)?.modelVersion, scoreGex: metrics.get(ticker)?.gex, capturedAt: new Date().toISOString()
                },
                realtime: {
                    price: stockData.price || 0, changePct, session: stockData.session || 'reg',
                    rsi: stockData.rsi ?? null, return3d: stockData.return3d || null,
                    sparkline: stockData.history?.slice(-20).map((h: any) => h.close) || [],
                    maxPain: finalMaxPain, maxPainDist: finalMaxPainDist,
                    gex: structureRes?.netGex ?? null, gexM: structureGexM,
                    pcr: opts?.putCallRatio || null, whaleIndex: Math.round(whaleIndex),
                    whaleConfidence, gammaFlipLevel, iv, vwap: stockData.vwap || null,
                    vwapDist: (stockData.vwap && stockData.price) ? Number(((stockData.price - stockData.vwap) / stockData.vwap * 100).toFixed(2)) : null,
                    callWall: structureRes?.levels?.callWall ?? null, putFloor: structureRes?.levels?.putFloor ?? null,
                    netPremium: structureRes?.netPremium ?? null, volume: stockData.volume || 0,
                    relVol: relVol ?? 0,
                    extendedPrice: (stockData as any).extendedPrice || null,
                    extendedChangePct: (stockData as any).extendedChangePct || null,
                    extendedLabel: (stockData as any).extendedLabel || undefined,
                    ivSkew: typeof ivSkew === 'number' ? ivSkew : (typeof ivSkew === 'object' && ivSkew !== null ? (ivSkew as any).value ?? null : null),
                    ...imFields,
                }
            };

            // 🔥 [GLOBAL CACHE WARMMER] Instantly write ANY custom ticker to Cache for future Zero-Latency SSR
            writeAnalysisCache(ticker, {
                ticker,
                timestamp: Date.now(),
                alphaSnapshot: fullObj.alphaSnapshot,
                rsi: fullObj.realtime.rsi,
                rsi14Date: stockData.rsi14Date,
                rsi14Basis: stockData.rsi14Basis,
                return3d: fullObj.realtime.return3d,
                sparkline: fullObj.realtime.sparkline,
                relVol: fullObj.realtime.relVol,
                expiration: structureRes?.expiration ?? null,
                maxPain: fullObj.realtime.maxPain,
                gex: fullObj.realtime.gex,
                gexM: fullObj.realtime.gexM,
                pcr: fullObj.realtime.pcr,
                callWall: fullObj.realtime.callWall,
                putFloor: fullObj.realtime.putFloor,
                gammaFlipLevel: fullObj.realtime.gammaFlipLevel,
                squeezeScore: alphaSqueezeScore,
                iv: fullObj.realtime.iv,
                whaleIndex: fullObj.realtime.whaleIndex,
                whaleConfidence: fullObj.realtime.whaleConfidence,
                netPremium: fullObj.realtime.netPremium,
                vwapDist: fullObj.realtime.vwapDist,
                volume: fullObj.realtime.volume,
                // 측정 불가는 null. 소비처(intel/flow 화면)는 null 을 «—» 로 렌더한다.
                darkPoolPct: (darkPoolPct ?? null) as unknown as number,
                ivSkew: typeof ivSkew === 'number' ? ivSkew : (typeof ivSkew === 'object' && ivSkew !== null ? (ivSkew as any).value ?? null : null),
                // 예상 변동 = 정의 표식과 함께 저장 — 읽는 쪽(analysisCache)이 표식 없는 옛 값을 버린다
                ...imFields,
                // [V3 FIX] Dashboard card fields
                shortVolPct: shortVolPct ?? null,
                vwap: stockData.vwap ?? null,
                volumePcr: volumePcrVal,
                volumePcrCallVol: volumePcrCallVolVal,
                volumePcrPutVol: volumePcrPutVolVal,
                zeroDtePct: zeroDtePctVal,
                impliedMoveDir: impliedMoveDirVal,
            }).catch(e => console.error(`Failed to write analysis cache for ${ticker}`, e));

            // 🔥 [V4.6 WRITE-BACK] Record accurate SSR Alpha Score to DynamoDB
            // Replaces Lambda's simplified 3-factor score with full V4.6 pillar breakdown
            recordAlphaDaily(ticker, {
                alphaScore: alphaResult.score,
                qualityTier: 'SSR_V46',
                changePct,
                gex: alphaGex ?? 0,
                pcr: alphaPcr ?? 0,
                grade: alphaResult.grade,
                momentum: alphaResult.pillars.momentum.score,
                structure: alphaResult.pillars.structure.score,
                flow: alphaResult.pillars.flow.score,
                regime: alphaResult.pillars.regime.score,
                catalyst: alphaResult.pillars.catalyst.score,
                engineVersion: alphaResult.engineVersion,
                price: currentPrice,
                // [V5.0] Full input vector for future re-calculation
                rsi14: stockData.rsi ?? null,
                atmIv: structureRes?.atmIv ?? null,
                darkPoolPct: darkPoolPct ?? null,
                whaleIndex: Math.round(whaleIndex),
                squeezeScore: alphaSqueezeScore ?? null,
                relVol: relVol ?? null,
                shortVolPct: shortVolPct ?? null,
                callWall: directCallWall || structureRes?.levels?.callWall || structureRes?.callWall || null,
                putFloor: directPutFloor || structureRes?.levels?.putFloor || structureRes?.putFloor || null,
                gammaFlipLevel: alphaGammaFlip ?? null,
                return3D: return3D ?? null,
                netPremium: netPremium ?? null,
                ivSkew: typeof ivSkew === 'number' ? ivSkew : (typeof ivSkew === 'object' && ivSkew !== null ? (ivSkew as any).value ?? null : null),
                impliedMovePct: impliedMovePct ?? null,
                // [2026-09-29] 정의 표식 — 이 표식이 있는 행부터 impliedMovePct = ATM 스트래들(그 전 행은 벽 사이 폭)
                impliedMoveDef: impliedMovePct != null ? IMPLIED_MOVE_DEF : null,
                wallRangePct: wallRangePct(
                    directCallWall || structureRes?.levels?.callWall || null,
                    directPutFloor || structureRes?.levels?.putFloor || null,
                    currentPrice,
                ),
            });

            return fullObj;

        } catch (error) {
            console.error(`Batch analyze error for ${ticker}:`, error);
            return { ticker, error: 'Analysis failed' };
        }
    }));
        results.push(...chunkResults);
    }

    // ══════════════════════════════════════════════════════════════
    // 유동성 주입 ★ [2026-08-30]
    //
    // 다크풀 자리를 유동성 점수로 대체했는데, 이 배치는 그 필드를 안 실어
    // 보내고 있었다. Intel 화면의 핵심종목 상세 카드가 여기서 realtime 을
    // 받아 쓰기 때문에 **LIQUIDITY 타일이 「—」로 떠 있었다**
    // (같은 카드의 WHALE 은 잘 떴다 — 이 배치엔 whaleIndex 만 있었으니까).
    // 새 필드를 만들면 **모든 소비 경로**에 붙여야 한다는 걸 놓친 경우다.
    //
    // 출구 한 곳에서 일괄 주입한다 — 구축 지점이 5곳이라 각각 고치면 또 샌다.
    try {
        const { sessionAwareLiquidity } = await import('@/services/intrinioClient');
        const liq = await Promise.all(
            results.map((r: any) =>
                r?.ticker && !r.error
                    // ⚠️ `bidPrice`/`askPrice` 는 존재하지 않는 이름이다(스냅샷은 lastQuote.p/P).
                    //   늘 null 이 넘어가 실시간 호가를 못 봤다 — intel/fast 와 같은 실수였다.
                    ? boundedVendor<{ liquidityScore: number | null; spreadPct: number | null }>(() => sessionAwareLiquidity(r.ticker,
                        r.realtime?.lastQuote?.p ?? r.realtime?.bidPrice ?? null,
                        r.realtime?.lastQuote?.P ?? r.realtime?.askPrice ?? null)
                        .catch(() => ({ liquidityScore: null, spreadPct: null })), { liquidityScore: null, spreadPct: null })
                    : Promise.resolve({ liquidityScore: null, spreadPct: null })
            )
        );
        // ★★ [2026-09-04] 다크풀은 «영구 상실»이 아니다 — FINRA 규제 원본으로 복원돼 있다.
        //   그런데 이 경로만 예전 코드가 남아 **무조건 null** 로 덮고 있었고,
        //   그래서 인텔의 DARK POOL 타일이 항상 «—» 였다(커맨드 화면은 잘 나오는데).
        //   같은 값을 이미 Redis 에서 배치로 읽을 수 있다(getDarkPoolBatch).
        //   ⚠️ 라이선스상 출처 표기 필수 → darkPoolSource 를 같이 싣는다.
        let dpMap: Record<string, any> = {};
        try {
            const { getDarkPoolBatch } = await import('@/services/darkPool');
            dpMap = await getDarkPoolBatch(results.filter((r: any) => r?.ticker && !r.error).map((r: any) => r.ticker));
        } catch (e: any) {
            console.warn('[watchlist/batch] 다크풀(FINRA) 조회 실패:', e?.message);
        }

        // ══════════════════════════════════════════════════════════════
        // ★★ [2026-09-04] 인텔 «종목 상세» 화면이 읽는 문은 여기다.
        //
        //   대표 실측(CRWD·ZS): SQUEEZE·NET PREM·IMP MOVE 가 «—».
        //   내가 앞서 고친 곳은 `/api/intel/fast`(섹터 목록)였고, **상세 카드는
        //   이 배치를 읽는다.** 같은 화면인데 문이 둘이었고 한쪽만 고쳤다.
        //   실측: CRWD·ZS·TEAM 이 gex·pcr·squeezeScore·netPremium·putFloor·
        //   callWall·maxPain 전부 null (NVDA 만 정상).
        //
        //   → intel/fast 와 **같은 AWS 폴백**을 여기에도 단다.
        //     GEX 레코드(gex·pcr·maxPain·벽·squeezeScore·ivSkew·impliedMovePct) +
        //     flow-history(netPremium). 정말 빈 필드만 채운다.
        // ══════════════════════════════════════════════════════════════
        // ★ [2026-09-09] netPremium 이 «정확히 0» 이면 그건 측정값이 아니다.
        //
        //   structureService 는 프리미엄 자료가 없으면 callPremium−putPremium 이
        //   0−0 = 0 이 되어 «0» 을 돌려준다. 그런데 아래 판정은 0 을 «값이 있다»로
        //   읽어(Number.isFinite(0)===true) AWS 보충 대상에서 빼 버렸다.
        //   그래서 AMZN 28,903,158 · MSFT 5,976,936 이 저장소에 «있는데도»
        //   화면엔 0 이 나갔고, 방향 입력이 0이라 고래지수가 정확히 50 이 됐다.
        //   콜·풋 프리미엄이 센트까지 같을 수는 없다 — 0 은 «합산이 없었다»는 뜻이다.
        for (const r of results as any[]) {
            if (r?.realtime && Number(r.realtime.netPremium) === 0) r.realtime.netPremium = null;
        }

        const awsFill: Record<string, any> = {};
        try {
            const cold = results
                .filter((r: any) => r?.ticker && !r.error && r.realtime)
                .filter((r: any) => {
                    const rt = r.realtime;
                    const has = (...xs: any[]) => xs.some((x) => x !== null && x !== undefined && Number.isFinite(Number(x)));
                    // 화면이 읽는 축 중 하나라도 비면 대상이다.
                    // [2026-09-29] 예상 변동은 여기서 채우지 않는다(아래 put 설명) — 판정에서도 뺀다.
                    //   빼지 않으면 예상 변동이 없는 종목(실시간 호가 없음 등)마다 DynamoDB 를 헛되이 두 번 읽는다.
                    return !(has(rt.gex) && has(rt.pcr) && has(rt.netPremium) && has(rt.maxPain)
                        && has(rt.squeezeScore) && has(rt.callWall) && has(rt.putFloor));
                })
                .map((r: any) => String(r.ticker).toUpperCase());
            if (cold.length > 0) {
                const db = await import('@/lib/aws/dynamoDataProvider');
                const got = await Promise.all(cold.map(async (t) => {
                    const [gx, fl] = await Promise.all([
                        Promise.race([latestCollectorGexRow(db, t).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]),
                        Promise.race([db.getLatestFlow(t).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]),
                    ]);
                    // Keep IV provenance from the GEX row itself, never the flow row's timestamp.
                    return (gx || fl) ? { ...(fl || {}), ...(gx || {}),
                        atmIv: commandBatchIv(t, { ticker: t, realtime: {
                            atmIv: (gx as any)?.atmIv, atmIvSourceDate: (gx as any)?.chainDate,
                            atmIvObservedAt: gx?.timestamp,
                        } }) ? (gx as any)?.atmIv ?? null : null,
                        atmIvSourceDate: (gx as any)?.chainDate ?? null,
                        atmIvObservedAt: gx?.timestamp ?? null,
                    } : null;
                }));
                cold.forEach((t, i) => { if (got[i]) awsFill[t] = got[i]; });
                console.log(`[watchlist/batch] AWS 폴백 ${Object.keys(awsFill).length}/${cold.length}종목`);
            }
        } catch (e: any) {
            console.warn('[watchlist/batch] AWS 폴백 실패:', e?.message);
        }

        const whaleFixups: Array<{ ticker: string; whaleIndex: number; netPremium: number | null }> = [];
        results.forEach((r: any, i: number) => {
            if (!r?.realtime) return;
            r.realtime.liquidityScore = liq[i]?.liquidityScore ?? null;
            r.realtime.spreadPct = liq[i]?.spreadPct ?? null;

            // ★ 비어 있는 필드만 AWS 저장소 값으로 채운다.
            const af = awsFill[String(r.ticker || '').toUpperCase()];
            if (af) {
                const rt = r.realtime;
                const put = (key: string, v: any) => {
                    if (v === null || v === undefined) return;
                    const cur = rt[key];
                    if (cur === null || cur === undefined || !Number.isFinite(Number(cur))) rt[key] = v;
                };
                put('gex', af.gex);
                put('netGex', af.gex);
                put('pcr', af.pcr);
                // ⛔ [2026-09-29] 레벨(맥스페인·콜월·풋플로어·감마플립)은 여기서 채우지 않는다.
                //   GEX 이력 행은 수집 Lambda 가 다른 정의로 쓴 값이다(가격 범위 없는 최대 OI 벽·
                //   «벽 중간값» 감마플립). 9/28 MU 가 분석 캐시 미스 → 이 채움으로 풋플로어 60·감마플립 530 이 됐다.
                //   레벨은 아래 출구에서 구조 한 벌로만 정한다(없으면 null).
                put('squeezeScore', af.squeezeScore);
                put('netPremium', af.netPremium);
                if (rt.atmIv == null || !Number.isFinite(Number(rt.atmIv))) {
                    put('atmIv', af.atmIv);
                    rt.atmIvSourceDate = af.atmIvSourceDate ?? null;
                    rt.atmIvObservedAt = af.atmIvObservedAt ?? null;
                }
                if (af.ivSkew != null && Math.abs(Number(af.ivSkew)) <= 2.0) put('ivSkew', af.ivSkew);
                // ⛔ [2026-09-29] 예상 변동(impliedMovePct)은 채우지 않는다. GEX 이력 행의 값은 수집 Lambda 가
                //   다른 정의로 쓴 것이다(다리마다 따로 고른 최근접 행사가의 «전일 종가» 합 — 9/28 MU 9.0 vs ATM 중간값 7.9).
                //   예전엔 배치의 «벽 사이 폭»이 30% 를 넘으면 이 값으로 바꿔 끼웠다(NVDA 55.1% 등) — 두 정의가 한 칸에 섞였다.
                //   예상 변동은 구조 한 벌의 ATM 스트래들뿐이다(없으면 null).
                if (rt.gammaRegime == null && af.gex != null) rt.gammaRegime = gammaLabel(af.gex);
            }

            const dp = dpMap[String(r.ticker || '').toUpperCase()];
            r.realtime.darkPoolPct = dp?.pct ?? null;
            r.realtime.darkPoolVol = dp?.volume ?? null;
            r.realtime.darkPoolDate = dp?.date ?? null;
            r.realtime.darkPoolSource = dp ? 'FINRA' : null;
            // 틱 기반(체결 단위) 지표는 플랜 밖이라 여전히 «없음»이다 — 0 은 «0» 이라는 주장이 된다
            r.realtime.blockTrades = null;
            r.realtime.blockVolume = null;
            r.realtime.netBuyValue = null;

            // ★ [2026-09-09] 고래지수는 «입력이 다 찬 뒤»에 계산해야 한다.
            //
            //   지금까지는 캐시 적중 분기에서 «그때 있던 값»으로 한 번 계산하고
            //   끝이었다. 그런데 netPremium 은 그 뒤 AWS 저장소에서, 다크풀은
            //   바로 위에서 채워진다. 방향 입력이 0이면 수식이 **정확히 50**을
            //   돌려주므로, 실측상 Intel M7 7종목이 전부 «정확히 50» 이었다 —
            //   측정값처럼 보이는 상수다. 여기가 세 입력이 모두 확정되는 유일한
            //   지점이므로, 정규화를 응답 직전으로 옮긴다.
            const rtF = r.realtime;
            const numOrNull = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : null);
            const recomputed = calculateWhaleIndex(
                numOrNull(rtF.gex),
                numOrNull(rtF.darkPoolPct),
                numOrNull(rtF.blockTrades),
                numOrNull(rtF.netPremium),
            );
            if (recomputed !== rtF.whaleIndex) {
                rtF.whaleIndex = recomputed;
                // 화면들은 이 응답이 아니라 cache:analysis:v3:* 를 직접 읽는다 —
                // 여기서만 고치면 Intel·티커 SSR 은 계속 옛 값을 본다.
                whaleFixups.push({
                    ticker: String(r.ticker || '').toUpperCase(),
                    whaleIndex: recomputed,
                    netPremium: numOrNull(rtF.netPremium),
                });
            }
        });

        if (whaleFixups.length) {
            await Promise.all(whaleFixups.map((f) =>
                patchAnalysisCache(f.ticker, { whaleIndex: f.whaleIndex, netPremium: f.netPremium } as any).catch(() => false)
            ));
        }
    } catch (e: any) {
        console.warn('[watchlist/batch] 유동성 주입 실패:', e?.message);
    }

    // ★★ [2026-09-25] 옵션 레벨은 나가기 직전에 «구조 한 벌»로 덮는다(structureService.peekStructureLevels).
    //   이 서비스는 분석 캐시·DynamoDB unified·stockApi(D+2~D+7 만기)·AWS 이력(위 put)을 섞어 채워서
    //   9/25 MU 가 맥스페인 970·콜월 1000·풋플로어 600·감마플립 800(=벽 중간값)으로 나갔다
    //   (구조 API 1020/1200/1000/1075). 저장본만 한 번에 읽는다(계산 없음).
    // ★★ [2026-09-29] 구조 저장본이 없으면 «원래 값»이 아니라 «없음»(null)이다 — 그 틈으로 9/28 MU 풋플로어 60·
    //   감마플립 530 이 나갔다. 정의 게이트(현물 기준)도 여기서 건다. 저장본이 아예 없는 종목은 응답 뒤에 계산해 둔다.
    //   알파 점수 등 «내부 계산»은 건드리지 않는다 — 화면에 나가는 레벨만 한 벌로 맞춘다.
    // levelsWaitMs = 출구에서 저장본 읽기를 «기다린» 시간(요청 시작 때 걸어 둔 읽기가 다른 I/O 와 겹쳤으면 ≈0) — 지연 감시용
    const levelsWaitStart = Date.now();
    try {
        const lvMap = await finishLevels();
        results.forEach((r: any) => applyLevelsToRealtime(r?.realtime, editionLevels(metrics.get(r.ticker), lvMap.get(String(r?.ticker || '').toUpperCase()))));
    } catch (e: any) {
        // 저장본을 못 읽었으면 레벨을 «모른다» — 다른 생산자의 값을 내보내지 않는다.
        console.warn('[watchlist/batch] 옵션 레벨 한 벌 덮기 실패(레벨 비움):', e?.message);
        results.forEach((r: any) => applyLevelsToRealtime(r?.realtime, null));
    }
    const levelsWaitMs = Date.now() - levelsWaitStart;

    return {
        results,
        meta: {
            count: tickers.length,
            elapsed: Date.now() - startTime,
            source: mode === 'full' ? (missingTickers.length === 0 ? 'analysis_cache' : 'hybrid_compute') : 'polygon_snapshot_fast',
            cached: missingTickers.length === 0,
            levelsWaitMs,
        }
    };
}
