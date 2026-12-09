import type { Redis } from '@upstash/redis';
import { setInCache } from '@/services/redisClient';

export async function saveCampaignStats(redis: Redis, key: string, loc: string, counters: Record<string, number>) {
  const pipe = redis.multi();
  for (const [field, value] of Object.entries(counters)) {
    pipe.hincrby(key, field, value);
    pipe.hincrby(key, `${loc}_${field}`, value);
  }
  pipe.expire(key, 60 * 86400);
  const totals = await pipe.exec<number[]>();
  // mkt-push reads the per-locale cumulative snapshot via EC2 MGET.
  const summary = Object.fromEntries(Object.keys(counters).map((field, i) => [field, totals[2 * i + 1]]));
  return setInCache(`${key}:${loc}`, summary, 60 * 86400);
}
