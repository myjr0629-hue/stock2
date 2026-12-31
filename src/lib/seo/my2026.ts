// 「내 종목 2026 성적표」 — 고른 종목의 2026년 등락률 단순 평균과 S&P 500 안에서의 위치. 저장 자료만 쓰는 순수 함수. (2026-12-27)
import raw from '@/data/yearReturns2026.json';
import type { Loc } from '@/lib/earningsWeek';
import { companyNames } from '@/lib/seo/earningsPage';
import { SP500, stockName, yearReturns } from '@/lib/seo/yearReturns';

export const MY_MAX = 10;
const Y = yearReturns(), SP = yearReturns(undefined, SP500).ranks.map((r) => r.pct);
const ETFS = (raw as unknown as { etfs?: Record<string, [number, number]> }).etfs ?? {};
const ETF_NAMES: Record<string, string> = { QQQ: 'Nasdaq 100', VOO: 'S&P 500', VTI: 'Total US market', SCHD: 'Schwab Dividend', DIA: 'Dow Jones', IWM: 'Russell 2000', SMH: 'Semiconductor', TQQQ: 'Nasdaq 100 3x', SOXL: 'Semiconductor 3x', QQQM: 'Nasdaq 100 (Invesco QQQM)', QLD: 'Nasdaq 100 2x', TSLL: 'Tesla 2x', JEPQ: 'JPMorgan Nasdaq Income', JEPI: 'JPMorgan Equity Income', SGOV: '0-3 Month Treasury', SPYM: 'S&P 500 (SPDR)', SPY: 'S&P 500' };
const PCT = new Map<string, number>([
  ...Y.ranks.map((r) => [r.t, r.pct] as [string, number]),
  ...Object.entries(ETFS).map(([t, [a, b]]) => [t, (b / a - 1) * 100] as [string, number]), ['SPY', Y.spy],
]);
export const myName = (t: string, l: Loc) => (ETF_NAMES[t] ? `${ETF_NAMES[t]} ETF` : stockName(t, l).replace(new RegExp(`\\s?\\(${t.replace('.', '\\.')}\\)$`), ''));
/** 고르기 목록 — [티커, 현지 이름, 영어 이름] */
export const myOptions = (l: Loc): [string, string, string][] => [...PCT.keys()].sort().map((t) => [t, myName(t, l), ETF_NAMES[t] ?? companyNames(t)?.en ?? '']);

/** 주소의 t= 값 → 티커 목록. 형식이 틀린 것은 버리고 최대 10개. */
export function parsePicks(q: string | string[] | undefined): string[] {
  const s = (Array.isArray(q) ? q.join(',') : q ?? '').slice(0, 200).toUpperCase();
  return [...new Set(s.split(/[\s,+]+/).map((x) => x.replace('-', '.')).filter((x) => /^[A-Z]{1,5}(?:\.[A-Z])?$/.test(x)))].slice(0, MY_MAX);
}
export type MyCard = { picks: { t: string; pct: number }[]; unknown: string[]; avg: number; spy: number; beat: number; tier: 0 | 1 | 2 | 3 | 4; asOf: string; full: boolean };
export function myCard(picks: string[]): MyCard | null {
  const ok = picks.filter((t) => PCT.has(t)).map((t) => ({ t, pct: PCT.get(t)! })).sort((a, b) => b.pct - a.pct);
  if (!ok.length) return null;
  const avg = ok.reduce((s, x) => s + x.pct, 0) / ok.length;
  const beat = Math.min(99, Math.floor((SP.filter((p) => p < avg).length / SP.length) * 100));
  return { picks: ok, unknown: picks.filter((t) => !PCT.has(t)), avg, spy: Y.spy, beat, tier: beat >= 90 ? 0 : beat >= 70 ? 1 : beat >= 50 ? 2 : beat >= 30 ? 3 : 4, asOf: Y.asOf, full: Y.full };
}

