// /[locale]/santa-rally — 「산타랠리 기간·확률·올해 성적」 한 장. 공개·색인 대상. (2026-12-24)
// 올해 성적은 이미 저장된 SPY 확정 종가(getCloseHistory)로만 낸다 — 공급사 호출 0.
import type { Metadata } from 'next';
import { CES_COPY } from '@/lib/seo/ces';
import { JANUARY_COPY } from '@/lib/seo/januaryEffect';
import { publicBase } from '@/lib/net/publicBase';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { SP_COPY } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { getCloseHistory } from '@/services/intrinioClient';
import { MH_LOCALES, dateText, mhLoc, type MhLoc } from '@/lib/seo/marketHours';
import { EARLY_YEAR, fifthTradingDay, SANTA_FIRST_YEAR, SANTA_NEXT_YEAR, SANTA_RETURNS, santaScore, santaSeason, santaStats, signed, YEAR_EDGE, type SantaScore, type SantaSeason } from '@/lib/seo/santaRally';
import { macroLink } from '@/lib/seo/macroDates2027';

export const dynamic = 'force-dynamic';

type Stat = ReturnType<typeof santaStats>;
type Scored = Extract<SantaScore, { pct: number }>;
const { five: F5, jan: JB } = EARLY_YEAR;
const UI: Record<MhLoc, {
  title: (y: number) => string; h1: (y: number) => string; desc: (y: number, s: Stat) => string; kicker: string;
  scored: (y: number, r: Scored, day: string) => [string, string];   // 올해 성적이 나온 뒤의 검색 제목·설명 앞 문장(기준일을 함께 적는다)
  answer: (s: SantaSeason, r: SantaScore, d: (x: string) => string) => [string, string];
  statT: string; stats: (s: Stat) => [string, string][]; streak: (n: number) => string;
  chartT: string; up: string; down: string; chartNote: string; recentT: string;
  faqT: string; faq: (s: SantaSeason, d: (x: string) => string) => [string, string][];
  appT: string; app: string; appNote: string; more: string; hours: string; why: string; disc: string;
}> = {
  en: {
    title: (y) => `Santa Claus Rally ${y}: Dates, Odds and This Year's Score`, h1: (y) => `Santa Claus rally ${y}`,
    desc: (y, s) => `When the ${y} Santa Claus rally starts and ends, how the S&P 500 is doing so far, and what happened in all ${s.n} windows since 1950.`, kicker: 'Santa Claus rally',
    scored: (y, r, day) => r.state === 'done' ? [`Santa Claus Rally ${y} Result: ${signed(r.pct)}, Dates and Odds`, `The S&P 500 (SPY) finished the window ${signed(r.pct)}.`]
      : [`Santa Claus Rally ${y}: ${signed(r.pct)} Through ${day}, Dates and Odds`, `S&P 500 (SPY) is ${signed(r.pct)} through ${day}, day ${r.count} of 7.`],
    answer: (s, r, d) => r.state === 'running' ? [`${signed(r.pct)} after ${r.count} of 7 trading days`, `S&P 500 (SPY) from the ${d(s.base)} close to the ${d(r.date)} close. The window ends ${d(s.days[6])}.`]
      : r.state === 'done' ? [`${signed(r.pct)} for the full window`, `S&P 500 (SPY) from the ${d(s.base)} close to the ${d(r.date)} close.`]
      : [`${d(s.days[0])} to ${d(s.days[6])}`, r.state === 'before' ? `The starting point is the ${d(s.base)} close. The score appears here after the first closing price.` : 'The latest closing price is not in yet.'],
    statT: 'How often it happens', stats: (s) => [['Windows that rose', `${s.up} of ${s.n}`], ['Average change', signed(s.avg)]], streak: (n) => `The last ${n} all fell. That had not happened since at least 1950.`,
    chartT: 'Every window since 1950', up: 'Rose', down: 'Fell', chartNote: 'Calculated from S&P 500 closing prices, without dividends. Labels show the year the window started.', recentT: 'Last 10 windows',
    faqT: 'Common questions', faq: (s, d) => [
      ['What is the Santa Claus rally?', "The last 5 trading days of December plus the first 2 of January. The Stock Trader's Almanac made this definition popular."],
      ['When does it start and end this season?', `It runs from ${d(s.days[0])} through ${d(s.days[6])}.`],
      ['Is a failed rally a bad sign for the year?', `Not a reliable one. After ${SANTA_NEXT_YEAR.afterDown.n} falling windows, the following year still rose ${SANTA_NEXT_YEAR.afterDown.up} times, and the average of all ${SANTA_NEXT_YEAR.afterDown.n} was +${SANTA_NEXT_YEAR.afterDown.avg}%. After rising windows the average was +${SANTA_NEXT_YEAR.afterUp.avg}%.`],
      ['Do stocks usually rise on the last trading day of the year?', `They used to, but not lately. From 1950 to 2025 the S&P 500 rose on ${YEAR_EDGE.last.up} of ${YEAR_EDGE.last.n} final trading days: ${YEAR_EDGE.last.early.up} of ${YEAR_EDGE.last.early.n} through 2005, but only ${YEAR_EDGE.last.late.up} of ${YEAR_EDGE.last.late.n} since. It fell every year from 2021 to 2025. This season's final trading day is ${d(s.days[4])}.`],
      ['What about the first trading day of the new year?', `About a coin flip. The S&P 500 rose on ${YEAR_EDGE.first.up} of ${YEAR_EDGE.first.n} first trading days from 1951 to 2026, with an average change of +${YEAR_EDGE.first.avg}%. US markets are closed on January 1, and trading resumes on ${d(s.days[5])}.`],
      ['Do the first five days of January predict the year?', `Somewhat, with many misses. From 1951 to 2025, when the S&P 500 was up after five trading days, the rest of the year rose ${F5.up.rose} of ${F5.up.n} times, with an average change of +${F5.up.avg}%. When it was down, the rest of the year rose ${F5.down.rose} of ${F5.down.n} times, with an average change of +${F5.down.avg}%. The fifth trading day this time is ${d(fifthTradingDay(s))}.`],
      ['What is the January barometer?', `The idea that January sets the direction for the year. From 1951 to 2025, after an up January, the S&P 500 rose over the remaining 11 months ${JB.up.rose} of ${JB.up.n} times. After a down January, it still rose ${JB.down.rose} of ${JB.down.n} times, so a weak January alone does not mean a down year.`],
      ['Why does it happen?', 'Common explanations are the end of tax-loss selling, thin holiday trading and year-end optimism. None of them is proven.'],
    ],
    appT: 'See why your stocks moved', app: 'Get the free app', appNote: 'iPhone and Android. A closing report after each session.', more: 'More', hours: 'Market hours and holidays', why: 'Why the market moved', disc: 'Information only. Not investment advice. Past patterns may not repeat.',
  },
  ko: {
    title: (y) => `산타랠리 ${y} 기간·확률과 올해 성적 (1950년부터 기록)`, h1: (y) => `산타랠리 ${y}`,
    desc: (y, s) => `${y}년 산타랠리가 언제 시작해 언제 끝나는지, 올해 S&P 500 성적은 어떤지, 1950년부터 ${s.n}번의 기록으로 봅니다.`, kicker: '산타랠리',
    scored: (y, r, day) => r.state === 'done' ? [`산타랠리 ${y} 성적 ${signed(r.pct)}, 기간과 확률`, `올해 산타랠리 기간의 S&P 500(SPY) 성적은 ${signed(r.pct)}입니다.`]
      : [`산타랠리 ${y} 성적 ${signed(r.pct)} (${day} 기준), 기간과 확률`, `S&P 500(SPY)은 ${day}까지 ${signed(r.pct)}, 7거래일 중 ${r.count}일째입니다.`],
    answer: (s, r, d) => r.state === 'running' ? [`7거래일 중 ${r.count}일째, ${signed(r.pct)}`, `S&P 500(SPY) ${d(s.base)} 종가에서 ${d(r.date)} 종가까지입니다. 기간은 ${d(s.days[6])}에 끝납니다.`]
      : r.state === 'done' ? [`올해 산타랠리 성적은 ${signed(r.pct)}`, `S&P 500(SPY) ${d(s.base)} 종가에서 ${d(r.date)} 종가까지입니다.`]
      : [`${d(s.days[0])} ~ ${d(s.days[6])}`, r.state === 'before' ? `${d(s.base)} 종가가 출발점입니다. 첫 종가가 나오면 올해 성적이 여기에 표시됩니다. 날짜는 미국 기준입니다.` : '최근 종가가 아직 들어오지 않았습니다.'],
    statT: '얼마나 자주 왔나', stats: (s) => [['오른 횟수', `${s.n}번 중 ${s.up}번`], ['평균 등락률', signed(s.avg)]], streak: (n) => `최근 ${n}번은 모두 내렸습니다. 1950년 이후 처음 있는 일입니다.`,
    chartT: '1950년부터 전체 기록', up: '상승', down: '하락', chartNote: 'S&P 500 종가로 직접 계산했고 배당은 뺐습니다. 연도는 시작한 해입니다.', recentT: '최근 10번',
    faqT: '자주 묻는 질문', faq: (s, d) => [
      ['산타랠리 뜻이 뭔가요?', '12월 마지막 5거래일과 1월 첫 2거래일, 이 7거래일 동안 주가가 오르는 경향을 말합니다. 미국의 주식 연감 Stock Trader’s Almanac이 널리 알린 정의입니다.'],
      ['올해 산타랠리 기간은 언제인가요?', `미국 날짜로 ${d(s.days[0])}부터 ${d(s.days[6])}까지입니다.`],
      ['산타랠리가 안 오면 다음 해는 나쁜가요?', `꼭 그렇지는 않습니다. 산타랠리가 하락으로 끝난 ${SANTA_NEXT_YEAR.afterDown.n}번 가운데 ${SANTA_NEXT_YEAR.afterDown.up}번은 이어진 한 해에 올랐고, 전체 평균은 +${SANTA_NEXT_YEAR.afterDown.avg}%였습니다. 상승으로 끝난 뒤의 평균은 +${SANTA_NEXT_YEAR.afterUp.avg}%였습니다.`],
      ['한 해의 마지막 거래일에는 오르나요?', `예전에는 자주 올랐지만 최근에는 그렇지 않습니다. 1950~2025년 마지막 거래일 ${YEAR_EDGE.last.n}번 중 S&P 500이 오른 날은 ${YEAR_EDGE.last.up}번입니다. 2005년까지는 ${YEAR_EDGE.last.early.n}번 중 ${YEAR_EDGE.last.early.up}번 올랐지만 그 뒤로는 ${YEAR_EDGE.last.late.n}번 중 ${YEAR_EDGE.last.late.up}번뿐이고, 2021년부터 2025년까지는 매년 내렸습니다. 이번 마지막 거래일은 미국 날짜로 ${d(s.days[4])}입니다.`],
      ['새해 첫 거래일은 어떤가요?', `오른 날과 그렇지 않은 날이 반반입니다. 1951~2026년 첫 거래일 ${YEAR_EDGE.first.n}번 중 ${YEAR_EDGE.first.up}번 올랐고 평균은 +${YEAR_EDGE.first.avg}%입니다. 미국 증시는 1월 1일에 쉬고 ${d(s.days[5])}에 다시 열립니다.`],
      ['새해 첫 5거래일로 한 해를 예측할 수 있나요?', `어느 정도 차이는 있지만 자주 빗나갑니다. 1951~2025년에 첫 5거래일 동안 S&P 500이 오른 해는 그 뒤 연말까지 ${F5.up.n}번 중 ${F5.up.rose}번 올랐고 평균은 +${F5.up.avg}%입니다. 내린 해는 ${F5.down.n}번 중 ${F5.down.rose}번 올랐고 평균은 +${F5.down.avg}%입니다. 이번 다섯 번째 거래일은 미국 날짜로 ${d(fifthTradingDay(s))}입니다.`],
      ['1월 효과, 1월 지표(January Barometer)는 맞나요?', `«1월 지표»는 1월 주가가 그해 방향을 알려 준다는 말입니다. 1951~2025년에 S&P 500이 1월에 오른 해는 남은 11개월 동안 ${JB.up.n}번 중 ${JB.up.rose}번 올랐습니다. 1월에 내린 해도 ${JB.down.n}번 중 ${JB.down.rose}번은 올랐기 때문에, 1월이 약했다고 그해가 나쁘다고 볼 수는 없습니다. «1월 효과»는 1월에 소형주가 오르기 쉽다는 다른 뜻으로 쓰이는 말입니다.`],
      ['왜 생기나요?', '세금을 줄이려는 연말 매도가 끝나는 것, 휴가철의 적은 거래량, 새해 기대감이 자주 꼽힙니다. 확실히 밝혀진 이유는 없습니다.'],
    ],
    appT: '내 종목이 왜 움직였는지 앱에서 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드. 장이 끝나면 마감 리포트를 볼 수 있습니다.', more: '함께 보기', hours: '미국 증시 휴장일과 장 시간', why: '오늘 시장이 움직인 이유', disc: '정보 제공 목적이며 투자 자문이 아닙니다. 과거의 경향이 반복된다는 보장은 없습니다.',
  },
  ja: {
    title: (y) => `サンタクロースラリー${y}はいつから？年末年始の米国株の傾向と確率`, h1: (y) => `サンタクロースラリー ${y}`,
    desc: (y, s) => `${y}年のサンタクロースラリーの期間、今年のS&P 500の成績、1950年からの${s.n}回の記録で、年末年始の米国株の傾向（アノマリー）をまとめました。`, kicker: 'サンタクロースラリー',
    scored: (y, r, day) => r.state === 'done' ? [`サンタクロースラリー${y}の成績は${signed(r.pct)}、年末年始の米国株の傾向`, `今年の期間のS&P 500（SPY）は${signed(r.pct)}でした。`]
      : [`サンタクロースラリー${y}は${signed(r.pct)}（${day}時点）年末年始の米国株の傾向`, `S&P 500（SPY）は${day}時点で${signed(r.pct)}、7営業日のうち${r.count}日目です。`],
    answer: (s, r, d) => r.state === 'running' ? [`7営業日のうち${r.count}日目、${signed(r.pct)}`, `S&P 500（SPY）の${d(s.base)}終値から${d(r.date)}終値まで。期間は${d(s.days[6])}に終わります。`]
      : r.state === 'done' ? [`今年の成績は${signed(r.pct)}`, `S&P 500（SPY）の${d(s.base)}終値から${d(r.date)}終値まで。`]
      : [`${d(s.days[0])}〜${d(s.days[6])}`, r.state === 'before' ? `${d(s.base)}の終値が出発点です。最初の終値が出ると、今年の成績をここに表示します。日付は米国時間です。` : '最新の終値はまだ届いていません。'],
    statT: 'どのくらいの確率か', stats: (s) => [['上昇した回数', `${s.n}回中${s.up}回`], ['平均騰落率', signed(s.avg)]], streak: (n) => `直近${n}回はすべて下落しました。1950年以降で初めてです。`,
    chartT: '1950年からの全記録', up: '上昇', down: '下落', chartNote: 'S&P 500の終値から計算し、配当は含みません。年は期間が始まった年です。', recentT: '直近10回',
    faqT: 'よくある質問', faq: (s, d) => [
      ['サンタクロースラリーとは？', '12月最後の5営業日と1月最初の2営業日、合わせて7営業日に株価が上がりやすい傾向のことです。米国の年鑑Stock Trader’s Almanacが広めた定義です。'],
      ['米国株は年末年始に上がりやすい？', yearEndJa()],
      ['今年はいつからいつまで？', `米国の日付で${d(s.days[0])}から${d(s.days[6])}までです。`],
      ['来なかった場合、翌年は悪くなる？', `そうとは限りません。下落で終わった${SANTA_NEXT_YEAR.afterDown.n}回のうち${SANTA_NEXT_YEAR.afterDown.up}回は、続く1年が上昇し、全体の平均は+${SANTA_NEXT_YEAR.afterDown.avg}%でした。上昇で終わった後の平均は+${SANTA_NEXT_YEAR.afterUp.avg}%です。`],
      ['年内最終取引日の株価は上がりやすい？', `以前は上がりやすかったものの、近年は違います。1950〜2025年の最終取引日${YEAR_EDGE.last.n}回のうち、S&P 500が上昇したのは${YEAR_EDGE.last.up}回です。2005年までは${YEAR_EDGE.last.early.n}回中${YEAR_EDGE.last.early.up}回でしたが、その後は${YEAR_EDGE.last.late.n}回中${YEAR_EDGE.last.late.up}回だけで、2021年から2025年までは毎年下落しました。今回の最終取引日は米国の日付で${d(s.days[4])}です。`],
      ['年明け最初の取引日は？', `上昇とそれ以外がちょうど半々です。1951〜2026年の最初の取引日${YEAR_EDGE.first.n}回のうち${YEAR_EDGE.first.up}回上昇し、平均は+${YEAR_EDGE.first.avg}%でした。米国市場は1月1日が休場で、${d(s.days[5])}に再開します。`],
      ['年明け最初の5営業日で1年を予測できる？', `ある程度の差はありますが、外れることも多くあります。1951〜2025年に、最初の5営業日でS&P 500が上昇した年は、その後の年末までに${F5.up.n}回中${F5.up.rose}回上昇し、平均は+${F5.up.avg}%でした。下落した年は${F5.down.n}回中${F5.down.rose}回上昇し、平均は+${F5.down.avg}%です。今回の5営業日目は米国の日付で${d(fifthTradingDay(s))}です。`],
      ['1月バロメーターとは？', `1月の株価がその年の方向を示すという考え方です。1951〜2025年のS&P 500で見ると、1月に上昇した年は、残りの11か月に${JB.up.n}回中${JB.up.rose}回上昇しました。1月に下落した年も${JB.down.n}回中${JB.down.rose}回は上昇しているため、1月が弱いだけで悪い年になるとは言えません。`],
      ['なぜ起こる？', '節税目的の年末の売りが終わること、休暇で取引が少ないこと、新年への期待がよく挙げられます。確かな理由は分かっていません。'],
    ],
    appT: '保有銘柄が動いた理由をアプリで見る', app: '無料アプリを入手', appNote: 'iPhone・Android。取引終了後に引けレポートを読めます。', more: 'あわせて見る', hours: '米国株の休場日と取引時間', why: '市場が動いた理由', disc: '情報提供を目的としており、投資助言ではありません。過去の傾向が繰り返される保証はありません。',
  },
};

