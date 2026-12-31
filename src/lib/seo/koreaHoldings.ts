// 「서학개미 보유 순위와 2026년 성적」 — 한국예탁결제원 SEIBro 공개 순위 × 우리 연간 등락률 자료. 저장 자료만 쓰는 순수 함수. (2026-12-27)
//   보관금액은 국내 투자자 전체(개인·기관 포함) 기준이라 «개인»이라고 단정하지 않는다. 갱신: SEIBro 순위를 다시 받아 koreaHoldings2026.json 을 바꾼다.
import kr from '@/data/koreaHoldings2026.json';
import raw from '@/data/yearReturns2026.json';
import { moveText } from '@/lib/seo/earningsHistory';
import type { Loc } from '@/lib/earningsWeek';
import { dayText, stockName, yearReturns } from '@/lib/seo/yearReturns';

const Y = yearReturns(), ETFS = (raw as unknown as { etfs: Record<string, [number, number]> }).etfs;
const PCT = new Map<string, number>([...Y.ranks.map((r) => [r.t, r.pct] as [string, number]), ...Object.entries(ETFS).map(([t, [a, b]]) => [t, Math.abs(b / a - 1) < 0.0005 ? 0 : (b / a - 1) * 100] as [string, number]), ['SPY', Y.spy]]);
const FUNDS: Record<string, [en: string, ko: string, ja: string]> = {
  QQQ: ['Nasdaq 100 ETF', '나스닥 100 ETF', 'ナスダック100 ETF'], QQQM: ['Nasdaq 100 ETF', '나스닥 100 ETF', 'ナスダック100 ETF'],
  VOO: ['S&P 500 ETF', 'S&P 500 ETF', 'S&P500 ETF'], SPY: ['S&P 500 ETF', 'S&P 500 ETF', 'S&P500 ETF'], SPYM: ['S&P 500 ETF', 'S&P 500 ETF', 'S&P500 ETF'],
  TQQQ: ['Nasdaq 100 3x ETF', '나스닥 100 3배 ETF', 'ナスダック100 3倍ETF'], QLD: ['Nasdaq 100 2x ETF', '나스닥 100 2배 ETF', 'ナスダック100 2倍ETF'],
  SOXL: ['Semiconductor 3x ETF', '반도체 3배 ETF', '半導体3倍ETF'], SOXX: ['Semiconductor ETF', '반도체 ETF', '半導体ETF'], TSLL: ['Tesla 2x ETF', '테슬라 2배 ETF', 'テスラ2倍ETF'],
  SCHD: ['Dividend ETF', '배당주 ETF', '高配当ETF'], JEPQ: ['Nasdaq covered-call ETF', '나스닥 커버드콜 ETF', 'ナスダック・カバードコールETF'], SGOV: ['0-3 month Treasury ETF', '초단기 미국 국채 ETF', '超短期米国債ETF'],
};
const LI: Record<Loc, 0 | 1 | 2> = { en: 0, ko: 1, ja: 2 };
export const krName = (t: string, l: Loc): string => {
  if (t === 'ANTHROPIC') return l === 'ko' ? '앤트로픽' : 'Anthropic';
  if (t === 'SPCX') return l === 'ko' ? '스페이스X(SPCX)' : l === 'ja' ? 'スペースX(SPCX)' : 'SpaceX (SPCX)';
  const f = FUNDS[t]; if (f) return l === 'en' ? `${f[0]} (${t})` : `${f[LI[l]]}(${t})`;
  return stockName(t, l);
};
/** 달러 금액 — 한국어·일본어는 억 달러, 영어는 $B */
export const money = (n: number, l: Loc): string => (l === 'en' ? `$${(n / 1e9).toFixed(1)}B` : `${Math.round(n / 1e8).toLocaleString('en-US')}${l === 'ko' ? '억 달러' : '億ドル'}`);

