// 「2026년 가장 많이 오른 미국 주식」 공개 순위의 계산·문구 (2026-12-27).
//   자료는 yearReturns2026.json 하나(scripts/build-year-returns.py 가 만든다) — 정규장 종가, 확인된 분할만 반영, 배당 제외. 순수 함수.
import raw from '@/data/yearReturns2026.json';
import { moveText } from '@/lib/seo/earningsHistory';
import { mdName, nameWithTicker } from '@/lib/seo/earningsPage';
import type { Loc } from '@/lib/earningsWeek';

/** [작년 마지막 종가, 최근 종가, 가장 오른 날, 등락률, 가장 내린 날, 등락률] */
type Row = [number, number, string, number, string, number];
type Data = { asOf: string; base: string; spy: [number, number]; rows: Record<string, Row> };
export type YearRank = { t: string; pct: number; from: number; to: number };
export type DayMove = { t: string; date: string; pct: number };
const DATA = raw as unknown as Data;
const pctOf = (a: number, b: number) => (b / a - 1) * 100;

export function yearReturns(d: Data = DATA) {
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
export const usd = (n: number) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

type In = { n: number; top: string; topPct: string; second: string; secondPct: string; last: string; lastPct: string; spy: string; up: number; median: string; asOf: string; full: boolean };
export const YEAR_COPY: Record<Loc, {
  link: string; kicker: string; title: (n: number, a: In) => string; h1: string; desc: (a: In) => string; lead: (a: In) => string;
  topT: (n: number) => string; worstT: (n: number) => string; dayUpT: string; dayDownT: string; col: [string, string]; colDay: [string, string];
  note: (n: number) => string; faqT: string; faq: (a: In) => [string, string][]; appT: string; app: string; appNote: string; more: string; earnings: string; disc: string;
}> = {
  en: {
    link: 'Best-performing US stocks of 2026', kicker: '2026 in stocks', h1: 'Best-performing US stocks of 2026',
    title: (n, a) => `Best-Performing US Stocks of 2026: Top ${n} ${a.full ? '(Full Year)' : `(as of ${a.asOf})`}`,
    desc: (a) => `${a.n} US stocks ranked by 2026 price change, ${a.full ? 'full year' : `through ${a.asOf}`}. ${a.top} leads at ${a.topPct}, then ${a.second} at ${a.secondPct}. S&P 500 ETF (SPY): ${a.spy}.`,
    lead: (a) => `Price change from the last close of 2025 to the ${a.asOf} close. ${a.up} of ${a.n} stocks are up. Median: ${a.median}. S&P 500 ETF (SPY): ${a.spy}.`,
    topT: (n) => `Top ${n}`, worstT: (n) => `The ${n} biggest losers`, dayUpT: 'Biggest one-day gains', dayDownT: 'Biggest one-day drops', col: ['Stock', '2026'], colDay: ['Stock', 'One day'],
    note: (n) => `${n} US-listed stocks we follow, not every stock on the market. Prices are regular-session closes adjusted for stock splits. Dividends are not included. Companies that spun off a business in 2026, such as Honeywell and FedEx, are left out because the price alone does not show what holders earned.`,
    faqT: 'Common questions', faq: (a) => [
      ['What is the best-performing stock of 2026?', `${a.top}, up ${a.topPct.replace('+', '')} ${a.full ? 'for the year' : `through ${a.asOf}`}, among the ${a.n} US stocks here.`],
      ['How did the S&P 500 do in 2026?', `The S&P 500 ETF (SPY) moved ${a.spy} ${a.full ? 'for the year' : `through ${a.asOf}`}, before dividends.`],
      ['Which stock fell the most?', `${a.last}, at ${a.lastPct}.`],
      ['Will this year’s winners keep rising in 2027?', 'This list cannot tell you. It records what already happened.'],
    ],
    appT: 'See why a stock moved, in one line', app: 'Get the free app', appNote: 'iPhone and Android.', more: 'More', earnings: 'Earnings dates by stock', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '2026년 가장 많이 오른 미국 주식', kicker: '2026년 미국 주식', h1: '2026년 가장 많이 오른 미국 주식',
    title: (n, a) => `2026년 미국 주식 상승률 순위 ${n} (${a.full ? '연간 확정' : `${a.asOf} 종가 기준`})`,
    desc: (a) => `미국 주식 ${a.n}종목의 2026년 주가 상승률 순위입니다. ${a.asOf} 종가 기준 1위 ${a.top} ${a.topPct}, 2위 ${a.second} ${a.secondPct}. S&P 500 ETF(SPY)는 ${a.spy}입니다.`,
    lead: (a) => `2025년 마지막 종가와 ${a.asOf} 종가를 비교했습니다. ${a.n}종목 가운데 ${a.up}종목이 올랐습니다. 중간값은 ${a.median}, S&P 500 ETF(SPY)는 ${a.spy}입니다.`,
    topT: (n) => `상위 ${n}종목`, worstT: (n) => `가장 많이 내린 ${n}종목`, dayUpT: '하루 상승률이 가장 컸던 종목', dayDownT: '하루 하락률이 가장 컸던 종목', col: ['종목', '2026년'], colDay: ['종목', '하루 등락'],
    note: (n) => `SIGNUM HQ가 다루는 미국 상장 ${n}종목의 순위이며 전체 상장 종목은 아닙니다. 정규장 종가를 썼고 액면분할은 반영했습니다. 배당은 넣지 않았습니다. 허니웰, 페덱스처럼 올해 사업을 분리해 상장한 회사는 주가만으로 주주 수익을 알 수 없어 뺐습니다.`,
    faqT: '자주 묻는 질문', faq: (a) => [
      ['2026년에 가장 많이 오른 미국 주식은 무엇인가요?', `여기 있는 ${a.n}종목 가운데 ${a.top}입니다. ${a.asOf} 종가까지 ${a.topPct} 올랐습니다.`.replace('+', '')],
      ['2026년 S&P 500은 얼마나 올랐나요?', `S&P 500 ETF(SPY)는 ${a.asOf} 종가까지 ${a.spy}입니다. 배당은 뺀 값입니다.`],
      ['가장 많이 내린 종목은요?', `${a.last}입니다. ${a.lastPct}를 기록했습니다.`],
      ['올해 많이 오른 종목이 2027년에도 오를까요?', '이 순위로는 알 수 없습니다. 이미 지나간 결과만 보여 줍니다.'],
    ],
    appT: '주가가 움직인 이유를 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', more: '함께 보기', earnings: '종목별 실적 발표일', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '2026年 米国株 上昇率ランキング', kicker: '2026年の米国株', h1: '2026年 米国株 上昇率ランキング',
    title: (n, a) => `2026年 米国株 上昇率ランキング${n}（${a.full ? '年間確定' : `${a.asOf}終値時点`}）`,
    desc: (a) => `米国株${a.n}銘柄の2026年の株価上昇率ランキング。${a.asOf}終値で1位は${a.top}の${a.topPct}、2位は${a.second}の${a.secondPct}。S&P500のETF(SPY)は${a.spy}です。`,
    lead: (a) => `2025年最後の終値と${a.asOf}の終値を比べました。${a.n}銘柄のうち${a.up}銘柄が上昇。中央値は${a.median}、S&P500のETF(SPY)は${a.spy}です。`,
    topT: (n) => `上位${n}銘柄`, worstT: (n) => `下落率の大きい${n}銘柄`, dayUpT: '1日の上昇率が大きかった銘柄', dayDownT: '1日の下落率が大きかった銘柄', col: ['銘柄', '2026年'], colDay: ['銘柄', '1日の騰落率'],
    note: (n) => `SIGNUM HQが扱う米国上場${n}銘柄の順位で、全上場銘柄ではありません。通常取引の終値を使い、株式分割は反映済み。配当は含みません。ハネウェルやフェデックスのように今年事業を分離上場した会社は、株価だけでは株主の損益が分からないため除いています。`,
    faqT: 'よくある質問', faq: (a) => [
      ['2026年に最も上がった米国株は？', `ここにある${a.n}銘柄の中では${a.top}です。${a.asOf}の終値までで${a.topPct}でした。`],
      ['2026年のS&P500はどのくらい上がった？', `S&P500のETF(SPY)は${a.asOf}の終値までで${a.spy}です。配当は含みません。`],
      ['最も下がった銘柄は？', `${a.last}で、${a.lastPct}でした。`],
      ['今年上がった銘柄は2027年も上がる？', 'この順位からは分かりません。すでに起きた結果だけを示しています。'],
    ],
    appT: '株価が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', more: 'あわせて見る', earnings: '銘柄別の決算発表日', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};
export const dayText = (d: string, l: Loc) => mdName(d, l);
/** 회사 이름표에 현지 이름이 없는 순위권 종목 — 이 화면에서만 쓴다 */
const LOCAL: Record<string, { ko: string; ja: string }> = {
  MRNA: { ko: '모더나', ja: 'モデルナ' }, SNDK: { ko: '샌디스크', ja: 'サンディスク' }, BE: { ko: '블룸 에너지', ja: 'ブルーム・エナジー' },
  STX: { ko: '시게이트', ja: 'シーゲイト' }, WDC: { ko: '웨스턴디지털', ja: 'ウエスタンデジタル' }, HPE: { ko: '휴렛팩커드 엔터프라이즈', ja: 'ヒューレット・パッカード・エンタープライズ' },
  NTAP: { ko: '넷앱', ja: 'ネットアップ' }, SN: { ko: '샤크닌자', ja: 'シャークニンジャ' }, ANET: { ko: '아리스타 네트웍스', ja: 'アリスタネットワークス' },
  ILMN: { ko: '일루미나', ja: 'イルミナ' }, BIIB: { ko: '바이오젠', ja: 'バイオジェン' }, CSCO: { ko: '시스코', ja: 'シスコ' }, RDDT: { ko: '레딧', ja: 'レディット' }, BSX: { ko: '보스턴 사이언티픽', ja: 'ボストン・サイエンティフィック' }, INTU: { ko: '인튜이트', ja: 'インテュイット' },
};
export const stockName = (t: string, l: Loc) => (l !== 'en' && LOCAL[t] ? `${LOCAL[t][l]}(${t})` : nameWithTicker(t, l));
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