export const MY_COPY: Record<Loc, {
  link: string; title: string; h1: string; desc: string; lead: string; pick: string; ph: string; add: string; make: string; popular: string; remove: string; none: string; max: string;
  tiers: [string, string, string, string, string]; avg: string; beat: (n: number) => string; asOf: (d: string, full: boolean) => string; unknown: (s: string) => string;
  shared: string; own: string; share: string; copied: string; save: string; shareText: (avg: string, beat: number) => string; app: string; appT: string; appNote: string; how: string; howT: string; disc: string;
}> = {
  en: {
    link: '2026 report card for your stocks', title: 'Your Stocks’ 2026 Report Card: Free, No Sign-Up', h1: 'Your stocks’ 2026 report card',
    desc: 'Pick up to 10 US stocks or ETFs. See their average 2026 price change, how it compares with the S&P 500, and a card you can share. Free, no sign-up.',
    lead: 'Pick the US stocks you held in 2026. You get their average price change and where it would rank in the S&P 500.',
    pick: 'Your stocks', ph: 'Ticker or company', add: 'Add', make: 'Make my report card', popular: 'Popular', remove: 'Remove', none: 'We do not have that one. Try the ticker, such as NVDA.', max: 'Up to 10 stocks.',
    tiers: ['Top of the class', 'Honor roll', 'Above the middle', 'Almost there', 'See you in 2027'], avg: 'Average price change in 2026',
    beat: (n) => `Higher than ${n}% of S&P 500 stocks`, asOf: (d, full) => (full ? 'Full year 2026' : `Through the ${d} close`), unknown: (s) => `No full-year price record: ${s}`,
    shared: 'Someone shared this report card with you.', own: 'Make your own', share: 'Share', copied: 'Link copied', save: 'Save image',
    shareText: (avg, beat) => `My stocks in 2026: ${avg}, higher than ${beat}% of S&P 500 stocks. How did yours do?`,
    appT: 'See why your stocks moved, in one line', app: 'Get the free app', appNote: 'iPhone and Android.', howT: 'How it is calculated',
    how: 'A simple average of each stock’s price change from the last close of 2025, giving every stock the same weight. It is not your account’s actual return, which depends on when and how much you bought. Prices are adjusted for splits. Dividends are not included.', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '내 종목 2026년 성적표', title: '내 미국 주식 2026년 성적표 만들기 (무료, 가입 없음)', h1: '내 종목 2026년 성적표',
    desc: '2026년에 들고 있던 미국 주식과 ETF를 10개까지 고르면 2026년 평균 등락률과 S&P 500 안에서의 위치를 계산해 카드로 만들어 드립니다. 무료이고 가입이 필요 없습니다.',
    lead: '2026년에 들고 있던 미국 주식을 골라 보세요. 2026년 평균 등락률과 S&P 500 안에서 어느 위치인지 바로 보여 드립니다.',
    pick: '내 종목', ph: '티커 또는 회사 이름', add: '추가', make: '성적표 만들기', popular: '많이 찾는 종목', remove: '빼기', none: '자료에 없는 종목입니다. NVDA처럼 티커로 입력해 보세요.', max: '10종목까지 고를 수 있습니다.',
    tiers: ['전교 상위권', '우등생', '평균 이상', '아쉬운 한 해', '내년을 기약'], avg: '2026년 평균 등락률',
    beat: (n) => `S&P 500 종목의 ${n}%보다 높은 성적`, asOf: (d, full) => (full ? '2026년 연간' : `${d} 종가 기준`), unknown: (s) => `1년 가격 기록이 없어 뺀 종목: ${s}`,
    shared: '공유받은 성적표입니다.', own: '내 성적표 만들기', share: '공유하기', copied: '링크를 복사했습니다', save: '이미지 저장',
    shareText: (avg, beat) => `내 종목 2026년 성적은 ${avg}, S&P 500 종목의 ${beat}%보다 높습니다. 여러분은 어땠나요?`,
    appT: '내 종목이 왜 움직였는지 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', howT: '계산 방법',
    how: '2025년 마지막 종가와 비교한 종목별 등락률을 같은 비중으로 평균 냈습니다. 산 시점과 금액에 따라 달라지는 실제 계좌 수익률이 아닙니다. 액면분할은 반영했고 배당은 넣지 않았습니다.', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '保有銘柄の2026年成績表', title: '保有する米国株の2026年成績表を作る（無料・登録不要）', h1: '保有銘柄の2026年成績表',
    desc: '2026年に保有していた米国株やETFを10銘柄まで選ぶと、2026年の平均騰落率とS&P500の中での位置を計算してカードにします。無料、登録不要です。',
    lead: '2026年に保有していた米国株を選んでください。2026年の平均騰落率と、S&P500の中でどの位置かをすぐに表示します。',
    pick: '保有銘柄', ph: 'ティッカーまたは会社名', add: '追加', make: '成績表を作る', popular: 'よく選ばれる銘柄', remove: '外す', none: '該当する銘柄がありません。NVDAのようにティッカーで入力してください。', max: '10銘柄まで選べます。',
    tiers: ['学年トップ級', '優等生', '平均より上', 'あと一歩', '来年に期待'], avg: '2026年の平均騰落率',
    beat: (n) => `S&P500銘柄の${n}%より高い成績`, asOf: (d, full) => (full ? '2026年通年' : `${d}の終値時点`), unknown: (s) => `1年分の価格記録がなく除いた銘柄: ${s}`,
    shared: '共有された成績表です。', own: '自分の成績表を作る', share: '共有する', copied: 'リンクをコピーしました', save: '画像を保存',
    shareText: (avg, beat) => `私の保有銘柄の2026年は${avg}、S&P500銘柄の${beat}%より高い成績でした。皆さんはどうでしたか？`,
    appT: '保有銘柄が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', howT: '計算方法',
    how: '2025年最後の終値と比べた銘柄ごとの騰落率を、同じ比重で平均しました。購入時期や金額で変わる実際の口座の損益ではありません。株式分割は反映済み、配当は含みません。', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};
export const MY_POPULAR: Record<Loc, string[]> = {
  en: ['NVDA', 'AAPL', 'TSLA', 'PLTR', 'AMZN', 'MSFT', 'GOOGL', 'META', 'AMD', 'QQQ', 'VOO', 'SCHD'],
  ko: ['NVDA', 'TSLA', 'AAPL', 'PLTR', 'GOOGL', 'MSFT', 'AMZN', 'MU', 'QQQ', 'TQQQ', 'SOXL', 'SCHD'],
  ja: ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'PLTR', 'AVGO', 'VOO', 'VTI', 'QQQ'],
};