/** 일본 검색어 «年末年始 株価 傾向» 에 답하는 문장 — 숫자는 화면 표와 같은 기록에서 센다 */
function yearEndJa(): string {
  const s = santaStats();
  return `1950年からの記録では上がりやすい時期です。12月最後の5営業日と1月最初の2営業日を合わせた期間に、S&P 500は${s.n}回中${s.up}回上昇し、平均は${signed(s.avg)}でした。${s.streak > 1 ? `ただし${SANTA_FIRST_YEAR + s.n - s.streak}〜${SANTA_FIRST_YEAR + s.n - 1}年に始まった${s.streak}回はすべて下落しました。` : ''}`;
}

/** 검색 제목에 넣는 짧은 날짜 — Dec 24 · 12/24 */
const shortDay = (ymd: string, l: MhLoc) => l === 'en' ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const l = mhLoc((await params).locale), t = UI[l], base = publicBase(), now = Date.now(), season = santaSeason(now), { year } = season;
  const score = santaScore(season, await getCloseHistory('SPY').catch(() => null), now);
  const live = 'pct' in score ? t.scored(year, score, shortDay(score.date, l)) : null, desc = t.desc(year, santaStats());
  const url = `${base}/${l}/santa-rally`, title = live ? live[0] : t.title(year), description = live ? `${live[1]} ${desc}` : desc;
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(MH_LOCALES.map((x) => [x, `${base}/${x}/santa-rally`])), 'x-default': `${base}/en/santa-rally` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ', images: [`${base}/og-santa-${l}.png`] },
    twitter: { card: 'summary_large_image', title, description, images: [`${base}/og-santa-${l}.png`] },
  };
}

