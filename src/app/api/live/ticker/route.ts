import { latestCollectorGexRow } from '@/lib/app/intelOptionsBasis';
import { completeOptionBasis, editionLevels, readOptionMetrics } from '@/services/optionMetricsService';
import { readOptionAlpha } from '@/services/optionAlphaService';
import { applyOptionMetrics, optionMetricsRowHasOi } from '@/lib/optionMetrics';
import { readOi35Fallback, readLastGoodOi } from '@/services/oiNear35Fallback';
import { normalizeVwap, selectVwap, sessionVwapFromBars } from '@/lib/vwap';
import { shortVolFields } from '@/lib/shortVolume';
import { dailyRsi14Latest, dailyRsiWindow, isCurrentDailyRsiDate } from '@/lib/dailyRsi';
import { dailyCloses } from '@/lib/dailySpark';
import { readSessionArchive, saveSessionArchive } from '@/lib/sessionArchive';
import { getRegularSessionMinuteBars } from '@/services/stockApi';
import { getRealtimeSessionVwap, readRealtimeSessionVwap } from '@/services/realtimeSessionVwap';
import { upstashMeterStore } from '@/lib/intrinioMeter';
import { newBgCtx, runWithBg } from '@/lib/intrinioBackground';
// [S-52.2.3] Live Ticker API - Force Dynamic + Build Metadata
// [PERF] Redis cache + payload slimming for Flow page optimization
import { NextRequest, after } from 'next/server';
import { getBuildMeta } from '@/services/buildMeta';
import { fetchMassive, CACHE_POLICY } from "@/services/massiveClient";
import { calculateAlphaScore, calculateWhaleIndex, computeImpliedMovePct, computeIVSkew, type AlphaSession } from '@/services/alphaEngine';
import { ensureXsScores } from '@/services/xsScores';
import { CentralDataHub } from "@/services/centralDataHub";
import { getStructureData, levelsFromStructure, displayLevels, prefetchLevelsWithKeys, type OptionLevels } from "@/services/structureService"; // [SQUEEZE FIX]
import { gammaFlipTypeOf, flipDirectionOf } from "@/lib/optionLevelGate";
import { getMacroSnapshotSSOT } from '@/services/macroHubProvider'; // [V3 PIPELINE]
import { getFromCache, setInCache } from '@/services/redisClient';
import { sanitizeMaxPain } from '@/services/centralDataHub'; // [PERF] Redis caching
import { getExtendedSessionCloseWithin, isTradeInExtSession, keepSessionScopedFresh, peekExtendedSessionCloses, pickRegularPreClose, recallProvisionalPreCloses, rememberProvisionalPreClose, type ExtSessionClose, type ProvisionalPreStored } from '@/services/extendedSessionClose'; // ★ 시간외 종가 = 통합 체결 테이프(2026-09-25) · 전환 구간 잠정값(2026-10-05)
import { shownRegularSessionDate, etLastClosedSessionDate, etMinutesOf, cashSessionPhaseAt, prevTradingDate } from '@/lib/marketCalendar';
import { volumePutCallFromChain } from '@/lib/putCall'; // ★ P/C 정의 한 곳(2026-10-07) — 풋÷콜, 기준(거래량/미결제약정)은 필드 이름에
import { priceAsOfET } from '@/lib/quoteBasis';
import { repairVendorEpochMs } from '@/lib/vendorTime'; // ★ 11/2 벤더 «2083년» 시각 복구
import { fetchRealtimeMetrics } from '@/services/realtimeMetricsService'; // [FIX] Direct import (no HTTP loopback)
import { lastIntrinioFailure } from '@/services/intrinioClient'; // ★ 벤더 빈 응답 진단(2026-09-04)
import { contractQuoteSource } from '@/lib/impliedMove'; // [11/6 T43] 계약별 호가 출처

// [S-56.4.5c] Legacy URL building - these are used for direct fetch URLs
const MASSIVE_API_KEY = process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || "";
const MASSIVE_TICKS_ON = process.env.ENABLE_MASSIVE_TICKS === "1";
const MASSIVE_BASE_URL = process.env.MASSIVE_BASE_URL || "https://api.polygon.io";

// [S-52.2.3] Force dynamic rendering - no static optimization
export const dynamic = 'force-dynamic';
export const revalidate = 0;

type SessionType = "PRE" | "REG" | "POST" | "CLOSED";

/**
 * 캐시를 «써도 되는가» — 출구에 두는 단 하나의 게이트.
 *
 * ══════════════════════════════════════════════════════════════════════
 * `flow:ticker:*` 키는 이 라우트만 쓰는 게 아니다. Lambda 도 같은 키에
 * **축약본**을 써 넣는다. 그걸 검증 없이 돌려주고 있었다.
 *
 * 실측(2026-08-30 토요일, NVDA):
 *   _source "lambda-direct" · session **"REG"**(토요일인데 정규장)
 *   prevClose **0** · prices/display/extended **전부 null**
 *   flow 키 18개 (라우트가 만들면 30+) — oiPcr·squeezeScore·liquidityScore 없음
 * → 주말 화면에서 세션별 가격·PCR·스퀴즈·유동성이 통째로 비었다.
 *
 * 입구(누가 쓰는가)를 쫓으면 끝이 없다. **나가는 길목 하나**에서 막는다.
 * 거부되면 라우트가 스스로 계산한다 — 느려질 뿐 틀리지 않는다.
 */
function isUsableTickerCache(c: any): { ok: boolean; why?: string } {
    if (!c || typeof c !== "object") return { ok: false, why: "empty" };

    // ① 이 라우트가 만든 응답은 «항상» prices·display 를 갖는다.
    //    없으면 다른 생산자가 쓴 축약본이고, 화면이 세션별 가격을 못 만든다.
    if (!c.prices || !c.display) return { ok: false, why: "shape(no prices/display)" };

    // ② 가격이 있는데 전일종가가 0 이면 등락률이 거짓이 된다.
    //    「전 종목 보합」의 지문이다 — 반년을 산 그 버그와 같은 모양.
    if (Number(c.price) > 0 && !(Number(c.prevClose) > 0)) {
        return { ok: false, why: "prevClose=0" };
    }

    // ③ 세션 표기가 없으면 화면이 PRE/본장/POST 를 가를 수 없다.
    if (!c.session) return { ok: false, why: "no session" };

    // ④ ★ [2026-09-04] «전부 null» 응답을 막는다.
    //    Intrinio 예산 초과는 4xx 가 아니라 **빈 응답**으로 온다
    //    (getTickerSnapshot 이 `{status:'NOT_FOUND', ticker:null}` 을 돌려주고
    //     라우트는 `apiStatus 200` 으로 기록한다). 그 결과가 60초 캐시에 앉아
    //    화면에 RSI 0.0 · VWAP $0.00 · 감마플립 «—» 를 띄웠다.
    //    가드 ②는 `price>0` 일 때만 걸리므로 price 가 **null 이면 통과**했다.
    //    ⚠️ 읽기·쓰기 **양쪽**에 걸어야 한다. 쓰기만 막으면 이미 앉은 독은 TTL 까지 산다.
    const noPrice = !(Number(c.price) > 0) && !(Number(c.prices?.prePrice) > 0)
        && !(Number(c.prices?.postPrice) > 0) && !(Number(c.prices?.lastTrade) > 0);
    if (noPrice) return { ok: false, why: "가격 전무(벤더 빈 응답)" };

    // ⑤ 기준선이 없으면 등락률·괴리율이 통째로 거짓이 된다.
    if (!(Number(c.prevClose) > 0) && !(Number(c.prices?.prevRegularClose) > 0)) {
        return { ok: false, why: "기준선 없음" };
    }

    return { ok: true };
}


async function fetchMassiveWithRetry(url: string, attempts = 3): Promise<any> {
    const start = Date.now();
    try {
        const data = await fetchMassive(url, {}, false, undefined, CACHE_POLICY.LIVE);
        return { data, latency: Date.now() - start, success: true };
    } catch (e) {
        return { data: null, latency: Date.now() - start, success: false, error: e };
    }
}

// [S-52.2.1] Helper: fraction to pct conversion
function fracToPct(frac: number | null): number | null {
    return frac !== null ? Math.round(frac * 10000) / 100 : null;  // 0.00144 -> 0.14
}

// [PERF] Slim option chain: keep only fields FlowRadar actually uses
/**
 * [2026-09-29] 슬림 계약의 `_rtGreeks` = «이 midpoint 가 실시간 FMV 인가» — 원본 계약의 _rtGreeks + midpoint ≠ EOD mark,
 *   계약별 표식이 없는 수집기 캐시 체인은 체인 수준 표식(quotesLive = dataFreshness.greeks). 화면(FlowRadar 예상 변동)이
 *   전일 값을 «지금»으로, 실시간 값을 «전일»로 부르지 않게 한다(src/lib/impliedMove.ts). 쓰는 곳은 ATM 근처뿐이라
 *   atmRef ±10% 계약에만 싣는다(페이로드·Redis 사본 크기).
 */
function slimOptionChain(chain: any[], includeGreeksDetail: boolean = true, quote?: { live: boolean; atmRef: number }): any[] {
    if (!chain || !Array.isArray(chain)) return [];
    return chain.map(opt => {
        const slim: any = {
            details: {
                strike_price: opt.details?.strike_price,
                contract_type: opt.details?.contract_type,
                expiration_date: opt.details?.expiration_date,
            },
            open_interest: opt.open_interest,
        };
        if (includeGreeksDetail) {
            // rawChain needs full greeks + day data
            slim.greeks = {
                delta: opt.greeks?.delta,
                gamma: opt.greeks?.gamma,
                implied_volatility: opt.greeks?.implied_volatility,
            };
            slim.day = {
                volume: opt.day?.volume,
                close: opt.day?.close,
                open_interest: opt.day?.open_interest,
            };
            slim.implied_volatility = opt.implied_volatility;
            if (opt.last_quote?.midpoint !== undefined) {
                slim.last_quote = { midpoint: opt.last_quote.midpoint };
            }
            const k = Number(opt.details?.strike_price);
            if (quote && quote.atmRef > 0 && Math.abs(k - quote.atmRef) <= quote.atmRef * 0.1) {
                // [11/6 T43] 계약별 출처(lib/impliedMove.contractQuoteSource) — 체인 수준 표식은 계약별 증거가 없을 때만.
                //   실시간이 빠져 전일 EOD 로 채워진 다리를 «실시간»으로 넘기지 않는다(11/5 AXON 12.5).
                const src = contractQuoteSource(opt, quote.live);
                slim._rtGreeks = src === 'live' ? true : src === 'eod' ? false : src === 'unknown' ? false : quote.live;
                // 모르는 다리는 «모름» 그대로 — 화면 계산이 EOD 로도 실시간으로도 쓰지 않는다
                if (src === 'unknown') slim._quoteSource = 'unknown';
            }
        } else {
            // allExpiryChain: delta + gamma for OI mode metrics (OPI, DEX) + GEX
            // volume for UOA calculation
            slim.greeks = {
                delta: opt.greeks?.delta,
                gamma: opt.greeks?.gamma,
            };
            slim.day = {
                volume: opt.day?.volume,
            };
        }
        return slim;
    });
}

// [PERF] Redis cache key for ticker response
const TICKER_CACHE_TTL = 60; // 60 seconds
/**
 * 마지막 «정상» 응답. 벤더 쿼터에 막혔을 때 빈 화면 대신 이걸 준다.
 * ⚠️ [2026-09-04] 처음엔 티커만으로 키를 만들었다가 **응답 모양을 섞어 버렸다.**
 *   `chain=1` 이 저장한 값(체인 포함)이 `chain=0` 응답에 병합돼 SPY 가 566KB·5.3초,
 *   QQQ 12.1초가 됐다. 위 cacheKey 가 이미 같은 이유로 분리돼 있었는데 이걸 놓쳤다.
 *   **모양이 다르면 캐시도 달라야 한다.**
 */
// v3 = 옵션 레벨 한 벌 + 라벨(levelsExpiration·levelsChainDate·levelsSource) 2026-09-25.
//   ⚠️ 프리뷰와 운영은 Redis 하나를 같이 쓴다. 모양이 다른 두 코드가 같은 last-good 키를 병합하면
//   (null 은 옛 값 유지) 서로의 필드가 섞여 나간다 — 9/25 프리뷰 검증 중 운영 응답에 새 라벨이 섞인 것을 실측.
// v4 = 레벨은 구조 한 벌뿐(없으면 null)·정의 게이트·levelsDropped 2026-09-29 — ㊲-2(v3) 프리뷰와도 섞이지 않게.
// v3' = (㊺ 브랜치) 시간외 필드를 세션·날짜로 고르게 된 2026-09-25 — v2 에는 «정규장 분봉 PRE»·«어제 POST» 가 앉아 있다.
// v5 = 레벨 판본(09-30) + 시간외 세션·날짜(㊺) 둘 다 — 두 브랜치의 v3·v4 어느 쪽과도 섞이지 않게 한 단계 위.
// RSI는 병합 뒤 이번 계산값으로 덮는다. 가격 복구용 운영 키는 유지한다.
const LAST_GOOD_PREFIX = 'flow:ticker:lastgood:v7:';
function lastGoodKey(ticker: string, skipAlpha: boolean, noChain: boolean): string {
    const shape = skipAlpha ? (noChain ? 'lite-nochain' : 'lite-full') : (noChain ? 'nochain' : 'full');
    return `${LAST_GOOD_PREFIX}${shape}:${ticker}`;
}
const LAST_GOOD_TTL = 12 * 3600;

/**
 * 정규장 결측 동안만 직전 완료 세션도 허용한다. 날짜를 오늘로 바꾸지 않는다.
 */
function dropStaleLiveVwap(payload: any): any {
    if (!payload) return payload;
    const now = Date.now();
    const allowedDate = payload.vwapDate === shownRegularSessionDate(now)
        || (cashSessionPhaseAt(now) === 'regular' && payload.vwapDate === etLastClosedSessionDate(now));
    if (normalizeVwap(payload.vwap) == null || !allowedDate) {
        return { ...payload, vwap: null, vwapDate: null };
    }
    return payload;
}

type SessVwap = { vwap: number; date: string; bars: number };
const vwapFetches = new Map<string, Promise<SessVwap | null>>();
const vwapCacheKey = (ticker: string, date: string) => `vwap:minutes:${ticker}:${date}`;

