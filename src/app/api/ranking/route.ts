import { NextRequest, NextResponse, after } from 'next/server';
import { queryItems, TABLES } from '@/lib/aws/dynamoClient';
import { isCollectorRow } from '@/lib/app/intelOptionsBasis';
import { getFromCache, setInCache } from '@/services/redisClient';
import { getDarkPoolBatch } from '@/services/darkPool';
import {
    Row, dailySnapshots, deviationOf, median, ratioDistance, sessionPhase, latestCompleteWith, readinessOf, dailyValues, sessionValues,
    afterCloseState, isCompleteOptionEod,
} from '@/lib/rankings/engine';
import { RANKINGS, byId } from '@/lib/rankings/registry';
import { rankingCacheKey, RANKING_DEFAULT_DAYS, RANKING_DEFAULT_TOP } from '@/lib/rankings/cacheKey';
import { issuerKey, isUnlistedTicker } from '@/lib/rankings/unlisted';
import { fetchInsiderBuys, fetchFundamentals } from '@/lib/rankings/sources';
import { getMarketEarningsCalendar } from '@/services/earningsCalendarService';
import { pickNextEarnings, ymdOf, type EarningsCandidate } from '@/lib/earningsDate';
import { daysBetweenYmd, etDateOf } from '@/lib/marketCalendar';
import { tryBackgroundLock, releaseBackgroundLock, ageSec } from '@/lib/cache/staleLock';
import { fetchMassive } from '@/services/massiveClient';
import { LIVE_POOL_SIZE, STRUCT_LIVE_RULES, warmLiveQuotes, withLivePrices, type QuoteDeps, type QuoteEntry } from '@/lib/rankings/livePrice';

// ============================================================================
// /api/ranking — 랭킹 엔진.
//
//   GET /api/ranking                → 어떤 랭킹이 있고 지금 무엇이 되는지
//   GET /api/ranking?run=all        → 전부 실행
//   GET /api/ranking?run=stealth    → 하나만 실행
//
// 장중(intraday)과 마감 후(postclose)를 구분한다. 마감 후 랭킹은 «마지막으로 끝난
// 정규장»의 FINRA 자료로 돌고, 블록마다 그 날짜(session)를 싣는다 — 어제 것을
// 오늘인 척 내보내지 않는 방법은 숨기는 게 아니라 날짜를 다는 것이다.
// 두 세션 이상 뒤처진 자료만 «없음»으로 보고한다(engine.afterCloseState).
// ============================================================================

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UNIVERSE = [
    'NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'META', 'GOOGL', 'AVGO', 'AMD', 'MU',
    'NFLX', 'PLTR', 'COIN', 'SMCI', 'INTC', 'JPM', 'UNH', 'XOM', 'LLY', 'COST',
    'BA', 'CAT', 'QQQ', 'SPY', 'IWM',
];
const ETF = new Set(['SPY', 'QQQ', 'IWM', 'DIA', 'TLT', 'GLD']);

// ivSkew 는 뺐다 — 실측 300행 전부 0 이다(생산자가 채우지 않는다).
// ⚠️ [2026-09-03] 축을 실측으로 골랐다 (scripts/_axis-quality.js · 10종목 30일).
//    「하루안 범위 ÷ 날짜간 변화」가 크면 **그날의 값이 존재하지 않는다** —
//    어느 스냅샷을 집었느냐가 값을 정한다. 그래서 아래 셋을 뺐다:
//      whaleScore 10.5배 · dex 4.0배 · squeezeProbability 2.3배(+동조율 57%)
//    특히 squeezeProbability 는 랭킹이 60 이라 할 때 **앱 화면은 15** 였다 —
//    사용자가 앱에서 확인 못 하는 순위는 오보다.
//    ivSkew 도 예전에 뺐다 — 실측 300행 전부 0(생산자가 안 채운다).
//    ※ 이 목록은 /api/ranking/deviation 의 METRICS 와 **같아야 한다.**
//      갈라지면 두 주소가 다른 답을 주고, 그때 어느 쪽이 맞는지 알 수 없다.
const DEV_AXES: Array<{ key: string; label: { ko: string; en: string; ja: string } }> = [
    { key: 'pcr', label: { ko: '풋콜 비율(미결제약정)', en: 'P/C ratio (OI)', ja: 'プットコール比率(建玉)' } },
    { key: 'totalCallOI', label: { ko: '콜 미결제약정', en: 'Call OI', ja: 'コール建玉' } },
    { key: 'totalPutOI', label: { ko: '풋 미결제약정', en: 'Put OI', ja: 'プット建玉' } },
    { key: 'totalPremium', label: { ko: '옵션 자금', en: 'Option premium', ja: 'オプション資金' } },
];

const hist = async (table: string, ticker: string, days: number) => {
    const rows = await queryItems<Row>(
        table, 'ticker = :t AND #ts > :since',
        { ':t': ticker, ':since': Date.now() - days * 86400e3 },
        { limit: 400, scanForward: true, maxItems: 3000, expressionNames: { '#ts': 'timestamp' } },
    );
    // 일별 스냅샷·레벨·옵션 세션을 만들기 전에 SPY 레거시/SPX 정규화 행을 제외한다.
    return table === TABLES.GEX_HISTORY ? rows.filter(isCollectorRow) : rows;
};

