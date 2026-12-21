import {
  EARNINGS_PAGE_TICKERS, buildEarningsPageView, weekWindows, type EarningsPageSnapshot,
} from './earningsPage';

// 채점·중복 제거는 종목 페이지와 동일하다. 요약과 표는 항상 같은 발표월의 완성된 행만 쓴다.
export function buildScorecardPage(snap: EarningsPageSnapshot, now: number, tickers = EARNINGS_PAGE_TICKERS) {
  const views = tickers.map(t => buildEarningsPageView(t, snap, now));
  const history = views.flatMap(v => v.history)
    .sort((a, b) => b.date.localeCompare(a.date) || a.ticker.localeCompare(b.ticker));
  const month = history[0]?.date.slice(0, 7);
  const grades = history.filter(r => r.date.startsWith(month));
  const within = grades.filter(r => !r.beyond).length;

  // 다음 주에 예상폭이 없으면 그 뒤 처음으로 예상폭이 있는 한 주(ET 월~일)를 쓴다.
  const { nextWeek } = weekWindows(now);
  const future = views.flatMap(({ next, implied }) =>
    snap.calendarOk && next && implied && next.date >= nextWeek[0] ? [{ ...next, implied }] : [])
    .sort((a, b) => a.date.localeCompare(b.date) || b.implied.pct - a.implied.pct || a.ticker.localeCompare(b.ticker));
  const week = future.length && future[0].date > nextWeek[1]
    ? weekWindows(Date.parse(`${future[0].date}T12:00:00Z`)).thisWeek : nextWeek;
  const preview = future.filter(r => r.date <= week[1]);
  return { grades, within, week, preview, indexable: grades.length > 0 || preview.length > 0 };
}
