/** Offline: 체험 뒤 결제 실패 웹훅 → 매시 크론 알림 한 통(D-2 를 이미 받은 고객 포함)을 메모리 Redis·가짜 RC·가짜 발송기로 끝까지 */
import assert from 'node:assert/strict';
import Module from 'node:module';
import { MEMORY_IMPL } from '../src/lib/push/trialPushLua';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

const kv = new Map<string, string>();
const zs = new Map<string, Map<string, number>>();
const sets = new Map<string, Set<string>>();
const fake = {
  smembers: async (k: string) => [...(sets.get(k) ?? [])],
  get: async (k: string) => (kv.has(k) ? kv.get(k)! : null),
  set: async (k: string, v: string, o?: { nx?: boolean; ex?: number }) => { if (o?.nx && kv.has(k)) return null; kv.set(k, String(v)); return 'OK'; },
  del: async (...ks: string[]) => { ks.forEach((k) => kv.delete(k)); return ks.length; },
  mget: async (...ks: string[]) => ks.map((k) => (kv.has(k) ? kv.get(k)! : null)),
  incr: async (k: string) => { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, String(n)); return n; },
  expire: async () => 1,
  eval: async (script: string, keys: string[], args: string[]) => {
    const impl = MEMORY_IMPL.get(script);
    assert.ok(impl, 'unknown Lua script');
    return impl!({ kv, zs }, keys, args);
  },
  zadd: async (k: string, m: { score: number; member: string }) => { (zs.get(k) ?? zs.set(k, new Map()).get(k)!).set(m.member, m.score); return 1; },
  zrem: async (k: string, member: string) => { zs.get(k)?.delete(member); return 1; },
  zremrangebyscore: async (k: string, min: number, max: number) => { const z = zs.get(k); if (z) for (const [m, s] of z) if (s >= min && s <= max) z.delete(m); return 0; },
  zrange: async (k: string, min: number, max: number, o: { offset?: number; count?: number }) => {
    const all = [...(zs.get(k) ?? new Map()).entries()].filter(([, s]) => s >= min && s <= max).sort((a, b) => a[1] - b[1]).map(([m]) => m);
    return all.slice(o.offset ?? 0, (o.offset ?? 0) + (o.count ?? all.length));
  },
};
mock('@upstash/redis', { Redis: { fromEnv: () => fake } });
// 웹훅의 코호트 기록·1년 이용권은 이 시험 밖 — 기록 저장소만 흉내
const giftServer = require('../src/lib/giftShare/server');
mock('../src/lib/giftShare/server', { ...giftServer, giftStore: () => ({ eval: async () => 1 }) });
process.env.NEXT_PUBLIC_RC_IOS_KEY = 'appl_test'; process.env.NEXT_PUBLIC_RC_ANDROID_KEY = 'goog_test';
process.env.REVENUECAT_WEBHOOK_AUTH = 'Bearer wh-test';
process.env.RC_COHORT_HMAC_SECRET = 'hmac-test-secret';
const H = 3600_000, D = 24 * H;
const NOW = Date.parse('2026-12-29T18:00:00Z');   // 덴버 11시
const iso = (x: number) => new Date(x).toISOString();
const rc = new Map<string, unknown>();
let rcDown = false;
const rcCalls: string[] = [];
(globalThis as any).fetch = async (url: string) => {
  const id = decodeURIComponent(String(url).split('/subscribers/')[1] ?? '');
  rcCalls.push(id);
  if (rcDown) return { ok: false, status: 503, json: async () => ({}) };
  const body = rc.get(id) ?? { subscriber: { entitlements: {}, subscriptions: {} } };
  return { ok: true, status: 200, json: async () => body };
};

