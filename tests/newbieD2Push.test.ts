import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import type { Redis } from '@upstash/redis';
import { newbieTap } from '../src/lib/app/signalTap';
import { PA_KEYS, paDevKey } from '../src/lib/proAlerts/core';
import { FLASH_KEYS } from '../src/lib/signals/earningsFlash';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import { ANN_DEV_TTL_S, ANN_KEYS } from '../src/lib/push/announce';
import { d1Content, differsFromD1, NEWBIE_D2_SKIP_KEY } from '../src/lib/push/newbieD2';
import { loadEvents, runNewbieD1 } from '../src/lib/push/runNewbieD1';
import { runNewbieD2 } from '../src/lib/push/runNewbieD2';
import type { SignalPushItem, SendOutcome } from '../src/lib/push/sendSignal';
import { TRIAL_PUSH_KEY } from '../src/lib/push/trialPush';
import { TRIAL_PUSH_OWNER_KEY } from '../src/lib/push/trialVerify';

const loadModule = new Function('url', 'return import(url)');
const luaModule = loadModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href);
const H = 3600_000;
const LIFETIME_S = 400 * 86400;
// 12/10 10:00 UTC = 서울 19:00 · ET 05:00(같은 ET 날) · 차단 시간 아님
const day = '2026-12-10';
const now = Date.parse(day + 'T10:00:00Z');
const firstSeen = (hours: number, at = now) => new Date(at - hours * H).toISOString();
const SWITCH = 'newbie-d2:on';
const d1Key = (token: string) => 'push:newbie:d1:sent:' + devKey(token);
const d2Key = (token: string) => 'push:newbie:d2:sent:' + devKey(token);
const lines = (line: string) => ({ ko: { line }, en: { line }, ja: { line } });

function fixture(count = 1, etDay = day) {
  const statsKey = 'push:stats:newbie-d2:' + etDay;
  const kv = new Map<string, string>([[SWITCH, '1']]);
  const pttl = new Map<string, number>();
  const stats: Record<string, number> = {};
  const sent: SignalPushItem[] = [];
  const tokens = Array.from({ length: count }, (_, i) => 'device-' + i);
  const rec = { platform: 'ios', app: 'signum', locale: 'ko', tz: 'Asia/Seoul',
    firstSeenAt: firstSeen(48), lastSeenAt: firstSeen(30), notifPerm: true, watchlist: { t: ['MU'] } };
  const register = (patch = {}, token = tokens[0]) => kv.set('push:tokens:' + token, JSON.stringify({ ...rec, ...patch }));
  tokens.forEach(token => register({}, token));
  let queue = Promise.resolve();
  const lua = (readOnly: boolean) => (script: string, keys: string[], args: (string | number)[]) => {
    const exec = queue.then(async () => (await luaModule).runLua(script, keys, args, (op: string, k: string, ...a: string[]) => {
      if (op === 'GET') return kv.get(k) ?? false;
      if (op === 'EXISTS') return Number(kv.has(k));
      if (op === 'PTTL') return kv.has(k) ? (pttl.get(k) ?? -1) : -2;
      assert.ok(!readOnly, op + ' ' + k);
      assert.ok(k.startsWith("push:sig:why:") || k.startsWith("push:sig:cap:") || k === 'push:newbie:d2:attempts:' + etDay || k.startsWith('push:newbie:d2:sent:')
        || k === 'push:newbie:d1:attempts:' + day || k.startsWith('push:newbie:d1:sent:'), k);
      if (op === 'SET') {
        assert.deepEqual([a[1], a[2]], ['NX', 'EX']);
        if (kv.has(k)) return false;
        kv.set(k, String(a[0])); pttl.set(k, Number(a[3]) * 1000);
        return 'OK';
      }
      if (op === 'INCR') { const n = Number(kv.get(k) || 0) + 1; kv.set(k, String(n)); return n; }
      if (op === 'EXPIRE') { pttl.set(k, Number(a[0]) * 1000); return 1; }
      assert.fail(op);
    }));
    queue = exec.then(() => {});
    return exec;
  };
  // Upstash 는 JSON 이면 해석하고 아니면 문자열 그대로 돌려준다.
  const decode = (v: string | undefined) => { if (v === undefined) return null; try { return JSON.parse(v); } catch { return v; } };
  const redis = {
    get: async (key: string) => decode(kv.get(key)),
    smembers: async (key: string) => { assert.equal(key, 'push:token_list'); return tokens; },
    mget: async (...keys: string[]) => keys.map(k => decode(kv.get(k))),
    evalRo: lua(true), eval: lua(false),
    multi: () => ({
      hincrby(k: string, field: string, n: number) { assert.ok(k === statsKey || k.startsWith('push:stats:newbie:')); stats[field] = (stats[field] || 0) + n; return this; },
      expire() { return this; },
      async exec() {},
    }),
  };
  const deps = {
    now: () => now,
    events: async () => [
      { ticker: 'MU', date: '2026-12-14', time: '08:00', pct: 3.5 },
      { ticker: 'NVDA', date: '2026-12-15', time: '16:30', pct: 6.1 },
    ],
    send: async (item: SignalPushItem): Promise<SendOutcome> => { sent.push(item); return 'ok'; },
    wideData: () => ({
      stock: async (t: string[]) => (t.length ? { ticker: t[0], body: '전 거래일 종가 대비 +1.2%' } : null),
      closing: async () => ({ date: '2026-12-09', lines: lines('마감 한 줄') }) as never,
    }),
  };
  const run = (dry = false) => runNewbieD2(redis as unknown as Redis, dry, deps);
  return { redis, kv, pttl, stats, sent, deps, tokens, register, run };
}