type Raw = [string, ...number[]];
export function koreaHoldings() {
  const h0 = kr.held0 as unknown as Raw[], h1 = kr.held1 as unknown as Raw[], net = kr.net as unknown as Raw[];
  const held0 = h0.map(([t, usd], i) => ({ t, no: i + 1, usd: usd!, pct: PCT.get(t) ?? null }));
  const rank0 = new Map(held0.map((r) => [r.t, r.no]));
  const top = held0.slice(0, 10), sum = top.reduce((s, r) => s + r.usd, 0);
  if (top.some((r) => r.pct === null)) throw new Error('상위 10종목 등락률 없음');
  return {
    held0, held1: h1.map(([t, usd], i) => ({ t, no: i + 1, usd: usd!, was: rank0.get(t) ?? null })),
    net: net.map(([t, buy, sell, n], i) => ({ t, no: i + 1, buy: buy!, sell: sell!, net: n! })),
    weighted: top.reduce((s, r) => s + r.pct! * r.usd, 0) / sum, simple: top.reduce((s, r) => s + r.pct!, 0) / top.length,
    down: top.filter((r) => r.pct! < 0).length, share2: Math.round(((top[0]!.usd + top[1]!.usd) / sum) * 100), top: top.map((r) => r.t),
    spy: Y.spy, asOf: Y.asOf, full: Y.full, heldAsOf: kr.heldAsOf, netTo: kr.netTo,
  };
}
export const krPct = (t: string): number | null => PCT.get(t) ?? null;

export type KrFacts = { weighted: string; simple: string; spy: string; share2: number; down: number; first: string; firstPct: string; second: string; secondPct: string; now1: string; net1: string; net1Amt: string; net2: string; net3: string; asOf: string; heldAsOf: string; netTo: string; full: boolean };
export function krFacts(l: Loc): KrFacts {
  const h = koreaHoldings(), [a, b] = h.held0;
  return { weighted: moveText(h.weighted), simple: moveText(h.simple), spy: moveText(h.spy), share2: h.share2, down: h.down, first: krName(a!.t, l), firstPct: moveText(a!.pct!), second: krName(b!.t, l), secondPct: moveText(b!.pct!),
    now1: krName(h.held1[0]!.t, l), net1: krName(h.net[0]!.t, l), net1Amt: money(h.net[0]!.net, l), net2: krName(h.net[1]!.t, l), net3: krName(h.net[2]!.t, l), asOf: dayText(h.asOf, l), heldAsOf: dayText(h.heldAsOf, l), netTo: dayText(h.netTo, l), full: h.full };
}

