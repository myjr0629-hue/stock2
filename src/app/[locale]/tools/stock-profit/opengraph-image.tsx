import { calculatorOg } from '../_shared/calculatorOg';
import { toLoc } from '@/lib/earningsWeek';
import { PROFIT_COPY } from '@/lib/seo/stockProfitCopy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock Profit Calculator — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function StockProfitOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = PROFIT_COPY[l];
  return calculatorOg(l, c.title, '10 × ($110 − $100)', c.profit, '+$100.00', l === 'en' ? 46 : 48);
}