test('스위치 꺼짐·없음·읽기 실패 = 0통, 드라이런은 읽기만', async () => {
  for (const mode of ['0', 'missing', 'error']) {
    const f = fixture();
    if (mode === 'error') f.redis.get = async () => { throw Error(); };
    else if (mode === 'missing') f.kv.delete(SWITCH);
    else f.kv.set(SWITCH, mode);
    const before = [...f.kv];
    const live = await f.run();
    assert.equal(live.on, false); assert.equal(live.candidates, 0); assert.equal(live.wouldSend, 0);
    const plan = await f.run(true);
    assert.equal(plan.wouldSend, 1);
    assert.deepEqual(plan.preview, [{ locale: 'ko', kind: 'earn', ticker: 'MU', title: 'MU 실적 발표 예정' }]);
    assert.deepEqual([...f.kv], before);
    assert.deepEqual(f.sent, []); assert.deepEqual(f.stats, {});
  }
});

test('D+2 장전 발표는 전날 마감 고정값을 쓴다. 고정값이 없으면 새 묶음으로 되돌리지 않는다', async t => {
  const at = Date.parse('2026-12-15T00:00:00Z'); // 월요일 ET 19시
  const row = { ticker: 'MU', date: '2026-12-15', hour: 'bmo' };
  const key = 'MU|2026-12-15';
  const pack = { v: 1, cells: { [key]: { p: 5.8, e: '2026-12-18', f: '2026-12-18' } } };
  let fixed = true;
  let reads = 0;
  function stub(path: string, exports: object) {
    const id = require.resolve(path);
    const previous = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
    t.after(() => { if (previous) require.cache[id] = previous; else delete require.cache[id]; });
  }
  stub('../src/services/earningsCalendarService', { withConfirmedDates: (v: unknown) => v });
  stub('../src/services/redisClient', { getFromCache: async () => ({ ok: true, rows: [row] }) });
  stub('../src/services/earningsImpliedService', { readImpliedPack: async () => pack });
  stub('../src/services/frozenExpectedService', { readFrozenExpected: async (rows: unknown[], ms: number, opts: object) => {
    reads++;
    assert.deepEqual(rows, [row]);
    assert.deepEqual(opts, { pack, persist: false });
    return fixed && ms === at ? new Map([[key, { pct: 4.2 }]]) : new Map();
  } });
  const f = fixture(1, '2026-12-14');
  f.register({ tz: 'America/New_York', firstSeenAt: firstSeen(48, at) });
  const result = await runNewbieD2(f.redis as unknown as Redis, false, { ...f.deps, now: () => at, events: loadEvents });
  assert.equal(result.sent, 1);
  assert.equal(reads, 1);
  assert.match(f.sent[0].body, /±4\.2%/);
  fixed = false;
  assert.deepEqual(await loadEvents(at, false, 'd2'), []);
  assert.equal((await loadEvents(at - 4 * H, false, 'd2'))?.[0].pct, 5.8);
  assert.equal((await loadEvents(at, false))?.[0].pct, 5.8);
  assert.equal(reads, 3);
});

