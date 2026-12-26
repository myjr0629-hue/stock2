
// Server-side service - do not use "use client"

import { fetchMassive } from "@/services/massiveClient";
import { getAnalysisCacheForTickers, AnalysisCacheEntry } from "@/services/analysisCache";
import { calculateWhaleIndex } from "@/services/alphaEngine";
import { getMarketSession } from "@/services/guardian/rlsiEngine";
import { getFromCache, setInCache } from "@/services/redisClient";

// === TYPES ===
// [V14.0] Institutional Flow Score per Sector
export interface SectorInstitutionalFlow {
    avgWhale: number;        // V2 calculateWhaleIndex recalculated
    totalNetPremium: number; // Sector total NP ($)
    avgDarkPool: number | null;  // Sector avg DP% — 못 재면 null (0 이 아니다)
    avgPCR: number;          // Sector avg PCR
    totalGEX: number;        // Sector total GEX ($M)
    ifs: number;             // Institutional Flow Score (-100 ~ +100)
    tickerCount: number;     // Tickers with valid data
    divergence: 'CONFIRMED' | 'DIVERGENT' | 'NEUTRAL';
}

export interface SectorFlowRate {
    id: string;   // XLK
    name: string; // Technology
    change: number; // Average % change of constituents
    volume: number; // Total volume
    topConstituents?: { symbol: string; price: number; change: number; volume: number; whale?: number }[];
    instFlow?: SectorInstitutionalFlow;  // [V14.0] Institutional data
}

export interface FlowVector {
    sourceId: string;
    targetId: string;
    strength: number; // 0-100 scale related to volume/change
    rank: number; // 1, 2, 3
}

// [V6.0] Rotation Regime Classification
export type RotationRegime = 'RISK_ON_GROWTH' | 'RISK_OFF_DEFENSE' | 'CYCLICAL_RECOVERY' | 'BROAD_RALLY' | 'BROAD_SELLOFF' | 'MIXED';

// [V6.0] Per-Sector 5-Day Analysis
export interface SectorTrendData {
    asOf?: string;          // last actual daily bar date, retained through cached replay
    basis?: 'ETF' | 'equalWeight'; // existing historical calculation basis (no change to returns)
    changes: number[];       // 4 daily returns (day-over-day)
    cumReturn: number;       // 5-day cumulative return
    rvol: number;            // relative volume (recent vs avg)
    consistency: number;     // direction consistency 0-1
    flowScore: number;       // final weighted score
    todayChange: number;     // today's single-day change
    isBounce: boolean;       // today opposite to 5d trend
}

// [V6.0] Enhanced Rotation Intensity Score (RIS V2)
export interface RotationIntensity {
    score: number;              // 0-100 rotation intensity
    direction: 'RISK_ON' | 'RISK_OFF' | 'NEUTRAL';
    topInflow: { sector: string; flow: number }[];  // top inflow sectors
    topOutflow: { sector: string; flow: number }[]; // top outflow sectors
    breadth: number;            // % of rising sectors
    conviction: 'HIGH' | 'MEDIUM' | 'LOW';
    // V6.0 Enhanced fields
    regime: RotationRegime;
    fiveDayData?: Record<string, SectorTrendData>;
    noiseFlags?: string[];      // sectors with <60% consistency
    bounceWarnings?: string[];  // sectors where today contradicts 5d trend
    /**
     * [V7.0] score 를 어떻게 냈는지. 'percentile' 이면 «최근 N개 5일창» 분포
     * 대비 백분위(= 100 은 「최근 중 가장 강한 로테이션」이라는 뜻),
     * 'uncalibrated' 면 이력이 모자라 옛 선형식으로 낸 값이다.
     */
    scoreBasis?: 'percentile' | 'uncalibrated';
    /** 원시 강도(상위3 유입 + 상위3 유출의 절대합). 화면 문구에 쓸 수 있다. */
    rawSpread?: number;
    /** 백분위를 낼 때 쓴 과거 창 개수 */
    sampleWindows?: number;
}

// [V6.0] Sector Group Classification
const GROWTH_SECTORS = ['XLK', 'XLY', 'XLC'];         // Tech, Consumer Disc, Comm
const DEFENSIVE_SECTORS = ['XLU', 'XLP', 'XLRE'];      // Utilities, Staples, Real Estate
const CYCLICAL_SECTORS = ['XLI', 'XLB', 'XLE', 'XLF']; // Industrials, Materials, Energy, Financials
const HEALTHCARE_SECTORS = ['XLV'];                     // Healthcare (neutral)

// Legacy aliases for backward compat
const RISK_ON_SECTORS = GROWTH_SECTORS;
const RISK_OFF_SECTORS = DEFENSIVE_SECTORS;

// [V6.0] 5-Day Sector Cache
interface FiveDayCache {
    data: Record<string, { closes: number[]; volumes: number[]; dates: string[] }>;
    fetchedAt: number;
}
let _fiveDayCache: FiveDayCache | null = null;
const FIVE_DAY_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// [LAST SESSION CHANGE] While no session is live (weekend/holiday/overnight),
// the snapshot's prevDay IS the last session, so change-vs-prevClose computes
// to ~0% for every ticker ("자료가 없나?" UX). Reconstruct the last completed
// session's true day-over-day change from two grouped daily bars instead.
interface LastSessionChanges {
    d1: string;                       // last trading date
    d0: string;                       // trading date before it
    changes: Record<string, number>;  // ticker -> d1 close-over-d0 close %
}
let _lastChgCache: { data: LastSessionChanges; fetchedAt: number } | null = null;
const LAST_CHG_MEM_TTL = 10 * 60 * 1000;

