import history from '@/data/splitHistory.json';
import { addDaysYmd, type Loc } from '@/lib/earningsWeek';
import { etDateOf, etMinutesOf, isNonTradingDay, sessionCloseMinutes } from '@/lib/marketCalendar';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { ratioText } from './stockSplits';
import { yearReturns } from './yearReturns';

export const priceDatePath = (l: Loc) => `/${l}/stock-price-on-date`;
// 순위표(yearReturns)에는 ETF 가 없다. 많이 찾는 ETF 를 따로 더한다(2026-12-28 일봉 존재 확인).
const ETFS = 'SPY QQQ VOO VTI IVV DIA IWM SCHD VYM VIG VXUS VT VUG VTV VGT TQQQ SQQQ SOXL SOXX SMH GLD SLV TLT BND AGG JEPI JEPQ ARKK XLK XLF XLE XLV XLY XLP XLU XLI XLB XLRE XLC QQQM SPYM EEM EFA HYG LQD IBIT USO VNQ RSP SPYG SCHB SCHX SCHG'.split(' ');
export const PRICE_TICKERS = [...new Set([...yearReturns().ranks.map(({ t }) => canonicalShareClass(t)), ...ETFS])].sort();

// 공용 휴장표 이전의 미국 주식시장 휴장일. 거래일의 누락 봉을 휴장으로 오인하지 않는다.
const pastHolidays = new Set([
  '2021-12-24',
  '2022-01-17', '2022-02-21', '2022-04-15', '2022-05-30', '2022-06-20', '2022-07-04', '2022-09-05', '2022-11-24', '2022-12-26',
  '2023-01-02', '2023-01-16', '2023-02-20', '2023-04-07', '2023-05-29', '2023-06-19', '2023-07-04', '2023-09-04', '2023-11-23', '2023-12-25',
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27', '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
]);
const closed = (day: string) => isNonTradingDay(day) || pastHolidays.has(day);

export function priceDateBounds(now: number) {
  const today = etDateOf(now);
  const from = new Date(today);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const max = etMinutesOf(now) < sessionCloseMinutes(today) ? addDaysYmd(today, -1) : today;
  return { min: from.toISOString().slice(0, 10), max, today };
}

export type PriceQuery = { t: string; d: string };
export type InputError = 'badTicker' | 'badDate' | 'tooEarly' | 'tooLate';
export function validatePriceDate(symbol: unknown, day: unknown, now: number): PriceQuery | InputError {
  if (typeof symbol !== 'string' || !/^[a-zA-Z.-]+$/.test(symbol.trim())) return 'badTicker';
  const t = canonicalShareClass(symbol);
  if (!PRICE_TICKERS.includes(t)) return 'badTicker';
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000') ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return 'badDate';
  const { min, max } = priceDateBounds(now);
  if (day < min) return 'tooEarly';
  if (day > max) return 'tooLate';
  return { t, d: day };
}

export function priceWindow(d: string, now: number) {
  const { min, max, today } = priceDateBounds(now);
  const from = addDaysYmd(d, -10), to = addDaysYmd(d, 10);
  const holiday = closed(d);
  const dates = [d];
  if (holiday) {
    let prev = addDaysYmd(d, -1), next = addDaysYmd(d, 1);
    while (closed(prev)) prev = addDaysYmd(prev, -1);
    while (closed(next)) next = addDaysYmd(next, 1);
    dates[0] = prev;
    if (next <= max) dates.push(next);
  }
  return { holiday, dates, today, from: from < min ? min : from, to: to > max ? max : to };
}

export type DailyBar = { t: number; o: number; h: number; l: number; c: number; v: number };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export function laterSplits(t: string, date: string, today: string, close: number) {
  const rows = (history.rows as Record<string, { date: string; ratio: string; y?: number }[]>)[t];
  const later = rows?.filter(r => r.date > date && r.date <= today).reverse();
  if (!later?.length || !positive(close)) return null;
  let price = close;
  for (const r of later) {
    const [a, b] = r.ratio.split(':').map(Number);
    if (r.y || !positive(a) || !positive(b)) return null;
    price = price * b / a;
  }
  return positive(price) ? { ratios: later.map(r => r.ratio), price } : null;
}

