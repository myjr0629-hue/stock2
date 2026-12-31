// 종목별 액면분할 기록 — /stock-split-history/<종목>. 저장 자료만 쓰는 순수 함수. (2026-12-27)
//   기록은 splitHistory.json(회사 자료와 분할 이력 사이트 두 갈래 대조), 예정 분할은 stockSplits2027.json, 가격은 yearReturns2026.json(정규장 종가).
import raw from '@/data/splitHistory.json';
import type { Loc } from '@/lib/earningsWeek';
import { SPLIT_COPY, longDate, ratioText, stockSplits } from '@/lib/seo/stockSplits';
import { dayText, stockName, usd, yearReturns } from '@/lib/seo/yearReturns';

/** before = 분할 바로 전 거래일 종가(조정 전). 두 출처가 맞는 것만 */
export type Past = { date: string; ratio: string; before?: number; /** 날짜를 한 출처로만 확인 — 연도만 보인다 */ y?: 1 };
export const pastDate = (p: Past, l: Loc) => (p.y ? { en: p.date.slice(0, 4), ko: `${p.date.slice(0, 4)}년`, ja: `${p.date.slice(0, 4)}年` }[l] : longDate(p.date, l));
const D = raw as unknown as { checked: string; rows: Record<string, Past[]> };
/** 상장한 회사의 기록(모음 화면은 이것만) */
export const LISTED_SPLITS: readonly string[] = Object.keys(D.rows);
/** 상장 «전»에만 나눈 회사 — SpaceX. 2022년 10:1(CNBC 가 본 사내 메일), 2026년 5월 5:1(6월 말 분기 보고서·블룸버그). 확인일 2027-01-01, 거래소 분할 기록 0 */
const PRE_IPO: Record<string, Past[]> = { SPCX: [{ date: '2026-05-01', ratio: '5:1', y: 1 }, { date: '2022-02-01', ratio: '10:1', y: 1 }] };
export const isPreIpo = (t: string) => Object.hasOwn(PRE_IPO, t);
const rowsOf = (t: string) => D.rows[t] ?? PRE_IPO[t];
export const SPLIT_TICKERS: readonly string[] = [...LISTED_SPLITS, ...Object.keys(PRE_IPO)];
export const isSplitTicker = (t: string) => rowsOf(t) != null && Object.hasOwn({ ...D.rows, ...PRE_IPO }, t);
/** 주소에는 점을 쓰지 않는다(점이 든 주소는 언어 처리에서 빠진다) — BRK.B ↔ BRK-B */
export const splitPath = (l: string, t: string) => `/${l}/stock-split-history/${t.replace('.', '-')}`;
export const splitSymbol = (s: string) => decodeURIComponent(s).toUpperCase().replace('-', '.');
const parts = (r: string) => r.split(':').map(Number) as [number, number];
const num = (n: number) => { const x = Math.round(n * 100) / 100; return x.toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 0 : 2 }); };
/** 사람들이 검색창에 치는 이름 — 정식 이름과 다른 것만 */
const SAY: Record<string, Partial<Record<Loc, string>>> = {
  COST: { en: 'Costco' }, META: { en: 'Meta' }, GOOGL: { en: 'Google', ko: '구글', ja: 'グーグル' }, PLTR: { en: 'Palantir', ja: 'パランティア' }, AMD: { en: 'AMD' }, MU: { en: 'Micron' },
  SMCI: { en: 'Super Micro' }, CMG: { en: 'Chipotle', ko: '치폴레', ja: 'チポトレ' }, 'BRK.B': { en: 'Berkshire Hathaway', ko: '버크셔 해서웨이', ja: 'バークシャー・ハサウェイ' },
  SPCX: { en: 'SpaceX', ko: '스페이스X', ja: 'スペースX' },
  ORLY: { en: "O'Reilly", ko: '오라일리', ja: 'オライリー' },
};
/** 「엔비디아(NVDA)」에서 이름만 */
export const bareName = (t: string, l: Loc) => SAY[t]?.[l] ?? stockName(t, l).replace(/\s*\([A-Z.]+\)$/, '');
/** 다른 화면에서 거는 링크 문구 — 기록이 없는 종목은 null */
export const splitLink = (t: string, l: Loc) => (isSplitTicker(t) ? { en: `${bareName(t, l)} stock split history`, ko: `${bareName(t, l)} 액면분할 역사`, ja: `${bareName(t, l)}の株式分割の履歴` }[l] : null);
const fullName = (t: string, l: Loc) => { const n = bareName(t, l); return n === t ? n : `${n}${l === 'en' ? ' ' : ''}(${t})`; };