async function fetchLastSessionChanges(
    dates: string[],
    neededTickers: Set<string>
): Promise<LastSessionChanges | null> {
    if (dates.length < 2) return null;
    const d1 = dates[dates.length - 1];
    const d0 = dates[dates.length - 2];

    if (_lastChgCache && _lastChgCache.data.d1 === d1 && (Date.now() - _lastChgCache.fetchedAt < LAST_CHG_MEM_TTL)) {
        return _lastChgCache.data;
    }

    const redisKey = `guardian:lastchg:${d1}`;
    try {
        const cached = await getFromCache<LastSessionChanges>(redisKey);
        if (cached && cached.d1 === d1 && Object.keys(cached.changes).length > 0) {
            _lastChgCache = { data: cached, fetchedAt: Date.now() };
            return cached;
        }
    } catch { /* fall through to fetch */ }

    try {
        const [g1, g0] = await Promise.all([
            fetchMassive(`/v2/aggs/grouped/locale/us/market/stocks/${d1}`, { adjusted: 'true' }),
            fetchMassive(`/v2/aggs/grouped/locale/us/market/stocks/${d0}`, { adjusted: 'true' })
        ]);
        const prevCloses = new Map<string, number>();
        for (const r of (g0?.results || [])) {
            if (neededTickers.has(r.T) && r.c > 0) prevCloses.set(r.T, r.c);
        }
        const changes: Record<string, number> = {};
        for (const r of (g1?.results || [])) {
            const pc = prevCloses.get(r.T);
            if (neededTickers.has(r.T) && pc && r.c > 0) {
                changes[r.T] = ((r.c - pc) / pc) * 100;
            }
        }
        if (Object.keys(changes).length === 0) return null;

        const data: LastSessionChanges = { d1, d0, changes };
        _lastChgCache = { data, fetchedAt: Date.now() };
        try { await setInCache(redisKey, data, 6 * 60 * 60); } catch { /* non-critical */ }
        console.log(`[SectorEngine] Last-session changes reconstructed: ${d1} vs ${d0} (${Object.keys(changes).length} tickers)`);
        return data;
    } catch (e: any) {
        console.warn(`[SectorEngine] Last-session change fetch failed: ${e.message}`);
        return null;
    }
}

/**
 * [V6.0] Fetch 5-day historical data for all sector ETFs
 * Uses Polygon /v2/aggs API. Cached for 5 minutes.
 * Synthetic sectors (e.g. AI_PWR) use constituent-level averaging.
 */

// Known real ETF tickers — synthetic sectors like AI_PWR are NOT in Polygon
/** [V7.0] 보관할 일봉 수. 5일 창 × (이 값 - 4) 개의 과거 표본이 나온다. */
const SECTOR_HISTORY_BARS = 30;
/** 백분위로 보정하려면 최소 이만큼의 과거 창이 있어야 한다. */
const MIN_ROTATION_WINDOWS = 12;

// ★2026-12-27 SMH·HACK·ICLN 도 실제로 거래되는 ETF 다. 이 목록에 빠져 5일 표를 «구성 종목 종가 평균»으로 만들었고,
//   그 마지막 값이 AI 글에 «SMH» 등락으로 들어가 같은 화면의 실제 ETF 등락(흐름 지도·자금 지도)과 어긋났다.
//   자체 묶음은 AI_PWR·SAFE_HAVEN 둘뿐이다.
const REAL_ETF_SECTORS = new Set(['XLK', 'XLC', 'XLY', 'XLE', 'XLF', 'XLV', 'XLI', 'XLB', 'XLP', 'XLRE', 'XLU', 'SMH', 'HACK', 'ICLN']);

async function fetch5DaySectorData(): Promise<Record<string, { closes: number[]; volumes: number[]; dates: string[] }>> {
    // Check cache
    if (_fiveDayCache && (Date.now() - _fiveDayCache.fetchedAt < FIVE_DAY_CACHE_TTL)) {
        return _fiveDayCache.data;
    }

    const sectorEtfs = Object.keys(SECTOR_MAP);
    const end = new Date();
    const start = new Date();
    // [V7.0] 예전엔 12일만 받아 5거래일만 남겼다. 그러면 「오늘 로테이션이
    //        평소보다 강한가」를 물어볼 «비교 대상»이 없어서, 강도를 임의의
    //        상수(×8)로 눌러 담을 수밖에 없었고 그 결과 항상 100 에 붙었다.
    //        이제 ~30거래일을 받아 5일 창을 26개 만들고 백분위로 잰다.
    start.setDate(start.getDate() - 50);
    const from = start.toISOString().split('T')[0];
    const to = end.toISOString().split('T')[0];

    const result: Record<string, { closes: number[]; volumes: number[]; dates: string[] }> = {};

    console.log(`[SectorEngine V6.0] Fetching 5-day series for ${sectorEtfs.length} sectors...`);

    // Helper: fetch single ticker's 5-day bars
    async function fetchBars(ticker: string): Promise<{ closes: number[]; volumes: number[]; dates: string[] } | null> {
        try {
            const data = await fetchMassive(
                `/v2/aggs/ticker/${ticker}/range/1/day/${from}/${to}`,
                { adjusted: 'true', sort: 'asc', limit: '60' }
            );
            const bars = (data.results || []).slice(-SECTOR_HISTORY_BARS);
            if (bars.length >= 2) {
                return {
                    closes: bars.map((b: any) => b.c),
                    volumes: bars.map((b: any) => b.v),
                    dates: bars.map((b: any) => new Date(b.t).toISOString().split('T')[0])
                };
            }
        } catch (e: any) {
            console.warn(`[SectorEngine V6.0] Failed to fetch 5d for ${ticker}: ${e.message}`);
        }
        return null;
    }

    // Fetch all sectors in parallel
    const promises = sectorEtfs.map(async (sectorId) => {
        if (REAL_ETF_SECTORS.has(sectorId)) {
            // Standard ETF — fetch directly
            const bars = await fetchBars(sectorId);
            if (bars) result[sectorId] = bars;
        } else {
            // Synthetic sector (e.g. AI_PWR) — average constituent bars
            const tickers = SECTOR_MAP[sectorId].tickers;
            const constituentBars = await Promise.all(tickers.map(t => fetchBars(t)));
            const validBars = constituentBars.filter((b): b is NonNullable<typeof b> => b !== null && b.closes.length >= 2);

            if (validBars.length >= 2) {
                // Find minimum bar count for alignment
                const minLen = Math.min(...validBars.map(b => b.closes.length));
                const avgCloses: number[] = [];
                const sumVolumes: number[] = [];

                for (let i = 0; i < minLen; i++) {
                    avgCloses.push(validBars.reduce((s, b) => s + b.closes[b.closes.length - minLen + i], 0) / validBars.length);
                    sumVolumes.push(validBars.reduce((s, b) => s + b.volumes[b.volumes.length - minLen + i], 0));
                }

                result[sectorId] = {
                    closes: avgCloses,
                    volumes: sumVolumes,
                    dates: validBars[0].dates.slice(-minLen)
                };
                console.log(`[SectorEngine V6.0] Synthetic sector ${sectorId}: synthesized from ${validBars.length}/${tickers.length} constituents`);
            } else {
                console.warn(`[SectorEngine V6.0] Synthetic sector ${sectorId}: insufficient data (${validBars.length} bars)`);
            }
        }
    });

    await Promise.all(promises);

    console.log(`[SectorEngine V6.0] 5-day series fetched for ${Object.keys(result).length} sectors`);

    // Cache result
    _fiveDayCache = { data: result, fetchedAt: Date.now() };
    return result;
}

