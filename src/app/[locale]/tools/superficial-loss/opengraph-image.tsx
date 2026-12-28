import { SUPERFICIAL_COPY as c } from '@/lib/seo/superficialLossCopy';
import { calculatorOg } from '../_shared/calculatorOg';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Superficial Loss Calculator — Canada — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function SuperficialLossOg() {
  return calculatorOg('en', c.title, '20 ÷ 50 × $400 CAD', 'Estimated denied loss', '$160.00', 52);
}
