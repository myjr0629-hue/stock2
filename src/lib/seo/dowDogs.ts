// 「다우의 개 2027」 — 다우 30종목의 배당수익률 순위(후보·확정)와 2026년 다우의 개 성적. 저장 자료만 쓰는 순수 함수. (2026-12-27)
//   가격은 yearReturns2026.json(정규장 종가), 배당은 dowDogs2027.json(회사가 가장 최근 선언한 정기 배당 × 연간 횟수). 특별배당은 넣지 않는다.
//   1/1 갱신: scripts/build-year-returns.py 로 12/31 종가가 들어오면 제목·문구가 «후보»에서 «확정»으로 바뀐다.
import raw from '@/data/dowDogs2027.json';
import yr from '@/data/yearReturns2026.json';
import type { Loc } from '@/lib/earningsWeek';
import { moveText } from '@/lib/seo/earningsHistory';
import { dayText, stockName, yearReturns } from '@/lib/seo/yearReturns';

type Data = { checked: string; members: Record<string, { dps: number; freq: number }>; px: Record<string, number>; dogs2026: string[]; small2026: string[]; past: [number, number, number][] };
const D = raw as unknown as Data, Y = yearReturns(), BY = new Map(Y.ranks.map((r) => [r.t, r]));
const DIA = (yr as unknown as { etfs: Record<string, [number, number]> }).etfs.DIA!;
export type Dog = { t: string; price: number; annual: number; yield: number };

export function dowDogs() {
  const all: Dog[] = Object.entries(D.members).map(([t, m]) => {
    const price = BY.get(t)?.to ?? D.px[t]; if (!price) throw new Error(`가격 없음 ${t}`);
    const annual = m.dps * m.freq; return { t, price, annual, yield: (annual / price) * 100 };
  }).sort((a, b) => b.yield - a.yield || a.t.localeCompare(b.t));
  const top = all.slice(0, 10), small = [...top].sort((a, b) => a.price - b.price).slice(0, 5).map((r) => r.t);
  const last = D.dogs2026.map((t) => { const r = BY.get(t); if (!r) throw new Error(`2026 성적 없음 ${t}`); return { t, pct: r.pct, small: D.small2026.includes(t) }; }).sort((a, b) => b.pct - a.pct);
  const avg = (x: { pct: number }[]) => x.reduce((s, r) => s + r.pct, 0) / x.length;
  return { all, top, rest: all.slice(10), small: new Set(small), last, avg: avg(last), avgSmall: avg(last.filter((r) => r.small)), dow: (DIA[1] / DIA[0] - 1) * 100, spy: Y.spy, asOf: Y.asOf, full: Y.full, up: last.filter((r) => r.pct > 0).length };
}
/** 연도별 «10종목 평균 vs 다우 ETF»(주가 등락률) — 최신 해가 앞. 2026년은 저장 종가로 계산한다 */
export function dogYears(): { y: number; dogs: number; dow: number }[] {
  const h = dowDogs();
  return [{ y: 2026, dogs: h.avg, dow: h.dow }, ...D.past.map(([y, dogs, dow]) => ({ y, dogs, dow })).reverse()];
}
export const isDow30 = (t: string): boolean => Object.prototype.hasOwnProperty.call(D.members, t);
export const yieldText = (n: number) => `${n.toFixed(2)}%`;
export const dogName = (t: string, l: Loc) => stockName(t, l);