export function splitHistory(t: string, now = Date.now()) {
  const past = [...rowsOf(t)!].sort((a, b) => b.date.localeCompare(a.date)), price = yearReturns().ranks.find((r) => r.t === t)?.to ?? (isPreIpo(t) ? 135 : undefined);   // 상장 전 분할만 있는 회사는 공모가 — 문구는 SPCX_HIST 가 따로 쓴다
  if (price == null) throw new Error(`가격 없음 ${t}`);
  const factor = past.reduce((s, x) => { const [a, b] = parts(x.ratio); return (s * a) / b; }, 1), forward = past.filter((x) => { const [a, b] = parts(x.ratio); return a > b; });
  return { t, past, forward, reverse: past.filter((x) => !forward.includes(x)), factor, price, one: price * factor, next: stockSplits(now).up.find((s) => s.t === t) ?? null, asOf: yearReturns().asOf, checked: D.checked };
}
export const afterPrice = (p: Past) => { const [a, b] = parts(p.ratio); return p.before == null ? null : (p.before * b) / a; };

export type HistFacts = { t: string; name: string; full: string; n: number; rev: number; last: string; lastR: string; shares: string; one: string; price: string; asOf: string; checked: string; next: string; nextD: string; meta: boolean; old: boolean; before: string; after: string; list: string };
export function histFacts(t: string, l: Loc, now = Date.now()): HistFacts {
  const h = splitHistory(t, now), f = h.forward[0], a = f ? afterPrice(f) : null;
  return { t, name: bareName(t, l), full: fullName(t, l), n: h.forward.length, rev: h.reverse.length, last: f ? longDate(f.date, l) : '', lastR: f ? ratioText(f.ratio, l) : '', shares: num(h.factor), one: usd(h.one), price: usd(h.price), asOf: dayText(h.asOf, l), checked: longDate(h.checked, l),
    next: h.next ? ratioText(h.next.ratio, l) : '', nextD: h.next ? longDate(h.next.date, l) : '', meta: t === 'META', old: h.past.some((x) => x.y), before: f?.before ? usd(f.before) : '', after: a ? usd(a) : '', list: h.forward.map((x) => `${pastDate(x, l)} ${l === 'ja' ? '（' : '('}${ratioText(x.ratio, l)}${l === 'ja' ? '）' : ')'}`).join(l === 'ja' ? '、' : ', ') };
}

