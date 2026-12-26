// 빅테크 2027년 1~2월 실적 발표일 표 — 회사 공지(lib/earningsConfirmed)가 있으면 «확정», 없으면 실적 캘린더 저장본의 날짜를 «예정»으로. (2026-12-27 «big tech earnings dates january 2027»)
//   날짜·예상 변동폭·지난 결과는 모두 종목 실적 화면과 같은 저장본(EarningsPageSnapshot)에서 온다. 공급사 호출 없음. 모르는 칸은 모른다고 쓴다.
import { CONFIRMED_EARNINGS } from '../earningsConfirmed';
import { etDateOf } from '../marketCalendar';
import {
  actualText, assumedHour, buildEarningsPageView, clock12, companyNames, expectedText, md, mdName, slotOf, type EarningsPageSnapshot, type EpCalendarRow,
} from './earningsPage';

type Loc = 'ko' | 'en' | 'ja';
export const BIG_TECH = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA', 'TSLA', 'NFLX'] as const;
const FROM = '2027-01-01', TO = '2027-02-28';
const inWindow = (d: string) => d >= FROM && d <= TO;
const WD: Record<Loc, string> = { ko: '일월화수목금토', ja: '日月火水木金土', en: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat' };
const weekday = (ymd: string, l: Loc) => (l === 'en' ? WD.en.split(',') : [...WD[l]])[new Date(`${ymd}T12:00:00Z`).getUTCDay()];
const dayText = (ymd: string, l: Loc) => (l === 'en' ? `${weekday(ymd, l)}, ${mdName(ymd, l)}` : `${mdName(ymd, l)}(${weekday(ymd, l)})`);

const T = {
  en: {
    company: 'Company', date: 'Date (ET)', move: 'Expected move', last: 'Last report', confirmed: 'Confirmed', est: 'Estimated',
    noDate: 'No date yet', unread: 'Could not load', usDate: '', noTime: 'Time not announced', amc: 'After the close', bmo: 'Before the open', assumed: '(as last time)',
    noMove: 'Not available yet', noLast: 'No record yet', legend: 'Confirmed: announced by the company. Estimated: not announced yet and may change. Last report: options-implied move, then the actual closing move.',
  },
  ko: {
    company: '회사', date: '발표일(한국 시간)', move: '예상 변동폭', last: '지난 발표', confirmed: '확정', est: '예정',
    noDate: '아직 모름', unread: '읽지 못함', usDate: '미국 ', noTime: '시각 미정', amc: '미국 장 마감 후', bmo: '미국 장 시작 전', assumed: '(지난번 기준)',
    noMove: '아직 없음', noLast: '기록 없음', legend: '확정은 회사가 공지한 날짜, 예정은 공지 전이라 바뀔 수 있는 날짜입니다. 지난 발표는 옵션이 본 예상 변동폭과 실제 종가 변동입니다.',
  },
  ja: {
    company: '企業', date: '発表日(日本時間)', move: '予想変動幅', last: '前回の発表', confirmed: '確定', est: '予定',
    noDate: '未定', unread: '読み込めません', usDate: '米国', noTime: '時刻未定', amc: '米国引け後', bmo: '米国寄り付き前', assumed: '(前回と同じと仮定)',
    noMove: 'まだありません', noLast: '記録なし', legend: '確定は企業が発表した日付、予定は発表前のため変わる可能性がある日付です。前回の発表は、オプションの予想変動幅と実際の終値変動です。',
  },
} as const;
export const bigTechText = (l: Loc) => T[l];

export interface BigTechRow {
  ticker: string;
  name: string;
  /** 발표일(ET) — 모르면 null */
  etDate: string | null;
  status: 'confirmed' | 'est' | null;
  /** 화면 날짜 — 한국어·일본어는 현지 날짜, 시간대를 모르면 «미국 1월 27일» */
  day: string;
  /** day 가 현지 날짜인가(영어는 언제나 ET) */
  local: boolean;
  when: string;
  /** 시간대를 지난번 발표로 가정했을 때만 — «(지난번 기준)» */
  note: string;
  move: string | null;
  moveText: string;
  last: { date: string; expected: string; actual: string } | null;
  lastText: string;
}

export function bigTechRows(l: Loc, snap: EarningsPageSnapshot, nowMs: number): BigTechRow[] {
  const t = T[l], today = etDateOf(nowMs);
  const rows = BIG_TECH.map((ticker): BigTechRow => {
    const view = buildEarningsPageView(ticker, snap, nowMs);
    const notice = CONFIRMED_EARNINGS.filter((c) => c.ticker === ticker && inWindow(c.date)).sort((a, b) => a.date.localeCompare(b.date))[0];
    const r: EpCalendarRow | undefined = notice
      ? { ticker, date: notice.date, hour: notice.hour, dateStatus: 'confirmed', ...(notice.etTime ? { etTime: notice.etTime } : {}) }
      : (snap.next[ticker] ?? []).find((x) => inWindow(x.date) && x.date >= today);
    const assumed = r ? assumedHour(r) : null;
    const slot = r ? slotOf(assumed ? { ...r, hour: assumed } : r) : null;
    const time = slot && (l === 'en' ? slot.etTime && `${clock12(slot.etTime, l)} ET` : slot.localTime && clock12(slot.localTime, l));
    const graded = r ? view.history.find((h) => h.date === r.date) : undefined;
    // 이 발표의 예상 변동폭만 — 화면 모델이 다음 분기로 넘어갔으면 그 값을 여기 쓰지 않는다
    const move = graded ? expectedText(graded.expectedPct) : r && view.next?.date === r.date && view.implied ? expectedText(view.implied.pct) : null;
    const h = view.history[0];
    const last = h ? { date: md(h.date, l), expected: expectedText(h.expectedPct), actual: actualText(h.actualPct, h.expectedPct) } : null;
    return {
      ticker, name: companyNames(ticker)?.[l] ?? ticker, etDate: r?.date ?? null, status: r ? (notice ? 'confirmed' : 'est') : null,
      day: !r ? (snap.calendarOk ? t.noDate : t.unread) : slot && l !== 'en' ? dayText(slot.localDate, l) : `${t.usDate}${dayText(r.date, l)}`,
      local: l === 'en' || slot != null,
      when: !r ? '' : time || (slot ? slot.hour === 'amc' ? t.amc : t.bmo : t.noTime),
      note: slot && assumed ? t.assumed : '',
      move, moveText: move ?? (view.packOk ? t.noMove : t.unread),
      last, lastText: last ? `${last.date} ${last.expected} → ${last.actual}` : view.recordsOk ? t.noLast : t.unread,
    };
  });
  // 같은 날이면 현지 날짜를 아는 회사부터(표의 날짜가 뒤섞여 보이지 않게)
  return rows.sort((a, b) => (a.etDate ?? '9').localeCompare(b.etDate ?? '9') || Number(b.local) - Number(a.local));
}

/** 첫 문단 — 가장 가까운 발표와 확정·예정 구분을 표에서 그대로. 날짜를 하나도 모르면 그렇게 말한다 */
export function bigTechLead(l: Loc, rows: readonly BigTechRow[], nowMs: number): string {
  const today = etDateOf(nowMs);
  const dated = rows.filter((r) => r.etDate);
  if (!dated.length) {
    return { en: 'We have no report dates to show right now. Please check back shortly.', ko: '지금은 표시할 발표일이 없습니다. 잠시 뒤 다시 확인해 주세요.', ja: '現在表示できる発表日がありません。しばらくしてから再度ご確認ください。' }[l];
  }
  const t = T[l], next = dated.find((r) => r.etDate! >= today), ok = dated.filter((r) => r.status === 'confirmed').map((r) => r.name);
  // 같은 날 여러 회사가 발표하면 함께 적는다
  const names = next ? dated.filter((r) => r.day === next.day && r.status === next.status).map((r) => r.name) : [];
  const tag = next && (next.status === 'confirmed' ? t.confirmed : t.est);
  const first = !next ? '' : {
    en: `Next to report: ${names.join(', ')} on ${next.day} (${tag!.toLowerCase()}).`,
    ko: `가장 가까운 발표는 ${names.join(', ')}, ${next.local ? '한국 시간 ' : ''}${next.day}입니다(${tag}).`,
    ja: `最も近い発表は${names.join('、')}、${next.local ? '日本時間' : ''}${next.day}です(${tag})。`,
  }[l];
  const status = ok.length === rows.length
    ? { en: 'Every date in the table was announced by the company.', ko: '표의 날짜는 모두 회사가 공지했습니다.', ja: '表の日付はすべて企業が発表したものです。' }[l]
    // 확정된 회사가 방금 적은 그 회사뿐이면 이름을 되풀이하지 않는다
    : ok.length && ok.every((n) => names.includes(n))
      ? { en: 'The other dates are estimates and may change.', ko: '나머지 날짜는 회사 공지 전의 예정이라 바뀔 수 있습니다.', ja: '残りの日付は企業の発表前の予定で、変わることがあります。' }[l]
    : ok.length
      ? { en: `Companies that have announced a date so far: ${ok.join(', ')}. The other dates are estimates and may change.`, ko: `지금까지 회사가 날짜를 공지한 곳은 ${ok.join(', ')}입니다. 나머지 날짜는 예정이라 바뀔 수 있습니다.`, ja: `これまでに企業が日付を発表したのは${ok.join('、')}です。残りの日付は予定で、変わることがあります。` }[l]
      : { en: 'None of the companies has announced a date yet, so every date here is an estimate and may change.', ko: '아직 날짜를 공지한 회사가 없습니다. 표의 날짜는 모두 예정이라 바뀔 수 있습니다.', ja: '日付を発表した企業はまだありません。表の日付はすべて予定で、変わることがあります。' }[l];
  return [first, status].filter(Boolean).join(l === 'ja' ? '' : ' ');
}

/** 검색 설명문 — 앞으로 가장 가까운 두 회사의 날짜를 넣는다. 날짜를 모르면 null(고정 설명문을 쓴다) */
export function bigTechDesc(l: Loc, rows: readonly BigTechRow[], nowMs: number): string | null {
  const today = etDateOf(nowMs);
  const two = rows.filter((r) => r.etDate && r.etDate >= today).slice(0, 2);
  if (!two.length) return null;
  const t = T[l];
  const items = two.map((r) => `${r.name} ${r.day}${l === 'en' ? ` (${(r.status === 'confirmed' ? t.confirmed : t.est).toLowerCase()})` : ` ${r.status === 'confirmed' ? t.confirmed : t.est}`}`);
  return {
    en: `Big Tech earnings dates: ${items.join(', ')}. Expected moves and last results for January–February 2027.`,
    ko: `애플·엔비디아·테슬라 등 빅테크 2027년 1~2월 실적 발표일을 한국 시간으로. ${items.join(', ')}. 옵션 예상 변동폭과 지난 결과도 함께 봅니다.`,
    ja: `GAFAM・エヌビディア・テスラの2027年1〜2月の決算日を日本時間で一覧。${items.join('、')}。オプションの予想変動幅と前回の結果も掲載。`,
  }[l];
}

/** 다른 화면에서 이 표로 가는 문구 — 제목이 2027년 1~2월 기준이라 기간이 지나면 사라진다(bankLink 와 같은 방식) */
export function bigTechLink(l: Loc, now = Date.now()): string | null {
  if (etDateOf(now) > TO) return null;
  return { en: 'Big Tech earnings dates, January–February 2027', ko: '2027년 1~2월 빅테크 실적 발표일', ja: '2027年1〜2月 GAFAM・テスラの決算日' }[l];
}
