import { createHash, randomUUID } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import { inQuietHours } from '../signals/plan';
import { parseRecord, wantsPush, type PushTokenRecord } from '../push/prefs';
import type { SignalPushItem, SendOutcome } from '../push/sendSignal';
import { cashSessionPhaseAt } from '../marketCalendar';
import { locales, tidyText, type Locale, type Shock } from './event';

// One notification per stage per futures session, even if direction reverses.
export const PUSH_CLAIM = `
if redis.call('EXISTS',KEYS[4]) == 1 then return 0 end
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
redis.call('HSET',KEYS[1],unpack(ARGV))
redis.call('EXPIRE',KEYS[1],172800)
return 1`;

// Daily counters include both possible deliveries. Retrying a completed stats write is idempotent.
export const PUSH_STATS = `
if redis.call('EXISTS',KEYS[2]) == 1 then return 0 end
local row = cjson.decode(ARGV[1])
local function add(dst, src)
  for key,value in pairs(src) do
    if type(value) == 'number' then dst[key] = (dst[key] or 0) + value
    elseif type(value) == 'table' and type(dst[key]) == 'table' then add(dst[key], value) end
  end
end
local previous = redis.call('GET',KEYS[1])
if previous then
  local old = cjson.decode(previous)
  add(row, old)
  if old.at > row.at then row.at = old.at; row.body = old.body end
end
redis.call('SET',KEYS[1],cjson.encode(row),'EX',ARGV[2])
redis.call('SET',KEYS[2],ARGV[1],'EX',ARGV[2])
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

export async function pushShock(redis: Redis, shock: Shock, enabled: () => Promise<boolean>,
    send: (items: SignalPushItem[]) => Promise<Map<string, SendOutcome>>, now = Date.now) {
    if (cashSessionPhaseAt(now()) === 'regular' || !await enabled()) return true;
    const tokens = await redis.smembers('push:token_list');
    const counts = () => ({ targets: 0, sent: 0, fail: 0 });
    const byPlatform = { ios: { ...counts(), optedOut: 0 }, android: { ...counts(), optedOut: 0 } };
    const byLocale = { ko: counts(), en: counts(), ja: counts() };
    const active = { seen1d: { ios: 0, android: 0 }, seen7d: { ios: 0, android: 0 }, new7d: { ios: 0, android: 0 } };
    const stats = { type: 'shock', day: shock.day, at: new Date(now()).toISOString(), total: tokens.length,
        ...counts(), optedOut: 0, noRecord: 0, pruned: 0, byPlatform, byLocale, active,
        body: Object.fromEntries(locales.map(l => [l, { ai: !!shock.evidenceIds.length, reason: 'checked', text: shock.copy[l].cause }])) };
    const pending: NonNullable<ReturnType<typeof shockTarget>>[] = [];
    for (let i = 0; i < tokens.length; i += 100) {
        const batch = tokens.slice(i, i + 100);
        const rows = await redis.mget(...batch.map(t => 'push:tokens:' + t));
        batch.forEach((t, j) => {
            const r = parseRecord<PushTokenRecord>(rows[j]);
            if (!r) stats.noRecord++;
            const plat = r?.platform === 'ios' || !t.includes(':') ? 'ios' : 'android';
            const seen = now() - Date.parse(r?.lastSeenAt || ''), first = now() - Date.parse(r?.firstSeenAt || '');
            if (seen >= 0 && seen <= 864e5) active.seen1d[plat]++;
            if (seen >= 0 && seen <= 7 * 864e5) active.seen7d[plat]++;
            if (first >= 0 && first <= 7 * 864e5) active.new7d[plat]++;
            const target = shockTarget(t, r, shock, now());
            if (target) pending.push(target);
            else { stats.optedOut++; byPlatform[plat].optedOut++; }
        });
    }
    if (cashSessionPhaseAt(now()) === 'regular' || !await enabled()) return true;
    const statsKey = 'push:stats:shock:event:' + shock.id;
    const stagesKey = 'futures:shock:pushStages:' + shock.session;
    if (!await redis.eval(PUSH_CLAIM, ['futures:shock:sent:' + shock.id, stagesKey, stagesKey + ':' + shock.stage, statsKey],
        [shock.stage, shock.id])) return true;
    const lease = 'futures:shock:pushLease:' + shock.id, worker = randomUUID();
    const renew = (action: 'acquire' | 'renew') => redis.eval(RENEW, [lease], [worker, action]);
    if (!await renew('acquire')) return false;
    const ledger = 'futures:shock:devices:' + shock.id;
    const done = await redis.hgetall<Record<string, string>>(ledger) ?? {};
    const deviceId = (token: string) => createHash('sha256').update(token).digest('hex');
    const remaining = pending.filter(t => {
        const previous = done[deviceId(t.item.token)];
        return !previous || /:retry[12]$/.test(previous);
    });
    let retryNeeded = false;
    for (let i = 0; i < remaining.length; i += 100) {
        if (cashSessionPhaseAt(now()) === 'regular' || !await enabled()) return false;
        if (!await renew('renew')) return false;
        const chunk = remaining.slice(i, i + 100);
        const outcomes = await send(chunk.map(t => t.item));
        const checkpoint: string[] = [];
        for (const { item, locale, platform } of chunk) {
            const outcome = outcomes.get(item.id);
            if (!outcome) continue;
            const key = deviceId(item.token);
            let result = outcome === 'ok' ? 'sent' : 'fail';
            if (outcome === 'fail' && !done[key]?.endsWith(':retry2')) {
                result = done[key]?.endsWith(':retry1') ? 'retry2' : 'retry1';
                retryNeeded = true;
            }
            done[key] = [locale, platform, result].join(':');
            checkpoint.push(key, done[key]);
        }
        if (checkpoint.length) await redis.eval(CHECKPOINT, [ledger], checkpoint);
        if (checkpoint.length !== chunk.length * 2) return false;
    }
    if (retryNeeded) {
        await redis.eval(RELEASE, [lease], [worker]);
        return false;
    }
    for (const delivery of Object.values(done)) {
        const [locale, platform, status] = delivery.split(':') as [Locale, 'ios' | 'android', string];
        // A previously failed device may have opted out before the next drain.
        const result = status === 'sent' ? 'sent' : 'fail';
        for (const group of [stats, byLocale[locale], byPlatform[platform]]) { group.targets++; group[result]++; }
    }
    await redis.eval(PUSH_STATS, ['push:stats:shock:' + shock.day, statsKey],
        [JSON.stringify(stats), 60 * 86400]);
    return true;
}
