import { JANUARY_COPY, januarySeason, januaryStats } from '@/lib/seo/januaryEffect';
import { mhLoc } from '@/lib/seo/marketHours';
import { calculatorOg } from '../tools/_shared/calculatorOg';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'January Effect — S&P 500 vs. Russell 2000 | SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function JanuaryOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = mhLoc((await params).locale), c = JANUARY_COPY[l], { all } = januaryStats();
  return calculatorOg(l, c.h1(januarySeason(Date.now()).year), c.og, `Russell 2000 vs. S&P 500 (${all.start}–${all.start + all.n - 1})`, `${all.wins}/${all.n}`, 64);
}
