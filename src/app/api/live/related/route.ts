// [S-124.6] Related Tickers API Endpoint for Command Quick Intel Gauges
// V10: Polygon snapshot with manual changePct calculation — works for ALL tickers
import { NextRequest, after } from 'next/server';
import { fetchMassive, CACHE_POLICY } from "@/services/massiveClient";
import { officialCloseRelated } from "@/services/stalePriceRepair";
import { cashSessionPhaseAt } from "@/lib/marketCalendar";
import { relatedSourceTimeMs } from "@/lib/relatedRowMerge";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// [V10] Calculate changePct from Polygon snapshot — NEVER trust todaysChangePerc
// Uses prevDay.c (yesterday's close) and current price to calculate accurate change
// [FIX 2026-05-06] PRE-market에서도 change 계산 — 해당 세션의 정확한 등락률 반환
function missingRelated(ticker: string) {
    return { ticker, price: null, change: null, logo: null, prevClose: null };
}

function calcChangeFromSnapshot(tickerData: any) {
    const currentPrice = tickerData?.lastTrade?.p || tickerData?.day?.c || 0;
    const prevClose = tickerData?.prevDay?.c || 0;

    if (currentPrice > 0 && prevClose > 0) {
        const manualChange = ((currentPrice - prevClose) / prevClose) * 100;
        return {
            price: Math.round(currentPrice * 100) / 100,
            change: Math.round(manualChange * 100) / 100,
            prevClose
        };
    }

    return { price: Math.round(currentPrice * 100) / 100, change: null, prevClose: prevClose || null };
}

// 정규장 밖에는 스냅샷이 이미 실어 온 «본장 종가 한 쌍»(_intrinio.regularClose·prevClose — 공식 일봉 기준, regularDate 의 정규장)을 쓴다.
//   lastTrade.p 는 시간외 체결이라 전일 종가와 섞으면 혼합 등락이 된다(10/26 GOOGL 321.11 −0.96% ↔ 320.21 −1.24%). 호출 추가 0.
//   그 값이 없으면(다른 원천·결측) 기존 계산 그대로.
function regularPairFromSnapshot(tickerData: any): { price: number; change: number; prevClose: number } | null {
    const close = Number(tickerData?._intrinio?.regularClose);
    const prev = Number(tickerData?._intrinio?.prevClose);
    if (!(close > 0) || !(prev > 0)) return null;
    return { price: Math.round(close * 100) / 100, change: Math.round(((close - prev) / prev) * 10000) / 100, prevClose: prev };
}

// Massive 호환 시각은 ns. 어댑터/폴백의 ms·us·초도 원천 시각으로 보존하며, 없는 시각은 만들지 않는다(unified 연관 행과 같은 함수).
const sourceTimeMs = relatedSourceTimeMs;

