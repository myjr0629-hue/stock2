import ndx from '@/data/ndx.json';
import { tickerName } from '@/lib/app/tickerNames';
import type { Loc } from '@/lib/earningsWeek';
import { mdName } from '@/lib/seo/earningsPage';
import { krName } from '@/lib/seo/koreaHoldings';
import { bareName } from '@/lib/seo/splitHistory';
import { longDate } from '@/lib/seo/stockSplits';
import { moveText, yearReturns } from '@/lib/seo/yearReturns';

export type NdxStock = typeof ndx.members[number];
type Change = typeof ndx.changes[number];
const annual = ndx.changes.find(c => c.type === 'annual')!;
const december = ndx.changes.filter(c => c.effective === annual.effective);
// ANT는 정기 교체와 같은 날 별도로 편입됐다.
export const added = december.flatMap(c => c.added);
export const removed = december.flatMap(c => c.removed);

export function ndxName({ t, name }: NdxStock, l: Loc) {
  if (t === 'ANT') return krName('ANTHROPIC', l);
  if (t === 'SPCX') return krName(t, l).replace(/\s*\(SPCX\)$/, '');
  const local = tickerName(t, l, bareName(t, l));
  return local === t ? name : local;
}

export function ndxReturns(l: Loc) {
  const c = NDX_COPY[l], y = yearReturns();
  const pct = new Map(y.ranks.map(r => [r.t, r.pct]));
  const missing: Record<string, string> = { ANT: c.ipo, SPCX: c.ipo, HONA: c.spin, VSNT: c.spin, EA: c.private };
  const ins = new Set(ndx.changes.flatMap(row => row.added.map(s => s.t)));
  const outs = new Set(ndx.changes.flatMap(row => row.removed.map(s => s.t)));
  // 12월 교체 종목부터, 같은 해 편입 후 제외된 종목도 한 번만 표시한다.
  const first = [...added, ...removed].map(s => s.t);
  const tickers = new Set([...first, ...ins, ...outs]);
  const rows = [...tickers].map(t => ({
    t, status: ins.has(t) ? (outs.has(t) ? c.both : c.in) : c.out,
    value: pct.has(t) ? moveText(pct.get(t)!) : null, reason: missing[t] ?? c.missing,
  }));
  return { rows, asOf: longDate(y.asOf, l) };
}

export function changeDate(row: Change, l: Loc) {
  if (row.effective) return mdName(row.effective, l);
  const c = NDX_COPY[l];
  return row.removed[0].t === 'VSNT' ? c.jan : c.aug;
}

export function changeReason(row: Change, l: Loc) {
  const r = NDX_COPY[l].reasons;
  if (row.type === 'fast_entry') return r.fast;
  if (row.type === 'annual') return r.annual;
  if (row.type === 'replacement') return row.added[0].t === 'WMT' ? r.wmt : r.swap;
  if (row.added.length > 1) return r.quarter;
  if (row.added.length) return row.added[0].t === 'VSNT' ? r.comcast : r.honeywell;
  return row.removed[0].t === 'EA' ? r.ea : row.removed[0].t === 'KHC' ? r.khc : r.temporary;
}

const { memberCount: count, companyCount: companies, nextAnnual: next } = ndx;
const effective = (l: Loc) => longDate(annual.effective!, l);
const announced = (l: Loc) => mdName(annual.announced!, l);
const quarter = (l: Loc) => longDate(next.nextQuarterlyEffective, l);
const yearly = (l: Loc) => longDate(next.effective, l);

