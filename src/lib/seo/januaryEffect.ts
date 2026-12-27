import { etDateOf, etLastClosedSessionDate, isNonTradingDay, isUsMarketHoliday, prevTradingDate } from '@/lib/marketCalendar';
import { dateText, type MhLoc } from './marketHours';
import { EARLY_YEAR, signed } from './santaRally';

// 전년 12월 말 대비 1월 말 지수 종가 등락률(%), 배당 제외. 중간값도 표시 직전에 반올림한다.
export const FIRST_YEAR = 1951;
export const JANUARY_RETURNS: readonly number[] = [
  6.02056, 1.55658, -0.71509, 5.11891, 1.80656, -3.64996, -4.17827, 4.27607, 0.43471, -7.14643,
  6.31561, -3.78757, 4.91283, 2.69262, 3.31563, 0.48685, 7.81775, -4.38479, -0.81841, -7.64719,
  4.04774, 1.81213, -1.71114, -1.00462, 12.28122, 11.83058, -5.05304, -6.15142, 3.97461, 5.76246,
  -4.57424, -1.75439, 3.31343, -0.9216, 7.40851, 0.23665, 13.17669, 4.04323, 7.11148, -6.88172,
  4.15177, -1.99238, 0.7046, 3.25007, 2.42777, 3.26174, 6.1317, 1.01502, 4.10094, -5.09035,
  3.46366, -1.55738, -2.74147, 1.72764, -2.52905, 2.54668, 1.4059, -6.11634, -8.56573, -3.69742,
  2.26456, 4.35831, 5.04281, -3.55829, -3.10408, -5.07353, 1.78844, 5.61787, 7.86844, -0.16281,
  -1.11367, -5.25852, 6.17529, 1.58957, 2.70163, 1.3663,
];
export const RUSSELL_RETURNS: readonly number[] = [
  4.00266, 4.3971, -8.93589, 9.05446, 8.01306, 3.208, 3.06663, -1.40198, -0.18673, 1.88633,
  -1.59489, 1.24657, -1.68796, 5.13102, -1.10542, -2.8505, 4.28257, -4.22825, 8.90943, 1.60984,
  -6.88355, -11.19632, -3.73368, -0.30626, 7.00481, 6.20946, -2.8153, -3.26305, -8.84857, 0.34558,
  2.57048, 11.18675, -3.26107, 5.00187, -9.65836, 9.69141, -3.93326, 2.57964, 5.31164,
];
const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const lastYear = FIRST_YEAR + JANUARY_RETURNS.length - 1;
function comparison(small: readonly number[]) {
  const large = JANUARY_RETURNS.slice(-small.length);
  return { start: lastYear - small.length + 1, n: small.length, wins: small.filter((v, i) => v > large[i]).length, small: mean(small), large: mean(large) };
}

export function januaryStats() {
  const sorted = [...JANUARY_RETURNS].sort((a, b) => a - b), n = sorted.length;
  const avg = mean(sorted), median = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
  // 2~11월은 1951~2026년, 아직 끝나지 않은 12월은 1951~2025년.
  const months = [avg, -0.05, 0.97, 1.51, 0.38, 0.26, 1.29, 0.03, -0.70, 0.88, 1.82, 1.37];
  return { n, up: sorted.filter(v => v > 0).length, avg, median, months, rank: 1 + months.filter(v => v > avg).length,
    all: comparison(RUSSELL_RETURNS), recent: comparison(RUSSELL_RETURNS.slice(-20)) };
}

export function januarySeason(now: number) {
  const today = etDateOf(now), year = Number(today.slice(0, 4)) + Number(today.slice(5, 7) === '12');
  const dates = Array.from({ length: 31 }, (_, i) => `${year}-01-${String(i + 1).padStart(2, '0')}`);
  const days = dates.filter(d => !isNonTradingDay(d));
  return { year, base: prevTradingDate(dates[0]), days, last: days[days.length - 1], holidays: dates.filter(isUsMarketHoliday) };
}
export type JanuarySeason = ReturnType<typeof januarySeason>;
export type History = { dates: string[]; closes: number[] } | null;

export function closeAt(hist: History, day: string) {
  if (!hist || hist.dates.length !== hist.closes.length) return null;
  const close = hist.closes[hist.dates.indexOf(day)];
  return Number.isFinite(close) && close > 0 ? close : null;
}

