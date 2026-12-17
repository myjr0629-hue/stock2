import { stockReleasePending } from '@/lib/app/watchlistInsights';
import { addDaysYmd } from '@/lib/earningsWeek';
import { nextPreviewWeek } from '@/lib/push/weeklyPreview';
import { readWeeklyStocks } from '@/services/weeklyPreviewStocks';

export async function readOneStockCard(now: number, clock = Date.now) {
  const next = nextPreviewWeek(now);
  // 이번 주 남은 발표 + 다음 주가 비었을 때만 ET 오늘부터 35일 안의 가장 가까운 주로 넘어간다.
  const stocks = await readWeeklyStocks({ ...next, start: next.today }, now, true, {
    through: addDaysYmd(next.today, 35), clock,
  }).catch(() => []);
  const stock = stocks.find(candidate => stockReleasePending(candidate, clock()));
  const card = stock ? { ticker: stock.ticker, date: stock.date, hour: stock.hour, etTime: stock.etTime, pct: stock.pct } : null;
  return { card, today: next.today };
}
