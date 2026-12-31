// 「미국 주식 액면분할 2027」 — 발표된 예정 분할, 2026년에 끝난 분할, S&P 500 주가 상위 30종목과 마지막 분할. 저장 자료만 쓰는 순수 함수. (2026-12-27)
//   분할은 stockSplits2027.json(회사 발표·분할 달력 두 갈래 대조), 가격은 yearReturns2026.json(정규장 종가).
//   새 분할이 발표되면 upcoming 에 한 줄 추가한다. 시행일이 지나면 화면이 저절로 «끝난 분할»로 옮긴다.
import raw from '@/data/stockSplits2027.json';
import type { Loc } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';
import { SP500, dayText, stockName, usd, yearReturns } from '@/lib/seo/yearReturns';

/** 비율은 새 주식 수:옛 주식 수(10:1 = 1주가 10주로) */
export type Split = { t: string; name?: string; ratio: string; date: string };
type Data = { checked: string; upcoming: Split[]; done: Split[]; reverse: Split[]; reverseUp: Split[]; last: Record<string, { year: number; ratio: string } | null> };
const D = raw as unknown as Data, TOP = 30;
export type Pricey = { t: string; price: number; last: { year: number; ratio: string } | null };

export function stockSplits(now = Date.now()) {
  const today = etDateOf(now), up = D.upcoming.filter((s) => s.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const done = [...D.upcoming.filter((s) => s.date < today), ...D.done].sort((a, b) => b.date.localeCompare(a.date));
  const Y = yearReturns(undefined, SP500), pricey: Pricey[] = [...Y.ranks].sort((a, b) => b.to - a.to).slice(0, TOP).map((r) => {
    if (!(r.t in D.last)) throw new Error(`마지막 분할 자료 없음 ${r.t}`); return { t: r.t, price: r.to, last: D.last[r.t]! };
  });
  return { up, done, reverse: D.reverse, reverseUp: D.reverseUp, pricey, asOf: Y.asOf, checked: D.checked, never: pricey.filter((r) => !r.last).length };
}
export const splitName = (s: { t: string; name?: string }, l: Loc) => { const n = stockName(s.t, l); return n === s.t && s.name ? `${s.name}${l === 'en' ? ' ' : ''}(${s.t})` : n; };
export const longDate = (d: string, l: Loc) => { const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return l === 'ko' ? `${y}년 ${m}월 ${x}일` : l === 'ja' ? `${y}年${m}月${x}日` : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)); };
export const ratioText = (r: string, l: Loc) => { const [a, b] = r.split(':'); return l === 'ko' ? `${b}주 → ${a}주` : l === 'ja' ? `${b}株→${a}株` : `${a}-for-${b}`; };

export type SplitFacts = { nUp: number; upList: string; nDone: number; doneList: string; asOf: string; checked: string; first: string; firstP: string; never: number; neverList: string; next: string; revList: string };
export function splitFacts(l: Loc, now = Date.now()): SplitFacts {
  const h = stockSplits(now), sep = l === 'ja' ? '、' : ', ', n = h.up[0], one = (s: Split) => `${splitName(s, l)} ${ratioText(s.ratio, l)}`;
  return { nUp: h.up.length, upList: h.up.map((s) => `${one(s)}${l === 'ja' ? '（' : ' ('}${longDate(s.date, l)}${l === 'ja' ? '）' : ')'}`).join(sep), nDone: h.done.length, doneList: h.done.slice(0, 6).map(one).join(sep), asOf: dayText(h.asOf, l), checked: longDate(h.checked, l),
    first: stockName(h.pricey[0]!.t, l), firstP: usd(h.pricey[0]!.price), never: h.never, neverList: h.pricey.filter((r) => !r.last).slice(0, 5).map((r) => stockName(r.t, l)).join(sep), next: n ? one(n) : '',
    revList: h.reverseUp.map((s) => `${one(s)}${l === 'ja' ? '（' : ' ('}${dayText(s.date, l)}${l === 'ja' ? '）' : ')'}`).join(sep) };
}

