/**
 * 실적 종목 페이지의 질문·답 «발표일이 확정됐나요?» — 회사 공지 기록(earningsConfirmed)만으로 만든다. 외부 호출 없음.
 *   · 확정: 회사가 공지한 날. 공지일이 발표일 직전·당일이면(실적 보도자료를 근거로 채운 행) 공지일을 말하지 않는다.
 *   · 예정: 우리가 확인한 날 기준으로 «아직 공지 없음» + 지난 분기에는 며칠에 공지했는지.
 */
import { CONFIRMED_EARNINGS, PENDING_EARNINGS, type ConfirmedEarnings, type PendingEarnings } from '@/lib/earningsConfirmed';
import type { Loc } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { longDate } from './earningsPage';

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** 공지일을 «일정을 알린 날»로 말할 수 있는 행인가 — 회사 보도자료·공시이고 발표보다 이틀 이상 앞선 것만 */
export function announcedAhead(c: ConfirmedEarnings): number | null {
  if (c.sourceKind !== 'company-pr' && c.sourceKind !== 'sec-8k') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.announcedOn)) return null;
  const n = daysBetween(c.announcedOn, c.date);
  return n >= 2 && n <= 90 ? n : null;
}

export function dateStatusFaq(
  name: string, ticker: string, next: { date: string; dateStatus?: string } | null, l: Loc, nowMs: number,
  confirmed: readonly ConfirmedEarnings[] = CONFIRMED_EARNINGS, pending: readonly PendingEarnings[] = PENDING_EARNINGS,
): [string, string] | null {
  if (!next) return null;
  const today = etDateOf(nowMs);
  const q = { ko: `${name} 실적 발표일은 확정됐나요?`, ja: `${name}の決算発表日は確定していますか？`, en: `Has ${name} confirmed its next earnings date?` }[l];
  if (next.dateStatus === 'confirmed') {
    const row = confirmed.find((c) => c.ticker === ticker && c.date === next.date);
    if (!row || announcedAhead(row) == null || row.announcedOn > today) return null;
    const on = longDate(row.announcedOn, l), d = longDate(row.date, l);
    return [q, { ko: `네. 회사가 ${on}에 다음 실적 발표일을 ${d}로 공지했습니다.`, ja: `はい。会社が${on}に、次回の決算発表日を${d}と告知しました。`, en: `Yes. On ${on}, the company announced ${d} as its next earnings date.` }[l]];
  }
  if (next.dateStatus !== 'est') return null;
  const p = pending.find((x) => x.ticker === ticker && x.until >= today);
  if (!p) return null;
  const checked = longDate(etDateOf(Date.parse(p.checkedAt)), l);
  const prev = confirmed.filter((c) => c.ticker === ticker && c.date < today && announcedAhead(c) != null).sort((a, b) => b.date.localeCompare(a.date))[0];
  const base = {
    ko: `${checked} 확인 기준으로 회사 공지를 찾지 못했습니다. 표시된 날짜는 예정일이라 바뀔 수 있습니다.`,
    ja: `${checked}の確認時点で、会社の告知は見つかっていません。表示の日付は予定日で、変わることがあります。`,
    en: `Not that we could find (last checked ${checked}). The date shown is an estimate and may change.`,
  }[l];
  if (!prev) return [q, base];
  const n = announcedAhead(prev)!, d = longDate(prev.date, l), on = longDate(prev.announcedOn, l);
  return [q, base + {
    ko: ` 지난번에는 ${d} 발표를 ${n}일 전인 ${on}에 공지했습니다.`,
    ja: `前回は、${d}の発表を${n}日前の${on}に告知しました。`,
    en: ` For its previous report on ${d}, the company announced the date ${n} days ahead, on ${on}.`,
  }[l]];
}