function targetVwapFromBars(rows: unknown, date: string): SessVwap | null {
    // 최신 날짜를 고르는 계산에 넘기기 전에 목표일만 남긴다. 다른 날 값에 목표일을 붙이지 않는다.
    return sessionVwapFromBars(Array.isArray(rows) ? rows.filter((r: any) => r?.etDate === date) : null);
}

/**
 * 응답 뒤 보조 작업(저장·VWAP 재조회) 예약. 크론·뒤 갱신이 이 핸들러를 직접 부르면 요청 범위가 없어 after() 가 던지고,
 * 이미 구한 시세까지 통째로 버려졌다(12/22 운영 기록: callInternalGet failed). 예약할 수 없으면 건너뛴다 —
 * 대신 바로 실행하지 않는다(공급사 호출이 늘지 않게).
 */
function afterResponse(task: () => Promise<unknown>): void {
    try { after(task); } catch { /* 요청 범위 밖 */ }
}

/** 차트 화면의 PRE 초기화와 별개로, 같은 원천·산식의 날짜별 자료를 확인한다. */
async function readTargetSessionVwap(ticker: string, date: string): Promise<{ value: SessVwap; builtAt: number } | null> {
    const [chart, minutes] = await Promise.all([
        getFromCache<any>(`chart:v5:${ticker}:1d`).catch(() => null),
        getFromCache<any>(vwapCacheKey(ticker, date)).catch(() => null),
    ]);
    const cv = targetVwapFromBars(Array.isArray(chart) ? chart : chart?.data, date);
    const mv = targetVwapFromBars(minutes?.data, date);
    const useMinutes = mv && (!cv || Number(minutes?._builtAt || 0) > Number(chart?._builtAt || 0));
    const r = useMinutes ? mv : cv;
    if (r) {
        const builtAt = Number((useMinutes ? minutes : chart)?._builtAt || 0);
        if (builtAt > 0) afterResponse(async () => { await saveSessionArchive('vwap', ticker, date, r, { observedAt: builtAt }).catch(() => 'error'); });
        return { value: r, builtAt };
    }
    const a = await readSessionArchive<SessVwap>('vwap', ticker, { fromDate: date, lookback: 0 }).catch(() => null);
    const av = normalizeVwap(a?.value?.vwap);
    if (a?.stamp.sourceSessionDate === date && a.value?.date === date && av != null) {
        return { value: { vwap: av, date, bars: Number(a.value.bars) || 0 }, builtAt: Number(a.stamp.observedAt || 0) };
    }
    return null;
}

/** 종목·목표일별 60초에 Intrinio 조회 1회. 보조 조회까지 한 흐름으로 합치고 첫 429에서 중단한다. */
function fetchTargetSessionVwap(ticker: string, date: string): Promise<SessVwap | null> {
    const key = vwapCacheKey(ticker, date);
    const pending = vwapFetches.get(key);
    if (pending) return pending;
    const ctx = newBgCtx('vwap:session-refresh', { noRetry429: true, tripOn429: true });
    const p = runWithBg(ctx, async (): Promise<SessVwap | null> => {
        try {
            // 잠금 경합 시 Intrinio를 추가 호출하지 않는다. 장애는 전체 복구를 중단하고 잠금은 TTL까지 유지한다.
            if (await upstashMeterStore.setNxEx(`vwap:chartrefresh:${ticker}:${date}`, '1', 60)) {
                try {
                    const fresh = await getRegularSessionMinuteBars(ticker, date);
                    const r = targetVwapFromBars(fresh, date);
                    if (r) {
                        const builtAt = Date.now();
                        // 정규장 봉만 담은 복구본으로 화면용 차트 캐시(PRE·POST 포함)를 덮지 않는다.
                        await setInCache(key, { data: fresh, _builtAt: builtAt }, 600).catch(() => false);
                        await saveSessionArchive('vwap', ticker, date, r, { observedAt: builtAt }).catch(() => 'error');
                        return r;
                    }
                } catch {
                    // callIntrinio가 429를 삼키거나 정규화해도 공유 문맥의 중단 표식은 남는다.
                }
            } else {
                const found = await readTargetSessionVwap(ticker, date);
                if (found) return found.value;
            }
            if (ctx.tripped) return null;
            return await getRealtimeSessionVwap(ticker, date);
        } catch { return null; }
    });
    vwapFetches.set(key, p);
    void p.finally(() => { vwapFetches.delete(key); });
    return p;
}

async function resolveTargetSessionVwap(ticker: string, nowMs: number = Date.now(), cacheHit = false): Promise<SessVwap | null> {
    const date = shownRegularSessionDate(nowMs);
    const found = await readTargetSessionVwap(ticker, date);
    if (found) {
        const phase = cashSessionPhaseAt(nowMs);
        if ((phase === 'regular' || phase === 'after-close') && nowMs - found.builtAt > 120_000) {
            afterResponse(async () => { await fetchTargetSessionVwap(ticker, date); });
        }
        return found.value;
    }
    // 캐시 적중·정규장은 저장본만 읽는다. 진행 중 공급사 조회·잠금·타이머를 기다리지 않는다.
    if (cacheHit || cashSessionPhaseAt(nowMs) === 'regular') {
        const realtime = await readRealtimeSessionVwap(ticker, date, nowMs);
        afterResponse(async () => { await fetchTargetSessionVwap(ticker, date); });
        if (!realtime && cashSessionPhaseAt(nowMs) === 'regular') {
            // 기존 날짜별 차트·분봉 캐시·세션 보관본만 읽는다. 직전장 공급사 조회는 추가하지 않는다.
            return (await readTargetSessionVwap(ticker, etLastClosedSessionDate(nowMs)))?.value ?? null;
        }
        return realtime;
    }
    // 장외 콜드 요청은 기존처럼 같은 날짜의 완료 분봉을 직접 확보한다.
    return fetchTargetSessionVwap(ticker, date);
}
 // 12h — 장 마감~다음 개장을 건너뛸 만큼

/**
 * 옛 정상값 위에 «이번에 새로 받아 낸 값»만 덮는다.
 * 스칼라만 본다 — 중첩 객체를 통째로 바꾸면 반쯤 채워진 이번 응답이
 * 온전한 옛 값을 도로 지운다(그 실수를 크론에서 이미 한 번 했다).
 */
function mergeFreshOverStale(stale: any, fresh: any): any {
    const out: any = { ...stale };
    for (const [k, v] of Object.entries(fresh || {})) {
        if (v === null || v === undefined) continue;
        if (Array.isArray(v)) { if (v.length) out[k] = v; continue; }
        if (typeof v === 'object') {
            const inner: any = { ...(stale?.[k] || {}) };
            for (const [k2, v2] of Object.entries(v as any)) {
                if (v2 === null || v2 === undefined) continue;
                if (typeof v2 === 'number' && v2 === 0 && inner[k2]) continue; // 0 은 «없음»일 때가 많다
                inner[k2] = v2;
            }
            out[k] = inner;
            continue;
        }
        if (typeof v === 'number' && v === 0 && stale?.[k]) continue;
        out[k] = v;
    }
    if (cashSessionPhaseAt(Date.now()) === 'regular') {
        // VWAP·날짜는 한 벌. 늦게 온 직전장 값이 이미 확보한 당일 값을 덮지 않는다.
        const oldVwap = dropStaleLiveVwap(stale);
        const newVwap = dropStaleLiveVwap(fresh);
        const picked = oldVwap?.vwap != null && (newVwap?.vwap == null || oldVwap.vwapDate > newVwap.vwapDate)
            ? oldVwap : newVwap;
        out.vwap = picked?.vwap ?? null;
        out.vwapDate = picked?.vwapDate ?? null;
    }
    return out;
}

/**
 * ★★ 옵션 레벨(맥스페인·콜월·풋플로어·핀존·감마플립)은 «한 벌»로 다룬다  [2026-09-25]
 *
 * [사고] Command 화면 MU MAX PAIN $1000 — 구조 API 는 $1020, 나스닥 공개 체인으로 직접 계산해도 $1020.
 *   이 라우트는 맥스페인을 자기 체인(CentralDataHub._fetchOptionsChain)으로 계산하고 콜월·풋플로어·
 *   감마플립은 구조(getStructureData)에서 가져와, «두 계산»을 한 응답에 섞고 있었다. 둘은 같은 Redis 키
 *   (polygon:snapshot:probe)를 «다른 때» 읽는데, 그 키를 쓰는 쪽이 둘(수집기 Lambda·온디맨드)이라
 *   서로 다른 날의 미결제약정을 볼 수 있었다(MU: 이 라우트 9/23 EOD · 구조 9/24 EOD).
 *   게다가 폴백 콜월·풋플로어는 정의도 달랐다(전 행사가 최대 OI ↔ 현물 ±20% 안 최대 OI).
 *
 * [규칙] 구조 결과가 있으면 다섯 값을 모두 그 «한 벌»에서 가져오고, 어느 만기·며칠 자 체인인지
 *   (levelsExpiration·levelsChainDate)와 출처(levelsSource)를 싣는다. 구조가 비었을 때만 이 라우트의
 *   체인으로 «같은 정의»로 계산하고, 그때도 만기·출처를 밝힌다. 화면·공유카드·AI 문구는 이 값을
 *   그대로 쓴다 — 다시 계산하지 않는다.
 */
/** structureService 와 같은 정의의 콜월·풋플로어(현물 ±20% 안 최대 OI) — 구조가 비었을 때만 쓴다. */
function bandedWalls(chain: any[] | undefined, spot: number): { callWall: number | null; putFloor: number | null } {
    if (!(spot > 0) || !Array.isArray(chain)) return { callWall: null, putFloor: null };
    let cw = 0, cwOi = -1, pf = 0, pfOi = -1;
    for (const c of chain) {
        const k = Number(c?.details?.strike_price), oi = c?.open_interest, t = c?.details?.contract_type;
        if (!(k > 0) || typeof oi !== 'number') continue;
        if (t === 'call' && k > spot && k <= spot * 1.2 && oi > cwOi) { cwOi = oi; cw = k; }
        if (t === 'put' && k < spot && k >= spot * 0.8 && oi > pfOi) { pfOi = oi; pf = k; }
    }
    return { callWall: cw || null, putFloor: pf || null };
}

/**
 * ★★ [2026-09-29] 화면으로 나가는 레벨은 구조 한 벌뿐 — 구조가 비면 «없음»(null).
 *   9/28 운영: 벤더가 비면 아래 AWS 폴백이 DynamoDB GEX 이력(수집 Lambda: 가격 범위 없는 최대 OI 벽·
 *   «벽 중간값» 감마플립)을 구조 결과에 주입했고, 그 값이 dynamodb-gex 라벨로 화면에 나갔다(MU 풋플로어 60 류).
 *   자기 체인으로 «같은 정의»를 다시 계산하는 것도 다른 생산자다(체인 판본이 구조와 다를 수 있다 — 9/25 MU 1000 vs 1020).
 *   정의 게이트(structureService.gateLevels)를 계산 현물·지금 현물 두 번 거친다.
 */
function pickOptionLevels(structureResult: any, spot: number | null) {
    const d = displayLevels(levelsFromStructure(structureResult), spot, 'live/ticker');
    return { ...d, levelsSource: d.levelsSource as string | null };
}

/**
 * ★★ [2026-09-30] 출구 — 레벨은 요청 시작 때 읽어 둔 판본 한 벌(structureService 공용 층)을 «이 응답의 가격» 기준으로.
 *   캐시 적중(60초 응답 캐시)·새 계산·마지막 정상본 병합 모두 여기를 지난다 — 응답 캐시에 굳은 옛 판본 레벨이 나가지 않는다.
 *   (9/30 00:16 KST 운영: 이 문은 60초 응답 캐시에 굳은 레벨을 내 다른 문과 판본이 갈렸다 — AMD·LMT·CRWD·META)
 */
