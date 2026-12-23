// ============================================================================
// 관문 머리 카드 «내 종목의 다음 사건» (2026-12-10)
// ----------------------------------------------------------------------------
//   관문 카드는 «오늘 볼 것» 일반 종목(AI 한 줄)이었다. 그 사람이 첫 실행에 고른 종목 중 21일 안에 실적이 있으면
//   «MU · 실적 12/17(목) 장 마감 뒤 · 옵션 시장 예상 변동 ±14.1%»로 바꾼다(관문 7일 버튼율 iOS 0~7% · 안드 15~17%).
//   숫자는 캘린더·변동폭 묶음(웹 /earnings 와 같은 원천)의 실측만 — 고정 시각(기준 세션 마감)을 지난 발표·완료 발표는 쓰지 않는다.
//   변동폭이 없으면 날짜만(회사 확정 일정만 · 12/13 부터 45일 안). 해당 종목이 없으면 null → 기존 «오늘 볼 것» 카드.
// ============================================================================
import type { Loc } from '@/lib/todayPicks/types';
import type { GateValue } from '@/lib/app/gateValue';
import { impliedForRow, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { freezeMsOf, isFrozenTime } from '@/lib/earnings/frozenExpected';
import { addDaysYmd, phaseOf } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';

export const MY_STOCK_MAX = 10;
// ★12/13 판독(7일): 관문 버튼율 mine > value(안드 en 신규 4/5 vs 5/15, iOS ko 기존 1/1 vs 0/29) → 적용 범위 확대.
//   21일 → 45일(1월 실적 시즌까지). 날짜만 카드는 회사 확정(dateStatus 'confirmed')이면 45일 안, 표식 없음(모름)은 옛 7일, 예정(est)은 변동폭 있을 때만.
const WINDOW_DAYS = 45;
const DATE_ONLY_DAYS = 7;            // 상태 모름(표식 없음)은 옛 규칙 그대로 7일
const CONFIRMED_DATE_ONLY_DAYS = 45; // 회사 확정(confirmed) 표식이 있을 때만 45일
const FAR_DAYS = 120;                // 먼 실적 카드 — 캘린더가 싣는 끝까지
const BASIS_AFTER_DAYS = 14;         // 만기가 이보다 멀면 «언제까지의 변동폭»인지 함께 적는다
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

/** 형식뿐 아니라 실제 달력 날짜인지(12/32 같은 값이 만료 계산에서 자동 보정돼 새지 않게) */
function realYmd(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** 앱이 보낸 종목 목록 → 대문자·형식 검사·중복 제거·최대 10개 */
export function parseMyTickers(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const t of raw.split(',')) {
    const u = t.trim().toUpperCase();
    if (TICKER.test(u) && !out.includes(u)) out.push(u);
    if (out.length >= MY_STOCK_MAX) break;
  }
  return out;
}

const WD: Record<Loc, string[]> = {
  ko: ['일', '월', '화', '수', '목', '금', '토'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayText(ymd: string, loc: Loc): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = WD[loc][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return loc === 'en' ? `${MON[m - 1]} ${d} (${wd})` : `${m}/${d}(${wd})`;
}

function hourText(hour: string | null | undefined, loc: Loc): string {
  if (hour === 'amc') return loc === 'ko' ? ' 장 마감 뒤' : loc === 'ja' ? ' 引け後' : ' after close';
  if (hour === 'bmo') return loc === 'ko' ? ' 장 시작 전' : loc === 'ja' ? ' 寄り前' : ' before open';
  return '';
}

export function myStockWhy(row: { date: string; hour?: string | null; dateStatus?: string }, pct: number | null, loc: Loc, through?: string | null): string {
  // 미확정 일정(dateStatus est)은 «예정»으로 구분한다 — 웹 실적 화면과 같은 구분
  const est = row.dateStatus === 'est' ? (loc === 'ko' ? '(예정)' : loc === 'ja' ? '（予定）' : ' (est.)') : '';
  const when = `${dayText(row.date, loc)}${est}${hourText(row.hour, loc)}`;
  const move = pct != null ? `±${pct.toFixed(1)}%` : null;
  // 스트래들은 «지금부터 만기까지»의 변동폭이다. 발표가 멀면 발표 하루의 변동폭으로 읽히지 않게 만기를 적는다
  if (move && through) {
    const [, m, d] = through.split('-').map(Number);
    if (loc === 'ko') return `실적 ${when} · ${m}/${d}까지 옵션 예상 변동 ${move}`;
    if (loc === 'ja') return `決算 ${when} · ${m}/${d}までのオプション想定変動 ${move}`;
    return `Earnings ${when} · options price a ${move} move through ${MON[m - 1]} ${d}`;
  }
  if (loc === 'ko') return move ? `실적 ${when} · 옵션 시장 예상 변동 ${move}` : `실적 발표 ${when}`;
  if (loc === 'ja') return move ? `決算 ${when} · オプション市場の想定変動 ${move}` : `決算発表 ${when}`;
  return move ? `Earnings ${when} · options price a ${move} move` : `Earnings ${when}`;
}

export function selectMyStockCard(
  rows: ReadonlyArray<{ ticker: string; date: string; hour?: string | null; dateStatus?: string; epsActual?: number | null; revenueActual?: number | null }>,
  pack: ImpliedPack | null | undefined,
  tickers: readonly string[],
  loc: Loc,
  nowMs: number = Date.now(),
): GateValue | null {
  if (!tickers.length || !Array.isArray(rows)) return null;
  const mine = new Set(tickers);
  const today = etDateOf(nowMs);
  const last = addDaysYmd(today, WINDOW_DAYS);
  const dateOnlyLast = addDaysYmd(today, DATE_ONLY_DAYS);
  const confirmedLast = addDaysYmd(today, CONFIRMED_DATE_ONLY_DAYS);
  const cands = rows
    .filter(r => r && mine.has(String(r.ticker).toUpperCase()) && realYmd(r.date) && r.date >= today && r.date <= last)
    .filter(r => phaseOf(r.date, r.hour || '', nowMs) !== 'done' && !isFrozenTime({ ...r, hour: r.hour || 'bmo' }, nowMs))   // 시각 미정은 장전으로 보수적으로(전 거래일 마감에 고정)
    // 실제 값이 있으면 발표 완료 · 오늘 발표인데 장후(amc)가 아니면(장전·시각 미정) 이미 나왔을 수 있어 쓰지 않는다
    .filter(r => r.epsActual == null && r.revenueActual == null && (r.date > today || r.hour === 'amc'))
    // 고정 시각을 못 구하는 날짜(휴장일·주말 표기 등)는 만료를 실을 수 없어 쓰지 않는다(검토 12100838)
    .filter(r => freezeMsOf(r.date, r.hour || 'bmo') != null)
    .map(r => {
      const im = impliedForRow(r, pack, nowMs);
      const pct = im && Number.isFinite(im.pct) && im.pct > 0 ? im.pct : null;
      const through = pct != null && im && im.expiry > addDaysYmd(today, BASIS_AFTER_DAYS) ? im.expiry : null;
      return { r, pct, through };
    })
    .filter(c => c.pct != null
      || (c.r.dateStatus === 'confirmed' && c.r.date <= confirmedLast)
      || (c.r.date <= dateOnlyLast && c.r.dateStatus !== 'est'))
    // 가장 가까운 발표 먼저, 같은 날이면 변동폭 있는 것·고른 순서
    .sort((a, b) => a.r.date.localeCompare(b.r.date) || (Number(b.pct != null) - Number(a.pct != null))
      || tickers.indexOf(String(a.r.ticker).toUpperCase()) - tickers.indexOf(String(b.r.ticker).toUpperCase()));
  const top = cands[0];
  if (!top) return null;
  // 미리 받은 카드가 고정 시각(기준 세션 마감) 뒤에 보이지 않게 만료를 싣는다 — 시각 미정은 장전 기준
  const expiresAt = freezeMsOf(top.r.date, top.r.hour || 'bmo');
  return { locale: loc, ticker: String(top.r.ticker).toUpperCase(), why: myStockWhy(top.r, top.pct, loc, top.through), kind: 'mine', ...(expiresAt != null && Number.isFinite(expiresAt) ? { expiresAt } : {}) };
}

/**
 * 내 종목에 쓸 이유·해석·가까운 실적이 하나도 없을 때 — 남의 종목 대신 내 종목의 먼 다음 실적일.
 *   회사가 확정하지 않은 날짜는 «예정»으로 밝히고 시각은 적지 않는다. 변동폭은 쓰지 않는다.
 */
export function selectMyStockFarCard(
  rows: Parameters<typeof selectMyStockCard>[0],
  tickers: readonly string[],
  loc: Loc,
  nowMs: number = Date.now(),
): GateValue | null {
  if (!tickers.length || !Array.isArray(rows)) return null;
  const mine = new Set(tickers);
  const today = etDateOf(nowMs);
  const last = addDaysYmd(today, FAR_DAYS);
  const top = rows
    .filter(r => r && mine.has(String(r.ticker).toUpperCase()) && realYmd(r.date) && r.date > today && r.date <= last
      && r.epsActual == null && r.revenueActual == null && freezeMsOf(r.date, r.hour || 'bmo') != null)
    .sort((a, b) => a.date.localeCompare(b.date)
      || tickers.indexOf(String(a.ticker).toUpperCase()) - tickers.indexOf(String(b.ticker).toUpperCase()))[0];
  if (!top) return null;
  const known = top.dateStatus === 'confirmed';
  const expiresAt = freezeMsOf(top.date, top.hour || 'bmo');
  return { locale: loc, ticker: String(top.ticker).toUpperCase(), kind: 'mine',
    why: myStockWhy(known ? top : { date: top.date, dateStatus: 'est' }, null, loc), ...(expiresAt != null && Number.isFinite(expiresAt) ? { expiresAt } : {}) };
}