test('첫 등록 40~72시간만', async () => {
  for (const [hours, ok] of [[24, false], [39.99, false], [40, true], [60, true], [72, true], [72.01, false]] as const) {
    const f = fixture();
    f.register({ firstSeenAt: firstSeen(hours) });
    const r = await f.run();
    assert.equal(f.sent.length, ok ? 1 : 0, String(hours));
    if (!ok) assert.equal(r.skipped.age, 1);
  }
  const f = fixture(); f.register({ firstSeenAt: undefined });
  assert.equal((await f.run()).skipped.age, 1);
});

test('가격 알림 없는 유료·평생 전환은 후보 조회와 발송 직전 모두 제외', async () => {
  for (const dry of [true, false]) for (const late of [true, false]) {
    const f = fixture();
    const mark = () => f.kv.set(NEWBIE_D2_SKIP_KEY(devKey(f.tokens[0])), '1');
    if (late) {
      const events = f.deps.events;
      f.deps.events = async () => { mark(); return events(); };
    } else mark();
    const result = await f.run(dry);
    assert.equal(result.candidates, late ? 1 : 0);
    assert.equal(result.skipped.pro, 1);
    assert.equal(result.wouldSend, 0);
    assert.equal(f.sent.length, 0);
  }
});

test('PRO·검증 체험은 뺀다(체험 기록·가격 알림 proUntil·고객별 PRO·체험 주인 표식)', async () => {
  const later = now + 5 * 86400_000;
  const cases: Array<[string, (f: ReturnType<typeof fixture>, t: string) => void]> = [
    ['pro', (f, t) => f.kv.set(TRIAL_PUSH_KEY(t), JSON.stringify({ token: t, verified: true, expiresAt: later }))],
    ['pro', (f, t) => f.kv.set(PA_KEYS.rec(paDevKey(t)), JSON.stringify({ token: t, proUntil: later }))],
    ['pro', (f, t) => {
      const uid = 'u' + 'a'.repeat(31);
      f.kv.set(PA_KEYS.rec(paDevKey(t)), JSON.stringify({ token: t, uidHash: uid }));
      f.kv.set(PA_KEYS.pro(uid), JSON.stringify({ until: later }));
    }],
    ['trial', (f, t) => f.kv.set(TRIAL_PUSH_OWNER_KEY(t), 'u' + 'b'.repeat(31))],
  ];
  for (const [reason, apply] of cases) {
    const f = fixture();
    apply(f, f.tokens[0]);
    for (const dry of [true, false]) assert.equal((await f.run(dry)).skipped[reason], 1, reason);
    assert.deepEqual(f.sent, []);
  }
  // 만료된 PRO 는 대상
  const f = fixture();
  f.kv.set(PA_KEYS.rec(paDevKey(f.tokens[0])), JSON.stringify({ token: f.tokens[0], proUntil: now - 1 }));
  await f.run();
  assert.equal(f.sent.length, 1);
});

test('기기당 한 번 — 표식 평생 · 두 번째 회차·다음 날 모두 건너뜀', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.sent.length, 1);
  const marker = d2Key(f.tokens[0]);
  assert.equal(f.kv.get(marker), 'earn:MU');
  assert.equal(f.pttl.get(marker), LIFETIME_S * 1000);
  assert.equal((await f.run()).skipped.already_sent, 1);
  f.deps.now = () => now + 86400_000;
  f.register({ firstSeenAt: firstSeen(48, now + 86400_000) });
  assert.equal((await f.run()).skipped.already_sent, 1);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.stats, { sent: 1, sent_earn: 1 });
  const item = f.sent[0];
  assert.deepEqual(item.data, { type: 'newbie_d2', src: 'push_newbie_d2_earn', t: 'MU', path: '/app-view/flow?t=MU&from=sig' });
  assert.equal(item.title, 'MU 실적 발표 예정');
});

