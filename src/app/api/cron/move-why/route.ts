// 크론 — «왜 움직였나» 예열. 인기 종목과 그날 크게 움직인 종목의 이유를 30분마다 확인한다.
// 같은 기사·같은 방향이면 모델을 다시 부르지 않는다(watchlistMoveShadow). 화면은 저장본만 읽는다.
import { NextRequest, NextResponse } from 'next/server';
import { MOVE_TICKERS } from '@/lib/ai/moveEvidence';
import { etDateOf, isNonTradingDay } from '@/lib/marketCalendar';
import { generateLines } from '@/services/watchlistAiLineService';
import { freshWhyWide, WHY_WIDE_KEY, WHY_WIDE_MAX } from '@/lib/ai/whyWide';
import { loadMovers } from '@/services/todayPicksService';
import { moveDay, moveKey } from '@/services/watchlistMovePublic';
import { readWhyMarket } from '@/services/whyMarketService';
import { makeMarketWhy } from '@/services/marketMoveService';
import { isWhyTicker, readWhyFeed, rememberWhyPages } from '@/services/whyPageService';
import { getFromCache, mgetFromCache, setInCache } from '@/services/redisClient';
import { INDEXNOW_HOST, submitIndexNow } from '@/lib/seo/indexNow';

const CHUNK = 50;

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** 이번 회차에 실제로 다시 확인된 종목 수 — 0 이면 겉으로만 성공한 것이다 */
async function countUpdated(tickers: string[], since: number): Promise<number> {
    const day = moveDay(since);
    let n = 0;
    for (let i = 0; i < tickers.length; i += CHUNK) {
        const docs = await mgetFromCache<{ at?: number }>(tickers.slice(i, i + CHUNK).map(t => moveKey(t, day))).catch(() => []);
        n += docs.filter(d => (d?.at ?? 0) >= since).length;
    }
    return n;
}

// «오늘 왜» 글은 몇 시간 안에만 검색된다 — 이 날 처음 이유가 나온 종목의 공개 페이지를 바로 알린다(종목·세션마다 한 번)
async function tellSearchEngines(now: number): Promise<number> {
    const today = moveDay(now), key = 'why:indexnow:' + today;
    const [done, moves] = await Promise.all([getFromCache<string[]>(key), readWhyFeed(now)]);
    await rememberWhyPages(moves, now).catch((e: Error) => console.warn('[Cron/MoveWhy] 페이지 목록 기록 실패:', e?.message));
    const market = await readWhyMarket(now);
    const candidates = moves.map(({ ticker, session, date }) => ({ ticker, session, date }));
    if (market.modified) candidates.push({ ticker: 'market', session: market.session, date: market.day });
    const sent = new Set(Array.isArray(done) ? done : []);
    const fresh = candidates.filter(m => m.date === today && !sent.has(m.ticker + ':' + m.session));
    if (!fresh.length) return 0;
    const paths = ['/why', ...new Set(fresh.map(m => '/why/' + m.ticker))];
    const res = await submitIndexNow(paths.flatMap(p => ['en', 'ja', 'ko'].map(l => `https://${INDEXNOW_HOST}/${l}${p}`)));
    if (!res.ok) throw new Error('indexnow ' + res.status);
    await setInCache(key, [...sent, ...fresh.map(m => m.ticker + ':' + m.session)], 3 * 86400);
    return fresh.length;
}

export async function GET(req: NextRequest) {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const t0 = Date.now();
    if (isNonTradingDay(etDateOf(t0))) return NextResponse.json({ success: true, skipped: 'non-trading-day' });
    // 시장 전체의 이유 — 종목보다 먼저(짧다). ?market=1 은 이것만 다시 만든다(점검용)
    const only = new URL(req.url).searchParams.get('market') === '1';
    const market = await readWhyMarket(t0).then(v => makeMarketWhy(v, t0, { force: only })).catch((e: Error) => { console.warn('[Cron/MoveWhy] 시장 이유 실패:', e?.message); return null; });
    if (market) console.log(`[Cron/MoveWhy] 시장 이유 ${market.status} ${market.reason ?? ''} 기사 ${market.count}`);
    if (only) return NextResponse.json({ success: true, market });
    const movers = await loadMovers(t0).then(m => m.rows.map(r => r.ticker)).catch(() => [] as string[]);
    // 크게 움직인 종목부터 — 시간이 모자라면 뒤쪽 인기 종목이 다음 회차로 밀린다.
    // 급등락 목록은 정규장과 마감 직후에 비어 있다 — 그때는 거래대금이 큰 급등락 종목을 대신 넣는다.
    const known = new Set(MOVE_TICKERS);
    const wide = movers.length ? [] : freshWhyWide(await getFromCache<unknown>(WHY_WIDE_KEY).catch(() => null), t0)
        .filter(t => !known.has(t) && isWhyTicker(t)).slice(0, WHY_WIDE_MAX);
    const targets = [...new Set([...movers.slice(0, 25), ...MOVE_TICKERS, ...wide])];
    // 저장소는 한 번에 읽는 키 수가 제한된다 — 100종목을 넘기면 읽기가 통째로 비어 아무것도 갱신되지 않는다
    for (let i = 0; i < targets.length && Date.now() < t0 + 235_000; i += CHUNK) {
        await generateLines([], { publicOnly: true, whyTickers: targets.slice(i, i + CHUNK), loc: 'en', deadline: t0 + 270_000 });
    }
    const updated = await countUpdated(targets, t0);
    const told = await tellSearchEngines(Date.now()).catch((e: Error) => { console.warn('[Cron/MoveWhy] 검색 통보 실패:', e?.message); return 0; });
    console[updated ? 'log' : 'error'](`[Cron/MoveWhy] ${targets.length}종목 중 ${updated} 갱신 ${Date.now() - t0}ms 검색 통보 ${told} 넓힘 ${wide.length}`);
    return NextResponse.json({ success: true, tickers: targets.length, updated, movers: movers.length, ms: Date.now() - t0 });
}
