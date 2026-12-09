import { impliedForRow, type ImpliedPack } from '@/lib/earnings/earningsImplied';
import { etWallToMs } from '@/lib/earningsWeek';
import { etDateOf, shiftCalendarDay } from '@/lib/signals/calendar';
import { tapPathOf } from '@/lib/signals/copy';
import { devKey, inQuietHours, sanitizeTickers } from '@/lib/signals/plan';
import type { SignalDevice } from '@/lib/signals/types';
import type { EarningsRow } from '@/services/earningsCalendarService';
import { parseRecord, wantsPush, type PushTokenRecord } from './prefs';
import { TRIAL_PUSH_HOURS } from './trialPush';

export function newbieDevice(token: string, raw: unknown, now: number): SignalDevice | string {
  const rec = parseRecord<PushTokenRecord>(raw);
  if (!rec || rec.app !== 'signum' || (rec.platform !== 'ios' && rec.platform !== 'android')) return 'unregistered';
  const age = now - Date.parse(rec.firstSeenAt ?? '');
  if (!(age >= 18 * 3600_000 && age <= 60 * 3600_000)) return 'age';
  if (rec.notifPerm !== true) return 'no_permission';
  if (!wantsPush(rec, 'signals')) return 'muted';
  const tickers = sanitizeTickers(rec.watchlist?.t);
  if (!tickers?.length) return 'no_tickers';
  const tz = rec.tz || null;
  if (inQuietHours(tz, now, TRIAL_PUSH_HOURS[1] * 60, TRIAL_PUSH_HOURS[0] * 60)) return 'quiet_hours';
  const locale = rec.locale === 'ko' || rec.locale === 'ja' ? rec.locale : 'en';
  return { token, dev: devKey(token), platform: rec.platform, locale, tz, tickers };
}

type CalendarRow = Pick<EarningsRow, 'ticker' | 'date' | 'hour' | 'confirmedEtTime' | 'etTime' | 'epsActual' | 'revenueActual'>;
type EarningsEvent = { ticker: string; date: string; pct: number };

export function upcomingEvents(rows: CalendarRow[], pack: ImpliedPack | null, now: number): EarningsEvent[] {
  const today = etDateOf(now);
  const end = shiftCalendarDay(today, 14);
  const events: EarningsEvent[] = [];
  for (const row of rows) {
    if (row.date < today || row.date > end || Number.isFinite(row.epsActual) || Number.isFinite(row.revenueActual)) continue;
    if (row.date === today) {
      const time = row.confirmedEtTime || row.etTime;
      const release = time ? etWallToMs(today, time.slice(0, 5)) : null;
      if (release !== null && release <= now) continue;
    }
    const implied = impliedForRow(row, pack, now);
    if (implied) events.push({ ticker: row.ticker, date: row.date, pct: implied.pct });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));
}

export function newbieItem(device: SignalDevice, events: EarningsEvent[]) {
  const event = events.find(e => device.tickers.includes(e.ticker));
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
