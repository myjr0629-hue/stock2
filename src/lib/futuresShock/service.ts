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
  redis.call('EXPIRE',KEYS[4],86400)
end
return 1`;

/** 원인 없이 나간 같은 사건의 글만 바꾼다 — 그 사이 더 큰 사건이나 원인 있는 글이 들어왔으면 그대로 둔다. */
export const REVISE = `
local raw = redis.call('GET',KEYS[1])
if not raw then return 0 end
local shown, event = cjson.decode(raw), cjson.decode(ARGV[1])
if shown.id ~= event.id or shown.at > event.at or (shown.sources and #shown.sources > 0) then return 0 end
redis.call('SET',KEYS[1],ARGV[1],'KEEPTTL')
redis.call('LPUSH',KEYS[2],ARGV[1])
redis.call('EXPIRE',KEYS[2],2592000)
return 1`;
export const TAKE_REVISION = `
if tonumber(redis.call('GET',KEYS[1]) or 0) >= 8 or redis.call('EXISTS',KEYS[2]) == 1 then return 0 end
redis.call('INCR',KEYS[1])
redis.call('EXPIRE',KEYS[1],172800)
redis.call('SET',KEYS[2],1,'EX',840)
return 1`;

export async function drainShockQueue(redis: Redis, pushEnabled: () => Promise<boolean>, send: Parameters<typeof pushShock>[3], now = Date.now) {
    const rows = await redis.hgetall<Record<string, Shock>>(PENDING);
    for (const event of Object.values(rows || {}).sort((a, b) => a.at - b.at)) {
        if (await pushShock(redis, event, pushEnabled, send, now)) await redis.hdel(PENDING, event.id);
    }
}

export async function processShock(dry: boolean) {
    // Lazy: disabled runs and regular hours do not need the event ledger.
    let client: Redis;
    const redis = () => client ??= Redis.fromEnv();
    const state = (e: { session: string; direction: string }) => 'futures:shock:stage:' + e.session + ':' + e.direction;
    const pushEnabled = async () => await enabled() && await switchOn('futures-shock-push:on');
    const drain = () => drainShockQueue(redis(), pushEnabled, async items => (await import('../push/sendSignal')).sendSignalPushes(items));
    const deps: ShockDeps = {
        now: Date.now, enabled, backdrop: storedBackdrop, context: storedContext,
        async samples(session, sample, readOnly) {
            const key = 'futures:shock:overnight:' + session;
            const rows = await redis().hgetall<Record<string, Sample>>(key);
            if (!readOnly) {
                await redis().multi().hsetnx(key, String(sample.at), sample).expire(key, 86400).exec();
            }
            return Object.values(rows ?? {});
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
        current: () => redis().get<Shock>(LATEST),
        async takeRevision(e) { return !!await redis().eval(TAKE_REVISION, ['futures:shock:revisions:' + e.id, 'futures:shock:revision-wait:' + e.id], []); },
        async revise(e) { return !!await redis().eval(REVISE, [LATEST, 'futures:shock:' + e.day], [JSON.stringify(e)]); },
    };
    const result = await runShock(deps, dry);
    if (!dry && result.status !== 'inactive' && result.status !== 'published' && result.status !== 'revised') await drain();
    return result;
}
