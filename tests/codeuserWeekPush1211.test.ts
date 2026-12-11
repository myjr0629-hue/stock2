import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeuserRcEligible } from '../src/lib/push/codeuserWeekPush';
import { PRO_MONTHLY_PRODUCT_ID as monthly } from '../src/config/iap';

const now = Date.UTC(2026,11,11), day = 86400_000;
function customer(age: number, patch = {}) {
  const expires_date = new Date(now-age).toISOString(), purchase_date = new Date(now-age-30*day).toISOString();
  const sub = { expires_date, purchase_date, original_purchase_date: purchase_date, period_type: 'trial', store: 'app_store',
    is_sandbox: false, ownership_type: 'PURCHASED', unsubscribe_detected_at: purchase_date, billing_issues_detected_at: null, ...patch };
  return { subscriber: { subscriptions: { [monthly]: sub }, entitlements: { pro: { product_identifier: monthly, expires_date } }, non_subscriptions: {} } };
}
test('서버 RC 만료·무결제 증거와 3~120일 경계', () => {
  for (const age of [3*day, 120*day]) assert.ok(codeuserRcEligible(customer(age), 'ios', now, now-age));
  for (const age of [3*day-1, 120*day+1]) assert.equal(codeuserRcEligible(customer(age), 'ios', now, now-age), false);
  for (const p of [{ period_type: 'normal' }, { unsubscribe_detected_at: null }, { is_sandbox: true }, { ownership_type: 'FAMILY_SHARED' },
    { original_purchase_date: null }, { billing_issues_detected_at: 'issue' }]) assert.equal(codeuserRcEligible(customer(3*day,p), 'ios', now, now-3*day), false);
  const paid = customer(3*day); paid.subscriber.non_subscriptions = { lifetime: [{}] };
  assert.equal(codeuserRcEligible(paid, 'ios', now, now-3*day), false);
  assert.equal(codeuserRcEligible({}, 'ios', now, now-3*day), false);
});