export function priceRows(t: string, window: ReturnType<typeof priceWindow>, bars: DailyBar[]) {
  return window.dates.map(date => {
    // 일봉 시각은 거래일의 UTC 자정이다. ET로 옮기면 전날이 된다.
    const matches = bars.filter(b => b?.t === Date.parse(date));
    const b = matches[0];
    if (date < window.from || date > window.to || matches.length !== 1 || !b ||
        ![b.o, b.h, b.l, b.c, b.v].every(positive) || b.h < b.l) return { date, quote: null };
    return { date, quote: {
      open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, average: b.h / 2 + b.l / 2,
      split: laterSplits(t, date, window.today, b.c),
    } };
  });
}

export const priceUsd = (n: number) => n.toLocaleString('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8,
});

/** 분할 이력을 가진 종목이고 그날 뒤 분할이 하나도 없다 */
export const noLaterSplit = (t: string, date: string, today: string) => {
  const rows = (history.rows as Record<string, { date: string }[]>)[t];
  return !!rows && !rows.some(r => r.date > date && r.date <= today);
};

/** 분할 환산값은 셈으로 나온 값이라 소수 넷째 자리까지만 쓴다 */
const convertedUsd = (n: number) => priceUsd(Math.round(n * 1e4) / 1e4);

export function splitNote(split: ReturnType<typeof laterSplits>, l: Loc, none = false) {
  if (!split) return none ? PRICE_COPY[l].noSplit : PRICE_COPY[l].unadjusted;
  const ratios = split.ratios.map(r => l === 'ko' ? r.replace(':', '대') : ratioText(r, l)).join(l === 'ja' ? '、' : ', ');
  return PRICE_COPY[l].converted(ratios, convertedUsd(split.price));
}

