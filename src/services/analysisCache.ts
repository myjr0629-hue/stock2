// ============================================================================
// Analysis Cache Service — Redis-based pre-computed analysis data
// [CACHE WARMER] Stores per-ticker analysis results from Cron warm-analysis job
// Key pattern: cache:analysis:v3:{TICKER} (TTL 5 min)
// Used by: watchlist/batch, portfolio/batch, intel/m7, intel/fast routes
// ============================================================================

import { getFromCache, setInCache, mgetFromCache } from '@/services/redisClient';
import { xsSnapshotOverride, ensureXsScores } from '@/services/xsScores';
import { etTradingDateOf, etMinutesOf } from '@/lib/marketCalendar';
import { readImpliedMoveFields, impliedMoveFields, type ImpliedMoveBasis } from '@/lib/impliedMove';

// Cache key prefix — separate namespace from flow:ticker:* (used by live/ticker)
const ANALYSIS_CACHE_PREFIX = 'cache:analysis:v3:';

// TTL: 3 days (Cron runs every 2 min Mon-Fri, so data is always fresh on weekdays.
// Extended TTL ensures Friday's last data persists through the entire weekend.)
const ANALYSIS_CACHE_TTL = 259200;

/**
 * Shape of cached analysis data per ticker.
 * Contains everything expensive to compute: Alpha, RSI, RVOL, options, structure.
 * Does NOT contain real-time price data (price, changePct, VWAP) — those are fetched live.
 */
export interface AnalysisCacheEntry {
    ticker: string;
    timestamp: number; // ms since epoch

    // Alpha Engine result
    alphaSnapshot: {
        score: number;
        grade: string;
        action: string;
        actionKR?: string;
        whyKR?: string;
        confidence: number;
        triggers: string[];
        pillars?: any;
        gatesApplied?: any;
        engineVersion?: string;
        capturedAt: string;
    };

    // Analysis indicators (from realtime block)
    rsi: number | null;
    rsi14Date?: string | null; // RSI 계산에 사용한 완료 세션(캐시 저장 시각과 다름)
    rsi14Basis?: string | null; // 조정 종가·Wilder 계산 표식
    return3d: number | null;
    sparkline: number[];
    relVol: number | null;

    // Options structure data
    expiration: string | null; // Target options expiration date (YYYY-MM-DD) from structureService
    maxPain: number | null;
    gex: number | null;        // netGex (raw)
    gexM: number | null;       // netGex in millions
    pcr: number | null;        // putCallRatio
    callWall: number | null;
    putFloor: number | null;
    gammaFlipLevel: number | null;
    squeezeScore: number | null;
    iv: number | null;         // ATM IV

    // Extra indicators
    whaleIndex: number;
    whaleConfidence: 'HIGH' | 'MED' | 'LOW' | 'NONE';
    /** 장외 체결 비중. **현재 피드에 값이 없어 읽기 시점에 null 로 잘라낸다**(stripDeadTickFields) */
    darkPoolPct: number | null;
    netPremium: number | null;
    vwapDist: number | null;   // cached for reference, UI recalculates with live price
    volume: number | null;     // for reference
    ivSkew: number | null;             // IV skew (put vs call IV difference)
    /** 예상 변동(%) = 주간 만기 ATM 스트래들 중간값 ÷ 현물 — impliedMoveDef 표식이 있을 때만 유효(src/lib/impliedMove.ts) */
    impliedMovePct: number | null;
    impliedMoveExpiry?: string | null;
    impliedMoveBasis?: ImpliedMoveBasis | null;
    impliedMoveSession?: string | null;
    impliedMoveAsOf?: number | null;
    impliedMoveDef?: string | null;

    // [V3 FIX] Dashboard card fields — previously computed but not cached
    shortVolPct: number | null;        // Short Volume % (FINRA daily data)
    vwap: number | null;               // Absolute VWAP price
    volumePcr: number | null;          // Volume-based Put/Call Ratio
    volumePcrCallVol: number | null;   // Call volume total
    volumePcrPutVol: number | null;    // Put volume total
    zeroDtePct: number | null;         // 0DTE options OI percentage
    impliedMoveDir: string | null;     // CALL/PUT/NEUTRAL direction bias
}

/**
 * Write analysis cache for a single ticker.
 * Called by /api/cron/warm-analysis after computing data.
 */
export async function writeAnalysisCache(
    ticker: string,
    data: AnalysisCacheEntry
): Promise<boolean> {
    const key = `${ANALYSIS_CACHE_PREFIX}${ticker.toUpperCase()}`;
    return setInCache(key, data, ANALYSIS_CACHE_TTL);
}

