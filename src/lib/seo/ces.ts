import data from '@/data/cesReturns.json';
import { nextTradingDate, prevTradingDate, shiftCalendarDay } from '@/lib/signals/calendar';
import { closeAt, type History } from './januaryEffect';
import type { MhLoc } from './marketHours';

const change = (base: number, end: number) => (end / base - 1) * 100;
export const CES_ROWS = Object.entries(data.closes).map(([ticker, prices]) => {
  const returns = prices.map(([base, open, end, after], i) => ({
    year: data.shows[i].year, open: change(base, open), show: change(base, end), after: change(base, after),
  }));
  return { ticker, returns, down: returns.filter(r => r.show < 0).length, up: returns.filter(r => r.show > 0).length };
});

function cesDates(open: string, close: string) {
  const base = prevTradingDate(open), end = prevTradingDate(shiftCalendarDay(close, 1));
  const days = [open];
  while (days[days.length - 1] < end) days.push(nextTradingDate(days[days.length - 1]));
  for (let i = 0; i < 5; i++) days.push(nextTradingDate(days[days.length - 1]));
  return { base, open, end, last: days[days.length - 1], days };
}
export const CES_2027 = cesDates('2027-01-06', '2027-01-09');
export const CES_LIVE = ['NVDA', 'AMD', 'SPY'] as const;

export function cesScore(closed: string, histories: History[]) {
  const { base, open, last, days } = CES_2027;
  const state = closed < open ? 'before' : closed < last ? 'running' : 'done';
  // 진행 중에는 같은 날짜의 종가만 비교한다. 마지막 날은 앞선 종가로 대체하지 않는다.
  const date = state === 'done' ? last : days.filter(d => d <= closed && histories.some(h => closeAt(h, d))).pop();
  const rows = date ? CES_LIVE.flatMap((ticker, i) => {
    const from = closeAt(histories[i], base), to = closeAt(histories[i], date);
    return from && to ? [{ ticker, pct: change(from, to) }] : [];
  }) : [];
  return { state, date, rows } as const;
}

const find = (ticker: string) => CES_ROWS.find(r => r.ticker === ticker)!;
export const NVDA = find('NVDA');
const n = data.shows.length, amd = find('AMD').down, tesla = find('TSLA').down;
type Copy = {
  link: string; title: string; h1: string; answer: string; peers: string; og: string;
  table: string; ticker: string; note: string; nvda: string; open: string; show: string; after: string;
  schedule: string; dates: string; sessions: string; keynotes: string; sources: string;
  before: string; running: string; done: string; range: (date: string) => string;
  faq: [string, string][]; appT: string; appNote: string; why: (t: string) => string; earnings: string;
};