const UP = '#2F7D5B', DOWN = '#C2410C';
const CSS = `
.sr{max-width:720px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.sr:lang(ja){word-break:normal}
.sr *{box-sizing:border-box}
.sr-k{font-size:12px;font-weight:800;color:#C2410C}
.sr h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 14px}
.sr h2{font-size:19px;font-weight:850;margin:32px 0 10px}
.sr h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.sr-now{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px}
.sr-now strong{display:block;font-size:21px;font-weight:900;line-height:1.35}
.sr-now p,.sr-a{font-size:15.5px;color:#3A424C;margin:6px 0 0}
.sr h3+.sr-a{margin:0}
.sr table{width:100%;border-collapse:collapse;font-size:15px;font-variant-numeric:tabular-nums}
.sr td{padding:9px 6px;border-bottom:1px solid #EEE9E0}
.sr td:last-child{text-align:right;font-weight:750}
.sr svg{display:block;width:100%;height:auto}
.sr-lg{display:flex;gap:16px;font-size:13px;color:#3A424C;margin:0 0 6px}
.sr-lg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
.sr-note{font-size:13px;color:#66707B;margin:10px 0 0}
.sr-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.sr-app b{display:block;font-size:17px;margin-bottom:10px}
.sr-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.sr-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.sr-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.sr footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

function Chart({ label }: { label: string }) {
  const W = 684, H = 250, step = W / SANTA_RETURNS.length, y = (v: number) => 14 + (8 - v) * 17;   // +8% ~ −5%
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {[5, 0].map((v) => <g key={v}><line x1={0} x2={W} y1={y(v)} y2={y(v)} stroke={v ? '#E7E3DA' : '#8A8F98'} /><text x={0} y={y(v) - 5} fontSize={24} fill="#66707B">{v ? '+5%' : ''}</text></g>)}
      {SANTA_RETURNS.map((v, i) => <rect key={i} x={i * step + 1} width={step - 2} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} fill={v < 0 ? DOWN : UP} />)}
      {[1950, 1970, 1990, 2010, 2025].map((yr) => <text key={yr} x={(yr - SANTA_FIRST_YEAR + 0.5) * step} y={H - 6} fontSize={24} fill="#66707B" textAnchor={yr === 1950 ? 'start' : yr === 2025 ? 'end' : 'middle'}>{yr}</text>)}
    </svg>
  );
}

export default async function SantaRallyPage({ params }: { params: Promise<{ locale: string }> }) {
  const l = mhLoc((await params).locale), t = UI[l], base = publicBase(), now = Date.now();
  await markPageView('santa_rally', l);
  const season = santaSeason(now), d = (x: string) => dateText(x, l), stat = santaStats();
  const score = santaScore(season, await getCloseHistory('SPY').catch(() => null), now);
  const [head, body] = t.answer(season, score, d);
  const recent = SANTA_RETURNS.map((v, i) => [SANTA_FIRST_YEAR + i, v] as const).slice(-10).reverse();
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
    { '@type': 'ListItem', position: 2, name: t.h1(season.year), item: `${base}/${l}/santa-rally` },
  ] };
  return (
    <main className="sr" lang={l} data-state={score.state}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="sr-k">{t.kicker}</div>
      <h1>{t.h1(season.year)}</h1>
      <div className="sr-now"><strong>{head}</strong><p>{body}</p></div>

      <h2>{t.statT}</h2>
      <table><tbody>{t.stats(stat).map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}</tbody></table>
      {stat.streak >= 3 && score.state !== 'done' && SANTA_FIRST_YEAR + stat.n === season.year && <p className="sr-a">{t.streak(stat.streak)}</p>}

      <h2>{t.chartT}</h2>
      <div className="sr-lg"><span><i style={{ background: UP }} />{t.up}</span><span><i style={{ background: DOWN }} />{t.down}</span></div>
      <Chart label={t.chartT} />
      <p className="sr-note">{t.chartNote}</p>

      <div className="sr-app">
        <b>{t.appT}</b>
        <a href={`${base}/app?from=seo_santa&l=${l}`} rel="noopener">{t.app}</a>
        <p>{t.appNote}</p>
      </div>

      <h2>{t.recentT}</h2>
      <table><tbody>{recent.map(([yr, v]) => <tr key={yr}><td>{yr}–{String(yr + 1).slice(2)}</td><td style={{ color: v < 0 ? DOWN : UP }}>{signed(v)}</td></tr>)}</tbody></table>

      <h2>{t.faqT}</h2>
      {t.faq(season, d).map(([q, a]) => <section key={q}><h3>{q}</h3><p className="sr-a">{a}</p></section>)}

      <h2>{t.more}</h2>
      <div className="sr-more">
        <a href={`/${l}/january-effect`}>{JANUARY_COPY[l].link}</a>
        <a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a>
        <a href={`/${l}/market-hours`}>{t.hours}</a>
        <a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        {macroLink(l) && <a href={`/${l}/learn/fomc-cpi-jobs-dates-2027`}>{macroLink(l)}</a>}
        <a href={`/${l}/why/market`}>{t.why}</a>
      </div>
      <footer>{t.disc}</footer>
    </main>
  );
}
