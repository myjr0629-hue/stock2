import { Redis } from '@upstash/redis';
import { isFollowDate } from '@/lib/app/followEarning';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { CONFIRMED_EARNINGS, SAME_EVENT_WINDOW_DAYS } from '@/lib/earningsConfirmed';
import { actualsKey } from '@/lib/earnings/earningsActuals';
import { daysBetweenYmd } from '@/lib/marketCalendar';
import { RESULT_KEYS, resultCandidate, resultWindow } from '@/lib/signals/earningsResult';
import { TICKER_RE } from '@/lib/signals/types';
import { readGateKey } from '@/services/gateConfigRead';
import { getAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const value = await readGateKey('follow-earning:on');
  const on = value === 1 || value === '1';
  const reply = (ready = false, status = 200) => Response.json({ on, ready }, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!on) return reply();
  const params = new URL(request.url).searchParams;
  const ticker = params.get('t')?.toUpperCase();
  const date = params.get('date');
  if (!ticker || !TICKER_RE.test(ticker) || !isFollowDate(date)) return reply();
  const notice = CONFIRMED_EARNINGS.find(c => c.ticker === ticker && Math.abs(daysBetweenYmd(date, c.date) ?? Infinity) <= SAME_EVENT_WINDOW_DAYS);
  const saving = params.get('save') === '1';
  if (!notice) return reply();
  if (notice.date !== date || !notice.hour) return reply(false, saving ? 409 : 200);
  const now = Date.now();
  if (!resultWindow([notice], now).length) return reply();
  try {
    const [record, ledger] = await withinDeadline(() => Promise.all([
      getAuthoritativeCache<unknown>(actualsKey(ticker, date)),
      Redis.fromEnv().mget(RESULT_KEYS.fp(ticker, date), RESULT_KEYS.corrected(ticker, date)),
    ]), 2500);
    if (!record.ok || !Array.isArray(ledger) || ledger.length !== 2) return reply(false, 503);
    const decision = resultCandidate(notice, record, ledger[0], ledger[1], now);
    if (saving && decision.kind === 'corrected') return reply(false, 409);
    return reply(decision.kind === 'candidate');
  } catch {
    return reply(false, 503);
  }
}
