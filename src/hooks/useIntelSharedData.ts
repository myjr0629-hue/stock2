// Intel Shared Data Hook - Centralized data fetching for all sector reports
// [PERF v2] Two-Phase Loading: fast API (prices ~1s) → full API (options/alpha ~15s)
// Phase 1: Polygon batch snapshot → instant price display
// Phase 2: Full watchlist/batch → complete data with options
// [FIXED] Keeps existing data during refresh, no page reset
'use client';

import { gammaLabel } from '@/lib/gammaModel';
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { computeOnePipe, type MarketSession } from '@/hooks/useOnePipe';
import { useRealtimeData } from '@/providers/WebSocketProvider';
import { Capacitor } from '@capacitor/core';
import { APP_SECTOR_STOCKS, SECTOR_ID_TO_HOOK_KEY, configTickersMissingFrom, rebucketBySectorLists } from '@/lib/app/intelSectorLists';
import { pickFiniteNumber, quoteFromBatchResult } from '@/lib/app/intelQuoteFromBatch';
import { mergeExtraOptions, type ExtraOptions } from '@/lib/app/intelExtraOptions';
import { isFieldMissing, sameMissingFields, setMissingField, type IntelMissingField } from '@/lib/app/intelMissing';
import { fillSnapshotChanges, snapshotChangesFromResponse } from '@/lib/app/intelSnapshotChange';
import { fillSnapshotScores, snapshotScoresFromResponse } from '@/lib/app/intelSnapshotScore';
import { prevTradingDate, shownRegularSessionDate } from '@/lib/marketCalendar';

// Ticker lists
const M7_TICKERS = ['AAPL', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA'];
const PHYSICAL_AI_TICKERS = ['PLTR', 'SERV', 'PL', 'TER', 'SYM', 'RKLB', 'ISRG'];
const SILICON_CORE_TICKERS = ['AMD', 'AVGO', 'TSM', 'ARM', 'MU', 'ASML', 'MRVL'];
const POWER_MATRIX_TICKERS = ['CEG', 'VST', 'GEV', 'PWR', 'CCJ', 'SMR', 'ETN'];
const BIO_PULSE_TICKERS = ['LLY', 'NVO', 'VRTX', 'REGN', 'VKTX', 'AMGN', 'GILD'];
const CYBER_SHIELD_TICKERS = ['CRWD', 'PANW', 'FTNT', 'ZS', 'S', 'OKTA', 'NET'];
const ORBIT_DEFENSE_TICKERS = ['LMT', 'RTX', 'AXON', 'SPCX', 'LDOS', 'ASTS', 'LUNR'];
const QUANTUM_EDGE_TICKERS = ['SMCI', 'SNOW', 'IONQ', 'DELL', 'AI', 'PATH', 'TWLO'];
const FINTECH_PULSE_TICKERS = ['XYZ', 'PYPL', 'COIN', 'SOFI', 'AFRM', 'HOOD', 'UPST'];
const CLOUD_FORTRESS_TICKERS = ['CRM', 'NOW', 'DDOG', 'WDAY', 'MDB', 'TEAM', 'HUBS'];

const ALL_INTEL_TICKERS = [
    ...M7_TICKERS, ...PHYSICAL_AI_TICKERS, ...SILICON_CORE_TICKERS, ...POWER_MATRIX_TICKERS,
    ...BIO_PULSE_TICKERS, ...CYBER_SHIELD_TICKERS, ...ORBIT_DEFENSE_TICKERS, ...QUANTUM_EDGE_TICKERS,
    ...FINTECH_PULSE_TICKERS, ...CLOUD_FORTRESS_TICKERS,
];

// Normalize a raw session string to the MarketSession union computeOnePipe expects.
// computeOnePipe's switch has no default price branch, so an unrecognized session would
// yield price=0 — always normalize before calling it.
function normalizeSession(s: string | undefined): MarketSession {
    if (!s) return 'CLOSED';
    const u = s.toUpperCase();
    if (u === 'PRE' || u === 'PRE_MARKET' || u === 'PREMARKET') return 'PRE';
    if (u === 'REG' || u === 'REGULAR' || u === 'OPEN') return 'REG';
    if (u === 'POST' || u === 'POST_MARKET' || u === 'POSTMARKET') return 'POST';
    return 'CLOSED';
}

// Types for shared data
export interface IntelQuote {
    ticker: string;
    price: number;
    changePct: number;
    prevClose: number;
    volume: number;
    extendedPrice: number;
    extendedChangePct: number;
    extendedLabel: string;
    session: string;
    regularPriceDate?: string;
    alphaScore: number;
    grade: string;
    maxPain: number;
    callWall: number;
    putFloor: number;
    gex: number;
    pcr: number;
    gammaRegime: string;
    gammaFlipLevel?: number | null;
    flipDirection?: string | null;
    sparkline: number[];
    netPremium: number;
    rsi: number;
    rvol: number;
    squeezeScore: number;
    ivSkew: number;
    impliedMovePct: number;
    /** [10/4] 예상 변동의 기준·세션 — eod 면 «10/2 종가» 꼬리표(impliedMoveSessionNote) */
    impliedMoveBasis?: 'live' | 'eod' | null;
    impliedMoveSession?: string | null;
    impliedMoveAsOf?: number | null;
    whaleIndex: number;
    darkPoolPct: number;
    /** [앱 전용 응답] GEX·P/C 를 읽은 DynamoDB 행의 시각(ms) — «10/6 마감 기준» 표기의 근거. 앱 응답이 아니면 없다 */
    optionsAsOf?: number | null;
    /** [앱 전용 응답] pcr 의 기준 — 'oi_all_expiries_35d'(미결제약정, 35일 이내 전 만기 합계) */
    pcrBasis?: string | null;
    priceFlash?: 'up' | 'down' | null; // flash animation direction
    regularCloseToday?: number | null;  // [ONE-PIPE] 정규장 종가 잠금용
    /** [10/19] 못 잰 칸 이름(값은 0 그대로) — 표식 없는 0 은 실제 0. 판단 기준·소비자: src/lib/app/intelMissing.ts */
    missingFields?: IntelMissingField[];
    /** 앱 표시층에서 함께 보충한 마감 가격·등락의 원천 거래일. 원본 시세 상태에는 넣지 않는다. */
    changePctSourceDate?: string;
    /** 앱 표시층에서만 보충한 마감 점수의 원천 거래일. */
    alphaScoreSourceDate?: string;
}

export interface IntelSharedData {
    m7: IntelQuote[];
    physicalAI: IntelQuote[];
    siliconCore: IntelQuote[];
    powerMatrix: IntelQuote[];
    bioPulse: IntelQuote[];
    cyberShield: IntelQuote[];
    orbitDefense: IntelQuote[];
    quantumEdge: IntelQuote[];
    fintechPulse: IntelQuote[];
    cloudFortress: IntelQuote[];
    loading: boolean;
    refreshing: boolean;
    optionsLoading: boolean;
    fetchedAt: string | null;
}

interface IntelSharedDataRuntimeOptions {
    /**
     * 앱 Intel 전용(2026-10-07 앱 강화 정확성 2차): ① 섹터 응답을 앱 전용 저장본(?app=1)에서 받는다 — GEX·P/C 는 DynamoDB 최신 행 한 곳(35일 이내 전 만기)
     * ② 뒤에 오는 watchlist/batch 가 GEX·P/C·감마 구도를 덮어쓰지 않는다(배치 값은 만기 범위가 다르다 — 알파 점수 입력용) ③ 배치만 먼저 온 종목에
     * 알파 점수 50·등급 B 를 채우지 않는다(못 쟀으면 0·''). 웹(옵션 없음)은 예전 그대로.
     */
    appBasis?: boolean;
    fullData?: 'all' | 'manual' | 'staggered';
    batchMode?: 'full' | 'price' | 'price-dp' | 'ssr';
    pricePollMs?: number;
    fastPollMs?: number;
    fullPollMs?: number;
}

// Helper: safe JSON fetch
async function safeFetch(url: string): Promise<any> {
    try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return null;
        const text = await res.text();
        if (!text) return null;
        try { return JSON.parse(text); } catch { return null; }
    } catch { return null; }
}