/**
 * 이미 저장된 항목의 «몇 필드만» 고쳐 쓴다. timestamp 는 건드리지 않는다 —
 * 그 분석이 계산된 시점은 바뀌지 않았으므로 나이 판정이 정직해야 한다.
 *
 * 왜 필요한가: 배치는 고래지수를 «입력이 다 차기 전»에 한 번 계산해 캐시에
 * 넣는다. netPremium 은 그 뒤 AWS 저장소에서 채워진다. 그래서 캐시에는
 * 방향 입력이 빠진 채 계산된 값(수식상 정확히 50)이 남았고, Intel M7·섹터·
 * 티커 SSR 은 배치 응답이 아니라 이 캐시를 직접 읽으므로 계속 50 을 봤다.
 */
export async function patchAnalysisCache(
    ticker: string,
    patch: Partial<AnalysisCacheEntry>
): Promise<boolean> {
    const key = `${ANALYSIS_CACHE_PREFIX}${ticker.toUpperCase()}`;
    const cur = await getFromCache<AnalysisCacheEntry>(key);
    if (!cur) return false;
    return setInCache(key, { ...cur, ...patch }, ANALYSIS_CACHE_TTL);
}

/**
 * Read analysis cache for a single ticker.
 * Returns null if not found or expired.
 */
export async function getAnalysisCache(
    ticker: string
): Promise<AnalysisCacheEntry | null> {
    const key = `${ANALYSIS_CACHE_PREFIX}${ticker.toUpperCase()}`;
    const entry = await getFromCache<AnalysisCacheEntry>(key);
    if (isStaleEntry(entry)) return null;   // 낡은 값은 «없는 것»이다 — 부르는 쪽이 다시 계산한다
    await ensureXsScores();
    const out = applyXs(ticker, entry);
    if (out) {
        const one: Record<string, AnalysisCacheEntry> = { [ticker.toUpperCase()]: out };
        await overlayLiveDarkPool(one);
        await overlayImpliedMove(one);
        return one[ticker.toUpperCase()];
    }
    return out;
}

// ══════════════════════════════════════════════════════════════════════
// ★ [2026-09-09] 이 캐시는 «영원히 어제 것»이 될 수 있었다.
//
//   실측: cache:analysis:* 가 전 종목 24~35시간 전 값이었다.
//     NVDA 23.8h · AAPL 28.6h · META 35.1h …
//   위 주석은 「크론이 2분마다 돌아 항상 신선하다」고 적혀 있고 TTL 3일은
//   그 전제 위에서 «주말 보존용»으로 고른 값이었다. 그런데 그 크론은
//   **존재하지 않는다.** 게다가 배치는 캐시가 맞으면 다시 계산하지 않는다
//   (`missingTickers = tickers.filter(t => !cached[t])`).
//   두 사실이 겹치자 **TTL 이 곧 갱신 주기**가 됐다 — 최대 3일.
//   화면(Intel M7·섹터·대시보드·티커 SSR)은 그 값을 오늘의 사실로 읽는다.
//
//   나이를 «시간»으로만 재면 주말·휴장에 멀쩡한 직전 세션 값까지 버려
//   화면이 빈다. 그래서 «어느 거래일의 값인가»로 판정한다.
// ══════════════════════════════════════════════════════════════════════
const ACTIVE_START_ET = 4 * 60;    // 04:00 ET — 프리마켓 시작
const ACTIVE_END_ET = 20 * 60;     // 20:00 ET — 애프터마켓 종료
const MAX_AGE_ACTIVE_MS = 15 * 60 * 1000;

function isStaleEntry(entry: AnalysisCacheEntry | null | undefined): boolean {
    if (!entry || !entry.timestamp) return true;
    const now = Date.now();
    // ① 다른 거래일의 값이면 오늘의 사실이 아니다
    if (etTradingDateOf(entry.timestamp) !== etTradingDateOf(now)) return true;
    // ② 같은 거래일이라도 거래 시간대에는 15분이 지나면 낡았다
    const m = etMinutesOf(now);
    if (m >= ACTIVE_START_ET && m < ACTIVE_END_ET) return now - entry.timestamp > MAX_AGE_ACTIVE_MS;
    // 마감 후~다음 프리마켓 전: 그 세션의 값이므로 유효하다
    return false;
}

/**
 * ★ 되살아난 다크풀을 읽는 쪽에서 실제로 «주입»한다.
 *
 *   stripDeadTickFields 는 2026-08-28 벤더 상실 때 굳어 버린 값을 막으려고
 *   읽는 입구에서 darkPoolPct 를 null 로 자른다. 그건 지금도 옳다 —
 *   하베스트 Lambda 가 여전히 옛 값을 써 넣기 때문이다.
 *   그런데 다크풀은 FINRA 로 **복원됐다.** 자르기만 하고 넣어 주지 않으니
 *   Intel M7 의 darkPoolPct 가 계속 null 이었고, 그 결과 고래지수가
 *   전 종목 정확히 50 으로 붕괴해 있었다(수식상 방향 입력이 0이면 50).
 *   → 자른 자리에 «오늘의 진짜 값»을 넣는다. Redis 키 하나, 배치 1회.
 */
