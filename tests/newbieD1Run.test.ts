import assert from 'node:assert/strict';
import test from 'node:test';
import type { Redis } from '@upstash/redis';
import { FLASH_KEYS } from '../src/lib/signals/earningsFlash';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import { runNewbieD1 } from '../src/lib/push/runNewbieD1';
import type { SignalPushItem, SendOutcome } from '../src/lib/push/sendSignal';
import { TRIAL_PUSH_OWNER_KEY } from '../src/lib/push/trialVerify';

const { runLua } = require('./_giftLuaMock.mjs');
const day = '2026-12-10';
const now = Date.parse(day + 'T17:43:00Z');
const firstSeen = (hours: number) => new Date(now - hours * 3600_000).toISOString();
const counter = 'push:newbie:d1:attempts:' + day;
const statsKey = 'push:stats:newbie:' + day;

function fixture(count = 1) {
  const kv = new Map<string, string>([['newbie-d1-push:on', '1']]);
  const ttl = new Map<string, number>();
  const stats: Record<string, number> = {};
  const sent: SignalPushItem[] = [];
  const tokens = Array.from({ length: count }, (_, i) => 'device-' + i);
  const rec = { platform: 'ios', app: 'signum', locale: 'ko', tz: 'America/New_York',
    firstSeenAt: firstSeen(24), lastSeenAt: firstSeen(0), notifPerm: true, watchlist: { t: ['MU'] } };
  const register = (patch = {}, token = tokens[0]) => kv.set('push:tokens:' + token, JSON.stringify({ ...rec, ...patch }));
  tokens.forEach(token => register({}, token));
  let queue = Promise.resolve();
  const lua = (readOnly: boolean) => (script: string, keys: string[], args: (string | number)[]) => {
    const exec = queue.then(() => runLua(script, keys, args, (op: string, k: string, ...args: string[]) => {
      if (op === 'GET') return kv.get(k) ?? false;
      if (op === 'EXISTS') return Number(kv.has(k));
      assert.ok(!readOnly);
      assert.ok(k === counter || k.startsWith('push:newbie:d1:sent:'));
      if (op === 'SET') {
        assert.equal(args[1], 'NX');
        assert.equal(args[2], 'EX');
        if (kv.has(k)) return false;
        kv.set(k, String(args[0])); ttl.set(k, Number(args[3]));
        return 'OK';
      }
      if (op === 'INCR') { const n = Number(kv.get(k) || 0) + 1; kv.set(k, String(n)); return n; }
      if (op === 'EXPIRE') { ttl.set(k, Number(args[0])); return 1; }
      assert.fail(op);
    }));
    queue = exec.then(() => {});
    return exec;
  };
  const redis = {
    get: async (key: string) => kv.get(key) ?? null,
    smembers: async (key: string) => { assert.equal(key, 'push:token_list'); return tokens; },
    mget: async (...keys: string[]) => keys.map(k => JSON.parse(kv.get(k) ?? 'null')),
    evalRo: lua(true), eval: lua(false),
    multi: () => ({
      hincrby(k: string, field: string, n: number) {
        assert.equal(k, statsKey); stats[field] = (stats[field] || 0) + n; return this;
      },
      expire(k: string, sec: number) { ttl.set(k, sec); return this; },
      async exec() {},
    }),
  };
  const deps = {
    now: () => now,
    events: async () => [{ ticker: 'MU', date: '2026-12-14', time: '08:00', pct: 3.5 }],
    send: async (item: SignalPushItem): Promise<SendOutcome> => { sent.push(item); return 'ok'; },
  };
  const run = (dry = false) => runNewbieD1(redis as unknown as Redis, dry, deps);
  return { redis, kv, ttl, stats, sent, deps, tokens, register, run };
}

test('꺼짐·읽기 오류는 실발송 경로에 진입하지 않고 드라이런은 읽기만 한다', async () => {
  for (const mode of ['0', 'missing', 'error']) {
    const f = fixture();
    if (mode === 'error') f.redis.get = async () => { throw Error(); };
    else if (mode === 'missing') f.kv.delete('newbie-d1-push:on');
    else f.kv.set('newbie-d1-push:on', mode);
    const before = [...f.kv];
    assert.equal((await f.run()).candidates, 0);
    const plan = await f.run(true);
    assert.equal(plan.on, false);
    assert.equal(plan.candidates, 1);
    assert.equal(plan.wouldSend, 1);
    assert.deepEqual(plan.preview, [{ locale: 'ko', ticker: 'MU', title: 'MU 실적 발표 예정' }]);
    assert.deepEqual([...f.kv], before);
    assert.equal(f.ttl.size, 0);
    assert.deepEqual(f.stats, {});
    assert.deepEqual(f.sent, []);
  }
});