type Copy = {
  link: string; kicker: string; title: (a: SplitFacts) => string; h1: string; desc: (a: SplitFacts) => string; lead: (a: SplitFacts) => string;
  upT: string; upC: [string, string]; none: (a: SplitFacts) => string; upN: (a: SplitFacts) => string;
  metaT: string; meta: string; metaSrc: string;
  prT: string; prP: string; prC: [string, string]; last: (y: number, r: string) => string; never: string; prN: (a: SplitFacts) => string;
  appT: string; app: string; appNote: string; doneT: string; doneC: [string, string]; doneN: string; revT: string; revUpT: string; revUpP: string; revUpN: string;
  faqT: string; faq: (a: SplitFacts) => [string, string][]; more: string; disc: string;
};
export const SPLIT_COPY: Record<Loc, Copy> = {
  en: {
    link: 'Stock splits 2027', kicker: 'Split calendar', title: () => 'Upcoming Stock Splits 2027: Dates, Ratios and Reverse Splits', h1: 'Stock splits 2027',
    desc: (a) => `${a.nUp ? `Upcoming US stock splits with ratios and dates, starting with ${a.next}` : `As of ${a.checked}, no large US company has a split date set, and Meta’s is on hold`}. Reverse splits set for January: Chegg, iQIYI, Redwood Trust. Plus every large split of 2026.`,
    lead: (a) => (a.nUp ? `These large US-listed companies have announced a split that has not happened yet, checked on ${a.checked}.` : `As of ${a.checked}, we found no large US-listed company with a split date set. Meta’s plan is on hold. New splits are added here once a company announces them.`),
    upT: 'Announced and still to come', upC: ['Stock · first day at the split price', 'Ratio'], none: () => 'No dates set right now.', upN: () => 'Forward splits by US-listed companies worth about $2 billion or more, not foreign shares traded over the counter. Dates come from company announcements and can change.',
    metaT: 'Is Meta stock splitting in 2027?', meta: 'Not on a set date. In October 2026, Meta’s board declared a one-time dividend of one non-voting Class C share for every share held, which works much like a 2-for-1 split. Shareholders sued, and Meta agreed not to issue the new shares until the trial is over. The trial is scheduled to start on April 19, 2027.', metaSrc: 'Source: Meta’s SEC filings of October 21 and November 23, 2026.',
    prT: 'The 30 highest-priced S&P 500 stocks', prP: 'A high share price is the most common reason to split, but it does not mean a split is coming. Only an announcement does.', prC: ['Stock · last split', 'Price'], last: (y, r) => `${r} in ${y}`, never: 'No split on record', prN: (a) => `Prices are the ${a.asOf} close. Reverse splits are not counted as a last split.`,
    appT: 'See why your stocks moved, in one line', app: 'Get the free app', appNote: 'iPhone and Android', doneT: 'Large splits completed in 2026', doneC: ['Stock · first day at the split price', 'Ratio'], doneN: 'S&P 500 and Nasdaq-100 companies, plus others worth about $10 billion or more.', revT: 'Reverse splits by large companies in 2026',
    revUpT: 'Reverse splits set for January 2027', revUpP: 'A reverse split turns several shares into one, so the price goes up and the share count goes down by the same factor. Your total value does not change on that day.', revUpN: 'Only splits we confirmed in company announcements. iQIYI is changing its ADS ratio, which works like a 1-for-20 reverse split, on or around January 20. Many smaller companies also have reverse splits planned. Dates can change.',
    faqT: 'Questions', faq: (a) => [
      ['Which stocks will split in 2027?', a.nUp ? `Announced so far: ${a.upList}.` : `As of ${a.checked}, none of the large companies we checked has a date set, and Meta’s plan is on hold. Companies usually announce a split a few weeks before it happens.`],
      ['Which stocks have a reverse split in January 2027?', `Confirmed by the companies: ${a.revList}.`],
      ['Which stocks might split next?', `Nobody knows until a company announces it. Among the 30 highest-priced S&P 500 stocks, ${a.never} have no split on record, including ${a.neverList}. ${a.first} is the most expensive at ${a.firstP}.`],
      ['Which big stocks split in 2026?', `The most recent are ${a.doneList}.`],
      ['Does a stock split make me richer?', 'No. In a 10-for-1 split, 1 share at $1,000 becomes 10 shares at $100. The value is the same on that day. It only makes a single share cheaper to buy.'],
    ], more: 'More', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '미국 주식 액면분할 2027', kicker: '액면분할 일정', title: () => '미국 주식 액면분할·병합 2027 예정 일정과 비율', h1: '미국 주식 액면분할 2027',
    desc: (a) => `${a.nUp ? `${a.next} 등 발표된 미국 주식 액면분할 예정일과 비율입니다` : `${a.checked} 기준으로 액면분할 날짜가 정해진 미국 대형주는 없고, 메타의 계획은 보류 중입니다`}. 1월에 예정된 병합(체그, 아이치이, 레드우드 트러스트)과 2026년에 끝난 대형주 분할도 함께 볼 수 있습니다.`,
    lead: (a) => (a.nUp ? `액면분할을 발표했고 아직 시행하지 않은 미국 상장 대형주입니다. ${a.checked}에 확인했습니다.` : `${a.checked} 기준으로 액면분할 날짜가 정해진 미국 대형주를 찾지 못했습니다. 메타의 계획은 보류 중입니다. 회사가 새로 발표하면 여기에 추가합니다.`),
    upT: '발표된 예정 분할', upC: ['종목 · 분할된 가격으로 거래하는 첫날', '비율'], none: () => '지금 날짜가 정해진 것은 없습니다.', upN: () => '시가총액이 약 20억 달러 이상인 미국 상장 회사의 정방향 분할이며, 장외에서 거래하는 해외 주식은 뺐습니다. 날짜는 회사 발표 기준이며 바뀔 수 있습니다.',
    metaT: '메타는 2027년에 액면분할하나요?', meta: '날짜가 정해지지 않았습니다. 메타 이사회는 2026년 10월에 보유 주식 1주마다 의결권 없는 클래스 C 주식 1주를 한 번 나눠 주기로 했습니다. 1주를 2주로 나누는 것과 효과가 비슷합니다. 그러나 주주들이 소송을 냈고, 메타는 재판이 끝날 때까지 새 주식을 발행하지 않기로 했습니다. 재판은 2027년 4월 19일에 시작할 예정입니다.', metaSrc: '출처: 메타가 2026년 10월 21일과 11월 23일에 미국 증권거래위원회에 낸 공시',
    prT: 'S&P 500에서 주가가 가장 높은 30종목', prP: '주가가 높으면 액면분할을 할 이유가 생기지만, 곧 분할한다는 뜻은 아닙니다. 회사가 발표해야 정해집니다.', prC: ['종목 · 마지막 분할', '주가'], last: (y, r) => `${y}년 ${r}`, never: '분할 기록 없음', prN: (a) => `주가는 ${a.asOf} 종가입니다. 주식을 합치는 병합은 마지막 분할로 세지 않았습니다.`,
    appT: '내 종목이 왜 움직였는지 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', doneT: '2026년에 끝난 대형주 분할', doneC: ['종목 · 분할된 가격으로 거래한 첫날', '비율'], doneN: 'S&P 500과 나스닥 100 종목, 그 밖에 시가총액이 약 100억 달러 이상인 회사입니다.', revT: '2026년 대형주의 주식 병합',
    revUpT: '2027년 1월에 예정된 주식 병합', revUpP: '병합은 여러 주를 1주로 합치는 것입니다. 주식 수가 줄어든 만큼 주가가 오르므로 그날 내 주식의 총액은 그대로입니다.', revUpN: '회사 발표로 확인한 것만 넣었습니다. 아이치이는 미국 예탁증서(ADS) 비율을 바꾸는 방식이며 20주를 1주로 합치는 것과 같고, 1월 20일 전후로 시행됩니다. 이 밖에 작은 회사들의 병합도 여럿 있습니다. 날짜는 바뀔 수 있습니다.',
    faqT: '자주 묻는 질문', faq: (a) => [
      ['2027년에 액면분할하는 미국 주식은 무엇인가요?', a.nUp ? `지금까지 발표된 것은 ${a.upList}입니다.` : `${a.checked} 기준으로 확인한 대형주 가운데 날짜가 정해진 곳은 없고, 메타의 계획은 보류 중입니다. 회사들은 보통 시행 몇 주 전에 발표합니다.`],
      ['2027년 1월에 주식을 병합하는 미국 회사는 어디인가요?', `회사가 발표한 것은 ${a.revList}입니다.`],
      ['다음에 분할할 만한 종목은 무엇인가요?', `회사가 발표하기 전에는 알 수 없습니다. S&P 500에서 주가가 가장 높은 30종목 가운데 분할 기록이 없는 종목은 ${a.neverList} 등 ${a.never}개입니다. 가장 비싼 종목은 ${a.first}, ${a.firstP}입니다.`],
      ['2026년에 액면분할한 대형주는 무엇인가요?', `최근 순서로 ${a.doneList}입니다.`],
      ['액면분할을 하면 내 돈이 늘어나나요?', '아닙니다. 1주를 10주로 나누면 1,000달러짜리 1주가 100달러짜리 10주가 됩니다. 그날의 가치는 같습니다. 1주를 사는 데 드는 돈이 줄어들 뿐입니다.'],
    ], more: '더 보기', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '米国株の株式分割 2027年', kicker: '株式分割の予定', title: () => '米国株の株式分割 2027年の予定と、分割しそうな銘柄は？株価上位30', h1: '米国株の株式分割 2027年',
    desc: (a) => `${a.nUp ? `${a.next}など、発表済みの米国株の株式分割の予定日と比率です` : `${a.checked}時点で、株式分割の日付が決まった米国の大型株はなく、メタの計画は保留中です`}。1月に予定される株式併合（チェグ、アイチーイー、レッドウッド・トラスト）と、2026年に実施された大型株の分割も一覧で確認できます。`,
    lead: (a) => (a.nUp ? `株式分割を発表し、まだ実施していない米国上場の大型株です。${a.checked}に確認しました。` : `${a.checked}時点で、株式分割の日付が決まっている米国の大型株は見つかりませんでした。メタの計画は保留中です。新しい発表があればここに追加します。`),
    upT: '発表済みの分割予定', upC: ['銘柄・分割後の株価で取引する初日', '比率'], none: () => '現在、日付が決まったものはありません。', upN: () => '時価総額が約20億ドル以上の米国上場企業による株式分割で、店頭取引の外国株は含みません。日付は会社の発表によるもので、変わることがあります。',
    metaT: 'メタは2027年に株式分割しますか？', meta: '日付は決まっていません。メタの取締役会は2026年10月、保有する1株につき議決権のないクラスC株1株を一度だけ配ると決めました。1株を2株に分けるのとほぼ同じ効果です。しかし株主が訴訟を起こし、メタは裁判が終わるまで新しい株を発行しないことに同意しました。裁判は2027年4月19日に始まる予定です。', metaSrc: '出典：メタが2026年10月21日と11月23日に米証券取引委員会へ提出した開示資料',
    prT: '分割しそうな米国株は？S&P500で株価が最も高い30銘柄', prP: '株価が高いと分割の理由になりますが、近く分割するという意味ではありません。会社が発表して初めて決まります。', prC: ['銘柄・直近の分割', '株価'], last: (y, r) => `${y}年 ${r}`, never: '分割の記録なし', prN: (a) => `株価は${a.asOf}の終値です。株式併合は直近の分割に数えていません。`,
    appT: '保有銘柄が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', doneT: '2026年に実施された大型株の分割', doneC: ['銘柄・分割後の株価で取引した初日', '比率'], doneN: 'S&P500とナスダック100の銘柄、そのほか時価総額が約100億ドル以上の企業です。', revT: '2026年の大型株の株式併合',
    revUpT: '2027年1月に予定される株式併合', revUpP: '株式併合は複数の株を1株にまとめることです。株数が減った分だけ株価が上がるため、その日の保有額は変わりません。', revUpN: '会社の発表で確認できたものだけを載せています。アイチーイーは米国預託証券（ADS）の比率を変える方法で、20株を1株にまとめるのと同じ効果があり、1月20日前後に実施されます。ほかにも小型株の併合が多く予定されています。日付は変わることがあります。',
    faqT: 'よくある質問', faq: (a) => [
      ['2027年に株式分割する米国株は？', a.nUp ? `これまでに発表されたのは、${a.upList}です。` : `${a.checked}時点で確認した大型株の中に日付が決まった企業はなく、メタの計画は保留中です。通常は実施の数週間前に発表されます。`],
      ['2027年1月に株式併合をする米国企業は？', `会社が発表したのは、${a.revList}です。`],
      ['次に分割しそうな銘柄は？', `会社が発表するまでは分かりません。S&P500で株価が最も高い30銘柄のうち、分割の記録がないのは${a.neverList}など${a.never}銘柄です。最も高いのは${a.first}の${a.firstP}です。`],
      ['2026年に株式分割した大型株は？', `新しい順に、${a.doneList}です。`],
      ['株式分割で資産は増えますか？', '増えません。1株を10株に分割すると、1,000ドルの1株が100ドルの10株になります。その日の価値は同じです。1株を買うのに必要な金額が小さくなるだけです。'],
    ], more: '関連ページ', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};
