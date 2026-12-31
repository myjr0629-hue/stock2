// 「2026년 가장 많이 오른 미국 주식」 공개 순위의 계산·문구 (2026-12-27).
//   자료는 yearReturns2026.json 하나(scripts/build-year-returns.py 가 만든다) — 정규장 종가, 확인된 분할만 반영, 배당 제외. 순수 함수.
import raw from '@/data/yearReturns2026.json';
import sp from '@/data/sp500.json';
import { moveText } from '@/lib/seo/earningsHistory';
import { mdName, nameWithTicker } from '@/lib/seo/earningsPage';
import type { Loc } from '@/lib/earningsWeek';

/** [작년 마지막 종가, 최근 종가, 가장 오른 날, 등락률, 가장 내린 날, 등락률] */
type Row = [number, number, string, number, string, number];
type Data = { asOf: string; base: string; spy: [number, number]; etfs?: Record<string, [number, number]>; rows: Record<string, Row> };
export type YearRank = { t: string; pct: number; from: number; to: number };
export type DayMove = { t: string; date: string; pct: number };
const DATA = raw as unknown as Data;
const pctOf = (a: number, b: number) => (b / a - 1) * 100;

/** S&P 500 편입 종목(2026-12-21 편입 변경 반영, 위키백과 구성표 기준 503개 증권) */
export const SP500: ReadonlySet<string> = new Set(sp.members);

export function yearReturns(d: Data = DATA, only?: ReadonlySet<string>) {
  if (only) d = { ...d, rows: Object.fromEntries(Object.entries(d.rows).filter(([t]) => only.has(t))) };
  const ranks: YearRank[] = Object.entries(d.rows).map(([t, r]) => ({ t, pct: pctOf(r[0], r[1]), from: r[0], to: r[1] }))
    .sort((a, b) => b.pct - a.pct || a.t.localeCompare(b.t));
  const bestDays: DayMove[] = Object.entries(d.rows).map(([t, r]) => ({ t, date: r[2], pct: r[3] })).sort((a, b) => b.pct - a.pct);
  const worstDays: DayMove[] = Object.entries(d.rows).map(([t, r]) => ({ t, date: r[4], pct: r[5] })).sort((a, b) => a.pct - b.pct);
  const m = ranks.length >> 1;
  return {
    ranks, bestDays, worstDays, asOf: d.asOf, base: d.base, full: d.asOf === `${Number(d.base.slice(0, 4)) + 1}-12-31`,
    spy: pctOf(d.spy[0], d.spy[1]), up: ranks.filter((r) => r.pct > 0).length,
    median: ranks.length % 2 ? ranks[m]!.pct : (ranks[m - 1]!.pct + ranks[m]!.pct) / 2,
  };
}
const MAG7 = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA', 'TSLA'];
/** 「나스닥·다우는?」「매그니피센트 7은?」 답 — 같은 자료의 지수 ETF 와 7종목. 배당 제외 */
export function yearExtras(l: Loc) {
  const e = DATA.etfs!, etf = (t: string) => moveText(pctOf(e[t]![0], e[t]![1]));
  const m = MAG7.map((t) => ({ t, pct: pctOf(DATA.rows[t]![0], DATA.rows[t]![1]) })).sort((a, b) => b.pct - a.pct);
  return { qqq: etf('QQQ'), dia: etf('DIA'), iwm: etf('IWM'), up: m.filter((r) => r.pct > 0).length, avg: moveText(m.reduce((x, r) => x + r.pct, 0) / m.length),
    list: m.map((r) => `${stockName(r.t, l)} ${moveText(r.pct)}`).join(l === 'ja' ? '、' : ', ') };
}
/** 많이 찾는 ETF 의 2026년 — 이름은 «무엇을 담는가» 한마디. SGOV 는 수익이 거의 분배금이라 가격 등락률이 뜻이 없어 뺀다 */
const ETF_WHAT: Record<string, Record<Loc, string>> = {
  SPY: { en: 'S&P 500', ko: 'S&P 500', ja: 'S&P500' }, VOO: { en: 'S&P 500 (Vanguard)', ko: 'S&P 500 (뱅가드)', ja: 'S&P500（バンガード）' }, SPYM: { en: 'S&P 500 (lower fee)', ko: 'S&P 500 (낮은 보수)', ja: 'S&P500（低コスト）' }, VTI: { en: 'Total US market', ko: '미국 전체 시장', ja: '米国株全体' },
  QQQ: { en: 'Nasdaq-100', ko: '나스닥 100', ja: 'ナスダック100' }, QQQM: { en: 'Nasdaq-100 (lower fee)', ko: '나스닥 100 (낮은 보수)', ja: 'ナスダック100（低コスト）' }, DIA: { en: 'Dow Jones', ko: '다우존스', ja: 'ダウ平均' },
  IWM: { en: 'Russell 2000', ko: '러셀 2000', ja: 'ラッセル2000' }, SCHD: { en: 'US dividend stocks', ko: '미국 배당주', ja: '米国高配当株' }, SMH: { en: 'Semiconductors', ko: '반도체', ja: '半導体' },
  JEPI: { en: 'S&P 500 income', ko: 'S&P 500 월배당', ja: 'S&P500 毎月分配' }, JEPQ: { en: 'Nasdaq income', ko: '나스닥 월배당', ja: 'ナスダック 毎月分配' }, QLD: { en: '2x Nasdaq-100', ko: '나스닥 100 2배', ja: 'ナスダック100 2倍' },
  TQQQ: { en: '3x Nasdaq-100', ko: '나스닥 100 3배', ja: 'ナスダック100 3倍' }, SOXL: { en: '3x semiconductors', ko: '반도체 3배', ja: '半導体 3倍' }, TSLL: { en: '2x Tesla', ko: '테슬라 2배', ja: 'テスラ 2倍' },
};
export const etfYear = (l: Loc) => Object.entries({ ...DATA.etfs, SPY: DATA.spy }).filter(([t]) => ETF_WHAT[t])
  .map(([t, [from, to]]) => ({ t, what: ETF_WHAT[t]![l], from, to, pct: pctOf(from, to) })).sort((x, y) => y.pct - x.pct);