test('D+1 과 종목 또는 종류가 다르다', async () => {
  const cases: Array<[string | null, object, string | null]> = [
    ['r1:MU', { watchlist: { t: ['MU', 'NVDA'] } }, 'earn:NVDA'],   // 같은 종류 · 다른 종목
    ['r1:MU', {}, 'move:MU'],                                       // 같은 종목 · 다른 종류
    ['r3:MU', {}, 'earn:MU'],
    ['r2:MU', {}, 'earn:MU'],
    ['r4:', { watchlist: undefined }, null],                        // 종목 없는 기기: 장마감만 가능 → 같은 종류라 보내지 않는다
    [null, { watchlist: undefined }, 'close:'],
    ['1', {}, 'close:'],                                            // 옛 표식(내용 모름) · 종목 있는 기기 → 장마감
    ['1', { watchlist: undefined }, null],
  ];
  for (const [d1, patch, expected] of cases) {
    const f = fixture();
    f.register(patch);
    if (d1) { f.kv.set(d1Key(f.tokens[0]), d1); f.pttl.set(d1Key(f.tokens[0]), (LIFETIME_S - 30 * 3600) * 1000); }
    const r = await f.run();
    if (!expected) {
      assert.equal(f.sent.length, 0, String(d1));
      assert.equal(r.skipped.no_new_content, 1);
      continue;
    }
    assert.equal(f.kv.get(d2Key(f.tokens[0])), expected, String(d1));
    const [kind] = expected.split(':');
    assert.equal(f.sent[0].data.src, 'push_newbie_d2_' + kind);
    if (kind === 'close') {
      assert.equal(f.sent[0].data.date, '2026-12-09');
      assert.equal(f.sent[0].body, '마감 한 줄');
    }
  }
  // 내용 판정 단위
  assert.equal(d1Content(null), null);
  assert.equal(d1Content(1), 'unknown');
  assert.deepEqual(d1Content('r3:BRK.B'), { kind: 'move', ticker: 'BRK.B' });
  assert.ok(!differsFromD1({ kind: 'earn', ticker: 'MU' }, { kind: 'earn', ticker: 'MU' }, true));
});

test('D+1 을 받은 지 20시간 안이면 다음 저녁으로 · D+1 은 D+2 받은 기기를 건너뛴다', async () => {
  const f = fixture();
  f.kv.set(d1Key(f.tokens[0]), 'r1:MU');
  f.pttl.set(d1Key(f.tokens[0]), (LIFETIME_S - 5 * 3600) * 1000);
  assert.equal((await f.run()).skipped.d1_recent, 1);
  assert.equal(f.sent.length, 0);

  // D+1 표식은 이제 보낸 내용을 남긴다
  const g = fixture();
  g.kv.set('newbie-d1-push:on', '1');
  const d1At = Date.parse(day + 'T17:43:00Z');
  g.register({ tz: 'America/New_York', firstSeenAt: firstSeen(24, d1At) });
  const d1Deps = { now: () => d1At, events: g.deps.events, send: g.deps.send };
  await runNewbieD1(g.redis as unknown as Redis, false, d1Deps);
  assert.equal(g.kv.get(d1Key(g.tokens[0])), 'r1:MU');

  const h = fixture();
  h.kv.set('newbie-d1-push:on', '1');
  h.register({ tz: 'America/New_York', firstSeenAt: firstSeen(24, d1At) });
  h.kv.set(d2Key(h.tokens[0]), 'earn:MU');
  const r = await runNewbieD1(h.redis as unknown as Redis, false, { ...d1Deps, send: h.deps.send });
  assert.equal(r.skipped.d2_sent, 1);
  assert.equal(h.sent.length, 0);
});

