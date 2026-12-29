// 앱 «내 종목 2026년 성적표»의 순수 부분 — 형식·글·노출 기간. 등락률 자료는 서버(/api/app/my-2026)에만 둔다(앱 번들에 넣지 않는다). (2026-12-30)
import type { WlLocale } from './watchlistInsights';

export type YearCard = {
  tier: string; avg: string; up: boolean; beat: string; spy: string; asOf: string; shareText: string;
  rows: { t: string; name: string; pct: string; up: boolean }[]; missing: string[];
};
/** 내 종목 화면의 입구를 보이는 마지막 시각(뉴욕 2027-01-31 끝) */
export const YEAR_CARD_UNTIL = Date.parse('2027-02-01T05:00:00Z');
export const yearCardOpen = (now: number) => now < YEAR_CARD_UNTIL;
/** 이 기기가 성적표를 한 번 열었다 — 대시보드 입구를 거둔다 */
export const YEAR_SEEN_KEY = 'signumhq.year2026.seen';
export const yearCardPath = (locale: string) => `/${locale}/app-view/year`;
/** 공유 링크에 종목을 싣는 최대 수 — 웹 성적표가 10개까지 계산한다. 넘으면 종목 없이 «직접 만들기» 화면을 연다. */
export const YEAR_SHARE_MAX = 10;
export const yearShareParams = (tickers: readonly string[]): Record<string, string> =>
  tickers.length > 0 && tickers.length <= YEAR_SHARE_MAX ? { t: tickers.join(','), s: '1' } : {};
export const YEAR_PICKS: Record<WlLocale, readonly string[]> = {
  en: ['NVDA', 'AAPL', 'TSLA', 'PLTR', 'AMZN', 'MSFT', 'GOOGL', 'META', 'AMD', 'QQQ', 'VOO', 'SCHD'],
  ko: ['NVDA', 'TSLA', 'AAPL', 'PLTR', 'GOOGL', 'MSFT', 'AMZN', 'MU', 'QQQ', 'TQQQ', 'SOXL', 'SCHD'],
  ja: ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'PLTR', 'AVGO', 'VOO', 'VTI', 'QQQ'],
};

export const YEAR_COPY: Record<WlLocale, {
  title: string; back: string; pickLead: string; pickMax: string; make: string; again: string; avg: string; spy: string; share: string; copied: string;
  add: string; addNote: string; levels: (t: string) => string; levelsNote: string; missing: (s: string) => string; none: string; fail: string; retry: string; how: string; rowNote: string;
}> = {
  ko: {
    title: '내 종목 2026년 성적표', back: '뒤로', pickLead: '2026년에 들고 있던 종목을 골라 주세요.', pickMax: '5개까지 고를 수 있습니다.', make: '성적표 보기', again: '다시 고르기',
    avg: '2026년 평균 등락률', spy: 'S&P 500 ETF', share: '성적표 공유하기', copied: '링크를 복사했습니다', add: '내 종목에 담기', addNote: '담아 두면 이 종목들이 왜 움직였는지 내 종목 화면에서 볼 수 있습니다.',
    levels: (t) => `${t} 옵션 포지션 보기`, levelsNote: '미국 증시는 1월 4일에 다시 열립니다.', missing: (s) => `1년 가격 기록이 없어 뺀 종목: ${s}`, none: '이 종목들은 1년 가격 기록이 없습니다. 다른 종목을 골라 주세요.',
    fail: '성적표를 불러오지 못했습니다.', retry: '다시 시도', rowNote: 'S&P 500 종목과 비교해 어느 위치인지 확인하세요.', how: '2025년 마지막 종가와 비교한 등락률을 같은 비중으로 평균 냈습니다. 배당은 넣지 않았으며, 산 시점과 금액에 따라 달라지는 실제 수익률과는 다릅니다.',
  },
  en: {
    title: 'Your stocks’ 2026 report card', back: 'Back', pickLead: 'Pick the stocks you held in 2026.', pickMax: 'Choose up to 5.', make: 'See my report card', again: 'Pick again',
    avg: 'Average price change in 2026', spy: 'S&P 500 ETF', share: 'Share my report card', copied: 'Link copied', add: 'Add to my watchlist', addNote: 'Once added, your watchlist shows why these stocks moved.',
    levels: (t) => `See ${t} options positioning`, levelsNote: 'US markets reopen on January 4.', missing: (s) => `Left out, no full-year price record: ${s}`, none: 'We have no full-year price record for these. Please pick other stocks.',
    fail: 'We couldn’t load your report card.', retry: 'Try again', rowNote: 'See how your picks rank against S&P 500 stocks.', how: 'A simple average of each stock’s price change from the last close of 2025. Dividends are not included. Your own return depends on when and how much you bought.',
  },
  ja: {
    title: '保有銘柄の2026年成績表', back: '戻る', pickLead: '2026年に保有していた銘柄を選んでください。', pickMax: '5銘柄まで選べます。', make: '成績表を見る', again: '選び直す',
    avg: '2026年の平均騰落率', spy: 'S&P 500 ETF', share: '成績表を共有', copied: 'リンクをコピーしました', add: '登録銘柄に追加', addNote: '追加すると、登録銘柄の画面で値動きの理由を確認できます。',
    levels: (t) => `${t}のオプション建玉を見る`, levelsNote: '米国市場は1月4日に再開します。', missing: (s) => `1年分の価格記録がなく除いた銘柄: ${s}`, none: 'これらの銘柄は1年分の価格記録がありません。別の銘柄を選んでください。',
    fail: '成績表を読み込めませんでした。', retry: '再試行', rowNote: 'S&P 500銘柄と比べた位置を確認できます。', how: '2025年最後の終値と比べた騰落率を同じ比重で平均しました。配当は含みません。購入時期や金額で変わる実際の損益とは異なります。',
  },
};
/** 휴장 안내 줄은 1월 4일 개장(뉴욕 09:30) 전까지만 */
export const beforeReopen = (now: number) => now >= Date.parse('2026-12-31T21:00:00Z') && now < Date.parse('2027-01-04T14:30:00Z');