const GRACE = NOW + 5 * D;
const failing = (o: Record<string, unknown> = {}) => ({ subscriber: {
  entitlements: { pro: { product_identifier: 'com.signumhq.app.pro.monthly', expires_date: iso(NOW - D), grace_period_expires_date: iso(GRACE), purchase_date: iso(NOW - 8 * D) } },
  subscriptions: { 'com.signumhq.app.pro.monthly:monthly': { period_type: 'trial', store: 'play_store', purchase_date: iso(NOW - 8 * D), expires_date: iso(NOW - D), grace_period_expires_date: iso(GRACE), unsubscribe_detected_at: null, billing_issues_detected_at: iso(NOW - H), ...o } },
} });
const sent: any[] = [];
mock('../src/lib/push/sendSignal', { sendSignalPushes: async (items: any[]) => { sent.push(...items); return new Map(items.map((i) => [i.id, 'ok'])); } });

async function main() {
  const webhook = (await import('../src/app/api/webhooks/revenuecat/route')).POST;
  const cron = (await import('../src/app/api/cron/trial-push/route')).GET;
  const { trialUidHash } = await import('../src/lib/push/trialVerify');
  const B = await import('../src/lib/push/billingPush');
  const realNow = Date.now;
  Date.now = () => NOW;
  const setup = (c: string, extra: Record<string, unknown> = {}) => {
    const uid = '$RCAnonymousID:' + c.repeat(32), token = c.repeat(64), uh = trialUidHash(uid);
    kv.set(`push:trial:uid:${uh}`, `t:${token}`); kv.set(`push:trial:owner:${token}`, uh);
    kv.set(`push:trial:sentuid:${uh}`, '1'); kv.set(`push:trial:sent:${token}`, '1');   // 체험 종료 D-2 는 이미 받았다
    kv.set(`push:tokens:${token}`, JSON.stringify({ token, platform: 'android', app: 'signum', locale: 'en', tz: 'America/Denver', notifPerm: true, preferences: { enabled: true }, lastSeenAt: iso(NOW - 20 * H), ...extra }));
    rc.set(uid, failing());
    return { uid, token, uh };
  };
  const hook = async (e: Record<string, unknown>) => (await webhook(new Request('http://x/api/webhooks/revenuecat', { method: 'POST', headers: { authorization: 'Bearer wh-test', 'content-type': 'application/json' },
    body: JSON.stringify({ event: { id: 'ev-' + Math.random(), event_timestamp_ms: NOW - H, environment: 'PRODUCTION', period_type: 'TRIAL', store: 'PLAY_STORE', entitlement_ids: ['pro'], product_id: 'com.signumhq.app.pro.monthly:monthly', country_code: 'US', currency: 'USD', purchased_at_ms: NOW - D, expiration_at_ms: GRACE, transaction_id: 't', original_transaction_id: 't', ...e } }) }))).status;
  const run = async (q = '') => (await cron(new Request(`http://x/api/cron/trial-push${q}`))).json();
  const queued = (uh: string) => zs.get(B.BILLING_ZSET)?.has(uh) === true;
  try {
    // (1) 결제 실패 → 대상. 함께 오는 CANCELLATION(BILLING_ERROR)은 빼지 않는다 · 원문 ID 저장 없음
    const A = setup('a');
    assert.equal(await hook({ type: 'BILLING_ISSUE', app_user_id: A.uid }), 200);
    assert.equal(await hook({ type: 'CANCELLATION', cancel_reason: 'BILLING_ERROR', app_user_id: A.uid }), 200);
    assert.ok(queued(A.uh));
    assert.ok(!kv.get(B.BILLING_ENTRY_KEY(A.uh))!.includes('aaaaaaaa'));
    // (2) 드라이런은 보내지 않는다
    let r = await run('?dry=1');
    assert.equal(r.billing.preview.length, 1); assert.equal(sent.length, 0); assert.ok(queued(A.uh));
    // (3) D-2 를 받은 고객에게도 한 통 · 결제 수단 문구 · 유예 날짜(덴버 1/3)
    await run();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].token, A.token); assert.equal(sent[0].platform, 'android'); assert.equal(sent[0].data.type, 'trial_end');
    assert.match(sent[0].title, /payment didn/); assert.match(sent[0].body, /Jan(uary)? 3/);
    assert.ok(!/free|discount|%|\$/i.test(sent[0].title + sent[0].body));
    // (4) 다시 와도 두 번째는 없다
    assert.equal(await hook({ type: 'BILLING_ISSUE', app_user_id: A.uid }), 200);
    await run(); assert.equal(sent.length, 1);
    // (5) 갱신 성공 웹훅 → 대상에서 빠진다
    const G = setup('b');
    await hook({ type: 'BILLING_ISSUE', app_user_id: G.uid }); assert.ok(queued(G.uh));
    await hook({ type: 'RENEWAL', period_type: 'NORMAL', app_user_id: G.uid }); assert.ok(!queued(G.uh));
    // (6) 웹훅을 놓쳐도 RC 가 풀렸다고 하면 보내지 않는다 · 못 읽으면 남겨 둔다
    const C = setup('c');
    await hook({ type: 'BILLING_ISSUE', app_user_id: C.uid });
    rcDown = true; await run(); assert.ok(queued(C.uh)); rcDown = false;
    rc.set(C.uid, failing({ period_type: 'normal', billing_issues_detected_at: null, expires_date: iso(NOW + 30 * D), grace_period_expires_date: null }));
    await run(); assert.ok(!queued(C.uh)); assert.equal(sent.length, 1);
    // (7) 6시간 안 앱 실행·밤·알림 끔·권한 없음은 보내지 않는다
    const e = { x: GRACE, u: 'v1.x', p: 'android' as const }, ok = { platform: 'android', locale: 'en', tz: 'America/Denver', lastSeenAt: iso(NOW - 20 * H) }, st = { sent: false, recentPush: false };
    assert.equal(B.billingDecision(e, 't', ok, NOW, st), 'send');
    assert.equal(B.billingDecision(e, 't', { ...ok, lastSeenAt: iso(NOW - H) }, NOW, st), 'recent_open');
    assert.equal(B.billingDecision(e, 't', { ...ok, tz: 'Asia/Seoul' }, NOW, st), 'quiet_hours');
    assert.equal(B.billingDecision(e, 't', { ...ok, preferences: { enabled: false } }, NOW, st), 'muted');
    assert.equal(B.billingDecision(e, 't', { ...ok, notifPerm: false }, NOW, st), 'no_permission');
    assert.equal(B.billingDecision({ ...e, x: NOW + H }, 't', ok, NOW, st), 'window');
    // (8) 유료 회차의 결제 실패·유예 없는 실패·샌드박스는 대상 아님
    const ev = { type: 'BILLING_ISSUE', environment: 'PRODUCTION', period_type: 'TRIAL', store: 'PLAY_STORE', app_user_id: 'x', expiration_at_ms: GRACE };
    assert.equal(B.billingWebhookAction({ event: ev }, NOW)?.kind, 'enqueue');
    assert.equal(B.billingWebhookAction({ event: { ...ev, period_type: 'NORMAL' } }, NOW), null);
    assert.equal(B.billingWebhookAction({ event: { ...ev, expiration_at_ms: NOW - 1 } }, NOW), null);
    assert.equal(B.billingWebhookAction({ event: { ...ev, environment: 'SANDBOX' } }, NOW), null);
    // (9) 손으로 넣은 항목(u 없음)도 한 통 · 끄기 스위치
    const S = setup('d');
    zs.get(B.BILLING_ZSET)!.set(S.uh, GRACE); kv.set(B.BILLING_ENTRY_KEY(S.uh), JSON.stringify({ x: GRACE, u: '', p: 'android' }));
    kv.set(B.BILLING_OFF_KEY, '1'); await run(); assert.equal(sent.length, 1);
    kv.delete(B.BILLING_OFF_KEY); await run(); assert.equal(sent.length, 2); assert.equal(sent[1].token, S.token);
    // (10) ★12/30 한국 «동의 없음» — BILLING_ISSUE 와 CANCELLATION(PRICE_INCREASE)이 어느 순서로 와도 대상에 남고 동의 문구로 간다
    const KR = { locale: 'ko', tz: 'America/Denver', platform: 'ios' };
    const both = { store: 'app_store', unsubscribe_detected_at: iso(NOW - H), billing_issues_detected_at: iso(NOW - H) };
    const issue = { type: 'BILLING_ISSUE', store: 'APP_STORE' }, noConsent = { type: 'CANCELLATION', cancel_reason: 'PRICE_INCREASE', store: 'APP_STORE' };
    for (const [c, order] of [['e', [issue, noConsent]], ['f', [noConsent, issue]]] as const) {
      const K = setup(c, KR); rc.set(K.uid, failing(both));
      for (const e2 of order) await hook({ ...e2, app_user_id: K.uid });
      assert.ok(queued(K.uh)); assert.equal(kv.get(B.BILLING_CONSENT_KEY(K.uh)), 'grace');
      const n = sent.length; await run(); assert.equal(sent.length, n + 1);
      assert.match(sent[n].title, /동의가 필요/); assert.ok(!/결제 수단|할인/.test(sent[n].title + sent[n].body));
      assert.equal(kv.has(B.BILLING_CONSENT_KEY(K.uh)), false);
    }
    // 동의해서 갱신되거나 스스로 해지하면 빠진다 · 동의 표식이 없으면 해지 감지된 결제 문제에는 보내지 않는다(예전 그대로)
    for (const [c, done] of [['1', { type: 'RENEWAL', period_type: 'NORMAL' }], ['2', { type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' }]] as const) {
      const K = setup(c, KR); rc.set(K.uid, failing(both));
      await hook({ ...issue, app_user_id: K.uid }); await hook({ ...noConsent, app_user_id: K.uid });
      await hook({ ...done, store: 'APP_STORE', app_user_id: K.uid });
      assert.ok(!queued(K.uh)); assert.equal(kv.has(B.BILLING_CONSENT_KEY(K.uh)), false);
    }
    const Z = setup('3', KR); rc.set(Z.uid, failing(both));
    await hook({ ...issue, app_user_id: Z.uid }); const zn = sent.length; await run(); assert.equal(sent.length, zn); assert.ok(!queued(Z.uh));
    // 유예가 곧바로 끝나면(만료 사유 PRICE_INCREASE) «끝났어요» 한 통 — 이미 받은 사람·다시 구독한 사람에게는 없다 · 스스로 해지한 만료는 예전처럼 빠진다
    const over = { type: 'EXPIRATION', expiration_reason: 'PRICE_INCREASE', store: 'APP_STORE', expiration_at_ms: NOW - H };
    const gone = failing({ ...both, grace_period_expires_date: null }); (gone.subscriber.entitlements.pro as any).grace_period_expires_date = null;
    const E1 = setup('4', KR); rc.set(E1.uid, gone);
    await hook({ ...noConsent, app_user_id: E1.uid }); await hook({ ...over, app_user_id: E1.uid });
    assert.equal(kv.get(B.BILLING_CONSENT_KEY(E1.uh)), 'ended');
    let en = sent.length; await run(); assert.equal(sent.length, en + 1); assert.match(sent[en].title, /이용이 끝났어요/);
    await hook({ ...over, app_user_id: E1.uid }); await run(); assert.equal(sent.length, en + 1);
    const E2 = setup('5', KR); rc.set(E2.uid, failing({ period_type: 'normal', expires_date: iso(NOW + 30 * D) }));
    await hook({ ...over, app_user_id: E2.uid }); assert.ok(queued(E2.uh)); await run(); assert.equal(sent.length, en + 1); assert.ok(!queued(E2.uh));
    const E3 = setup('6', KR); await hook({ ...issue, app_user_id: E3.uid }); await hook({ ...over, expiration_reason: 'UNSUBSCRIBE', app_user_id: E3.uid }); assert.ok(!queued(E3.uh));
    // 유료 회차의 가격 인상 미동의·유예 없는 미동의는 예전처럼
    assert.equal(B.billingWebhookAction({ event: { ...ev, ...noConsent, period_type: 'NORMAL' } }, NOW)?.kind, 'clear');
    assert.equal(B.billingWebhookAction({ event: { ...ev, ...noConsent, expiration_at_ms: NOW - 1 } }, NOW), null);
    console.log('billingPush1229 ok');
  } finally { Date.now = realNow; }
}
main().catch((e) => { console.error(e); process.exit(1); });
