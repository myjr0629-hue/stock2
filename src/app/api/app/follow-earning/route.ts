import { Redis } from '@upstash/redis';
import { findFollowNotice, isFollowDate } from '@/lib/app/followEarning';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { actualsKey } from '@/lib/earnings/earningsActuals';
import { etDateOf } from '@/lib/marketCalendar';
import { RESULT_KEYS, resultCandidate, resultWindow, stableStringify } from '@/lib/signals/earningsResult';
import { TICKER_RE } from '@/lib/signals/types';
import { readGateKey } from '@/services/gateConfigRead';
import { getAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const value = await readGateKey('follow-earning:on');
  const on = value === 1 || value === '1';
  const reply = (ready = false, status = 200, notice?: { date: string; hour: string }) => Response.json(
    notice ? { on, ready, date: notice.date, hour: notice.hour } : { on, ready },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
  if (!on) return reply();
  const params = new URL(request.url).searchParams;
  const ticker = params.get('t')?.toUpperCase();
  const date = params.get('date');
  const saving = params.get('save') === '1';
  if (!ticker || !TICKER_RE.test(ticker) || !isFollowDate(date)) return reply(false, saving ? 409 : 200);
  const notice = findFollowNotice(ticker, date);
  const now = Date.now();
  if (saving && (!notice?.hour || notice.date !== date || params.get('hour') !== notice.hour || date < etDateOf(now))) return reply(false, 409);
  if (!notice) return reply();
  if (!resultWindow([notice], now).length) return reply(false, 200, notice);
  try {
    return await withinDeadline(async () => {
      const key = actualsKey(ticker, notice.date);
      const [record, ledger] = await Promise.all([
        getAuthoritativeCache<unknown>(key),
        Redis.fromEnv().mget(RESULT_KEYS.fp(ticker, notice.date), RESULT_KEYS.corrected(ticker, notice.date)),
      ]);
      if (!record.ok || !Array.isArray(ledger) || ledger.length !== 2) return reply(false, 503);
      const decision = resultCandidate(notice, record, ledger[0], ledger[1], Date.now());
      if (saving && decision.kind === 'corrected') return reply(false, 409);
      if (decision.kind !== 'candidate') return reply(false, 200, notice);
      // 발송 직전과 같은 원본 전체 비교. 장부 응답이 끝난 뒤에만 두 번째 엄격 읽기를 시작한다.
      const snapshot = stableStringify(record.value);
      const again = await getAuthoritativeCache<unknown>(key);
      if (!again.ok) return reply(false, 503);
      if (stableStringify(again.value) !== snapshot) return reply(false, saving ? 409 : 200, notice);
      return reply(resultCandidate(notice, again, ledger[0], ledger[1], Date.now()).kind === 'candidate', 200, notice);
    }, 2500);
  } catch {
    return reply(false, 503);
  }
}
