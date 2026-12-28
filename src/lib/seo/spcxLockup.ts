import type { Loc } from '@/lib/earningsWeek';
import { shares } from '@/lib/seo/antLockup';
import { mdName } from '@/lib/seo/earningsPage';
import { etDate } from '@/lib/seo/freshness';
import { longDate } from '@/lib/seo/stockSplits';

/** 스페이스X(SPCX) 락업 해제 일정 — 최종 투자설명서(2026-06-11)를 정리한 자료 일곱 곳을 대조한 값. 물량은 백만 주(최대). */
export const SPCX_CHECKED = '2026-12-29';
type Key = 'q4' | 'd280' | 'q1' | 'd340' | 'd366' | 'musk' | 'q2';
/** date 없음 = 실적 발표일이 정해져야 나온다. 발표되면 발표 뒤 두 번째 거래일을 date 에 적는다. */
export type NextStep = { key: Key; max: number; pct: number; date?: string };
export const STEPS: NextStep[] = [
  { key: 'q4', max: 351.9, pct: 20 },
  { key: 'd280', max: 176, pct: 10, date: '2027-03-18' },
  { key: 'd340', max: 176, pct: 10, date: '2027-05-17' },
  { key: 'q1', max: 351.9, pct: 20 },
  { key: 'd366', max: 351.9, pct: 20, date: '2027-06-12' },
  { key: 'musk', max: 6400, pct: 100, date: '2027-06-12' },
  { key: 'q2', max: 351.9, pct: 20 },
];
/** 지난 해제 — 처음 팔 수 있던 거래일, 물량, 전 거래일·당일 정규장 종가. earnings = 실적 발표와 겹친 날 */
export const DONE = [
  { date: '2026-08-06', max: 911.5, before: 108.27, close: 114.92, earnings: true },
  { date: '2026-08-20', max: 319, before: 139.65, close: 134 },
  { date: '2026-09-09', max: 319, before: 153.47, close: 147.55 },
  { date: '2026-09-10', max: 59.1, before: 147.55, close: 148.18 },
  { date: '2026-09-24', max: 328.4, before: 148.36, close: 148.03 },
  { date: '2026-10-09', max: 328.4, before: 160.57, close: 162.57 },
  { date: '2026-10-22', max: 1300, before: 159.31, close: 144.75, earnings: true },
  { date: '2026-10-26', max: 328.4, before: 147.49, close: 146.9 },
  { date: '2026-12-09', max: 797.6, before: 135.13, close: 137.98 },
];
export const OUTSTANDING = 13581;   // 2026-10-15 발행 주식(백만 주)
export const dayMove = (d: typeof DONE[number]) => (d.close / d.before - 1) * 100;
export const pct1 = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const ups = DONE.filter(d => dayMove(d) > 0).length, downs = DONE.length - ups;
const share = (m: number) => (m / OUTSTANDING * 100).toFixed(1);

/** 날짜 없는 단계는 바로 뒤의 날짜 있는 단계가 지나면 지난 것으로 본다. */
export function spcxState(now = Date.now()) {
  const today = etDate(new Date(now).toISOString())!;
  const passed = (i: number) => { const d = STEPS[i].date ?? STEPS.slice(i + 1).find(s => s.date)?.date; return !!d && d < today; };
  const left = STEPS.filter((_, i) => !passed(i));
  return { today, left, next: left[0] ?? null };
}

