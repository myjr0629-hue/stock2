import { calculatorOg } from '../_shared/calculatorOg';
import { toLoc } from '@/lib/earningsWeek';
import { WASH_COPY } from '@/lib/seo/washSaleCopy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Wash Sale Calculator — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function WashSaleOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = toLoc((await params).locale), c = WASH_COPY[l];
  return calculatorOg(l, c.title, '100 × ($10 − $7.50)', c.disallowed, '$250.00', l === 'en' ? 40 : 35);
}
