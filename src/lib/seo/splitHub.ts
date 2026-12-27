// 액면분할 기록 모음 — /stock-split-history. splitHistory.json 만 쓰는 순수 함수. (2026-12-27)
import type { Loc } from '@/lib/earningsWeek';
import { SPLIT_TICKERS, bareName, histFacts, pastDate, splitHistory } from '@/lib/seo/splitHistory';
import { ratioText } from '@/lib/seo/stockSplits';

export const splitHubPath = (l: string) => `/${l}/stock-split-history`;
export type HubRow = { t: string; name: string; n: number; rev: number; date: string; ratio: string; shares: string; factor: number; iso: string };

/** 최근에 분할한 순서, 한 번도 안 한 종목은 맨 아래 */
export function splitHubRows(l: Loc, now = Date.now()): HubRow[] {
  return SPLIT_TICKERS.map((t) => {
    const h = splitHistory(t, now), f = h.forward[0];
    return { t, name: bareName(t, l), n: h.forward.length, rev: h.reverse.length, date: f ? pastDate(f, l) : '', ratio: f ? ratioText(f.ratio, l) : '', shares: histFacts(t, l, now).shares, factor: h.factor, iso: f?.date ?? '' };
  }).sort((a, b) => b.iso.localeCompare(a.iso) || a.name.localeCompare(b.name));
}
export type HubFacts = { count: number; top: HubRow; most: HubRow; never: string; checked: string };
export function splitHubFacts(l: Loc, now = Date.now()): HubFacts {
  const rows = splitHubRows(l, now), by = (f: (r: HubRow) => number) => [...rows].sort((a, b) => f(b) - f(a))[0]!;
  return { count: rows.length, top: by((r) => r.factor), most: by((r) => r.n), never: rows.filter((r) => !r.n).map((r) => r.name).join(l === 'ja' ? '、' : ', '), checked: histFacts(rows[0]!.t, l, now).checked };
}

type Copy = {
  title: (f: HubFacts) => string; h1: string; desc: (f: HubFacts) => string; lead: (f: HubFacts) => string; col: [string, string, string];
  times: (r: HubRow) => string; none: string; note: (f: HubFacts) => string; howT: string; how: (f: HubFacts) => string; faq: (f: HubFacts) => [string, string][]; more: string; appT: string;
};
export const SPLIT_HUB_COPY: Record<Loc, Copy> = {
  en: {
    title: (f) => `Stock Split History: ${f.count} US Companies, Dates and Ratios`, h1: 'Stock split history by company',
    desc: (f) => `Every split of ${f.count} widely held US stocks, with dates and ratios. One original ${f.top.name} share is now ${f.top.shares} shares. No sign-up.`,
    lead: (f) => `Dates and ratios for ${f.count} widely held US stocks, newest split first. One original ${f.top.name} share has become ${f.top.shares} shares.`,
    col: ['Company', 'Latest split', '1 share is now'], times: (r) => `${r.n === 1 ? '1 split' : `${r.n} splits`}${r.rev ? `, ${r.rev} reverse` : ''}`, none: 'Never split',
    note: () => 'Tap a company for every split. “1 share is now” multiplies all splits since the first one listed, including reverse splits.',
    howT: 'How this list is checked', how: (f) => `Each date and ratio was compared between company material and a separate split history record. When the exact day could not be matched, only the year is shown. Spin-offs and small stock dividends are left out. Last checked ${f.checked}. SIGNUM HQ, which makes a US stock app, maintains this page.`,
    faq: (f) => [
      ['Which of these stocks has split the most?', `${f.most.name}, with ${f.most.n} splits.`],
      ['Which of these companies have never split their stock?', `${f.never}.`],
    ], more: 'Upcoming stock splits in 2027', appT: 'See why your stocks moved, in one line',
  },
  ko: {
    title: (f) => `미국 주식 액면분할 역사: ${f.count}개 종목 날짜·비율 한눈에`, h1: '미국 주식 액면분할 역사',
    desc: (f) => `많이 보유하는 미국 주식 ${f.count}개의 액면분할 날짜와 비율을 모았습니다. ${f.top.name} 처음 1주는 지금 ${f.top.shares}주입니다. 가입 없이 볼 수 있습니다.`,
    lead: (f) => `많이 보유하는 미국 주식 ${f.count}개를 최근에 분할한 순서로 정리했습니다. ${f.top.name}의 처음 1주는 지금 ${f.top.shares}주가 됐습니다.`,
    col: ['종목', '마지막 분할', '1주는 지금'], times: (r) => `${r.n}번 분할${r.rev ? `, 병합 ${r.rev}번` : ''}`, none: '분할 없음',
    note: () => '종목을 누르면 모든 분할 기록이 나옵니다. «1주는 지금»은 목록에 있는 첫 분할부터 모두 곱한 값이며, 주식을 합친 병합도 반영했습니다.',
    howT: '이렇게 확인했습니다', how: (f) => `날짜와 비율은 회사 자료와 별도의 분할 기록을 서로 맞춰 보았습니다. 정확한 날짜가 서로 확인되지 않으면 연도만 적었습니다. 회사 분리와 소액 주식배당은 뺐습니다. 마지막 확인은 ${f.checked}입니다. 미국 주식 앱을 만드는 SIGNUM HQ가 관리합니다.`,
    faq: (f) => [
      ['가장 많이 액면분할한 종목은?', `이 목록에서는 ${f.most.name}이며, 모두 ${f.most.n}번입니다.`],
      ['액면분할을 한 번도 하지 않은 종목은?', `${f.never}입니다.`],
    ], more: '미국 주식 액면분할 2027 예정 일정', appT: '내 종목이 왜 움직였는지 한 줄로 보기',
  },
  ja: {
    title: (f) => `米国株の株式分割の履歴：${f.count}銘柄の日付と比率一覧`, h1: '米国株の株式分割の履歴',
    desc: (f) => `保有者の多い米国株${f.count}銘柄の株式分割の日付と比率をまとめました。${f.top.name}の最初の1株は現在${f.top.shares}株です。登録は不要です。`,
    lead: (f) => `保有者の多い米国株${f.count}銘柄を、直近の分割が新しい順に並べました。${f.top.name}の最初の1株は現在${f.top.shares}株になっています。`,
    col: ['銘柄', '直近の分割', '1株は現在'], times: (r) => `分割${r.n}回${r.rev ? `、併合${r.rev}回` : ''}`, none: '分割なし',
    note: () => '銘柄をタップすると、すべての分割を確認できます。「1株は現在」は一覧にある最初の分割からすべて掛け合わせた値で、株式併合も含みます。',
    howT: '確認方法', how: (f) => `日付と比率は、会社の資料と別の分割記録を照らし合わせました。正確な日付を照合できない場合は年だけを載せています。スピンオフと小規模な株式配当は除きました。最終確認日は${f.checked}です。米国株アプリを開発するSIGNUM HQが管理しています。`,
    faq: (f) => [
      ['株式分割の回数が最も多い銘柄は？', `この一覧では${f.most.name}で、${f.most.n}回です。`],
      ['株式分割をしたことがない銘柄は？', `${f.never}です。`],
    ], more: '2027年の米国株の株式分割予定', appT: '保有銘柄が動いた理由を一行で見る',
  },
};
