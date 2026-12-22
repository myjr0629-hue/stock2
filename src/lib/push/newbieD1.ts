import { impliedForRow, impliedRowKey, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { isFrozenTime, type FrozenExpected } from '@/lib/earnings/frozenExpected';
import { etDateOf, shiftCalendarDay } from '@/lib/signals/calendar';
import { tapPathOf } from '@/lib/signals/copy';
import { devKey, inQuietHours, sanitizeTickers } from '@/lib/signals/plan';
import type { SignalDevice } from '@/lib/signals/types';
import type { EarningsRow } from '@/services/earningsCalendarService';
import { parseRecord, wantsPush, type PushTokenRecord } from './prefs';
import { TRIAL_PUSH_HOURS } from './trialPush';
import { reportDate } from '@/lib/app/reportLink';

export function newbieDevice(token: string, raw: unknown, now: number, wide = false): (SignalDevice & { closing: boolean }) | string {
  const rec = parseRecord<PushTokenRecord>(raw);
  if (!rec || rec.app !== 'signum' || (rec.platform !== 'ios' && rec.platform !== 'android')) return 'unregistered';
  const age = now - Date.parse(rec.firstSeenAt ?? '');
  if (!(age >= 18 * 3600_000 && age <= 60 * 3600_000)) return 'age';
  if (rec.notifPerm !== true) return 'no_permission';
  if (!wantsPush(rec, 'signals')) return 'muted';
  const tickers = sanitizeTickers(rec.watchlist?.t);
  if (!tickers?.length) {
    if (!wide || (rec.watchlist && (!tickers || rec.watchlist.t.length !== 0))) return 'no_tickers';
    if (!wantsPush(rec, 'closing')) return 'muted';
  }
  const tz = rec.tz || null;
  if (inQuietHours(tz, now, TRIAL_PUSH_HOURS[1] * 60, TRIAL_PUSH_HOURS[0] * 60)) return 'quiet_hours';
  const locale = rec.locale === 'ko' || rec.locale === 'ja' ? rec.locale : 'en';
  return { token, dev: devKey(token), platform: rec.platform, locale, tz, tickers: tickers ?? [], closing: wantsPush(rec, 'closing') };
}

type CalendarRow = Pick<EarningsRow, 'ticker' | 'date' | 'hour' | 'dateStatus' | 'confirmedEtTime' | 'etTime' | 'epsActual' | 'revenueActual'>;
export type EarningsEvent = { ticker: string; date: string; time: string; dateStatus?: EarningsRow['dateStatus']; pct: number | null };

// 같은 날 발표는 시각 순(장전 < 장중 < 장후). 확정 시각이 없으면 bmo 08:00 · amc 16:30 · 모름 12:00.
function releaseTime(row: CalendarRow): string {
  const t = (row.confirmedEtTime || row.etTime || '').slice(0, 5);
  if (/^\d{2}:\d{2}$/.test(t)) return t;
  return row.hour === 'bmo' ? '08:00' : row.hour === 'amc' ? '16:30' : '12:00';
}

export function upcomingEvents(rows: CalendarRow[], pack: ImpliedPack | null, now: number, wide = false,
  frozen?: ReadonlyMap<string, FrozenExpected>): EarningsEvent[] {
  const today = etDateOf(now);
  const end = shiftCalendarDay(today, 14);
  const events: EarningsEvent[] = [];
  for (const row of rows) {
    // 오늘(ET) 발표는 빼고 내일부터 — 발표가 이미 끝났는데 저장본에 실적값이 아직 없을 때 «발표 예정»으로 알리지 않는다(관문 12100216 ②).
    if (row.date <= today || row.date > end || Number.isFinite(row.epsActual) || Number.isFinite(row.revenueActual)) continue;
    // D+2는 캘린더처럼 고정 시각 뒤 값이 없으면 갱신된 묶음으로 대체하지 않는다.
    const implied = frozen && isFrozenTime(row, now)
      ? frozen.get(impliedRowKey(row.ticker, row.date))
      : impliedForRow(row, pack, now);
    if (implied || (wide && reportDate(row.date))) events.push({ ticker: row.ticker, date: row.date, dateStatus: row.dateStatus, time: releaseTime(row), pct: implied?.pct ?? null });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.ticker.localeCompare(b.ticker));
}

/** 다음 실적 카드(readOneStockCard — 웹·관문과 같은 옵션 예상 변동폭) */
export type NextEarnings = { ticker: string; date: string; pct: number | null } | null;

/** ★12/22 보낼 내용이 하나도 없을 때의 마지막 후보 — 앱이 이미 고른 «다음 실적» 한 종목을 같은 문구로. */
export function nextEarningsItem(device: SignalDevice, card: NextEarnings) {
  if (!card || typeof card.pct !== 'number' || !(card.pct > 0)) return null;
  return newbieItem({ ...device, tickers: [card.ticker] }, [{ ticker: card.ticker, date: card.date, time: '', pct: card.pct }]);
}

export function newbieItem(device: SignalDevice, events: EarningsEvent[]) {
  const event = events.find(e => e.pct !== null && device.tickers.includes(e.ticker));
  if (!event) return null;
  const { ticker, date, pct } = event;
  const [title, body] = {
    ko: [`${ticker} 실적 발표 예정`, `${date} 발표 예정 · 옵션 예상 변동폭 ±${pct}%`],
    en: [`${ticker} earnings ahead`, `Expected on ${date} · Options imply a ±${pct}% move.`],
    ja: [`${ticker} 決算発表予定`, `${date} 発表予定 · オプションの予想変動幅は±${pct}%です。`],
  }[device.locale];
  return { id: device.dev, token: device.token, platform: device.platform, title, body,
    data: { type: 'newbie_d1', t: ticker, path: tapPathOf(ticker) }, thread: `sig-${ticker}`, quiet: false };
}