type Copy = {
  title: (n: NextStep | null) => string; h1: string; link: string; desc: string; nextT: string; undated: string; upTo: (m: string) => string; lead: (n: NextStep) => string; over: string;
  leftT: string; day: string; who: string; max: string; names: Record<Key, [string, string]>; next: string; dateNote: string;
  doneT: string; doneNote: string; move: string; results: string; faq: [string, string][]; source: string; earnings: string; why: string;
};
export const SPCX_COPY: Record<Loc, Copy> = {
  en: {
    title: n => `SpaceX (SPCX) Lockup Schedule 2027: Next Release${n?.date ? ` ${mdName(n.date, 'en')}` : ''} and All Dates`,
    h1: 'SpaceX (SPCX) lockup expiration dates', link: 'SpaceX lockup expiration dates',
    desc: 'Every SPCX lockup date left in 2027, including Elon Musk’s, with the maximum shares and how the stock moved on each of the nine past release days.',
    nextT: 'Next release', undated: 'SpaceX has not announced the results date, so this release has no date yet.',
    upTo: m => `Up to ${m} shares`, lead: n => `That is about ${share(n.max)}% of all SpaceX shares. It is the most that can be sold, so actual sales may be smaller.`, over: 'All releases are complete',
    leftT: 'Releases still to come', day: 'Date', who: 'Who can sell', max: 'Maximum', next: 'Next',
    names: {
      q4: ['Second full trading day after Q4 2026 results', 'Large holders on the longer lockup: 20%'], d280: ['', 'Large holders on the longer lockup: 10%'], d340: ['', 'Large holders on the longer lockup: 10%'],
      q1: ['Second full trading day after Q1 2027 results', 'Large holders on the longer lockup: 20%'], d366: ['', 'Large holders on the longer lockup: 20%. The first trading day after this is June 14.'],
      musk: ['', 'Elon Musk: all shares, including up to 350M from options. The first trading day after this is June 14.'], q2: ['Second full trading day after Q2 2027 results', 'Large holders on the longer lockup: the rest'],
    },
    dateNote: 'All dates are US dates. SpaceX has not set its results dates, so the order of the Q1 release and May 17 may change.',
    doneT: 'How SPCX moved on past release days', move: '1-day change', results: 'just after earnings',
    doneNote: `SPCX rose on ${ups} of the ${DONE.length} days and fell on ${downs}. The first two trading days after earnings can move the stock for other reasons, so these figures do not show what the next release will do.`,
    faq: [
      ['When can Elon Musk sell his SpaceX shares?', 'His lockup ends after the market day of June 12, 2027, which is a Saturday. The first trading day after that is Monday, June 14, 2027. No part of his shares is released earlier.'],
      ['Is the SpaceX lockup over?', 'It is over for employees and most early holders. Their last release was on December 9, 2026. A group of large holders and Elon Musk are still under a longer lockup.'],
      ['When does SpaceX report Q4 2026 earnings?', `SpaceX had not announced a date when we checked on ${longDate(SPCX_CHECKED, 'en')}. The next release comes on the second full trading day after those results.`],
      ['Does SPCX fall when shares are released?', `Not always. It closed higher on ${ups} of ${DONE.length} past release days and lower on ${downs}.`],
    ],
    source: `The schedule comes from published summaries of the final prospectus dated June 11, 2026. We compared seven of them on ${longDate(SPCX_CHECKED, 'en')} and have not checked them against the filing itself. Underwriters can release shares earlier.`,
    earnings: 'SpaceX (SPCX) earnings date', why: 'Why SpaceX (SPCX) stock is moving',
  },
  ko: {
    title: n => `스페이스X 락업 해제 일정 2027 — ${n?.date ? `다음은 ${mdName(n.date, 'ko')}, ` : ''}남은 날짜와 물량`,
    h1: '스페이스X(SPCX) 락업 해제 일정', link: '스페이스X 락업 해제 일정',
    desc: '일론 머스크 물량을 포함해 2027년에 남은 SPCX 락업 해제 날짜와 물량, 지난 해제일 9번의 주가를 정리했습니다.',
    nextT: '다음 해제', undated: '회사가 실적 발표일을 아직 알리지 않아 날짜가 정해지지 않았습니다.',
    upTo: m => `최대 ${m}`, lead: n => `스페이스X 전체 주식의 약 ${share(n.max)}%입니다. 팔 수 있는 최대 물량이라 실제로 나오는 물량은 더 적을 수 있습니다.`, over: '모든 해제가 끝났습니다',
    leftT: '남은 해제', day: '날짜', who: '팔 수 있는 사람', max: '최대 물량', next: '다음',
    names: {
      q4: ['2026년 4분기 실적 발표 뒤 두 번째 거래일', '장기 락업 대주주: 20%'], d280: ['', '장기 락업 대주주: 10%'], d340: ['', '장기 락업 대주주: 10%'],
      q1: ['2027년 1분기 실적 발표 뒤 두 번째 거래일', '장기 락업 대주주: 20%'], d366: ['', '장기 락업 대주주: 20%. 이날 뒤 첫 거래일은 6월 14일입니다.'],
      musk: ['', '일론 머스크: 전부(옵션 최대 3억 5,000만 주 포함). 이날 뒤 첫 거래일은 6월 14일입니다.'], q2: ['2027년 2분기 실적 발표 뒤 두 번째 거래일', '장기 락업 대주주: 남은 물량'],
    },
    dateNote: '날짜는 모두 미국 날짜입니다. 실적 발표일이 정해지지 않아 1분기 실적 뒤 해제와 5월 17일은 순서가 바뀔 수 있습니다.',
    doneT: '지난 해제일의 SPCX 주가', move: '전날 대비 종가', results: '실적 발표 직후',
    doneNote: `지난 ${DONE.length}번 가운데 ${ups}번은 오르고 ${downs}번은 내렸습니다. 실적 발표 직후에는 다른 이유로도 움직이므로 다음 해제일의 주가를 알려 주지는 않습니다.`,
    faq: [
      ['일론 머스크는 언제 스페이스X 주식을 팔 수 있나요?', '머스크의 락업은 토요일인 2027년 6월 12일에 끝납니다. 그 뒤 첫 거래일은 6월 14일 월요일입니다. 그 전에 먼저 풀리는 물량은 없습니다.'],
      ['스페이스X 락업은 끝난 것 아닌가요?', '임직원과 대부분의 초기 주주는 끝났습니다. 마지막 물량이 2026년 12월 9일부터 풀렸습니다. 일부 대주주와 일론 머스크는 더 긴 락업이 남아 있습니다.'],
      ['스페이스X 4분기 실적 발표일은 언제인가요?', `${longDate(SPCX_CHECKED, 'ko')}에 확인했을 때 회사는 아직 날짜를 알리지 않았습니다. 다음 물량은 이 실적 발표 뒤 두 번째 거래일에 풀립니다.`],
      ['락업이 풀리면 SPCX 주가가 떨어지나요?', `항상 그렇지는 않았습니다. 지난 해제일 ${DONE.length}번 가운데 ${ups}번은 오르고 ${downs}번은 내려서 마감했습니다.`],
    ],
    source: `2026년 6월 11일 자 최종 투자설명서를 정리한 자료 일곱 곳을 ${longDate(SPCX_CHECKED, 'ko')}에 서로 대조했습니다. 공시 원문과는 직접 대조하지 못했습니다. 주관사가 더 일찍 풀 수도 있습니다.`,
    earnings: '스페이스X(SPCX) 실적 발표일', why: '스페이스X(SPCX) 주가가 움직인 이유',
  },
  ja: {
    title: n => `スペースXのロックアップ解除日 2027 — ${n?.date ? `次は${mdName(n.date, 'ja')}、` : ''}残りの日程と株数`,
    h1: 'スペースX(SPCX) ロックアップ解除日', link: 'スペースXのロックアップ解除日',
    desc: 'イーロン・マスク氏の分を含め、2027年に残るSPCXのロックアップ解除日と株数、過去9回の解除日の値動きをまとめました。',
    nextT: '次の解除', undated: '会社が決算発表日をまだ公表していないため、日付は決まっていません。',
    upTo: m => `最大${m}`, lead: n => `スペースXの全株式の約${share(n.max)}%にあたります。売却できる上限なので、実際に売られる株数はこれより少ない場合があります。`, over: 'すべての解除が終わりました',
    leftT: 'これからの解除', day: '日付', who: '売却できる人', max: '上限', next: '次',
    names: {
      q4: ['2026年10〜12月期決算の発表後、2取引日目', '長期ロックアップの大株主：20%'], d280: ['', '長期ロックアップの大株主：10%'], d340: ['', '長期ロックアップの大株主：10%'],
      q1: ['2027年1〜3月期決算の発表後、2取引日目', '長期ロックアップの大株主：20%'], d366: ['', '長期ロックアップの大株主：20%。翌取引日は6月14日です。'],
      musk: ['', 'イーロン・マスク氏：全株（オプション分の最大3億5,000万株を含む）。翌取引日は6月14日です。'], q2: ['2027年4〜6月期決算の発表後、2取引日目', '長期ロックアップの大株主：残り全部'],
    },
    dateNote: '日付はすべて米国の日付です。決算発表日が未定のため、1〜3月期決算後の解除と5月17日は順番が入れ替わる場合があります。',
    doneT: '過去の解除日のSPCXの値動き', move: '終値の前日比', results: '決算発表の直後',
    doneNote: `過去${DONE.length}回のうち${ups}回は上昇、${downs}回は下落しました。決算発表の直後は別の理由でも動くため、次の解除日の値動きを示すものではありません。`,
    faq: [
      ['イーロン・マスク氏はいつスペースX株を売却できますか？', 'マスク氏のロックアップは2027年6月12日（土）に終わります。その後の最初の取引日は6月14日（月）です。それより前に解除される株式はありません。'],
      ['スペースXのロックアップはもう終わったのですか？', '従業員と大半の初期株主については終わりました。最後の分は2026年12月9日から売却可能になりました。一部の大株主とイーロン・マスク氏には、より長いロックアップが残っています。'],
      ['スペースXの10〜12月期決算はいつですか？', `${longDate(SPCX_CHECKED, 'ja')}に確認した時点で、会社は日付を公表していません。次の解除は、この決算発表後の2取引日目です。`],
      ['ロックアップが解除されるとSPCXは下がりますか？', `いつも下がったわけではありません。過去${DONE.length}回の解除日のうち、${ups}回は上昇、${downs}回は下落して終わりました。`],
    ],
    source: `2026年6月11日付の最終目論見書をまとめた7つの資料を、${longDate(SPCX_CHECKED, 'ja')}に照合しました。届出書の原文とは直接照合できていません。引受会社がこれより早く解除する場合もあります。`,
    earnings: 'スペースX(SPCX)の決算発表日', why: 'スペースX(SPCX)の株価が動いた理由',
  },
};
export const stepLabel = (s: NextStep, l: Loc) => SPCX_COPY[l].names[s.key][0] || longDate(s.date!, l);
export { shares };
