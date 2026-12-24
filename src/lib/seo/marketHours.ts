// 「미국 증시 휴장일·오늘 장 시간」 공개 화면의 계산 — 달력 정본(lib/marketCalendar)만 읽는다. 외부 호출 0, 순수 함수.
// 2026-12-24 뉴욕증권거래소 공식 표(2026·2027년)와 휴장일·조기 폐장일 전부 대조.
import { EARLY_CLOSE_DATES, US_MARKET_HOLIDAYS, etDateOf, etMinutesOf, isNonTradingDay, sessionCloseMinutes } from '@/lib/marketCalendar';
import { etWallTimeToMs } from '@/lib/marketSession';

export const MH_LOCALES = ['en', 'ko', 'ja'] as const;
export type MhLoc = (typeof MH_LOCALES)[number];
export const mhLoc = (l: string): MhLoc => (MH_LOCALES as readonly string[]).includes(l) ? (l as MhLoc) : 'en';

const OPEN = 570;
const DAY = 86400_000;
const utc = (ymd: string) => new Date(ymd + 'T12:00:00Z');
const shift = (ymd: string, n: number) => new Date(utc(ymd).getTime() + n * DAY).toISOString().slice(0, 10);

export type HolidayName = 'newYear' | 'mlk' | 'presidents' | 'goodFriday' | 'memorial' | 'juneteenth' | 'independence' | 'labor' | 'thanksgiving' | 'christmas' | 'afterThanksgiving' | 'christmasEve';
/** 휴장·조기 폐장일의 이름 — 날짜가 해마다 달라 달과 날로 가린다. 12/24 는 휴장(대체 휴일)일 때와 조기 폐장일 때가 다르다. */
export function holidayName(ymd: string): HolidayName {
  const m = Number(ymd.slice(5, 7)), d = Number(ymd.slice(8, 10));
  if (EARLY_CLOSE_DATES.has(ymd)) return m === 11 ? 'afterThanksgiving' : m === 12 ? 'christmasEve' : 'independence';
  if (m === 1) return d < 10 ? 'newYear' : 'mlk';
  if (m === 2) return 'presidents';
  if (m === 3 || m === 4) return 'goodFriday';
  if (m === 5) return 'memorial';
  if (m === 6) return 'juneteenth';
  if (m === 7) return 'independence';
  if (m === 9) return 'labor';
  return m === 11 ? 'thanksgiving' : 'christmas';
}

export type SpecialDay = { date: string; early: boolean; name: HolidayName };
export function specialDays(from: string): SpecialDay[] {
  return [...[...US_MARKET_HOLIDAYS].map((date) => ({ date, early: false })), ...[...EARLY_CLOSE_DATES].map((date) => ({ date, early: true }))]
    .filter((x) => x.date >= from).sort((a, b) => a.date.localeCompare(b.date)).map((x) => ({ ...x, name: holidayName(x.date) }));
}

