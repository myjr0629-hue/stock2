import { receiptActualPctText } from '@/lib/earnings/calendarScorecardDisplay';
import { impliedPctText } from '@/lib/earnings/earningsImplied';
import type { Loc } from '@/lib/todayPicks/types';
import type { GateReceipt } from './gateValue';

const COPY: Record<Loc, (ticker: string, expected: string, actual: string) => string> = {
  ko: (t, e, a) => `지난 실적 ${t}: 옵션 예상 ${e} → 실제 ${a}`,
  en: (t, e, a) => `Last report ${t}: options priced ${e} → moved ${a}`,
  ja: (t, e, a) => `前回決算 ${t}: オプション想定 ${e} → 実際 ${a}`,
};

export function gateReceiptCopy({ ticker, implied, actual }: GateReceipt, locale: Loc): string | null {
  if (!Number.isFinite(actual)) return null;
  return COPY[locale](ticker, impliedPctText(implied), receiptActualPctText(actual));
}
