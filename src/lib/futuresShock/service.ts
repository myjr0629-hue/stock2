import { Redis } from '@upstash/redis';
import { LATEST, enabled, switchOn } from './read';
import { runLadder } from '../ai/llmLadder';
import { SYSTEM } from './commentary';
import { LIMITS, type Sample, type Shock } from './event';
import { storedBackdrop, storedContext } from './inputs';
import { runShock, type ShockDeps } from './run';
import { pushShock } from './push';

const PENDING = 'futures:shock:pending';

// The short lease avoids paying twice during overlapping cron runs. Publication rechecks stage atomically.
const RESERVE = `
if tonumber(redis.call('GET',KEYS[3]) or 0) >= 3 or tonumber(redis.call('GET',KEYS[1]) or 0) >= tonumber(ARGV[1]) then return 0 end
return redis.call('SET',KEYS[2],1,'EX',150,'NX') and 1 or 0`;
const TAKE_ATTEMPT = `
local used = tonumber(redis.call('GET',KEYS[1]) or 0)
if used >= 3 then return 0 end
redis.call('SET',KEYS[1],used+1,'EX',172800)
return 1`;
export const PUBLISH = `
local event = cjson.decode(ARGV[1])
if tonumber(redis.call('GET',KEYS[1]) or 0) >= event.stage then return 0 end
local latest = redis.call('GET',KEYS[2])
if latest and cjson.decode(latest).at > event.at then return 0 end
redis.call('SET',KEYS[1],event.stage,'EX',172800)
redis.call('SET',KEYS[2],ARGV[1],'EX',ARGV[2])
redis.call('LPUSH',KEYS[3],ARGV[1])
redis.call('EXPIRE',KEYS[3],2592000)
if ARGV[3] == '1' then
  redis.call('HSET',KEYS[4],event.id,ARGV[1])
  redis.call('EXPIRE',KEYS[4],900)
end
return 1`;

export async function processShock(dry: boolean) {
    // Lazy: disabled runs and regular hours do not need the event ledger.
    let client: Redis;
    const redis = () => client ??= Redis.fromEnv();
    const state = (e: { session: string; direction: string }) => 'futures:shock:stage:' + e.session + ':' + e.direction;
    const pushEnabled = async () => await enabled() && await switchOn('futures-shock-push:on');
    async function drain() {
        const rows = await redis().hgetall<Record<string, Shock>>(PENDING);
        for (const e of Object.values(rows || {}).sort((a, b) => a.at - b.at)) {
            if (e.at >= Date.now() - LIMITS.fresh && e.expiresAt > Date.now()) {
                const complete = await pushShock(redis(), e, pushEnabled, async items => (await import('../push/sendSignal')).sendSignalPushes(items));
                if (!complete) continue;
            }
            await redis().hdel(PENDING, e.id);
        }
    }
    const deps: ShockDeps = {
        now: Date.now, enabled, backdrop: storedBackdrop, context: storedContext,
        async samples(session, sample, readOnly) {
            const bucket = Math.floor(sample.at / LIMITS.interval);
            const key = (slot: number) => 'futures:shock:sample:trade:' + session + ':' + slot;
            const keys = Array.from({ length: LIMITS.window / LIMITS.interval + 1 }, (_, i) => key(bucket - i));
            const rows = await redis().mget<(Sample | null)[]>(...keys);
            if (!readOnly) await redis().set(key(bucket), sample, { nx: true, ex: 75 * 60 });
            return rows.filter((s): s is Sample => !!s);
        },
        async reserve(e) { return !!await redis().eval(RESERVE, [state(e), 'futures:shock:lease:' + e.id, 'futures:shock:attempts:' + e.id], [e.stage]); },
        async takeAttempt(e) { return !!await redis().eval(TAKE_ATTEMPT, ['futures:shock:attempts:' + e.id], []); },
        async generate(f, e, dryRun, retry) {
            const out = await runLadder({ purpose: 'FuturesShock', dryRun, system: SYSTEM, userPrompt: JSON.stringify({ facts: f, trigger: e, repair: retry ? 'Previous draft failed. Match supporting headline words and IDs. No literal numbers; use only listed fact references. Keep translations aligned.' : undefined }),
                expectJson: true, locale: 'multi', maxTokens: 2100, timeoutMs: 50_000 }, async () => { throw Error('credit providers unavailable'); });
            return out.text;
        },
        async publish(e) {
            const notify = await switchOn('futures-shock-push:on');
            return !!await redis().eval(PUBLISH, [state(e), LATEST, 'futures:shock:' + e.day, PENDING], [JSON.stringify(e), LIMITS.ttl, notify ? 1 : 0]);
        },
        push: drain,
    };
    const result = await runShock(deps, dry);
    if (!dry && result.status !== 'inactive' && result.status !== 'published') await drain();
    return result;
}