export const ETF_YEAR_COPY: Record<Loc, { t: string; note: string }> = {
  en: { t: 'How QQQ, VOO, SCHD and other ETFs did in 2026', note: 'Popular US-listed ETFs, not a ranking of every ETF. Price change only, so funds that pay out a lot, such as JEPI, JEPQ and SCHD, returned more than shown.' },
  ko: { t: 'QQQ·VOO·SCHD 등 미국 ETF 2026년 수익률', note: '많이 찾는 미국 ETF만 모았으며 전체 ETF 순위는 아닙니다. 가격 등락률이라 배당은 빠져 있습니다. JEPI, JEPQ, SCHD처럼 배당이 많은 ETF의 실제 수익률은 이보다 높습니다.' },
  ja: { t: 'QQQ・VOO・SCHDなど米国ETFの2026年の騰落率', note: 'よく見られる米国ETFだけを並べたもので、全ETFのランキングではありません。価格の騰落率で、分配金は含みません。JEPI、JEPQ、SCHDのように分配金が多いETFの実際のリターンはこれより高くなります。' },
};
export const usd = (n: number) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

type In = { n: number; top: string; topPct: string; second: string; secondPct: string; last: string; lastPct: string; spy: string; up: number; median: string; asOf: string; full: boolean };
export type YearCopy = {
  link: string; kicker: string; title: (n: number, a: In) => string; h1: string; desc: (a: In) => string; lead: (a: In) => string;
  topT: (n: number) => string; worstT: (n: number) => string; dayUpT: string; dayDownT: string; col: [string, string]; colDay: [string, string];
  note: (n: number) => string; faqT: string; faq: (a: In) => [string, string][]; appT: string; app: string; appNote: string; more: string; earnings: string; disc: string;
};
export const YEAR_COPY: Record<Loc, YearCopy> = {
  en: {
    link: 'Best-performing US stocks of 2026', kicker: '2026 in stocks', h1: 'Best-performing US stocks of 2026',
    title: (n, a) => `Best Performing Stocks of 2026: ${n} Top US Gainers ${a.full ? '(Full Year)' : `(as of ${a.asOf})`}`,
    desc: (a) => `${a.n} US stocks ranked by 2026 price change, ${a.full ? 'full year' : `through ${a.asOf}`}. ${a.top} leads at ${a.topPct}, then ${a.second} at ${a.secondPct}. S&P 500 ETF (SPY): ${a.spy}.`,
    lead: (a) => `Price change from the last close of 2025 to the ${a.asOf} close. ${a.up} of ${a.n} stocks are up. Median: ${a.median}. S&P 500 ETF (SPY): ${a.spy}.`,
    topT: (n) => `Top ${n}`, worstT: (n) => `The ${n} biggest losers`, dayUpT: 'Biggest one-day gains', dayDownT: 'Biggest one-day drops', col: ['Stock', '2026'], colDay: ['Stock', 'One day'],
    note: (n) => `${n} US-listed stocks we follow, not every stock on the market. Prices are regular-session closes adjusted for stock splits. Dividends are not included. Companies that spun off a business in 2026, such as Honeywell and FedEx, are left out because the price alone does not show what holders earned.`,
    faqT: 'Common questions', faq: (a) => [
      ['What is the best-performing stock of 2026?', `${a.top}, up ${a.topPct.replace('+', '')} ${a.full ? 'for the year' : `through ${a.asOf}`}, among the ${a.n} US stocks here.`],
      ['How did the S&P 500 do in 2026?', `The S&P 500 ETF (SPY) moved ${a.spy} ${a.full ? 'for the year' : `through ${a.asOf}`}, before dividends.`],
      ['How did the Nasdaq and the Dow do in 2026?', `Nasdaq-100 ETF (QQQ): ${yearExtras('en').qqq}. Dow ETF (DIA): ${yearExtras('en').dia}. Russell 2000 ETF (IWM): ${yearExtras('en').iwm}. ${a.full ? 'Full year' : `Through ${a.asOf}`}, before dividends.`],
      ['How did the Magnificent 7 do in 2026?', `${yearExtras('en').up} of the 7 rose, and the average was ${yearExtras('en').avg}. ${yearExtras('en').list}.`],
      ['Which stock fell the most?', `${a.last}, at ${a.lastPct}.`],
      ['Will 2026’s winners keep rising in 2027?', 'This list cannot tell you. It records what already happened.'],
    ],
    appT: 'See why a stock moved, in one line', app: 'Get the free app', appNote: 'iPhone and Android.', more: 'More', earnings: 'Earnings dates by stock', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '2026년 가장 많이 오른 미국 주식', kicker: '2026년 미국 주식', h1: '2026년 가장 많이 오른 미국 주식',
    title: (_, a) => `2026년 가장 많이 오른 미국 주식: ${a.n}종목 중 1위 ${a.top} ${a.topPct}`,
    desc: (a) => `미국 주식 ${a.n}종목의 2026년 주가 상승률 순위입니다. ${a.asOf} 종가 기준 1위 ${a.top} ${a.topPct}, 2위 ${a.second} ${a.secondPct}. S&P 500 ETF(SPY)는 ${a.spy}입니다.`,
    lead: (a) => `2025년 마지막 종가와 ${a.asOf} 종가를 비교했습니다. ${a.n}종목 가운데 ${a.up}종목이 올랐습니다. 중간값은 ${a.median}, S&P 500 ETF(SPY)는 ${a.spy}입니다.`,
    topT: (n) => `상위 ${n}종목`, worstT: (n) => `가장 많이 내린 ${n}종목`, dayUpT: '하루 상승률이 가장 컸던 종목', dayDownT: '하루 하락률이 가장 컸던 종목', col: ['종목', '2026년'], colDay: ['종목', '하루 등락'],
    note: (n) => `SIGNUM HQ가 다루는 미국 상장 ${n}종목의 순위이며 전체 상장 종목은 아닙니다. 정규장 종가를 썼고 액면분할은 반영했습니다. 배당은 넣지 않았습니다. 허니웰, 페덱스처럼 2026년에 사업을 분리해 상장한 회사는 주가만으로 주주 수익을 알 수 없어 뺐습니다.`,
    faqT: '자주 묻는 질문', faq: (a) => [
      ['2026년에 가장 많이 오른 미국 주식은 무엇인가요?', `여기 있는 ${a.n}종목 가운데 ${a.top}입니다. ${a.asOf} 종가까지 ${a.topPct} 올랐습니다.`.replace('+', '')],
      ['2026년 S&P 500은 얼마나 올랐나요?', `S&P 500 ETF(SPY)는 ${a.asOf} 종가까지 ${a.spy}입니다. 배당은 뺀 값입니다.`],
      ['2026년 나스닥과 다우는 얼마나 올랐나요?', `나스닥 100 ETF(QQQ) ${yearExtras('ko').qqq}, 다우 ETF(DIA) ${yearExtras('ko').dia}, 러셀 2000 ETF(IWM) ${yearExtras('ko').iwm}입니다. ${a.asOf} 종가까지이며 배당은 뺀 값입니다.`],
      ['2026년 매그니피센트 7의 성적은요?', `7종목 가운데 ${yearExtras('ko').up}종목이 올랐고 평균은 ${yearExtras('ko').avg}입니다. ${yearExtras('ko').list}`],
      ['가장 많이 내린 종목은요?', `${a.last}입니다. ${a.lastPct}를 기록했습니다.`],
      ['2026년에 많이 오른 종목이 2027년에도 오를까요?', '이 순위로는 알 수 없습니다. 이미 지나간 결과만 보여 줍니다.'],
    ],
    appT: '주가가 움직인 이유를 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', more: '함께 보기', earnings: '종목별 실적 발표일', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '2026年 米国株 上昇率ランキング', kicker: '2026年の米国株', h1: '2026年 米国株 上昇率ランキング',
    title: (n, a) => `2026年 米国株 上昇率ランキング${n}（${a.full ? '年間確定' : `${a.asOf}終値時点`}）`,
    desc: (a) => `米国株${a.n}銘柄の2026年の株価上昇率ランキング。${a.asOf}終値で1位は${a.top}の${a.topPct}、2位は${a.second}の${a.secondPct}。S&P500のETF(SPY)は${a.spy}です。`,
    lead: (a) => `2025年最後の終値と${a.asOf}の終値を比べました。${a.n}銘柄のうち${a.up}銘柄が上昇。中央値は${a.median}、S&P500のETF(SPY)は${a.spy}です。`,
    topT: (n) => `上位${n}銘柄`, worstT: (n) => `下落率の大きい${n}銘柄`, dayUpT: '1日の上昇率が大きかった銘柄', dayDownT: '1日の下落率が大きかった銘柄', col: ['銘柄', '2026年'], colDay: ['銘柄', '1日の騰落率'],
    note: (n) => `SIGNUM HQが扱う米国上場${n}銘柄の順位で、全上場銘柄ではありません。通常取引の終値を使い、株式分割は反映済み。配当は含みません。ハネウェルやフェデックスのように2026年に事業を分離上場した会社は、株価だけでは株主の損益が分からないため除いています。`,
    faqT: 'よくある質問', faq: (a) => [
      ['2026年に最も上がった米国株は？', `ここにある${a.n}銘柄の中では${a.top}です。${a.asOf}の終値までで${a.topPct}でした。`],
      ['2026年のS&P500はどのくらい上がった？', `S&P500のETF(SPY)は${a.asOf}の終値までで${a.spy}です。配当は含みません。`],
      ['2026年のナスダックとダウはどのくらい上がった？', `ナスダック100のETF(QQQ)は${yearExtras('ja').qqq}、ダウのETF(DIA)は${yearExtras('ja').dia}、ラッセル2000のETF(IWM)は${yearExtras('ja').iwm}です。${a.asOf}の終値までで、配当は含みません。`],
      ['2026年のマグニフィセント・セブンの成績は？', `7銘柄のうち${yearExtras('ja').up}銘柄が上昇し、平均は${yearExtras('ja').avg}でした。${yearExtras('ja').list}。`],
      ['最も下がった銘柄は？', `${a.last}で、${a.lastPct}でした。`],
      ['2026年に上がった銘柄は2027年も上がる？', 'この順位からは分かりません。すでに起きた結果だけを示しています。'],
    ],
    appT: '株価が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', more: 'あわせて見る', earnings: '銘柄別の決算発表日', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};
/** S&P 500 편입 종목만 — 최고·최저 순위(/sp500-stocks-2026). 나머지 문구는 위와 같다 */
export const SP_COPY: Record<Loc, YearCopy> = {
  en: {
    ...YEAR_COPY.en, link: 'Best and worst S&P 500 stocks of 2026', kicker: 'S&P 500 in 2026', h1: 'Best- and worst-performing S&P\u00a0500 stocks of 2026',
    // 12/31: 구글 검색어가 거의 다 «best performing stock (in) s&p 500 2026» — 그 말과 답을 제목에. 기준일은 설명 첫 문장에 있다
    title: (_, a) => `Best & Worst S&P 500 Stocks of 2026: ${a.top} ${a.topPct}`,
    desc: (a) => `S&P 500 stocks ranked by 2026 price change${a.full ? ' for the full year' : ` through ${a.asOf}`}. Best: ${a.top} ${a.topPct}. Worst: ${a.last} ${a.lastPct}. ${a.up} of ${a.n} are up; the median stock moved ${a.median}.`,
    lead: (a) => `Price change from the last close of 2025 to the ${a.asOf} close. ${a.up} of ${a.n} members are up. The median stock moved ${a.median}, against ${a.spy} for the index ETF (SPY).`,
    topT: (n) => `${n} best performers`, worstT: (n) => `${n} worst performers`,
    note: (n) => `Today’s S&P 500 members, including companies that joined during 2026. ${n} of the 503 listed securities are ranked. The rest are left out: companies that spun off a business or were spun off in 2026, such as Honeywell and FedEx, and one with too short a price history. Closing prices, adjusted for splits, dividends not included.`,
    faq: (a) => [
      ['What is the best-performing S&P 500 stock of 2026?', `${a.top}, ${a.topPct} ${a.full ? 'for the year' : `through ${a.asOf}`}. ${a.second} is second at ${a.secondPct}.`],
      ['What is the worst-performing S&P 500 stock of 2026?', `${a.last}, at ${a.lastPct}.`],
      ['How many S&P 500 stocks are up in 2026?', `${a.up} of the ${a.n} ranked here. The median stock moved ${a.median}.`],
      ['Do 2026’s losers bounce back?', 'This list cannot tell you. It records what already happened.'],
    ],
  },
  ko: {
    ...YEAR_COPY.ko, link: '2026년 S&P 500 상승률·하락률 순위', kicker: '2026년 S&P 500', h1: '2026년 S&P 500 상승률·하락률 순위',
    title: (_, a) => `2026년 S&P 500 상승률·하락률 순위 (${a.full ? '연간 확정' : `${a.asOf} 종가 기준`})`,
    desc: (a) => `S&P 500 종목의 2026년 주가 순위입니다. ${a.asOf} 종가 기준 1위 ${a.top} ${a.topPct}, 최하위 ${a.last} ${a.lastPct}. ${a.n}종목 중 ${a.up}종목이 올랐고 중간값은 ${a.median}입니다.`,
    lead: (a) => `2025년 마지막 종가와 ${a.asOf} 종가를 비교했습니다. ${a.n}종목 가운데 ${a.up}종목이 올랐습니다. 중간값은 ${a.median}, 지수 ETF(SPY)는 ${a.spy}입니다.`,
    topT: (n) => `가장 많이 오른 ${n}종목`, worstT: (n) => `가장 많이 내린 ${n}종목`,
    note: (n) => `지금 S&P 500에 들어 있는 종목 기준이며 2026년에 새로 편입된 회사도 있습니다. 503개 증권 가운데 ${n}개의 순위입니다. 허니웰, 페덱스처럼 2026년에 사업을 분리했거나 분리돼 나온 회사와 가격 기록이 짧은 한 곳은 뺐습니다. 정규장 종가에 액면분할을 반영했고 배당은 넣지 않았습니다.`,
    faq: (a) => [
      ['2026년 S&P 500에서 가장 많이 오른 종목은?', `${a.top}입니다. ${a.asOf} 종가까지 ${a.topPct}이며, 2위는 ${a.second} ${a.secondPct}입니다.`],
      ['2026년 S&P 500에서 가장 많이 내린 종목은?', `${a.last}입니다. ${a.lastPct}를 기록했습니다.`],
      ['오른 종목은 몇 개인가요?', `순위에 넣은 ${a.n}종목 가운데 ${a.up}종목입니다. 중간값은 ${a.median}입니다.`],
      ['많이 내린 종목은 이듬해 반등하나요?', '이 순위로는 알 수 없습니다. 이미 지나간 결과만 보여 줍니다.'],
    ],
  },
  ja: {
    ...YEAR_COPY.ja, link: '2026年 S&P500 上昇率・下落率ランキング', kicker: '2026年のS&P500', h1: '2026年 S&P500 上昇率・下落率ランキング',
    title: (_, a) => `2026年 S&P500 上昇率・下落率ランキング（${a.full ? '年間確定' : `${a.asOf}終値時点`}）`,
    desc: (a) => `S&P500銘柄の2026年の株価ランキング。${a.asOf}終値で1位は${a.top}の${a.topPct}、最下位は${a.last}の${a.lastPct}。${a.n}銘柄中${a.up}銘柄が上昇し、中央値は${a.median}です。`,
    lead: (a) => `2025年最後の終値と${a.asOf}の終値を比べました。${a.n}銘柄のうち${a.up}銘柄が上昇。中央値は${a.median}、指数のETF(SPY)は${a.spy}です。`,
    topT: (n) => `上昇率の上位${n}銘柄`, worstT: (n) => `下落率の上位${n}銘柄`,
    note: (n) => `現在S&P500に入っている銘柄が対象で、2026年に加わった会社も含みます。503証券のうち${n}証券の順位です。ハネウェルやフェデックスのように2026年に事業を分離した会社、分離されて上場した会社、価格の記録が短い1社は除いています。通常取引の終値で株式分割は反映済み、配当は含みません。`,
    faq: (a) => [
      ['2026年にS&P500で最も上がった銘柄は？', `${a.top}で、${a.asOf}の終値までで${a.topPct}でした。2位は${a.second}の${a.secondPct}です。`],
      ['2026年にS&P500で最も下がった銘柄は？', `${a.last}で、${a.lastPct}でした。`],
      ['上がった銘柄はいくつ？', `ここに載せた${a.n}銘柄のうち${a.up}銘柄です。中央値は${a.median}でした。`],
      ['大きく下がった銘柄は翌年に反発する？', 'この順位からは分かりません。すでに起きた結果だけを示しています。'],
    ],
  },
};
export const dayText = (d: string, l: Loc) => mdName(d, l);
/** 회사 이름표에 현지 이름이 없는 순위권 종목 — 이 화면에서만 쓴다 */
const LOCAL: Record<string, { ko: string; ja: string; en?: string }> = {
  ROIV: { ko: '로이반트 사이언스', ja: 'ロイバント・サイエンシズ', en: 'Roivant Sciences' }, FICO: { ko: '페어 아이작', ja: 'フェア・アイザック' }, LEN: { ko: '레나', ja: 'レナー' },
  ALB: { ko: '앨버말', ja: 'アルベマール' }, LVS: { ko: '라스베이거스 샌즈', ja: 'ラスベガス・サンズ' }, ZTS: { ko: '조에티스', ja: 'ゾエティス' }, WYNN: { ko: '윈 리조트', ja: 'ウィン・リゾーツ' },
  GIS: { ko: '제너럴 밀스', ja: 'ゼネラル・ミルズ' }, LITE: { ko: '루멘텀', ja: 'ルメンタム' }, IT: { ko: '가트너', ja: 'ガートナー' }, APP: { ko: '앱러빈', ja: 'アップラビン' }, FLEX: { ko: '플렉스', ja: 'フレックス' },
  PNR: { ko: '펜테어', ja: 'ペンテア' }, GNRC: { ko: '제너랙', ja: 'ジェネラック' }, ON: { ko: '온세미', ja: 'オン・セミコンダクター' }, HOOD: { ko: '로빈후드', ja: 'ロビンフッド' }, CRL: { ko: '찰스리버', ja: 'チャールズ・リバー' }, TRGP: { ko: '타르가 리소시스', ja: 'タルガ・リソーシズ' },
  FIS: { ko: '피델리티 내셔널 인포메이션', ja: 'フィデリティ・ナショナル・インフォメーション' }, CSGP: { ko: '코스타 그룹', ja: 'コスター・グループ' }, PODD: { ko: '인슐렛', ja: 'インスレット' },
  MRNA: { ko: '모더나', ja: 'モデルナ' }, SNDK: { ko: '샌디스크', ja: 'サンディスク' }, BE: { ko: '블룸 에너지', ja: 'ブルーム・エナジー' },
  STX: { ko: '시게이트', ja: 'シーゲイト' }, WDC: { ko: '웨스턴디지털', ja: 'ウエスタンデジタル' }, HPE: { ko: '휴렛팩커드 엔터프라이즈', ja: 'ヒューレット・パッカード・エンタープライズ' },
  NTAP: { ko: '넷앱', ja: 'ネットアップ' }, SN: { ko: '샤크닌자', ja: 'シャークニンジャ' }, ANET: { ko: '아리스타 네트웍스', ja: 'アリスタネットワークス' },
  ILMN: { ko: '일루미나', ja: 'イルミナ' }, BIIB: { ko: '바이오젠', ja: 'バイオジェン' }, CSCO: { ko: '시스코', ja: 'シスコ' }, RDDT: { ko: '레딧', ja: 'レディット' }, BSX: { ko: '보스턴 사이언티픽', ja: 'ボストン・サイエンティフィック' }, INTU: { ko: '인튜이트', ja: 'インテュイット' },
};
export const stockName = (t: string, l: Loc) => { const n = LOCAL[t]?.[l]; return n ? (l === 'en' ? `${n} (${t})` : `${n}(${t})`) : nameWithTicker(t, l); };
export { moveText };

/** 종목 실적 화면의 «2026년 주가» 한 줄 — 순위 자료에 없는 종목(기업분리·신규 상장)은 null */
let once: { by: Map<string, YearRank & { rank: number }>; n: number; asOf: string; full: boolean; spy: number } | null = null;
export function stockYear(t: string, l: Loc): { title: string; line: string } | null {
  if (!once) { const y = yearReturns(); once = { by: new Map(y.ranks.map((r, i) => [r.t, { ...r, rank: i + 1 }])), n: y.ranks.length, asOf: y.asOf, full: y.full, spy: y.spy }; }
  const r = once.by.get(t); if (!r) return null;
  const { n, full } = once, pct = moveText(r.pct), day = mdName(once.asOf, l), spy = moveText(once.spy), span = `${usd(r.from)} → ${usd(r.to)}`;
  return {
    en: { title: `${t} stock in 2026`, line: `${pct} ${full ? 'for the year' : `through ${day}`} (${span}). Rank ${r.rank} of ${n} US stocks. S&P 500 ETF (SPY): ${spy}. Dividends not included.` },
    ko: { title: `${t} 2026년 주가 등락률`, line: `${full ? '연간' : `${day} 종가까지`} ${pct} (${span}). 미국 주식 ${n}종목 가운데 ${r.rank}위입니다. S&P 500 ETF(SPY)는 ${spy}, 배당은 뺀 값입니다.` },
    ja: { title: `${t}の2026年の株価騰落率`, line: `${full ? '年間で' : `${day}の終値までで`}${pct}（${span}）。米国株${n}銘柄中${r.rank}位です。S&P500のETF(SPY)は${spy}。配当は含みません。` },
  }[l];
}
