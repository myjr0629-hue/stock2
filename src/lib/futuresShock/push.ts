import { createHash, randomUUID } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import { inQuietHours } from '../signals/plan';
import { parseRecord, wantsPush, type PushTokenRecord } from '../push/prefs';
import type { SignalPushItem, SendOutcome } from '../push/sendSignal';
import { cashSessionPhaseAt } from '../marketCalendar';
import { LIMITS, locales, tidyText, type Locale, type Shock } from './event';

// One notification per stage per futures session, even if direction reverses.
export const PUSH_CLAIM = `
local previous = redis.call('GET',KEYS[4])
if previous and not cjson.decode(previous).pending then return 0 end
local owner = redis.call('GET',KEYS[3])
if owner and owner ~= ARGV[2] then return 0 end
if not owner then
  if redis.call('EXISTS',KEYS[1]) == 1 or redis.call('SISMEMBER',KEYS[2],ARGV[1]) == 1 or redis.call('SCARD',KEYS[2]) >= 2 then return 0 end
  redis.call('SET',KEYS[3],ARGV[2],'EX',172800)
  redis.call('SADD',KEYS[2],ARGV[1])
  redis.call('EXPIRE',KEYS[2],172800)
end
return 1`;

// A second drain leaves the outbox pending while a live worker owns the batch.
const RENEW = `
local owner = redis.call('GET',KEYS[1])
if (owner and owner ~= ARGV[1]) or (not owner and ARGV[2] ~= 'acquire') then return 0 end
redis.call('SET',KEYS[1],ARGV[1],'EX',120)
return 1`;
const RELEASE = `if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0`;
const CHECKPOINT = `
if redis.call('GET',KEYS[2]) ~= ARGV[1] then return 0 end
redis.call('HSET',KEYS[1],unpack(ARGV,2))
redis.call('EXPIRE',KEYS[1],172800)
return 1`;

// Replace this event's contribution in the daily aggregate on each retry.
export const PUSH_STATS = `
if redis.call('GET',KEYS[3]) ~= ARGV[3] then return 0 end
local old = redis.call('GET',KEYS[2])
if old and not cjson.decode(old).pending then return 1 end
local function add(dst, src, sign)
  for k,v in pairs(src) do
    if type(v) == 'number' then dst[k] = (dst[k] or 0) + sign * v
    elseif type(v) == 'table' and type(dst[k]) == 'table' then add(dst[k],v,sign) end
  end
end
local cached = redis.call('GET',KEYS[1])
local daily = cjson.decode(ARGV[1])
daily.pending = nil
if cached then
  local previous = cjson.decode(cached)
  add(daily,previous,1)
  if old then add(daily,cjson.decode(old),-1) end
  if previous.at > daily.at then daily.at = previous.at; daily.body = previous.body end
end
redis.call('SET',KEYS[1],cjson.encode(daily),'EX',ARGV[2])
redis.call('SET',KEYS[2],ARGV[1],'EX',ARGV[2])
redis.call('DEL',KEYS[3])
return 1`;

export function shockTarget(token: string, raw: unknown, shock: Shock, now: number) {
    const r = parseRecord<PushTokenRecord>(raw);
    if (!r || r.app !== 'signum' || r.notifPerm === false || !wantsPush(r, 'morning')) return null;
    const locale: Locale = r.locale === 'ko' || r.locale === 'ja' ? r.locale : 'en';
    const platform = r.platform === 'ios' || !token.includes(':') ? 'ios' as const : 'android' as const;
    const path = '/app-view/dash#futures-shock';
    const item: SignalPushItem = { id: token, token, platform, title: shock.copy[locale].title, body: tidyText(shock.copy[locale].cause),
        quiet: inQuietHours(r.tz || null, now), thread: 'futures-shock', data: { type: 'futures_shock', locale, path, url: '/' + locale + path } };
    return { item, locale, platform };
}

type Platform = 'ios' | 'android';
type AudienceCounts = {
    at: string; total: number; noRecord: number; optedOut: number;
    active: Record<'seen1d' | 'seen7d' | 'new7d', Record<Platform, number>>;
    byPlatform: Record<Platform, { optedOut: number }>;
};
type Audience = AudienceCounts & { members: Record<string, string> };