test('현지 19시대만 · 밤 시간·시간대 없음·차단 시간 제외', async () => {
  const cases: Array<[string, object, number]> = [
    ['quiet_hours', { tz: 'America/New_York' }, now],     // 뉴욕 05:00
    ['quiet_hours', { tz: undefined }, now],
    ['quiet_hours', { tz: 'Asia/Seoul' }, now + 4 * H],   // 서울 23:00
    ['not_evening', { tz: 'Asia/Seoul' }, now - 5 * H],   // 서울 14:00
    ['not_evening', { tz: 'Asia/Seoul' }, now + H],       // 서울 20:00
  ];
  for (const [reason, patch, at] of cases) {
    const f = fixture();
    f.deps.now = () => at;
    f.register({ ...patch, firstSeenAt: firstSeen(48, at) });
    assert.equal((await f.run()).skipped[reason], 1, reason + ' ' + new Date(at).toISOString());
    assert.equal(f.sent.length, 0);
  }
  const f = fixture();
  const blackout = Date.parse(day + 'T12:10:00Z'); // 방콕 19:10 · 모닝 푸시 차단 시간
  f.deps.now = () => blackout;
  f.register({ tz: 'Asia/Bangkok', firstSeenAt: firstSeen(48, blackout) });
  assert.equal((await f.run()).skipped.blackout, 1);
  assert.equal(f.sent.length, 0);
  // 같은 날 도쿄 19시(서울과 같은 시각)
  const tokyo = fixture(); tokyo.register({ tz: 'Asia/Tokyo', locale: 'ja' });
  await tokyo.run();
  assert.equal(tokyo.sent[0].title, 'MU 決算発表予定');
});

test('같은 날 실적 전날·신호·공지 기록과 하루 상한을 지킨다', async () => {
  const cases: Array<[string, (f: ReturnType<typeof fixture>, dev: string) => void]> = [
    ['earn_recent', (f, dev) => f.kv.set(ANN_KEYS.dev(dev), 'earn')],
    ['campaign_today', (f, dev) => { f.kv.set(ANN_KEYS.dev(dev), 'ann-1'); f.pttl.set(ANN_KEYS.dev(dev), (ANN_DEV_TTL_S - 3600) * 1000); }],
    ['signal_today', (f, dev) => f.kv.set(SIG_KEYS.cap(day, dev), '1')],
    ['flash_today', (f, dev) => f.kv.set(FLASH_KEYS.cap(day, dev), '1')],
    ['earn_wide_today', (f, dev) => f.kv.set(`push:earn:wide:day:${day}:dev:${dev}`, '1')],
    ['day_cap', (f) => f.kv.set('push:newbie:d2:attempts:' + day, '90')],
  ];
  for (const [reason, apply] of cases) {
    const f = fixture();
    apply(f, devKey(f.tokens[0]));
    for (const dry of [true, false]) assert.equal((await f.run(dry)).skipped[reason], 1, reason);
    assert.deepEqual(f.sent, []);
  }
  // 오래된 공지 기록(오늘 자리 잡은 것이 아님)은 막지 않는다
  const f = fixture(); const dev = devKey(f.tokens[0]);
  f.kv.set(ANN_KEYS.dev(dev), 'ann-1'); f.pttl.set(ANN_KEYS.dev(dev), 2 * 86400_000);
  await f.run();
  assert.equal(f.sent.length, 1);
});

test('권한·설정·실행 상한', async () => {
  for (const [reason, patch] of [['no_permission', { notifPerm: false }], ['muted', { preferences: { signals: false } }],
    ['muted', { watchlist: undefined, preferences: { closing: false } }], ['unregistered', { app: 'wim' }]] as const) {
    const f = fixture(); f.register(patch);
    assert.equal((await f.run()).skipped[reason], 1, reason);
  }
  const f = fixture(35);
  const r = await f.run();
  assert.equal(r.sent, 30); assert.equal(r.skipped.run_cap, 5);
});

test('탭 — 닫힌 출처만 · 종목 화면 또는 장마감 리포트 · D+2 표시', () => {
  const flow = newbieTap({ type: 'newbie_d2', src: 'push_newbie_d2_move', t: 'MU', path: '/app-view/flow?t=MU&from=sig' }, 'ko');
  assert.deepEqual(flow, { src: 'push_newbie_d2_move', target: '/ko/app-view/flow?t=MU&from=sig', report: false, d2: true });
  const close = newbieTap({ type: 'newbie_d2', src: 'push_newbie_d2_close', date: '2026-12-09' }, 'en');
  assert.equal(close?.report, true); assert.equal(close?.src, 'push_newbie_d2_close');
  assert.equal(newbieTap({ type: 'newbie_d2', src: 'push_newbie_d1_d1r3', path: '/app-view/flow?t=MU&from=sig' }, 'ko'), null);
  assert.equal(newbieTap({ type: 'newbie_d2', path: '/app-view/flow?t=MU&from=sig' }, 'ko'), null);
  assert.equal(newbieTap({ type: 'newbie_d2', src: 'push_newbie_d2_earn', path: 'https://evil.test' }, 'ko'), null);
});