export type DogFacts = { checked: string; full: boolean; asOf: string; first: string; firstY: string; second: string; third: string; list: string; small: string; avg: string; avgSmall: string; dow: string; spy: string; up: number; best: string; bestPct: string; worst: string; worstPct: string; beat: boolean; wins: number; years: string };
export function dogFacts(l: Loc): DogFacts {
  const h = dowDogs(), yrs = dogYears(), n = (t: string) => dogName(t, l), sep = l === 'ja' ? '、' : ', ', b = h.last[0]!, w = h.last[h.last.length - 1]!;
  return { checked: dayText(D.checked, l), full: h.full, asOf: dayText(h.asOf, l), first: n(h.top[0]!.t), firstY: yieldText(h.top[0]!.yield), second: n(h.top[1]!.t), third: n(h.top[2]!.t), list: h.top.map((r) => n(r.t)).join(sep), small: h.top.filter((r) => h.small.has(r.t)).map((r) => n(r.t)).join(sep),
    avg: moveText(h.avg), avgSmall: moveText(h.avgSmall), dow: moveText(h.dow), spy: moveText(h.spy), up: h.up, best: n(b.t), bestPct: moveText(b.pct), worst: n(w.t), worstPct: moveText(w.pct), beat: h.avg > h.dow, wins: yrs.filter((r) => r.dogs > r.dow).length, years: yrs.map((r) => `${r.y}${l === 'ko' ? '년' : l === 'ja' ? '年' : ''} ${moveText(r.dogs)}`).join(sep) };
}