/** 그해 서머타임 시작(3월 둘째 일요일)·종료(11월 첫째 일요일) — 미국 연방 규칙 */
export function dstDays(year: number): { start: string; end: string } {
  const nth = (month: number, n: number) => {
    const first = new Date(Date.UTC(year, month, 1, 12)).getUTCDay();
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(1 + ((7 - first) % 7) + 7 * (n - 1)).padStart(2, '0')}`;
  };
  return { start: nth(2, 2), end: nth(10, 1) };
}

export type MarketNow = {
  today: string; phase: 'open' | 'pre' | 'closed';
  /** 지금 열려 있거나 다음에 열릴 정규장 */
  session: { date: string; open: number; close: number; early: boolean };
  /** 오늘부터 «그 정규장 다음 정규장» 사이의 평일 휴장 — 왜 쉬는지 */
  holidays: SpecialDay[];
};
export function marketNow(now: number): MarketNow {
  const today = etDateOf(now), min = etMinutesOf(now);
  const trading = !isNonTradingDay(today);
  const nextFrom = (ymd: string) => { let d = shift(ymd, 1); while (isNonTradingDay(d)) d = shift(d, 1); return d; };
  const date = trading && min < sessionCloseMinutes(today) ? today : nextFrom(today);
  const phase = date !== today ? 'closed' : min >= OPEN ? 'open' : 'pre';
  const until = nextFrom(date);
  return {
    today, phase,
    session: { date, open: etWallTimeToMs(date, OPEN), close: etWallTimeToMs(date, sessionCloseMinutes(date)), early: EARLY_CLOSE_DATES.has(date) },
    holidays: specialDays(today).filter((x) => !x.early && x.date < until),
  };
}

const TZ: Record<MhLoc, string> = { en: 'America/New_York', ko: 'Asia/Seoul', ja: 'Asia/Tokyo' };
const TAG: Record<MhLoc, string> = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP' };
export const clockText = (ms: number, l: MhLoc) => new Intl.DateTimeFormat(l === 'en' ? 'en-US' : 'en-GB',
  { timeZone: TZ[l], hour: l === 'en' ? 'numeric' : '2-digit', minute: '2-digit', hour12: l === 'en' }).format(ms).replace(/\u202f/g, ' ');
export const dayText = (ms: number, l: MhLoc) => new Intl.DateTimeFormat(TAG[l], { timeZone: TZ[l], month: l === 'en' ? 'short' : 'long', day: 'numeric', weekday: 'short' }).format(ms);
export const dateText = (ymd: string, l: MhLoc) => new Intl.DateTimeFormat(TAG[l],
  { timeZone: 'UTC', month: l === 'en' ? 'short' : 'long', day: 'numeric', weekday: 'short' }).format(utc(ymd));
/** 정규장 한 번의 시각 — 한국·일본은 다음 날 새벽에 끝나므로 마감에도 날짜를 붙인다 */
export const sessionText = (s: { open: number; close: number }, l: MhLoc) => l === 'en'
  ? `${dayText(s.open, l)}, ${clockText(s.open, l)} – ${clockText(s.close, l)} ET`
  : `${dayText(s.open, l)} ${clockText(s.open, l)} ~ ${dayText(s.close, l)} ${clockText(s.close, l)}`;

/** 한 거래일의 프리마켓·정규장·애프터마켓 시각표 — 겨울·여름을 실제 날짜로 계산한다 */
export function hoursRow(ymd: string, l: MhLoc) {
  const at = (m: number) => clockText(etWallTimeToMs(ymd, m), l);
  const span = (a: number, b: number) => at(a) + (l === 'en' ? ' – ' : '–') + at(b);
  return { pre: span(240, 570), reg: span(570, 960), post: span(960, 1200), early: span(570, 780) };
}

const NAMES: Record<MhLoc, Record<HolidayName, string>> = {
  en: { newYear: "New Year's Day", mlk: 'Martin Luther King Jr. Day', presidents: "Presidents' Day", goodFriday: 'Good Friday', memorial: 'Memorial Day', juneteenth: 'Juneteenth', independence: 'Independence Day', labor: 'Labor Day', thanksgiving: 'Thanksgiving', christmas: 'Christmas', afterThanksgiving: 'Day after Thanksgiving', christmasEve: 'Christmas Eve' },
  ko: { newYear: '새해 첫날', mlk: '마틴 루서 킹 데이', presidents: '대통령의 날', goodFriday: '성금요일', memorial: '메모리얼 데이', juneteenth: '준틴스', independence: '독립기념일', labor: '노동절', thanksgiving: '추수감사절', christmas: '크리스마스', afterThanksgiving: '추수감사절 다음 날', christmasEve: '크리스마스이브' },
  ja: { newYear: '元日', mlk: 'キング牧師記念日', presidents: '大統領の日', goodFriday: '聖金曜日', memorial: 'メモリアルデー', juneteenth: 'ジューンティーンス', independence: '独立記念日', labor: 'レイバーデー', thanksgiving: '感謝祭', christmas: 'クリスマス', afterThanksgiving: '感謝祭の翌日', christmasEve: 'クリスマスイブ' },
};
export const nameText = (n: HolidayName, l: MhLoc) => NAMES[l][n];

/** 첫 문장 — 검색한 사람이 묻는 것(지금 열려 있나, 언제 여나)에 바로 답한다 */
export function answerText(m: MarketNow, l: MhLoc): { head: string; body: string; why: string[] } {
  const s = sessionText(m.session, l), close = clockText(m.session.close, l);
  const why = m.holidays.map((h) => ({
    en: `Closed ${dateText(h.date, l)} for ${nameText(h.name, l)}.`,
    ko: `미국 날짜 ${dateText(h.date, l)}은 ${nameText(h.name, l)} 휴장입니다.`,
    ja: `米国の${dateText(h.date, l)}は${nameText(h.name, l)}で休場です。`,
  }[l]));
  const early = m.session.early;
  if (m.phase === 'open') return { why, ...{
    en: { head: 'Yes, the US stock market is open now', body: `The regular session closes at ${close} ET today${early ? ', an early close' : ''}.` },
    ko: { head: '지금 미국 정규장이 열려 있습니다', body: `한국시간 ${close}에 마감합니다${early ? ' (조기 폐장일)' : ''}.` },
    ja: { head: '米国株の通常取引は現在開いています', body: `日本時間${close}に終了します${early ? '（短縮取引日）' : ''}。` },
  }[l] };
  if (m.phase === 'pre') return { why, ...{
    en: { head: early ? 'Open today, with an early close' : 'Yes, the US stock market opens today', body: `Regular session: ${s}.` },
    ko: { head: early ? '오늘은 열리지만 일찍 끝나는 날입니다' : '오늘 미국 정규장이 열립니다', body: `정규장: ${s} (한국시간)` },
    ja: { head: early ? '本日は短縮取引です' : '本日、米国株の通常取引があります', body: `通常取引: ${s}（日本時間）` },
  }[l] };
  return { why, ...{
    en: { head: 'The US stock market is closed now', body: `Next regular session: ${s}${early ? ' (early close)' : ''}.` },
    ko: { head: '지금은 미국 정규장이 닫혀 있습니다', body: `다음 정규장: ${s} (한국시간${early ? ', 조기 폐장일' : ''})` },
    ja: { head: '米国株の通常取引は現在閉まっています', body: `次の通常取引: ${s}（日本時間${early ? '、短縮取引日' : ''}）` },
  }[l] };
}

/** 제목에 넣을 연도 — 달력에 있는 올해·내년만 */
export function calendarYears(now: number): string[] {
  return [...new Set(specialDays(etDateOf(now)).map((x) => x.date.slice(0, 4)))].slice(0, 2);
}

/** 휴장 14일 전부터 당일까지 — 그때 검색하는 말(«크리스마스에 미국장 여나»)로 제목과 설명 첫 문장을 만든다. 그 밖의 날은 null */
export function holidaySearchText(now: number, l: MhLoc): { title: string; lead: string } | null {
  const today = etDateOf(now), h = specialDays(today).find((x) => !x.early);
  if (!h || h.date > shift(today, 14)) return null;
  let next = shift(h.date, 1);
  while (isNonTradingDay(next)) next = shift(next, 1);
  const name = nameText(h.name, l), date = dateText(h.date, l), open = etWallTimeToMs(next, OPEN);
  // 새해 첫날 앞에는 «12월 31일에 여나»를 함께 묻는다 — 31일이 온종일 거래일이고 아직 새해 전일 때만
  const eve = shift(h.date, -1);
  if (h.date.endsWith('-01-01') && today <= eve && !isNonTradingDay(eve) && !specialDays(today).some((x) => x.date === eve)) {
    const eveDate = dateText(eve, l), year = h.date.slice(0, 4);
    return {
      en: { title: `Is the Stock Market Open New Year's Eve and New Year's Day ${year}?`, lead: `Yes on ${eveDate}: a full trading day, 9:30 AM to 4:00 PM ET. The NYSE and Nasdaq are closed ${date} for ${name} and reopen ${dayText(open, l)} at ${clockText(open, l)} ET.` },
      ko: { title: `12월 31일 미국 증시 정상 거래, ${date} 휴장 · 오늘 미국장 시간`, lead: `미국 증시는 미국 날짜 ${eveDate}에 평소처럼 거래하고 ${date} ${name}에 쉽니다. 한국시간 ${dayText(open, l)} ${clockText(open, l)}에 다시 열립니다.` },
      ja: { title: `年末年始の米国株：大晦日は通常取引、${date}${name}は休場・取引時間`, lead: `米国株は米国の${eveDate}は通常どおり取引があり、${date}の${name}は休場です。次の取引は日本時間${dayText(open, l)} ${clockText(open, l)}に始まります。` },
    }[l];
  }
  return {
    en: { title: `Is the Stock Market Open on ${name}? Closed ${date} | US Market Hours`, lead: `The NYSE and Nasdaq are closed ${date} for ${name} and reopen ${dayText(open, l)} at ${clockText(open, l)} ET.` },
    ko: { title: `${date} 미국 증시 휴장(${name}) · 오늘 미국장 시간·휴장일`, lead: `미국 증시는 미국 날짜 ${date} ${name}에 쉬고, 한국시간 ${dayText(open, l)} ${clockText(open, l)}에 다시 열립니다.` },
    ja: { title: `${date}は米国株休場（${name}）・今日の取引時間と休場日`, lead: `米国株は米国の${date}、${name}で休場です。次の取引は日本時間${dayText(open, l)} ${clockText(open, l)}に始まります。` },
  }[l];
}