function relatedResponse(ticker: string, relatedTickers: string[], topRelated: any, source: string): Response {
    return new Response(JSON.stringify({
        ticker,
        count: relatedTickers.length,
        label: relatedTickers.length >= 10 ? '다수' : relatedTickers.length >= 5 ? '보통' : '소수',
        topRelated,
        allTickers: relatedTickers,
        _source: source,
    }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

export async function GET(req: NextRequest) {
    const t = req.nextUrl.searchParams.get('t');
    if (!t) {
        return new Response(JSON.stringify({ error: "Missing ticker" }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    const ticker = t.toUpperCase();
    // session 은 공급사 본장 날짜. asOf 는 체결/원천 시각이며, 정규장 밖 공식 행은 공통 함수가 종가 기준으로 맞춘다.

    try {
        // Step 1: Get related ticker LIST (DynamoDB first, Polygon fallback)
        let relatedTickers: string[] = [];
        let source = 'polygon';

        try {
            const { getRelatedData } = await import('@/lib/aws/dynamoDataProvider');
            const dynRelated = await getRelatedData(ticker);
            if (dynRelated?.tickers && dynRelated.tickers.length > 0) {
                relatedTickers = dynRelated.tickers.slice(0, 10);
                source = 'dynamodb';
            }
        } catch {}

        // Polygon fallback for ticker list
        if (relatedTickers.length === 0) {
            try {
                const data = await fetchMassive(
                    `/v1/related-companies/${ticker}`,
                    {}, true, undefined, CACHE_POLICY.LIVE
                );
                relatedTickers = (data?.results || []).map((item: any) => item.ticker).slice(0, 10);
            } catch {}
        }

        if (relatedTickers.length === 0) {
            return new Response(JSON.stringify({
                ticker, count: 0, label: '없음', topRelated: [], allTickers: [], _source: source,
            }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
        }

        // Step 2: Fetch LIVE prices for top 4 via Polygon snapshot
        // Calculate changePct manually from prevDay.c — NEVER use todaysChangePerc
        // [V10] GOOG→GOOGL alias: Polygon snapshot for GOOG has broken prevDay.c
        // GOOG (Class C) and GOOGL (Class A) are same company with same price movement
        // [V11] Weekend/after-hours fallback: if snapshot returns price=0, use v2/aggs 2-day bar
        const SNAPSHOT_ALIAS: Record<string, string> = { 'GOOG': 'GOOGL' };
        const top4 = relatedTickers.slice(0, 4);
        const snapshotOf = (relT: string) => fetchMassive(`/v2/snapshot/locale/us/markets/stocks/tickers/${SNAPSHOT_ALIAS[relT] || relT}`, {}, true);
        // 정규장: 3초 안에 «온 종목은 공급사 값, 안 온 종목은 허브 체결 + 확인된 전일 종가»(services/regularRescue).
        //   확인 못 한 종목은 결측 행 — 화면은 이전 행을 지키거나 «—»로 그린다. 일봉 폴백은 어제 등락이 될 수 있어 정규장엔 쓰지 않는다.
        const isRegular = cashSessionPhaseAt(Date.now()) === 'regular';
        const regular = isRegular ? await import('@/services/regularRescue').catch(() => null) : null;
        if (regular) {
            const symbols = top4.map((relT: string) => SNAPSHOT_ALIAS[relT] || relT);
            const got = await regular.loadRegularSnapshots(symbols, top4.map((relT: string) => snapshotOf(relT).then((snap: any) => snap?.ticker ?? null)),
                { prepareMs: 1500, answerMs: 3000, partialMs: 3000 });
            if (got.late) try { after(() => got.pending); } catch { /* 요청 범위 밖 */ }
            const topRelated = top4.map((relT: string, i: number) => {
                const S = got.map[symbols[i]];
                const { price, change, prevClose } = calcChangeFromSnapshot(S);
                if (!(price > 0)) return missingRelated(relT);
                const rd = S._intrinio?.regularDate;
                return { ticker: relT, price, change, logo: null, prevClose,
                    session: typeof rd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rd) ? rd : null,
                    asOf: (S.lastTrade?.p > 0 ? sourceTimeMs(S.lastTrade.t) : null) ?? sourceTimeMs(S.updated) };
            });
            return relatedResponse(ticker, relatedTickers, topRelated, source);
        }
        const snapPromises = top4.map((relT: string) => {
            const snapTicker = SNAPSHOT_ALIAS[relT] || relT;
            return snapshotOf(relT)
                .then(async (snap: any) => {
                    const regularPair = cashSessionPhaseAt(Date.now()) === 'regular' ? null : regularPairFromSnapshot(snap?.ticker);
                    const { price, change, prevClose } = regularPair ?? calcChangeFromSnapshot(snap?.ticker);
                    const rd = snap?.ticker?._intrinio?.regularDate;
                    const session = typeof rd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rd) ? rd : null;
                    const asOf = (regularPair ? null : snap?.ticker?.lastTrade?.p > 0 ? sourceTimeMs(snap?.ticker?.lastTrade?.t) : null)
                        ?? (regularPair ? sourceTimeMs(Date.parse(snap?.ticker?._intrinio?.regularLastTime || '')) : null)
                        ?? sourceTimeMs(snap?.ticker?.updated);
                    if (price > 0) return { ticker: relT, price, change, logo: null, prevClose, session, asOf };
                    if (isRegular) return missingRelated(relT);
                    // [V11] Snapshot failed (weekend/after-hours) — fallback to v2/aggs 2-day bar
                    try {
                        const today = new Date();
                        const from = new Date(today.getTime() - 10 * 86400000).toISOString().split('T')[0]; // 10 days back
                        const to = today.toISOString().split('T')[0];
                        const aggs = await fetchMassive(
                            `/v2/aggs/ticker/${snapTicker}/range/1/day/${from}/${to}?adjusted=true&sort=desc&limit=2`,
                            {}, true
                        );
                        if (aggs?.results?.length >= 2) {
                            const lastBar = aggs.results[0];
                            const prevBar = aggs.results[1];
                            const aggChange = prevBar.c > 0
                                ? Math.round(((lastBar.c - prevBar.c) / prevBar.c) * 10000) / 100
                                : null;
                            return { ticker: relT, price: Math.round(lastBar.c * 100) / 100, change: aggChange, logo: null, prevClose: prevBar.c, session: null, asOf: sourceTimeMs(lastBar.t) };
                        }
                    } catch {}
                    return missingRelated(relT);
                })
                .catch(() => missingRelated(relT));
        });

        // 느린 종목만 결측으로 남긴다. 먼저 도착한 다른 종목을 함께 버리지 않는다.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 3000); });
        const fetched = await Promise.all(snapPromises.map(async (p, i) =>
            (await Promise.race([p, timeout])) ?? missingRelated(top4[i])));
        clearTimeout(timer);
        // 정규장 밖에는 시간외 체결도 직전 정규장 공식 종가 한 쌍으로 맞춘다.
        // unified 출구·SSR 과 같은 함수/저장본 읽기(벤더 호출 추가 0). 정규장 값은 그대로.
        const topRelated = ((await officialCloseRelated({ topRelated: fetched }, Date.now(), 1000).catch(() => null)) ?? { topRelated: fetched }).topRelated;

        return relatedResponse(ticker, relatedTickers, topRelated, source);

    } catch (error: any) {
        console.error('[Related Tickers API] Error:', error);
        return new Response(JSON.stringify({
            ticker, count: 0, label: '오류', topRelated: [], allTickers: [], error: error.message
        }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }
}