test('나이·권한·설정·종목·앱·실데이터·체험·당일 발송을 이유별로 제외한다', async () => {
  const cases: Array<[string, object]> = [
    ['age', { firstSeenAt: undefined }], ['age', { firstSeenAt: firstSeen(17.99) }], ['age', { firstSeenAt: firstSeen(60.01) }],
    ['no_permission', { notifPerm: false }], ['no_permission', { notifPerm: undefined }],
    ['muted', { preferences: { enabled: false } }], ['muted', { preferences: { signals: false } }],
    ['no_tickers', { watchlist: { t: [] } }], ['unregistered', { app: 'wim' }], ['no_data', { watchlist: { t: ['QQQ'] } }],
    ['quiet_hours', { tz: 'Asia/Tokyo' }], ['quiet_hours', { tz: undefined }], ['quiet_hours', { tz: 'invalid' }],
  ];
  for (const [reason, patch] of cases) {
    const f = fixture(); f.register(patch);
    assert.equal((await f.run()).skipped[reason], 1);
    assert.deepEqual(f.sent, []); assert.equal(f.ttl.size, 0);
  }
  for (const reason of ['trial', 'signal_today', 'flash_today', 'no_data']) {
    const f = fixture();
    const token = f.tokens[0], dev = devKey(token);
    if (reason === 'trial') f.kv.set(TRIAL_PUSH_OWNER_KEY(token), '');
    if (reason === 'signal_today') f.kv.set(SIG_KEYS.cap(day, dev), '1');
    if (reason === 'flash_today') f.kv.set(FLASH_KEYS.cap(day, dev), '2');
    if (reason === 'no_data') f.deps.events = async () => [];
    const before = [...f.kv];
    for (const dry of [true, false]) assert.equal((await f.run(dry)).skipped[reason], 1);
    assert.deepEqual([...f.kv], before); assert.deepEqual(f.sent, []);
  }
});

test('성공·일시 실패·응답 유실·죽은 기기 모두 한 번 시도하고 서버 통계를 남긴다', async () => {
  for (const outcome of ['ok', 'fail', 'dead', 'lost'] as const) {
    const f = fixture();
    f.redis.get = async () => 1 as never; // Upstash deserializes "1".
    const marker = 'push:newbie:d1:sent:' + devKey(f.tokens[0]);
    f.deps.send = async item => {
      assert.equal(f.ttl.get(marker), 400 * 86400); assert.equal(f.kv.get(counter), '1');
      f.sent.push(item);
      if (outcome === 'lost') throw Error();
      return outcome;
    };
    assert.equal((await f.run()).wouldSend, 1);
    assert.equal((await f.run()).skipped.already_sent, 1);
    assert.deepEqual(f.stats, { [outcome === 'ok' ? 'sent' : outcome === 'dead' ? 'dead' : 'fail']: 1 });
    // Once the marker expires the original registration is already outside its 60h window.
    f.kv.delete(marker); f.deps.now = () => now + 7 * 86400_000;
    assert.equal((await f.run()).skipped.age, 1);
    assert.equal(f.sent.length, 1);
  }
});

test('회차 10·ET 하루 30 시도, 중첩 실행도 동일 기기 한 번', async () => {
  const f = fixture(12);
  assert.equal((await f.run(true)).skipped.run_cap, 2);
  assert.deepEqual(f.sent, []); assert.equal(f.ttl.size, 0);
  assert.equal((await f.run()).wouldSend, 10);
  const last = fixture(6);
  last.kv.set(counter, '28');
  const preview = await last.run(true);
  assert.equal(preview.wouldSend, 2); assert.equal(preview.skipped.day_cap, 4);
  await Promise.all([last.run(), last.run()]);
  assert.equal(last.sent.length, 2);
  assert.equal(new Set(last.sent.map(it => it.id)).size, 2);
  assert.equal(last.kv.get(counter), '30');
  assert.deepEqual(last.stats, { sent: 2 });
});

test('예약 직전 스위치 해제·등록 변경이면 쓰기와 발송 0', async () => {
  for (const reason of ['switch_off', 'registration_changed']) {
    const f = fixture();
    const claim = f.redis.eval;
    f.redis.eval = (...args) => {
      if (reason === 'switch_off') f.kv.delete('newbie-d1-push:on');
      else f.register({ notifPerm: false });
      return claim(...args);
    };
    assert.equal((await f.run()).skipped[reason], 1);
    assert.equal(f.ttl.size, 0); assert.deepEqual(f.sent, []);
  }
});

test('크론 GET은 인증 후 dry=1을 실행기에 전달하고 집계를 최상위에 돌려준다', async t => {
  const runnerId = require.resolve('../src/lib/push/runNewbieD1');
  const saved = require.cache[runnerId]!;
  const { Redis } = require('@upstash/redis');
  const fake = fixture();
  t.mock.method(Redis, 'fromEnv', () => fake.redis);
  const plan = { on: false, candidates: 2, wouldSend: 0, skipped: { quiet_hours: 2 }, preview: [] };
  const run = t.mock.fn(async (redis: unknown, dry: boolean) => {
    assert.equal(redis, fake.redis); assert.equal(dry, true); return plan;
  });
  require.cache[runnerId] = { ...saved, exports: { runNewbieD1: run } };
  t.after(() => { require.cache[runnerId] = saved; });
  const { GET } = require('../src/app/api/cron/newbie-d1-push/route');
  const original = process.env;
  try {
    const credential = require('node:crypto').randomUUID();
    process.env = { ...original, CRON_SECRET: credential };
    const url = 'http://localhost/api/cron/newbie-d1-push?dry=1';
    assert.equal((await GET(new Request(url))).status, 401);
    assert.equal(run.mock.callCount(), 0);
    const res = await GET(new Request(url, { headers: { authorization: 'Bearer ' + credential } }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await res.json(), plan);
    assert.equal(run.mock.callCount(), 1);
  } finally { process.env = original; }
});

test('발송 뒤 통계 쓰기 실패는 회차를 멈추지 않는다(관문 12100216 ⑥)', async () => {
  const f = fixture();
  f.redis.get = async () => 1 as never;
  (f.redis as any).multi = () => ({ hincrby() { return this; }, expire() { return this; }, async exec() { throw Error('stats down'); } });
  const r = await f.run();
  assert.equal(r.wouldSend, 1);
  assert.equal(r.skipped.stats_write_failed, 1);
  assert.equal(f.sent.length, 1);
});
