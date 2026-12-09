// ============================================================================
// 관문 머리 카드 «내 종목의 다음 사건» (2026-12-10)
// ----------------------------------------------------------------------------
//   관문 카드는 «오늘 볼 것» 일반 종목(AI 한 줄)이었다. 그 사람이 첫 실행에 고른 종목 중 21일 안에 실적이 있으면
//   «MU · 실적 12/17(목) 장 마감 뒤 · 옵션 시장 예상 변동 ±14.1%»로 바꾼다(관문 7일 버튼율 iOS 0~7% · 안드 15~17%).
//   숫자는 캘린더·변동폭 묶음(웹 /earnings 와 같은 원천)의 실측만 — 고정 시각(기준 세션 마감)을 지난 발표·완료 발표는 쓰지 않는다.
//   변동폭이 없으면 날짜만(7일 안일 때만). 해당 종목이 없으면 null → 기존 «오늘 볼 것» 카드.
// ============================================================================
import type { Loc } from '@/lib/todayPicks/types';
import type { GateValue } from '@/lib/app/gateValue';
import { impliedForRow, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { isFrozenTime } from '@/lib/earnings/frozenExpected';
import { addDaysYmd, phaseOf } from '@/lib/earningsWeek';
import { etDateOf } from '@/lib/marketCalendar';

export const MY_STOCK_MAX = 10;
const WINDOW_DAYS = 21;
const DATE_ONLY_DAYS = 7;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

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

export function myStockWhy(row: { date: string; hour?: string | null }, pct: number | null, loc: Loc): string {
  const when = `${dayText(row.date, loc)}${hourText(row.hour, loc)}`;
  const move = pct != null ? `±${pct.toFixed(1)}%` : null;
  if (loc === 'ko') return move ? `실적 ${when} · 옵션 시장 예상 변동 ${move}` : `실적 발표 ${when}`;
  if (loc === 'ja') return move ? `決算 ${when} · オプション市場の想定変動 ${move}` : `決算発表 ${when}`;
  return move ? `Earnings ${when} · options price a ${move} move` : `Earnings ${when}`;
}

export function selectMyStockCard(
  rows: ReadonlyArray<{ ticker: string; date: string; hour?: string | null }>,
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
  const cands = rows
    .filter(r => r && mine.has(String(r.ticker).toUpperCase()) && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.date >= today && r.date <= last)
    .filter(r => phaseOf(r.date, r.hour || '', nowMs) !== 'done' && !isFrozenTime(r, nowMs))
    .map(r => {
      const im = impliedForRow(r, pack, nowMs);
      const pct = im && Number.isFinite(im.pct) && im.pct > 0 ? im.pct : null;
      return { r, pct };
    })
    .filter(c => c.pct != null || c.r.date <= dateOnlyLast)
    // 변동폭 있는 발표 먼저, 같은 조건이면 가까운 날짜·고른 순서
    .sort((a, b) => (Number(b.pct != null) - Number(a.pct != null)) || a.r.date.localeCompare(b.r.date)
      || tickers.indexOf(String(a.r.ticker).toUpperCase()) - tickers.indexOf(String(b.r.ticker).toUpperCase()));
  const top = cands[0];
  if (!top) return null;
  return { locale: loc, ticker: String(top.r.ticker).toUpperCase(), why: myStockWhy(top.r, top.pct, loc), kind: 'mine' };
}