async function withExitLevels(payload: any, finishLevels: () => Promise<Map<string, OptionLevels>>, ticker: string, basis?: Promise<Map<string, import('@/lib/optionMetrics').OptionMetrics>>, includeAlpha = true): Promise<any> {
    payload = dropStaleLiveVwap(payload);
    if (payload?.session === 'CLOSED') {
        const asOf = priceAsOfET('CLOSED', payload.prices?.regularDate ?? payload.baseline?.shownSessionET ?? null, null, Date.now());
        const close = payload.prices?.regularCloseToday;
        const prev = payload.prices?.prevRegularClose;
        const frac = typeof close === 'number' && typeof prev === 'number' && prev > 0 ? (close - prev) / prev : null;
        payload = { ...payload, timestampET: asOf, display: { ...payload.display, asOfET: asOf },
            changesFrac: { ...payload.changesFrac, REG: frac }, changesPct: { ...payload.changesPct, REG: frac == null ? null : Math.round(frac * 10000) / 100 } };
    }
    if (!payload?.flow || typeof payload.flow !== 'object') return payload;
    let lv: OptionLevels | undefined;
    try { lv = (await finishLevels()).get(ticker); } catch { lv = undefined; }
    const metrics = await (basis ?? readOptionMetrics([ticker]));
    const m = metrics.get(ticker);
    lv = editionLevels(m, lv) ?? undefined;
    const fallbacks = new Map([[ticker, { ...payload.flow, alphaSnapshot: payload.alpha }]]);
    const alpha = includeAlpha ? (await readOptionAlpha([ticker], metrics, fallbacks)).get(ticker) ?? null : null;
    const flow = applyOptionMetrics({ ...payload.flow }, m);
    // 레거시 gamma도 같은 구조 판본의 달러 감마를 운반한다. 별도 체인의 콜−풋 감마는 반대 규약·다른 단위였다.
    flow.gamma = flow.netGex;
    flow.oiPcr = m?.pcr ?? null;
    // ★ [2026-10-20 NB1] 수집 행에 OI 수량(콜·풋)이 없으면(SPY·QQQ 장중) «같은 범위»의 대체를 읽는다 — /api/app/oi-pcr 와 같은 규칙(oiRowHasQuantities)·같은 순서:
    //   옵션 EOD 35일 합계 → 체인 35일 합산 저장본(oi-pcr 가 만든다). 검사는 services/oiNear35Fallback 한 곳.
    //   수량이 있으면 행이 정본 — 콜 0·풋 100 처럼 P/C 만 못 내는 행을 대체로 덮지 않는다(oi-pcr 카드와 같은 근거, 관문 10200339 ②).
    //   읽기만 한다(공급사 호출 없음)·0.8초 상한. 대체가 없으면 행의 값(없으면 null — 앱 OPI «—», 0 으로 메우지 않는다). 기준·OI 기준일(D−1)을 함께 싣는다.
    if (!optionMetricsRowHasOi(m)) {
        const fb = await Promise.race([
            Promise.resolve().then(async () => {
                const v = await readOi35Fallback(ticker);
                if (v) return { pcr: v.pcr, basis: v.basis as string, oiDate: v.oiDate as string | null, recordDate: v.recordDate as string | null };
                // [2026-10-20 SPY 장중 결측 핫픽스] 대체가 모두 없으면 /api/app/oi-pcr 와 같은 «직전 정상값»(같은 35일 정의·기준일) — Flow OPI «—» 방지
                const lg = await readLastGoodOi(ticker);
                return lg ? { pcr: lg.pcr, basis: lg.basis as string, oiDate: lg.oiDate, recordDate: lg.eodDate, lastGoodAsOf: lg.asOf } : null;
            }).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
        ]);
        if (fb && typeof fb.pcr === 'number' && Number.isFinite(fb.pcr) && fb.pcr >= 0) {
            flow.oiPcr = fb.pcr;
            flow.oiPcrBasis = fb.basis;
            flow.oiPcrDate = fb.oiDate;
            flow.oiPcrRecordDate = fb.recordDate;
            // 직전 정상값이면 그 값의 시각(행 시각 또는 레코드 마감)을 그대로 싣는다 — 기준 시각을 잃지 않게(관문 10202338 ②)
            if ('lastGoodAsOf' in fb && typeof fb.lastGoodAsOf === 'number') {
                flow.optionsAsOf = fb.lastGoodAsOf;
                flow.oiPcrAsOf = fb.lastGoodAsOf;
                flow.oiPcrLastGood = true;
            }
        }
    }
    const spot = Number(payload.price) > 0 ? Number(payload.price) : (Number(payload.prevClose) > 0 ? Number(payload.prevClose) : null);
    const d = displayLevels(lv, spot, 'live/ticker');
    return {
        ...payload,
        alpha,
        flow: {
            ...flow,
            maxPain: d.maxPain, callWall: d.callWall, putFloor: d.putFloor, pinZone: d.pinZone, gammaFlipLevel: d.gammaFlipLevel,
            // [2026-10-04] 감마 판정 유형(EXACT·ALL_LONG·ALL_SHORT·NO_DATA·null) — 플립이 없을 때 롱/숏을 화면이 지어내지 않게(추가 필드·기존 필드 그대로)
            gammaFlipType: gammaFlipTypeOf(lv, d, spot),
            flipDirection: flipDirectionOf(lv?.levelProfile, d.gammaFlipLevel),
            levelsExpiration: d.levelsExpiration, levelsChainDate: d.levelsChainDate, levelsSource: d.levelsSource,
            levelsAsOf: d.levelsAsOf ?? null, levelsDropped: d.levelsDropped, levelsReselected: d.levelsReselected,
            // 가린다면 그 까닭과 기준일(2026-10-03 — 공급사 체인 지연 · 그 밖) — 판본 한 벌의 것 그대로
            levelsStaleReason: d.levelsStaleReason ?? null, levelsStaleAsOf: d.levelsStaleAsOf ?? null,
        },
    };
}

/**
 * 알파 점수 입력용(화면에 나가지 않는다) — 2026-09-25 규칙 그대로 둔다. 점수 입력을 바꾸는 것은
 * 점수 작업이라 이번 범위 밖이다(구조가 빌 때만 이 라우트 체인·DynamoDB 로 채운다).
 */
function pickAlphaLevels(structureResult: any, flowData: any, spot: number | null) {
    const sr = structureResult || {};
    // 구조가 계산에 성공했으면(맥스페인이 타당성 게이트에 걸려 비더라도) 전부 그 한 벌에서 — 섞지 않는다.
    // 매핑은 structureService.levelsFromStructure 하나뿐이다(다른 문들도 같은 함수를 쓴다).
    // 점수 입력은 예전 규칙 그대로 — 맥스페인·콜월·풋플로어가 다 빈 구조는 «없음»으로 보고 아래 폴백으로 간다
    //   ([2026-09-30] levelsFromStructure 는 화면용으로 «전부 null 인 한 벌»을 돌려주게 됐다 — 점수 입력은 바꾸지 않는다).
    const srHasAny = sr.maxPain != null || sr.levels?.callWall != null || sr.levels?.putFloor != null;
    const lv = srHasAny ? levelsFromStructure(sr, spot) : null;
    if (lv) return { ...lv, levelsSource: lv.levelsSource as string | null };
    const fd = flowData || {};
    const fromDynamo = !!fd._awsFallback;
    // DynamoDB 폴백은 한 레코드(GEX 이력)에서 나온 값끼리만 쓴다. 체인 폴백은 구조와 같은 정의로 다시 계산한다.
    const walls = fromDynamo ? { callWall: fd.callWall ?? null, putFloor: fd.putFloor ?? null } : bandedWalls(fd.rawChain, Number(spot));
    const hasAny = fd.maxPain != null || walls.callWall != null || walls.putFloor != null;
    return {
        maxPain: fd.maxPain ?? null,   // 위 flowData 에서 이미 sanitize 됐다
        callWall: sr.levels?.callWall ?? walls.callWall,
        putFloor: sr.levels?.putFloor ?? walls.putFloor,
        pinZone: fd.maxPain ?? null,
        gammaFlipLevel: sr.gammaFlipLevel ?? null,
        levelsExpiration: fromDynamo ? null : (fd.weeklyExpiration || null),
        levelsChainDate: fromDynamo ? null : (fd.dataFreshness?.chainDate ?? null),
        levelsSource: (hasAny ? (fromDynamo ? 'dynamodb-gex' : 'flow-chain') : null) as string | null,
    };
}

// ★ [2026-09-25] 시간외 칸은 옛 정상값에서 가져오지 않는다 → keepSessionScopedFresh (services/extendedSessionClose.ts)
// ⚠️ 응답 모양이 바뀌면 **반드시 이 버전을 올린다.** 안 올리면 옛 페이로드가
//    그대로 나가서 새 필드가 «조용히» 빠진다(2026-08-30 에 두 번 겪었다).
//    v2 = 다크풀(FINRA) 필드 추가 2026-08-31
//    v3 = PRE 기준선 한 세션 밀림 수정 2026-08-31 (값이 바뀐다 → 옛 캐시 폐기)
//    v4 = 옵션 레벨 한 벌 + levelsExpiration·levelsChainDate·levelsSource 2026-09-25 (값·모양이 바뀐다)
//    v5 = 레벨은 구조 한 벌뿐(없으면 null)·정의 게이트·levelsDropped 2026-09-29 (값이 바뀐다)
//    v4' = (㊺ 브랜치) 시간외 PRE/POST 를 세션·날짜·체결 테이프로 고른다 2026-09-25 (값·필드가 바뀐다)
//    v6 = 레벨 판본 + 시간외 세션·날짜 둘 다(두 브랜치 통합) — ⚠️ 프리뷰와 운영은 같은 Redis 를 쓴다(올리지 않으면 옛 코드가 쓴 값을 읽는다)
//    RSI 메타데이터는 필드로 추가한다. 운영 응답 캐시 키는 유지한다.
function tickerCacheKey(ticker: string): string {
    return `flow:ticker:v7:${ticker}`;
}

/** 계산·캐시·last-good 병합이 끝난 출구에서 전송할 체인만 제외한다. */
function tickerPayloadForResponse(payload: any, noChain: boolean): any {
    if (!noChain || !payload?.flow) return payload;
    const { rawChain: _rawChain, allExpiryChain: _allExpiryChain, ...flow } = payload.flow;
    return { ...payload, flow };
}

/**
 * [2026-12-24] 정규장 응답 마감 시간 — 공급사가 느리면 새 계산이 함수 시간 초과까지 끝나지 않아, 끝난 뒤에만 쓰이던 마지막 정상본이 소용없었다.
 *   PREPARE 까지 안 끝나면 정상본에 오늘 체결을 얹어 준비하고 ANSWER 에 답한다. 새 계산은 응답 뒤에 끝나 캐시에 들어간다.
 *   쓸 정상본이 없으면(lateResponse null) 예전처럼 새 계산을 기다린다.
 */
const PREPARE_MS = 4500;
const ANSWER_MS = 7000;

/** 마지막 정상본의 «가격»이 오늘 정규장 것인가 — 계산 시각과 체결 시각을 둘 다 본다(병합본은 세션·날짜 필드만 오늘일 수 있다) */
function isTodayRegularPayload(p: any, nowMs: number): boolean {
    const today = shownRegularSessionDate(nowMs);   // 정규장 중에는 오늘(ET)이다
    const goodAt = Number(p?._goodAt || 0);
    const m = /^(\d{2})\/(\d{2})\/(\d{4}), (\d{2}):(\d{2})$/.exec(String(p?.timestampET ?? ''));
    return p?.session === 'REG' && goodAt > 0 && shownRegularSessionDate(goodAt) === today && cashSessionPhaseAt(goodAt) === 'regular'
        && !!m && `${m[3]}-${m[1]}-${m[2]}` === today && Number(m[4]) * 60 + Number(m[5]) >= 570;
}

/** 다른 날·다른 세션 정상본에서 가격에 매인 값을 덜어 낸다. 날짜가 붙은 VWAP·옵션 레벨·회사 이름은 남는다. */
function withoutPrices(p: any): any {
    const blank = (o: any) => Object.fromEntries(Object.keys(o || {}).map((k) => [k, null]));   // 응답 모양은 지킨다
    return { ...p, price: null, changePct: null, prevClose: null, timestampET: null, quote: null, calc: blank(p.calc), baseline: blank(p.baseline),
        display: blank(p.display), changesFrac: blank(p.changesFrac), changesPct: blank(p.changesPct), prices: blank(p.prices), extended: blank(p.extended) };
}

async function lateResponse(req: NextRequest): Promise<Response | null> {
    const ticker = req.nextUrl.searchParams.get('t')?.toUpperCase();
    if (!ticker) return null;
    const skipAlpha = req.nextUrl.searchParams.get('skip_alpha') === '1';
    const noChain = req.nextUrl.searchParams.get('chain') !== 'full';
    const nowMs = Date.now();
    if (cashSessionPhaseAt(nowMs) !== 'regular') return null;
    const today = shownRegularSessionDate(nowMs);
    const { readRegularEvidence, lateTickerPayload } = await import('@/services/regularRescue');
    const pre = prefetchLevelsWithKeys([ticker], [lastGoodKey(ticker, skipAlpha, noChain)]);
    const [[lastGood], evidence, [preFinal], [preRecalled]] = await Promise.all([
        pre.extras, readRegularEvidence([ticker], nowMs),
        peekExtendedSessionCloses([ticker], today, 'pre'), recallProvisionalPreCloses([ticker], today),
    ]);
    if (!lastGood || !isUsableTickerCache(lastGood).ok) return null;
    let payload = lateTickerPayload(lastGood, evidence.get(ticker), {
        sameDay: isTodayRegularPayload(lastGood, nowMs), nowMs,
        pre: pickRegularPreClose({ today, final: preFinal, recalled: preRecalled }),
    });
    if (!payload) return null;
    // 저장본의 날짜 규칙은 응답 캐시와 같다 — VWAP 은 날짜로, RSI 는 계산일로 다시 검사한다
    payload = dropStaleLiveVwap(payload);
    if (!payload.display?.rsi14Date || !isCurrentDailyRsiDate(payload.display.rsi14Date, dailyRsiWindow().to)) {
        payload = { ...payload, display: { ...payload.display, rsi14: null, rsi14Date: null } };
    }
    const r = await resolveTargetSessionVwap(ticker, nowMs, true);
    if (r && (payload.vwap == null || r.date >= payload.vwapDate)) payload = { ...payload, vwap: r.vwap, vwapDate: r.date };
    return new Response(JSON.stringify(tickerPayloadForResponse(await withExitLevels(payload, pre.finish, ticker, undefined, !skipAlpha), noChain)), {
        status: 200,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0, must-revalidate',
            'X-Cache': 'STALE'
        }
    });
}

export async function GET(req: NextRequest) {
    const startedAt = Date.now();
    const work = computeResponse(req);
    if (cashSessionPhaseAt(startedAt) !== 'regular') return work;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Response>((resolve) => {
        timer = setTimeout(async () => {
            try {
                const res = await lateResponse(req);
                if (res) timer = setTimeout(() => resolve(res), Math.max(0, startedAt + ANSWER_MS - Date.now()));
            } catch { /* 준비 실패 = 예전처럼 새 계산을 기다린다 */ }
        }, PREPARE_MS);
    });
    try {
        return await Promise.race([work, late.then((res) => {
            afterResponse(() => work.then(() => undefined, () => undefined));
            return res;
        })]);
    } finally {
        clearTimeout(timer);
    }
}

