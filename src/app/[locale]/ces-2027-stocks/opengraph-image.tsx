import { CES_COPY, NVDA } from '@/lib/seo/ces';
import { mhLoc } from '@/lib/seo/marketHours';
import { calculatorOg } from '../tools/_shared/calculatorOg';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'CES 2027 stocks — Nvidia during CES | SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function CesOg({ params }: { params: Promise<{ locale: string }> }) {
  const l = mhLoc((await params).locale), c = CES_COPY[l];
  return calculatorOg(l, c.h1, c.og, 'NVDA (2022–2026)', `${NVDA.down}/${NVDA.returns.length}`, 64);
}