const marketStealthOf = (dp: Record<string, any>) =>
    median(Object.values(dp).map((x) => x.stealth).filter((v) => typeof v === 'number'));

async function pool25<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(5, items.length) }, async () => {
        while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
    }));
    return out;
}

export async function GET(req: NextRequest) {
    const q = req.nextUrl.searchParams;
    const run = q.get('run');
    const days = Math.min(90, Math.max(10, Number(q.get('days')) || RANKING_DEFAULT_DAYS));
    const top = Math.min(10, Math.max(1, Number(q.get('top')) || RANKING_DEFAULT_TOP));
    const sess = sessionPhase();

    const catalog = RANKINGS.map((r) => ({
        id: r.id, phase: r.phase, name: r.name, what: r.what, why: r.why,
        source: r.source, guards: r.guards, direction: r.direction,
    }));

    if (!run) {
        return NextResponse.json({
            ok: true, docs: 'https://www.signumhq.com/ranking-api.md',
            session: sess, rankings: catalog,
            usage: 'run=all 또는 run=<id> 로 실행. 각 랭킹의 what/why 가 그대로 쓰는 법이다.',
        });
    }

    const wanted = run === 'all' ? RANKINGS : (byId(run) ? [byId(run)!] : []);
    if (!wanted.length) {
        return NextResponse.json({ ok: false, error: `모르는 랭킹: ${run}`, available: RANKINGS.map((r) => r.id) }, { status: 400 });
    }

    // v4 — 미가용 블록에 name/phase/what/why 를 실었다. 옛 페이로드가 200 OK 로 나가면
    //      화면이 카드 제목에 id 를 그대로 찍는다(캐시 10분).
    // v5 — 엔진의 영어 표시명을 줄였다(카드 제목이 잘려서). 이름이 응답에 실려 있으므로
    //      키를 올리지 않으면 옛 긴 이름이 10분 더 나간다.
    // v8 — 마감 후 블록에 session·state 를 실었다(화면이 날짜 칩을 그린다).
    // v9 — [2026-10-07] 저장 TTL 을 12시간으로 늘렸다(아래 SWR). ⚠️ v8 키를 그대로 쓰면 «옛 코드»(적중이면 나이를 안 보고 그대로 응답)가
    //      12시간짜리 사본을 «신선»으로 내보낸다 — 프리뷰·운영이 한 Redis 를 쓰므로(배포 순서가 어긋나는 동안) 키를 올려 갈라 둔다.
    // v10 — [2026-10-19] rank 척도 변경(ratioDistance). 판본 문자열은 lib/rankings/cacheKey 하나에서만 올린다(소비자 aiqContextService 가 같은 키를 읽는다).
    // v11 — 수집일 대신 원천 EOD 세션으로 대표 행·표시 날짜를 운반한다.
    const CACHE = rankingCacheKey(run, days, top);

    // ★ [2026-10-07 앱 성능] «사용자 요청 안에서 7~13초 계산을 기다리지 않는다».
    //   예전: 캐시 600초 — 식으면 다음 사용자가 계산(콜드 7~13초, 앱 랭킹 화면의 첫 숫자까지 12초)을 그대로 맞았다.
    //   지금: 정상본을 12시간 두고(저장 TTL), 신선(10분) 안이면 그대로 · 식었으면 «정상본을 즉시 주고 갱신은 응답 뒤» ·
    //         너무 낡았을 때만 요청 안에서 계산한다. 크론(cron/app-warm)이 5~20분마다 refresh=1 로 미리 굽는다.
    //   장중에는 정상본 허용 나이를 30분으로 조인다(옵션 스냅샷이 15분마다 바뀐다). 나이는 응답 _ageSec·generatedAt 로 드러낸다.
    const FRESH_MS = 10 * 60_000;
    const MAX_STALE_MS = sess.regularOpen ? 30 * 60_000 : 12 * 3600_000;
    const STORE_TTL_SEC = 12 * 3600;
    const LOCK = `perf:lock:${CACHE}`;
    const t0 = Date.now();

    const buildRanking = async () => {
    const needFlow = wanted.some((r) => ['deviation', 'multi-axis', 'money-vs-oi'].includes(r.id));
    const needGex = wanted.some((r) => ['maxpain-gap', 'gamma-flip', 'volatility-bet'].includes(r.id));
    const needDp = wanted.some((r) => r.needsPostClose);
    const needInsider = wanted.some((r) => r.id === 'insider-conviction');
    const needFunda = wanted.some((r) => r.id === 'deep-value-fcf');

    // ── 자료 수집 ────────────────────────────────────────────────────────
    const flowSnaps: Record<string, any[]> = {};
    const flowRaw: Record<string, Row[]> = {};
    const gexSnaps: Record<string, any[]> = {};
    const gexRaw: Record<string, Row[]> = {};
    // ⚠️ [2026-09-03] 구조 랭킹(맥스페인·감마플립)이 25종목만 보고 있었다.
    //    읽던 `signum-gex-history` 는 **페이지 방문 때만** 쓰이는 경로라
    //    표본 120종목 중 112개가 2026-08-28 에 멈춰 있었다(사실상 죽은 소스).
    //    `/api/cron/structure-build` 가 2,001종목을 8조각으로 굽는다(실측 100%·10초).
    //    그걸 읽으면 «25 → 2,001» 이 되고, 직렬 루프도 없어진다.
    // 구조 캐시는 «항상» 읽는다. 구조 랭킹의 재료이면서 동시에 **유효 유니버스의
    // 정본**이기도 하다 — 다크풀 랭킹도 이 목록을 써야 25종목에 갇히지 않는다.
    // 조각 8개 읽기라 비용이 거의 없다.
    const structRows: Record<string, any> = {};
    {
        try {
            const parts = await Promise.all(
                Array.from({ length: 8 }, (_, i) =>
                    getFromCache<{ rows: any[]; ts: number }>(`structure:part:v3:${i}`).catch(() => null)),
            );
            for (const pt of parts) {
                for (const r of (pt?.rows ?? [])) if (r?.t) structRows[r.t] = r;
            }
        } catch { }
    }
    const STRUCT_UNIVERSE = Object.keys(structRows);
    // ★ [2026-10-07] 종목 25개 × 표 2개를 «한 줄로» 읽던 것을 5개씩 동시에(pool25) — 결과는 종목 키로 쌓이므로 순서와 무관하다.
    //   동시성 5 는 pool25 의 설계값 그대로(DynamoDB 한도 보호) — 늘리지 않는다.
    await pool25(UNIVERSE, async (t) => {
        if (needFlow) {
            try {
                const raw = await hist(TABLES.FLOW_HISTORY, t, days);
                flowRaw[t] = raw; flowSnaps[t] = dailySnapshots(raw);
            } catch { }
        }
        if (needGex) {
            try {
                const raw = await hist(TABLES.GEX_HISTORY, t, days);
                gexRaw[t] = raw; gexSnaps[t] = dailySnapshots(raw);
            } catch { }
        }
    });

    // 옵션이 보고 있는 최신 세션 — 옵션 축(IV 랭크)이 멈췄는지 판정할 때 쓴다.
    // 원천 날짜를 보존한 대표 행에서 구한다. 다크풀 판정은 독립된 마감 시계를 쓴다.
    const optionSession = [...Object.values(flowSnaps), ...Object.values(gexSnaps)]
        .flat().reduce<string | null>((m, s: any) => (s?._d && (!m || s._d > m) ? s._d : m), null);

    const dp: Record<string, any> = {};
    let dpMeta: any = { available: false, reason: '요청되지 않음' };
    if (needDp) {
        try {
            // ⚠️ 이 키는 2.19MB 다. 두 번 동시에 읽으면 5초 타임아웃을 넘겨
            //    다크풀이 «에러 없이» 사라진다. 한 번만 읽는다.
            // 다크풀도 25종목만 보고 있었다. FINRA 키는 한 덩어리라 목록 길이와
            // 무관하게 한 번만 읽는다 — 넓혀도 비용이 같다.
            const dpUni = STRUCT_UNIVERSE.length ? STRUCT_UNIVERSE : UNIVERSE;
            const batch = await getDarkPoolBatch(dpUni.filter((t) => !ETF.has(t)));
            const list = Object.values(batch);
            // 판본 날짜 = 행 날짜 중 가장 최근. 거래가 없던 종목은 옛 행이 «자기 날짜»를 달고
            // 이월돼 있어서(9/28 실측 12,952행 중 807) list[0] 하나로 정하면 그 옛 날짜가
            // 판본 날짜 행세를 한다.
            const dpDate = list.reduce<string | null>((m, r) => (r.date && (!m || r.date > m) ? r.date : m), null);
            const { state, lastClosed } = afterCloseState(dpDate);
            if (!list.length || !dpDate) dpMeta = { available: false, reason: '자료 없음' };
            else if (state === 'stale') {
                dpMeta = { available: false, stale: true, state, date: dpDate, expected: lastClosed,
                    reason: `자료가 멈춰 있음 — 보유분 ${dpDate}, 마지막 마감 ${lastClosed}` };
            } else {
                // 이월 행은 «다른 세션의 값»이다 — 이 마감의 순위에 섞지 않는다.
                let carried = 0;
                for (const [t, r] of Object.entries(batch)) {
                    if (r.date === dpDate) dp[t] = r; else carried++;
                }
                dpMeta = {
                    available: true, state, date: dpDate, expected: lastClosed,
                    covered: Object.keys(dp).length, carried,
                    ...(state === 'fresh' ? {} : {
                        reason: state === 'pending'
                            ? `${lastClosed} 마감분은 적재 전(보통 17:45 ET) — ${dpDate} 마감 기준`
                            : `${lastClosed} 마감분 지연 — ${dpDate} 마감 기준`,
                    }),
                };
            }
        } catch { dpMeta = { available: false, reason: '조회 실패' }; }
    }

    const insider = needInsider ? await fetchInsiderBuys(4).catch(() => null) : null;
    const funda = needFunda ? await fetchFundamentals(UNIVERSE).catch(() => null) : null;

    // ── 랭킹별 계산 ──────────────────────────────────────────────────────
    const results: Record<string, any> = {};
    const devByTicker: Record<string, any[]> = {};

    for (const spec of wanted) {
        const rows: any[] = [];
        const skipped: Record<string, number> = {};
        const bump = (r: string) => { skipped[r] = (skipped[r] || 0) + 1; };

        if (spec.id === 'deviation' || spec.id === 'multi-axis') {
            for (const t of UNIVERSE) {
                const snaps = flowSnaps[t]; if (!snaps?.length) { bump('이력없음'); continue; }
                for (const ax of DEV_AXES) {
                    const { ok, reason } = deviationOf(snaps, ax.key);
                    if (!ok) { bump(reason || '제외'); continue; }
                    // 점수류에서 오늘이 «정확히 0» 이면 측정된 0 인지 미계산인지 모른다.
                    if (ok.today === 0 && /Score|Probability/i.test(ax.key)) { bump('0값모호'); continue; }
                    const rank = ratioDistance(ok.ratio);
                    if (rank === null || !Number.isFinite(rank)) continue;
                    const item = { ticker: t, metric: ax.key, label: ax.label, ...ok, rank };
                    rows.push(item);
                    (devByTicker[t] ||= []).push(item);
                }
            }
        }

        if (spec.id === 'maxpain-gap' || spec.id === 'gamma-flip') {
            const field = spec.id === 'maxpain-gap' ? 'maxPain' : 'flipLevel';
            const bound = STRUCT_LIVE_RULES[spec.id].bound;   // ★ 실시간 가격 재계산(lib/rankings/livePrice)과 «같은 한계»를 쓴다
            // 구조 캐시가 있으면 그걸 쓴다(2,001종목). 없으면 옛 경로로 물러난다.
            const src = STRUCT_UNIVERSE.length ? STRUCT_UNIVERSE : UNIVERSE;
            const F = field === 'maxPain' ? 'mp' : 'fl';
            for (const t of src) {
                const sr = structRows[t];
                // ★ [2026-09-29] 레벨은 구조 한 벌(structure-build 조각)뿐 — GEX 이력(signum-gex-history)의 flipLevel 은
                //   수집 Lambda 의 «(콜월+풋플로어)/2», maxPain 은 여러 만기 합산이라 같은 이름의 다른 값이다.
                //   조각이 없는 종목은 이 두 랭킹에서 뺀다(없는 것은 없다고).
                const s = sr
                    ? { price: sr.px, maxPain: sr.mp, flipLevel: sr.fl, _d: sr.chainDate ?? null, oi: sr.oi }
                    : null;
                if (!s) { bump('구조없음'); continue; }
                // 저가주는 행사가 간격이 잡음이 된다($6 의 0.02% 는 0.1센트다)
                if (sr && (!(sr.px >= 15) || !(sr.oi >= 20000))) { bump('저가·저유동성'); continue; }
                const price = Number(s.price), lvl = Number(sr ? sr[F] : s[field]);
                if (!(price > 0) || !(lvl > 0)) { bump('값없음'); continue; }
                const gap = spec.id === 'maxpain-gap' ? (lvl - price) / price : (price - lvl) / price;
                // 계산이 어긋난 값은 지어내지 말고 버린다
                if (Math.abs(gap) > bound) { bump('범위밖(계산오류 의심)'); continue; }
                rows.push({
                    ticker: t, metric: spec.id, label: spec.name,
                    price, level: lvl, gapPct: Math.round(gap * 1000) / 10, date: s._d,
                    // 이격도는 «먼» 순, 감마플립은 «가까운» 순
                    rank: spec.direction === 'proximity' ? -Math.abs(gap) : Math.abs(gap),
                });
            }
        }

        if (spec.id === 'money-vs-oi') {
            for (const t of UNIVERSE) {
                // 프리미엄과 OI 를 «한 행에» 가진, 구조 EOD 로 검증한 최신 세션 행만 쓴다(engine.latestCompleteWith).
                const s = latestCompleteWith(flowRaw[t] || [], ['callPremium', 'putPremium', 'totalCallOI', 'totalPutOI']);
                if (!s) { bump('프리미엄+OI 동시 보유 행 없음'); continue; }
                const cp = Number(s.callPremium), pp = Number(s.putPremium);
                const co = Number(s.totalCallOI), po = Number(s.totalPutOI);
                const dollarRatio = cp / pp, oiRatio = co / po;
                const disagree = Math.abs(Math.log(dollarRatio) - Math.log(oiRatio));
                if (disagree < Math.log(1.5)) { bump('불일치 작음'); continue; }
                rows.push({
                    ticker: t, metric: 'money-vs-oi', label: spec.name, date: s._d,
                    dollarRatio: Math.round(dollarRatio * 100) / 100,
                    oiRatio: Math.round(oiRatio * 100) / 100,
                    callPremium: cp, putPremium: pp, callOI: co, putOI: po,
                    partial: !isCompleteOptionEod(s),
                    rank: disagree,
                });
            }
        }

        if (spec.needsPostClose) {
            if (!dpMeta.available) {
                // ⚠️ 이름·단계를 안 실으면 화면이 카드 제목에 «darkpool-volume» 같은 id 를 그대로 찍고,
                //    phase 가 없어 탭 분류에서도 빠진다(실측: 11종인데 탭 합이 8).
                results[spec.id] = {
                    available: false, phase: spec.phase, name: spec.name, what: spec.what, why: spec.why,
                    reason: dpMeta.reason, state: dpMeta.state ?? null, session: null, items: [],
                };
                continue;
            }
            if (dpMeta.carried) skipped['이월(다른 세션)'] = dpMeta.carried;
            const list = Object.values(dp) as any[];
            const mktVolRatio = median(list.map((x) => x.volRatio).filter((v) => typeof v === 'number' && v > 0)) ?? 1;
            const mktStealth = marketStealthOf(dp) ?? 50;

            for (const [t, r] of Object.entries(dp) as [string, any][]) {
                if (spec.id === 'darkpool-volume') {
                    const rel = typeof r.volRatio === 'number' && r.volRatio > 0 ? r.volRatio / mktVolRatio : null;
                    if (rel === null || (rel < 1.35 && rel > 1 / 1.35)) { bump('배수작음'); continue; }
                    rows.push({ ticker: t, metric: spec.id, label: spec.name, date: r.date,
                        today: r.volume, baseline: Math.round(r.volume / r.volRatio), ratio: rel,
                        rawRatio: r.volRatio, marketRatio: Math.round(mktVolRatio * 100) / 100,
                        percentile: r.volP, rank: ratioDistance(rel) });
                }
                if (spec.id === 'darkpool-short') {
                    if (typeof r.shortDev !== 'number' || Math.abs(r.shortDev) < 8) { bump('이탈작음'); continue; }
                    rows.push({ ticker: t, metric: spec.id, label: spec.name, date: r.date,
                        today: r.shortPct, baseline: r.shortAvg, deviationPp: r.shortDev,
                        percentile: r.shortP, rank: Math.abs(r.shortDev) / 49 });
                }
                if (spec.id === 'stealth') {
                    if (typeof r.stealth !== 'number') { bump('표본부족'); continue; }
                    // ⚠️ 시장 전체가 조용한 날엔 모든 종목의 volP 가 같이 내려가
                    //    전부 DISTRIBUTION 으로 찍힌다(실측: 상위 3개가 9·10·20점).
                    //    그건 종목 이야기가 아니라 그날 시장 이야기다.
                    //    → 50 이 아니라 «그날 시장 중앙값» 에서 얼마나 벗어났는지로 본다.
                    const dev = r.stealth - mktStealth;
                    if (Math.abs(dev) < 18) { bump('시장과 비슷'); continue; }
                    rows.push({ ticker: t, metric: 'stealth', label: spec.name, date: r.date,
                        stealth: r.stealth, marketStealth: mktStealth, deviation: Math.round(dev),
                        regime: dev > 0 ? 'ACCUMULATION' : 'DISTRIBUTION', rawRegime: r.regime,
                        volP: r.volP, shortP: r.shortP,
                        rank: Math.abs(dev) / 50 });
                }
            }
        }

        if (spec.id === 'volatility-bet') {
            const rd = readinessOf(gexRaw, spec.requires!.field, spec.requires!.sessions);
            // ⚠️ 세션 수가 찼어도 «며칠 전에 멈춘» 자료면 안 된다. 실측: atmIv 가
            //    08-28 에서 끊긴 채 24세션이 차 있었고, 하필 그날이 이상치라
            //    여러 종목이 동시에 IV랭크 100 으로 나왔다 — 3일 전 값을
            //    「오늘」로 쓴 것이다. 다크풀과 같은 신선도 게이트를 건다.
            if (rd.ready && optionSession && rd.lastDate && rd.lastDate !== optionSession) {
                rd.ready = false; rd.stale = true;
                results[spec.id] = {
                    available: false, phase: spec.phase, name: spec.name, what: spec.what, why: spec.why,
                    readiness: { ...rd, note: spec.requires!.why },
                    reason: `자료가 멈춰 있음 — ${rd.field} 마지막 ${rd.lastDate}, 옵션은 ${optionSession} 세션`,
                    items: [],
                };
                continue;
            }
            if (!rd.ready) {
                results[spec.id] = {
                    available: false, phase: spec.phase, name: spec.name, what: spec.what, why: spec.why,
                    readiness: { ...rd, note: spec.requires!.why },
                    reason: `자료 축적 중 — ${rd.field} ${rd.have}/${rd.need} 세션 (약 ${Math.max(1, rd.need - rd.have)}거래일 남음)`,
                    items: [],
                };
                continue;
            }
            // 실적이 가까운 종목은 «달력에 있는 이유»다 — 이 랭킹의 핵심은 그걸 빼는 것.
            // ★ 2026-09-30 실적일은 공용 규칙(lib/earningsDate pickNextEarnings — FMP 실적 캘린더 우선)으로 고르고 D-n 은 오늘(ET)로 센다.
            //   예전엔 수확 Lambda 가 적은 DynamoDB EARNINGS:{t}.daysUntil(Finnhub · «적던 날» 기준)을 그대로 썼다 —
            //   NKE 처럼 Finnhub 이 분기를 건너뛴 종목(실제 D-1, Finnhub 12/16)은 «실적 앞 IV»인데도 이 랭킹에 들어갈 수 있었다.
            //   FMP 캘린더에 오늘 이후 행이 없는 종목만 DynamoDB 날짜(nextDate)를 쓴다(그 종목만 조회).
            const cal = await getMarketEarningsCalendar();
            const calByTicker = new Map<string, EarningsCandidate[]>();
            if (cal.ok) for (const r of cal.payload.rows || []) {
                const list = calByTicker.get(r.ticker);
                if (list) list.push(r); else calByTicker.set(r.ticker, [r]);
            }
            const todayET = etDateOf(Date.now());
            const earn = await pool25(UNIVERSE, async (t) => {
                const fmp = calByTicker.get(t) || [];
                let fin: EarningsCandidate[] = [];
                if (!fmp.some((r) => (ymdOf(r.date) || '') >= todayET)) {
                    const r = await queryItems<any>('signum-pattern-db', 'pattern = :p', { ':p': `EARNINGS:${t}` }, { limit: 1, scanForward: false });
                    const d = ymdOf(r?.[0]?.nextDate);
                    if (d) fin = [{ date: d }];
                }
                const next = pickNextEarnings({ fmp, finnhub: fin }, todayET);
                return [t, next ? (daysBetweenYmd(todayET, next.date) ?? NaN) : NaN] as [string, number];
            });
            const daysToEarnings = Object.fromEntries(earn);
            for (const t of UNIVERSE) {
                // «세션» 시계열 — 원시 행을 그대로 세면 15분 스냅샷이 표본이 된다.
                // ★ [10/4] 정규장 세션 열쇠(주말·휴장 행은 직전 세션으로) — ET 달력일로 묶으면 토·일이 같은 값으로 «세션»이 됐다
                const series = sessionValues(gexRaw[t] || [], 'atmIv').map((x) => x.v);
                if (series.length < spec.requires!.sessions) { bump('이력부족'); continue; }
                const today = series[series.length - 1];
                const past = series.slice(0, -1);
                const rank = (past.filter((v) => v < today).length / past.length) * 100;
                if (rank < 80) { bump('IV 세션 백분위 80 미만'); continue; }
                const d = daysToEarnings[t];
                if (Number.isFinite(d) && d >= 0 && d <= 14) { bump('실적 D-14 이내(달력에 있는 이유)'); continue; }
                rows.push({
                    ticker: t, metric: 'volatility-bet', label: spec.name,
                    // ★ [10/4] 이름 분리 — «IV 랭크»는 src/lib/ivRank.ts 한 정의(최근 200표본 백분위)다. 이건 세션 단위(20세션+) 백분위라
                    //   다른 지표 → 필드·라벨 «IV 세션 백분위»(ivSessionPct). 같은 이름에 두 정의를 두지 않는다.
                    ivSessionPct: Math.round(rank), atmIv: Math.round(today * 100) / 100,
                    daysToEarnings: Number.isFinite(d) ? d : null,
                    sessions: series.length, rank: rank / 100,
                });
            }
        }

        if (spec.id === 'insider-conviction') {
            if (!insider?.buys?.length) { bump('신고 없음'); }
            else {
                // 한 종목에 여러 임원이 사면 «회사 단위»로 합친다 — 그게 신호다.
                //   비상장 발행사는 티커가 'N/A'·'NONE'·빈값이라 회사명으로 묶는다(다른 회사끼리 합쳐지지 않게).
                const byIssuer = new Map<string, any>();
                for (const b of insider.buys) {
                    const key = issuerKey(b);
                    if (!key) continue;
                    const g = byIssuer.get(key) || { ticker: isUnlistedTicker(b.ticker) ? 'N/A' : b.ticker, company: b.company, usd: 0, buyers: [] as any[], topExec: false, maxIncrease: 0 };
                    g.usd += b.usd; g.topExec = g.topExec || b.isTopExec;
                    if (b.increasePct != null) g.maxIncrease = Math.max(g.maxIncrease, b.increasePct);
                    g.buyers.push({ owner: b.owner, role: b.role, usd: Math.round(b.usd), shares: b.shares, price: b.price, increasePct: b.increasePct != null ? Math.round(b.increasePct * 10) / 10 : null, date: b.date });
                    byIssuer.set(key, g);
                }
                for (const g of byIssuer.values()) {
                    if (g.usd < 100000) { bump('금액 10만불 미만'); continue; }
                    g.metric = 'insider-conviction'; g.label = spec.name;
                    g.buyerCount = g.buyers.length;
                    g.date = g.buyers[0]?.date ?? null;
                    // 금액이 기본, «C레벨»과 «지분 증가율»이 가산 —
                    // 대주주가 금액만으로 늘 이기면 랭킹이 매번 같아진다.
                    g.rank = Math.log10(g.usd) + (g.topExec ? 0.8 : 0) + Math.min(1.5, (g.maxIncrease || 0) / 100);
                    rows.push(g);
                }
            }
        }

        if (spec.id === 'deep-value-fcf') {
            const list = Object.values(funda || {}).filter((f) => f.evToEbitda != null && f.fcfYield != null && f.debtToEquity != null);
            if (!list.length) { bump('펀더멘털 없음'); }
            else {
                const medEv = median(list.map((f) => f.evToEbitda!).filter((v) => v > 0)) ?? 0;
                // ⚠️ 두 축을 «각자의 중앙값»으로 정규화한 뒤 곱한다.
                //    안 하면 EV/EBITDA 항(24.5/8.7 = 2.8)이 FCF수익률 항(2.24/10 = 0.22)을
                //    압도해서, 「현금창출 대비 저평가」인데 FCF 7.99% 종목이
                //    2.24% 종목 아래로 간다(실제로 그랬다). 이름과 순위가 어긋난다.
                const medFy = median(list.map((f) => f.fcfYield!).filter((v) => v > 0)) ?? 1;
                for (const f of list) {
                    if (!(f.debtToEquity! <= 0.8)) { bump('부채비율 초과'); continue; }
                    if (!(f.fcfYield! > 0)) { bump('FCF 음수'); continue; }
                    // 「업종 평균 대비 40% 저평가」를 유니버스 중앙값 기준으로 적용한다
                    if (!(medEv > 0 && f.evToEbitda! <= medEv * 0.6)) { bump('저평가 아님'); continue; }
                    rows.push({
                        ticker: f.ticker, metric: 'deep-value-fcf', label: spec.name,
                        fcfYield: Math.round(f.fcfYield! * 100) / 100,
                        evToEbitda: Math.round(f.evToEbitda! * 100) / 100,
                        universeMedianEvToEbitda: Math.round(medEv * 100) / 100,
                        debtToEquity: Math.round(f.debtToEquity! * 100) / 100,
                        operatingMargin: f.operatingMargin != null ? Math.round(f.operatingMargin * 1000) / 10 : null,
                        fcf: f.fcf, marketCap: f.marketCap, fiscalYear: f.fiscalYear,
                        // 현금창출(중앙값 대비) × 싸기(중앙값 대비) — 둘 다 있어야 올라온다
                        rank: (medFy > 0 ? f.fcfYield! / medFy : 1) * (medEv / f.evToEbitda!),
                    });
                }
            }
        }

        if (spec.id === 'multi-axis') {
            // ⚠️ 2026-09-07: devByTicker 는 spec 루프 «밖»에 선언돼 있고, 위 블록이
            //    deviation 과 multi-axis 두 spec에서 «모두» 돈다. run=all 이면 같은 축이
            //    두 번 쌓여서
            //      · 축 개수가 항상 2배로 표시되고(«4축»은 실제 2축)
            //      · **1축짜리가 «2축»으로 둔갑해 이 랭킹에 잘못 들어왔다**
            //        (실측: XOM/BA/NFLX 가 «Put OI 1.40× · Put OI 1.40×» 로 같은 축 두 번)
            //    「다축 동시 이탈」은 «서로 다른» 지표가 함께 튄 종목을 찾는 랭킹이므로
            //    이건 랭킹의 뜻 자체가 무너지는 버그다.
            //    → 지표(metric) 기준으로 한 번만 세다. 몇 번을 채웠든 결과가 같아진다.
            const grouped = Object.entries(devByTicker)
                .map(([t, dupes]) => {
                    const axes = [...new Map(dupes.map((a) => [a.metric, a])).values()];
                    return {
                        ticker: t, axisCount: axes.length,
                        axes: axes.map((a) => ({ metric: a.metric, label: a.label, ratio: Math.round(a.ratio * 100) / 100, today: a.today, baseline: a.baseline })),
                        date: axes[0]?.date ?? null,
                        partial: axes.some(a => a.partial),
                        rank: axes.length + axes.reduce((s, a) => s + a.rank, 0) / 10,
                    };
                })
                .filter((g) => g.axisCount >= 2);
            rows.length = 0; rows.push(...grouped);
        }

        // Invalid scores must never enter either the visible list or the live-price pool.
        const finiteRows = rows.filter(row => Number.isFinite(row.rank));
        finiteRows.sort((a, b) => b.rank - a.rank);
        // 한 종목이 상위를 독식하면 랭킹이 아니라 한 종목 소개가 된다.
        // ★ [2026-10-08] 구조 랭킹(감마플립·맥스페인)은 표시 행 외에 «스냅샷 순위 상위 풀»을 함께 저장한다 — 서빙 단계에서 정규장 중
        //   실시간 가격으로 이격 %·순위를 다시 매길 때 후보가 되고(응답에서는 걷는다), 스냅샷 밖 종목이 실시간으로 올라올 수 있다.
        const poolSize = STRUCT_LIVE_RULES[spec.id] ? Math.max(LIVE_POOL_SIZE, top) : 0;
        const seen = new Set<string>(); const picked: any[] = []; const pool: any[] = [];
        for (const r of finiteRows) {
            const key = issuerKey(r) ?? String(r.ticker);
            if (seen.has(key)) continue; seen.add(key);
            if (picked.length < top) picked.push(r);
            if (pool.length < poolSize) pool.push(r);
            if (picked.length >= top && pool.length >= poolSize) break;
        }

        results[spec.id] = {
            available: picked.length > 0, phase: spec.phase,
            name: spec.name, what: spec.what, why: spec.why, guards: spec.guards,
            candidates: rows.length, skipped, items: picked,
            ...(['deviation', 'multi-axis', 'money-vs-oi'].includes(spec.id)
                ? { partial: picked.some(r => r.partial) || Object.values(flowSnaps).some(s => s.length && !isCompleteOptionEod(s[s.length - 1])) } : {}),
            ...(poolSize ? { _pool: pool } : {}),
            // 마감 후 블록은 «어느 마감»의 순위인지 싣는다 — 화면은 이걸 날짜 칩으로 그린다
            ...(spec.needsPostClose ? { session: dpMeta.date, state: dpMeta.state } : {}),
            // 그날 시장 전체의 은밀 점수 중앙값 — 홈 카드의 눈금이 읽는다(순위에 든 종목이 없어도 값은 있다)
            ...(spec.id === 'stealth' ? { marketStealth: marketStealthOf(dp) } : {}),
        };
    }

    const payload = {
        ok: true, _v: 12, docs: 'https://www.signumhq.com/ranking-api.md',
        generatedAt: new Date().toISOString(), session: sess,
        optionSession, darkPool: dpMeta,
        partial: Object.values(results).some(r => r.partial),
        // 실제로 훑은 종목 수를 말한다. 하드코딩 25 를 그대로 말하면 거짓말이 된다.
        universe: (STRUCT_UNIVERSE.length || UNIVERSE.length),
        universeSource: STRUCT_UNIVERSE.length ? 'structure-build (2,001종목)' : '하드코딩 25종목(구조 캐시 없음)',
        results,
    };
    await setInCache(CACHE, payload, STORE_TTL_SEC).catch(() => { });
    return payload;
    };   // ← buildRanking 끝

    // ★ [2026-10-08] 서빙 단계: 정규장 중이면 구조 랭킹(감마플립·맥스페인) 행의 «현재가»를 실시간 시세로 — 레벨은 스냅샷 그대로,
    //   이격 %·순위는 실시간 가격으로 다시(lib/rankings/livePrice). 저장본(캐시)은 건드리지 않는다. 시세가 늦거나 실패하면 스냅샷 가격 그대로.
    //   시세는 «사용자를 기다리게 하지 않는다»(앱 성능 원칙): 공유 시세 사본(Redis ranking:liveq:v1)이 30초 안이면 그대로, 10분 안이면 가진 만큼 먼저 쓰고
    //   갱신은 응답 뒤(after)에서, 사본이 없거나 더 낡았을 때만 기다려 받는다(1.5초 제한 — 늦게 온 응답은 응답 뒤에 이어 받아 사본에 쓴다).
    //   크론 app-warm(refresh=1, 5분마다)이 사본도 같이 갱신한다. prefix 'ranking:' 은 EC2 에만 쓰고 Upstash 복제 목록에 없다.
    const quotesDeps: QuoteDeps = {
        fetchBatch: (tickers) => fetchMassive(
            `/v2/snapshot/locale/us/markets/stocks/tickers?tickers=${tickers.join(',')}`, {}, false, undefined, { cache: 'no-store' as RequestCache }),
        read: () => getFromCache<QuoteEntry>('ranking:liveq:v1'),
        write: async (entry, ttlSec) => { await setInCache('ranking:liveq:v1', entry, ttlSec); },
        background: (job) => { try { after(job); return true; } catch { return false; } },
        lock: () => tryBackgroundLock('perf:lock:ranking-liveq', 20),
        unlock: () => releaseBackgroundLock('perf:lock:ranking-liveq'),
    };
    const serve = async (payload: any, meta: Record<string, unknown>) => {
        // refresh=1(크론의 미리 굽기)은 응답을 쓰는 사람이 없다 — 시세는 받지 않고 공유 사본만 갱신해 둔다(정규장)
        const warming = q.get('refresh') === '1';
        if (warming && sess.regularOpen) await warmLiveQuotes(payload, quotesDeps);
        const out = await withLivePrices(payload, { regularOpen: sess.regularOpen && !warming, top, quotes: quotesDeps });
        // hit·stale·miss 모두 저장 당시의 시계 대신 응답 직전의 현재 세션을 싣는다.
        return NextResponse.json({ ...out, ...meta, session: sessionPhase(), _serverMs: Date.now() - t0 });
    };

    if (q.get('refresh') !== '1') {
        const hit = await getFromCache<any>(CACHE);
        const genMs = hit?.generatedAt ? Date.parse(hit.generatedAt) : NaN;
        if (hit && Number.isFinite(genMs)) {
            const age = Date.now() - genMs;
            if (age <= FRESH_MS) {
                return serve(hit, { _cache: 'hit', _ageSec: ageSec(age) });
            }
            if (age <= MAX_STALE_MS) {
                // 마지막 정상값을 먼저 주고, 갱신은 응답 뒤에서(잠금으로 중복 방지)
                after(async () => {
                    if (!(await tryBackgroundLock(LOCK, 120))) return;
                    try { await buildRanking(); }
                    catch (e: any) { console.warn('[ranking] 배경 갱신 실패(정상본 유지):', e?.message); }
                    finally { await releaseBackgroundLock(LOCK); }
                });
                return serve(hit, { _cache: 'stale', _ageSec: ageSec(age) });
            }
        }
    }

    const payload = await buildRanking();
    return serve(payload, { _cache: 'miss', _ageSec: 0 });
}