export type JanuaryScore = { state: 'before' | 'pending' } | { state: 'running' | 'done'; date: string; pct: number; iwm: number | null };
export function januaryScore(s: JanuarySeason, spy: History, now: number, iwm: History = null): JanuaryScore {
  const closed = etLastClosedSessionDate(now);
  if (closed < s.days[0]) return { state: 'before' };
  const done = closed >= s.last;
  const date = done ? s.last : s.days.filter(d => d <= closed && closeAt(spy, d)).pop();
  const base = closeAt(spy, s.base), end = date && closeAt(spy, date);
  if (!date || !base || !end) return { state: 'pending' };
  const from = closeAt(iwm, s.base), to = closeAt(iwm, date);
  return { state: done ? 'done' : 'running', date, pct: (end / base - 1) * 100, iwm: from && to ? (to / from - 1) * 100 : null };
}

const { all: a, recent: r, n, up, rank, months } = januaryStats();
const { up: pos, down: neg } = EARLY_YEAR.jan;
const period = `${FIRST_YEAR}–${lastYear}`, barometer = `${FIRST_YEAR}–${FIRST_YEAR + pos.n + neg.n - 1}`;
type Copy = {
  link: string; title: (year: number) => string; h1: (year: number) => string; question: string; answer: string;
  before: (first: string) => string; pending: string; running: string; done: string; range: (base: string, date: string, iwm: boolean) => string;
  stats: string; rows: [string, string, string, string]; count: string; rank: string; chart: string; up: string; down: string; note: string;
  recent: string; year: string; months: string; period: string; faqT: string;
  faq: (year: number, first: string, holidays: string) => [string, string][];
  appT: string; app: string; appNote: string; more: string; santa: string; hours: string; disc: string; og: string;
};