type Copy = {
  link: string; kicker: string; title: string; h1: string; desc: (a: KrFacts) => string; lead: (a: KrFacts) => string; avg: [string, string]; spyL: string; mine: string;
  t0: string; c0: [string, string]; n0: (a: KrFacts) => string; appT: string; app: string; appNote: string;
  tn: string; cn: [string, string]; buySell: (b: string, s: string) => string; nn: (a: KrFacts) => string; t1: string; c1: [string, string]; was: (n: number) => string; wasOut: string; n1: (a: KrFacts) => string;
  faqT: string; faq: (a: KrFacts) => [string, string][]; more: string; disc: string;
};
export const KR_COPY: Record<Loc, Copy> = {
  ko: {
    link: '서학개미 보유 순위와 2026년 성적', kicker: '2026년 결산', title: '서학개미 보유 순위 2026: 가장 많이 들고 있던 미국 주식의 성적', h1: '서학개미가 가장 많이 들고 있던 미국 주식, 2026년 성적',
    desc: (a) => `2025년 말 국내 투자자 보유 상위 10종목을 금액 비중대로 들고 있었다면 2026년 등락률은 ${a.weighted}, S&P 500 ETF는 ${a.spy}입니다. 보유 순위와 2026년 순매수 순위를 정리했습니다.`,
    lead: (a) => `2025년 말 국내 투자자가 가장 많이 들고 있던 미국 주식과 ETF 10개를 그 금액 비중대로 계속 들고 있었다면, 2026년 주가 등락률은 ${a.weighted}입니다. 같은 기간 S&P 500 ETF(SPY)는 ${a.spy}입니다.`,
    avg: ['보유 상위 10종목', '금액 비중 기준'], spyL: 'S&P 500 ETF', mine: '내 종목 성적과 비교하기',
    t0: '2025년 말 보유 상위 20종목과 2026년 등락률', c0: ['종목 · 2025년 말 보관금액', '2026년 등락률'], n0: (a) => `상위 10종목 금액의 ${a.share2}%가 ${a.first}와 ${a.second}에 몰려 있어 두 종목이 평균을 좌우했습니다. 열 종목을 같은 금액씩 담았다면 ${a.simple}입니다. ${a.full ? '2026년 마지막 종가' : `${a.asOf} 종가`} 기준이며 액면분할은 반영했고 배당은 넣지 않았습니다.`,
    appT: '내 종목이 왜 움직였는지 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드',
    tn: '2026년 가장 많이 순매수한 15종목', cn: ['종목 · 매수와 매도', '순매수'], buySell: (b, s) => `매수 ${b} · 매도 ${s}`, nn: (a) => `1월 1일부터 ${a.netTo}까지 결제된 금액입니다. 앤트로픽과 스페이스X는 2026년 상장해 1년 등락률이 없습니다.`,
    t1: '지금 가장 많이 들고 있는 20종목', c1: ['종목 · 2025년 말 순위', '보관금액'], was: (n) => `2025년 말 ${n}위`, wasOut: '2025년 말 20위 밖', n1: (a) => `${a.heldAsOf} 기준 보관금액입니다. 보관금액은 주가가 오르내려도 함께 바뀝니다.`,
    faqT: '자주 묻는 질문',
    faq: (a) => [
      ['서학개미가 가장 많이 보유한 미국 주식은?', `${a.heldAsOf} 보관금액 기준 1위는 ${a.now1}입니다. 2025년 말에도 1위였고 2026년 주가는 ${a.firstPct}입니다.`],
      ['2026년에 가장 많이 순매수한 종목은?', `${a.net1}로 순매수 금액은 ${a.net1Amt}입니다. ${a.net2}, ${a.net3}가 뒤를 이었습니다.`],
      ['보유 상위 종목의 2026년 수익률은?', `2025년 말 상위 10종목의 주가 등락률은 금액 비중으로 ${a.weighted}, 같은 비중으로 ${a.simple}입니다. 열 종목 가운데 ${a.down}종목이 내렸습니다. 2026년 중간에 사고판 거래, 환율, 배당은 들어 있지 않아 실제 계좌 수익률과는 다릅니다.`],
      ['어떤 자료로 계산했나요?', '보유와 순매수는 한국예탁결제원 증권정보포털(SEIBro)의 외화증권 종목별 내역입니다. 예탁결제원을 거친 국내 투자자 전체의 금액이라 개인과 기관이 함께 들어 있습니다. 주가 등락률은 SIGNUM HQ가 정규장 종가로 계산했습니다.'],
    ], more: '더 보기', disc: '출처: 한국예탁결제원 증권정보포털(SEIBro), SIGNUM HQ 계산. 정보 제공용이며 투자 조언이 아닙니다.',
  },
  en: {
    link: 'What Korean investors hold: 2026 results', kicker: '2026 in review', title: 'US Stocks Korean Investors Hold Most, and Their 2026 Results', h1: 'The US stocks Korean investors hold most, and how they did in 2026',
    desc: (a) => `Korean investors’ 10 largest US holdings at the end of 2025 moved ${a.weighted} in 2026, weighted by value. The S&P 500 ETF: ${a.spy}. Full rankings and net buying.`,
    lead: (a) => `Hold the 10 US stocks and ETFs Korean investors owned most at the end of 2025, in the same proportions, and the 2026 price change is ${a.weighted}. The S&P 500 ETF (SPY) moved ${a.spy}.`,
    avg: ['Top 10 holdings', 'Weighted by value'], spyL: 'S&P 500 ETF', mine: 'Compare with your own stocks',
    t0: 'Top 20 holdings at the end of 2025', c0: ['Holding · value held then', '2026 change'], n0: (a) => `${a.first} and ${a.second} made up ${a.share2}% of the top 10 by value, so they drove the result. With equal amounts in all ten, the change is ${a.simple}. ${a.full ? 'Full year 2026' : `Through the ${a.asOf} close`}, adjusted for splits, dividends not included.`,
    appT: 'See why your stocks moved, in one line', app: 'Get the free app', appNote: 'iPhone and Android',
    tn: 'Most net-bought in 2026: top 15', cn: ['Holding · bought and sold', 'Net buying'], buySell: (b, s) => `Bought ${b} · sold ${s}`, nn: (a) => `Trades settled from January 1 through ${a.netTo}. Anthropic and SpaceX listed in 2026, so they have no full-year price change.`,
    t1: 'Top 20 holdings now', c1: ['Holding · rank a year ago', 'Value held'], was: (n) => `No. ${n} at the end of 2025`, wasOut: 'Outside the top 20 at the end of 2025', n1: (a) => `Value held as of ${a.heldAsOf}. It moves with share prices as well as with buying and selling.`,
    faqT: 'Questions',
    faq: (a) => [
      ['Which US stock do Korean investors hold most?', `${a.now1}, by value held as of ${a.heldAsOf}. It was also first at the end of 2025, and its 2026 price change is ${a.firstPct}.`],
      ['What did Korean investors buy most in 2026?', `${a.net1}, with net buying of ${a.net1Amt}. ${a.net2} and ${a.net3} came next.`],
      ['Did their top holdings beat the S&P 500?', `No. The top 10 moved ${a.weighted} weighted by value and ${a.simple} with equal weights, against ${a.spy} for the S&P 500 ETF. ${a.down} of the 10 fell. Trades during the year, currency moves and dividends are not counted, so this is not anyone’s actual account return.`],
      ['Where does the data come from?', 'Holdings and net buying are from the Korea Securities Depository’s SEIBro portal. They cover all Korean investors who settle through the depository, both individuals and institutions. SIGNUM HQ calculated the price changes from regular-session closes.'],
    ], more: 'More', disc: 'Source: Korea Securities Depository (SEIBro); price changes calculated by SIGNUM HQ. Information only. Not investment advice.',
  },
  ja: {
    link: '韓国の投資家が保有する米国株と2026年の成績', kicker: '2026年のまとめ', title: '韓国の投資家が最も保有する米国株ランキングと2026年の成績', h1: '韓国の投資家が最も多く保有する米国株、2026年の成績',
    desc: (a) => `韓国の投資家が2025年末に最も多く保有していた米国株・ETF上位10銘柄の2026年の騰落率は、金額比重で${a.weighted}。S&P500 ETFは${a.spy}。保有と買い越しの順位をまとめました。`,
    lead: (a) => `韓国の投資家が2025年末に最も多く保有していた米国株・ETF10銘柄を、同じ金額比重で持ち続けた場合、2026年の騰落率は${a.weighted}です。同じ期間のS&P500 ETF（SPY）は${a.spy}です。`,
    avg: ['保有上位10銘柄', '金額比重'], spyL: 'S&P500 ETF', mine: '自分の保有銘柄と比べる',
    t0: '2025年末の保有上位20銘柄', c0: ['銘柄・2025年末の保管金額', '2026年の騰落率'], n0: (a) => `上位10銘柄の金額の${a.share2}%が${a.first}と${a.second}に集まり、この2銘柄が平均を左右しました。10銘柄を同じ金額ずつ持った場合は${a.simple}です。${a.full ? '2026年最後の終値' : `${a.asOf}の終値`}時点。株式分割は反映済み、配当は含みません。`,
    appT: '保有銘柄が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android',
    tn: '2026年の買い越し上位15銘柄', cn: ['銘柄・買いと売り', '買い越し'], buySell: (b, s) => `買い${b}・売り${s}`, nn: (a) => `1月1日から${a.netTo}までに決済された金額です。AnthropicとスペースXは2026年に上場したため、1年間の騰落率はありません。`,
    t1: '現在の保有上位20銘柄', c1: ['銘柄・2025年末の順位', '保管金額'], was: (n) => `2025年末${n}位`, wasOut: '2025年末は20位圏外', n1: (a) => `${a.heldAsOf}時点の保管金額です。売買だけでなく株価の動きでも変わります。`,
    faqT: 'よくある質問',
    faq: (a) => [
      ['韓国の投資家が最も多く保有する米国株は？', `${a.heldAsOf}時点の保管金額で1位は${a.now1}です。2025年末も1位で、2026年の騰落率は${a.firstPct}です。`],
      ['2026年に最も買い越した銘柄は？', `${a.net1}で、買い越し額は${a.net1Amt}です。${a.net2}、${a.net3}が続きました。`],
      ['保有上位銘柄はS&P500に勝ちましたか？', `いいえ。上位10銘柄は金額比重で${a.weighted}、同じ比重で${a.simple}、S&P500 ETFは${a.spy}でした。10銘柄のうち${a.down}銘柄が下落しました。年内の売買、為替、配当は含まないため、実際の口座の損益とは異なります。`],
      ['どのデータで計算しましたか？', '保有と買い越しは韓国預託決済院の証券情報ポータル（SEIBro）の数字です。同院を通じて決済する韓国の投資家全体の金額で、個人と機関の両方を含みます。騰落率はSIGNUM HQが通常取引の終値で計算しました。'],
    ], more: '関連ページ', disc: '出典: 韓国預託決済院 証券情報ポータル（SEIBro）、SIGNUM HQの計算。情報提供のみを目的とし、投資助言ではありません。',
  },
};
