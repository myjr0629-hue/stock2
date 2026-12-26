import { getFromCache, setInCache } from '@/services/redisClient';
import { holidayProbeSession, sessionDayFromRows, settleHolidayProbe, type SessionDay } from '@/lib/optionHolidayChain';

/** 끝난 거래일의 값이라 변하지 않는다 — 종목·만기·거래일당 공급사 조회 한 번. (session: = EC2 Redis 전용) */
const dayKey = (t: string, exp: string, session: string) => `session:option-day:v1:${t}:${exp}:${session}`;
const DAY_TTL_SEC = 6 * 86400;
const RETRY_MS = 5 * 60 * 1000;
const flights = new Map<string, Promise<SessionDay | null>>();
const failedAt = new Map<string, number>();

async function fetchDay(key: string, ticker: string, exp: string, session: string): Promise<SessionDay | null> {
    if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_MS) return null;
    const { getOptionChainEodRowsIntrinio } = await import('@/services/intrinioClient');
    const res = await getOptionChainEodRowsIntrinio(ticker, exp, session).catch(() => null);
    const day = res && !res.missing && !res.truncated ? sessionDayFromRows(res.rows, session) : null;
    if (!day) {
        if (failedAt.size > 2000) failedAt.clear();
        failedAt.set(key, Date.now());
        return null;
    }
    await setInCache(key, day, DAY_TTL_SEC).catch(() => false);
    return day;
}

/**
 * 수집기 저장본을 읽은 직후에 부른다. 거래일 체인이면 아무것도 읽지 않고 그대로 돌려준다.
 * fetch=false: 저장된 거래량만 본다(수천 종목을 도는 계산이 공급사를 더 부르지 않게).
 */
export async function settleProbeForSession<T extends Parameters<typeof settleHolidayProbe>[0]>(
    ticker: string, probe: T | null | undefined, opts: { fetch?: boolean } = {},
): Promise<T | null | undefined> {
    const session = holidayProbeSession(probe);
    if (!probe || !session) return probe;
    const t = ticker.toUpperCase(), exp = probe.weeklyExpiry ?? '';
    const key = dayKey(t, exp, session);
    let day = exp ? await getFromCache<SessionDay>(key).catch(() => null) : null;
    if (!day && exp && opts.fetch) {
        let f = flights.get(key);
        if (!f) {
            f = fetchDay(key, t, exp, session).finally(() => { flights.delete(key); });
            flights.set(key, f);
        }
        day = await f;
    }
    return settleHolidayProbe(probe, day);
}