/** [V7.0] 로테이션 강도의 원자재: 상위 3개 유입 + 상위 3개 유출의 절대합 */
const ROTATION_WINDOW = 5;
function rotationSpread(scores: number[]): number {
    const sorted = [...scores].sort((a, b) => b - a);
    const inflow = sorted.filter(v => v > 0).slice(0, 3);
    const outflow = sorted.filter(v => v < 0).sort((a, b) => a - b).slice(0, 3);
    return [...inflow, ...outflow].reduce((sum, v) => sum + Math.abs(v), 0);
}

/**
 * [V6.0] Calculate per-sector trend data from 5-day series
 */
/**
 * [V7.0] 창(window) 을 명시적으로 받는다.
 *   기존엔 시리즈 «전체»로 계산했기 때문에, 이력을 길게 받아 오면 5일 지표가
 *   조용히 30일 지표로 바뀌어 버린다. endIdx 를 주면 그 날로 끝나는 5거래일
 *   창을 계산하므로, 같은 함수로 «과거 창»도 똑같이 잴 수 있다.
 */
function analyzeSectorTrend(
    ticker: string,
    series: { closes: number[]; volumes: number[] },
    todayChange: number,
    endIdx?: number,
    windowLen: number = 5
): SectorTrendData {
    const e = endIdx == null ? series.closes.length - 1 : endIdx;
    const start = Math.max(0, e - windowLen + 1);
    const closes = series.closes.slice(start, e + 1);
    const volumes = series.volumes.slice(start, e + 1);

    // Calculate daily changes
    const changes: number[] = [];
    for (let i = 1; i < closes.length; i++) {
        changes.push(+((closes[i] - closes[i - 1]) / closes[i - 1] * 100).toFixed(3));
    }

    // Cumulative return over the period
    const cumReturn = changes.length > 0 ? changes.reduce((a, b) => a + b, 0) : 0;

    // Consistency: what fraction of days move in the dominant direction
    const positives = changes.filter(c => c > 0).length;
    const negatives = changes.filter(c => c < 0).length;
    const consistency = changes.length > 0
        ? Math.max(positives, negatives) / changes.length
        : 0.5;

    // RVOL: recent 2-day avg volume vs overall avg volume
    const avgVol = volumes.reduce((a, b) => a + b, 0) / volumes.length;
    const recentVol = volumes.length >= 2
        ? (volumes[volumes.length - 1] + volumes[volumes.length - 2]) / 2
        : volumes[volumes.length - 1] || avgVol;
    const rvol = avgVol > 0 ? +(recentVol / avgVol).toFixed(2) : 1;

    // Flow Score: cumReturn * RVOL(capped) * consistency
    const cappedRvol = Math.min(rvol, 3.0);
    const flowScore = +(cumReturn * cappedRvol * consistency).toFixed(3);

    // Bounce detection: today's direction contradicts 5-day trend
    const isBounce = (todayChange > 0.3 && cumReturn < -1) || (todayChange < -0.3 && cumReturn > 1);

    return {
        changes,
        cumReturn: +cumReturn.toFixed(3),
        rvol,
        consistency: +consistency.toFixed(2),
        flowScore,
        todayChange: +todayChange.toFixed(3),
        isBounce
    };
}

/**
 * [V6.0] Determine rotation regime from sector group flows
 */
function classifyRegime(
    fiveDayData: Record<string, SectorTrendData>,
    flows: SectorFlowRate[]
): RotationRegime {
    // Calculate group-level 5-day cumulative returns
    const groupReturn = (tickers: string[]) => {
        const items = tickers.filter(t => fiveDayData[t]).map(t => fiveDayData[t].cumReturn);
        return items.length > 0 ? items.reduce((a, b) => a + b, 0) / items.length : 0;
    };

    const growthRet = groupReturn(GROWTH_SECTORS);
    const defenseRet = groupReturn(DEFENSIVE_SECTORS);
    const cyclicalRet = groupReturn(CYCLICAL_SECTORS);

    // Broad market check: if 80%+ of sectors move same direction
    const risingSectors = flows.filter(s => s.change > 0).length;
    const fallingRatio = flows.length > 0 ? (flows.length - risingSectors) / flows.length : 0;
    const risingRatio = flows.length > 0 ? risingSectors / flows.length : 0;

    if (risingRatio >= 0.8) return 'BROAD_RALLY';
    if (fallingRatio >= 0.8) return 'BROAD_SELLOFF';

    // Directional regime
    const growthVsDefense = growthRet - defenseRet;
    const cyclicalVsGrowth = cyclicalRet - growthRet;

    if (growthVsDefense > 1.5 && growthRet > 0.5) return 'RISK_ON_GROWTH';
    if (growthVsDefense < -1.5 && defenseRet > 0.5) return 'RISK_OFF_DEFENSE';
    if (cyclicalVsGrowth > 1.5 && cyclicalRet > 0.5) return 'CYCLICAL_RECOVERY';

    return 'MIXED';
}

/**
 * [V6.0] Enhanced Rotation Intensity Calculation with 5-day trend analysis
 */