export function useIntelSharedData(
    initialM7Data?: IntelQuote[],
    initialPAIData?: IntelQuote[],
    initialSCData?: IntelQuote[],
    initialPMData?: IntelQuote[],
    initialBPData?: IntelQuote[],
    initialCSData?: IntelQuote[],
    initialODData?: IntelQuote[],
    initialQEData?: IntelQuote[],
    initialFPData?: IntelQuote[],
    initialCFData?: IntelQuote[],
    runtimeOptions?: IntelSharedDataRuntimeOptions
): IntelSharedData & { refresh: () => void } {
    const appBasis = runtimeOptions?.appBasis ?? false;
    const fullDataMode = runtimeOptions?.fullData ?? 'all';
    const batchMode = runtimeOptions?.batchMode ?? 'full';
    const shouldAutoFull = fullDataMode !== 'manual';
    const shouldStaggerFull = fullDataMode === 'staggered';
    const pricePollMs = runtimeOptions?.pricePollMs ?? 2000;
    const fastPollMs = runtimeOptions?.fastPollMs ?? 30000;
    const fullPollMs = runtimeOptions?.fullPollMs ?? 120000;

    const [m7Data, setM7Data] = useState<IntelQuote[]>(initialM7Data || []);
    const [physicalAIData, setPhysicalAIData] = useState<IntelQuote[]>(initialPAIData || []);
    const [siliconCoreData, setSiliconCoreData] = useState<IntelQuote[]>(initialSCData || []);
    const [powerMatrixData, setPowerMatrixData] = useState<IntelQuote[]>(initialPMData || []);
    const [bioPulseData, setBioPulseData] = useState<IntelQuote[]>(initialBPData || []);
    const [cyberShieldData, setCyberShieldData] = useState<IntelQuote[]>(initialCSData || []);
    const [orbitDefenseData, setOrbitDefenseData] = useState<IntelQuote[]>(initialODData || []);
    const [quantumEdgeData, setQuantumEdgeData] = useState<IntelQuote[]>(initialQEData || []);
    const [fintechPulseData, setFintechPulseData] = useState<IntelQuote[]>(initialFPData || []);
    const [cloudFortressData, setCloudFortressData] = useState<IntelQuote[]>(initialCFData || []);
    const [loading, setLoading] = useState(!(initialM7Data?.length && initialPAIData?.length));
    const [refreshing, setRefreshing] = useState(false);
    const [optionsLoading, setOptionsLoading] = useState(shouldAutoFull);
    const [fetchedAt, setFetchedAt] = useState<string | null>(null);

    const isFastFetching = useRef(false);
    const isFullFetching = useRef(false);
    const hasFullData = useRef(false);

    // ── Phase 1: Fast API — instant prices (~1-2s) ──
    const fetchFast = useCallback(async () => {
        if (isFastFetching.current) return;
        isFastFetching.current = true;

        try {
            // ★ [2026-10-07 앱 성능] 섹터 10곳을 «한 번에» 받는다(/api/intel/fast-all — 서버가 저장해 둔 섹터 응답을 모아 준다).
            //   예전엔 10곳을 동시에 불러 서버리스 인스턴스 10개가 각자 콜드스타트했다(캐시 적중이어도 요청마다 0.7~1.2초) —
            //   KPI 는 10곳이 전부 와야 계산돼 가장 느린 것에 맞춰졌다. 저장본이 없는 섹터만 예전 경로로 받고,
            //   이 호출이 실패해도 10곳 전부 예전 경로로 받는다(= 예전 동작 그대로 · 안전망).
            const all = await safeFetch(appBasis ? '/api/intel/fast-all?app=1' : '/api/intel/fast-all');
            const got: Record<string, any> = (all && all.success && all.sectors) || {};
            const one = (id: string) => (got[id] && got[id].data?.length > 0 ? Promise.resolve(got[id]) : safeFetch(`/api/intel/fast?sector=${id}${appBasis ? '&app=1' : ''}`));
            const [m7Res, paiRes, scRes, pmRes, bpRes, csRes, odRes, qeRes, fpRes, cfRes] = await Promise.all([
                one('m7'), one('physical_ai'), one('silicon_core'), one('power_matrix'), one('bio_pulse'),
                one('cyber_shield'), one('orbit_defense'), one('quantum_edge'), one('fintech_pulse'), one('cloud_fortress'),
            ]);

            const mergeOrSet = (res: any, setter: React.Dispatch<React.SetStateAction<IntelQuote[]>>) => {
                if (res?.data?.length > 0) {
                    const date = shownRegularSessionDate(res.meta?.computedAt || Date.now());
                    const rows = res.data.map((q: IntelQuote) => normalizeSession(q.session) === 'REG' ? { ...q, regularPriceDate: date } : q);
                    setter(prev => {
                        if (hasFullData.current && prev.length > 0) {
                            return mergeFastIntoFull(prev, rows, appBasis);
                        }
                        // 새 응답이 가격을 못 쟀으면(price 0) 같은 세션의 이전 행을 잇는다 — 0 으로 덮지 않는다(2026-12-24)
                        return rows.map((q: IntelQuote) => {
                            const old = q.price > 0 ? undefined : prev.find(p => p.ticker === q.ticker && p.price > 0 && String(p.session).toUpperCase() === String(q.session).toUpperCase());
                            return old ? mergeFastIntoFull([old], [q], appBasis)[0] : q;
                        });
                    });
                }
            };

            mergeOrSet(m7Res, setM7Data);
            mergeOrSet(paiRes, setPhysicalAIData);
            mergeOrSet(scRes, setSiliconCoreData);
            mergeOrSet(pmRes, setPowerMatrixData);
            mergeOrSet(bpRes, setBioPulseData);
            mergeOrSet(csRes, setCyberShieldData);
            mergeOrSet(odRes, setOrbitDefenseData);
            mergeOrSet(qeRes, setQuantumEdgeData);
            mergeOrSet(fpRes, setFintechPulseData);
            mergeOrSet(cfRes, setCloudFortressData);

            setFetchedAt(new Date().toISOString());
            setLoading(false);
        } catch (e) {
            console.error('[IntelSharedData] Fast fetch failed:', e);
            setLoading(false);
        } finally {
            isFastFetching.current = false;
        }
    }, [appBasis]);

    // ── Phase 2: Options/Alpha via watchlist/batch — much faster (~3-5s) ──
    // Instead of calling /api/intel/m7 (which calls 7× /api/live/ticker individually),
    // we call /api/watchlist/batch directly — it uses getStockDataLight + parallel options fetch
    const fetchFull = useCallback(async () => {
        if (isFullFetching.current) return;
        isFullFetching.current = true;
        setOptionsLoading(true);

        try {
            const mergeIfPresent = (batch: any, setter: React.Dispatch<React.SetStateAction<IntelQuote[]>>) => {
                if (batch?.results) {
                    const date = shownRegularSessionDate();
                    setter(prev => mergeWatchlistBatchIntoQuotes(prev, batch.results, appBasis, date));
                }
            };

            const batchJobs: Array<{ url: string; setter: React.Dispatch<React.SetStateAction<IntelQuote[]>> }> = [
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${M7_TICKERS.join(',')}`, setter: setM7Data },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${PHYSICAL_AI_TICKERS.join(',')}`, setter: setPhysicalAIData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${SILICON_CORE_TICKERS.join(',')}`, setter: setSiliconCoreData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${POWER_MATRIX_TICKERS.join(',')}`, setter: setPowerMatrixData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${BIO_PULSE_TICKERS.join(',')}`, setter: setBioPulseData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${CYBER_SHIELD_TICKERS.join(',')}`, setter: setCyberShieldData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${ORBIT_DEFENSE_TICKERS.join(',')}`, setter: setOrbitDefenseData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${QUANTUM_EDGE_TICKERS.join(',')}`, setter: setQuantumEdgeData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${FINTECH_PULSE_TICKERS.join(',')}`, setter: setFintechPulseData },
                { url: `/api/watchlist/batch?mode=${batchMode}&tickers=${CLOUD_FORTRESS_TICKERS.join(',')}`, setter: setCloudFortressData },
            ];

            if (shouldStaggerFull) {
                const chunkSize = 3;
                for (let i = 0; i < batchJobs.length; i += chunkSize) {
                    const chunk = batchJobs.slice(i, i + chunkSize);
                    const batches = await Promise.all(chunk.map(job => safeFetch(job.url)));
                    batches.forEach((batch, index) => mergeIfPresent(batch, chunk[index].setter));
                }
            } else {
                const batches = await Promise.all(batchJobs.map(job => safeFetch(job.url)));
                batches.forEach((batch, index) => mergeIfPresent(batch, batchJobs[index].setter));
            }

            hasFullData.current = true;
            setOptionsLoading(false);
            setFetchedAt(new Date().toISOString());
            console.log(`[IntelSharedData] ✅ Full data loaded via watchlist/batch (${shouldStaggerFull ? 'staggered' : 'parallel'})`);
        } catch (e) {
            console.error('[IntelSharedData] Full fetch failed:', e);
            setOptionsLoading(false);
        } finally {
            isFullFetching.current = false;
        }
    }, [batchMode, shouldStaggerFull, appBasis]);

    // ── Phase 0: Ultra-fast price-only polling (5s) via /api/live/quotes ──
    // [ONE-PIPE] calcUnifiedPrice 적용 — regularCloseToday 잠금으로 Polygon 불안정 차단
    const isPriceFetching = useRef(false);
    const fetchPriceOnly = useCallback(async () => {
        if (isPriceFetching.current) return;
        isPriceFetching.current = true;

        try {
            const allTickers = [...M7_TICKERS, ...PHYSICAL_AI_TICKERS, ...SILICON_CORE_TICKERS, ...POWER_MATRIX_TICKERS, ...BIO_PULSE_TICKERS, ...CYBER_SHIELD_TICKERS, ...ORBIT_DEFENSE_TICKERS, ...QUANTUM_EDGE_TICKERS, ...FINTECH_PULSE_TICKERS, ...CLOUD_FORTRESS_TICKERS].join(',');
            const res = await safeFetch(`/api/live/quotes?symbols=${allTickers}`);
            if (!res?.data) return;

            const priceMap = res.data as Record<string, any>;
            const date = shownRegularSessionDate(res.timestamp || Date.now());
            for (const p of Object.values(priceMap)) {
                if (normalizeSession(p?.session) === 'REG') p.regularPriceDate = date;
            }

            const toSession = (s: string): MarketSession => {
                if (!s) return 'CLOSED';
                const u = s.toUpperCase();
                if (u === 'PRE' || u === 'PRE_MARKET' || u === 'PREMARKET') return 'PRE';
                if (u === 'REG' || u === 'REGULAR' || u === 'OPEN') return 'REG';
                if (u === 'POST' || u === 'POST_MARKET' || u === 'POSTMARKET') return 'POST';
                return 'CLOSED';
            };

            const updateFn = (prev: IntelQuote[]) => {
                if (prev.length === 0) return prev;
                let hasAnyChange = false;
                const updated = prev.map(q => {
                    const p = priceMap[q.ticker];
                    if (!p || !p.price) return q;

                    const session = toSession(p.session);
                    const sameRegular = toSession(q.session) === 'REG' && q.regularPriceDate === p.regularPriceDate;
                    const prevCl = session === 'REG'
                        ? p.prevClose || p.previousClose || (sameRegular ? q.prevClose : 0)
                        : q.prevClose || p.prevClose || 0;

                    // [ONE-PIPE] regularCloseToday: 최초 설정 후 유지
                    // ★ [2026-09-25] 마감 세션(POST·CLOSED)의 quotes.price 만 «정규장 종가»다. PRE·REG 에선 비운다
                    //   (예전엔 정규장 중 가격이 잠겨 애프터의 메인 가격·POST 기준선으로 남았다).
                    const isCloseSession = session === 'POST' || session === 'CLOSED';
                    const regCloseToday = !isCloseSession ? null
                        : (q.regularCloseToday && q.regularCloseToday > 0 && (toSession(q.session || '') === 'POST' || toSession(q.session || '') === 'CLOSED')
                            ? q.regularCloseToday
                            : (p.price > 0 ? p.price : null));

                    const pipe = computeOnePipe({
                        session,
                        pollPrice: p.price,
                        pollPrevClose: prevCl,
                        pollExtPrice: p.extendedPrice || 0,
                        pollExtLabel: p.extendedLabel || '',
                        pollChangePct: p.changePercent ?? null,
                        wsPrice: null,
                        regularCloseToday: regCloseToday,
                    });

                    const hasIncomingRegularChange = typeof p.changePercent === 'number' && Number.isFinite(p.changePercent);
                    const keptOldChange = !hasIncomingRegularChange
                        && (session === 'CLOSED' || session === 'PRE' || session === 'POST')
                        && q.changePct !== 0
                        && Math.abs(pipe.changePct) < 0.001;
                    const nextChangePct = keptOldChange ? q.changePct : pipe.changePct;
                    // [10/19] 이번 폴링이 등락을 «쟀으면» 결측 표식을 끈다 — 정규장 = 실시간 가격 ÷ 전일 종가, 그 밖(PRE·POST·CLOSED) = 받은 등락률이 있을 때만.
                    //   장 마감 뒤 가격은 본장 종가가 없으면 전일 종가로 채워질 수 있어 «전일 종가가 있다»만으로는 잰 보합이 아니다(관문 10190811). 못 쟀으면 기존 표식 그대로
                    const changeMeasured = !keptOldChange && (session === 'REG' ? prevCl > 0 : hasIncomingRegularChange);
                    const nextMissing = changeMeasured || session === 'REG'
                        ? setMissingField(q.missingFields, 'changePct', !changeMeasured) : q.missingFields;

                    // Skip if price unchanged
                    // ★ [2026-09-25] 시간외 값도 비교한다 — 프리마켓엔 메인 가격(직전 종가)이 고정이라
                    //   메인만 보면 PRE 가격이 처음 값에서 영영 갱신되지 않았다.
                    const nextExtPrice = pipe.extPrice ?? 0;
                    const nextExtLabel = pipe.extLabel || '';
                    if (session === toSession(q.session) && q.regularPriceDate === p.regularPriceDate && prevCl === q.prevClose
                        && pipe.price === q.price && nextChangePct === q.changePct
                        && nextExtPrice === (q.extendedPrice || 0) && nextExtLabel === (q.extendedLabel || '')
                        && sameMissingFields(nextMissing, q.missingFields)) return q;

                    hasAnyChange = true;
                    const flash: 'up' | 'down' | null = pipe.price > q.price ? 'up'
                        : pipe.price < q.price ? 'down' : null;

                    return {
                        ...q,
                        price: pipe.price,
                        changePct: nextChangePct,
                        missingFields: nextMissing,
                        prevClose: session === 'REG' ? prevCl : pipe.prevClose || q.prevClose,
                        regularPriceDate: p.regularPriceDate,
                        volume: p.volume ?? q.volume,
                        regularCloseToday: regCloseToday,
                        // ★ [2026-09-25] 시간외 칸은 이번 폴링(quotes — 세션·날짜로 이미 고른 값)이 정답이다.
                        //   `|| 옛값` 이면 어제 POST 가 오늘 프리·정규장까지 남는다.
                        extendedPrice: nextExtPrice,
                        extendedChangePct: pipe.extChangePct ?? 0,
                        extendedLabel: nextExtLabel,
                        session: p.session ?? q.session,
                        priceFlash: flash,
                    };
                });
                return hasAnyChange ? updated : prev;
            };

            setM7Data(updateFn);
            setPhysicalAIData(updateFn);
            setSiliconCoreData(updateFn);
            setPowerMatrixData(updateFn);
            setBioPulseData(updateFn);
            setCyberShieldData(updateFn);
            setOrbitDefenseData(updateFn);
            setQuantumEdgeData(updateFn);
            setFintechPulseData(updateFn);
            setCloudFortressData(updateFn);
        } catch {
            // silent fail — prices will refresh on next cycle
        } finally {
            isPriceFetching.current = false;
        }
    }, []);

    // Combined refresh: fast first, then full
    const refresh = useCallback(async () => {
        setRefreshing(true);
        await fetchFast();
        setRefreshing(false);
        if (shouldAutoFull) {
            // Full data refresh in background
            fetchFull();
        } else {
            setOptionsLoading(false);
        }
    }, [fetchFast, fetchFull, shouldAutoFull]);

    // Initial load + intervals
    useEffect(() => {

        if (initialM7Data?.length && initialPAIData?.length) {
            // [SSR HYDRATED] Skip redundant Phase 1 fetch
            setFetchedAt(new Date().toISOString());
        } else {
            // Phase 1: Instant prices (Fallback if CSR)
            fetchFast();
        }

        // Phase 2: Full data in background (non-blocking)
        if (shouldAutoFull) {
            fetchFull();
        } else {
            setOptionsLoading(false);
        }

        // Price-only refresh. App screens can request a slower cadence to avoid
        // hammering all sector tickers while a detail view fetches its own batch.
        const priceInterval = setInterval(() => {
            if (!isPriceFetching.current) {
                fetchPriceOnly();
            }
        }, pricePollMs);

        // Fast refresh (sparklines, extended prices stay fresh)
        const fastInterval = setInterval(() => {
            if (!isFastFetching.current) {
                fetchFast();
            }
        }, fastPollMs);

        // Full refresh every 2 minutes (keeps Redis cache + options/alpha alive)
        const fullInterval = shouldAutoFull
            ? setInterval(() => {
                if (!isFullFetching.current) {
                    fetchFull();
                }
            }, fullPollMs)
            : null;

        return () => {
            clearInterval(priceInterval);
            clearInterval(fastInterval);
            if (fullInterval) clearInterval(fullInterval);
        };
    }, [
        fetchFast,
        fetchFull,
        fetchPriceOnly,
        fastPollMs,
        fullPollMs,
        initialM7Data?.length,
        initialPAIData?.length,
        pricePollMs,
        shouldAutoFull,
    ]);

    return {
        m7: m7Data,
        physicalAI: physicalAIData,
        siliconCore: siliconCoreData,
        powerMatrix: powerMatrixData,
        bioPulse: bioPulseData,
        cyberShield: cyberShieldData,
        orbitDefense: orbitDefenseData,
        quantumEdge: quantumEdgeData,
        fintechPulse: fintechPulseData,
        cloudFortress: cloudFortressData,
        loading,
        refreshing,
        optionsLoading,
        fetchedAt,
        refresh
    };
}

export interface IntelAppOptions {
    /** 앱 Intel: 옵션 지표(GEX·P/C)를 앱 전용 응답(DynamoDB 최신 행 한 곳)에서만 읽는다 — 아래 appBasis 설명. 기본 false(히트맵 등은 예전 그대로) */
    optionsBasis?: boolean;
    /** 'config' = 섹터 수치를 «설정 목록»(lib/app/intelSectorLists)으로 계산한다 — 카드 칩·+N 과 같은 목록. 기본 'engine'(서버 엔진 목록 그대로) */
    sectorBasis?: 'engine' | 'config';
}

export function useIntelSharedDataForApp(options?: IntelAppOptions): IntelSharedData & { refresh: () => void } {
    const optionsBasis = options?.optionsBasis ?? false;
    const configBasis = options?.sectorBasis === 'config';
    const base = useIntelSharedData(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        {
            fullData: 'staggered',
            batchMode: 'price-dp',
            pricePollMs: 10000,
            fastPollMs: 45000,
            fullPollMs: 240000,
            appBasis: optionsBasis,
        }
    );

    // ── 설정 목록 기준 섹터(앱 Intel): 어느 엔진 목록에도 없는 종목(RGTI·QBTS)의 시세를 배치로 따로 받는다 ──
    //   서버 엔진 목록은 알파·웹이 쓰므로 건드리지 않는다. 시세는 배치(GEX·P/C 는 만기 범위가 달라 0) · 옵션 지표(GEX·P/C)는 아래 extraOptions(수집 Lambda DynamoDB 최신 행 — 3차에서 수집 목록에 RGTI·QBTS 추가).
    //   행이 없거나 5일을 넘으면 «없음(0)» — 앱 화면이 «—» 로 그린다.
    const [extras, setExtras] = useState<IntelQuote[]>([]);
    // ★ [3차] 엔진 목록 밖 종목(RGTI·QBTS)의 옵션 지표(GEX·P/C)는 수집 Lambda DynamoDB 최신 행(다른 종목과 같은 규칙)에서 — 5분마다(수집은 15분 간격)
    const [extraOptions, setExtraOptions] = useState<Record<string, ExtraOptions>>({});
    useEffect(() => {
        if (!configBasis) return;
        const missing = configTickersMissingFrom(ALL_INTEL_TICKERS);
        if (missing.length === 0) return;
        let alive = true;
        const load = async () => {
            const res = await safeFetch(`/api/watchlist/batch?mode=price-dp&tickers=${missing.join(',')}`);
            if (!alive || !Array.isArray(res?.results)) return;
            const next = res.results
                .map((r: any) => quoteFromBatchResult(r, true))
                .filter((q: IntelQuote | null): q is IntelQuote => q !== null && q.price > 0);
            const date = shownRegularSessionDate();
            if (next.length > 0) setExtras(next.map((q: IntelQuote) => normalizeSession(q.session) === 'REG' ? { ...q, regularPriceDate: date } : q));
        };
        const loadOptions = async () => {
            const res = await safeFetch(`/api/app/options-latest?tickers=${missing.join(',')}`);
            if (!alive || !res?.success || !res.rows || typeof res.rows !== 'object') return;
            setExtraOptions(res.rows as Record<string, ExtraOptions>);
        };
        load();
        loadOptions();
        const id = setInterval(load, 20000);
        const id2 = setInterval(loadOptions, 300000);
        return () => { alive = false; clearInterval(id); clearInterval(id2); };
    }, [configBasis]);
    const extrasWithOptions = useMemo(() => mergeExtraOptions(extras, extraOptions), [extras, extraOptions]);

    // ═══════════════════════════════════════════════════════════════════
    // [WS OVERLAY] App-only live prices (native WebView only).
    // Layers real-time WebSocket price on top of the REST/ONE-PIPE quotes by
    // routing wsPrice THROUGH computeOnePipe (untouched) — so the session split
    // (REG main vs PRE/POST badge) and after-close retention (regularCloseToday)
    // are preserved exactly. This lives in the APP wrapper only; the web Intel
    // page uses the core useIntelSharedData directly and is completely unaffected.
    // Not native / WS idle / off-market hours → returns base untouched (pure REST).
    // ═══════════════════════════════════════════════════════════════════
    const isNativeApp = typeof window !== 'undefined' && Capacitor.isNativePlatform();
    const wsTickers = useMemo(() => (isNativeApp ? ALL_INTEL_TICKERS : undefined), [isNativeApp]);
    const { prices: wsPrices } = useRealtimeData(wsTickers);

    const live = useMemo(() => {
        if (!isNativeApp || wsPrices.size === 0) return base;

        const overlay = (arr: IntelQuote[]): IntelQuote[] => {
            if (arr.length === 0) return arr;
            let changed = false;
            const next = arr.map(q => {
                const ws = wsPrices.get(q.ticker);
                let wsPrice = (ws?.price && ws.price > 0) ? ws.price : null;

                // ── [2026-08-29] STALE WS 가드 ──────────────────────────
                // Massive 차단 이후 EC2 price-ws 가 실시간 틱을 받지 못해
                // 구독 시점의 **어제 값**만 뱉는 상태가 됐다.
                //   실측: WS $228.2697(고정) vs REST $218.985 → 4% 괴리.
                // REST 기준가에서 2% 이상 벗어난 WS 값은 신뢰하지 않는다.
                // (EC2 를 Intrinio WS 로 이관하면 자연히 통과하는 가드)
                if (wsPrice != null) {
                    const ref = q.price > 0 ? q.price : q.prevClose;
                    if (ref > 0 && Math.abs(wsPrice - ref) / ref > 0.02) wsPrice = null;
                }

                if (wsPrice == null || (normalizeSession(q.session) === 'REG' && !(q.prevClose > 0))) return q;
                const pipe = computeOnePipe({
                    session: normalizeSession(q.session),
                    pollPrice: q.price,
                    pollPrevClose: q.prevClose,
                    pollExtPrice: q.extendedPrice || 0,
                    pollExtLabel: q.extendedLabel || '',
                    pollChangePct: q.changePct,
                    wsPrice,
                    regularCloseToday: q.regularCloseToday ?? null,
                });
                const nextExt = pipe.extPrice ?? q.extendedPrice;
                // [10/19] 정규장 WS 가격(실시간 체결) ÷ 전일 종가만 «잰» 등락이다 — 쟀으면 결측 표식을 끈다.
                //   PRE 는 기존 등락을 그대로 쓰고, POST·CLOSED 는 본장 종가(없으면 전일 종가로 채워진 가격)로 계산하므로 표식을 건드리지 않는다(관문 10190811)
                const sess = normalizeSession(q.session);
                const nextMissing = sess === 'REG' && q.prevClose > 0 ? setMissingField(q.missingFields, 'changePct', false) : q.missingFields;
                if (pipe.price === q.price && pipe.changePct === q.changePct && nextExt === q.extendedPrice && sameMissingFields(nextMissing, q.missingFields)) return q;
                changed = true;
                return {
                    ...q,
                    price: pipe.price,
                    changePct: pipe.changePct,
                    missingFields: nextMissing,
                    extendedPrice: nextExt,
                    extendedChangePct: pipe.extChangePct ?? q.extendedChangePct,
                    extendedLabel: pipe.extLabel || q.extendedLabel,
                    priceFlash: pipe.price > q.price ? 'up' : pipe.price < q.price ? 'down' : (q.priceFlash ?? null),
                };
            });
            return changed ? next : arr;
        };

        const m7 = overlay(base.m7);
        const physicalAI = overlay(base.physicalAI);
        const siliconCore = overlay(base.siliconCore);
        const powerMatrix = overlay(base.powerMatrix);
        const bioPulse = overlay(base.bioPulse);
        const cyberShield = overlay(base.cyberShield);
        const orbitDefense = overlay(base.orbitDefense);
        const quantumEdge = overlay(base.quantumEdge);
        const fintechPulse = overlay(base.fintechPulse);
        const cloudFortress = overlay(base.cloudFortress);

        // If no sector array actually changed, return base (same ref) so downstream memos bail.
        if (
            m7 === base.m7 && physicalAI === base.physicalAI && siliconCore === base.siliconCore &&
            powerMatrix === base.powerMatrix && bioPulse === base.bioPulse && cyberShield === base.cyberShield &&
            orbitDefense === base.orbitDefense && quantumEdge === base.quantumEdge &&
            fintechPulse === base.fintechPulse && cloudFortress === base.cloudFortress
        ) return base;

        return {
            ...base,
            m7, physicalAI, siliconCore, powerMatrix, bioPulse,
            cyberShield, orbitDefense, quantumEdge, fintechPulse, cloudFortress,
        };
    }, [base, wsPrices, isNativeApp]);

    // 최신 3원천의 병합이 끝나도 등락·점수를 못 잰 섹터만 기존 마감 API에서 읽는다.
    // 엔진 섹터로 요청해야 SNOW(앱 cloud / 엔진 quantum) 같은 이동 종목도 찾는다.
    const sessionDate = shownRegularSessionDate();
    const missingSnapshotSectors = base.loading || base.optionsLoading ? '' : Object.entries(SECTOR_ID_TO_HOOK_KEY)
        .filter(([id, key]) => live[key].some(q => isFieldMissing(q, 'changePct') || isFieldMissing(q, 'alphaScore'))
            || (configBasis && extrasWithOptions.some(q => APP_SECTOR_STOCKS[id].includes(q.ticker) && (isFieldMissing(q, 'changePct') || isFieldMissing(q, 'alphaScore')))))
        .map(([id]) => id).join(',');
    // 섹터 목록·거래일이 같아도 REG→POST/CLOSED 전환은 직전 마감 보충 여부를 바꾼다.
    // 숫자 폴링마다 재요청하지 않고, 보충 대상 종목·세션이 바뀔 때만 클로저를 갱신한다.
    const snapshotSessionSignature = [...Object.values(SECTOR_ID_TO_HOOK_KEY).flatMap(key => live[key]), ...(configBasis ? extrasWithOptions : [])]
        .filter(q => isFieldMissing(q, 'changePct'))
        .map(q => `${q.ticker}:${q.session}`).join(',');
    const [closeSnapshots, setCloseSnapshots] = useState<Record<string, { changes: ReturnType<typeof snapshotChangesFromResponse>; scores: ReturnType<typeof snapshotScoresFromResponse> }>>({});
    useEffect(() => {
        if (!missingSnapshotSectors) return;
        let alive = true;
        const load = async () => {
            const entries = await Promise.all(missingSnapshotSectors.split(',').map(async id => {
                const data = await safeFetch(`/api/intel/snapshot?sector=${id}`);
                // 재조회 실패로 같은 거래일의 정상 보충값을 버리지 않는다. 거래일이 바뀌면 표시층 보충 함수가 거른다.
                if (!data?.success || !Array.isArray(data.snapshot?.tickers)) return [];
                let changes = snapshotChangesFromResponse(data);
                const key = SECTOR_ID_TO_HOOK_KEY[id as keyof typeof SECTOR_ID_TO_HOOK_KEY];
                const missingClose = [...live[key], ...(configBasis ? extrasWithOptions.filter(q => APP_SECTOR_STOCKS[id].includes(q.ticker)) : [])]
                    .filter(q => ['PRE', 'POST', 'CLOSED'].includes(q.session) && isFieldMissing(q, 'changePct'));
                if (fillSnapshotChanges(missingClose, changes, sessionDate).some(q => isFieldMissing(q, 'changePct'))) {
                    const previousDate = prevTradingDate(sessionDate);
                    const previous = await safeFetch(`/api/intel/snapshot?sector=${id}&date=${previousDate}`);
                    if (previous?.snapshot_date === previousDate) {
                        for (const [ticker, close] of Object.entries(snapshotChangesFromResponse(previous))) {
                            if (changes[ticker]?.sourceDate !== sessionDate) changes[ticker] = close;
                        }
                    }
                }
                return [[id, { changes, scores: snapshotScoresFromResponse(data) }] as const];
            }));
            if (alive) setCloseSnapshots(prev => ({ ...prev, ...Object.fromEntries(entries.flat()) }));
        };
        load();
        const timer = setInterval(load, 60000);
        return () => { alive = false; clearInterval(timer); };
    }, [missingSnapshotSectors, sessionDate, snapshotSessionSignature, configBasis]);

    return useMemo(() => {
        const snapshots = Object.assign({}, ...Object.values(closeSnapshots).map(s => s.changes));
        const scores = Object.assign({}, ...Object.values(closeSnapshots).map(s => s.scores));
        const fill = (rows: IntelQuote[]) => fillSnapshotScores(fillSnapshotChanges(rows, snapshots, sessionDate), scores, sessionDate);
        const filled = { ...live };
        for (const key of Object.values(SECTOR_ID_TO_HOOK_KEY)) filled[key] = fill(live[key]);
        if (!configBasis) return filled;
        const rebucketed = rebucketBySectorLists<IntelQuote>({
            m7: filled.m7, physicalAI: filled.physicalAI, siliconCore: filled.siliconCore, powerMatrix: filled.powerMatrix, bioPulse: filled.bioPulse,
            cyberShield: filled.cyberShield, orbitDefense: filled.orbitDefense, quantumEdge: filled.quantumEdge, fintechPulse: filled.fintechPulse, cloudFortress: filled.cloudFortress,
        }, fill(extrasWithOptions));
        return { ...filled, ...rebucketed };
    }, [live, extrasWithOptions, configBasis, closeSnapshots, sessionDate]);
}

/**
 * Merge fast API data (prices only) into existing full data (with options).
 * Updates prices/change% while preserving alpha/options fields.
 */
function mergeFastIntoFull(full: IntelQuote[], fast: IntelQuote[], appBasis = false): IntelQuote[] {
    const fastMap = new Map(fast.map(q => [q.ticker, q]));

    return full.map(existing => {
        const updated = fastMap.get(existing.ticker);
        if (!updated) return existing;

        // [ONE-PIPE] regularCloseToday 잠금 유지 — ★ [2026-09-25] 마감 세션(POST·CLOSED)에서만
        const sess = String(updated.session || existing.session || '').toUpperCase();
        const isCloseSession = sess === 'POST' || sess === 'CLOSED';
        const existingSess = String(existing.session || '').toUpperCase();
        const regCloseToday = !isCloseSession ? null
            : (existing.regularCloseToday && existing.regularCloseToday > 0 && (existingSess === 'POST' || existingSess === 'CLOSED')
                ? existing.regularCloseToday
                : (updated.price > 0 ? updated.price : null));

        // ★ [2026-09-25] 새 응답이 유효하면(가격 있음) 시간외 칸은 그것이 정답이다 — intel/fast 가 세션·날짜로
        //   골라서 준다. 예전엔 «새 값이 없으면 옛 값»이라 어제 POST 가 오늘 프리·정규장까지 남았다.
        const fresh = updated.price > 0;
        // ★ [10/19 N2] 등락 «실제 0»(보합)을 기존 값으로 되돌리지 않는다 — 예전 `updated.changePct || existing.changePct`.
        //   새 응답이 등락을 못 쟀으면(가격 없음·missingFields) 기존 값과 그 표식을 그대로 둔다(src/lib/app/intelMissing.ts).
        const changeOk = fresh && !isFieldMissing(updated, 'changePct');
        const newRegular = fresh && normalizeSession(sess) === 'REG'
            && (normalizeSession(existingSess) !== 'REG' || updated.regularPriceDate !== existing.regularPriceDate);
        return {
            ...existing,
            price: updated.price > 0 ? updated.price : existing.price,
            changePct: changeOk ? updated.changePct : newRegular ? 0 : existing.changePct,
            missingFields: setMissingField(existing.missingFields, 'changePct', !changeOk && (newRegular || isFieldMissing(existing, 'changePct'))),
            prevClose: updated.prevClose || (newRegular ? 0 : existing.prevClose),
            regularPriceDate: fresh ? updated.regularPriceDate : existing.regularPriceDate,
            volume: updated.volume || existing.volume,
            regularCloseToday: regCloseToday,
            extendedPrice: fresh ? (updated.extendedPrice || 0) : existing.extendedPrice,
            extendedChangePct: fresh ? (updated.extendedChangePct || 0) : existing.extendedChangePct,
            extendedLabel: fresh ? (updated.extendedLabel || '') : existing.extendedLabel,
            session: (fresh && updated.session) || existing.session,   // 이은 값은 제 세션 이름표를 지킨다(어제 등락에 «정규장»을 붙이지 않는다)
            // 앱 전용 응답: GEX·P/C·감마 구도는 이 응답(DynamoDB 최신 행 한 곳)이 «정답»이다 — 새 응답이 null 이면 null(«—»)로 따른다(옛 값·다른 만기 값을 남기지 않는다)
            ...(appBasis ? {
                gex: updated.gex ?? 0,
                pcr: updated.pcr ?? 0,
                gammaRegime: gammaLabel(updated.gex),
                gammaFlipLevel: updated.gammaFlipLevel ?? null, flipDirection: updated.flipDirection ?? null,
                optionsAsOf: updated.optionsAsOf ?? null,
                pcrBasis: updated.pcrBasis ?? null,
            } : {}),
        };
    });
}

// 앱 래퍼가 «엔진 목록 밖 종목»을 배치로 받을 때 같은 변환을 쓴다(lib/app/intelQuoteFromBatch — 순수 함수, 시험 가능)
export { quoteFromBatchResult };

// Export ticker constants for components
export { M7_TICKERS, PHYSICAL_AI_TICKERS, SILICON_CORE_TICKERS, POWER_MATRIX_TICKERS, BIO_PULSE_TICKERS, CYBER_SHIELD_TICKERS, ORBIT_DEFENSE_TICKERS, QUANTUM_EDGE_TICKERS, FINTECH_PULSE_TICKERS, CLOUD_FORTRESS_TICKERS };

/**
 * Merge watchlist/batch results (alpha + options) into existing Phase 1 quotes.
 * Preserves Phase 1 prices while enriching with options/alpha data.
 */
function mergeWatchlistBatchIntoQuotes(existingQuotes: IntelQuote[], batchResults: any[], appBasis = false, date?: string): IntelQuote[] {
    const batchMap = new Map<string, any>();
    batchResults.forEach((r: any) => {
        if (r.ticker && !r.error) batchMap.set(r.ticker, r);
    });

    if (existingQuotes.length === 0) {
        return batchResults
            .map((r) => quoteFromBatchResult(r, appBasis))
            .filter((quote): quote is IntelQuote => quote !== null)
            .map(q => normalizeSession(q.session) === 'REG' ? { ...q, regularPriceDate: date } : q);
    }

    return existingQuotes.map(existing => {
        const batch = batchMap.get(existing.ticker);
        if (!batch) return existing;

        const rt = batch.realtime || {};
        const alpha = batch.alphaSnapshot || {};
        // 앱 전용: GEX·P/C·감마 구도는 앱 전용 섹터 응답(DynamoDB 최신 행 한 곳)이 정한다 — 배치(만기 범위가 다른 값)로 덮지 않는다
        const gex = appBasis ? existing.gex : pickFiniteNumber(rt.gex, existing.gex);
        // ★ [10/19 N2] 배치가 시세 스냅샷이 없어 가격·등락을 0 으로 채웠으면(realtime.missingFields) 그 0 으로 기존 시세를 덮지 않는다.
        //   배치가 못 잰 칸은 기존 값과 그 표식을 그대로 둔다(예전과 같은 «없으면 기존 값») — 잰 값은 0 이어도 쓴다.
        const rtMarked: string[] = Array.isArray(rt.missingFields) ? rt.missingFields : [];
        const priceFromBatch = rt.price > 0 && !rtMarked.includes('price');
        const regular = normalizeSession(rt.session) === 'REG';
        const newRegular = priceFromBatch && regular && (normalizeSession(existing.session) !== 'REG' || date !== existing.regularPriceDate);
        const changeFromBatch = !rtMarked.includes('changePct') && typeof rt.changePct === 'number' && Number.isFinite(rt.changePct);
        const has = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
        let missingFields = existing.missingFields;
        if (changeFromBatch || newRegular) missingFields = setMissingField(missingFields, 'changePct', !changeFromBatch);
        if (has(alpha.score)) missingFields = setMissingField(missingFields, 'alphaScore', false);
        // ★ [12/28] 빠른 배치(mode=price-dp)는 옵션을 재지 않아 순 프리미엄 0 · WHALE 50 을 싣는다(«정확히 0»은 측정값이 아니다 — watchlistBatchService).
        //   그 값이 섹터 응답의 실제 값을 덮어 정규장에도 섹터 10곳 중 9곳이 «WHALE 50» 이었다. 순 프리미엄을 잰 배치만 두 칸을 함께 바꾼다.
        const flowMeasured = has(rt.netPremium) && rt.netPremium !== 0;
        if (flowMeasured) missingFields = setMissingField(missingFields, 'netPremium', false);
        // 기존 스퀴즈가 null(빠른 응답의 «못 잼»)이면 아래 `|| 0` 이 0 을 만든다 — 그 0 은 결측으로 표시한다
        missingFields = setMissingField(missingFields, 'squeezeScore', has(rt.squeezeScore) ? false : isFieldMissing(existing, 'squeezeScore'));

        return {
            ...existing,
            missingFields,
            price: priceFromBatch ? pickFiniteNumber(rt.price, existing.price) : existing.price,
            changePct: changeFromBatch ? rt.changePct : newRegular ? 0 : existing.changePct,
            prevClose: rt.prevClose > 0 ? rt.prevClose : newRegular ? 0 : existing.prevClose,
            regularPriceDate: priceFromBatch ? (regular ? date : undefined) : existing.regularPriceDate,
            volume: pickFiniteNumber(rt.volume, existing.volume),
            regularCloseToday: pickFiniteNumber(rt.regularCloseToday, existing.regularCloseToday ?? 0) || existing.regularCloseToday,
            extendedPrice: pickFiniteNumber(rt.extendedPrice, existing.extendedPrice),
            extendedChangePct: pickFiniteNumber(rt.extendedChangePct, existing.extendedChangePct),
            extendedLabel: rt.extendedLabel || existing.extendedLabel,
            session: (priceFromBatch && rt.session) || existing.session,
            // Options data from watchlist/batch
            alphaScore: pickFiniteNumber(alpha.score, existing.alphaScore),
            grade: alpha.grade || existing.grade,
            maxPain: pickFiniteNumber(rt.maxPain, existing.maxPain),
            callWall: pickFiniteNumber(rt.callWall, existing.callWall),
            putFloor: pickFiniteNumber(rt.putFloor, existing.putFloor),
            gex,
            pcr: appBasis ? existing.pcr : pickFiniteNumber(rt.pcr, existing.pcr),
            gammaRegime: gammaLabel(gex),
            gammaFlipLevel: appBasis ? existing.gammaFlipLevel : rt.gammaFlipLevel ?? null,
            flipDirection: appBasis ? existing.flipDirection : rt.flipDirection ?? null,
            sparkline: rt.sparkline?.length > 0 ? rt.sparkline : existing.sparkline,
            netPremium: flowMeasured ? rt.netPremium : existing.netPremium,
            rsi: pickFiniteNumber(rt.rsi, existing.rsi || 0),
            rvol: pickFiniteNumber(rt.relVol ?? rt.rvol, existing.rvol || 0),
            squeezeScore: pickFiniteNumber(rt.squeezeScore, existing.squeezeScore || 0),
            ivSkew: pickFiniteNumber(rt.ivSkew, existing.ivSkew || 0),
            impliedMovePct: pickFiniteNumber(rt.impliedMovePct, existing.impliedMovePct || 0),
            // 기준·세션은 값을 준 쪽을 따른다(새 값이 없으면 기존 값의 꼬리표 유지)
            ...(Number(rt.impliedMovePct) > 0
                ? { impliedMoveBasis: rt.impliedMoveBasis ?? null, impliedMoveSession: rt.impliedMoveSession ?? null, impliedMoveAsOf: rt.impliedMoveAsOf ?? null }
                : { impliedMoveBasis: existing.impliedMoveBasis ?? null, impliedMoveSession: existing.impliedMoveSession ?? null, impliedMoveAsOf: existing.impliedMoveAsOf ?? null }),
            whaleIndex: flowMeasured ? pickFiniteNumber(rt.whaleIndex, existing.whaleIndex || 0) : existing.whaleIndex || 0,
            darkPoolPct: pickFiniteNumber(rt.darkPoolPct, existing.darkPoolPct || 0),
        };
    });
}
