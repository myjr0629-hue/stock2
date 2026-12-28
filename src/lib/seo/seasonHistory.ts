import { unstable_cache } from 'next/cache';
import { getCloseHistory } from '@/services/intrinioClient';
import { closeAt, type History } from './januaryEffect';

// 종가 이력은 20거래일 뒤 밀려난다. 두 경계일의 확정값만 종목·날짜별로 보존하고 결측은 다시 읽는다.
export async function seasonHistory(ticker: string, s: { base: string; last: string }, closed: string, knownBase?: number): Promise<History> {
  if (closed < s.base) return null;
  let read: Promise<History> | undefined;
  const current = () => read ??= getCloseHistory(ticker).catch(() => null);
  const boundary = async (date: string) => {
    const load = async () => {
      const price = closeAt(await current(), date);
      if (!price) throw new Error('Pending close');
      return price;
    };
    return unstable_cache(load, ['january-close', ticker, date], { revalidate: false })()
      .catch(async () => closeAt(await current(), date));
  };
  const base = knownBase ?? await boundary(s.base);
  if (!base) return null;
  if (closed >= s.last) {
    const end = await boundary(s.last);
    return end ? { dates: [s.base, s.last], closes: [base, end] } : null;
  }
  const h = await current();
  if (!h || h.dates.length !== h.closes.length) return null;
  if (closeAt(h, s.base) === base) return h;
  return { dates: [s.base, ...h.dates], closes: [base, ...h.closes] };
}
