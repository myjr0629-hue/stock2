import 'server-only';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { clientIpFrom, upstashProAccessStore } from '@/lib/guruLens/proAccess';
import { fetchMassive } from '@/services/massiveClient';
import { getFromCache, setInCache } from '@/services/redisClient';
import { priceRows, priceWindow, type DailyBar, type PriceQuery } from './priceOnDate';

type Lookup = { holiday: boolean; rows: ReturnType<typeof priceRows> } | 'limited' | 'retry';

async function countLookup(now: number) {
  const h = await headers();
  const ip = h.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || clientIpFrom(h) || 'unknown';
  const hash = createHash('sha256').update(`price_date:${ip}`).digest('hex').slice(0, 32);
  const store = await upstashProAccessStore();
  if (!store) return null;
  const [count] = await store.incr([`price_date:ip:${hash}:${Math.floor(now / 60000)}`], 120);
  return Number.isInteger(count) && count > 0 ? count : null;
}

export async function readPriceOnDate({ t, d }: PriceQuery, now: number): Promise<Lookup> {
  const window = priceWindow(d, now);
  const key = `price_date:v1:${t}:${d}`;
  const deadline = Date.now() + 5500;
  try {
    return await withinDeadline<Lookup>(async () => {
      const count = await countLookup(now);
      if (count === null) return 'retry';
      if (count > 20) return 'limited';
      const cached = await getFromCache<DailyBar[]>(key).catch(() => null);
      if (Array.isArray(cached)) {
        const rows = priceRows(t, window, cached);
        if (rows.every(r => r.quote)) return { holiday: window.holiday, rows };
      }

      if (Date.now() >= deadline) return 'retry';
      // 일봉의 c는 원종가다. 조정 종가는 별도 필드이며 여기서는 읽지 않는다.
      const res = await fetchMassive(`/v2/aggs/ticker/${t}/range/1/day/${window.from}/${window.to}`,
        { adjusted: 'false', sort: 'asc', limit: '21' }, false);
      if (res?.status !== 'OK' || !Array.isArray(res.results) || res._unsupported) return 'retry';
      const bars: DailyBar[] = res.results.filter((b: DailyBar) => window.dates.some(day => Date.parse(day) === b?.t));
      const rows = priceRows(t, window, bars);
      // 뒤 거래일이 아직 끝나지 않았거나 일부 값이 빠졌으면 다음 조회에서 다시 읽는다.
      if ((!window.holiday || rows.length === 2) && rows.every(r => r.quote) && Date.now() < deadline) {
        const ttl = rows.every(r => r.date < window.today) ? 30 * 86400 : 60;
        await withinDeadline(() => setInCache(key, bars, ttl), 300).catch(() => false);
      }
      return { holiday: window.holiday, rows };
    }, 5500);
  } catch {
    return 'retry';
  }
}
