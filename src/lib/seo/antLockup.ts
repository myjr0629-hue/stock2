import type { Loc } from '@/lib/earningsWeek';
import { mdName } from '@/lib/seo/earningsPage';
import { etDate } from '@/lib/seo/freshness';
import { longDate } from '@/lib/seo/stockSplits';

/** 앤트로픽(ANT) 락업 해제 일정 — 최종 투자설명서(2026-11-18)를 정리한 자료 여러 곳을 대조한 값. 물량은 백만 주(최대). */
export const ANT_CHECKED = '2026-12-29';
export const ANT_FILING = 'https://www.sec.gov/Archives/edgar/data/2130357/000162828026074944/anthropicpbc-424b4.htm';
export type FixedStep = { date: string; max: number; pct: number; big?: number };
/** 날짜가 정해진 다섯 번. pct=보유 물량 중 비율, big=0.5% 넘게 가진 주주의 비율 */
export const FIXED: FixedStep[] = [
  { date: '2026-11-19', max: 315, pct: 10 },
  { date: '2026-12-15', max: 303, pct: 6, big: 1.8 },
  { date: '2027-01-05', max: 303, pct: 6, big: 1.8 },
  { date: '2027-01-19', max: 353, pct: 7, big: 2.1 },
  { date: '2027-02-02', max: 353, pct: 7, big: 2.1 },
];
export type EventStep = { key: 'fy' | 'fyAfter' | 'q1' | 'q1After' | 'q2' | 'q2After' | 'q3'; max: number; times: number; days?: number[]; latest?: string };
/** 실적 발표에 맞춰 풀리는 물량. times=횟수, max=한 번에 최대, latest=늦어도 이 날 */
export const EVENTS: EventStep[] = [
  { key: 'fy', max: 1700, times: 1 },
  { key: 'fyAfter', max: 480, times: 5, days: [13, 27, 41, 55, 69] },
  { key: 'q1', max: 3000, times: 1, latest: '2027-05-17' },
  { key: 'q1After', max: 447, times: 4, days: [34, 48, 62, 76] },
  { key: 'q2', max: 558, times: 1 },
  { key: 'q2After', max: 502, times: 5, days: [27, 41, 55, 69, 83] },
  { key: 'q3', max: 1900, times: 1, latest: '2027-11-18' },
];
/** 공모 물량(초과배정 제외, 백만 주)과 공모가 */
export const IPO = { shares: 980, price: 83 };
/** 지난 해제일의 정규장 종가 — 전 거래일과 당일 */
export const PAST = { date: '2026-12-15', before: 123.21, close: 129.22 };

export function shares(m: number, l: Loc) {
  if (l === 'en') return m >= 1000 ? `${(m / 1000).toFixed(1)}B` : `${m}M`;
  const eok = Math.floor(m / 100), man = Math.round((m % 100) * 100), [e, w] = l === 'ko' ? ['억', '만'] : ['億', '万'];
  return `${eok ? eok + e : ''}${man ? (l === 'ko' && eok ? ' ' : '') + man.toLocaleString('en-US') + w : ''}${l === 'ko' ? ' 주' : '株'}`;
}

export function lockupState(now = Date.now()) {
  const today = etDate(new Date(now).toISOString())!;
  return { today, next: FIXED.find(s => s.date >= today) ?? null };
}

const pastPct = ((PAST.close / PAST.before - 1) * 100).toFixed(1);
const ratio = (s: FixedStep) => Math.round(s.max / IPO.shares * 100);