export function calculateRotationIntensityV2(
    flows: SectorFlowRate[],
    fiveDaySeriesData: Record<string, { closes: number[]; volumes: number[]; dates?: string[] }>
): RotationIntensity {
    const defaultResult: RotationIntensity = {
        score: 50, direction: 'NEUTRAL', topInflow: [], topOutflow: [],
        breadth: 50, conviction: 'LOW', regime: 'MIXED'
    };

    if (!flows || flows.length === 0) return defaultResult;

    // 1. Build per-sector trend analysis
    const fiveDayData: Record<string, SectorTrendData> = {};
    const hasFiveDayData = Object.keys(fiveDaySeriesData).length > 0;

    for (const sector of flows) {
        const series = fiveDaySeriesData[sector.id];
        if (series && series.closes.length >= 2) {
            fiveDayData[sector.id] = analyzeSectorTrend(sector.id, series, sector.change);
            fiveDayData[sector.id].asOf = series.dates?.[series.dates.length - 1];
            fiveDayData[sector.id].basis = REAL_ETF_SECTORS.has(sector.id) ? 'ETF' : 'equalWeight';
        }
    }

    // 2. Score using 5-day flowScore if available, fall back to 1-day change
    const scoredSectors = flows.map(s => {
        const trend = fiveDayData[s.id];
        return {
            id: s.id,
            name: s.name,
            score: trend ? trend.flowScore : s.change,
            todayChange: s.change,
            cumReturn: trend?.cumReturn ?? s.change,
            consistency: trend?.consistency ?? 0.5,
            rvol: trend?.rvol ?? 1,
            isBounce: trend?.isBounce ?? false
        };
    }).sort((a, b) => b.score - a.score);

    const inflows = scoredSectors.filter(s => s.score > 0);
    const outflows = scoredSectors.filter(s => s.score < 0).sort((a, b) => a.score - b.score);

    // ══════════════════════════════════════════════════════════════════
    // 3. Rotation Score — [V7.0] 상수 배율 대신 «자기 이력 대비 백분위»
    //
    //   ★ 옛 코드: `Math.min(100, rawScore * 8)`
    //     rawScore 는 상위 3개 유입 + 상위 3개 유출의 «합»이라 12.5 만 넘으면
    //     100 에 붙는다. 2026-08-30 실측 rawScore = 15.75 → 126 → 100.
    //     즉 이 카드는 대부분의 날 100 을 표시하고 있었다. 만점에 붙은 지표는
    //     아무것도 말해 주지 않는다 — 하물며 «보상형 광고를 봐야 보이는» 자리다.
    //     (배율 8 은 주석의 설명 「/20*100」과도 맞지 않는다.)
    //
    //   새 방식: 같은 rawScore 를 최근 ~26개의 5거래일 창에 대해서도 계산하고,
    //     오늘 값이 그 분포의 몇 번째인지를 점수로 쓴다.
    //     → 포화가 없고, 100 은 「최근 중 가장 강한 로테이션」이라는 실제 의미다.
    //     → 시장이 조용한 국면에선 자연히 낮게 나온다(예전엔 그때도 100이었다).
    //   이력이 모자라면 옛 식으로 물러서되 scoreBasis 로 그 사실을 밝힌다.
    // ══════════════════════════════════════════════════════════════════
    const rawScore = rotationSpread(scoredSectors.map(x => x.score));

    const historicalSpreads: number[] = [];
    if (hasFiveDayData) {
        const lens = flows
            .map(f => fiveDaySeriesData[f.id]?.closes.length ?? 0)
            .filter(l => l >= ROTATION_WINDOW + 1);
        const maxLen = lens.length ? Math.min(...lens) : 0;
        // 오늘 창(마지막 인덱스)은 제외 — 자기 자신과 비교하지 않는다
        for (let end = maxLen - 2; end >= ROTATION_WINDOW - 1; end--) {
            const scores: number[] = [];
            for (const f of flows) {
                const series = fiveDaySeriesData[f.id];
                if (!series || series.closes.length <= end) continue;
                scores.push(analyzeSectorTrend(f.id, series, 0, end, ROTATION_WINDOW).flowScore);
            }
            if (scores.length >= Math.ceil(flows.length * 0.6)) {
                historicalSpreads.push(rotationSpread(scores));
            }
        }
    }

    let score: number;
    let scoreBasis: 'percentile' | 'uncalibrated';
    if (historicalSpreads.length >= MIN_ROTATION_WINDOWS) {
        const below = historicalSpreads.filter(h => h <= rawScore).length;
        score = Math.round((below / historicalSpreads.length) * 100);
        scoreBasis = 'percentile';
    } else {
        score = Math.min(100, hasFiveDayData ? rawScore * 8 : rawScore * 10);
        scoreBasis = 'uncalibrated';
    }

    // 4. Direction from 5-day group flows
    const groupFlowScore = (tickers: string[]) =>
        scoredSectors.filter(s => tickers.includes(s.id)).reduce((sum, s) => sum + s.score, 0);

    const riskOnFlow = groupFlowScore(GROWTH_SECTORS);
    const riskOffFlow = groupFlowScore(DEFENSIVE_SECTORS);

    let direction: 'RISK_ON' | 'RISK_OFF' | 'NEUTRAL' = 'NEUTRAL';
    if (riskOnFlow > riskOffFlow + 0.5) direction = 'RISK_ON';
    else if (riskOffFlow > riskOnFlow + 0.5) direction = 'RISK_OFF';

    // 5. Breadth (% of sectors with positive 5d flowScore)
    const breadth = flows.length > 0
        ? (inflows.length / flows.length) * 100
        : 50;

    // 6. Conviction: based on score AND consistency of top movers
    const topConsistency = [...inflows.slice(0, 3), ...outflows.slice(0, 3)]
        .map(s => s.consistency)
        .filter(c => c > 0);
    const avgConsistency = topConsistency.length > 0
        ? topConsistency.reduce((a, b) => a + b, 0) / topConsistency.length
        : 0.5;

    let conviction: 'HIGH' | 'MEDIUM' | 'LOW';
    if (score >= 60 && avgConsistency >= 0.7) conviction = 'HIGH';
    else if (score >= 35 && avgConsistency >= 0.5) conviction = 'MEDIUM';
    else conviction = 'LOW';

    // 7. Regime classification
    const regime = hasFiveDayData ? classifyRegime(fiveDayData, flows) : 'MIXED';

    // 8. Noise and bounce detection
    const noiseFlags = Object.entries(fiveDayData)
        .filter(([, d]) => d.consistency < 0.6)
        .map(([ticker]) => ticker);

    const bounceWarnings = Object.entries(fiveDayData)
        .filter(([, d]) => d.isBounce)
        .map(([ticker, d]) => `${ticker}: today ${d.todayChange > 0 ? '+' : ''}${d.todayChange}% but 5d ${d.cumReturn > 0 ? '+' : ''}${d.cumReturn}%`);

    console.log(`[RIS V7.0] Score: ${score} (${scoreBasis}, raw=${rawScore.toFixed(2)}, windows=${historicalSpreads.length}), Direction: ${direction}, Regime: ${regime}, Breadth: ${breadth.toFixed(0)}%, Conviction: ${conviction}`);
    if (noiseFlags.length > 0) console.log(`[RIS V6.0] Noise flags: ${noiseFlags.join(', ')}`);
    if (bounceWarnings.length > 0) console.log(`[RIS V6.0] Bounce warnings: ${bounceWarnings.join(' | ')}`);

    return {
        score: Number(score.toFixed(1)),
        direction,
        topInflow: inflows.slice(0, 3).map(s => ({ sector: s.name, flow: Number(s.score.toFixed(2)) })),
        topOutflow: outflows.slice(0, 3).map(s => ({ sector: s.name, flow: Number(s.score.toFixed(2)) })),
        breadth: Number(breadth.toFixed(1)),
        conviction,
        regime,
        fiveDayData: hasFiveDayData ? fiveDayData : undefined,
        noiseFlags: noiseFlags.length > 0 ? noiseFlags : undefined,
        bounceWarnings: bounceWarnings.length > 0 ? bounceWarnings : undefined,
        scoreBasis,
        rawSpread: Number(rawScore.toFixed(2)),
        sampleWindows: historicalSpreads.length
    };
}

