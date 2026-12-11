import type { Redis } from '@upstash/redis';
import { PRO_ANNUAL_PRODUCT_ID, PRO_ENTITLEMENT_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';
import { CONFIRMED_EARNINGS } from '@/lib/earningsConfirmed';
import { mdw, phaseOf, selectWeekEntries, weekRangeET } from '@/lib/earningsWeek';
import { trialSwitchOn } from '@/lib/app/trialReminder';
import { COMEBACK_ENTRY_KEY, COMEBACK_ZSET, COMEBACK_KR_AD_PREFIX, COMEBACK_KR_OPTOUT, comebackKoreaRecipient, openUid, sealUid, type ComebackTokenRec } from './comebackPush';
import { parseRecord } from './prefs';
import { promoAllowed, toPromoLoc } from './promoConsent';
import { localHourIn, TRIAL_PUSH_HOURS, TRIAL_PUSH_KEY, type TrialPushRecord } from './trialPush';
import { bindValue, boundToken, WEEK_APP_ON, WEEK_PUSH_ON, weekTokenGap, otherTrialTokenGap } from './trialPushLua';
import { TRIAL_PUSH_LAST_UID_KEY } from './trialValuePush';
import { RC_UID_RE, TRIAL_PUSH_OWNER_KEY, TRIAL_PUSH_UID_KEY, trialUidHash } from './trialVerify';
import type { SignalPushItem } from './sendSignal';

type Platform = 'ios' | 'android';
const DAY = 86400_000;
const RUN_CAP = 10;
const DUE = 'push:codeuser-week:due';
const entryKey = (owner: string) => `push:codeuser-week:entry:${owner}`;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ms = (v: unknown) => typeof v === 'string' ? Date.parse(v) : NaN;
const trialProduct = (v: unknown) => typeof v === 'string' && [PRO_MONTHLY_PRODUCT_ID, PRO_ANNUAL_PRODUCT_ID].includes(v.split(':')[0]);

/** Only the same original trial, with complete subscriber purchase history and no active entitlement. */
export function codeuserRcEligible(body: unknown, platform: Platform, now: number, expiry: number) {
  if (!Number.isFinite(expiry) || now - expiry < 3 * DAY || now - expiry > 120 * DAY) return false;
  const s = object(body) && body.subscriber;
  if (!object(s) || !object(s.entitlements) || !object(s.subscriptions) || !object(s.non_subscriptions)) return false;
  if (Object.values(s.non_subscriptions).some(v => !Array.isArray(v) || v.length > 0)) return false;
  if (Object.values(s.entitlements).some(v => !object(v) || !(ms(v.expires_date) <= now) || ms(v.grace_period_expires_date) > now)) return false;
  const pro = s.entitlements[PRO_ENTITLEMENT_ID];
  if (!object(pro) || !trialProduct(pro.product_identifier) || ms(pro.expires_date) !== expiry) return false;
  const entries = Object.entries(s.subscriptions);
  if (entries.length !== 1) return false;
  const [product, sub] = entries[0];
  if (product.split(':')[0] !== String(pro.product_identifier).split(':')[0] || !object(sub)) return false;
  const purchased = ms(sub.purchase_date);
  return sub.period_type === 'trial' && sub.store === (platform === 'ios' ? 'app_store' : 'play_store') &&
    sub.is_sandbox === false && sub.ownership_type === 'PURCHASED' && !sub.billing_issues_detected_at &&
    Number.isFinite(ms(sub.unsubscribe_detected_at)) && ms(sub.expires_date) === expiry && purchased < expiry &&
    Math.abs(ms(sub.original_purchase_date) - purchased) <= 300_000 && !(ms(sub.grace_period_expires_date) > now) &&
    (!object(sub.price) || sub.price.amount === 0);
}

const INDEX = `
if redis.call('GET', KEYS[1]) ~= '1' or redis.call('GET', KEYS[2]) ~= ARGV[1] or redis.call('GET', KEYS[3]) ~= ARGV[2] then return 0 end
local score = tonumber(redis.call('ZSCORE', KEYS[5], ARGV[2]) or '0')
if score > tonumber(ARGV[3]) then return 0 end
redis.call('SET', KEYS[4], ARGV[4], 'EX', ARGV[5])
redis.call('ZADD', KEYS[5], ARGV[3], ARGV[2])
redis.call('EXPIRE', KEYS[5], 121 * 86400)
redis.call('EXPIRE', KEYS[2], ARGV[5])
redis.call('EXPIRE', KEYS[3], ARGV[5])
return 1`;

/** The authenticated expiration supplies a recoverable RC identity. A binding must already exist on both sides. */
export async function indexCodeuserExpiration(body: unknown, db: Redis, secret: string, now = Date.now()) {
  const e = object(body) && body.event;
  if (!object(e) || e.type !== 'EXPIRATION' || e.period_type !== 'TRIAL' || e.environment !== 'PRODUCTION' ||
      e.expiration_reason === 'BILLING_ERROR' || !trialProduct(e.product_id) || !secret) return;
  const platform = e.store === 'APP_STORE' ? 'ios' : e.store === 'PLAY_STORE' ? 'android' : null;
  const x = e.expiration_at_ms;
  if (!platform || typeof x !== 'number' || !Number.isSafeInteger(x) || x > now || x + 120 * DAY < now) return;
  if (!trialSwitchOn(await db.get(WEEK_PUSH_ON))) return;
  const aliases = Array.isArray(e.aliases) ? e.aliases.slice(0, 5) : [];
  for (const uid of new Set([e.app_user_id, e.original_app_user_id, ...aliases])) {
    if (typeof uid !== 'string' || !RC_UID_RE.test(uid)) continue;
    const owner = trialUidHash(uid);
    const binding = await db.get(TRIAL_PUSH_UID_KEY(owner));
    const token = boundToken(binding);
    if (!token) continue;
    if (platform === 'android') {
      const rec = parseRecord<TrialPushRecord>(await db.get(TRIAL_PUSH_KEY(token)));
      if (!rec?.verified || !rec.codeuserWeek || rec.expiresAt !== x || rec.platform !== platform) continue;
    }
    const sealed = sealUid(uid, secret);
    if (!sealed) return;
    const ttl = Math.max(1, Math.ceil((x + 120 * DAY - now) / 1000) + 1);
    const indexed = await db.eval(INDEX, [WEEK_PUSH_ON, TRIAL_PUSH_UID_KEY(owner), TRIAL_PUSH_OWNER_KEY(token), entryKey(owner), DUE],
      [bindValue(token), owner, x, JSON.stringify({ x, sealed, platform, bound: binding }), ttl]);
    if (Number(indexed) === 1) return;
  }
}

function deviceSkip(device: ComebackTokenRec | null, platform: Platform, now: number) {
  if (!device || device.platform !== platform || device.app !== 'signum') return 'device';
  if (device.notifPerm !== true || device.preferences?.enabled === false || !promoAllowed(device)) return 'permission';
  const hour = device.tz ? localHourIn(now, device.tz) : null;
  return hour === null || hour < TRIAL_PUSH_HOURS[0] || hour >= TRIAL_PUSH_HOURS[1] ? 'quiet_hours' : null;
}

function pushCopy(device: ComebackTokenRec, now: number) {
  const loc = toPromoLoc(device.locale);
  const week = weekRangeET(now);
  const row = !week.rolled && selectWeekEntries(CONFIRMED_EARNINGS, week.start, week.end).find(r => phaseOf(r.date, r.hour, now) !== 'done');
  const copy = {
    ko: ['PRO 7일 더 무료', '7일 무료 후 월간 구독이 자동 갱신됩니다. 언제든 해지할 수 있어요.', '이번 주 실적'],
    en: ['7 more days of PRO free', 'After 7 free days, the monthly subscription renews automatically. Cancel anytime.', 'Earnings this week'],
    ja: ['PROをさらに7日間無料で', '7日間無料、その後は月額で自動更新されます。いつでも解約できます。', '今週の決算'],
  }[loc];
  const korea = comebackKoreaRecipient(device);
  return { title: (korea ? COMEBACK_KR_AD_PREFIX : '') + copy[0], body:
    [row && `${copy[2]} · ${row.ticker} · ${mdw(row.date, loc)} (ET)`, copy[1], korea && COMEBACK_KR_OPTOUT].filter(Boolean).join('\n') };
}

const CLAIM = `
if redis.call('GET', KEYS[1]) ~= '1' or redis.call('GET', KEYS[2]) ~= '1' then return 'switch_off' end
if redis.call('GET', KEYS[3]) ~= ARGV[1] or redis.call('GET', KEYS[4]) ~= ARGV[2] then return 'unbound' end
if redis.call('EXISTS', KEYS[5], KEYS[6]) > 0 then return 'sent' end
if redis.call('EXISTS', KEYS[7], KEYS[10]) > 0 then return 'recent_push' end
local entry = redis.call('GET', KEYS[8])
local device = redis.call('GET', KEYS[9])
if not entry or not device then return 'changed' end
local e = cjson.decode(entry)
if (e.sealed or e.u) ~= ARGV[3] then return 'changed' end
local d = cjson.decode(device)
local expected = cjson.decode(ARGV[4])
if d.platform ~= expected.platform or d.app ~= expected.app or d.notifPerm ~= true or d.tz ~= expected.tz or d.locale ~= expected.locale then return 'changed' end
local a,b = d.preferences or {}, expected.preferences or {}
if a.enabled ~= b.enabled or a.promo ~= b.promo then return 'changed' end
redis.call('SET', KEYS[5], '1')
redis.call('SET', KEYS[6], '1')
redis.call('SET', KEYS[7], '1', 'EX', 86400)
redis.call('SET', KEYS[11], '1', 'EX', 86400)
return 'claimed'`;

async function readSubscriber(uid: string, platform: Platform) {
  const key = platform === 'ios' ? process.env.NEXT_PUBLIC_RC_IOS_KEY : process.env.NEXT_PUBLIC_RC_ANDROID_KEY;
  if (!key) return null;
  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}`, {
    cache: 'no-store', headers: { Authorization: `Bearer ${key}`, 'X-Platform': platform }, signal: AbortSignal.timeout(2000),
  });
  return res.ok ? res.json() : null;
}

export async function runCodeuserWeek(db: Redis, now: number, dry: boolean, priorOwners: Set<string>, read = readSubscriber,
  send = (items: SignalPushItem[]) => import('./sendSignal').then(m => m.sendSignalPushes(items))) {
  const result = { on: false, candidates: 0, wouldSend: 0, skipped: {} as Record<string, number>,
    preview: [] as Array<{ platform: string; locale: string; title: string; body: string }>, sent: 0, failed: 0 };
  const skip = (k: string) => { result.skipped[k] = (result.skipped[k] ?? 0) + 1; };
  try {
    const flags = await db.mget(WEEK_APP_ON, WEEK_PUSH_ON);
    result.on = flags.length === 2 && flags.every(trialSwitchOn);
    if (!result.on && !dry) return result;
    if (!dry) await db.zremrangebyscore(DUE, 0, now - 120 * DAY - 1);
    // Existing iOS comeback entries have a recoverable ID for five days. Read before that pass sweeps its shorter window.
    const [indexed, old] = await Promise.all([
      db.zrange<string[]>(DUE, now - 120 * DAY, now - 3 * DAY, { byScore: true }),
      db.zrange<string[]>(COMEBACK_ZSET, now - 5 * DAY, now - 3 * DAY, { byScore: true }),
    ]);
    const owners = [...new Set([...indexed, ...old])];
    const legacy = new Set(old);
    result.candidates = owners.length;
    // Rotate the starting point without writing a dry-run cursor.
    const offset = owners.length ? (Math.floor(now / 3600_000) * 11) % owners.length : 0;
    const start = performance.now();
    const batch: Array<{ item: SignalPushItem; keys: string[]; args: string[] }> = [];
    let reads = 0;
    for (let i = 0; i < owners.length; i++) {
      if (result.wouldSend + batch.length >= RUN_CAP || reads >= 20 || performance.now() - start > 6000) {
        result.skipped.deferred = owners.length - i; break;
      }
      const owner = owners[(i + offset) % owners.length];
      const ownerMark = `push:codeuser-week:sentuid:${owner}`;
      const gap = TRIAL_PUSH_LAST_UID_KEY(owner);
      const [raw, binding, sent, recent] = await db.mget(entryKey(owner), TRIAL_PUSH_UID_KEY(owner), ownerMark, gap);
      if (sent != null) { skip('sent'); continue; }
      if (recent != null || priorOwners.has(owner)) { skip('recent_push'); continue; }
      const token = boundToken(binding);
      let source = entryKey(owner);
      let entry = parseRecord<{ x: number; sealed: string; platform: Platform; bound?: string }>(raw);
      if (!entry && legacy.has(owner)) {
        source = COMEBACK_ENTRY_KEY(owner);
        const oldEntry = parseRecord<{ x: number; u: string }>(await db.get(source));
        if (oldEntry) entry = { x: oldEntry.x, sealed: oldEntry.u, platform: 'ios' };
      }
      if (!token || !entry || (entry.bound && entry.bound !== binding) || !['ios', 'android'].includes(entry.platform)) { skip('unbound'); continue; }
      const tokenMark = `push:codeuser-week:sent:${token}`;
      const tokenKey = `push:tokens:${token}`;
      const ownerKey = TRIAL_PUSH_OWNER_KEY(token);
      const [registered, tokenOwner, tokenSent, otherRecent] = await db.mget(tokenKey, ownerKey, tokenMark, otherTrialTokenGap(token));
      if (otherRecent != null) { skip('recent_push'); continue; }
      if (tokenOwner !== owner) { skip('unbound'); continue; }
      if (tokenSent != null) { skip('sent'); continue; }
      const device = parseRecord<ComebackTokenRec>(registered);
      const why = deviceSkip(device, entry.platform, now);
      if (!device || why) { skip(why ?? 'device'); continue; }
      const uid = openUid(entry.sealed, process.env.RC_COHORT_HMAC_SECRET || '');
      if (!uid || trialUidHash(uid) !== owner) { skip('no_identity'); continue; }
      reads++;
      const customer = await read(uid, entry.platform).catch(() => null);
      if (!customer) { skip('rc_unavailable'); continue; }
      if (!codeuserRcEligible(customer, entry.platform, now, entry.x)) { skip('rc_ineligible'); continue; }
      const content = pushCopy(device, now);
      if (dry) {
        result.wouldSend++;
        if (result.on) priorOwners.add(owner);
        result.preview.push({ platform: entry.platform, locale: toPromoLoc(device.locale), ...content });
      } else {
        batch.push({
          item: { id: token, token, platform: entry.platform, ...content, data: { type: 'codeuser_week' }, quiet: false, thread: 'codeuser_week' },
          keys: [WEEK_APP_ON, WEEK_PUSH_ON, TRIAL_PUSH_UID_KEY(owner), ownerKey, ownerMark, tokenMark, gap, source, tokenKey, otherTrialTokenGap(token), weekTokenGap(token)],
          args: [bindValue(token), owner, entry.sealed, JSON.stringify(device)],
        });
      }
    }
    const claims = await Promise.allSettled(batch.map(({ keys, args }) => db.eval(CLAIM, keys, args)));
    const items = batch.flatMap(({ item }, i) => {
      const claim = claims[i];
      if (claim.status === 'fulfilled' && claim.value === 'claimed') return [item];
      skip(claim.status === 'fulfilled' && typeof claim.value === 'string' ? claim.value : 'claim_failed');
      return [];
    });
    if (items.length) {
      result.wouldSend = items.length;
      const outcomes = await send(items).catch(() => new Map());
      result.sent = items.filter(i => outcomes.get(i.id) === 'ok').length;
      result.failed = items.length - result.sent;
    }
  } catch { skip('unavailable'); }
  return result;
}