async function overlayLiveDarkPool(map: Record<string, AnalysisCacheEntry>): Promise<void> {
    const tickers = Object.keys(map);
    if (!tickers.length) return;
    try {
        const { getDarkPoolBatch } = await import('@/services/darkPool');
        const dp = await getDarkPoolBatch(tickers);
        for (const t of tickers) {
            const row: any = (dp as any)[t];
            if (row && typeof row.pct === 'number' && row.pct > 0) {
                (map[t] as any).darkPoolPct = row.pct;
                (map[t] as any).darkPoolDate = row.date ?? null;
            }
        }
    } catch {
        // 못 구하면 null 그대로 둔다 — 지어내지 않는다.
    }
}

// XS-2.0 display switch: the harvest Lambda keeps stamping V8 values into
// this cache, so the override must sit on the READ side (single point for
// every alphaSnapshot consumer — command/unified, ticker SSR, intel routes).
function applyXs<T extends AnalysisCacheEntry | null>(ticker: string, entry: T): T {
    if (!entry) return entry;
    const stripped = dropUntaggedImpliedMove(stripDeadTickFields(entry));
    if (!stripped.alphaSnapshot) return stripped as T;
    return { ...stripped, alphaSnapshot: xsSnapshotOverride(ticker, stripped.alphaSnapshot) } as T;
}

/**
 * ★ [2026-08-29] 죽은 다크풀이 이 캐시에 «살아 있는 숫자»로 남아 있었다.
 *
 * 실측 — 가디언 섹터 payload:
 *     XLE DP=67  XLV DP=71  XLF DP=41  …  (15개 섹터 전부 값이 있었다)
 *
 * 이 값들은 2026-08-28 데이터 권한 상실 **이전에 굳어진 것**이고 앞으로
 * 영원히 변하지 않는다. 그런데 하류는 그걸 오늘의 사실로 읽는다:
 *   · calculateWhaleIndex 의 활동도 축 (DP≥60 이면 +25점)
 *   · sectorEngine 의 IFS 다크풀 항
 * 「200 OK 인데 값은 어제 것」보다 나쁘다 — **영원히 어제 것**이다.
 *
 * 캐시를 비워도 소용없다. 하베스트 Lambda 가 다시 채운다(applyXs 주석의
 * V8 사례와 같은 구조). 그래서 **읽는 쪽 한 곳**에서 잘라낸다.
 * 데이터가 복구되면 ENABLE_MASSIVE_TICKS=1 로 되돌린다.
 */
function stripDeadTickFields(entry: AnalysisCacheEntry): AnalysisCacheEntry {
    if (process.env.ENABLE_MASSIVE_TICKS === '1') return entry;
    if (entry.darkPoolPct == null && (entry as any).blockTrades == null) return entry;
    const out: any = { ...entry };
    out.darkPoolPct = null;      // 0 이 아니다 — 0 은 «다크풀 0%» 라는 주장이 된다
    out.blockTrades = null;
    out._tickFieldsStripped = true;
    return out;
}

/**
 * ★ [2026-09-29] 이 캐시의 impliedMovePct 는 한동안 «벽 사이 폭»((콜월 − 풋플로어) ÷ 가격)이었다 —
 *   watchlist/portfolio 배치가 그렇게 계산해 썼고, 인텔·대시보드·AI 프롬프트가 «±x% 예상 변동»으로 읽었다
 *   (9/28 MU «옵션 ±9.0%» vs 10/2 만기 ATM 스트래들 ±7.9%). 이제 배치는 ATM 스트래들을 «정의 표식»과 함께 쓴다.
 *   표식 없는 값은 읽는 입구 한 곳에서 버린다 — 옛 항목은 15분(장중) 안에 표식 있는 값으로 다시 쓰인다.
 */
function dropUntaggedImpliedMove(entry: AnalysisCacheEntry): AnalysisCacheEntry {
    if (entry.impliedMovePct == null && entry.impliedMoveDef == null) return entry;
    const im = readImpliedMoveFields(entry);
    if (im.impliedMovePct === entry.impliedMovePct && entry.impliedMoveDef === im.impliedMoveDef) return entry;
    return { ...entry, ...im };
}

/**
 * ★ [2026-10-04] 표식 있는 예상 변동이 없는 사본(옛 정의로 쓰인 사본 — 장외 TTL 3일)은 저장된 구조 사본(레벨 판본)·수집기 체인을
 *   «읽기만» 해서 채운다(src/services/impliedMoveService — 워치리스트 DynamoDB 경로와 같은 읽기). 안 그러면 병합 직후 주말 내내
 *   IMP MOVE 가 «—»였다(10/4 미리보기 실측: 15종목 전부 null — 대표 9/30 «가림 0»). 벤더 호출 0 · Redis 쓰기 0 · 전체 700ms 상한.
 */
