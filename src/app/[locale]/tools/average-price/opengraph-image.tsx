import { calculatorOg } from '../_shared/calculatorOg';
import { toLoc } from '@/lib/earningsWeek';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock Average Price Calculator — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function AveragePriceOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = AVG_COPY[l];
  return calculatorOg(l, c.title, '10 × $100 + 10 × $80', c.result, '$90.00', l === 'ko' ? 54 : 62);
}
