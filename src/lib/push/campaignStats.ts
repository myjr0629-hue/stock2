import type { Redis } from '@upstash/redis';
import { setInCache } from '@/services/redisClient';

const platforms = ['ios', 'android'] as const;
const reasons = ['dead', 'fail', 'other', 'batch-error'] as const;
const reasonFields = platforms.flatMap(platform => reasons.map(reason => ({ platform, reason })));
export type FailReasons = Record<typeof platforms[number], Partial<Record<typeof reasons[number], number>>>;

export async function saveCampaignStats(
  redis: Redis, key: string, loc: string, counters: Record<string, number>, failReasons?: FailReasons,
) {
  const pipe = redis.multi();
  const fields = Object.entries(counters);
  // 재시도에서 이번에 없는 사유도 0씩 더해 언어별 누계를 다시 받는다.
  if (failReasons) {
    for (const { platform, reason } of reasonFields) {
      fields.push([`failReasons.${platform}.${reason}`, failReasons[platform][reason] ?? 0]);
    }
  }
  for (const [field, value] of fields) {
    pipe.hincrby(key, field, value);
    pipe.hincrby(key, `${loc}_${field}`, value);
  }
  pipe.expire(key, 60 * 86400);
  const totals = await pipe.exec<number[]>();
  // mkt-push reads the per-locale cumulative snapshot via EC2 MGET.
  const keys = Object.keys(counters);
  const localeTotal = (i: number) => totals[2 * i + 1];
  const summary: Record<string, number | FailReasons> = Object.fromEntries(keys.map((field, i) => [field, localeTotal(i)]));
  if (failReasons) {
    const cumulative: FailReasons = { ios: {}, android: {} };
    reasonFields.forEach(({ platform, reason }, i) => {
      const count = localeTotal(keys.length + i);
      if (count) cumulative[platform][reason] = count;
    });
    summary.failReasons = cumulative;
  }
  return setInCache(`${key}:${loc}`, summary, 60 * 86400);
}
