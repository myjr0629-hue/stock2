// 크론 — «왜 움직였나» 예열. 인기 종목과 그날 크게 움직인 종목의 이유를 30분마다 확인한다.
// 같은 기사·같은 방향이면 모델을 다시 부르지 않는다(watchlistMoveShadow). 화면은 저장본만 읽는다.
import { NextRequest, NextResponse } from 'next/server';
import { PREWARM_TICKERS } from '@/lib/ai/creditPacing';
import { etDateOf, isNonTradingDay } from '@/lib/marketCalendar';
import { generateLines } from '@/services/watchlistAiLineService';
import { loadMovers } from '@/services/todayPicksService';

// 많이 담지만 인기 목록에 없는 종목 — 빠지면 장전 글에 머문다
const ALSO_HELD = ['MRVL', 'SNDK', 'RKLB', 'ASTS', 'IONQ', 'RGTI', 'OKLO', 'VST', 'NVO'];

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const t0 = Date.now();
    if (isNonTradingDay(etDateOf(t0))) return NextResponse.json({ success: true, skipped: 'non-trading-day' });
    const movers = await loadMovers(t0).then(m => m.rows.map(r => r.ticker)).catch(() => [] as string[]);
    // 크게 움직인 종목부터 — 시간이 모자라면 뒤쪽 인기 종목이 다음 회차로 밀린다.
    const targets = [...new Set([...movers.slice(0, 25), ...ALSO_HELD, ...PREWARM_TICKERS])];
    const r = await generateLines([], { whyTickers: targets, loc: 'en', deadline: t0 + 270_000 });
    console.log(`[Cron/MoveWhy] ${targets.length}종목 ${r.ms}ms`);
    return NextResponse.json({ success: true, tickers: targets.length, movers: movers.length, ms: Date.now() - t0 });
}
