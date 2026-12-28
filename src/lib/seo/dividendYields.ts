import data from '@/data/dividendYields.json';
import type { Loc } from '@/lib/earningsWeek';
import { longDate } from '@/lib/seo/stockSplits';
import { SP500, yearReturns } from '@/lib/seo/yearReturns';

// 종가와 등락률은 같은 파일에서 읽는다. 배당은 확인일 기준으로 고정한다.
export function dividendYields(prices?: Parameters<typeof yearReturns>[0]) {
  const year = yearReturns(prices, SP500);
  const byTicker = new Map(year.ranks.map(r => [r.t, r]));
  const missing: string[] = [];
  const rows = data.rows.flatMap(d => {
    const r = byTicker.get(d.t);
    if (!r || !(r.to > 0)) {
      missing.push(d.t);
      return [];
    }
    const annual = d.kind === 'variable' ? d.ttm! : d.dps * d.freq;
    return [{ ...d, annual, price: r.to, pct: r.pct, yield: annual / r.to * 100 }];
  }).sort((a, b) => b.yield - a.yield || a.t.localeCompare(b.t)).slice(0, 40);
  return { rows, missing, asOf: year.asOf, full: year.full, checked: data.checked, down: rows.filter(r => r.pct < 0).length };
}

export function dividendFacts(l: Loc, h: ReturnType<typeof dividendYields>) {
  const sep = l === 'ja' ? '、' : ', ';
  return {
    date: longDate(h.asOf, l), checked: longDate(h.checked, l), full: h.full,
    monthly: h.rows.filter(r => r.freq === 12).map(r => r.t).join(sep),
    first: h.rows[0]!.t + ' ' + h.rows[0]!.yield.toFixed(2) + '%',
  };
}

type Facts = ReturnType<typeof dividendFacts>;
type Copy = {
  title: string; h1: string; link: string; desc: (a: Facts) => string; close: (d: string) => string;
  down: (n: number) => string; table: string; cols: [string, string, string, string];
  variable: string; pgr: string; missing: (t: string) => string;
  read: string; tips: [string, string, string]; faq: (a: Facts) => [string, string][];
};