type Copy = {
  link: string; hubT: string; kicker: string; title: (a: HistFacts) => string; h1: (a: HistFacts) => string; desc: (a: HistFacts) => string; lead: (a: HistFacts) => string;
  stats: (a: HistFacts) => [string, string][]; listT: string; col: [string, string]; price: (b: string, a: string) => string; rev: string; none: string; note: (a: HistFacts) => string;
  nextT: (a: HistFacts) => string; next: (a: HistFacts) => string;
  faqT: string; faq: (a: HistFacts) => [string, string][]; appT: (a: HistFacts) => string; app: string; appNote: string; all: string; others: string; disc: string;
};
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
export const HIST_COPY: Record<Loc, Copy> = {
  en: {
    link: 'split history', hubT: 'Split history by company', kicker: 'Stock split history', title: (a) => (a.n ? `${a.name} Stock Split 2027? Split History, Dates and Ratios` : `${a.name} Stock Split 2027? Has It Ever Split`), h1: (a) => `${a.full} stock split history`,
    desc: (a) => `${a.n ? `${a.name} stock has split ${times(a.n)}, ${a.n > 1 ? 'most recently ' : ''}${a.lastR} on ${a.last}` : `${a.name} stock has never split`}. ${a.next ? `Next: ${a.next} on ${a.nextD}.` : a.meta ? 'A Class C share dividend is on hold.' : `No new split announced as of ${a.checked}.`}`,
    lead: (a) => (a.n ? `${a.name} has split its stock ${times(a.n)}. The latest was ${a.lastR}, and shares first traded at the split price on ${a.last}.` : `${a.name} has not split its stock since it went public.`),
    stats: (a) => (a.n ? [['1 original share is now', `${a.shares} shares`], ['Worth at the latest close', a.one]] : [['Latest close', a.price], ['Splits so far', '0']]), listT: 'Every split', col: ['First day at the split price', 'Ratio'], price: (b, a) => `Close before ${b} → ${a} after the split`, rev: 'Reverse split', none: 'No splits.', note: (a) => `Prices use the ${a.asOf} close. Spin-offs and small stock dividends are not counted as splits.${a.old ? ' Only the year is shown where sources list different dates.' : ''}${a.t === 'GOOGL' ? ' The 2014 split was paid in non-voting Class C shares (GOOG), and those are counted here too.' : ''}`,
    nextT: (a) => `Will ${a.name} stock split in 2027?`, next: (a) => (a.next ? `Yes. ${a.name} has announced a ${a.next} split, with the first day of split trading on ${a.nextD}.` : a.meta ? SPLIT_COPY.en.meta : `${a.name} had not announced one as of ${a.checked}. The stock closed at ${a.price} on ${a.asOf}. Nobody can know before the company says so.`),
    faqT: 'Questions', faq: (a) => [
      ...(a.n ? [[`How many times has ${a.name} stock split?`, `${times(a.n)[0]!.toUpperCase()}${times(a.n).slice(1)}: ${a.list}.${a.rev ? ` It also did ${a.rev === 1 ? 'one reverse split' : `${a.rev} reverse splits`}.` : ''}`] as [string, string]] : []),
      ...(a.before ? [[`What was the price before the last ${a.name} split?`, `The stock closed at ${a.before} the day before. After the ${a.lastR} split, that equals ${a.after}.`] as [string, string]] : []),
      ...(a.n ? [[`What would 1 original ${a.name} share be today?`, `${a.shares} shares, worth ${a.one} at the ${a.asOf} close. Dividends are not included.`] as [string, string]] : []),
      ['Does a split change the value of my shares?', 'No. You own more shares, each worth proportionally less, so the total is the same on that day.'],
    ],
    appT: (a) => `See why ${a.name} moved, in one line`, app: 'Get the free app', appNote: 'iPhone and Android', all: 'Upcoming stock splits in 2027', others: 'Other companies', disc: 'Information only. Not investment advice.',
  },
  ko: {
    link: '액면분할 기록', hubT: '종목별 액면분할 기록', kicker: '액면분할 기록', title: (a) => (a.n ? `${a.name} 액면분할 역사와 2027년 예정: 날짜·비율${a.before ? '·분할 전 주가' : ''}` : `${a.name} 액면분할, 한 적 있나요? 2027년 예정까지`), h1: (a) => `${a.full} 액면분할 역사`,
    desc: (a) => `${a.n ? `${a.name} 주식은 지금까지 ${a.n}번 액면분할했고, 마지막은 ${a.last} ${a.lastR}입니다` : `${a.name} 주식은 상장 뒤 액면분할한 적이 없습니다`}. ${a.next ? `다음 분할은 ${a.nextD} ${a.next}입니다.` : a.meta ? '클래스 C 주식 배당은 보류 중입니다.' : `${a.checked} 기준으로 새로 발표한 분할은 없습니다.`}`,
    lead: (a) => (a.n ? `지금까지 ${a.n}번 액면분할했습니다. 가장 최근은 ${a.lastR}이며, ${a.last}부터 분할된 가격으로 거래했습니다.` : '상장한 뒤로 액면분할을 한 적이 없습니다.'),
    stats: (a) => (a.n ? [['처음 1주는 지금', `${a.shares}주`], ['최근 종가로 계산하면', a.one]] : [['최근 종가', a.price], ['지금까지 분할', '0번']]), listT: '분할 기록 전체', col: ['분할된 가격으로 거래한 첫날', '비율'], price: (b, a) => `직전 종가 ${b} → 분할 뒤 ${a}`, rev: '주식 병합', none: '분할 기록이 없습니다.', note: (a) => `주가는 ${a.asOf} 종가입니다. 기업분리와 소액 주식배당은 분할로 세지 않았습니다.${a.old ? ' 자료마다 날짜가 다른 오래된 분할은 연도만 적었습니다.' : ''}${a.t === 'GOOGL' ? ' 2014년에는 의결권 없는 클래스 C 주식(GOOG)을 나눠 주는 방식이었고, 그 주식도 함께 셌습니다.' : ''}`,
    nextT: (a) => `${a.name}, 2027년에 액면분할하나요?`, next: (a) => (a.next ? `발표했습니다. 비율은 ${a.next}이고, ${a.nextD}부터 분할된 가격으로 거래합니다.` : a.meta ? SPLIT_COPY.ko.meta : `${a.checked} 기준으로 발표한 계획이 없습니다. ${a.asOf} 종가는 ${a.price}입니다. 회사가 발표하기 전에는 알 수 없습니다.`),
    faqT: '자주 묻는 질문', faq: (a) => [
      ...(a.n ? [[`${a.name} 액면분할은 몇 번 했나요?`, `${a.n}번입니다. ${a.list}${a.rev ? `. 주식을 합치는 병합도 ${a.rev}번 했습니다.` : ''}`] as [string, string]] : []),
      ...(a.before ? [[`${a.name}의 마지막 분할 전 가격은 얼마였나요?`, `분할 바로 전 거래일 종가는 ${a.before}입니다. ${a.lastR}로 나눈 뒤 가격으로는 ${a.after}입니다.`] as [string, string]] : []),
      ...(a.n ? [[`${a.name} 1주를 처음부터 들고 있었다면 지금 몇 주인가요?`, `${a.shares}주이고, ${a.asOf} 종가로 ${a.one}입니다. 배당은 넣지 않았습니다.`] as [string, string]] : []),
      ['액면분할을 하면 내 주식 가치가 달라지나요?', '달라지지 않습니다. 주식 수가 늘어난 만큼 1주의 가격이 내려가므로 그날의 전체 금액은 같습니다.'],
    ],
    appT: () => '내 종목이 왜 움직였는지 한 줄로 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드', all: '미국 주식 액면분할 2027 예정 일정', others: '다른 종목', disc: '정보 제공용이며 투자 조언이 아닙니다.',
  },
  ja: {
    link: '株式分割の履歴', hubT: '銘柄別の株式分割の履歴', kicker: '株式分割の履歴', title: (a) => (a.n ? `${a.name}の株式分割の履歴と2027年の予定：日付・比率${a.before ? '・分割前の株価' : ''}` : `${a.name}は株式分割したことがある？2027年の予定は`), h1: (a) => `${a.full} 株式分割の履歴`,
    desc: (a) => `${a.n ? `${a.name}の株式分割はこれまで${a.n}回。直近は${a.last}の${a.lastR}です` : `${a.name}は上場後、株式分割をしたことがありません`}。${a.next ? `次の分割は${a.nextD}の${a.next}です。` : a.meta ? 'クラスC株の配当は保留中です。' : `${a.checked}時点で新しい分割の発表はありません。`}`,
    lead: (a) => (a.n ? `これまでに${a.n}回、株式分割をしました。直近は${a.lastR}で、${a.last}から分割後の株価で取引されました。` : '上場後、株式分割をしたことはありません。'),
    stats: (a) => (a.n ? [['最初の1株は現在', `${a.shares}株`], ['直近の終値で計算すると', a.one]] : [['直近の終値', a.price], ['これまでの分割', '0回']]), listT: 'すべての分割', col: ['分割後の株価で取引した初日', '比率'], price: (b, a) => `直前の終値 ${b} → 分割後 ${a}`, rev: '株式併合', none: '分割の記録はありません。', note: (a) => `株価は${a.asOf}の終値です。スピンオフと少額の株式配当は分割に数えていません。${a.old ? '資料によって日付が異なる古い分割は、年だけを記載しています。' : ''}${a.t === 'GOOGL' ? '2014年は議決権のないクラスC株（GOOG）を配る方式で、その株数も含めています。' : ''}`,
    nextT: (a) => `${a.name}は2027年に株式分割しますか？`, next: (a) => (a.next ? `発表しました。比率は${a.next}で、${a.nextD}から分割後の株価で取引されます。` : a.meta ? SPLIT_COPY.ja.meta : `${a.checked}時点で発表された計画はありません。${a.asOf}の終値は${a.price}です。会社が発表するまでは分かりません。`),
    faqT: 'よくある質問', faq: (a) => [
      ...(a.n ? [[`${a.name}の株式分割は何回ですか？`, `${a.n}回です。${a.list}。${a.rev ? `株式併合も${a.rev}回ありました。` : ''}`] as [string, string]] : []),
      ...(a.before ? [[`${a.name}の直近の分割前の株価は？`, `分割直前の取引日の終値は${a.before}です。${a.lastR}に分割した後の株価では${a.after}になります。`] as [string, string]] : []),
      ...(a.n ? [[`${a.name}を最初に1株買っていたら、今は何株ですか？`, `${a.shares}株で、${a.asOf}の終値では${a.one}です。配当は含みません。`] as [string, string]] : []),
      ['株式分割で保有株の価値は変わりますか？', '変わりません。株数が増えた分だけ1株の値段が下がるため、その日の合計額は同じです。'],
    ],
    appT: () => '保有銘柄が動いた理由を一行で見る', app: '無料アプリを入手', appNote: 'iPhone・Android', all: '2027年の米国株の株式分割予定', others: 'ほかの銘柄', disc: '情報提供のみを目的とし、投資助言ではありません。',
  },
};