type Copy = Record<InputError | 'retry' | 'limited' | 'missing', string> & {
  title: string; h1: string; desc: string; ticker: string; date: string; submit: string; holiday: string;
  close: string; open: string; high: string; low: string; volume: string; average: string;
  raw: string; unadjusted: string; noSplit: string; appT: string; converted: (ratios: string, price: string) => string;
  faq: [string, string][]; how: string; method: string;
};
export const PRICE_COPY: Record<Loc, Copy> = {
  en: {
    title: 'Historical Stock Price Lookup by Date | US Stocks', h1: 'US stock prices by date',
    desc: 'Look up a US stock’s closing price, open, high, low, volume and high-low average for any trading day in the past five years. Free, no sign-up.',
    ticker: 'Ticker', date: 'Date (ET)', submit: 'Look up price',
    badTicker: 'Enter a ticker from the list.', badDate: 'Enter a valid date in YYYY-MM-DD format.',
    tooEarly: 'This page covers only the past five years.', tooLate: 'Choose a past date or wait until today’s regular session closes.',
    retry: 'Prices are temporarily unavailable. Please try again shortly.', limited: 'Too many requests. Please try again in a minute.',
    missing: 'No data', holiday: 'The market was closed on this date.',
    close: 'Close', open: 'Open', high: 'High', low: 'Low', volume: 'Volume (shares)', average: 'High-low average',
    raw: 'Prices are in US dollars as traded that day, before any later splits.',
    unadjusted: 'The close is unadjusted. Check separately for any later splits.', noSplit: 'No stock split since this date.', appT: 'See why your stocks moved, in one line',
    converted: (r, p) => `Adjusted for later splits (${r}), that close equals ${p} per share today.`,
    faq: [
      ['What if the market was closed?', 'We show the trading day before and the one after. If the next session has not closed yet, only the day before appears.'],
      ['Why does the price differ from a chart?', 'Many charts adjust past prices for stock splits. Here you see what one share traded for that day.'],
      ['What is the high-low average for estate or gift valuation?', 'It is the sum of the day’s high and low divided by two. We do not provide tax advice.'],
    ],
    how: 'About these prices', method: `Prices are from regular-session daily records and leave out after-hours trades. The page covers ${PRICE_TICKERS.length} widely followed US stocks and ETFs. It is run by SIGNUM HQ, which makes a US stock app.`,
  },
  ko: {
    title: '날짜별 미국 주식 종가 조회 | 과거 5년', h1: '날짜별 미국 주식 종가 조회',
    desc: '최근 5년간 미국 주식의 시가·고가·저가·종가·거래량과 고가·저가 평균을 날짜별로 확인합니다. 가입 없이 무료로 이용할 수 있습니다.',
    ticker: '종목 코드', date: '날짜(미국 동부)', submit: '종가 조회',
    badTicker: '목록에 있는 종목 코드를 입력해 주십시오.', badDate: '유효한 날짜를 YYYY-MM-DD 형식으로 입력해 주십시오.',
    tooEarly: '이 화면에서는 최근 5년만 조회할 수 있습니다.', tooLate: '오늘 종가는 미국 정규장 마감 후부터 조회할 수 있습니다. 미래 날짜는 조회할 수 없습니다.',
    retry: '지금은 시세를 불러올 수 없습니다. 잠시 뒤 다시 시도해 주십시오.', limited: '조회 횟수를 초과했습니다. 1분 뒤 다시 시도해 주십시오.',
    missing: '자료 없음', holiday: '선택한 날짜는 휴장일입니다.',
    close: '종가', open: '시가', high: '고가', low: '저가', volume: '거래량(주)', average: '고가·저가 평균',
    raw: '그날 실제로 거래된 미국 달러 가격입니다. 이후 액면분할은 반영하지 않았습니다.',
    unadjusted: '조정 전 종가입니다. 이후 분할 여부는 별도로 확인해 주십시오.', noSplit: '이날 이후 액면분할은 없었습니다.', appT: '내 종목이 왜 움직였는지 한 줄로 보기',
    converted: (r, p) => `이후 액면분할(${r})을 반영하면 지금 기준으로 1주당 ${p}입니다.`,
    faq: [
      ['휴장일을 선택하면 어떻게 됩니까?', '바로 앞과 바로 뒤 거래일을 함께 표시합니다. 다음 정규장이 끝나기 전에는 앞 거래일만 표시합니다.'],
      ['분할 전 가격이 지금 차트와 다른 이유는 무엇입니까?', '차트는 과거 주가에 액면분할을 반영하기도 합니다. 여기서는 당시 1주가 실제로 거래된 가격을 표시합니다.'],
      ['상속·증여 평가에서 말하는 고가·저가 평균은 무엇입니까?', '그날의 고가와 저가를 더해 2로 나눈 값입니다. 세금 조언은 제공하지 않습니다.'],
    ],
    how: '가격 자료 안내', method: `정규장 하루 기록이며 시간외 거래는 넣지 않았습니다. 많이 찾는 미국 주식과 ETF ${PRICE_TICKERS.length}개를 조회할 수 있습니다. 미국 주식 앱을 만드는 SIGNUM HQ가 운영합니다.`,
  },
  ja: {
    title: '米国株の過去の終値を日付で検索｜過去5年分', h1: '米国株の終値を日付で検索',
    desc: '過去5年分の米国株の始値・高値・安値・終値・出来高と高値・安値の平均を日付で検索できます。登録不要で無料です。',
    ticker: '銘柄コード', date: '日付（米国東部時間）', submit: '終値を検索',
    badTicker: '一覧にある銘柄コードを入力してください。', badDate: '正しい日付をYYYY-MM-DD形式で入力してください。',
    tooEarly: 'このページで検索できるのは過去5年分です。', tooLate: '本日の終値は通常取引の終了後に確認できます。未来の日付は選べません。',
    retry: '現在、株価を取得できません。しばらくしてから再度お試しください。', limited: '検索回数の上限に達しました。1分後に再度お試しください。',
    missing: 'データなし', holiday: '指定した日は休場日です。',
    close: '終値', open: '始値', high: '高値', low: '安値', volume: '出来高（株）', average: '高値と安値の平均',
    raw: '当日に実際に取引された米ドル建ての株価です。その後の株式分割は反映していません。',
    unadjusted: '分割調整前の終値です。その後の分割の有無は別途ご確認ください。', noSplit: 'この日以降、株式分割はありません。', appT: '保有銘柄が動いた理由を一行で見る',
    converted: (r, p) => `その後の株式分割（${r}）を反映すると、当時の終値は現在の株数で1株あたり${p}です。`,
    faq: [
      ['休場日を指定するとどうなりますか？', '前後の取引日を表示します。次の取引が終わるまでは直前の取引日のみを表示します。'],
      ['現在のチャートと株価が違うのはなぜですか？', 'チャートでは株式分割に合わせて過去の株価を調整することがあります。ここでは当時の1株の取引価格を表示します。'],
      ['相続・贈与の評価でいう高値と安値の平均とは何ですか？', 'その日の高値と安値を足して2で割った値です。税務上の助言は行っていません。'],
    ],
    how: '株価データについて', method: `通常取引の1日ごとの記録で、時間外取引は含みません。よく見られている米国株とETFの${PRICE_TICKERS.length}銘柄を検索できます。米国株アプリを開発するSIGNUM HQが運営しています。`,
  },
};