export async function pushShock(redis: Redis, shock: Shock, enabled: () => Promise<boolean>,
    send: (items: SignalPushItem[]) => Promise<Map<string, SendOutcome>>, now = Date.now) {
    const canSend = async () => now() < shock.expiresAt && cashSessionPhaseAt(now()) !== 'regular' && await enabled();
    const statsKey = 'push:stats:shock:event:' + shock.id;
    const ledger = 'futures:shock:devices:' + shock.id;
    const lease = 'futures:shock:pushLease:' + shock.id, worker = randomUUID();
    const renew = (action: 'acquire' | 'renew') => redis.eval(RENEW, [lease], [worker, action]);
    if (!await renew('acquire')) return false;
    const release = async (complete: boolean) => { await redis.eval(RELEASE, [lease], [worker]); return complete; };
    const saved = await redis.get<AudienceCounts & { pending?: boolean }>(statsKey);
    if (saved && !saved.pending) return release(true);
    const done = await redis.hgetall<Record<string, string>>(ledger) ?? {};
    const audienceKey = ledger + ':audience';
    const audience = await redis.get<Audience>(audienceKey);
    const started = !!audience || !!saved || Object.keys(done).length > 0;
    const fresh = now() - shock.at <= LIMITS.fresh;
    const sending = await canSend();
    if (!started && (!fresh || !sending)) return release(true);
    if (!sending && now() < shock.expiresAt) return release(false);
    const stagesKey = 'futures:shock:pushStages:' + shock.session;
    if (!await redis.eval(PUSH_CLAIM, ['futures:shock:sent:' + shock.id, stagesKey, stagesKey + ':' + shock.stage, statsKey],
        [shock.stage, shock.id])) return release(true);
    const deviceId = (token: string) => createHash('sha256').update(token).digest('hex');
    const tokens = await redis.smembers('push:token_list');
    const counts = () => ({ targets: 0, sent: 0, fail: 0 });
    const first: Audience = audience ?? {
        at: saved?.at ?? new Date(now()).toISOString(), total: saved?.total ?? tokens.length,
        optedOut: saved?.optedOut ?? 0, noRecord: saved?.noRecord ?? 0,
        byPlatform: { ios: { optedOut: saved?.byPlatform.ios.optedOut ?? 0 }, android: { optedOut: saved?.byPlatform.android.optedOut ?? 0 } },
        active: saved?.active ?? { seen1d: { ios: 0, android: 0 }, seen7d: { ios: 0, android: 0 }, new7d: { ios: 0, android: 0 } },
        members: {},
    };
    // Pending events from before the audience snapshot already have per-device checkpoints.
    if (!audience) {
        for (const [id, delivery] of Object.entries(done)) first.members[id] = delivery.slice(0, delivery.lastIndexOf(':'));
    }
    const remaining: NonNullable<ReturnType<typeof shockTarget>>[] = [];
    for (let i = 0; i < tokens.length; i += 100) {
        const batch = tokens.slice(i, i + 100);
        const rows = await redis.mget(...batch.map(t => 'push:tokens:' + t));
        batch.forEach((t, j) => {
            const id = deviceId(t);
            const r = parseRecord<PushTokenRecord>(rows[j]);
            const target = shockTarget(t, r, shock, now());
            if (!audience && !saved) {
                const plat = r?.platform === 'ios' || !t.includes(':') ? 'ios' : 'android';
                if (!r) first.noRecord++;
                const seen = now() - Date.parse(r?.lastSeenAt || ''), added = now() - Date.parse(r?.firstSeenAt || '');
                if (seen >= 0 && seen <= 864e5) first.active.seen1d[plat]++;
                if (seen >= 0 && seen <= 7 * 864e5) first.active.seen7d[plat]++;
                if (added >= 0 && added <= 7 * 864e5) first.active.new7d[plat]++;
                if (target) first.members[id] ??= target.locale + ':' + target.platform;
                else if (!first.members[id]) { first.optedOut++; first.byPlatform[plat].optedOut++; }
            }
            if (target && first.members[id] && sending && (done[id] ? /:retry[12]$/.test(done[id]) : fresh)) remaining.push(target);
        });
    }
    if (!audience) {
        // An interrupted legacy batch may only have checkpoints for devices already removed from the list.
        first.total = Math.max(first.total, Object.keys(first.members).length + first.optedOut);
        if (!await renew('renew') || !await redis.set(audienceKey, first, { nx: true, ex: 172800 })) return release(false);
    }
    let retryNeeded = false;
    for (let i = 0; i < remaining.length; i += 100) {
        if (!await canSend()) return false;
        if (!await renew('renew')) return false;
        const chunk = remaining.slice(i, i + 100);
        const outcomes = await send(chunk.map(t => t.item));
        const checkpoint: string[] = [];
        for (const { item, locale, platform } of chunk) {
            const outcome = outcomes.get(item.id) ?? 'fail';
            const key = deviceId(item.token);
            let result = outcome === 'ok' ? 'sent' : 'fail';
            if (outcome === 'fail' && !done[key]?.endsWith(':retry2')) {
                result = done[key]?.endsWith(':retry1') ? 'retry2' : 'retry1';
                retryNeeded = true;
            }
            done[key] = [locale, platform, result].join(':');
            checkpoint.push(key, done[key]);
        }
        if (!await redis.eval(CHECKPOINT, [ledger, lease], [worker, ...checkpoint])) return false;
    }
    const { members, ...baseline } = first;
    const byPlatform = { ios: { ...counts(), ...baseline.byPlatform.ios }, android: { ...counts(), ...baseline.byPlatform.android } };
    const byLocale = { ko: counts(), en: counts(), ja: counts() };
    const stats = { type: 'shock', day: shock.day, ...baseline, ...counts(), pruned: 0, byPlatform, byLocale,
        body: Object.fromEntries(locales.map(l => [l, { ai: !!shock.evidenceIds.length, reason: 'checked', text: shock.copy[l].cause }])) };
    for (const [id, membership] of Object.entries(members)) {
        const [locale, platform] = membership.split(':') as [Locale, Platform];
        const status = done[id]?.split(':')[2] ?? 'fail';
        // A previously failed device may have opted out before the next drain.
        const result = status === 'sent' ? 'sent' : 'fail';
        for (const group of [stats, byLocale[locale], byPlatform[platform]]) {
            group.targets++;
            if (!status.startsWith('retry') || !retryNeeded) group[result]++;
        }
    }
    const recorded = await redis.eval(PUSH_STATS, ['push:stats:shock:' + shock.day, statsKey, lease],
        [JSON.stringify({ ...stats, pending: retryNeeded }), 60 * 86400, worker]);
    return !!recorded && !retryNeeded;
}