test('인증 웹훅 후보 → dry 무쓰기 → 동시 회차 평생 1회, 권한·시간·다른 체험 푸시 확인', async () => {
  const { indexCodeuserExpiration, runCodeuserWeek } = await import('../src/lib/push/codeuserWeekPush');
  const { trialUidHash, TRIAL_PUSH_OWNER_KEY, TRIAL_PUSH_UID_KEY } = await import('../src/lib/push/trialVerify');
  const { TRIAL_PUSH_LAST_UID_KEY } = await import('../src/lib/push/trialValuePush');
  const { bindValue, otherTrialTokenGap, weekTokenGap, weekGapKeys, CLAIM_GAP_LUA, MEMORY_IMPL } = await import('../src/lib/push/trialPushLua');
  const { randomUUID } = await import('node:crypto');
  const uid = randomUUID(), token = randomUUID(), owner = trialUidHash(uid);
  const secret = randomUUID(); process.env.RC_COHORT_HMAC_SECRET = secret;
  const k = new Map<string, any>(), due = new Set<string>();
  let writes = 0, sends = 0, reads = 0;
  const db: any = {
    get: async (key: string) => k.get(key), mget: async (...keys: string[]) => keys.map(key => k.get(key)),
    zrange: async (key: string) => key === 'push:codeuser-week:due' ? [...due] : [], zremrangebyscore: async () => { writes++; },
    eval: async (script: string, keys: string[], args: string[]) => {
      writes++;
      if (script.includes("'ZADD'")) {
        if (k.get(keys[0]) !== '1' || k.get(keys[1]) !== args[0] || k.get(keys[2]) !== args[1]) return 0;
        k.set(keys[3], args[3]); due.add(args[1]); return 1;
      }
      for (const key of ['KEYS[5]', 'KEYS[6]']) assert.ok(script.includes("redis.call('SET', "+key+", '1')"), '평생 표식에는 TTL이 없다');
      if (k.has(keys[4]) || k.has(keys[5])) return 'sent';
      if (k.has(keys[6])) return 'recent_push';
      if (k.get(keys[0]) !== '1' || k.get(keys[1]) !== '1') return 'switch_off';
      k.set(keys[4], 1); k.set(keys[5], 1); k.set(keys[6], 1); k.set(keys[10], 1); return 'claimed';
    },
  };
  const event = { event: { type: 'EXPIRATION', period_type: 'TRIAL', environment: 'PRODUCTION', product_id: monthly,
    store: 'APP_STORE', app_user_id: uid, expiration_at_ms: now-3*day } };
  const registered = { app: 'signum', platform: 'ios', locale: 'ko', tz: 'Asia/Seoul', notifPerm: true, preferences: { promo: true } };
  k.set(TRIAL_PUSH_OWNER_KEY(token), owner); k.set(TRIAL_PUSH_UID_KEY(owner), bindValue(token)); k.set('push:tokens:'+token, registered);
  await indexCodeuserExpiration(event, db, secret, now); assert.equal(writes, 0);
  const read = async () => { reads++; return customer(3*day); };
  const send = async (items: any[]) => { sends += items.length; assert.deepEqual(items[0].data, { type: 'codeuser_week' }); return new Map([[token, 'ok']]); };
  const run = (dry: boolean, owners = new Set<string>()) => runCodeuserWeek(db, now, dry, owners, read, send as any);
  assert.equal((await run(false)).on, false); assert.equal(writes, 0);
  k.set('codeuser-week:on','1'); k.set('codeuser-week-push:on','1');
  await indexCodeuserExpiration(event, db, secret, now);
  assert.equal(due.size, 1); assert.equal(writes, 1);
  const dry = await run(true); assert.equal(dry.wouldSend, 1);
  assert.match(dry.preview[0].title, /7일 더 무료/);
  assert.equal((await run(true, new Set([owner]))).wouldSend, 0);
  for (const device of [{...registered, tz:'UTC'}, {...registered, notifPerm:false}, {...registered, preferences:{promo:false}}]) {
    k.set('push:tokens:'+token, device); assert.equal((await run(true)).wouldSend, 0);
  }
  k.set('push:tokens:'+token, registered); k.set(TRIAL_PUSH_LAST_UID_KEY(owner), 1);
  assert.equal((await run(true)).skipped.recent_push, 1);
  k.delete(TRIAL_PUSH_LAST_UID_KEY(owner));
  k.set(otherTrialTokenGap(token), '1');
  assert.equal((await run(true)).skipped.recent_push, 1);
  k.delete(otherTrialTokenGap(token));
  assert.equal(writes, 1); assert.equal(sends, 0); assert.equal(reads, 1);
  const noHistory = await runCodeuserWeek(db, now, true, new Set(), async () => null, send as any);
  assert.equal(noHistory.wouldSend, 0); assert.equal(noHistory.skipped.rc_unavailable, 1);
  await Promise.all([run(false), run(false)]);
  assert.equal(sends, 1);
  k.delete(TRIAL_PUSH_LAST_UID_KEY(owner));
  assert.equal((await run(true)).skipped.sent, 1);
  await run(false); assert.equal(sends, 1);
  const otherOwner = trialUidHash(randomUUID()), otherUidKey = TRIAL_PUSH_UID_KEY(otherOwner);
  k.set(otherUidKey, bindValue(token)); k.set(TRIAL_PUSH_OWNER_KEY(token), otherOwner);
  const keys = ['d2token', 'd2owner', otherUidKey, TRIAL_PUSH_OWNER_KEY(token), TRIAL_PUSH_LAST_UID_KEY(otherOwner), ...weekGapKeys(token)];
  const args = [bindValue(token), 'expiry', 'ttl', otherOwner, 'gap'];
  assert.equal(MEMORY_IMPL.get(CLAIM_GAP_LUA)!({ kv: k, zs: new Map() }, keys, args), -2);
  k.delete(weekTokenGap(token));
  assert.equal(MEMORY_IMPL.get(CLAIM_GAP_LUA)!({ kv: k, zs: new Map() }, keys, args), 1);
  assert.ok(k.has(otherTrialTokenGap(token)));
});