async function computeResponse(req: NextRequest): Promise<Response> {
    const t = req.nextUrl.searchParams.get('t');
    if (!t) {
        return new Response(JSON.stringify({ error: "Missing ticker" }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    const ticker = t.toUpperCase();
    // [PERF] Flow page skip_alpha mode — skips 5 alpha-only APIs + alpha calculation
    const skipAlpha = req.nextUrl.searchParams.get('skip_alpha') === '1';
    // 기본 응답은 체인 두 필드만 제외한다. 체인을 읽는 소비처는 chain=full 로 요청한다.
    // flowData 원본으로 계산하는 요약값·Alpha 는 그대로 유지한다(chain=0 도 계속 지원).
    const noChain = req.nextUrl.searchParams.get('chain') !== 'full';

    // XS display switch: warm the XS map BEFORE any alpha computation — a cold
    // serverless instance would otherwise compute raw V8 and cache it into
    // flow:ticker:* for 60s (score-consistency directive 2026-08-07).
    await ensureXsScores();

    // [PERF] Check Redis cache first — returns in ~0.1s if cache hit
    // Use separate cache key for skip_alpha to avoid serving incomplete data to full callers
    // ⚠️ 체인 유무로 응답 «모양»이 달라진다 → 캐시를 반드시 분리한다.
    //    섞이면 Command 가 캐시에 넣은 체인 없는 응답을 Flow 가 받아 차트가 빈다.
    const cacheKey = skipAlpha
        ? (noChain ? `flow:ticker:lite:nochain:v7:${ticker}` : `flow:ticker:lite:full:v7:${ticker}`)
        : (noChain ? `flow:ticker:nochain:v7:${ticker}` : tickerCacheKey(ticker));
    // 옵션 레벨 판본과 응답 캐시를 Redis 한 번(mget)으로 읽는다 — 출구에서 판본으로 덮는다(캐시 적중·새 계산 모두).
    const optionBasis = readOptionMetrics([ticker]);
    const pre = prefetchLevelsWithKeys([ticker], [cacheKey]);
    const finishLevels = pre.finish;
    try {
        const cached = (await pre.extras)[0] ?? null;
        const verdict = isUsableTickerCache(cached);
        if (cached && !verdict.ok) {
            // 캐시를 «버리고» 새로 계산한다. 이유를 남긴다 — 조용히 넘어가면
            // 다음에 또 같은 것을 찾느라 하루를 쓴다.
            console.warn(`[live/ticker] 캐시 거부 ${ticker} — ${verdict.why}`);
        }
        if (cached && verdict.ok) {
            console.log(`[live/ticker] CACHE HIT for ${ticker}${skipAlpha ? ' (lite)' : ''}`);
            let checked = dropStaleLiveVwap(cached);
            // RSI 세션만 다르다고 캐시 전체를 버리면 공급사 호출이 늘어난다.
            // 계산 날짜가 있는 저장본만 검사한다. 무표식 운영 저장본은 기존 TTL 동안 운반한다.
            // 완료 세션 일봉 도착 전(마감 직후)에는 직전 거래일 계산도 유효하다 — 새 계산도 같은 값을 낸다.
            if (checked.display?.rsi14Date && !isCurrentDailyRsiDate(checked.display.rsi14Date, dailyRsiWindow().to)) {
                checked = { ...checked, display: { ...checked.display, rsi14: null } };
            }
            if (checked.vwap == null || cashSessionPhaseAt(Date.now()) === 'regular') {
                const r = await resolveTargetSessionVwap(ticker, Date.now(), true);
                if (r && (checked.vwap == null || r.date >= checked.vwapDate)) {
                    checked = { ...checked, vwap: r.vwap, vwapDate: r.date };
                }
            }
            return new Response(JSON.stringify(tickerPayloadForResponse(await withExitLevels({ ...checked, _cached: true, _cachedAt: cached.tsServer }, finishLevels, ticker, optionBasis, !skipAlpha), noChain)), {
                status: 200,
                headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-store, max-age=0, must-revalidate',
                    'X-Cache': 'HIT'
                }
            });
        }
    } catch (e) {
        console.warn(`[live/ticker] Redis cache check failed for ${ticker}, proceeding without cache`);
    }

    const serverTs = Date.now();
    const seq = serverTs;

    // [S-52.2.3] Reliable ET timezone handling using Intl.DateTimeFormat
    const now = new Date();
    const etFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
        weekday: 'short'
    });
    const parts = etFormatter.formatToParts(now);
    const getPart = (type: string) => parts.find(p => p.type === type)?.value || '';

    const etYear = parseInt(getPart('year'));
    const etMonth = parseInt(getPart('month'));
    const etDay = parseInt(getPart('day'));
    const etHour = parseInt(getPart('hour')) || 0;
    const etMin = parseInt(getPart('minute')) || 0;
    const etWeekday = getPart('weekday');
    const isWeekend = etWeekday === 'Sat' || etWeekday === 'Sun';

    const todayStr = `${etYear}-${String(etMonth).padStart(2, '0')}-${String(etDay).padStart(2, '0')}`;

    // Calculate yesterday in ET (handle month/year boundaries)
    const todayET = new Date(Date.UTC(etYear, etMonth - 1, etDay, 12, 0, 0)); // noon UTC for safe date math
    const yesterdayET = new Date(todayET);
    yesterdayET.setUTCDate(yesterdayET.getUTCDate() - 1);
    const yesterdayStr = `${yesterdayET.getUTCFullYear()}-${String(yesterdayET.getUTCMonth() + 1).padStart(2, '0')}-${String(yesterdayET.getUTCDate()).padStart(2, '0')}`;

    // 30 days ago for RSI14 calculation (need at least 15 data points)
    const thirtyDaysAgoET = new Date(todayET);
    thirtyDaysAgoET.setUTCDate(thirtyDaysAgoET.getUTCDate() - 30);
    const thirtyDaysAgoStr = `${thirtyDaysAgoET.getUTCFullYear()}-${String(thirtyDaysAgoET.getUTCMonth() + 1).padStart(2, '0')}-${String(thirtyDaysAgoET.getUTCDate()).padStart(2, '0')}`;

    // [SSOT] Use CentralDataHub/MarketStatusProvider for Session Logic (Handles Holidays/Weekends correctly)
    const marketStatus = await CentralDataHub.getMarketStatus();
    let session: SessionType = "CLOSED";
    const sRaw = marketStatus.session;
    if (sRaw === "pre") session = "PRE";
    else if (sRaw === "regular") session = "REG";
    else if (sRaw === "post") session = "POST";
    else session = "CLOSED";

    const etStr = `${etMonth}/${etDay}/${etYear}, ${etHour}:${String(etMin).padStart(2, '0')}`;

    // Fetch Core Data
    const snapshotUrl = `${MASSIVE_BASE_URL}/v2/snapshot/locale/us/markets/stocks/tickers/${ticker}?apiKey=${MASSIVE_API_KEY}`;
    // [S-52.2.3] Use proper date strings for agg API (not timestamps)
    // 기존 일봉 한 번으로 RSI warm-up도 확보한다. 별도 지표 공급사 호출 없음.
    const rsiWindow = dailyRsiWindow(serverTs);
    const aggUrl = `${MASSIVE_BASE_URL}/v2/aggs/ticker/${ticker}/range/1/day/${rsiWindow.from}/${todayStr}?adjusted=true&sort=desc&limit=500&apiKey=${MASSIVE_API_KEY}`;

    const [snapshotRes, aggRes, detailsRes] = await Promise.all([
        fetchMassiveWithRetry(snapshotUrl),
        fetchMassiveWithRetry(aggUrl),
        fetchMassiveWithRetry(`${MASSIVE_BASE_URL}/v3/reference/tickers/${ticker}?apiKey=${MASSIVE_API_KEY}`)
    ]);

    // Get company name from ticker details
    const companyName = detailsRes.data?.results?.name || ticker;

    // [Fix] Determine Last Trading Day from Aggregates to safely fetch OC (Open-Close)
    // This ensures we get Friday's Pre/Post data even on a Sunday.
    const dailyRows = aggRes.data?.results || [];
    // 마감 직후 완료 세션 일봉이 아직 없으면 직전 거래일까지로 계산한다(빈칸 방지). rsi14Date = 실제 계산일.
    const { rsi14, date: rsi14Date } = dailyRsi14Latest(dailyRows, rsiWindow.to);
    // 가격 기준선·OC·3D 반환은 이전과 같은 «어제까지 20봉»을 유지한다.
    const historicalResults = dailyRows.filter((r: any) => {
        if (!Number.isFinite(new Date(r.t).getTime())) return false;
        const date = new Date(r.t).toISOString().slice(0, 10);
        return date >= thirtyDaysAgoStr && date <= yesterdayStr;
    }).slice(0, 20);
    let ocDateStr = todayStr;

    // Use the most recent trading day from history if available
    if (historicalResults.length > 0 && historicalResults[0].t) {
        // Simple formatter for the agg timestamp (which is UTC midnight usually, but safe for YYYY-MM-DD)
        const dateObj = new Date(historicalResults[0].t);
        // Polygon Agg timestamps are UTC. 
        // We need YYYY-MM-DD. 
        const y = dateObj.getUTCFullYear();
        const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dateObj.getUTCDate()).padStart(2, '0');
        ocDateStr = `${y}-${m}-${d}`;
    } else {
        // Fallback logic if agg failed
        ocDateStr = yesterdayStr;
    }

    // [PERF] Phase 1 results - extract snapshot data immediately
    let S = snapshotRes.data?.ticker || {};
    // [2026-12-24] 정규장인데 실시간이 실패해 저장본·일봉으로 채운 스냅샷 — 어제 체결·어제 등락이 오늘 값으로 나가고 캐시에 앉지 않게 한다
    if (session === "REG" && (!S.lastTrade?.p || S._rtStale || S.lastTrade.basis === 'eod_close')) {
        try {
            const { repairTickerSnapshot } = await import('@/services/regularRescue');
            S = await repairTickerSnapshot(ticker, S, Date.now());
        } catch { /* 고치지 못하면 받은 그대로 */ }
    }
    // 목표 정규장 날짜의 차트·분봉·보관본만 사용한다. 모두 없으면 잠금 아래 같은 날짜를 직접 확보한다.
    const chartVwapP = resolveTargetSessionVwap(ticker, serverTs);

    // ══════════════════════════════════════════════════════════════
    // 기준선(전일 종가) 판정  ★ [2026-08-29 수정]
    //
    // [무엇이 틀렸었나]  aggregates 의 **최신 행을 무조건** 기준선으로 썼다.
    //   그런데 그 범위는 `~yesterdayStr` 로 끝나고, 장 마감 후·주말에는
    //   «yesterday» 가 곧 **화면에 표시 중인 세션**이다.
    //   → 금요일 종가에서 금요일 종가를 빼게 되어 등락률이 0 에 수렴했다.
    //   실측(2026-08-29 토, 프로덕션):
    //     NVDA  실제 −4.57% → 표시 +0.01%
    //     GOOGL 실제 +1.74% → 표시 +0.04%
    //     TSLA  실제 −1.71% → 표시 +0.01%
    //
    // [올바른 규칙]  기준선은 «표시 중인 세션의 **직전** 세션» 종가다.
    //   스냅샷이 날짜로 판정해 실어 보내는 `_intrinio.prevClose` 가 정본이고
    //   (services/intrinioClient.resolveSessionPrices · 세션 4종 테스트 통과),
    //   없을 때만 aggregates 를 쓰되 **표시 세션과 같은 날짜 행은 건너뛴다.**
    // ══════════════════════════════════════════════════════════════
    let prevRegularClose: number | null = null;
    let prevPrevRegularClose: number | null = null;
    // 휴장일에 «마지막 정규장의 공식 종가». 아래 CLOSED 분기에서 표시가로 쓴다.
    let regularCloseHoliday: number | null = null;
    let baselineHolidayCorrected = false;
    let baselineSource: string = "UNKNOWN";
    // ⚠️ 기준선의 «실제 세션 날짜». 예전엔 달력 −1일을 찍어서 일요일(2026-08-30)처럼
    //    존재하지도 않는 세션이 진단에 남았다. 진단이 틀리면 버그를 못 찾는다.
    let baselineDateET: string | null = null;

    const snapPrev = Number(S._intrinio?.prevClose);
    const snapRegDate: string = S._intrinio?.regularDate || "";
    const aggDateOf = (r: any) => (r?.t ? new Date(r.t).toISOString().slice(0, 10) : "");

    if (Number.isFinite(snapPrev) && snapPrev > 0) {
        prevRegularClose = snapPrev;
        baselineSource = "snapshot._intrinio.prevClose";
        const prevRow = historicalResults.find((r: any) => r?.c === snapPrev && aggDateOf(r) !== snapRegDate);
        baselineDateET = prevRow ? aggDateOf(prevRow) : null;
    } else {
        // 표시 중인 세션과 같은 날짜 행은 기준선이 될 수 없다
        const previousDate = session === "REG" ? prevTradingDate(todayStr) : null;
        const baseIdx = previousDate
            ? historicalResults.findIndex((r: any) => r?.c > 0 && aggDateOf(r) === previousDate)
            : snapRegDate
                ? historicalResults.findIndex((r: any) => r?.c && aggDateOf(r) !== snapRegDate)
                : 0;
        const baseRow = baseIdx >= 0 ? historicalResults[baseIdx] : null;
        if (baseRow?.c) {
            prevRegularClose = baseRow.c;
            baselineSource = snapRegDate ? `prevAgg.c[${baseIdx}]` : "prevAgg.c";
            baselineDateET = aggDateOf(baseRow) || null;
        } else if (S.prevDay?.c) {
            prevRegularClose = S.prevDay.c;
            baselineSource = "snapshot.prevDay.c";
        }
    }

    // 그 직전 세션 (기준선의 기준선)
    const ppIdx = historicalResults.findIndex(
        (r: any) => r?.c && r.c !== prevRegularClose && aggDateOf(r) !== snapRegDate
    );
    if (ppIdx >= 0) prevPrevRegularClose = historicalResults[ppIdx].c;
    else if (historicalResults[1]?.c) prevPrevRegularClose = historicalResults[1].c;

    // ══════════════════════════════════════════════════════════════
    // [2026-08-31] ★ PRE 세션에서 기준선이 «한 세션» 밀려 있었다.
    //
    //   실측(월요일 프리마켓 05:44 ET, 프로덕션):
    //     TSLA  기준선 354.81(목) → 프리 −2.10%   실제는 금요일 348.75 대비 −0.40%
    //     NVDA  기준선 227.98(목) → 프리 −3.86%   실제는 금요일 217.55 대비 **+0.74%**
    //   NVDA 는 **부호까지 뒤집혔다**(하락으로 표시되는데 실제는 상승).
    //   기준선 하나가 틀리면 전 종목이 같은 방식으로 틀린다.
    //
    // [원인]  `_intrinio.prevClose` 는 정의상 «마지막 정규장(regularClose)의 하나 앞»이다.
    //   CLOSED·REG·POST 에서는 그게 곧 «직전 세션»이라 맞다. 그러나 월요일 프리마켓의
    //   직전 세션은 **금요일 정규장 그 자체**(= regularClose)다. 하나 앞을 쓰면 밀린다.
    //
    // [규칙]  기준선 = «표시 중인 세션의 직전 세션» 종가.
    //   PRE 는 아직 오늘 정규장이 없으므로 마지막 정규장 종가가 곧 직전 세션이다.
    //   → prevRegularClose 를 regularClose 로 올리고, 기존 값은 그 앞으로 민다.
    //     그래야 prevChangePct(직전 세션 등락률)도 «금요일의 실제 등락»이 된다.
    // ══════════════════════════════════════════════════════════════
    if (session === "PRE") {
        // 1순위: 스냅샷의 마지막 정규장 종가. 없으면 그 날짜의 일봉을 직접 집는다
        // (값이 없다고 조용히 옛 기준선을 쓰면 부호가 뒤집힌 채로 나간다).
        const lastReg = Number(S._intrinio?.regularClose)
            || Number(historicalResults.find((r: any) => r?.c && aggDateOf(r) === snapRegDate)?.c);
        // regularDate 가 오늘이면 이미 오늘 정규장이 끝난 뒤이므로 밀면 안 된다.
        if (Number.isFinite(lastReg) && lastReg > 0 && snapRegDate && snapRegDate < todayStr) {
            prevPrevRegularClose = prevRegularClose;
            prevRegularClose = lastReg;
            baselineDateET = snapRegDate;
            baselineSource = "snapshot._intrinio.regularClose (PRE=직전 정규장)";
        }
    }

    // ══════════════════════════════════════════════════════════════
    // [2026-09-07 노동절 실측] 휴장일 기준선 오염 — 전 종목이 «보합»으로 나갔다
    //
    //   TSLA  실제 −5.92%  → 화면 −0.05%
    //   MRVL  실제 +7.05%  → 화면 +0.04%
    //   22종목 중 **14종목**이 ±0.0x% 로 표시됐다.
    //
    // [원인] `_intrinio.prevClose` 는 정의상 «마지막 정규장의 하나 앞»이다.
    //   평일 장마감 뒤에는 그게 곧 직전 세션이라 맞다. 그러나 휴장일에는
    //   스냅샷이 굴러가 prevClose 가 «마지막 정규장 그 자체»가 된다.
    //   그러면 표시가(마지막 정규장 종가)와 기준선이 같아져 등락률이 0 이 된다.
    //
    // [지문] baseline.dateET 가 «표시 중인 세션 날짜»와 같거나 그 뒤다.
    //   기준선은 표시 세션보다 반드시 앞이어야 한다 — 아니면 자기 자신과 비교한 것이다.
    //
    // [왜 안 걸렸나] 4종목(MSFT·GOOGL·AMZN·META)은 liveLast 가 없어
    //   changePctFrac 이 null 이 되고 아래 «값 없음» 폴백이 직전 세션 등락률로
    //   메워 우연히 맞았다. 나머지 14종목은 값이 «있어서» 폴백이 안 돌았다.
    //   → 폴백이 마스크하기 전에 기준선 자체를 고친다.
    // ══════════════════════════════════════════════════════════════
    if (session === "CLOSED" || session === "POST") {
        // 배열 순서를 가정하지 않는다 — 날짜로 직접 내림차순 정렬한다.
        const byDateDesc = historicalResults
            .filter((r: any) => Number(r?.c) > 0 && aggDateOf(r))
            .sort((a: any, b: any) => aggDateOf(b).localeCompare(aggDateOf(a)));
        // ⚠️ [2026-09-09] «표시 중인 세션»을 일봉의 최신 행에서 가져오면 안 된다.
        //   휴장 «다음» 거래일에는 일봉에 아직 오늘 행이 없어서, 최신 행이
        //   실제로는 «직전 세션»이다. 그걸 표시 세션으로 착각하면 교정이 한 칸
        //   더 뒤로 가서 전 종목 기준선이 한 세션 밀린다.
        //   실측(9/8 장마감 후): 기준선이 9/4(95.8) 이어야 하는데 9/3(91.67) 이었고
        //   INTC 가 +9.05% 대신 +13.56% 로, TSLA·MU 는 부호까지 뒤집혀 나갔다.
        //   스냅샷의 regularDate 가 «지금 표시 중인 세션»을 직접 말해 주므로 그걸 먼저 본다.
        const shownDate = snapRegDate || aggDateOf(byDateDesc[0]);
        // 값 기반 오염 판정도 «표시 세션의 그 행»과 비교해야 한다.
        // 최신 일봉 행과 비교하면, 오늘 행이 아직 없는 날 정상 기준선을 오염으로 오판한다.
        const shownRow = shownDate ? byDateDesc.find((r: any) => aggDateOf(r) === shownDate) : null;
        const baseDate = baselineDateET || "";
        const contaminated =
            !!shownDate &&
            ((!!baseDate && baseDate >= shownDate) ||
                (prevRegularClose !== null && !!shownRow && Number(shownRow.c) === prevRegularClose));
        if (contaminated) {
            const trueBase = byDateDesc.find((r: any) => aggDateOf(r) < shownDate);
            const trueBasePrev = byDateDesc.find(
                (r: any) => trueBase && aggDateOf(r) < aggDateOf(trueBase),
            );
            if (trueBase?.c) {
                prevPrevRegularClose = trueBasePrev?.c ?? prevPrevRegularClose;
                prevRegularClose = trueBase.c;
                baselineDateET = aggDateOf(trueBase);
                baselineSource = "prevAgg (휴장일 기준선 교정)";
                baselineHolidayCorrected = true;   // warnings 는 아래에서 선언된다
                // 휴장일엔 오늘 정규장이 없으니 «표시가»도 마지막 정규장의 «공식 종가»여야
                // 한다. 굳은 마지막 체결가(liveLast)를 쓰면 종가와 몇 센트 어긋난다.
                if (!regularCloseHoliday && Number(byDateDesc[0]?.c) > 0) {
                    regularCloseHoliday = Number(byDateDesc[0].c);
                }
            }
        }
    }

    const liveLast = S.lastTrade?.p || S.min?.c || null;

    // [PERF] Phase 2: Parallelize OC, Flow, and Structure fetches (~2-3s saved)
    const flowPriceDetect = liveLast || S.day?.c || S.prevDay?.c || 0;

    const fetchOC = async () => {
        let oc = await fetchMassiveWithRetry(`${MASSIVE_BASE_URL}/v1/open-close/${ticker}/${todayStr}?apiKey=${MASSIVE_API_KEY}`);
        // ⚠️ preMarket 은 더 이상 오지 않는다(일봉에 시간외가 없어 null 로 둔다).
        //    그걸 재시도 조건으로 쓰면 매번 한 번씩 더 호출한다 → 종가 유무로 판정.
        if (!oc.success || !oc.data?.close) {
            if (ocDateStr !== todayStr) {
                oc = await fetchMassiveWithRetry(`${MASSIVE_BASE_URL}/v1/open-close/${ticker}/${ocDateStr}?apiKey=${MASSIVE_API_KEY}`);
            } else {
                oc = await fetchMassiveWithRetry(`${MASSIVE_BASE_URL}/v1/open-close/${ticker}/${yesterdayStr}?apiKey=${MASSIVE_API_KEY}`);
            }
        }
        return oc;
    };

    const fetchFlow = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                return await CentralDataHub._fetchOptionsChain(ticker, flowPriceDetect);
            } catch (err: any) {
                if (attempt < 2) {
                    console.warn(`[live/ticker] fetchFlow attempt ${attempt + 1} failed for ${ticker}, retrying...`);
                    await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                } else {
                    console.error(`[live/ticker] fetchFlow FINAL FAIL for ${ticker}:`, err.message);
                    return { dataSource: "NONE", rawChain: [], error: err.message };
                }
            }
        }
    };

    const fetchStructure = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                return await getStructureData(ticker);
            } catch (err: any) {
                if (attempt < 2) {
                    console.warn(`[live/ticker] fetchStructure attempt ${attempt + 1} failed for ${ticker}, retrying...`);
                    await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                } else {
                    console.error(`[live/ticker] fetchStructure FINAL FAIL for ${ticker}:`, err.message);
                    return { squeezeScore: null, squeezeRisk: null, atmIv: null, netGex: null, pcr: null, gammaFlipLevel: null, callWall: null, putFloor: null };
                }
            }
        }
    };

    // [V3 PIPELINE] Fetch realtime-metrics for darkPool/shortVol
    // [FIX] Direct import — eliminates HTTP loopback (50ms→1ms, no cold start penalty)
    const fetchMetrics = async () => {
        try {
            return await fetchRealtimeMetrics(ticker);
        } catch (err: any) {
            console.error(`[live/ticker] fetchRealtimeMetrics FAIL for ${ticker}:`, err.message);
            return null;
        }
    };

    // [V3 PIPELINE] Fetch macro snapshot for regime data (NQ/VIX)
    const fetchMacro = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                return await getMacroSnapshotSSOT();
            } catch (err: any) {
                if (attempt < 2) {
                    console.warn(`[live/ticker] fetchMacro attempt ${attempt + 1} failed, retrying...`);
                    await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
                } else {
                    console.error(`[live/ticker] fetchMacro FINAL FAIL:`, err.message);
                    return null;
                }
            }
        }
    };

    // [V3 PIPELINE] Fetch SMA20 for Momentum pillar
    const fetchSMA20 = async () => {
        try {
            const sma20Url = `${MASSIVE_BASE_URL}/v1/indicators/sma/${ticker}?timespan=day&adjusted=true&window=20&series_type=close&limit=1&apiKey=${MASSIVE_API_KEY}`;
            const res = await fetchMassiveWithRetry(sma20Url);
            return res.data?.results?.values?.[0]?.value ?? null;
        } catch {
            return null;
        }
    };

    // [V5.5+] Fetch MACD for Momentum pillar — trend crossover detection
    const fetchMACD = async () => {
        try {
            const macdUrl = `${MASSIVE_BASE_URL}/v1/indicators/macd/${ticker}?timespan=day&short_window=12&long_window=26&signal_window=9&limit=1&apiKey=${MASSIVE_API_KEY}`;
            const res = await fetchMassiveWithRetry(macdUrl);
            return res.data?.results?.values?.[0] ?? null;
        } catch {
            return null;
        }
    };

    // 다크풀(FINRA 원본) — 벤더와 무관하게 Redis 한 번만 읽는다
    const fetchFinraDarkPool = async () => {
        try {
            const { getDarkPool } = await import('@/services/darkPool');
            return await getDarkPool(ticker);
        } catch { return null; }
    };

    // ★ [2026-09-25] 시간외 «종가»(PRE CLOSE·POST CLOSE)는 통합 체결 테이프에서 가져온다.
    //   먼저 «어느 날짜»의 것인지 정한다 — 날짜 없이 고르면 어제 값이 오늘 자리에 앉는다.
    //   PRE(진행 중)는 아직 종가가 없다. REG·POST 는 오늘, CLOSED 는 화면이 보여주는 정규장 날짜.
    //   애프터 «종가»는 CLOSED 에서만 쓴다(PRE·REG 엔 오늘 애프터가 없고, POST 는 진행 중).
    const extDate = session === "CLOSED" ? shownRegularSessionDate() : todayStr;
    const EXT_CLOSE_BUDGET_MS = 3500;    // 넘기면 이번엔 비우고 뒤에서 계산·저장(다음 요청이 읽는다)
    const extPending: Promise<unknown>[] = [];
    const fetchExtClose = async (kind: "pre" | "post"): Promise<ExtSessionClose | null> => {
        if (kind === "pre" && session === "PRE") return null;
        if (kind === "post" && session !== "CLOSED") return null;
        try {
            const r = await getExtendedSessionCloseWithin(ticker, extDate, kind, EXT_CLOSE_BUDGET_MS);
            if (r.pending) extPending.push(r.pending);
            return r.value;
        } catch {
            return null;
        }
    };

    // [PERF] skip_alpha: skip 5 alpha-only APIs (SMA20, MACD, macro, feargreed, vix3m)
    const [ocRes, flowRes, structureResult, metricsData, macroData, sma20Value, fgCacheData, preCloseRes, macdData, vix3mCacheData, finraDp, postCloseRes] = await Promise.all([
        fetchOC(),
        fetchFlow(),
        fetchStructure(),
        fetchMetrics(),
        skipAlpha ? Promise.resolve(null) : fetchMacro(),
        skipAlpha ? Promise.resolve(null) : fetchSMA20(),
        skipAlpha ? Promise.resolve(null) : getFromCache<{ score: number; rating: string }>('cnn:feargreed').catch(() => null),
        fetchExtClose("pre"),   // 프리마켓 종가 — 그날 마지막 Form T 체결
        skipAlpha ? Promise.resolve(null) : fetchMACD(),  // [V5.5+] MACD for trend crossover
        skipAlpha ? Promise.resolve(null) : getFromCache<{ price: number; changePct: number }>('yahoo:vix3m').catch(() => null),  // [V5.5+] VIX3M for term structure
        fetchFinraDarkPool(),   // 다크풀 — FINRA 규제 원본 (T+1)
        fetchExtClose("post"),  // 애프터마켓 종가 — CLOSED 에서만
    ]);

    const canonicalOptions = completeOptionBasis(await optionBasis, ticker, structureResult);

    // ══════════════════════════════════════════════════════════════
    // ★★ AWS 저장소 폴백  [2026-09-04]
    //
    //   옵션 지표(감마플립·맥스페인·콜월·풋플로어·PCR)는 벤더를 «지금» 부르지
    //   않아도 이미 있다 — flow-harvest Lambda 가 5분마다 유니버스 전체를
    //   계산해 DynamoDB(GEX_HISTORY)에 넣는다. command/unified 가 그걸 읽어서
    //   이 화면에서 유일하게 값이 살아 있던 엔드포인트였다.
    //
    //   그런데 이 라우트는 매 요청마다 벤더를 다시 불렀고, 분당 쿼터(429)에
    //   막히면 «—» 를 내보냈다. 같은 값이 옆 테이블에 있는데.
    //   → 벤더가 비면 DynamoDB 를 읽는다. 사용자 경로의 벤더 의존을 끊는 첫 걸음.
    //   (대표 질문 「AWS 로 할 수 없나」의 답이 이것이다 — 이미 있는 하베스터를 쓴다)
    // ══════════════════════════════════════════════════════════════
    const liveOptionsEmpty = !(structureResult as any)?.gammaFlipLevel && !(structureResult as any)?.pcr
        && !(flowRes as any)?.maxPain && ((flowRes as any)?.dataSource === 'NONE' || !((flowRes as any)?.optionsCount > 0));
    if (liveOptionsEmpty) {
        try {
            const db = await import('@/lib/aws/dynamoDataProvider');
            const gex = await Promise.race([
                latestCollectorGexRow(db, ticker),
                new Promise<null>(r => setTimeout(() => r(null), 2500)),
            ]);
            if (gex && (gex.maxPain || gex.flipLevel || gex.gex)) {
                const sr: any = structureResult || {};
                if (sr.gammaFlipLevel == null && gex.flipLevel) sr.gammaFlipLevel = gex.flipLevel;
                if (sr.pcr == null && gex.pcr) sr.pcr = gex.pcr;
                if (sr.netGex == null && typeof gex.gex === 'number') sr.netGex = gex.gex;
                sr.levels = { ...(sr.levels || {}), callWall: sr.levels?.callWall ?? gex.callWall ?? null, putFloor: sr.levels?.putFloor ?? gex.putFloor ?? null };
                const fr: any = flowRes || {};
                if (fr.maxPain == null && gex.maxPain) fr.maxPain = gex.maxPain;
                if (fr.callWall == null && gex.callWall) fr.callWall = gex.callWall;
                if (fr.putFloor == null && gex.putFloor) fr.putFloor = gex.putFloor;
                if (fr.netGex == null && typeof gex.gex === 'number') fr.netGex = gex.gex;
                fr.dataSource = 'dynamodb-gex';
                fr._awsFallback = true;
                fr._awsAsOf = gex.timestamp || null;   // 언제 계산된 값인지 — 정직하게 실어 보낸다
                console.warn(`[live/ticker] ${ticker} 옵션 지표를 DynamoDB GEX 로 대체 (벤더 비어 있음, 계산시각 ${gex.timestamp ? new Date(gex.timestamp).toISOString() : '?'})`);
            }
        } catch { /* DynamoDB 도 없으면 아래 last-good 병합이 한 번 더 메운다 */ }
    }

    // Phase 2 results - extract OC data and compute derived values
    const OC = ocRes.data || {};

    const hasMarketClosed = session === "POST" || session === "CLOSED";
    const regularCloseToday = hasMarketClosed ? ((baselineHolidayCorrected ? regularCloseHoliday : null) || S.day?.c || OC.close || null) : null;

    // ══════════════════════════════════════════════════════════════
    // ★★ 시간외 값은 «라벨»이 아니라 «세션·날짜·체결 시각»으로 고른다  [2026-09-25]
    //
    //   실측(COST 9/25 11:37 ET, 정규장): 화면 PRE CLOSE $916.26 +2.21% · POST $898.04 +0.17%
    //     진짜 프리마켓 종가는 $887.53(−1.00%, 나스닥). 916.26 은 «정규장 분봉»이었다
    //       — fetchTruePreMarket 의 시간창(04:00~09:29)이 Intrinio 어댑터에서 버려졌다.
    //     POST 898.04 는 «어제» 애프터 마지막 체결 — 오늘 애프터는 16:00 전엔 존재하지 않는다.
    //
    //   규칙
    //     PRE    : PRE 가격 = 마지막 체결이 «오늘 04:00~09:30» 일 때만. 지연 피드(15분)는 04:0x 에
    //              어제 애프터 체결을 마지막 체결로 준다 — 그건 프리마켓 가격이 아니다.
    //     REG·POST·CLOSED : PRE CLOSE = 그 날짜(extDate) 프리마켓의 마지막 Form T 체결(확정 뒤에만)
    //     POST   : POST 가격 = 마지막 체결이 «오늘 16:00 이후 시간외» 일 때만(16:00~16:15 엔 정규장 체결이 온다)
    //     CLOSED : POST = 그 날짜 애프터 마지막 Form T 체결 → 확정 전(20:00~20:17)·실패 땐 그날 애프터 체결
    //     PRE·REG: POST 없음 — 어제 애프터를 오늘 화면에 쓰지 않는다
    //   예전 폴백(OC.preMarket·flow:extended 24h)은 전부 «날짜 없는 값»이라 뺐다.
    // ══════════════════════════════════════════════════════════════
    const lastTradeMs = Number(S.lastTrade?.t) > 0 ? Math.round(Number(S.lastTrade.t) / 1e6) : 0;
    // 스냅샷이 «정규장 마지막 체결 뒤의 체결»이라고 판정했는가(Intrinio 어댑터). 없으면 시각만 본다.
    const snapHasExt = S._intrinio ? S._intrinio.hasExtendedTrade !== false : true;

    let prePrice: number | null = null;
    let preKind: "live" | "close" | null = null;
    let preDate: string | null = null;
    let preTime: string | null = null;
    if (session === "PRE") {
        if (liveLast && snapHasExt && isTradeInExtSession(lastTradeMs, todayStr, "pre")) {
            prePrice = liveLast;
            preKind = "live";
            preDate = todayStr;
            preTime = new Date(lastTradeMs).toISOString();
            // ★ [2026-10-13] 개장 순간부터 PRE CLOSE 칸을 잇는다 — 정규장 09:30:00 부터 체결이 실시간이라 «개장 직후 지연 피드가 프리 체결을 준다»는 10/5 수리의 전제가 깨졌다(10/13 09:39 ET 41종목 PRE CLOSE 칸 비어 있음). 프리마켓에서 본 마지막 «오늘 프리 체결»을 기억해 둔다.
            if (etMinutesOf(Date.now()) >= 9 * 60) rememberProvisionalPreClose(ticker, todayStr, liveLast, lastTradeMs);
        }
    } else if (session === "REG" || session === "POST") {
        // ★ [2026-10-05] 정규장·애프터의 PRE CLOSE 는 «끊기지 않게» 고른다(services/extendedSessionClose.ts pickRegularPreClose).
        //   확정(테이프 09:47 ET~) > 잠정: 개장 직후 지연 피드의 오늘 프리 체결 → 기억해 둔 값(09:45~확정·테이프 실패).
        //   예전(9/30~10/5)엔 확정 전이면 null → 화면이 PRE 칸을 숨겼다(대표 10/5 09:32 ET 캡처).
        const snapPre = session === "REG" && !!liveLast && snapHasExt && isTradeInExtSession(lastTradeMs, todayStr, "pre");
        let recalled: ProvisionalPreStored | null = null;
        if (!preCloseRes && !snapPre) {
            try { [recalled] = await recallProvisionalPreCloses([ticker], todayStr); } catch { recalled = null; }
        }
        const pc = pickRegularPreClose({
            today: todayStr,
            final: preCloseRes,
            snapPrice: snapPre ? liveLast : 0,
            snapTradeMs: lastTradeMs,
            snapHasExt,
            recalled,
        });
        if (pc) {
            prePrice = pc.price;
            preKind = pc.kind;          // close = 확정 · live = 잠정(화면이 기준 시각을 같이 그린다)
            preDate = pc.date;
            preTime = pc.time;
            if (pc.source === "snapshot") rememberProvisionalPreClose(ticker, todayStr, pc.price, lastTradeMs);
        }
    } else if (preCloseRes) {
        prePrice = preCloseRes.price;
        preKind = "close";
        preDate = preCloseRes.date;
        preTime = preCloseRes.time;
    }

    let postPrice: number | null = null;
    let postKind: "live" | "close" | null = null;
    let postDate: string | null = null;
    let postTime: string | null = null;
    if (session === "POST") {
        if (liveLast && snapHasExt && isTradeInExtSession(lastTradeMs, todayStr, "post")) {
            postPrice = liveLast;
            postKind = "live";
            postDate = todayStr;
            postTime = new Date(lastTradeMs).toISOString();
        }
    } else if (session === "CLOSED") {
        if (postCloseRes) {
            postPrice = postCloseRes.price;
            postKind = "close";
            postDate = postCloseRes.date;
            postTime = postCloseRes.time;
        } else if (liveLast && snapHasExt && isTradeInExtSession(lastTradeMs, extDate, "post")) {
            // 확정 전(20:00~20:17)이거나 테이프가 실패 — 그날 애프터 체결이면 잠정값으로 쓴다
            postPrice = liveLast;
            postKind = "live";
            postDate = extDate;
            postTime = new Date(lastTradeMs).toISOString();
        }
    }

    // ★ [2026-10-05] 프리마켓 «첫 체결 전»(15분 지연 피드: 04:00~04:15 ET 엔 마지막 체결이 아직 어제 애프터다) —
    //   칸을 없애지 않고 직전 거래일의 애프터 종가(확정·저장된 값만)를 «따로» 싣는다. 화면(calcPriceDisplay)은 첫 프리 체결까지
    //   마감 때와 같은 «POST (CLOSED)» 칸을 잇는다. 기존 postPrice 자리에 넣지 않는 이유: 그 자리를 «오늘 애프터»로 읽는
    //   소비처가 있다(«어제 애프터를 오늘 화면에» — 9/25 898.04 사고). 저장된 값만 읽는다(벤더 호출 없음 · Redis 1회).
    let prevPostPrice: number | null = null;
    let prevPostDate: string | null = null;
    let prevPostTime: string | null = null;
    if (session === "PRE" && prePrice === null) {
        try {
            const prevDate = shownRegularSessionDate();
            const [pc] = await peekExtendedSessionCloses([ticker], prevDate, "post");
            if (pc && pc.price > 0 && pc.date === prevDate) {
                prevPostPrice = pc.price;
                prevPostDate = pc.date;
                prevPostTime = pc.time;
            }
        } catch { /* 없으면 칸을 비운다 — 날짜 없는 값으로 메우지 않는다 */ }
    }

    // [SQUEEZE FIX] Get squeezeScore from structureService for unified display
    const squeezeScore: number | null = canonicalOptions?.squeezeScore ?? null;
    const squeezeRisk = canonicalOptions?.squeezeRisk ?? null;

    // 맥스페인이 현물에서 너무 멀면 체인이 왜곡된 것이다 — 값 없음으로 돌린다.
    // (DD: 주가 137 · 맥스페인 52.5. 계산은 맞지만 화면엔 고장으로 보인다)
    const flowData = {
        ...flowRes,
        squeezeScore,
        squeezeRisk,
        maxPain: sanitizeMaxPain((flowRes as any)?.maxPain, liveLast || prevRegularClose),
    };
    // 옵션 레벨은 한 벌만(위 pickOptionLevels 설명) — 응답은 구조뿐, 알파 입력은 예전 규칙(pickAlphaLevels).
    const optionLevels = pickOptionLevels(structureResult, liveLast || prevRegularClose);
    const alphaLevels = pickAlphaLevels(structureResult, flowData, liveLast || prevRegularClose);

    const warnings: string[] = [];
    if (baselineHolidayCorrected) warnings.push("BASELINE_HOLIDAY_CORRECTED");

    // [S-52.2.1] Calculate changePct as FRACTION
    const changePctFrac_PRE = (prePrice !== null && prevRegularClose !== null && prevRegularClose !== 0)
        ? (prePrice - prevRegularClose) / prevRegularClose : null;

    const regularPrice = hasMarketClosed ? regularCloseToday : liveLast;
    const changePctFrac_REG = (regularPrice !== null && prevRegularClose !== null && prevRegularClose !== 0)
        ? (regularPrice - prevRegularClose) / prevRegularClose : null;

    // POST 기준선 = 그 날짜의 «정규장 종가». 없으면 계산하지 않는다 —
    // 예전처럼 전일 종가로 대신하면 «오늘 전체 등락»이 POST 등락률로 둔갑한다.
    const postBaseline = (baselineHolidayCorrected ? regularCloseHoliday : null) || regularCloseToday || null;
    const changePctFrac_POST = (postPrice !== null && postBaseline !== null && postBaseline !== 0)
        ? (postPrice - postBaseline) / postBaseline : null;

    // [New] Calculate Previous Session Change (Yesterday vs Day Before)
    let prevChangePctFrac: number | null = null;
    if (prevRegularClose && prevPrevRegularClose && prevPrevRegularClose !== 0) {
        prevChangePctFrac = (prevRegularClose - prevPrevRegularClose) / prevPrevRegularClose;
    }

    // Build display values
    let activePrice: number | null = null;
    let baselinePrice: number | null = null;
    let changePctFrac: number | null = null;
    let baselineLabel = "";
    let priceLabel = "";

    switch (session) {
        case "PRE":
            // 메인 가격은 예전과 같다(마지막 체결). 오늘 프리 체결로 제한하는 건 PRE «블록» 칸
            // (extended.prePrice · prices.prePrice · changes*.PRE)뿐이다 — 04:00~04:15 지연 창에
            // 메인 가격까지 비우면 화면이 통째로 빈다.
            activePrice = prePrice ?? liveLast;
            baselinePrice = prevRegularClose;
            changePctFrac = prePrice !== null
                ? changePctFrac_PRE
                : ((activePrice !== null && prevRegularClose) ? (activePrice - prevRegularClose) / prevRegularClose : null);
            baselineLabel = "PRE vs Prev Close";
            priceLabel = "Pre-Market";
            break;
        case "REG":
            activePrice = liveLast;
            baselinePrice = prevRegularClose;
            changePctFrac = changePctFrac_REG;
            baselineLabel = "REG vs Prev Close";
            priceLabel = "Market";
            if (baselinePrice !== prevRegularClose) warnings.push("BASELINE_DRIFT_REG");
            break;
        case "POST":
            // [Phase 23.7] Updated: Prioritize Post-Market (After Hours) Price
            activePrice = postPrice || liveLast || regularCloseToday;
            baselinePrice = prevRegularClose;

            // Calculate Main Change (Reg vs PrevReg) OR (Post vs PrevReg)?
            // User wants "All Data Open". Let's show Post vs PrevReg (Total Change)
            if (activePrice && baselinePrice && baselinePrice !== 0) {
                changePctFrac = (activePrice - baselinePrice) / baselinePrice;
            } else {
                changePctFrac = null;
            }

            baselineLabel = "Today vs Prev Close (Inc. Post)";
            priceLabel = "After Hours";
            break;
        default: // CLOSED session
            // [Fix] Show Regular Close Logic (Intraday) because Post Market is separately displayed
            // Prioritize Regular Close > Post Price (if Reg missing) > Last Trade
            // 휴장일 교정이 돌았다면 «일봉의 공식 종가»가 1순위다.
            // regularCloseToday(S.day.c)는 휴장일에 마지막 체결가를 그대로 비추기 때문에
            // 종가와 몇 센트 어긋난다 (NVDA 230.31 vs 공식 230.36 → 0.81% vs 0.84%).
            activePrice = (baselineHolidayCorrected ? regularCloseHoliday : null)
                || regularCloseToday || postPrice || liveLast || prevRegularClose;
            baselinePrice = prevRegularClose; // Always use prevClose as baseline for main change%

            // Calculate change
            if (activePrice && baselinePrice && baselinePrice !== 0) {
                changePctFrac = (activePrice - baselinePrice) / baselinePrice;
            } else {
                changePctFrac = null;
            }

            baselineLabel = "Today vs Prev Close";
            priceLabel = "Last Price";

            // [Phase 24.0] Rollover Fix: If change is 0% (because date rolled over, so Today==Prev),
            // show PREVIOUS session's change instead (e.g. 12/29 Change).
            // ⚠️ 예전엔 `changePctFrac === 0` 도 조건에 넣었다. 그게 위의 기준선 오염을
            //    **마스크**하고 있었고, 동시에 «진짜 보합»인 날을 직전 세션 등락률로
            //    덮어써 거짓말을 했다. 근본 원인을 고쳤으므로 «값 없음»만 메운다.
            if (changePctFrac === null && historicalResults.length >= 2) {
                // H[0] = 12/29 (Today for the user perspective logic), H[1] = 12/28 (Yesterday)
                const lastClose = historicalResults[0].c;
                const prevLastClose = historicalResults[1].c;
                if (lastClose && prevLastClose) {
                    changePctFrac = (lastClose - prevLastClose) / prevLastClose;
                    baselineLabel = "Prev Session Change"; // Informative label
                    // Keep activePrice as is (it's the correct Last Close)
                }
            }
            break;
    }

    // [S-52.2.1] Calculate Pct and Abs
    const changePctPct = fracToPct(changePctFrac);
    const changeAbs = activePrice !== null && baselinePrice !== null
        ? Math.round((activePrice - baselinePrice) * 100) / 100
        : null;

    // Invariant check
    let changePctFracComputed: number | null = null;
    if (activePrice !== null && baselinePrice !== null && baselinePrice !== 0) {
        changePctFracComputed = (activePrice - baselinePrice) / baselinePrice;
        if (changePctFrac !== null && Math.abs(changePctFrac - changePctFracComputed) > 1e-9) {
            warnings.push("MISMATCH_CALC");
        }
    }

    const calc = {
        activePrice,
        baselinePrice,
        numerator: changeAbs,
        denom: baselinePrice,
        changePctFracComputed,
        changePctFracDisplay: changePctFrac,
        changePctPctComputed: fracToPct(changePctFracComputed),
        changePctPctDisplay: changePctPct,
        match: changePctFrac === null ? null : (Math.abs((changePctFrac || 0) - (changePctFracComputed || 0)) < 1e-9)
    };

    // [P/C RATIO VOLUME] 체인의 콜·풋 거래량 합 → 두 비율.
    //   ★ [2026-10-07] 정의는 src/lib/putCall.ts 한 곳. 옛 `volumePcr` 는 이름과 달리 «콜÷풋(C/P)» 이다(웹 FlowRadar 의 pcRatio 와 같은 값이라
    //   웹·UC·WIM 이 그 방향을 전제로 1/x 로 뒤집어 쓴다) — 그래서 값·방향은 그대로 두고, 새 필드 `volumePutCallRatio`(풋÷콜, 거래량)를 «이름이 곧 정의»로 추가한다.
    //   앱·새 소비자는 volumePutCallRatio / oiPcr 만 읽는다. 기준이 다른 둘(거래량·미결제약정)을 한 칸에 섞어 채우지 않는다.
    const _chainVol = volumePutCallFromChain((flowData as any)?.rawChain);
    const _cvol = _chainVol.callVol, _pvol = _chainVol.putVol;
    const _vpcr = (_cvol > 0 || _pvol > 0) ? (_pvol > 0 ? Math.round((_cvol / _pvol) * 100) / 100 : (_cvol > 0 ? 10 : 0)) : null;   // LEGACY: 콜÷풋(웹 호환)

    const chartSessionVwap = await chartVwapP;
    // 스냅샷을 쓰더라도 원천 정규장 날짜가 확인된 당일 값만 허용한다.
    const vwapFromSnapshot = snapRegDate === shownRegularSessionDate(serverTs) ? selectVwap(S.day?.vw) : null;
    // [S-52.2.1] Full response with explicit Frac/Pct/Abs
    const response = {
        ticker,
        name: companyName,
        timestampET: priceAsOfET(session, snapRegDate || (historicalResults[0]?.t ? aggDateOf(historicalResults[0]) : null), Number(S.lastTrade?.t) / 1e6 || null, serverTs),
        session,
        tsServer: serverTs,
        seq,

        // Legacy compat (deprecated - use display.changePctPct for UI)
        price: activePrice,
        changePct: changePctFrac,  // DEPRECATED: fraction
        prevClose: prevRegularClose,
        vwap: vwapFromSnapshot ?? chartSessionVwap?.vwap ?? null,
        vwapDate: vwapFromSnapshot != null ? snapRegDate : (chartSessionVwap?.date ?? null),

        // [Fix] Include Options Flow Data in Response
        // [PERF] Slim rawChain (121KB→35KB) and allExpiryChain (2.89MB→~400KB)
        flow: {
            ...(flowData as any),
            rawChain: noChain ? undefined : slimOptionChain((flowData as any)?.rawChain, true, { live: (flowData as any)?.dataFreshness?.greeks === 'REALTIME', atmRef: activePrice || 0 }),
            allExpiryChain: noChain ? undefined : slimOptionChain((flowData as any)?.allExpiryChain, false),
            // 맥스페인·콜월·풋플로어·핀존·감마플립 + 만기·체인 날짜·출처 — 한 벌(pickOptionLevels)
            ...optionLevels,
            oiPcr: (structureResult as any)?.pcr ?? null,  // [PCR] 풋÷콜, 미결제약정 기준 (structureService.pcr)
            volumePutCallRatio: _chainVol.putCall,          // [P/C] 풋÷콜, 거래량 기준 — 새 이름(2026-10-07). 콜 거래량이 0 이면 null
            volumePcr: _vpcr,                               // ⚠️ LEGACY: 이름과 달리 콜÷풋(거래량). 새 코드는 읽지 않는다(lib/putCall.ts 표)
            volumePcrCallVol: _cvol > 0 ? _cvol : null,
            volumePcrPutVol: _pvol > 0 ? _pvol : null,
            // [2026-08-31] 다크풀 **복원**. Massive 상실 후 「측정 불가」로 비워
            //   두었으나, FINRA TRF 규제 보고 원본으로 되살렸다(T+1·전 종목).
            //   벤더 값(metricsData)은 stale 이므로 쓰지 않는다 — 원본이 우선.
            //   ⚠️ 라이선스상 화면에 «출처 FINRA» 표기 필수 → darkPoolSource
            darkPoolPct: finraDp?.pct ?? null,
            darkPoolVol: finraDp?.volume ?? null,
            darkPoolShortPct: finraDp?.shortPct ?? null,
            darkPoolShortAvg: finraDp?.shortAvg ?? null,   // 기준선 — 없으면 오해한다
            darkPoolShortDev: finraDp?.shortDev ?? null,
            darkPoolVolRatio: finraDp?.volRatio ?? null,
            darkPoolStealth: finraDp?.stealth ?? null,
            darkPoolRegime: finraDp?.regime ?? null,
            darkPoolMarketAvg: finraDp?.marketAvg ?? null,
            darkPoolDate: finraDp?.date ?? null,
            darkPoolSource: finraDp ? 'FINRA' : null,
            darkPoolTotalVol: MASSIVE_TICKS_ON ? (metricsData?.darkPool?.totalVolume ?? null) : null,
            darkPoolNetBuyVal: MASSIVE_TICKS_ON ? (metricsData?.darkPool?.netBuyValue ?? null) : null,
            // [2026-10-19 D11] 공매도 비중 — 벤더 틱(MASSIVE_TICKS_ON)이 꺼져 있으면 늘 null 이라 «숏 압력»이 7종목 모두 «—»였다.
            //   같은 FINRA 일별 공매도 보고(장외 체결의 공매도 수량 ÷ 전체 수량 — 옛 경로 polygon short-volume 도 이 FINRA 파일)로 채운다.
            //   새 호출 없음(finraDp 는 위에서 이미 읽은 적재본) · 날짜는 그 보고의 거래일(shortVolDate).
            ...shortVolFields(MASSIVE_TICKS_ON ? metricsData?.shortVolume : null, metricsData?.shortVolume?.totalVolume ?? null, finraDp),
            blockTrades: MASSIVE_TICKS_ON ? (metricsData?.blockTrade?.count ?? null) : null,
            ivSkew: computeIVSkew((flowData as any)?.rawChain ?? [], activePrice || 0),
        },

        // [S-52.2.1] PRIMARY DISPLAY BLOCK
        display: {
            price: activePrice,
            changePctFrac,      // Fraction: -0.00144
            changePctPct,       // Percent: -0.14 (for UI display)
            changeAbs,          // Absolute: -0.69
            unit: "pct",        // UI hint: use changePctPct with %
            baselinePrice,
            baselineLabel,
            priceLabel,
            asOfET: priceAsOfET(session, snapRegDate || (historicalResults[0]?.t ? aggDateOf(historicalResults[0]) : null), Number(S.lastTrade?.t) / 1e6 || null, serverTs),
            rsi14,
            rsi14Date,
            ...dailyCloses(historicalResults, historicalResults[0]?.t ? aggDateOf(historicalResults[0]) : null),
        },

        // [S-52.2.1] All 3 sessions - both frac and pct
        changesFrac: {
            PRE: changePctFrac_PRE,
            REG: changePctFrac_REG,
            POST: changePctFrac_POST
        },
        changesPct: {
            PRE: fracToPct(changePctFrac_PRE),
            REG: fracToPct(changePctFrac_REG),
            POST: fracToPct(changePctFrac_POST)
        },

        // All prices
        prices: {
            prePrice,
            lastTrade: liveLast,
            postPrice,
            prevRegularClose,
            prevPrevRegularClose, // [New] Day BEFORE prevRegularClose (for intraday change)
            prevChangePct: fracToPct(prevChangePctFrac), // [New] Pct format (e.g. 1.25)
            regularCloseToday,
            regularDate: snapRegDate || (historicalResults[0]?.t ? aggDateOf(historicalResults[0]) : null),
            // 허브 체결로 만든 스냅샷은 오늘 고저를 모른다 — OC·전일 값(어제 고저일 수 있다)으로 메우지 않는다
            high: S.day?.h || (S._rescued ? null : OC.high || S.prevDay?.h) || null,
            low: S.day?.l || (S._rescued ? null : OC.low || S.prevDay?.l) || null,
        },

        // ── NBBO 실호가 ──────────────────────────────────────────
        // 화면(cmd 차트 상단)이 그동안 `0.08 + Math.sin(vwap)*0.03` 으로
        // 스프레드를 «지어내» 그렸다. 벤더는 처음부터 호가를 주고 있었고
        // (intrinioClient.ts:592-597 `lastQuote{p,P,s,S}` · `spreadPct`),
        // 응답에 싣지 않아 소비처가 못 썼을 뿐이다.
        // 값이 없으면 null 로 내려보내 화면이 «없음»을 그리게 한다 — 합성 금지.
        quote: (() => {
            const bid = Number(S.lastQuote?.p);
            const ask = Number(S.lastQuote?.P);
            const ok = Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0 && ask >= bid;
            if (!ok) return null;
            const spreadPct = Number.isFinite(Number(S.spreadPct)) ? Number(S.spreadPct) : null;
            const bidSizeRaw = Number(S.lastQuote?.s);
            const askSizeRaw = Number(S.lastQuote?.S);
            const tRaw = Number(S.lastQuote?.t); // ns
            return {
                bid,
                ask,
                bidSize: Number.isFinite(bidSizeRaw) && bidSizeRaw > 0 ? bidSizeRaw : null,
                askSize: Number.isFinite(askSizeRaw) && askSizeRaw > 0 ? askSizeRaw : null,
                spreadPct,                                  // 예: 0.0088 = 0.88%
                asOfMs: Number.isFinite(tRaw) && tRaw > 0 ? Math.round(tRaw / 1e6) : null,
            };
        })(),

        extended: {
            prePrice,
            postPrice,
            preChangePct: changePctFrac_PRE,
            postChangePct: changePctFrac_POST,
            // ★ [2026-09-25] «어느 날·어떤 값»인지 같이 싣는다 — 날짜 없는 시간외 값이 날을 넘겨 살았다.
            //   kind: live = 진행 중 세션의 마지막 체결 · close = 확정된 종가(마지막 Form T 체결)
            preDate,
            preKind,
            preTime,
            postDate,
            postKind,
            postTime,
            // ★ [2026-10-05] 프리마켓 첫 체결 전에만: 직전 거래일 애프터 종가(확정) — 화면이 «POST (CLOSED)» 칸을 잇는다
            prevPostPrice,
            prevPostDate,
            prevPostTime,
        },

        calc,
        warnings: warnings.length > 0 ? warnings : undefined,

        // [S-52.3] BASELINE SOURCE TRACING
        baseline: {
            value: prevRegularClose,
            source: baselineSource,
            dateET: baselineDateET,          // 기준선의 «실제» 세션 날짜(달력 −1일이 아니다)
            calendarYesterdayET: yesterdayStr,
            // ⚠️ 일봉은 «어제까지»만 요청한다 → 오늘 행은 절대 들어오지 않는다.
            //    그래서 «표시 중인 세션»은 일봉이 아니라 스냅샷이 말해 줘야 한다.
            //    이 값이 없거나 틀리면 기준선이 한 세션 밀린다(2026-09-09 실측).
            shownSessionET: snapRegDate || null,
            aggDateRange: `${thirtyDaysAgoStr} to ${yesterdayStr}`
        },

        // [S-52.3] TIMEZONE DIAGNOSTICS
        tz: {
            nowISO: new Date().toISOString(),
            nowET: etStr,
            etParts: { year: etYear, month: etMonth, day: etDay, hour: etHour, min: etMin, weekday: etWeekday },
            processTZ: Intl.DateTimeFormat().resolvedOptions().timeZone,
            todayStr,
            yesterdayStr
        },

        sourceGrade: snapshotRes.success ? "A" : "C",

        // [V3.0] Alpha Engine V3 — Real-time absolute scoring
        // [PERF] skip_alpha mode: skip entire alpha calculation for Flow page
        alpha: skipAlpha ? null : (() => {
            try {
                const sessionMap: Record<string, AlphaSession> = { PRE: 'PRE', REG: 'REG', POST: 'POST', CLOSED: 'CLOSED' };
                const alphaSession: AlphaSession = sessionMap[session] || 'CLOSED';
                // [V3.2] SESSION DATA RULE:
                // REG → 실시간 데이터 사용
                // NOT REG (PRE/POST/CLOSED) → 직전 정규장 데이터 사용
                // "장이 안 열렸을 때의 최신 데이터 = 직전 정규장 데이터"
                const isREG = alphaSession === 'REG';

                // changePct: REG → 실시간, NOT REG → 직전 정규장 변동률
                let changePctForAlpha = changePctPct ?? 0;
                if (!isREG && historicalResults.length >= 2) {
                    const lastClose = historicalResults[0].c;
                    const prevLastClose = historicalResults[1].c;
                    if (lastClose && prevLastClose) {
                        changePctForAlpha = ((lastClose - prevLastClose) / prevLastClose) * 100;
                    }
                }

                // relVol: REG → 실시간, NOT REG → 직전장 거래량 / 전전장 거래량
                let relVol: number | null = null;
                if (isREG) {
                    const dayVol = S.day?.v || 0;
                    const prevVol = S.prevDay?.v || 1;
                    relVol = dayVol > 0 ? dayVol / prevVol : null;
                } else if (historicalResults.length >= 2) {
                    const lastVol = historicalResults[0].v || 0;
                    const prevLastVol = historicalResults[1].v || 1;
                    relVol = lastVol > 0 ? lastVol / prevLastVol : null;
                }

                const effectiveGex = canonicalOptions?.gex ?? null;
                const whaleIndex = calculateWhaleIndex(
                    effectiveGex,
                    metricsData?.darkPool?.percent ?? null,
                    metricsData?.blockTrade?.count ?? null,
                    (flowData as any)?.netPremium ?? null,
                );

                // return3D: REG → activePrice vs 4일전, NOT REG → 직전장 종가 vs 4일전
                let return3D: number | null = null;
                if (isREG && activePrice && historicalResults.length >= 4 && historicalResults[3]?.c) {
                    return3D = ((activePrice - historicalResults[3].c) / historicalResults[3].c) * 100;
                } else if (!isREG && historicalResults.length >= 4 && historicalResults[0]?.c && historicalResults[3]?.c) {
                    return3D = ((historicalResults[0].c - historicalResults[3].c) / historicalResults[3].c) * 100;
                }

                // 표시와 Alpha는 같은 완료 세션의 Wilder RSI를 사용한다.

                // [V3 PIPELINE] Compute Implied Move % from rawChain ATM straddle
                const alphaRawChain = (flowData as any)?.rawChain ?? [];
                const impliedMovePct = computeImpliedMovePct(alphaRawChain, activePrice || 0);

                // [V3 PIPELINE] Compute IV Skew (Put IV / Call IV at ATM)
                const ivSkew = computeIVSkew(alphaRawChain, activePrice || 0);

                const result = calculateAlphaScore({
                    ticker,
                    session: alphaSession,
                    price: activePrice || 0,
                    prevClose: prevRegularClose || 0,
                    changePct: changePctForAlpha,
                    // Same source selection as the response: explicit null blocks older VWAP.
                    vwap: vwapFromSnapshot ?? (chartSessionVwap?.date === shownRegularSessionDate(serverTs) ? chartSessionVwap.vwap : null),
                    return3D,
                    rsi14,
                    sma20: sma20Value,  // [V3 PIPELINE] SMA20 from Polygon
                    // Structure data (from structureResult + flowData)
                    pcr: canonicalOptions?.pcr ?? null,
                    gex: effectiveGex,
                    callWall: alphaLevels.callWall,
                    putFloor: alphaLevels.putFloor,
                    gammaFlipLevel: alphaLevels.gammaFlipLevel,
                    rawChain: alphaRawChain,
                    squeezeScore: squeezeScore ?? null,
                    atmIv: (structureResult as any)?.atmIv ?? null,
                    ivSkew,  // [V3 PIPELINE] IV Skew
                    // Flow data — 다크풀은 FINRA 원본(벤더 값은 stale)
                    darkPoolPct: finraDp?.pct ?? null,
                    shortVolPct: metricsData?.shortVolume?.percent ?? null,
                    whaleIndex,
                    relVol,
                    blockTrades: metricsData?.blockTrade?.count ?? null,  // [V3 PIPELINE] Block Trades
                    netFlow: (flowData as any)?.netPremium ?? null,
                    // Regime data (from macro snapshot)
                    ndxChangePct: macroData?.nqChangePercent ?? null,
                    vixValue: macroData?.vix ?? null,
                    vixChangePct: macroData?.factors?.vix?.chgPct ?? null,
                    tltChangePct: macroData?.tltChangePct ?? null,  // [V3 PIPELINE] TLT Safe Haven
                    gldChangePct: macroData?.gldChangePct ?? null,
                    dxy: macroData?.dxy ?? null,
                    realYieldStance: (macroData?.realYield?.stance === 'LOOSE' ? 'EASY' : macroData?.realYield?.stance ?? null) as 'TIGHT' | 'NEUTRAL' | 'EASY' | null,
                    fearGreedScore: fgCacheData?.score ?? null,
                    // Catalyst data
                    impliedMovePct,
                    // [V5.5+] MACD Trend Crossover
                    macdHistogram: macdData?.histogram ?? null,
                    // [V5.5+] VIX Term Structure
                    vix3mValue: vix3mCacheData?.price ?? null,
                    // [V3.4] Pre-Market Validation
                    preMarketPrice: prePrice ?? null,
                    preMarketChangePct: changePctFrac_PRE !== null ? changePctFrac_PRE * 100 : null,
                });

                return {
                    score: result.score,
                    grade: result.grade,
                    action: result.action,
                    actionKR: result.actionKR,
                    whyKR: result.whyKR,
                    whyFactors: result.whyFactors,
                    triggerCodes: result.triggerCodes,
                    pillars: {
                        momentum: { score: result.pillars.momentum.score, max: result.pillars.momentum.max, factors: result.pillars.momentum.factors },
                        structure: { score: result.pillars.structure.score, max: result.pillars.structure.max },
                        flow: { score: result.pillars.flow.score, max: result.pillars.flow.max },
                        regime: { score: result.pillars.regime.score, max: result.pillars.regime.max, factors: result.pillars.regime.factors },
                        catalyst: { score: result.pillars.catalyst.score, max: result.pillars.catalyst.max },
                    },
                    gatesApplied: result.gatesApplied,
                    sessionAdjusted: result.sessionAdjusted,
                    dataCompleteness: result.dataCompleteness,
                    engineVersion: result.engineVersion, modelVersion: canonicalOptions?.modelVersion, scoreGex: effectiveGex,
                    calculatedAt: result.calculatedAt,
                };
            } catch {
                return null;
            }
        })(),
        meta: getBuildMeta(req.headers),
        debug: {
            apiStatus: snapshotRes.success ? 200 : 500,
            latencyMs: snapshotRes.latency,
            histCount: historicalResults.length,
            hasMarketClosed,
            // ★ 벤더가 왜 비었는지. 이게 없어서 「200 인데 값이 null」을 며칠 못 찾았다.
            vendorFailure: lastIntrinioFailure(),
            note: "S52.3: baseline tracing + tz diagnostics"
        }
    };

    // ══════════════════════════════════════════════════════════════
    // ★★ «마지막 정상값» 과 **항상** 병합  [2026-09-04 2차]
    //
    //   1차엔 「완전히 실패했을 때만」 옛 값을 꺼냈다. 그런데 실패는 대개
    //   **부분적**이다 — 가격은 왔는데 옵션만 429, 일봉은 왔는데 실시간만 빈 것.
    //   그 «반쯤 성공»이 가드를 통과해 캐시에 앉았고, 심지어 온전한 옛 값을
    //   덮어써 last-good 자체를 망가뜨렸다.
    //
    //   그래서 순서를 바꾼다: 옛 값을 바닥에 깔고 이번에 **새로 받아 낸 값만**
    //   덮는다. 결과는 언제나 «지금까지 알게 된 것의 합»이다.
    //   나이(_lastGoodAgeMs)를 같이 보내므로 거짓말이 아니다.
    // ══════════════════════════════════════════════════════════════
    const freshVerdict = isUsableTickerCache(response);
    let finalPayload: any = response;
    let lastGood: any = null;
    try { lastGood = await getFromCache<any>(lastGoodKey(ticker, skipAlpha, noChain)); } catch { lastGood = null; }
    const lastGoodOk = !!(lastGood && isUsableTickerCache(lastGood).ok);
    // [2026-12-24] 정규장에 이번 가격을 공급사에서 못 얻었는데 정상본이 오늘 정규장 것이 아니면 가격은 빼고 깐다 — 다른 날 가격이 오늘 실시간으로 나가지 않게 한다
    if (lastGoodOk && session === "REG" && (!freshVerdict.ok || S._rescued) && !isTodayRegularPayload(lastGood, Date.now())) lastGood = withoutPrices(lastGood);
    if (lastGoodOk) {
        // 시간외 칸은 옛 값에서 가져오지 않는다(keepSessionScopedFresh 주석 참조)
        finalPayload = keepSessionScopedFresh(mergeFreshOverStale(lastGood, response), response);
        // 새 체결의 등락은 가격과 한 묶음이다. 병합기가 건너뛴 결측·보합도 그대로 전달한다.
        if (session === "REG" && liveLast > 0) {
            finalPayload.changePct = response.changePct;
            finalPayload.prevClose = response.prevClose;
            finalPayload.display = response.display;
            finalPayload.baseline = response.baseline;
            finalPayload.calc = response.calc;
            finalPayload.prices.prevRegularClose = response.prices.prevRegularClose;
            finalPayload.changesPct.REG = response.changesPct.REG;
            finalPayload.changesFrac.REG = response.changesFrac.REG;
        }
        const goodAt = freshVerdict.ok ? Date.now() : Number(lastGood._goodAt || 0);
        finalPayload._goodAt = goodAt;
        finalPayload._stale = !freshVerdict.ok;
        finalPayload._lastGoodAgeMs = Date.now() - goodAt;
        if (!freshVerdict.ok) finalPayload._staleReason = freshVerdict.why;
    } else if (freshVerdict.ok) {
        finalPayload._goodAt = Date.now();
    }
    // ★ [2026-11-02] 11/2 이전 마지막 정상본에 남은 «2083년» 호가 시각(벤더 서머타임 왜곡)이 병합으로 되살아나지 않게 다시 검사한다(lib/vendorTime.ts).
    //   호가는 한 덩어리다 — 이번 응답에 호가가 있으면 가격·시각을 통째로 이번 것으로(시각이 비었다고 옛 시각을 새 가격에 붙이지 않는다).
    if (response.quote && finalPayload.quote !== response.quote) finalPayload = { ...finalPayload, quote: response.quote };
    if (finalPayload.quote && Number(finalPayload.quote.asOfMs) > 0) {
        const qMs = repairVendorEpochMs(Number(finalPayload.quote.asOfMs));
        if (qMs !== Number(finalPayload.quote.asOfMs)) finalPayload = { ...finalPayload, quote: { ...finalPayload.quote, asOfMs: qMs > 0 ? qMs : null } };
    }
    // 마지막 정상본 병합 뒤에도 모든 세션의 목표일을 재검사한다.
    finalPayload = dropStaleLiveVwap(finalPayload);
    // 결측과 실제 RSI 0 모두 이번 관측을 운반한다(last-good 숫자로 되살리지 않는다).
    finalPayload = { ...finalPayload, display: { ...finalPayload.display, rsi14, rsi14Date } };

    // 시간외 종가를 뒤에서 계산 중이면(예산 초과) 응답 캐시를 짧게 — 다음 요청이 저장된 값을 읽게 한다
    if (extPending.length) afterResponse(() => Promise.allSettled(extPending));
    const responseTtl = finalPayload.vwap == null ? 5 : (extPending.length ? 10 : TICKER_CACHE_TTL);

    const finalVerdict = isUsableTickerCache(finalPayload);
    if (finalVerdict.ok) {
        // [PERF] 60초 응답 캐시 + 12시간 last-good. 둘 다 «병합된 합»을 넣는다.
        setInCache(cacheKey, finalPayload, responseTtl).catch(e => {
            console.warn(`[live/ticker] Redis cache write failed for ${ticker}:`, e);
        });
        setInCache(lastGoodKey(ticker, skipAlpha, noChain), finalPayload, LAST_GOOD_TTL).catch(() => { });
        if (!freshVerdict.ok) console.warn(`[live/ticker] ${ticker} 이번 계산 실패(${freshVerdict.why}) → 마지막 정상값과 병합해 응답 (나이 ${Math.round((finalPayload._lastGoodAgeMs || 0) / 1000)}초)`);
    } else {
        // 옛 값도 없고 이번 것도 못 쓴다 — 저장하지 않고 있는 그대로 답한다.
        console.warn(`[live/ticker] 캐시 저장 거부 ${ticker} — ${finalVerdict.why}`);
    }

    // ★ [2026-09-25] 예전엔 여기서 시간외 값을 flow:extended:{T}(24h)에 따로 저장했다.
    //   날짜가 없어 어제 PRE·POST 와 «정규장 분봉 PRE»가 24시간 동안 오늘 화면(live/quotes·intel/fast)에
    //   앉는 통로였다. 읽던 두 곳은 이제 날짜 키(ext:close:v1:*)와 체결 시각으로 고르므로 저장을 없앴다.

    return new Response(JSON.stringify(tickerPayloadForResponse(await withExitLevels(finalPayload, finishLevels, ticker, optionBasis, !skipAlpha), noChain)), {
        status: 200,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0, must-revalidate',
            'X-Cache': 'MISS'
        }
    });
}