const dates = {
  en: 'CES 2027 runs Jan 6–9 in Las Vegas. Media Days are Jan 4–5.',
  ko: 'CES 2027은 1월 6일(수)부터 9일(토)까지 라스베이거스에서 열립니다. 미디어 데이는 1월 4~5일입니다.',
  ja: 'CES 2027は1月6日（水）から9日（土）までラスベガスで開催されます。メディアデーは1月4日と5日です。',
};
export const CES_COPY: Record<MhLoc, Copy> = {
  en: {
    link: 'CES 2027 stocks and Nvidia’s past returns', title: 'CES 2027 stocks — How Nvidia moved during and after CES',
    h1: 'CES 2027 stocks', answer: `Nvidia stock rose during ${NVDA.up} of the last ${n} CES shows and fell during ${NVDA.down}.`,
    peers: `AMD fell ${amd} times and Tesla fell all ${tesla} times.`, og: 'Times Nvidia stock fell during CES',
    table: 'Stock returns during CES, 2022–2026', ticker: 'Ticker',
    note: '▲ and ▼ count the shows with a gain or a loss. All returns start at the close before CES. The show return ends at the last trading close during CES. SPY tracks the S&P 500.',
    nvda: 'Nvidia stock during and after CES', open: 'Opening day', show: 'Full show', after: 'Through 5 trading days after CES',
    schedule: 'CES 2027 schedule', dates: dates.en,
    sessions: 'We start at the Jan 5 close. CES opens Wednesday, Jan 6. It ends on Saturday, so Friday, Jan 8 is the last trading day of the show. Five trading days later is Jan 15.',
    keynotes: 'Keynotes include Waymo on Jan 5 at 9:30 PM ET, Lenovo on Jan 6 and Take-Two on Jan 7.',
    sources: 'CES dates', before: 'CES 2027 returns will appear after the US market closes on Jan 6.',
    running: 'CES 2027 so far', done: 'CES 2027 final returns', range: d => `From the Jan 5 close through the close on ${d} (US dates).`,
    faq: [
      ['When is CES 2027?', dates.en],
      ['Does CES lift stock prices?', 'Five shows are too few to establish a pattern. Jobs data released that week and moves in the broader market can also affect prices.'],
      ['Is Nvidia presenting at CES 2027?', 'Nvidia lists its own CES event in Las Vegas for Jan 5–9. As of Dec 28, 2026, Nvidia was not on the official CES keynote list.'],
      ['How are returns calculated?', 'We divide each closing price by the last close before CES, subtract one and express the result as a percentage. Dividends are excluded.'],
    ],
    appT: 'Get a one-line explanation for sharp stock moves', appNote: 'Get alerts for your stocks in the app.',
    why: t => `Why ${t} stock moved`, earnings: 'Nvidia earnings',
  },
  ko: {
    link: 'CES 2027 관련주와 엔비디아 주가 기록', title: 'CES 2027 관련주 — 행사 중과 폐막 뒤 엔비디아 주가',
    h1: 'CES 2027 관련주', answer: `최근 ${n}번의 CES 기간에 엔비디아 주가는 ${NVDA.up}번 오르고 ${NVDA.down}번 내렸습니다.`,
    peers: `AMD는 ${amd}번, 테슬라는 ${tesla}번 모두 내렸습니다.`, og: 'CES 기간에 엔비디아 주가가 내린 횟수',
    table: 'CES 기간 종목별 등락률 (2022~2026년)', ticker: '종목',
    note: '▲는 오른 횟수, ▼는 내린 횟수입니다. 모든 등락률은 개막 전 마지막 종가 기준입니다. 행사 기간 등락률은 행사 중 마지막 거래일 종가까지 계산했습니다. SPY는 S&P 500을 따라가는 ETF입니다.',
    nvda: 'CES 개막일부터 폐막 뒤까지 엔비디아 주가', open: '개막일', show: '행사 기간', after: '폐막 5거래일 뒤까지',
    schedule: 'CES 2027 일정', dates: dates.ko,
    sessions: '미국 증시 기준으로 1월 5일 종가부터 비교합니다. 개막일은 1월 6일입니다. 폐막일이 토요일이라 행사 중 마지막 거래일은 1월 8일(금), 그로부터 5거래일 뒤는 1월 15일입니다.',
    keynotes: '웨이모 기조연설은 미국 동부 1월 5일 21:30(ET), 한국 1월 6일 11:30입니다. 현지 날짜로 레노버는 1월 6일, 테이크투는 1월 7일에 기조연설을 합니다.',
    sources: 'CES 공식 일정', before: 'CES 2027 등락률은 1월 6일 장 마감 뒤에 표시합니다.', running: 'CES 2027 진행 기록', done: 'CES 2027 최종 기록',
    range: d => `미국 날짜로 1월 5일 종가부터 ${d} 종가까지의 등락률입니다.`,
    faq: [
      ['CES 2027은 언제인가요?', dates.ko],
      ['CES가 주가를 올리나요?', '5번의 기록만으로는 규칙을 찾기 어렵습니다. 같은 주에 발표되는 고용지표와 시장 전체의 움직임도 주가에 영향을 줍니다.'],
      ['엔비디아는 CES 2027에서 발표하나요?', '엔비디아는 1월 5~9일 라스베이거스에서 자사 행사를 연다고 안내했습니다. 2026년 12월 28일 기준 CES 공식 기조연설 명단에 엔비디아는 없습니다.'],
      ['등락률은 어떻게 계산했나요?', '각 거래일 종가를 개막 전 마지막 종가로 나눈 뒤 1을 빼고 백분율로 표시했습니다. 배당은 제외했습니다.'],
    ],
    appT: '주가가 급변한 이유를 앱에서 한 줄로 보기', appNote: '앱에서 내 종목 알림을 받을 수 있습니다.',
    why: t => `${t} 주가가 움직인 이유`, earnings: '엔비디아 실적 발표',
  },
  ja: {
    link: 'CES 2027関連株とエヌビディアの株価', title: 'CES 2027関連株 — 会期中と閉幕後のエヌビディアの株価',
    h1: 'CES 2027関連株', answer: `直近${n}回のCESで、エヌビディア株は会期中に${NVDA.up}回上昇し、${NVDA.down}回下落しました。`,
    peers: `AMDは${amd}回、テスラは${tesla}回とも下落しました。`, og: 'CES会期中にエヌビディア株が下落した回数',
    table: 'CES会期中の銘柄別騰落率（2022〜2026年）', ticker: '銘柄',
    note: '▲は上昇、▼は下落の回数です。開幕直前の取引日の終値を基準に、会期中の最終取引日の終値までの騰落率を示しています。SPYはS&P 500に連動するETFです。',
    nvda: 'CES開幕日から閉幕後までのエヌビディア株', open: '開幕日', show: '会期中', after: '閉幕5営業日後まで',
    schedule: 'CES 2027の日程', dates: dates.ja,
    sessions: '米国市場の1月5日の終値を基準にします。開幕は1月6日です。閉幕が土曜日のため、会期中の最終取引日は1月8日（金）、その5営業日後は1月15日です。',
    keynotes: 'Waymoの基調講演は米国東部時間（ET）1月5日21:30、日本時間1月6日11:30です。現地時間で1月6日にLenovo、1月7日にTake-Twoの基調講演があります。',
    sources: 'CES公式日程', before: 'CES 2027の騰落率は1月6日の米国市場の取引終了後に表示します。', running: 'CES 2027の途中経過', done: 'CES 2027の最終結果',
    range: d => `米国の日付で1月5日の終値から${d}の終値までの騰落率です。`,
    faq: [
      ['CES 2027はいつですか？', dates.ja],
      ['CESで株価は上がりますか？', '5回の結果だけでは傾向を判断できません。同じ週に発表される雇用統計や市場全体の値動きも株価に影響します。'],
      ['エヌビディアはCES 2027で発表しますか？', '同社はラスベガスでの自社イベントを1月5〜9日と案内しています。2026年12月28日時点で、CES公式の基調講演の一覧にエヌビディアの名前はありません。'],
      ['騰落率の計算方法は？', '各取引日の終値を開幕直前の取引日の終値で割り、1を引いて百分率で表しました。配当は含みません。'],
    ],
    appT: '株価が急変した理由を一行で確認', appNote: 'アプリで保有銘柄の通知を受け取れます。',
    why: t => `${t}の株価が動いた理由`, earnings: 'エヌビディアの決算',
  },
};
