import { NextResponse } from 'next/server';
import { stockReleasePending } from '@/lib/app/watchlistInsights';
import { nextPreviewWeek } from '@/lib/push/weeklyPreview';
import { readWeeklyStocks } from '@/services/weeklyPreviewStocks';

export const dynamic = 'force-dynamic';

export async function GET() {
  const now = Date.now();
  // ★12/14 이번 주 남은 발표 + 다음 주 — nextPreviewWeek 는 월~토에 «다음 주»만 줘서 이번 주 MU 같은 후보를 놓치고
  //   휴장 주(12/21~25)에는 후보 0 → 카드 null(신규 «종목 1개 무료» 자동 열기 중단)이었다.
  const next = nextPreviewWeek(now);
  const stocks = await readWeeklyStocks({ ...next, start: next.today }, now, true).catch(() => []);
  const stock = stocks.find(candidate => stockReleasePending(candidate, Date.now()));
  const card = stock ? { ticker: stock.ticker, date: stock.date, hour: stock.hour, etTime: stock.etTime, pct: stock.pct } : null;
  // 관문 12141439 ①: 오늘 발표 종목은 장 마감 동결 전후로 예상폭이 바뀐다 → 캐시하지 않는다(다른 날은 300초 그대로).
  const cache = card && card.date === next.today ? 'no-store' : 'public, max-age=300, s-maxage=300';
  return NextResponse.json(card, { headers: { 'cache-control': cache } });
}