async function overlayImpliedMove(results: Record<string, AnalysisCacheEntry>): Promise<void> {
    const need = Object.keys(results).filter((t) => results[t] && readImpliedMoveFields(results[t]).impliedMovePct == null);
    if (need.length) await fillImpliedMove(results, need);
    await canonicalizeImpliedMove(results);
}

async function fillImpliedMove(results: Record<string, AnalysisCacheEntry>, need: string[]): Promise<void> {
    try {
        const { peekStoredStructure, impliedMoveOfStructure, weeklyImpliedMoveFromProbe } = await import('@/services/impliedMoveService');
        const work = Promise.all(need.map(async (t) => {
            const e: any = results[t];
            const spot = Number(e?.price ?? e?.closePrice ?? e?.underlyingPrice) || null;
            const st = await peekStoredStructure(t).catch(() => null);
            const im = st
                ? await impliedMoveOfStructure(t, st, spot).catch(() => null)
                : spot ? await weeklyImpliedMoveFromProbe(t, spot).catch(() => null) : null;
            const f = impliedMoveFields(im);
            if (f.impliedMovePct != null && results[t]) results[t] = { ...results[t], ...f };
        }));
        await Promise.race([work, new Promise((r) => setTimeout(r, 700))]);
    } catch { /* 채우지 못하면 그대로(«—») */ }
}

/**
 * ★ [T26b 2026-10-25] 이 캐시에 «이미 있는» 예상 변동도 정본 규칙으로 — 10/25 운영 unified AMZN 7.8(이 캐시, 10/23 eod) vs 정본 7.9.
 *   배치가 쓴 값은 장외 TTL 3일 동안 직전 세션 값 그대로 남고(배치는 적중이면 다시 안 쓴다), 그 값은 공급사 마감 호가가 아니라
 *   수집기 FMV 로 계산됐을 수 있다. 같은 만기·세션의 «마감 관측»이 있으면 impliedMoveService.canonicalImpliedMoveFields
 *   (= T26 applyClosingObservations 그대로)로 바꿔 읽는다. 이 캐시를 읽는 화면(unified·intel·티커 SSR)이 한 값을 본다.
 *   ⛔ 저장본은 고치지 않는다(Redis 쓰기 0 — 읽는 입구 한 곳). 500ms 상한, 넘거나 실패하면 그대로.
 */
async function canonicalizeImpliedMove(results: Record<string, AnalysisCacheEntry>): Promise<void> {
    try {
        const { overlayCanonicalImpliedMoveRows } = await import('@/services/impliedMoveService');
        await overlayCanonicalImpliedMoveRows(results, 500);
    } catch { /* 그대로 */ }
}

/**
 * Read analysis cache for multiple tickers using Redis MGET (single round-trip).
 * Returns a map of ticker → data (only includes tickers with cache hits).
 * [PERF] MGET reduces N Redis round-trips to 1.
 */
export async function getAnalysisCacheForTickers(
    tickers: string[]
): Promise<Record<string, AnalysisCacheEntry>> {
    const results: Record<string, AnalysisCacheEntry> = {};
    if (tickers.length === 0) return results;

    try {
        // [PERF] Single MGET round-trip instead of N individual GETs
        const keys = tickers.map(t => `${ANALYSIS_CACHE_PREFIX}${t.toUpperCase()}`);
        const values = await mgetFromCache<AnalysisCacheEntry>(keys);

        await ensureXsScores();
        values.forEach((data, i) => {
            if (data && !isStaleEntry(data)) results[tickers[i].toUpperCase()] = applyXs(tickers[i], data);
        });
        await overlayLiveDarkPool(results);
        await overlayImpliedMove(results);
    } catch (e) {
        // Fallback: MGET failed → use original individual GETs (zero-regression guarantee)
        console.warn('[AnalysisCache] MGET failed, falling back to individual GETs:', e);
        return getAnalysisCacheForTickersFallback(tickers);
    }

    return results;
}

/**
 * Fallback: individual Redis GETs (used when MGET fails)
 */
async function getAnalysisCacheForTickersFallback(
    tickers: string[]
): Promise<Record<string, AnalysisCacheEntry>> {
    const results: Record<string, AnalysisCacheEntry> = {};
    const entries = await Promise.all(
        tickers.map(async (ticker) => {
            const data = await getAnalysisCache(ticker);
            return { ticker: ticker.toUpperCase(), data };
        })
    );
    entries.forEach(({ ticker, data }) => {
        if (data) results[ticker] = data;
    });
    return results;
}