/** SpaceX 전용 문구 — 분할이 모두 상장 전이라 «분할 전 종가»·«처음 1주의 지금 값»을 쓰지 않는다 */
const SPCX_HIST: Record<Loc, Partial<Copy>> = {
  en: {
    title: () => 'SpaceX Stock Split History: 5-for-1 in 2026, 10-for-1 in 2022',
    desc: () => 'SpaceX (SPCX) split its stock twice before the IPO: 10-for-1 in 2022 and 5-for-1 in May 2026. It has not split since listing, and no 2027 split was announced as of January 1.',
    lead: () => 'SpaceX has split its stock twice, both times while it was still private. It has not split since it began trading on Nasdaq on June 12, 2026.',
    stats: () => [['1 share from before 2022 is now', '50 shares'], ['Splits since the IPO', '0']], col: ['Year', 'Ratio'],
    note: () => 'Sources: the 2026 split is in SpaceX’s quarterly report for June 2026. The 2022 split was reported by CNBC from a company email. Both applied to private shares, so there is no market price from before the split.',
    next: () => 'SpaceX had not announced one as of January 1, 2027. Nobody can know before the company says so.',
    faq: () => [
      ['Has SpaceX stock split?', 'Yes, twice, both before it went public: 10-for-1 in February 2022 and 5-for-1 in May 2026.'],
      ['Is the $135 IPO price before or after the split?', 'After. The 5-for-1 split came in May 2026 and the shares were sold at $135 in June. Without that split, the same stake would have been one share at $675.'],
      ['What did the splits do to the price?', 'In 2022 SpaceX’s share value went from $560 to $56. In 2026 it went from $526.59 to $105.32, according to news reports. These were company valuations, not market prices.'],
      ['Does a split change the value of my shares?', 'No. You own more shares, each worth proportionally less, so the total is the same on that day.'],
    ],
  },
  ko: {
    title: () => '스페이스X 액면분할 역사: 2026년 5대 1, 2022년 10대 1',
    desc: () => '스페이스X(SPCX)는 상장 전에 두 번 액면분할했습니다. 2022년 10대 1, 2026년 5월 5대 1입니다. 상장 뒤에는 한 적이 없고, 2027년 1월 1일 기준으로 새로 발표한 분할도 없습니다.',
    lead: () => '지금까지 두 번 액면분할했고, 두 번 모두 상장하기 전이었습니다. 2026년 6월 12일 나스닥에서 거래를 시작한 뒤로는 한 적이 없습니다.',
    stats: () => [['2022년 이전의 1주는 지금', '50주'], ['상장 뒤 분할', '0번']], col: ['연도', '비율'],
    note: () => '2026년 분할은 스페이스X의 2026년 6월 분기 보고서에, 2022년 분할은 사내 메일을 확인한 CNBC 보도에 나옵니다. 모두 비상장 주식일 때라 분할 전 시장 가격은 없습니다.',
    next: () => '2027년 1월 1일 기준으로 발표한 계획이 없습니다. 회사가 발표하기 전에는 알 수 없습니다.',
    faq: () => [
      ['스페이스X는 액면분할을 했나요?', '네, 상장 전에 두 번 했습니다. 2022년 2월 10대 1, 2026년 5월 5대 1입니다.'],
      ['공모가 135달러는 분할 전 가격인가요, 후 가격인가요?', '분할 후 가격입니다. 2026년 5월에 5대 1로 나눈 다음, 6월에 1주 135달러로 공모했습니다. 나누지 않았다면 같은 몫이 1주 675달러였습니다.'],
      ['분할로 1주 가격은 얼마나 달라졌나요?', '보도에 따르면 2022년에는 560달러에서 56달러로, 2026년에는 526.59달러에서 105.32달러로 바뀌었습니다. 시장 가격이 아니라 비상장 때 평가한 값입니다.'],
      ['액면분할을 하면 내 주식 가치가 달라지나요?', '달라지지 않습니다. 주식 수가 늘어난 만큼 1주의 가격이 내려가므로 그날의 전체 금액은 같습니다.'],
    ],
  },
  ja: {
    title: () => 'スペースXの株式分割の履歴：2026年に1対5、2022年に1対10',
    desc: () => 'スペースX(SPCX)は上場前に2回、株式分割をしました。2022年に1株を10株、2026年5月に1株を5株です。上場後の分割はなく、2027年1月1日時点で新しい分割の発表もありません。',
    lead: () => 'これまでに2回、株式分割をしました。どちらも上場前です。2026年6月12日にナスダックで取引が始まってからは、一度もありません。',
    stats: () => [['2022年より前の1株は現在', '50株'], ['上場後の分割', '0回']], col: ['年', '比率'],
    note: () => '2026年の分割はスペースXの2026年6月期の四半期報告書に、2022年の分割は社内メールを確認したCNBCの報道に記載があります。どちらも未上場の時期で、分割前の市場価格はありません。',
    next: () => '2027年1月1日時点で発表された計画はありません。会社が発表するまでは分かりません。',
    faq: () => [
      ['スペースXは株式分割をしましたか？', 'はい、上場前に2回しました。2022年2月に1株を10株、2026年5月に1株を5株に分割しました。'],
      ['公募価格の135ドルは分割前ですか、分割後ですか？', '分割後の価格です。2026年5月に1株を5株に分割し、6月に1株135ドルで公募しました。分割しなければ、同じ持ち分は1株675ドルでした。'],
      ['分割で1株の価格はどう変わりましたか？', '報道によると、2022年は560ドルから56ドルに、2026年は526.59ドルから105.32ドルになりました。市場価格ではなく、未上場時の評価額です。'],
      ['株式分割で保有株の価値は変わりますか？', '変わりません。株数が増えた分だけ1株の値段が下がるため、その日の合計額は同じです。'],
    ],
  },
};
export const histCopy = (l: Loc, t: string): Copy => (isPreIpo(t) ? { ...HIST_COPY[l], ...SPCX_HIST[l] } : HIST_COPY[l]);