type Copy = {
  link: string; kicker: string; title: (a: DogFacts) => string; h1: string; desc: (a: DogFacts) => string; lead: (a: DogFacts) => string;
  t0: (a: DogFacts) => string; c0: [string, string]; sub: (price: string, annual: string) => string; small: string; n0: (a: DogFacts) => string;
  ts: string; cs: [string, string]; ss: (y: string) => string; ns: (a: DogFacts) => string;
  appT: string; app: string; appNote: string; t1: string; vs: [string, string]; c1: [string, string]; sm: string; n1: (a: DogFacts) => string;
  tp: string; cp: [string, string, string]; np: (a: DogFacts) => string; t2: string; faqT: string; faq: (a: DogFacts) => [string, string][]; more: string; disc: string;
};
export const DOG_COPY: Record<Loc, Copy> = {
  en: {
    link: 'Dogs of the Dow 2027', kicker: '2027 list', title: (a) => (a.full ? 'Dogs of the Dow 2027: Final List at Dec 31 Close + Small Dogs' : 'Dogs of the Dow 2027: 10 Candidates, Small Dogs, 2026 Results'), h1: 'Dogs of the Dow 2027',
    desc: (a) => `${a.full ? 'The 10 highest-yielding Dow stocks for 2027' : `The 10 highest-yielding Dow stocks as of ${a.asOf}`}, led by ${a.first} at ${a.firstY}. The 2026 Dogs moved ${a.avg} on average, against ${a.dow} for the Dow ETF.`,
    lead: (a) => (a.full ? `These are the 10 Dow stocks with the highest dividend yields at the last close of 2026. They form the Dogs of the Dow for 2027.` : `The 2027 list is set by the closing prices on December 31. These 10 Dow stocks have the highest dividend yields as of the ${a.asOf} close.`),
    t0: (a) => (a.full ? 'The 10 Dogs for 2027' : 'The 10 candidates for 2027'), c0: ['Stock · price and yearly dividend', 'Yield'], sub: (p, d) => `${p} · ${d} a year`, small: 'Small Dog',
    n0: (a) => `Yield is the latest declared regular dividend times the number of payments a year, divided by the ${a.asOf} close. Special dividends are not counted. Dividend amounts are from company announcements, checked ${a.checked}. Small Dogs are the five lowest-priced of the 10.`,
    ts: 'Small Dogs of the Dow 2027', cs: ['Stock · dividend yield', 'Price'], ss: (y) => `${y} yield`, ns: (a) => `The five lowest-priced of the 10${a.full ? '' : `, as of the ${a.asOf} close`}. The 2026 Small Dogs averaged ${a.avgSmall}.`,
    appT: 'Follow the 5 Small Dogs: prices, earnings dates and why they moved', app: 'Get the free app', appNote: 'iPhone and Android · up to 5 stocks free',
    t1: 'How the 2026 Dogs did', vs: ['2026 Dogs, average', 'Dow ETF (DIA)'], c1: ['Stock', '2026 change'], sm: 'Small Dog 2026', n1: (a) => `Price change from the last close of 2025 through ${a.asOf}, dividends not included. The five Small Dogs averaged ${a.avgSmall}. The S&P 500 ETF (SPY) moved ${a.spy}. Verizon left the Dow on June 29, 2026, and is counted here for the full year.`,
    tp: 'Dogs of the Dow returns by year', cp: ['Year', 'Dogs, average', 'Dow ETF (DIA)'], np: (a) => `Average price change of that year’s 10 Dogs, dividends not included, adjusted for splits and spin-offs. 2026 is ${a.full ? 'the full year' : `through ${a.asOf}`}.`,
    t2: 'The other 20 Dow stocks by yield', faqT: 'Questions', faq: (a) => [
      ['What are the Dogs of the Dow for 2027?', `${a.full ? '' : `The final list comes after the December 31 close. As of ${a.asOf}: `}${a.list}.`],
      ['Which are the Small Dogs of the Dow?', `The five lowest-priced of the 10. ${a.full ? 'For 2027' : `As of ${a.asOf}`}: ${a.small}.`],
      ['Did the Dogs of the Dow beat the Dow in 2026?', `${a.beat ? 'Yes' : 'No'}, on price change. The 10 averaged ${a.avg} and the Dow ETF moved ${a.dow}. ${a.best} did best at ${a.bestPct} and ${a.worst} did worst at ${a.worstPct}.`],
      ['How have the Dogs of the Dow done in past years?', `On average price change: ${a.years}. They beat the Dow ETF in ${a.wins} of the last 5 years. Dividends would add to both.`],
      ['How does the strategy work?', 'At the start of the year, buy equal amounts of the 10 Dow stocks with the highest dividend yields and hold them for the year. A high yield often follows a price drop, so it can also be a sign of trouble at the company.'],
      ['Is there a Dogs of the Dow ETF?', 'Two US funds are close. The FT Vest DJIA Dogs 10 Target Income ETF (DOGG) holds the 10 Dogs and also uses options to raise its income. The Invesco Dow Jones Industrial Average Dividend ETF (DJD) holds every Dow stock that pays a dividend, with more weight in the higher yields.'],
    ], more: 'More', disc: 'Information only. Not investment advice. Dividends can change at any time.',
  },
  ko: {
    link: '다우의 개 2027', kicker: '2027년 명단', title: (a) => (a.full ? '다우의 개 2027 확정 10종목(12/31 종가)과 2026년 성적' : '다우의 개 2027 후보 10종목과 2026년 성적'), h1: '다우의 개 2027',
    desc: (a) => `다우 30종목 중 배당수익률 상위 10종목${a.full ? '' : `(${a.asOf} 종가 기준 후보)`}입니다. 1위는 ${a.first} ${a.firstY}입니다. 2026년 다우의 개 10종목은 평균 ${a.avg}, 다우 ETF는 ${a.dow}였습니다.`,
    lead: (a) => (a.full ? '2026년 마지막 종가로 계산한 다우 30종목의 배당수익률 상위 10개입니다. 이 10종목이 2027년 다우의 개입니다.' : `2027년 명단은 12월 31일 종가로 정해집니다. 아래는 ${a.asOf} 종가로 계산한 배당수익률 상위 10종목입니다.`),
    t0: (a) => (a.full ? '2027년 다우의 개 10종목' : '2027년 후보 10종목'), c0: ['종목 · 주가와 연간 배당금', '배당수익률'], sub: (p, d) => `${p} · 연 ${d}`, small: '스몰 도그',
    n0: (a) => `배당수익률은 가장 최근 선언한 정기 배당금에 연간 지급 횟수를 곱해 ${a.asOf} 종가로 나눈 값입니다. 특별배당은 넣지 않았습니다. 배당금은 각 회사가 발표한 금액이며 ${a.checked}에 확인했습니다. 스몰 도그는 10종목 가운데 주가가 낮은 5종목입니다.`,
    ts: '2027년 스몰 도그 5종목', cs: ['종목 · 배당수익률', '주가'], ss: (y) => `배당수익률 ${y}`, ns: (a) => `10종목 가운데 주가가 낮은 5종목입니다${a.full ? '' : `(${a.asOf} 종가 기준)`}. 2026년 스몰 도그 5종목의 평균은 ${a.avgSmall}입니다.`,
    appT: '스몰 도그 5종목의 주가, 실적 날짜, 움직인 이유를 함께 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드 · 5종목까지 무료',
    t1: '2026년 다우의 개 성적', vs: ['2026년 10종목 평균', '다우 ETF(DIA)'], c1: ['종목', '2026년 등락률'], sm: '2026년 스몰 도그', n1: (a) => `2025년 마지막 종가부터 ${a.asOf} 종가까지의 주가 등락률이며 배당은 넣지 않았습니다. 스몰 도그 5종목의 평균은 ${a.avgSmall}, S&P 500 ETF(SPY)는 ${a.spy}입니다. 버라이즌은 2026년 6월 29일 다우에서 빠졌지만 1년 전체를 계산에 넣었습니다.`,
    tp: '연도별 다우의 개 성적', cp: ['연도', '10종목 평균', '다우 ETF(DIA)'], np: (a) => `그해 10종목의 주가 등락률 평균입니다. 배당은 넣지 않았고, 액면분할과 분사를 반영했습니다. 2026년은 ${a.full ? '한 해 전체' : `${a.asOf} 종가까지`}입니다.`,
    t2: '나머지 다우 20종목의 배당수익률', faqT: '자주 묻는 질문', faq: (a) => [
      ['2027년 다우의 개는 어떤 종목인가요?', `${a.full ? '' : `명단은 12월 31일 종가로 확정됩니다. ${a.asOf} 기준 후보는 다음과 같습니다. `}${a.list}`],
      ['스몰 도그는 무엇인가요?', `10종목 가운데 주가가 낮은 5종목입니다. ${a.full ? '2027년' : `${a.asOf} 기준`} 스몰 도그는 ${a.small}입니다.`],
      ['2026년 다우의 개는 다우지수를 이겼나요?', `주가 등락률로는 ${a.beat ? '이겼습니다' : '이기지 못했습니다'}. 10종목 평균은 ${a.avg}, 다우 ETF는 ${a.dow}입니다. 가장 좋았던 종목은 ${a.best} ${a.bestPct}, 가장 나빴던 종목은 ${a.worst} ${a.worstPct}입니다.`],
      ['지난 몇 년 동안 다우의 개 성적은 어땠나요?', `주가 등락률 평균은 ${a.years}입니다. 최근 5년 중 ${a.wins}번 다우 ETF를 앞섰습니다. 배당을 더하면 양쪽 모두 이보다 높아집니다.`],
      ['다우의 개 전략은 어떻게 하나요?', '연초에 다우 30종목 가운데 배당수익률이 높은 10종목을 같은 금액씩 사서 1년 동안 들고 있는 방법입니다. 주가가 떨어져도 배당수익률은 높아지므로, 높은 배당수익률이 회사의 어려움을 뜻할 때도 있습니다.'],
      ['다우의 개 ETF가 있나요?', '미국 상장 ETF 가운데 비슷한 것이 두 개 있습니다. DOGG는 다우의 개 10종목을 담고 옵션도 써서 분배금을 높입니다. DJD는 배당을 주는 다우 종목을 모두 담고 배당수익률이 높을수록 비중을 늘립니다.'],
    ], more: '더 보기', disc: '정보 제공용이며 투자 조언이 아닙니다. 배당금은 언제든 바뀔 수 있습니다.',
  },
  ja: {
    link: 'ダウの犬2027年', kicker: '2027年の銘柄', title: (a) => (a.full ? 'ダウの犬2027年の確定10銘柄（12/31終値）と2026年の成績' : 'ダウの犬2027年の候補10銘柄と2026年の成績'), h1: 'ダウの犬 2027年',
    desc: (a) => `ダウ30銘柄のうち配当利回り上位10銘柄${a.full ? '' : `（${a.asOf}の終値時点の候補）`}です。1位は${a.first}で${a.firstY}。2026年のダウの犬10銘柄は平均${a.avg}、ダウETFは${a.dow}でした。`,
    lead: (a) => (a.full ? '2026年最後の終値で計算した、ダウ30銘柄の配当利回り上位10銘柄です。この10銘柄が2027年のダウの犬です。' : `2027年の銘柄は12月31日の終値で決まります。以下は${a.asOf}の終値で計算した配当利回り上位10銘柄です。`),
    t0: (a) => (a.full ? '2027年のダウの犬10銘柄' : '2027年の候補10銘柄'), c0: ['銘柄・株価と年間配当', '配当利回り'], sub: (p, d) => `${p}・年${d}`, small: 'スモール・ドッグ',
    n0: (a) => `配当利回りは、直近に発表された定期配当に年間の支払い回数を掛け、${a.asOf}の終値で割った値です。特別配当は含みません。配当額は各社の発表によるもので、${a.checked}に確認しました。スモール・ドッグは、10銘柄のうち株価が低い5銘柄です。`,
    ts: '2027年のスモール・ドッグ5銘柄', cs: ['銘柄・配当利回り', '株価'], ss: (y) => `配当利回り ${y}`, ns: (a) => `10銘柄のうち株価が低い5銘柄です${a.full ? '' : `（${a.asOf}の終値時点）`}。2026年のスモール・ドッグ5銘柄の平均は${a.avgSmall}でした。`,
    appT: 'スモール・ドッグ5銘柄の株価・決算日・動いた理由をまとめて確認', app: '無料アプリを入手', appNote: 'iPhone・Android・5銘柄まで無料',
    t1: '2026年のダウの犬の成績', vs: ['2026年の10銘柄平均', 'ダウETF（DIA）'], c1: ['銘柄', '2026年の騰落率'], sm: '2026年のスモール・ドッグ', n1: (a) => `2025年最後の終値から${a.asOf}の終値までの株価の騰落率で、配当は含みません。スモール・ドッグ5銘柄の平均は${a.avgSmall}、S&P500 ETF（SPY）は${a.spy}です。ベライゾンは2026年6月29日にダウから外れましたが、1年分をそのまま計算に含めました。`,
    tp: 'ダウの犬の年別成績', cp: ['年', '10銘柄の平均', 'ダウETF（DIA）'], np: (a) => `その年の10銘柄の株価騰落率の平均です。配当は含まず、株式分割と会社分割を調整しています。2026年は${a.full ? '通年' : `${a.asOf}の終値まで`}です。`,
    t2: '残りのダウ20銘柄の配当利回り', faqT: 'よくある質問', faq: (a) => [
      ['2027年のダウの犬はどの銘柄ですか？', `${a.full ? '' : `銘柄は12月31日の終値で確定します。${a.asOf}時点の候補は次のとおりです。`}${a.list}。`],
      ['スモール・ドッグとは？', `10銘柄のうち株価が低い5銘柄です。${a.full ? '2027年' : `${a.asOf}時点`}では${a.small}です。`],
      ['2026年のダウの犬はダウ平均に勝ちましたか？', `株価の騰落率では${a.beat ? '勝ちました' : '勝てませんでした'}。10銘柄の平均は${a.avg}、ダウETFは${a.dow}です。最も良かったのは${a.best}の${a.bestPct}、最も悪かったのは${a.worst}の${a.worstPct}です。`],
      ['過去のダウの犬の成績は？', `株価騰落率の平均は、${a.years}です。直近5年のうち${a.wins}回、ダウETFを上回りました。配当を加えると、どちらもこれより高くなります。`],
      ['ダウの犬投資法はどう実践しますか？', '年初に、ダウ30銘柄のうち配当利回りが高い10銘柄を同じ金額ずつ買い、1年間保有する方法です。株価が下がっても利回りは高くなるため、高い利回りが会社の不調を示すこともあります。'],
      ['ダウの犬のETFはありますか？', '米国上場のETFで近いものが2本あります。DOGGはダウの犬10銘柄を保有し、オプションも使って分配金を高めます。DJDは配当を出すダウ銘柄をすべて保有し、利回りが高い銘柄ほど比率を高めます。'],
    ], more: '関連ページ', disc: '情報提供のみを目的とし、投資助言ではありません。配当はいつでも変わる可能性があります。',
  },
};