export const DIVIDEND_COPY: Record<Loc, Copy> = {
  en: {
    title: 'Highest-Yielding Dividend Stocks 2027: S&P 500 Ranked by Yield',
    h1: 'S&P 500 dividend yields', link: 'S&P 500 dividend yield rankings for 2027',
    desc: a => `Top 40 S&P 500 stocks by dividend yield at the ${a.date} close, led by ${a.first}. Compare annual dividends per share and 2026 price changes.`,
    close: d => `At the ${d} close`, down: n => `${n} of the 40 stocks fell in 2026. A lower price raises the yield if the dividend stays the same.`,
    table: 'Top 40 by dividend yield', cols: ['Stock', 'Yield', 'Annual', '2026 chg.'],
    variable: '* Variable dividends. The annual amount is the total paid per share over the past 12 months.',
    pgr: 'PGR paid a $13.50 annual dividend plus four quarterly dividends of $0.10. It declared a combined $10.25 payment for January 2027.',
    missing: t => `We left out ${t} and IP. Both spun off a business in 2026, so their earlier share prices or dividends don’t compare with today’s.`,
    read: 'How to read the table', tips: [
      'A rising yield can reflect a falling share price. The 2026 column shows price changes only.',
      'Companies can cut or suspend dividends.',
      'Annual dividends are in US dollars per share, before tax.',
    ],
    faq: a => [
      ['How is dividend yield calculated?', 'Multiply the latest declared regular dividend by the number of payments per year. Divide that annual amount by the closing price and multiply by 100. Variable dividends use the past 12 months of payments. Special dividends are excluded.'],
      ['When do I need to own shares to receive a dividend?', 'For a regular US cash dividend, the last day to buy is the trading day before the ex-dividend date. Since the switch to T+1 settlement in May 2024, the ex-dividend date usually falls on the record date.'],
      ['Which stocks on this list pay monthly?', `${a.monthly} pay monthly. The table shows the annual amount per share.`],
      ['Is a higher yield better?', 'A high yield alone says little about future payouts. A falling price may reflect concerns about whether the company can keep paying its dividend.'],
      ['When are the rankings updated?', `Dividends were checked on ${a.checked}. ${a.full ? 'The rankings use the final closing prices of 2026.' : 'The rankings will be recalculated when the final closing prices of 2026 are added.'}`],
    ],
  },
  ko: {
    title: '미국 배당주 순위 2027 — S&P 500 배당수익률 상위 40',
    h1: 'S&P 500 배당수익률 순위', link: '미국 배당주 순위 2027',
    desc: a => `${a.date} 종가 기준 S&P 500 배당수익률 상위 40종목입니다. 1위는 ${a.first}입니다. 주당 연간 배당금과 2026년 주가 등락률을 함께 비교하세요.`,
    close: d => `${d} 종가 기준`, down: n => `40종목 중 ${n}종목은 2026년에 주가가 내렸습니다. 배당금이 그대로여도 주가가 내리면 수익률은 높아집니다.`,
    table: '배당수익률 상위 40종목', cols: ['종목', '배당수익률', '연 배당금', '2026 등락'],
    variable: '* 변동 배당은 최근 12개월 동안 실제로 지급한 주당 배당금을 합산했습니다.',
    pgr: 'PGR은 연간 배당 13.50달러와 분기 배당 총 0.40달러를 지급했습니다. 2027년 1월에 지급하기로 한 금액은 10.25달러입니다.',
    missing: t => `${t}, IP는 2026년에 사업을 분리해 순위에서 뺐습니다. 분리 전 주가나 배당금을 지금과 바로 비교할 수 없기 때문입니다.`,
    read: '표 읽는 법', tips: [
      '주가가 내려 수익률이 높아질 수 있습니다. 2026년 등락률은 주가만 비교한 값입니다.',
      '회사는 배당을 줄이거나 중단할 수 있습니다.',
      '연 배당금은 주당 세전 금액입니다. 미국에서 세금을 원천징수할 수 있습니다.',
    ],
    faq: a => [
      ['배당수익률은 어떻게 계산하나요?', '최근 발표한 정기 배당금에 연간 지급 횟수를 곱합니다. 이 금액을 종가로 나누고 100을 곱하면 배당수익률입니다. 변동 배당은 최근 12개월 지급액을 쓰고 특별배당은 뺐습니다.'],
      ['언제까지 사야 배당을 받나요?', '미국 주식의 일반 현금배당은 배당락일 직전 거래일까지 매수해야 받을 수 있습니다. 2024년 5월부터 결제일이 다음 영업일(T+1)로 바뀌어 배당락일과 배당기준일이 대개 같습니다.'],
      ['매달 배당을 주는 종목도 있나요?', `이 목록의 월배당 종목은 ${a.monthly}입니다. 표에는 1주당 연간 금액을 표시했습니다.`],
      ['배당수익률이 높을수록 좋은가요?', '수익률만으로는 판단하기 어렵습니다. 앞으로 배당을 유지하기 어려울 것이라는 우려로 주가가 내렸을 수도 있습니다.'],
      ['순위는 언제 갱신하나요?', `배당금은 ${a.checked}에 확인했습니다. ${a.full ? '2026년 마지막 거래일 종가로 계산한 순위입니다.' : '2026년 마지막 거래일 종가가 반영되면 순위를 다시 계산합니다.'}`],
    ],
  },
  ja: {
    title: '米国株 配当利回りランキング 2027 — S&P500の上位40銘柄',
    h1: 'S&P500 配当利回りランキング', link: '米国株 配当利回りランキング 2027',
    desc: a => `${a.date}の終値で計算したS&P500の配当利回り上位40銘柄。首位は${a.first}。1株当たりの年間配当と2026年の株価騰落率を比較できます。`,
    close: d => `${d}の終値ベース`, down: n => `40銘柄のうち${n}銘柄は2026年に値下がりしました。配当額が同じでも、株価が下がると利回りは上がります。`,
    table: '配当利回り上位40銘柄', cols: ['銘柄', '配当利回り', '年間配当', '2026年騰落'],
    variable: '* 変動配当は直近12カ月に支払われた1株当たりの配当の合計です。',
    pgr: 'PGRの内訳は年次配当13.50ドルと四半期配当の合計0.40ドルです。次回の支払予定額は10.25ドルです。',
    missing: t => `${t}とIPは2026年に事業を分離したため、集計から除きました。分離前の株価や配当を現在とそのまま比べられないためです。`,
    read: '表の見方', tips: [
      '株価の下落で利回りが上がることもあります。2026年の騰落率に配当は含みません。',
      '減配や無配になることがあります。',
      '年間配当は1株当たりの税引き前の金額です。米国で源泉徴収される場合があります。',
    ],
    faq: a => [
      ['配当利回りの計算方法は？', '直近に発表された普通配当に年間の支払回数を掛け、終値で割って100を掛けます。変動配当は直近12カ月の支払額を使い、特別配当は除きます。'],
      ['いつまでに買えば配当を受け取れますか？', '米国株の通常の現金配当は、権利落ち日の前営業日までに購入する必要があります。2024年5月に翌営業日決済（T+1）に移行し、原則として権利落ち日と基準日は同じ日です。'],
      ['毎月配当の銘柄は？', `この中では${a.monthly}が毎月配当を支払います。表の金額は1株当たりの年間配当です。`],
      ['利回りは高いほどよいですか？', '利回りだけでは判断できません。配当を維持できるかどうかを市場が不安視して、株価が下がっている可能性もあります。'],
      ['ランキングはいつ更新されますか？', `配当額は${a.checked}に確認しました。${a.full ? '2026年の最終取引日の終値で計算した順位です。' : '2026年の最終取引日の終値が反映され次第、順位を更新します。'}`],
    ],
  },
};