// [V5.0] Calculate Rotation Intensity from Sector Flows
export function calculateRotationIntensity(flows: SectorFlowRate[]): RotationIntensity {
    if (!flows || flows.length === 0) {
        return {
            score: 50,
            direction: 'NEUTRAL',
            topInflow: [],
            topOutflow: [],
            breadth: 50,
            conviction: 'LOW',
            regime: 'MIXED'
        };
    }

    // 1. Sort by change
    const sorted = [...flows].sort((a, b) => b.change - a.change);

    // 2. Separate inflows and outflows
    const inflows = sorted.filter(s => s.change > 0);
    const outflows = sorted.filter(s => s.change < 0).sort((a, b) => a.change - b.change);

    // 3. Calculate intensity score
    // True rotation = both strong inflows AND outflows
    const topInflowSum = inflows.slice(0, 3).reduce((sum, s) => sum + Math.abs(s.change), 0);
    const topOutflowSum = outflows.slice(0, 3).reduce((sum, s) => sum + Math.abs(s.change), 0);

    // Score: Higher when both are active (genuine rotation)
    const score = Math.min(100, (topInflowSum + topOutflowSum) * 10);

    // 4. Determine direction (Risk-On vs Risk-Off)
    const riskOnFlow = flows
        .filter(s => RISK_ON_SECTORS.includes(s.id))
        .reduce((sum, s) => sum + s.change, 0);
    const riskOffFlow = flows
        .filter(s => RISK_OFF_SECTORS.includes(s.id))
        .reduce((sum, s) => sum + s.change, 0);

    let direction: 'RISK_ON' | 'RISK_OFF' | 'NEUTRAL' = 'NEUTRAL';
    if (riskOnFlow > riskOffFlow + 0.5) direction = 'RISK_ON';
    else if (riskOffFlow > riskOnFlow + 0.5) direction = 'RISK_OFF';

    // 5. Breadth (% of sectors rising)
    const breadth = flows.length > 0
        ? (inflows.length / flows.length) * 100
        : 50;

    // 6. Conviction level
    const conviction: 'HIGH' | 'MEDIUM' | 'LOW' =
        score >= 70 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';

    console.log(`[RIS V5.0] Score: ${score.toFixed(1)}, Direction: ${direction}, Breadth: ${breadth.toFixed(0)}%, Conviction: ${conviction}`);

    return {
        score: Number(score.toFixed(1)),
        direction,
        topInflow: inflows.slice(0, 3).map(s => ({ sector: s.name, flow: Number(s.change.toFixed(2)) })),
        topOutflow: outflows.slice(0, 3).map(s => ({ sector: s.name, flow: Number(s.change.toFixed(2)) })),
        breadth: Number(breadth.toFixed(1)),
        conviction,
        regime: 'MIXED'
    };
}

export interface GuardianVerdict {
    title: string;
    description: string;
    sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    realityInsight?: string; // New Dual Stream
    gammaInsight?: string;
    /** ★2026-10-04 AI 글의 자리표 원본·생성 때 화면 숫자 — 출구가 그 응답의 화면 값으로 다시 채운다(lib/ai/guardianNumbers) */
    num?: {
        tpl?: Partial<Record<'description' | 'realityInsight' | 'gammaInsight', string>>;
        basis?: Partial<Record<'description' | 'realityInsight' | 'gammaInsight', import('@/lib/ai/guardianGammaBasis').GNums | null>>;
        /** Tactical 생성 당시 재료 스냅샷(관문 10311057 ② — intelligenceNode.VerdictNumbers.drivers) */
        drivers?: Partial<Record<'description' | 'realityInsight' | 'gammaInsight', string>>;
    };
}

// === CONSTANTS ===
import { SECTOR_MAP } from "@/services/universePolicy";


// === ENGINE ===
// === CACHE TYPES ===
interface SectorBaseline {
    ticker: string;
    avgChange: number; // For Persistence check (simple proxy) or just keep history if needed?
    avgVolume: number; // 20-day Average Volume for RVOL
    updatedAt: number;
}

// Module-level Cache (Singleton in Server Memory)
// Map<Ticker, Baseline>
const _baselineCache = new Map<string, SectorBaseline>();
const BASELINE_TTL = 24 * 60 * 60 * 1000; // 24 Hours

export class SectorEngine {

