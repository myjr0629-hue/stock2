import { isFollowDate } from '@/lib/app/followEarning';
import { CONFIRMED_EARNINGS, SAME_EVENT_WINDOW_DAYS } from '@/lib/earningsConfirmed';
import { actualsKey, parseRecord } from '@/lib/earnings/earningsActuals';
import { addDaysYmd } from '@/lib/earningsWeek';
import { resultEligibility, resultNumbers } from '@/lib/signals/earningsResult';
import { TICKER_RE } from '@/lib/signals/types';
import { readGateKey } from '@/services/gateConfigRead';
import { mgetAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  const value = await readGateKey('follow-earning:on');
  const on = value === 1 || value === '1';
  if (!on) return json({ on });
  const params = new URL(request.url).searchParams;
  const ticker = params.get('t')?.toUpperCase();
  const original = params.get('date');
  if (!ticker || !TICKER_RE.test(ticker) || !isFollowDate(original)) return json({ on });

  // 저장일 우선, 같은 거리면 앞 날짜 우선. 다음 분기 공지로 교체돼도 원본 결과를 한 번에 읽는다.
  const dates = [original];
  for (let i = 1; i <= SAME_EVENT_WINDOW_DAYS; i++) dates.push(addDaysYmd(original, -i), addDaysYmd(original, i));
  try {
    const records = await mgetAuthoritativeCache(dates.map(date => actualsKey(ticker, date)));
    const now = Date.now();
    for (const [i, raw] of records.entries()) {
      const record = parseRecord(raw);
      if (!record) continue;
      const date = dates[i];
      const result = resultEligibility({ ticker, date, hour: record.hour }, raw, now, Infinity);
      if (result.ok) return json({ on, ticker, date, result: resultNumbers(result.alert) });
    }
    // 확정 전 일정 정정은 기존처럼 반영한다.
    const notices = new Set(CONFIRMED_EARNINGS.filter(e => e.ticker === ticker).map(e => e.date));
    return json({ on, ticker, date: dates.find(date => notices.has(date)) ?? original, result: null });
  } catch {
    return json({ on }, 503);
  }
}