export const JANUARY_COPY: Record<MhLoc, Copy> = {
  en: {
    link: 'Does the January effect still work?', title: y => `January Effect ${y}: Does It Still Work? S&P 500 and Small Caps by Year`,
    h1: y => `January effect ${y}`, question: 'Do small caps still beat large caps in January?',
    answer: `Small caps beat large caps in ${a.wins} of ${a.n} Januaries from ${a.start} to ${lastYear}, including ${r.wins} of the last ${r.n}.`,
    before: first => `January returns for the ETFs will appear after the first close on ${first}.`,
    pending: 'Waiting for confirmed closing prices.', running: 'January so far', done: 'Full January return',
    range: (b, d, iwm) => `SPY tracks the S&P 500${iwm ? ' and IWM tracks the Russell 2000' : ''}. Returns run from the ${b} close to the ${d} close (US dates).`,
    stats: `S&P 500 in January, ${period}`, rows: ['Up Januaries', 'Average return', 'Median return', 'Rank by average return'],
    count: `${up} of ${n}`, rank: `${rank} of ${months.length}`, chart: 'January returns by year', up: 'Up', down: 'Down',
    note: 'We compare the last index close in December with the last close in January. Returns exclude dividends.',
    recent: 'Last 10 Januaries', year: 'Year', months: 'Average S&P 500 return by month',
    period: `January through November cover ${period}. December covers ${FIRST_YEAR}–${lastYear - 1}.`,
    faqT: 'Common questions', faq: (y, first, holidays) => [
      ['What is the January effect?', 'It originally referred to small stocks gaining more than large stocks in January. We compare the Russell 2000 with the S&P 500.'],
      ['Why might it happen?', 'Selling to realize tax losses can ease after December. Investors may also put new money to work in January. Neither explanation is proven.'],
      ['Does the January effect still work?', `Small caps led in just ${r.wins} of the last ${r.n} Januaries. From ${a.start} to ${lastYear}, the Russell 2000 averaged ${signed(a.small)} versus ${signed(a.large)} for the S&P 500. From ${r.start} to ${lastYear}, the averages were ${signed(r.small)} and ${signed(r.large)}, respectively.`],
      ['What is the January barometer?', `It says January points to the direction of the year. In ${barometer}, the S&P 500 rose over the remaining 11 months after ${pos.rose} of ${pos.n} up Januaries (average ${signed(pos.avg, 1)}) and ${neg.rose} of ${neg.n} down Januaries (average ${signed(neg.avg, 1)}).`],
      [`When does the US stock market open in January ${y}?`, `The first trading day is ${first}. ${holidays ? `US markets are closed on ${holidays}.` : 'The holiday calendar is pending.'}`],
    ],
    appT: 'See why your stocks moved', app: 'Get the free app', appNote: 'Read the closing report on iPhone or Android.',
    more: 'More', santa: 'Santa Claus rally', hours: 'US market hours and holidays', disc: 'For information only. Past returns do not guarantee future results.',
    og: 'Januaries when small caps beat large caps',
  },
  ko: {
    link: '1월 효과는 지금도 있을까?', title: y => `1월 효과 ${y} — 주식은 1월에 정말 오를까? (${FIRST_YEAR}년부터 기록)`,
    h1: y => `1월 효과 ${y}`, question: '1월 효과는 지금도 있을까?',
    answer: `${a.start}~${lastYear}년 1월에 소형주가 대형주를 앞선 건 ${a.n}번 중 ${a.wins}번이었습니다. 최근 ${r.n}년에는 ${r.wins}번이었습니다.`,
    before: first => `미국 날짜로 첫 거래일인 ${first} 종가가 나오면 ETF의 1월 성적을 보여드립니다.`,
    pending: '종가가 확인되면 1월 성적이 표시됩니다.', running: '1월 현재까지', done: '1월 최종 성적',
    range: (b, d, iwm) => `SPY는 S&P 500${iwm ? ', IWM은 러셀 2000을' : '을'} 따라가는 ETF입니다. 미국 날짜로 ${b} 종가부터 ${d} 종가까지의 등락률입니다.`,
    stats: `S&P 500의 1월 성적 (${period}년)`, rows: ['1월에 오른 횟수', '평균 등락률', '중간값', '월별 평균 등락률 순위'],
    count: `${n}번 중 ${up}번`, rank: `${months.length}개월 중 ${rank}위`, chart: '연도별 S&P 500 1월 등락률', up: '상승', down: '하락',
    note: '전년 12월 마지막 거래일과 1월 마지막 거래일의 지수 종가를 비교했습니다. 배당은 제외했습니다.',
    recent: '최근 10년의 1월 등락률', year: '연도', months: 'S&P 500 월별 평균 등락률',
    period: `1~11월은 ${FIRST_YEAR}~${lastYear}년, 12월은 ${FIRST_YEAR}~${lastYear - 1}년 기준입니다.`,
    faqT: '자주 묻는 질문', faq: (y, first, holidays) => [
      ['1월 효과란 무엇인가요?', '원래는 1월에 소형주가 대형주보다 더 많이 오르는 현상을 뜻합니다. 여기서는 소형주 지수인 러셀 2000과 대형주 지수인 S&P 500을 비교했습니다.'],
      ['왜 생긴다고 하나요?', '연말에는 세금을 줄이려고 손실이 난 주식을 파는 사람이 많다고 합니다. 해가 바뀌면 이런 매도가 줄고 새 자금이 들어온다는 설명입니다. 원인이 확실히 밝혀지지는 않았습니다.'],
      ['지금도 1월에는 소형주가 더 강한가요?', `최근 ${r.n}년 동안 소형주가 앞선 해는 ${r.wins}번입니다. ${a.start}~${lastYear}년 1월 평균은 러셀 2000이 ${signed(a.small)}, S&P 500이 ${signed(a.large)}였습니다. ${r.start}~${lastYear}년에는 각각 ${signed(r.small)}, ${signed(r.large)}로 순서가 바뀌었습니다.`],
      ['1월 지표란 무엇인가요?', `1월 주가로 한 해의 방향을 가늠한다는 말입니다. ${barometer}년에 S&P 500이 1월에 오른 ${pos.n}번 중 ${pos.rose}번은 남은 11개월에도 올랐고, 11개월 평균 등락률은 ${signed(pos.avg, 1)}였습니다. 1월에 내린 ${neg.n}번 중에도 ${neg.rose}번은 이후 올랐고 평균은 ${signed(neg.avg, 1)}였습니다.`],
      [`${y}년 1월 미국 증시 휴장일과 첫 거래일은 언제인가요?`, `미국 날짜로 첫 거래일은 ${first}입니다. ${holidays ? `휴장일은 ${holidays}입니다.` : '휴장 일정은 아직 확인되지 않았습니다.'}`],
    ],
    appT: '내 종목이 왜 움직였는지 앱에서 보기', app: '무료 앱 받기', appNote: '아이폰과 안드로이드에서 마감 리포트를 읽어보세요.',
    more: '함께 보기', santa: '산타랠리 기간과 성적', hours: '미국 증시 휴장일과 장 시간', disc: '정보 제공 목적입니다. 과거 성적이 미래 수익을 보장하지 않습니다.',
    og: '1월에 소형주가 대형주를 앞선 횟수',
  },
  ja: {
    link: '米国株の1月効果は今もある？', title: y => `米国株の1月効果（アノマリー）${y} — ${FIRST_YEAR}年からの実績`,
    h1: y => `米国株の1月効果 ${y}`, question: '1月効果は今もある？',
    answer: `1月に小型株が大型株を上回ったのは、${a.start}〜${lastYear}年で${a.n}回中${a.wins}回、直近${r.n}年では${r.wins}回です。`,
    before: first => `年明け最初の取引日（米国の日付で${first}）の終値が確定すると、ETFの1月の騰落率を表示します。`,
    pending: '終値の確定を待っています。', running: '1月の騰落率（途中経過）', done: '1月の騰落率（確定）',
    range: (b, d, iwm) => `SPYはS&P 500${iwm ? '、IWMはラッセル2000' : ''}に連動するETFです。米国の日付で${b}の終値から${d}の終値までの騰落率です。`,
    stats: `S&P 500の1月の実績（${period}年）`, rows: ['上昇した回数', '平均騰落率', '中央値', '平均騰落率の月別順位'],
    count: `${n}回中${up}回`, rank: `${months.length}か月中${rank}位`, chart: 'S&P 500の年別騰落率（1月）', up: '上昇', down: '下落',
    note: '前年12月と1月の最終取引日の指数終値を比較しました。配当は含みません。',
    recent: '直近10年の1月の騰落率', year: '年', months: 'S&P 500の月別平均騰落率',
    period: `1〜11月は${FIRST_YEAR}〜${lastYear}年、12月は${FIRST_YEAR}〜${lastYear - 1}年が対象です。`,
    faqT: 'よくある質問', faq: (y, first, holidays) => [
      ['1月効果とは？', 'もともとは、1月に小型株が大型株よりも値上がりしやすいというアノマリーです。ここでは小型株のラッセル2000と大型株のS&P 500を比べます。'],
      ['なぜ起こるといわれるのですか？', '節税のために損失を確定する売りが年末で一巡することや、年明けに新たな資金が入ることが挙げられます。はっきりした原因は分かっていません。'],
      ['今も1月は小型株が強いのですか？', `直近${r.n}年で小型株が上回ったのは${r.wins}回です。${a.start}〜${lastYear}年の1月の平均騰落率はラッセル2000が${signed(a.small)}、S&P 500が${signed(a.large)}でした。${r.start}〜${lastYear}年はそれぞれ${signed(r.small)}、${signed(r.large)}と逆転しました。`],
      ['1月バロメーターとは？', `1月の値動きで年間の方向を占う考え方です。${barometer}年にS&P 500が1月に上昇した${pos.n}回のうち、残り11か月も上昇したのは${pos.rose}回で、11か月の平均騰落率は${signed(pos.avg, 1)}でした。1月に下落した${neg.n}回でも、その後${neg.rose}回は上昇し、平均は${signed(neg.avg, 1)}でした。`],
      [`${y}年1月の米国株の休場日と最初の取引日はいつですか？`, `米国の日付で最初の取引日は${first}です。${holidays ? `休場日は${holidays}です。` : '休場日はまだ確認できていません。'}`],
    ],
    appT: '保有銘柄が動いた理由をアプリで確認', app: '無料アプリを入手', appNote: 'iPhoneとAndroidで引け後のレポートを読めます。',
    more: 'あわせて見る', santa: 'サンタクロースラリーの期間と実績', hours: '米国株の休場日と取引時間', disc: '情報提供を目的としています。過去の実績は将来の成果を保証するものではありません。',
    og: '1月に小型株が大型株を上回った回数',
  },
};

export function januaryFaq(l: MhLoc, s: JanuarySeason) {
  const holidays = s.holidays.map(d => dateText(d, l)).join({ en: ' and ', ko: ', ', ja: 'と' }[l]);
  return JANUARY_COPY[l].faq(s.year, dateText(s.days[0], l), holidays);
}