test('퍼널 — 탭 합계 push_newbie_d2 · 탭 뒤 같은 실행의 관문 열림·체험 시작만 via 로 잇는다', async t => {
  const { newbieD2Session } = require('../src/lib/app/earnPush');
  const tapAt = Date.parse(day + 'T10:05:00Z');
  newbieD2Session.tap(tapAt);
  assert.ok(!newbieD2Session.take('settings', 'open', tapAt));
  assert.ok(newbieD2Session.take('hard_gate_all', 'open', tapAt));
  assert.ok(newbieD2Session.take('hard_gate_all', 'hg_trial_start', tapAt));
  assert.ok(!newbieD2Session.take('hard_gate_all', 'open', tapAt));

  const writes = new Map<string, unknown>(), pending: Promise<void>[] = [];
  function mock(id: string, exports: object) {
    const path = require.resolve(id), original = require.cache[path];
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
    require.cache[path] = { exports } as NodeJS.Module;
  }
  mock('../src/services/gateConfigRead', { readGateKey: async () => 1 });
  mock('../src/services/redisClient', { getFromCache: async (k: string) => writes.get(k),
    setInCache: async (k: string, v: unknown) => writes.set(k, v) });
  const server = require('next/server');
  mock('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const hit = async (query: string) => {
    await POST(new server.NextRequest('https://local.test/api/funnel-hit?' + query));
    await Promise.all(pending.splice(0));
  };
  t.mock.method(Date, 'now', () => tapAt);
  await hit('st=push_open&s=push_newbie_d2_move&p=ios');
  for (const s of ['push_newbie_d2', 'push_newbie_d2_move']) assert.equal(writes.get('fxp:push_open:' + s + ':ios:' + day), 1, s);
  await hit('st=open&s=hard_gate_all&p=android&via=push_newbie_d2');
  await hit('st=hg_trial_start&s=hard_gate_all&p=android&via=push_newbie_d2');
  await hit('st=open&s=settings&p=android&via=push_newbie_d2');
  await hit('st=open&s=hard_gate_all&p=web&via=push_newbie_d2');
  assert.equal(writes.get('fxp:open:push_newbie_d2:android:' + day), 1);
  assert.equal(writes.get('fxp:hg_trial_start:push_newbie_d2:android:' + day), 1);
  assert.equal(writes.get('fxp:open:hard_gate_all:android:' + day), 1);
  assert.ok(![...writes.keys()].some(k => k.includes('push_newbie_d2:web')));
});

test('D+2는 저장된 내 종목 이유만 사용하고 날짜·방향·만료·중복이 맞지 않으면 실적을 유지한다', async () => {
  const text = { ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.',
    en: 'Shares rose after quarterly sales beat Wall Street estimates.', ja: '四半期売上高が市場予想を上回り、株価が上昇しました。' };
  const move = { ticker: 'MU', date: day, session: 'pre' as const, at: now, until: now + 60_000, change: 2, text,
    cause: 'company' as const, sources: [{ title: "Micron shares rose after quarterly sales beat estimates.", source: 'News', publishedAt: new Date(now).toISOString() }] };
  for (const patch of [{}, { ticker: 'NVDA' }, { date: '2026-12-09' }, { until: now }, { at: now + 1 },
    { change: 0 }, { change: -2 }, { sources: [] }, { text: { ...text, ko: '' } }, { session: 'reg' }, { duplicate: true }]) {
    const f = fixture();
    f.register({ platform: 'android' });
    if ('duplicate' in patch) f.kv.set(d1Key(f.tokens[0]), 'r3:MU');
    const deps = { ...f.deps, moves: async () => ({ MU: { ...move, ...patch } as typeof move }) };
    await runNewbieD2(f.redis as unknown as Redis, false, deps);
    const item = f.sent[0];
    if (Object.keys(patch).length) assert.equal(item?.data.src, 'push_newbie_d2_earn', JSON.stringify(patch));
    else {
      assert.equal(item?.body, '✦ ' + text.ko);
      assert.equal(newbieTap(item.data, 'ko')?.target, '/ko/app-view/cmd?t=MU');
      assert.equal(item.data.src, 'push_newbie_d2_move');
    }
  }
});
