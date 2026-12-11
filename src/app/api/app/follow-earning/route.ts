import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { isFollowDate } from '@/lib/app/followEarning';
import { CONFIRMED_EARNINGS, SAME_EVENT_WINDOW_DAYS } from '@/lib/earningsConfirmed';
import { actualsKey } from '@/lib/earnings/earningsActuals';
import { daysBetweenYmd, etDateOf } from '@/lib/marketCalendar';
import { resultEligibility, resultNumbers } from '@/lib/signals/earningsResult';
import { getAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const json = (body: object) => Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  const value = await withinDeadline(() => Redis.fromEnv().get('follow-earning:on'), 1500).catch(() => null);
  const on = value === 1 || value === '1';
  if (!on) return json({ on });
  const params = new URL(request.url).searchParams;
  const ticker = params.get('t')?.toUpperCase();
  const original = params.get('date');
  if (!ticker || !isFollowDate(original)) return json({ on });

  // 캘린더와 같은 분기 보정 범위. 최초 저장일을 기준으로 삼아 다음 분기로 넘어가지 않는다.
  const candidates = CONFIRMED_EARNINGS.filter(e => e.ticker === ticker)
    .map(entry => ({ entry, distance: Math.abs(daysBetweenYmd(original, entry.date) ?? Infinity) }))
    .filter(e => e.distance <= SAME_EVENT_WINDOW_DAYS)
    .sort((a, b) => a.distance - b.distance || a.entry.date.localeCompare(b.entry.date));
  const event = candidates[0]?.entry;
  if (!event) return json({ on });
  const date = event.date;
  const now = Date.now();
  if (date > etDateOf(now)) return json({ on, ticker, date });
  const raw = await getAuthoritativeCache(actualsKey(ticker, date));
  // 푸시의 4일 발송 기한만 제외. 속보의 장중 잠정값은 확정 반응으로 표시하지 않는다.
  const result = raw.ok && resultEligibility(event, raw.value, now, Infinity);
  return json({ on, ticker, date, result: result && result.ok ? resultNumbers(result.alert) : null });
}
