// 크론 — «왜 움직였나» 예열. 인기 종목과 그날 크게 움직인 종목의 이유를 30분마다 확인한다.
// 같은 기사·같은 방향이면 모델을 다시 부르지 않는다(watchlistMoveShadow). 화면은 저장본만 읽는다.
import { NextRequest, NextResponse } from 'next/server';
import { PREWARM_TICKERS } from '@/lib/ai/creditPacing';
import { etDateOf, isNonTradingDay } from '@/lib/marketCalendar';
import { generateLines } from '@/services/watchlistAiLineService';
import { loadMovers } from '@/services/todayPicksService';
import { moveDay } from '@/services/watchlistMovePublic';
import { readWhyFeed } from '@/services/whyPageService';
import { getFromCache, setInCache } from '@/services/redisClient';
import { INDEXNOW_HOST, submitIndexNow } from '@/lib/seo/indexNow';

// 많이 담지만 인기 목록에 없는 종목 — 빠지면 장전 글에 머문다
const ALSO_HELD = ['MRVL', 'SNDK', 'RKLB', 'ASTS', 'IONQ', 'RGTI', 'OKLO', 'VST', 'NVO'];

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// «오늘 왜» 글은 몇 시간 안에만 검색된다 — 이 날 처음 이유가 나온 종목의 공개 페이지를 바로 알린다(종목·세션마다 한 번)
async function tellSearchEngines(now: number): Promise<number> {
    const today = moveDay(now), key = 'why:indexnow:' + today;
    const [done, moves] = await Promise.all([getFromCache<string[]>(key), readWhyFeed(now)]);
    const sent = new Set(Array.isArray(done) ? done : []);
    const fresh = moves.filter(m => m.date === today && !sent.has(m.ticker + ':' + m.session));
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
    const movers = await loadMovers(t0).then(m => m.rows.map(r => r.ticker)).catch(() => [] as string[]);
    // 크게 움직인 종목부터 — 시간이 모자라면 뒤쪽 인기 종목이 다음 회차로 밀린다.
    const targets = [...new Set([...movers.slice(0, 25), ...ALSO_HELD, ...PREWARM_TICKERS])];
    const r = await generateLines([], { whyTickers: targets, loc: 'en', deadline: t0 + 270_000 });
    const told = await tellSearchEngines(Date.now()).catch((e: Error) => { console.warn('[Cron/MoveWhy] 검색 통보 실패:', e?.message); return 0; });
    console.log(`[Cron/MoveWhy] ${targets.length}종목 ${r.ms}ms 검색 통보 ${told}`);
    return NextResponse.json({ success: true, tickers: targets.length, movers: movers.length, ms: Date.now() - t0 });
}