    /**
     * Fetch Historical Data for Sector Tickers and Calculate Institutional Flow
     * Institutional Grade Upgrade: RVOL, Breadth, Persistence
     * *Optimized with Server-Side Caching*
     */
    static async getSectorFlows(): Promise<{
        flows: SectorFlowRate[];
        vectors: FlowVector[];
        source: string;
        target: string;
        sourceId: string | null;
        targetId: string | null;
        rotationIntensity: RotationIntensity; // [V5.0] Added
    }> {
        try {
            console.log(`[SectorEngine V14.0] Starting Institutional Flow Analysis...`);

            // 1. Fetch 5-day series data in parallel with snapshot
            const fiveDayPromise = fetch5DaySectorData();

            // [V14.0] Fetch institutional data from cache:analysis (MGET single round-trip)
            const allSectorTickers = Object.values(SECTOR_MAP).flatMap(s => s.tickers);
            const uniqueAnalysisTickers = [...new Set(allSectorTickers)];
            const instPromise = getAnalysisCacheForTickers(uniqueAnalysisTickers)
                .catch(e => {
                    console.warn(`[SectorEngine V14.0] cache:analysis MGET failed:`, e?.message);
                    return {} as Record<string, AnalysisCacheEntry>;
                });

            // 2. Fetch Real-time Snapshot
            const allTickers: string[] = [];
            // Add Sector ETFs themselves (XLK, XLE...)
            const sectorEtfs = Object.keys(SECTOR_MAP);
            allTickers.push(...sectorEtfs);
            // Add Constituents
            Object.values(SECTOR_MAP).forEach(s => allTickers.push(...s.tickers));

            // Deduplicate just in case
            const uniqueTickers = Array.from(new Set(allTickers));
            const tickerString = uniqueTickers.join(',');

            let currentSnapshot: any[] = [];

            try {
                console.log(`[SectorEngine] Fetching Real-time Snapshot for ${uniqueTickers.length} tickers...`);
                // Use Snapshot API for Real-Time Price
                const res = await fetchMassive(`/v2/snapshot/locale/us/markets/stocks/tickers?tickers=${tickerString}`, {});

                if (res.tickers && res.tickers.length > 0) {
                    // Normalize Snapshot Data to fit existing logic
                    // INTRADAY PRIORITY: day.c (Regular Session) > lastTrade.p (Ext fallback) > prevDay.c
                    currentSnapshot = res.tickers.map((t: any) => {
                        // Standard Session Price: Use 'day.c' (Rolling 24h/Day Close)
                        const currentPrice = t.day?.c || t.lastTrade?.p || t.prevDay?.c || 0;
                        const openPrice = t.day?.o || t.prevDay?.c || 0;
                        const prevClose = t.prevDay?.c || t.day?.o || 0;
                        const volume = t.day?.v || 0;

                        return {
                            T: t.ticker,
                            c: currentPrice,
                            o: openPrice,
                            pc: prevClose,
                            v: volume,
                            hasDay: !!(t.day?.c && t.day?.v)
                        };
                    });
                    console.log(`[SectorEngine] Snapshot Success: ${currentSnapshot.length} items (using day.c + prevDay.c)`);
                } else {
                    console.warn("[SectorEngine] Snapshot returned no tickers.");
                }

            } catch (e: any) {
                console.error(`[SectorEngine] Snapshot Failed: ${e.message}`);
            }

            // Fallback: If map is empty (Market Closed or API Error), try yesterday's grouped
            if (currentSnapshot.length === 0) {
                console.error("[SectorEngine] CRITICAL: No snapshot data found via Snapshot API.");
            }

            console.log(`[SectorEngine] Final Snapshot Size: ${currentSnapshot.length}`);

            if (!currentSnapshot || currentSnapshot.length === 0) {
                return { flows: [], vectors: [], source: "N/A", target: "N/A", sourceId: null, targetId: null, rotationIntensity: { score: 50, direction: 'NEUTRAL', topInflow: [], topOutflow: [], breadth: 50, conviction: 'LOW', regime: 'MIXED' } };
            }

            // [LAST SESSION CHANGE] While no session is live (weekend/holiday/overnight)
            // every change-vs-prevClose collapses to ~0%. Keep showing the last
            // completed session's real changes instead. PRE is excluded: premarket
            // moves vs prev close are live data and must stay untouched.
            const session = getMarketSession();
            const dayDataCount = currentSnapshot.filter((s: any) => s.hasDay).length;
            const staleRegime = session === 'CLOSED' || (session !== 'PRE' && dayDataCount === 0);
            let lastChg: Record<string, number> = {};
            if (staleRegime) {
                const fiveDayForDates = await fiveDayPromise;
                const ref = fiveDayForDates['XLK'] || Object.values(fiveDayForDates).find(v => v.dates.length >= 2);
                const ls = ref ? await fetchLastSessionChanges(ref.dates, new Set(uniqueTickers)) : null;
                if (ls) lastChg = ls.changes;
                console.log(`[SectorEngine] Stale regime (session=${session}, dayBars=${dayDataCount}) — last-session changes ${Object.keys(lastChg).length > 0 ? `applied (${Object.keys(lastChg).length})` : 'unavailable, keeping snapshot calc'}`);
            }

            // 3. Process Per Sector
            const sectorScores: SectorFlowRate[] = [];
            console.log("[Debug] SECTOR_MAP Keys:", Object.keys(SECTOR_MAP));

            for (const [sectorId, info] of Object.entries(SECTOR_MAP)) {

                // Get Sector ETF Data Directly (e.g. XLK)
                const sectorEtfData = currentSnapshot.find((r: any) => r.T === sectorId);
                let sectorChange = 0;
                let sectorVolume = 0;

                if (staleRegime && lastChg[sectorId] != null) {
                    // Last completed session's real ETF change
                    sectorChange = lastChg[sectorId];
                    if (sectorEtfData) sectorVolume = sectorEtfData.v;
                } else if (sectorEtfData && sectorEtfData.pc > 0) {
                    // Use actual ETF change
                    sectorChange = ((sectorEtfData.c - sectorEtfData.pc) / sectorEtfData.pc) * 100;
                    sectorVolume = sectorEtfData.v;
                }

                // ... Constituent Processing (Keep for topConstituents & Breadth calculation if needed) ...
                // actually we don't need weighted average anymore for the main score if we use the ETF.
                // But we still need top constituents.

                const constituents = info.tickers.map(t => {
                    const s = currentSnapshot.find((r: any) => r.T === t);
                    if (!s || s.pc === 0) return null;
                    return {
                        symbol: t,
                        price: s.c,
                        change: (staleRegime && lastChg[t] != null) ? lastChg[t] : ((s.c - s.pc) / s.pc) * 100,
                        volume: s.v
                    };
                }).filter((item): item is { symbol: string; price: number; change: number; volume: number } => item !== null)
                    .sort((a, b) => b.volume - a.volume) // Sort by Volume
                    .slice(0, 5); // Top 5

                // If ETF data missing (synthetic sectors), fallback to average of constituents
                // (in stale regime the constituent changes are already last-session values)
                if (!sectorEtfData && !(staleRegime && lastChg[sectorId] != null) && constituents.length > 0) {
                    sectorChange = constituents.reduce((acc, c) => acc + c.change, 0) / constituents.length;
                    sectorVolume = constituents.reduce((acc, c) => acc + c.volume, 0); // sum constituent volumes
                }

                sectorScores.push({
                    id: sectorId,
                    name: info.name,
                    change: sectorChange, // Use ETF Change
                    volume: sectorVolume, // Use ETF Volume
                    topConstituents: constituents
                });
            }

            // [V14.0] Institutional Flow Score (IFS) calculation per sector
            const acMap = await instPromise;
            const acMapSize = Object.keys(acMap).length;
            console.log(`[SectorEngine V14.0] cache:analysis loaded: ${acMapSize} tickers`);

            const ifsClamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
            const safeAvg = (nums: number[]) => nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
            const safeSum = (nums: number[]) => nums.reduce((a, b) => a + b, 0);

            for (const sector of sectorScores) {
                const sectorInfo = SECTOR_MAP[sector.id];
                if (!sectorInfo) continue;

                const sectorAcEntries: AnalysisCacheEntry[] = [];
                for (const t of sectorInfo.tickers) {
                    const ac = acMap[t.toUpperCase()];
                    if (ac) sectorAcEntries.push(ac);
                }

                if (sectorAcEntries.length === 0) continue;

                // Recalculate V2 WhaleIndex per ticker, then average
                const whaleScores = sectorAcEntries.map(a =>
                    calculateWhaleIndex(a.gex, a.darkPoolPct, null, a.netPremium)
                );
                const avgWhale = safeAvg(whaleScores);
                const totalNP = safeSum(sectorAcEntries.map(a => a.netPremium || 0));
                const avgDP = safeAvg(sectorAcEntries.map(a => a.darkPoolPct || 0));
                const avgPCR = safeAvg(sectorAcEntries.filter(a => a.pcr != null && a.pcr > 0).map(a => a.pcr!));
                const totalGEX = safeSum(sectorAcEntries.map(a => a.gexM || 0));

                // IFS composite: whale direction (40%) + net premium (30%) + dark pool (20%) + PCR (10%)
                //
                // ★ [2026-08-29] 다크풀 항이 전 섹터를 조용히 −12점씩 끌어내리고 있었다.
                //   `dpScore = (avgDP - 30) * 2` 는 30% 를 중립으로 보는 식인데,
                //   이관 후 avgDP 는 «측정 불가»라 항상 0 이다 → dpScore = −60 고정
                //   → 가중 기여 −60 × 0.2 = **−12점이 모든 섹터에 무조건 더해졌다.**
                //   0 을 «다크풀 0%» 라는 사실로 읽은 것이 원인이다(측정을 안 했을 뿐이다).
                //   → 다크풀을 못 재면 그 항을 **빼고 남은 가중치를 재정규화**한다.
                //     Flow 화면 압력점수에 적용한 것과 같은 처리다.
                const whaleDir = (avgWhale - 50) * 2; // -100 ~ +100 range
                const npScore = ifsClamp(totalNP / 10_000_000, -100, 100); // scale: $10M = 1 point
                const pcrScore = avgPCR > 0 ? (1.0 - avgPCR) * 50 : 0; // low PCR = bullish
                const hasDp = avgDP > 0;
                const ifsRaw = hasDp
                    ? whaleDir * 0.4 + npScore * 0.3 + ((avgDP - 30) * 2) * 0.2 + pcrScore * 0.1
                    // 0.4 / 0.3 / 0.1 → ÷0.8 → 0.5 / 0.375 / 0.125
                    : whaleDir * 0.5 + npScore * 0.375 + pcrScore * 0.125;
                const ifs = ifsClamp(ifsRaw, -100, 100);

                // Divergence detection: price direction vs institutional direction
                const priceDir = sector.change >= 0;
                const instDir = ifs >= 0;
                const divergence: 'CONFIRMED' | 'DIVERGENT' | 'NEUTRAL' =
                    priceDir === instDir ? 'CONFIRMED'
                    : Math.abs(ifs) > 20 ? 'DIVERGENT'
                    : 'NEUTRAL';

                sector.instFlow = {
                    avgWhale: Math.round(avgWhale),
                    totalNetPremium: totalNP,
                    // 못 잰 것은 0 이 아니라 null 로 내보낸다 — 화면이 «0%» 라고 단언하면 안 된다
                    avgDarkPool: hasDp ? Math.round(avgDP) : null,
                    avgPCR: Number(avgPCR.toFixed(2)),
                    totalGEX,
                    ifs: Number(ifs.toFixed(1)),
                    tickerCount: sectorAcEntries.length,
                    divergence
                };

                // Enrich top constituents with whale score
                if (sector.topConstituents) {
                    for (const tc of sector.topConstituents) {
                        const tcAc = acMap[tc.symbol.toUpperCase()];
                        if (tcAc) {
                            tc.whale = calculateWhaleIndex(tcAc.gex, tcAc.darkPoolPct, null, tcAc.netPremium);
                        }
                    }
                }
            }

            // Log IFS summary
            const ifsActive = sectorScores.filter(s => s.instFlow);
            if (ifsActive.length > 0) {
                const ifsSum = ifsActive.map(s => `${s.id}:${s.instFlow!.ifs > 0 ? '+' : ''}${s.instFlow!.ifs.toFixed(0)}(${s.instFlow!.divergence.charAt(0)})`).join(' ');
                console.log(`[SectorEngine V14.0] IFS: ${ifsSum}`);
            }

            // Sort by Change
            sectorScores.sort((a, b) => b.change - a.change);

            const target = sectorScores[0] || { name: "없음", id: null, change: 0 };
            const source = sectorScores[sectorScores.length - 1] || { name: "없음", id: null, change: 0 };

            // === Vector Persistence ===
            // Since we don't have full history loaded in this optimized run, 
            // we will skip the profound 3-day check OR use a simplified version.
            // *Optimization Compromise:* We will trust the RVOL/Breadth score heavily.
            // We can re-introduce Heavy History fetch in a background CRON job later if needed.

            const vectors: FlowVector[] = [];

            const gainers = sectorScores.filter(s => s.change > 0);
            const losers = sectorScores.filter(s => s.change < 0).sort((a, b) => a.change - b.change);

            const pairCount = Math.min(3, Math.min(gainers.length, losers.length));

            for (let i = 0; i < pairCount; i++) {
                const s = losers[i];
                const t = gainers[i];
                const priceStrength = ((Math.abs(s.change) + t.change) / 2) * 10;

                // [V14.0] Blend institutional and price strength
                const hasInst = s.instFlow && t.instFlow;
                let finalStrength = priceStrength;
                if (hasInst) {
                    const instStrength = (Math.abs(s.instFlow!.ifs) + Math.abs(t.instFlow!.ifs)) / 2;
                    finalStrength = instStrength * 0.7 + priceStrength * 0.3;
                }

                vectors.push({
                    sourceId: s.id,
                    targetId: t.id,
                    strength: finalStrength,
                    rank: i + 1
                });
            }

            console.log(`[SectorEngine V6.0] Flows Analysis Complete. Vectors: ${vectors.length}`);

            // [V6.0] Get 5-day data (should already be resolved from parallel promise)
            let fiveDaySeriesData: Record<string, { closes: number[]; volumes: number[] }> = {};
            try {
                fiveDaySeriesData = await fiveDayPromise;
            } catch (e: any) {
                console.warn(`[SectorEngine V6.0] 5-day data failed, falling back to V5: ${e.message}`);
            }

            // [V6.0] Calculate Enhanced Rotation Intensity
            const ris = calculateRotationIntensityV2(sectorScores, fiveDaySeriesData);

            // [V6.0] Override vectors using 5-day flowScores for accurate source/target
            const enhancedVectors: FlowVector[] = [];
            if (ris.fiveDayData) {
                const ranked = Object.entries(ris.fiveDayData)
                    .sort((a, b) => b[1].flowScore - a[1].flowScore);
                const topInflows = ranked.filter(([, d]) => d.flowScore > 0).slice(0, 3);
                const topOutflows = ranked.filter(([, d]) => d.flowScore < 0)
                    .sort((a, b) => a[1].flowScore - b[1].flowScore).slice(0, 3);

                const pairLen = Math.min(topInflows.length, topOutflows.length, 3);
                for (let i = 0; i < pairLen; i++) {
                    enhancedVectors.push({
                        sourceId: topOutflows[i][0],
                        targetId: topInflows[i][0],
                        strength: (Math.abs(topOutflows[i][1].flowScore) + topInflows[i][1].flowScore) / 2 * 10,
                        rank: i + 1
                    });
                }
            }

            const finalVectors = enhancedVectors.length > 0 ? enhancedVectors : vectors;

            // Determine source/target from V2 ranking
            const v2Target = ris.topInflow[0]?.sector
                ? sectorScores.find(s => s.name === ris.topInflow[0].sector) || target
                : target;
            const v2Source = ris.topOutflow[0]?.sector
                ? sectorScores.find(s => s.name === ris.topOutflow[0].sector) || source
                : source;

            return {
                flows: sectorScores,
                vectors: finalVectors,
                source: v2Source.name,
                target: v2Target.name,
                sourceId: v2Source.id,
                targetId: v2Target.id,
                rotationIntensity: ris
            };

        } catch (e: any) {
            console.error("SectorEngine Error:", e?.message || e);
            return { flows: [], vectors: [], source: "오류", target: "오류", sourceId: null, targetId: null, rotationIntensity: { score: 50, direction: 'NEUTRAL', topInflow: [], topOutflow: [], breadth: 50, conviction: 'LOW', regime: 'MIXED' } };
        }
    }

