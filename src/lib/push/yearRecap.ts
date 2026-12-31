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
    .map(ticker => ({ ticker, value: ticker === 'SPY' ? spy : change(data.rows[ticker] ?? data.etfs[ticker]) }))
    .filter((x): x is { ticker: string; value: number } => x.value !== null)
    .sort((a, b) => b.value - a.value);
  const s = pct(spy);
  // 담은 종목이 없으면(또는 SPY뿐이면) 고르는 화면으로 부른다. 누르면 모두 앱 성적표(app-view/year)가 열린다.
  const best = mine.find(x => x.ticker !== 'SPY');
  if (!best) {
    const [title, body] = {
      ko: [`2026년 S&P 500 ETF ${s}, 내 종목은?`, '들고 있던 종목을 고르면 2026년 평균과 S&P 500 안에서의 위치를 보여 드립니다.'],
      en: [`S&P 500 ETF in 2026: ${s}. And your stocks?`, 'Pick the stocks you held. See their 2026 average and where it ranks in the S&P 500.'],
      ja: [`2026年のS&P 500 ETFは${s}、保有銘柄は？`, '保有していた銘柄を選ぶと、2026年の平均騰落率とS&P 500の中での位置がわかります。'],
    }[locale];
    return { ticker: null, title, body };
  }
  const t = best.ticker, p = pct(best.value);
  // SPY가 가장 높으면 «1위»라고 쓰지 않는다
  const ranked = mine.length > 1 && best === mine[0];
  // 전부 내렸으면 «1위»가 아니라 «가장 덜 내린»
  const down = best.value < 0;
  const avg = pct(mine.reduce((sum, x) => sum + x.value, 0) / mine.length);
  const [title, body] = {
    ko: [ranked ? (down ? `2026년 내 종목 중 가장 덜 내린 ${t} ${p}` : `내 종목 2026년 1위 ${t} ${p}`) : `${t} 2026년 ${p}`,
      `${ranked ? `내 종목 평균은 ${avg}, ` : ''}S&P 500 ETF(SPY)는 ${s}입니다(배당 제외). 2026년 성적표를 확인해 보세요.`],
    en: [ranked ? (down ? `Smallest drop of your stocks in 2026: ${t} ${p}` : `Best of your stocks in 2026: ${t} ${p}`) : `${t} in 2026: ${p}`,
      `${ranked ? `Your average: ${avg}. ` : ''}S&P 500 ETF (SPY): ${s}, before dividends. See your 2026 report card.`],
    ja: [ranked ? (down ? `2026年に下げが最も小さかった登録銘柄 ${t} ${p}` : `登録銘柄の2026年1位 ${t} ${p}`) : `${t}の2026年 ${p}`,
      `${ranked ? `登録銘柄の平均は${avg}、` : ''}S&P 500 ETF（SPY）は${s}（配当除く）。2026年の成績表を見られます。`],
  }[locale];
  return { ticker: t, title, body };
}