export const ANT_COPY = {
  en: {
    title: (n: FixedStep | null) => n ? `Anthropic (ANT) Lockup Schedule: Next Date ${mdName(n.date, 'en')}, All Dates` : 'Anthropic (ANT) Lockup Expiration Schedule: All Dates',
    h1: 'Anthropic (ANT) lockup expiration dates', link: 'Anthropic lockup expiration dates',
    desc: (n: FixedStep | null) => `${n ? `Up to ${shares(n.max, 'en')} ANT shares can be sold from ${longDate(n.date, 'en')}. ` : ''}Every lockup date in 2027, who can sell, and how many shares each step releases.`,
    nextT: 'Next release', none: 'After FY2026 earnings', noneSub: 'The date has not been announced.',
    upTo: (m: string) => `Up to ${m} shares`,
    lead: (s: FixedStep) => `That is about ${ratio(s)}% of the ${shares(IPO.shares, 'en')} shares sold in the IPO. It is the most that can be sold, so actual sales may be smaller.`,
    fixedT: 'Dates already set', day: 'Date', who: 'Who can sell', max: 'Maximum', passed: 'Passed', next: 'Next',
    staff: (p: number) => `Employees and executives except co-founders: ${p}% of their shares`,
    holders: (p: number, b: number) => `Pre-IPO holders: ${p}% of their shares (${b}% for those with more than 0.5% of the company)`,
    eventT: 'Dates that depend on earnings', when: 'When',
    events: {
      fy: ['Second full trading day after FY2026 results', 'Employees 35%, pre-IPO holders 12.5% (3.75% above 0.5% ownership)'], fyAfter: ['13, 27, 41, 55 and 69 days after those results', 'Pre-IPO holders 9.5% each time (2.85% above 0.5% ownership)'],
      q1: ['Second full trading day after Q1 2027 results', 'The rest for most holders, up to 29% for co-founders, 4.2% for holders above 0.5%'], q1After: ['34, 48, 62 and 76 days after those results', 'Holders above 0.5%: 5.6% each time'],
      q2: ['Second full trading day after Q2 2027 results', 'Holders above 0.5%: 7%'], q2After: ['27, 41, 55, 69 and 83 days after those results', 'Holders above 0.5%: 6.3% each time'],
      q3: ['Second full trading day after Q3 2027 results', 'Everything left, co-founders included'],
    } as Record<EventStep['key'], [string, string]>,
    latest: (d: string) => `${d} at the latest`, each: (n: number) => `each, ${n} times`,
    pastT: 'What happened on December 15', past: `Up to ${shares(303, 'en')} shares were released that day. ANT closed at $${PAST.close}, up ${pastPct}% from $${PAST.before} the day before. One day does not show what later releases will do.`,
    faq: [
      ['What is a lockup?', 'It is an agreement that stops people who owned shares before the IPO from selling for a set time. Anthropic’s lockup ends in steps instead of all at once.'],
      ['When can Anthropic employees sell their shares?', 'Employees other than the co-founders could sell 10% from November 19, 2026. Another 35% opens on the second full trading day after FY2026 results. The rest opens after Q1 2027 results, or on May 17, 2027 if that comes first.'],
      ['When does the whole lockup end?', 'It ends on the second full trading day after Q3 2027 results, or on November 18, 2027 if that comes first.'],
      ['When does Anthropic report earnings?', `The company had not announced a date for its first report when we checked on ${longDate(ANT_CHECKED, 'en')}.`],
      ['Does the stock fall when a lockup ends?', 'More shares can be sold, but holders do not have to sell, and investors know the dates in advance. The price can move either way.'],
    ],
    source: `The schedule comes from published summaries of the final prospectus dated November 18, 2026, which we compared with each other on ${longDate(ANT_CHECKED, 'en')}. We have not checked it against the filing itself. Underwriters can release shares earlier.`, filing: 'Read the final prospectus (SEC)',
    earnings: 'Anthropic (ANT) earnings date', why: 'Why Anthropic (ANT) stock is moving', dateNote: 'All dates are US dates.',
  },
  ko: {
    title: (n: FixedStep | null) => n ? `앤트로픽 락업 해제 일정 — 다음은 ${mdName(n.date, 'ko')}, 전체 날짜와 물량` : '앤트로픽 락업 해제 일정 — 전체 날짜와 물량',
    h1: '앤트로픽(ANT) 락업 해제 일정', link: '앤트로픽 락업 해제 일정',
    desc: (n: FixedStep | null) => `${n ? `${longDate(n.date, 'ko')}부터 최대 ${shares(n.max, 'ko')}를 팔 수 있습니다. ` : ''}2027년 락업 해제 날짜와 물량, 누가 팔 수 있는지 정리했습니다.`,
    nextT: '다음 해제일', none: '2026년 연간 실적 발표 뒤', noneSub: '발표일은 아직 나오지 않았습니다.',
    upTo: (m: string) => `최대 ${m}`,
    lead: (s: FixedStep) => `공모 때 판 ${shares(IPO.shares, 'ko')}의 약 ${ratio(s)}%입니다. 팔 수 있는 최대 물량이라 실제로 나오는 물량은 더 적을 수 있습니다.`,
    fixedT: '날짜가 정해진 해제', day: '날짜', who: '팔 수 있는 사람', max: '최대 물량', passed: '지남', next: '다음',
    staff: (p: number) => `공동창업자를 뺀 임직원: 보유 주식의 ${p}%`,
    holders: (p: number, b: number) => `상장 전 주주: 보유 주식의 ${p}% (지분이 0.5%를 넘으면 ${b}%)`,
    eventT: '실적 발표에 따라 정해지는 해제', when: '시기',
    events: {
      fy: ['2026년 연간 실적 발표 뒤 두 번째 거래일', '임직원 35%, 상장 전 주주 12.5% (지분 0.5% 초과는 3.75%)'], fyAfter: ['그 발표 13·27·41·55·69일 뒤', '상장 전 주주 9.5%씩 (지분 0.5% 초과는 2.85%씩)'],
      q1: ['2027년 1분기 실적 발표 뒤 두 번째 거래일', '대부분 주주의 남은 물량, 공동창업자 최대 29%, 지분 0.5% 초과 주주 4.2%'], q1After: ['그 발표 34·48·62·76일 뒤', '지분 0.5% 초과 주주 5.6%씩'],
      q2: ['2027년 2분기 실적 발표 뒤 두 번째 거래일', '지분 0.5% 초과 주주 7%'], q2After: ['그 발표 27·41·55·69·83일 뒤', '지분 0.5% 초과 주주 6.3%씩'],
      q3: ['2027년 3분기 실적 발표 뒤 두 번째 거래일', '공동창업자를 포함해 남은 물량 전부'],
    } as Record<EventStep['key'], [string, string]>,
    latest: (d: string) => `늦어도 ${d}`, each: (n: number) => `${n}번, 매번`,
    pastT: '지난 12월 15일에는', past: `최대 ${shares(303, 'ko')}가 풀린 날이었습니다. ANT는 전날 $${PAST.before}에서 ${pastPct}% 오른 $${PAST.close}에 마감했습니다. 하루 결과라서 다음 해제일의 주가를 알려 주지는 않습니다.`,
    faq: [
      ['락업이 무엇인가요?', '상장 전부터 주식을 가진 사람이 정해진 기간 동안 팔지 않기로 한 약속입니다. 앤트로픽은 한꺼번에 풀지 않고 여러 번에 나눠 풉니다.'],
      ['앤트로픽 임직원은 언제 주식을 팔 수 있나요?', '공동창업자를 뺀 임직원은 2026년 11월 19일부터 10%를 팔 수 있었습니다. 2026년 연간 실적 발표 뒤 두 번째 거래일에 35%가 더 풀립니다. 나머지는 2027년 1분기 실적 발표 뒤에 풀리며, 늦어도 2027년 5월 17일입니다.'],
      ['락업은 언제 모두 끝나나요?', '2027년 3분기 실적 발표 뒤 두 번째 거래일에 끝납니다. 늦어도 2027년 11월 18일입니다.'],
      ['앤트로픽 실적 발표일은 언제인가요?', `${longDate(ANT_CHECKED, 'ko')}에 확인했을 때 회사는 첫 실적 발표일을 아직 알리지 않았습니다.`],
      ['락업이 풀리면 주가가 떨어지나요?', '팔 수 있는 주식은 늘지만 꼭 파는 것은 아니고, 날짜도 미리 알려져 있습니다. 주가는 오를 수도 내릴 수도 있습니다.'],
    ],
    source: `2026년 11월 18일 자 최종 투자설명서를 정리한 자료 여러 곳을 ${longDate(ANT_CHECKED, 'ko')}에 서로 대조했습니다. 공시 원문과는 직접 대조하지 못했습니다. 주관사가 더 일찍 풀 수도 있습니다.`, filing: '최종 투자설명서 원문 보기(SEC, 영어)',
    earnings: '앤트로픽(ANT) 실적 발표일', why: '앤트로픽(ANT) 주가가 움직인 이유', dateNote: '날짜는 모두 미국 날짜입니다.',
  },
  ja: {
    title: (n: FixedStep | null) => n ? `アンソロピックのロックアップ解除日 — 次は${mdName(n.date, 'ja')}、全日程と株数` : 'アンソロピックのロックアップ解除日 — 全日程と株数',
    h1: 'アンソロピック(ANT) ロックアップ解除日', link: 'アンソロピックのロックアップ解除日',
    desc: (n: FixedStep | null) => `${n ? `${longDate(n.date, 'ja')}から最大${shares(n.max, 'ja')}が売却可能になります。` : ''}2027年のロックアップ解除日と株数、売却できる人をまとめました。`,
    nextT: '次の解除日', none: '2026年通期決算の発表後', noneSub: '発表日はまだ公表されていません。',
    upTo: (m: string) => `最大${m}`,
    lead: (s: FixedStep) => `IPOで売り出された${shares(IPO.shares, 'ja')}の約${ratio(s)}%にあたります。売却できる上限なので、実際に売られる株数はこれより少ない場合があります。`,
    fixedT: '日付が決まっている解除', day: '日付', who: '売却できる人', max: '上限', passed: '終了', next: '次',
    staff: (p: number) => `共同創業者を除く役員・従業員：保有株の${p}%`,
    holders: (p: number, b: number) => `上場前からの株主：保有株の${p}%（持ち分が0.5%を超える株主は${b}%）`,
    eventT: '決算発表に合わせて決まる解除', when: '時期',
    events: {
      fy: ['2026年通期決算の発表後、2取引日目', '役員・従業員35%、上場前からの株主12.5%（持ち分0.5%超は3.75%）'], fyAfter: ['その発表の13・27・41・55・69日後', '上場前からの株主が9.5%ずつ（持ち分0.5%超は2.85%ずつ）'],
      q1: ['2027年1〜3月期決算の発表後、2取引日目', '大半の株主の残り全部、共同創業者は最大29%、持ち分0.5%超の株主は4.2%'], q1After: ['その発表の34・48・62・76日後', '持ち分0.5%超の株主が5.6%ずつ'],
      q2: ['2027年4〜6月期決算の発表後、2取引日目', '持ち分0.5%超の株主が7%'], q2After: ['その発表の27・41・55・69・83日後', '持ち分0.5%超の株主が6.3%ずつ'],
      q3: ['2027年7〜9月期決算の発表後、2取引日目', '共同創業者を含む残り全部'],
    } as Record<EventStep['key'], [string, string]>,
    latest: (d: string) => `遅くとも${d}`, each: (n: number) => `${n}回、毎回`,
    pastT: '前回12月15日の値動き', past: `最大${shares(303, 'ja')}が解除された日でした。ANTの終値は$${PAST.close}で、前日の$${PAST.before}から${pastPct}%上昇しました。1日だけの結果なので、次の解除日の値動きを示すものではありません。`,
    faq: [
      ['ロックアップとは何ですか？', '上場前から株式を持つ人が、一定期間は売却しないとする取り決めです。アンソロピックの場合は一度にではなく、段階的に解除されます。'],
      ['アンソロピックの従業員はいつ株式を売却できますか？', '共同創業者を除く役員・従業員は、2026年11月19日から10%を売却できました。2026年通期決算の発表後2取引日目に、さらに35%が解除されます。残りは2027年1〜3月期決算の発表後で、遅くとも2027年5月17日です。'],
      ['ロックアップがすべて終わるのはいつですか？', '2027年7〜9月期決算の発表後2取引日目です。遅くとも2027年11月18日に終わります。'],
      ['アンソロピックの決算発表日はいつですか？', `${longDate(ANT_CHECKED, 'ja')}に確認した時点で、会社は最初の決算発表日を公表していません。`],
      ['ロックアップが解除されると株価は下がりますか？', '売却できる株式は増えますが、必ず売られるわけではなく、日程も事前に知られています。株価は上がることも下がることもあります。'],
    ],
    source: `2026年11月18日付の最終目論見書をまとめた複数の資料を、${longDate(ANT_CHECKED, 'ja')}に照合しました。届出書の原文とは直接照合できていません。引受会社がこれより早く解除する場合もあります。`, filing: '最終目論見書の原文を見る（SEC、英語）',
    earnings: 'アンソロピック(ANT)の決算発表日', why: 'アンソロピック(ANT)の株価が動いた理由', dateNote: '日付はすべて米国の日付です。',
  },
};
