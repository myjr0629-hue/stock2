// 새해 첫날 한 번 보내는 «내 종목 2026년 성적» 알림의 문장과 종목 고르기.
// 자료는 yearReturns2026.json 하나(정규장 종가, 분할 반영, 배당 제외). 연말 종가로 갱신되기 전에는 보내지 않는다.
import raw from '@/data/yearReturns2026.json';
import { devKey, sanitizeTickers } from '@/lib/signals/plan';
import type { Loc } from '@/lib/signals/types';

export const RECAP_LAST = '2026-12-31';
export const RECAP_DAY = '2027-01-01';
export const RECAP_SWITCH = 'year-recap:on';
export const recapMark = (token: string) => `push:sent:year2026:${devKey(token)}`;

type Data = { asOf: string; spy: number[]; etfs: Record<string, unknown[]>; rows: Record<string, unknown[]> };
const DATA = raw as unknown as Data;
export const recapReady = (data: Data = DATA) => data.asOf === RECAP_LAST;

function change(row: unknown[] | undefined): number | null {
  const [base, last] = row ?? [];
  if (typeof base !== 'number' || typeof last !== 'number' || !(base > 0) || !(last > 0)) return null;
  return (last / base - 1) * 100;
}
const pct = (v: number) => {
  const s = v.toFixed(1);
  return (Number(s) > 0 ? '+' : '') + (Number(s) === 0 ? '0.0' : s) + '%';
};

export function recapCopy(watchlist: unknown, locale: Loc, data: Data = DATA) {
  const spy = change(data.spy);
  if (spy === null) return null;
  const mine = (sanitizeTickers(watchlist) ?? [])
    .map(ticker => ({ ticker, value: ticker === 'SPY' ? null : change(data.rows[ticker] ?? data.etfs[ticker]) }))
    .filter((x): x is { ticker: string; value: number } => x.value !== null)
    .sort((a, b) => b.value - a.value);
  const nvda = change(data.rows.NVDA);
  const best = mine[0] ?? (nvda === null ? null : { ticker: 'NVDA', value: nvda });
  if (!best) return null;
  const t = best.ticker, p = pct(best.value), s = pct(spy);
  const ranked = mine.length > 1;
  const [title, body] = {
    ko: [ranked ? `내 종목 2026년 1위 ${t} ${p}` : `${t} 2026년 ${p}`,
      `S&P 500 ETF(SPY)는 ${s}(배당 제외). 1월 4일 개장 전에 옵션 포지션을 확인하세요.`],
    en: [ranked ? `Best of your stocks in 2026: ${t} ${p}` : `${t} in 2026: ${p}`,
      `S&P 500 ETF (SPY): ${s}, before dividends. Check options positioning before trading resumes January 4.`],
    ja: [ranked ? `登録銘柄の2026年1位 ${t} ${p}` : `${t}の2026年 ${p}`,
      `S&P 500 ETF（SPY）は${s}（配当除く）。1月4日の取引再開前に、オプションの建玉を確認できます。`],
  }[locale];
  return { ticker: t, title, body };
}