export const NDX_COPY = {
  en: {
    title: 'Nasdaq-100 Changes 2026: Stocks Added and Removed, Full List',
    h1: 'Nasdaq-100 changes in 2026', link: 'Nasdaq-100 changes and full list',
    desc: 'Anthropic, GM, Hilton, Kimberly-Clark and Medline joined the Nasdaq-100 on December 21. See which stocks left and the full list of 101 stocks.',
    date: effective('en'), lead: `Nasdaq announced the annual changes on ${announced('en')}. The index now has ${count} stocks from ${companies} companies.`,
    in: 'Added', out: 'Removed', both: 'Added, then removed', inTitle: '5 stocks added', outTitle: '5 stocks removed',
    returns: '2026 price changes for additions and removals', ticker: 'Ticker', status: 'Index change', ytd: '2026 change',
    basis: (d: string) => `Price changes from the last close of 2025 through ${d}, adjusted for splits and excluding dividends. The December changes are listed first.`,
    ipo: 'Listed in 2026', spin: 'Spun off in 2026', private: 'Taken private', missing: 'Missing prices',
    history: 'All Nasdaq-100 changes in 2026', day: 'Effective', why: 'Reason', jan: 'January', aug: 'Early Aug',
    reasons: { fast: 'Fast entry after IPO', annual: 'Annual review', quarter: 'Quarterly review', swap: 'Replacement', wmt: 'Move to Nasdaq', comcast: 'Comcast spin-off', honeywell: 'Honeywell spin-off', temporary: 'End of temporary inclusion', ea: 'Taken private', khc: 'Move to NYSE' },
    grades: '* Two sources agree on the starred dates. The sources disagree on when VSNT and EA left, so those dates are approximate.',
    members: `Full list of ${count} Nasdaq-100 stocks`, checked: 'We cross-checked the list against two sources. We could not verify it against Nasdaq’s own list.',
    faq: [
      ['When does the Nasdaq-100 change?', 'The annual review takes effect after the market closes on the third Friday in December. Nasdaq also makes quarterly adjustments in March, June and September.'],
      ['When are the next changes?', `The next quarterly adjustment is expected on ${quarter('en')} and the annual changes on ${yearly('en')}. Both dates are the first trading day after the third Friday of the month. Nasdaq has not announced them.`],
      ['How soon can a newly listed company join?', 'Under the fast entry rule in effect since May 1, 2026, a company whose market value would rank in the top 40 can join after 15 trading days. SpaceX joined on July 7 and Anthropic on December 21.'],
      ['Why are there 101 stocks?', 'Alphabet has two share classes in the index, GOOGL (Class A) and GOOG (Class C). They count as one company.'],
      ['How does it differ from the S&P 500?', 'The Nasdaq-100 tracks large non-financial companies listed on Nasdaq. The S&P 500 also includes financial companies and stocks listed on other US exchanges.'],
    ],
    source: `Sources include Nasdaq announcements. Checked ${longDate(ndx.checked, 'en')}.`,
    trademark: 'Nasdaq-100 is a trademark of Nasdaq, Inc. This page is unaffiliated with Nasdaq.',
  },
  ko: {
    title: '나스닥100 편입·제외 종목 2026 — 전체 종목 리스트',
    h1: '나스닥100 편입·제외 종목', link: '나스닥100 편입·제외 종목과 전체 목록',
    desc: '12월 21일 앤트로픽 등 5종목이 나스닥100에 들어오고 5종목이 빠졌습니다. 2026년 교체 내역과 현재 101종목을 확인하세요.',
    date: `${effective('ko')} 교체`, lead: `나스닥은 ${announced('ko')}에 정기 교체를 발표했습니다. 현재 ${count}종목(${companies}개 회사)입니다. 날짜는 모두 미국 날짜입니다.`,
    in: '편입', out: '제외', both: '편입 후 제외', inTitle: '들어온 5종목', outTitle: '나간 5종목',
    returns: '편입·제외 종목의 2026년 등락률', ticker: '티커', status: '구분', ytd: '2026년 등락률',
    basis: (d: string) => `2025년 마지막 종가와 ${d} 종가를 비교했습니다. 액면분할을 반영하고 배당은 뺐습니다. 12월 교체 종목부터 나옵니다.`,
    ipo: '2026년 상장', spin: '2026년 분할 상장', private: '비상장 전환', missing: '비교 자료 없음',
    history: '2026년 전체 교체 내역', day: '적용일', why: '이유', jan: '1월 중', aug: '8월 초',
    reasons: { fast: '상장 후 조기 편입', annual: '정기 교체', quarter: '분기 조정', swap: '수시 교체', wmt: '나스닥 이전 상장', comcast: '컴캐스트에서 분사', honeywell: '허니웰에서 분사', temporary: '임시 편입 종료', ea: '비상장 전환', khc: 'NYSE 이전 상장' },
    grades: '* 두 곳의 자료가 일치합니다. VSNT와 EA는 자료마다 제외일이 달라 대략적인 시기만 적었습니다.',
    members: `나스닥100 전체 ${count}종목`, checked: '두 곳의 자료를 대조했습니다. 나스닥 공식 목록과는 대조하지 못했습니다.',
    faq: [
      ['나스닥100 종목은 언제 바뀌나요?', '매년 12월 셋째 금요일 장이 끝난 뒤 정기 교체를 합니다. 3월, 6월, 9월에도 분기별로 조정합니다.'],
      ['다음 교체는 언제인가요?', `다음 분기 조정일은 ${quarter('ko')}, 정기 교체일은 ${yearly('ko')}로 예상합니다. 셋째 금요일 다음 거래일로 계산한 날짜이며 나스닥이 공지한 일정은 아닙니다.`],
      ['상장 직후에도 편입될 수 있나요?', '2026년 5월 1일부터 시가총액이 나스닥100 기준 40위 안에 드는 기업은 상장 후 15거래일이 지나면 편입될 수 있습니다. 스페이스X는 7월 7일, 앤트로픽은 12월 21일에 들어왔습니다.'],
      ['회사는 100개인데 왜 101종목인가요?', '알파벳 주식은 A주(GOOGL)와 C주(GOOG) 두 종류가 모두 들어 있습니다. 회사 수로는 하나입니다.'],
      ['S&P 500과 어떻게 다른가요?', '나스닥100은 나스닥에 상장된 비금융 대기업으로 구성됩니다. S&P 500에는 금융회사와 미국의 다른 거래소에 상장된 기업도 들어갑니다.'],
    ],
    source: `출처는 나스닥 발표 등이며 ${longDate(ndx.checked, 'ko')}에 확인했습니다.`,
    trademark: 'Nasdaq-100은 Nasdaq, Inc.의 상표입니다. 이 화면은 나스닥과 관계가 없습니다.',
  },
  ja: {
    title: 'ナスダック100の入れ替え銘柄 2026 — 採用・除外と全銘柄一覧',
    h1: 'ナスダック100の入れ替え銘柄', link: 'ナスダック100の入れ替えと全銘柄一覧',
    desc: '12月21日にアンソロピックなど5銘柄が採用され、5銘柄が除外されました。2026年の入れ替え履歴と現在の全101銘柄を掲載しています。',
    date: `${effective('ja')}の入れ替え`, lead: `定期入れ替えの発表は${announced('ja')}でした。現在は${companies}社の${count}銘柄で構成されています。日付はすべて米国の日付です。`,
    in: '採用', out: '除外', both: '採用後に除外', inTitle: '採用された5銘柄', outTitle: '除外された5銘柄',
    returns: '採用・除外銘柄の2026年の騰落率', ticker: 'ティッカー', status: '区分', ytd: '2026年の騰落率',
    basis: (d: string) => `2025年末と${d}の終値を比較しました。株式分割を反映し、配当は含みません。12月の入れ替え銘柄を先に掲載しています。`,
    ipo: '2026年に上場', spin: '2026年に分離上場', private: '非公開化', missing: '比較データなし',
    history: '2026年の入れ替え履歴', day: '適用日', why: '理由', jan: '1月中', aug: '8月上旬',
    reasons: { fast: '上場後の早期採用', annual: '定期入れ替え', quarter: '四半期の見直し', swap: '臨時入れ替え', wmt: 'ナスダックに上場先を変更', comcast: 'コムキャストから分離', honeywell: 'ハネウェルから分離', temporary: '一時採用の終了', ea: '非公開化', khc: 'NYSEに上場先を変更' },
    grades: '* 2つの資料で日付が一致しました。VSNTとEAの除外日は資料によって異なるため、おおよその時期を示しています。',
    members: `ナスダック100の全${count}銘柄一覧`, checked: '2つの資料を照合しました。ナスダックの公式一覧とは照合できていません。',
    faq: [
      ['ナスダック100の銘柄はいつ入れ替わりますか？', '定期入れ替えは毎年12月の第3金曜日の取引終了後です。3月、6月、9月にも四半期ごとの見直しがあります。'],
      ['次の入れ替えはいつですか？', `次の四半期の見直しは${quarter('ja')}、定期入れ替えは${yearly('ja')}に反映される見込みです。第3金曜日の翌取引日として計算した日付で、ナスダックの公式発表ではありません。`],
      ['上場してすぐに採用されることはありますか？', '2026年5月1日から、時価総額が構成企業の上位40社に入る規模なら、上場後15取引日を過ぎると早期採用の対象になります。スペースXは7月7日、アンソロピックは12月21日に採用されました。'],
      ['100社なのに、なぜ101銘柄あるのですか？', 'アルファベットはクラスA株（GOOGL）とクラスC株（GOOG）の両方が採用されているためです。'],
      ['S&P500とは何が違いますか？', 'ナスダック100はナスダック上場の大企業のうち、金融業を除いた企業で構成されます。S&P500には金融会社や米国のほかの取引所に上場する企業も含まれます。'],
    ],
    source: `ナスダックの発表などをもとに作成。${longDate(ndx.checked, 'ja')}確認。`,
    trademark: 'Nasdaq-100はNasdaq, Inc.の商標です。このページはナスダックとは関係ありません。',
  },
};