    /**
     * Ensure Baselines (20-day Avg Vol) are loaded in memory
     * Run this once every 24h effectively
     */
    private static async ensureBaselines() {
        // Quick check if any ticker is loaded and fresh
        const sampleTicker = "NVDA";
        if (_baselineCache.has(sampleTicker)) {
            const entry = _baselineCache.get(sampleTicker);
            if (Date.now() - (entry?.updatedAt || 0) < BASELINE_TTL) {
                return; // Cache valid
            }
        }

        console.log("[SectorEngine] Building Baselines (Heavy Fetch)...");

        const endDate = new Date();
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - 35);
        const endStr = endDate.toISOString().split('T')[0];
        const startStr = startDate.toISOString().split('T')[0];

        const allTickers: string[] = [];
        Object.values(SECTOR_MAP).forEach(s => allTickers.push(...s.tickers));

        // Chunking the requests is handled by massiveClient's global limits, but let's just map all
        await Promise.all(allTickers.map(async (ticker) => {
            try {
                const res = await fetchMassive(`/v2/aggs/ticker/${ticker}/range/1/day/${startStr}/${endStr}`, {
                    adjusted: "true", limit: "100"
                });
                if (res.results && res.results.length >= 20) {
                    // Calc Avg Vol
                    const slice = res.results.slice(res.results.length - 21, res.results.length - 1);
                    const avgVol = slice.reduce((acc: number, val: any) => acc + val.v, 0) / slice.length;

                    _baselineCache.set(ticker, {
                        ticker,
                        avgChange: 0, // Placeholder
                        avgVolume: avgVol,
                        updatedAt: Date.now()
                    });
                }
            } catch (e) {
                // Ignore failures mainly
            }
        }));
        console.log(`[SectorEngine] Baselines built for ${_baselineCache.size} tickers.`);
    }

    /**
     * Smart Template Verdict Generator (Narrative Mode)
     */
    static generateVerdict(rlsiScore: number, source: string, target: string): GuardianVerdict {
        let title = "시장 스캔 중...";
        let desc = "기관 자금 흐름과 유동성을 분석하고 있습니다.";
        let sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';

        if (rlsiScore >= 75) {
            title = "적극 매수 (AGGRESSIVE LONG)";
            desc = `스마트 머니가 ${target} 섹터로 집중되고 있습니다. RVOL과 수급 집중도(Breadth)가 모두 강력하여 추가 상승 여력이 충분합니다. ${source} 섹터의 투매 물량을 받아내며 지수를 견인 중입니다.`;
            sentiment = 'BULLISH';
        } else if (rlsiScore <= 25) {
            title = "방어 태세 (DEFENSIVE)";
            desc = `기관들이 ${source} 섹터를 대량 매도하며 현금을 확보하고 있습니다. ${target} 섹터로의 피신 흐름이 보이지만 강도가 약합니다(Low Persistence). 보수적인 관점에서 리스크 관리가 최우선입니다.`;
            sentiment = 'BEARISH';
        } else {
            title = "섹터 순환 (SECTOR ROTATION)";
            if (rlsiScore >= 50) {
                desc = `건전한 순환매 장세입니다. ${source} 섹터의 차익 실현 물량이 ${target} 섹터(주도주)로 유입되고 있습니다. 3일 추세(Persistence)가 양호한 종목 위주로 선별 접근이 유효한 구간입니다.`;
                sentiment = 'NEUTRAL';
            } else {
                desc = `제한적인 순환매 흐름입니다. ${target} 섹터가 반등 중이나 거래량(RVOL)이 부족하여 신뢰도가 낮습니다. 추격 매수보다는 ${source} 섹터의 하락이 멈추는지 확인이 필요합니다.`;
                sentiment = 'NEUTRAL';
            }
        }

        return { title, description: desc, sentiment };
    }
}
