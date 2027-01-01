import { addDaysYmd, etWallToMs, kstOf, mdw, weekdayOfYmd } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { impliedPctText } from '@/lib/earnings/earningsImplied';
import { weeklyPushPath } from '@/lib/app/reportLink';
import { CPI_2027, JOBS_2027 } from '@/lib/seo/macroDates2027';
import { FOMC_DECISIONS } from './fomcDecisions';
import type { PushLocale } from './aiLine';

export function nextPreviewWeek(now: number) {
  const today = etDateOf(now);
  const weekday = weekdayOfYmd(today);
  const start = addDaysYmd(today, weekday === 0 ? 1 : 8 - weekday);
  return { today, start, end: addDaysYmd(start, 4) };
}

export interface PreviewStock { ticker: string; pct: number; marketCap: number | null }

// 주·언어 단위 완료 표식과 별개로, 전송에 성공한 기기와 발표만 기록한다.
export const weeklyStockSentKey = (dev: string, ticker: string, date: string) =>
  `push:weekly:stock:${dev}:${ticker}:${date}`;

export function topWeeklyStocks<T extends PreviewStock>(stocks: T[]) {
  const eligible = stocks.filter(s => Number.isFinite(s.pct) && s.pct > 0);
  eligible.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0) || a.ticker.localeCompare(b.ticker));
  const top: T[] = [];
  for (const stock of eligible) {
    if (!top.some(s => s.ticker === stock.ticker)) top.push(stock);
    if (top.length === 3) break;
  }
  return top;
}

// ★12/20 실적 없는 주(연말) — ahead(첫 발표일)가 있으면 «다음 주» 대신 «다가오는 실적» 문구로 다음 실적 주를 미리 보인다.
export const weeklyAheadKey = (ticker: string, date: string) => `push:weekly:ahead:${ticker}:${date}`;
export function weeklyPayload(loc: PushLocale, week: ReturnType<typeof nextPreviewWeek>, stocks: PreviewStock[], ahead?: string | null) {
  if (stocks.length < 2) return null;
  // 고른 셋 안에서는 예상 변동폭이 큰 종목부터 — 제목 앞자리만 보고 여는 알림이다(12/30: 다음 편이 «PG ±4.9%»로 시작할 뻔했다)
  const ordered = [...stocks].sort((a, b) => b.pct - a.pct), lead = ordered[0].ticker;
  const names = ordered.map(s => `${s.ticker} ${impliedPctText(s.pct)}`).join(' · ');
  const decision = FOMC_DECISIONS.find(d => d >= week.start && d <= week.end);
  let fomc = '';
  if (decision) {
    const local = kstOf(etWallToMs(decision, '14:00')!);
    const hour = Number(local.time.slice(0, 2));
    if (loc === 'en') fomc = `FOMC rate decision: ${mdw(decision, loc)} at 2 p.m. ET. `;
    if (loc === 'ko') fomc = `${mdw(local.date, loc)} 새벽 ${hour}시 FOMC 금리 결정. `;
    if (loc === 'ja') fomc = `${mdw(local.date, loc)}午前${hour}時にFOMCが政策金利を発表。 `;
  }
  // FOMC 가 없는 주에는 고용·물가 발표 시각(둘 다 08:30 ET) — 실적이 비는 주에도 그 주에 볼 것을 알려 준다
  const jobs = JOBS_2027.find(d => d >= week.start && d <= week.end);
  const macro = jobs ?? CPI_2027.find(d => d >= week.start && d <= week.end);
  if (!decision && macro) {
    const t = kstOf(etWallToMs(macro, '08:30')!).time;
    if (loc === 'en') fomc = `${jobs ? 'US jobs report' : 'US CPI report'}: ${mdw(macro, loc)} at 8:30 a.m. ET. `;
    if (loc === 'ko') fomc = `${mdw(macro, loc)} ${t} 미국 ${jobs ? '고용보고서' : '소비자물가'} 발표. `;
    if (loc === 'ja') fomc = `${mdw(macro, loc)} ${t}に米${jobs ? '雇用統計' : 'CPI'}発表。 `;
  }
  if (ahead) {
    const from = mdw(ahead, loc);
    const aheadCopy = {
      ko: { title: `다가오는 실적 ${from}~: ${names}`, body: `${fomc && `${fomc}\n`}옵션이 예상한 변동폭입니다. 앱에서 종목별 예상과 실제 변동폭을 비교하세요.` },
      ja: { title: `今後の決算（${from}〜）：${names}`, body: `${fomc && `${fomc}\n`}オプションが織り込む変動幅です。銘柄別の予想と実際の値動きをアプリで比較できます。` },
      en: { title: `Upcoming earnings from ${from}: ${names}`, body: `${fomc && `${fomc}\n`}Options-implied moves. Compare expected and actual moves in the app.` },
    };
    return { ...aheadCopy[loc], path: weeklyPushPath(loc, ahead, lead) };
  }
  const copy = {
    ko: { title: `다음 주 실적: ${names}`, body: `옵션이 예상한 변동폭입니다.${fomc ? '\n' : ' '}${fomc}앱에서 종목별 예상과 실제 변동폭을 비교하세요.` },
    ja: { title: `来週の決算：${names}`, body: `オプションが織り込む変動幅です。${fomc ? '\n' : ''}${fomc}銘柄別の予想と実際の値動きをアプリで比較できます。` },
    en: { title: `Next week’s earnings: ${names}`, body: `Options-implied moves.${fomc ? '\n' : ' '}${fomc}Compare expected and actual moves in the app.` },
  };
  return { ...copy[loc], path: weeklyPushPath(loc, null, lead) };
}
