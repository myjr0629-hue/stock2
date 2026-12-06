import { NextResponse } from 'next/server';
import { stockReleasePending } from '@/lib/app/watchlistInsights';
import { nextPreviewWeek } from '@/lib/push/weeklyPreview';
import { readWeeklyStocks } from '@/services/weeklyPreviewStocks';

export const dynamic = 'force-dynamic';

export async function GET() {
  const now = Date.now();
  const stocks = await readWeeklyStocks(nextPreviewWeek(now), now, true).catch(() => []);
  const stock = stocks.find(candidate => stockReleasePending(candidate, Date.now()));
  const card = stock ? { ticker: stock.ticker, date: stock.date, hour: stock.hour, etTime: stock.etTime, pct: stock.pct } : null;
  return NextResponse.json(card, { headers: { 'cache-control': 'public, max-age=300, s-maxage=300' } });
}
