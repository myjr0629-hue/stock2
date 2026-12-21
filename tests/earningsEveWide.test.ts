import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { earnTapPath } from '../src/lib/app/earnPush';
import { ANN_KEYS } from '../src/lib/push/announce';
import {
  EARN_WIDE_SWITCH, etWeekStart, pickWide, runEarnEveWide, wideCopy, widePickKey, wideWeekKey, type WideEvent,
} from '../src/lib/push/earningsEveWide';
import { PA_KEYS, paDevKey, paUidHash } from '../src/lib/proAlerts/core';
import { TRIAL_PUSH_KEY } from '../src/lib/push/trialPush';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import type { SignalPushItem } from '../src/lib/push/sendSignal';

const loadModule = new Function('url', 'return import(url)');
const luaModule = loadModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href);
// 서울 12/17 19:00 — MU 12/17 장 마감 후(서울 12/18 06:00)는 «내일»
const now = Date.parse('2026-12-17T10:00:00Z');
const mu: WideEvent = { ticker: 'MU', date: '2026-12-17', hour: 'amc', pct: 9.3 };

function fixture(events: WideEvent[] = [mu]) {
  const kv = new Map<string, string>([[EARN_WIDE_SWITCH, '1']]);
  const ttl = new Map<string, number>();
  const tokens: string[] = [];
  const sent: SignalPushItem[] = [];
  const stats: unknown[] = [];
  const add = (patch: Record<string, unknown> = {}) => {
    const token = randomUUID();
    tokens.push(token);
    const rec = { token, app: 'signum', platform: 'ios', locale: 'ko', createdAt: new Date(now - 30 * 86400_000).toISOString(),
      lastSeenAt: new Date(now - 3600_000).toISOString(), preferences: { enabled: true, morning: true, closing: true, promo: true }, notifPerm: true };
    kv.set(ANN_KEYS.token(token), JSON.stringify({ ...rec, ...patch }));
    return token;
  };
  const watch = (n: number, ticker: string, patch: Record<string, unknown> = {}) =>
    Array.from({ length: n }, () => add({ watchlist: { t: [ticker], at: new Date(now).toISOString() }, ...patch }));
  let serial = Promise.resolve();
  const lua = (ro: boolean) => (script: string, keys: string[], args: unknown[]) => {
    const run = serial.then(async () => (await luaModule).runLua(script, keys, args.map(String), (op: string, k: string, ...rest: string[]) => {
      if (op === 'GET') return kv.get(k) ?? false;
      if (op === 'EXISTS') return [k, ...rest].filter(key => kv.has(key)).length;
      if (op === 'PTTL') return ttl.get(k) ?? (kv.has(k) ? -1 : -2);
      assert.equal(ro, false);
      if (op === 'DEL') { kv.delete(k); ttl.delete(k); return 1; }
      if (op === 'INCR') { const n = Number(kv.get(k) ?? 0) + 1; kv.set(k, String(n)); return n; }
      if (op === 'DECR') { const n = Number(kv.get(k) ?? 0) - 1; kv.set(k, String(n)); return n; }
      if (op === 'EXPIRE') { ttl.set(k, Number(rest[0]) * 1000); return 1; }
      assert.equal(op, 'SET');
      assert.equal(rest[1], 'EX');
      kv.set(k, rest[0]); ttl.set(k, Number(rest[2]) * 1000);
      return 'OK';
    }));
    serial = run.then(() => {});
    return run;
  };
  const redis = {
    get: async (k: string) => kv.get(k) ?? null,
    set: async (k: string, v: string, o?: { nx?: boolean }) => {
      if (o?.nx && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    },
    smembers: async () => tokens,
    mget: async (...keys: string[]) => keys.map(k => JSON.parse(kv.get(k) ?? 'null')),
    evalRo: lua(true), eval: lua(false),
  };
  let clock = now;
  const deps = {
    redis: redis as never, now: () => clock, dry: false, events: async () => events,
    stats: async (...args: unknown[]) => { stats.push(args); return true; },
    send: async (items: SignalPushItem[]) => { sent.push(...items); return new Map(items.map(it => [it.id, 'ok' as const])); },
  };
  return {
    deps, redis, kv, ttl, add, watch, sent, stats, setNow: (ms: number) => { clock = ms; },
    run: (dry = false) => runEarnEveWide({ ...deps, dry }),
  };
}

test('스위치 off(없음·0·읽기 실패)면 넓힌 발송 0, 일정·기기도 읽지 않는다', async () => {
  for (const value of [undefined, '0', 'error']) {
    const f = fixture();
    f.watch(3, 'MU', { preferences: { promo: true, signals: false } });
    f.add();
    if (value === undefined) f.kv.delete(EARN_WIDE_SWITCH);
    else if (value === 'error') f.redis.get = async () => { throw Error('down'); };
    else f.kv.set(EARN_WIDE_SWITCH, value);
    f.deps.events = async () => assert.fail('events read while off');
    const r = await f.run();
    assert.equal(r.on, false);
    assert.equal(f.sent.length + f.stats.length, 0);
  }
  // 예약 뒤 발송 직전 off 도 기록을 되돌리고 보내지 않는다.
  const f = fixture();
  f.watch(3, 'MU');
  const token = f.add();
  const evalLive = f.redis.eval;
  f.redis.eval = async (...args: Parameters<typeof evalLive>) => {
    const out = await evalLive(...args);
    f.kv.set(EARN_WIDE_SWITCH, '0');
    return out;
  };
  await f.run();
  assert.equal(f.sent.length, 0);
  const dev = devKey(token);
  assert.ok(![...f.kv.keys()].some(k => k.includes(`:dev:${dev}`)));
});

test('관심 기기 수가 가장 많은 한 종목만(최소 3), 동률은 변동폭 → 티커, 발표일당 고정', async () => {
  const nvda: WideEvent = { ticker: 'NVDA', date: '2026-12-17', hour: 'amc', pct: 6 };
  const fdx: WideEvent = { ticker: 'FDX', date: '2026-12-17', hour: 'amc', pct: 5 };
  const counts = new Map([['MU', 3], ['NVDA', 4], ['FDX', 2]]);
  assert.deepEqual(pickWide([mu, nvda, fdx], counts, now).map(p => p.event.ticker), ['NVDA']);
  assert.deepEqual(pickWide([mu, nvda, fdx], new Map([['MU', 2], ['NVDA', 2], ['FDX', 9]]), now, 10), []);
  assert.deepEqual(pickWide([fdx, nvda], new Map([['FDX', 3], ['NVDA', 3]]), now).map(p => p.event.ticker), ['NVDA']);
  assert.deepEqual(pickWide([{ ...fdx, pct: null }, { ...nvda, ticker: 'AMD', pct: null }], new Map([['FDX', 3], ['AMD', 3]]), now)
    .map(p => p.event.ticker), ['AMD']);
  // 이미 발표했거나 32시간 밖·시간 미정은 후보가 아니다.
  assert.deepEqual(pickWide([{ ...nvda, epsActual: 1 }, { ...nvda, date: '2026-12-19' }, { ...nvda, hour: '' }], counts, now), []);

  // 2명만 보는 종목은 건너뛴다.
  const few = fixture([mu]);
  few.watch(2, 'MU');
  few.add();
  const r0 = await few.run();
  assert.deepEqual(r0.picks, []);
  assert.equal(few.sent.length, 0);

  const f = fixture([mu, nvda, fdx]);
  f.watch(3, 'MU'); f.watch(4, 'NVDA'); f.watch(2, 'FDX');
  const plain = [f.add(), f.add({ locale: 'ja', tz: 'Asia/Tokyo', platform: 'android' })];
  const r = await f.run();
  assert.deepEqual(r.picks, [{ ticker: 'NVDA', date: '2026-12-17', watchers: 4, pct: 6 }]);
  assert.equal(f.kv.get(widePickKey('2026-12-17')), 'NVDA');
  // NVDA 관심+신호 켜짐(내 종목 D-1 대상) 4명은 양보, 나머지(MU·FDX 관심 포함)는 NVDA 한 통씩.
  assert.equal(f.sent.length, 2 + 3 + 2);
  assert.ok(f.sent.every(it => it.data.t === 'NVDA' && it.data.w === '1'));
  assert.ok(plain.every(t => f.sent.some(it => it.token === t)));
  assert.equal(earnTapPath(f.sent[0].data, 'ko'), '/ko/app-view/cmd?t=NVDA');
  assert.match(f.sent.find(it => it.token === plain[0])!.title, /^\(광고\) NVDA 실적 D-1 · 옵션시장 예상 변동 ±6\.0%$/);
  assert.match(f.sent.find(it => it.token === plain[1])!.title, /^明日はNVDAの決算/);
  assert.deepEqual(f.stats.map(s => (s as unknown[]).slice(0, 2)).sort(), [['2026-12-17', 'ja'], ['2026-12-17', 'ko']]);

  // 같은 발표일의 다음 회차는 관심 수가 바뀌어도(MU 8명) 고정 종목만, 이미 받은 기기 재발송 없음.
  const late = f.watch(5, 'MU');
  const before = f.sent.length;
  const again = await f.run();
  assert.deepEqual(again.picks.map(p => p.ticker), ['NVDA']);
  assert.equal(f.sent.length, before + late.length);
  assert.ok(f.sent.slice(before).every(it => it.data.t === 'NVDA' && late.includes(it.token)));
  assert.equal(new Set(f.sent.map(it => it.token)).size, f.sent.length);
});

test('PRO·검증 체험·동의 없음·이미 받은 기기(기존 실적 전날·내 종목 D-1) 제외', async () => {
  const f = fixture();
  f.watch(3, 'MU');
  const trial = f.add();
  f.kv.set(TRIAL_PUSH_KEY(trial), JSON.stringify({ token: trial, verified: true, expiresAt: now + 1 }));
  const proRec = f.add();
  f.kv.set(PA_KEYS.rec(paDevKey(proRec)), JSON.stringify({ token: proRec, proUntil: now + 1 }));
  const proHash = f.add(), uidHash = paUidHash(randomUUID());
  f.kv.set(PA_KEYS.rec(paDevKey(proHash)), JSON.stringify({ token: proHash, proUntil: now - 1, uidHash }));
  f.kv.set(PA_KEYS.pro(uidHash), JSON.stringify({ until: now + 1 }));
  const eve = f.add();
  f.kv.set(`push:earn:sent:MU:${mu.date}:dev:${devKey(eve)}`, '1');
  const d1 = f.add();
  f.kv.set(SIG_KEYS.sent(devKey(d1), 'MU', 'earnings_d1', mu.date), '1');
  const sigToday = f.add();
  f.kv.set(SIG_KEYS.cap('2026-12-17', devKey(sigToday)), '1');
  f.add({ preferences: { promo: false } });                    // 한국: 혜택 동의 철회
  f.add({ preferences: {} });                                  // 한국: 혜택 동의 기록 없음
  f.add({ preferences: { enabled: false, promo: true } });     // 알림 끔
  f.add({ preferences: { morning: false, promo: true } });     // 주간 미리보기와 같은 토글 끔
  f.add({ notifPerm: false });
  f.add({ app: 'wim' });
  f.add({ locale: 'en', tz: 'Asia/Tokyo', preferences: { promo: false }, platform: 'android' }); // 해외 명시 철회
  const allowed = [
    f.add(),
    f.add({ locale: 'en', tz: 'Asia/Tokyo', preferences: {}, platform: 'android' }),             // 해외는 모닝 동의 기준
    f.add({ watchlist: { t: ['MU'], at: '' }, preferences: { promo: true, signals: false } }),   // 신호 끈 관심자
  ];
  // 이전 실적 전날(MU 아닌) 만료된 체험·다른 기기 PRO 기록은 막지 않는다.
  const expired = f.add();
  f.kv.set(TRIAL_PUSH_KEY(expired), JSON.stringify({ token: expired, verified: true, expiresAt: now - 1 }));
  allowed.push(expired);
  const dry = await f.run(true);
  assert.equal(dry.split!.ko.ios + dry.split!.en.android, allowed.length);
  assert.equal(f.sent.length, 0);
  await f.run();
  assert.deepEqual(f.sent.map(it => it.token).sort(), [...allowed].sort());
  assert.equal(f.sent.find(it => it.data.locale === 'en')!.title, 'Micron earnings tomorrow · Options imply ±9.3%');
});

test('ET 주(월~일) 기기당 최대 2통, 다음 주는 다시', async () => {
  const day = (d: string, t: string): WideEvent => ({ ticker: t, date: d, hour: 'amc', pct: 4 });
  const events = [day('2026-12-15', 'AAA'), day('2026-12-16', 'BBB'), day('2026-12-17', 'CCC'), day('2026-12-21', 'DDD')];
  const f = fixture(events);
  for (const t of ['AAA', 'BBB', 'CCC', 'DDD']) f.watch(3, t);
  const token = f.add();
  const mine = () => f.sent.filter(it => it.token === token).map(it => it.data.t);
  for (const at of ['2026-12-15T10:00:00Z', '2026-12-16T10:00:00Z', '2026-12-17T10:00:00Z']) {
    f.setNow(Date.parse(at));
    await f.run();
  }
  assert.deepEqual(mine(), ['AAA', 'BBB']);
  assert.equal(f.kv.get(wideWeekKey(etWeekStart('2026-12-17'), devKey(token))), '2');
  assert.equal(etWeekStart('2026-12-20'), '2026-12-14');
  f.setNow(Date.parse('2026-12-21T10:00:00Z'));
  await f.run();
  assert.deepEqual(mine(), ['AAA', 'BBB', 'DDD']);

  // 전송 실패는 주 횟수를 되돌린다.
  const g = fixture([day('2026-12-15', 'AAA'), day('2026-12-16', 'BBB')]);
  g.watch(3, 'AAA'); g.watch(3, 'BBB');
  const dead = g.add();
  g.deps.send = async items => new Map(items.map(it => [it.id, it.token === dead ? 'fail' as const : 'ok' as const]));
  g.setNow(Date.parse('2026-12-15T10:00:00Z'));
  const r = await g.run();
  assert.ok(r.fail >= 1);
  assert.equal(g.kv.get(wideWeekKey('2026-12-14', devKey(dead))), undefined);
  assert.ok(![...g.kv.keys()].some(k => k.startsWith('push:earn:wide:') && k.endsWith(devKey(dead)) && !k.includes(':pick:')));
});

test('조용한 시간: 현지 전날 19시대만, 공통 차단 시간·발표 이후 0', async () => {
  // 서울 19시: 뉴욕(05시) 기기는 대상 아님
  const f = fixture();
  f.watch(3, 'MU', { preferences: { promo: true }, tz: 'America/New_York', locale: 'en' });
  const seoul = f.add();
  const ny = f.add({ locale: 'en', tz: 'America/New_York' });
  f.add({ tz: 'Asia/Seoul' }); // 같은 시간대 — 아래에서 확인
  await f.run();
  assert.ok(f.sent.some(it => it.token === seoul));
  assert.ok(!f.sent.some(it => it.token === ny));
  assert.ok(f.sent.every(it => it.data.locale === 'ko'));

  // 서울 18:59·20:00 은 0
  for (const at of ['2026-12-17T09:59:00Z', '2026-12-17T11:00:00Z']) {
    const g = fixture();
    g.watch(3, 'MU', { tz: 'America/New_York', locale: 'en' });
    g.add();
    g.setNow(Date.parse(at));
    await g.run();
    assert.equal(g.sent.length, 0, at);
  }

  // 방콕 19:10 은 공통 차단 시간(UTC 12:05~12:35) → 0, 19:40 은 발송
  const bkk = (at: string) => {
    const g = fixture();
    g.watch(3, 'MU', { tz: 'America/New_York', locale: 'en' });
    g.add({ locale: 'en', tz: 'Asia/Bangkok' });
    g.setNow(Date.parse(at));
    return g;
  };
  const blocked = bkk('2026-12-17T12:10:00Z');
  await blocked.run();
  assert.equal(blocked.sent.length, 0);
  const open = bkk('2026-12-17T12:40:00Z');
  await open.run();
  assert.equal(open.sent.length, 1);

  // 뉴욕 전날 19시(12/16 19:00 ET) 에는 뉴욕 기기만
  const h = fixture();
  h.watch(3, 'MU', { tz: 'Asia/Seoul' });
  const nyOnly = h.add({ locale: 'en', tz: 'America/New_York' });
  h.add();
  h.setNow(Date.parse('2026-12-17T00:00:00Z'));
  await h.run();
  assert.deepEqual(h.sent.map(it => it.token), [nyOnly]);
});

test('변동폭이 없으면 숫자 없이, 하루 1통·당일 공지/실적 전날 뒤에는 건너뜀', async () => {
  const none = wideCopy({ ...mu, ticker: 'AMD', pct: null }, 'ko', true);
  assert.equal(none.title, '(광고) AMD 실적 D-1');
  assert.doesNotMatch(none.title + none.body, /±|—/);
  assert.equal(wideCopy({ ...mu, pct: null }, 'en', false).title, 'Micron earnings tomorrow');

  const f = fixture([mu, { ticker: 'NKE', date: '2026-12-18', hour: 'bmo', pct: 7 }]);
  f.watch(3, 'MU'); f.watch(4, 'NKE');
  const both = f.add();
  const annToday = f.add();
  f.kv.set(ANN_KEYS.dev(devKey(annToday)), 'earn');
  f.ttl.set(ANN_KEYS.dev(devKey(annToday)), 7 * 86400_000 - 3600_000);
  const annOld = f.add();
  f.kv.set(ANN_KEYS.dev(devKey(annOld)), 'earn');
  f.ttl.set(ANN_KEYS.dev(devKey(annOld)), 5 * 86400_000);
  await f.run();
  // 서울 19시엔 MU(12/18 06:00 KST)·NKE(12/18 22:00 KST) 모두 «내일» — 발표일당 한 종목, 기기당 하루 한 통.
  assert.equal(f.sent.filter(it => it.token === both).length, 1);
  assert.ok(!f.sent.some(it => it.token === annToday));
  assert.ok(f.sent.some(it => it.token === annOld));
});

test('w=1 탭은 출처별로 분리하고 push_earn·push_weekly 합계는 유지한다', async t => {
  const cache = new Map<string, unknown>();
  const stub = (path: string, exports: object) => {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  };
  stub('../src/services/redisClient', {
    getFromCache: async (k: string) => cache.get(k),
    setInCache: async (k: string, v: unknown) => cache.set(k, v),
  });
  const pending: Promise<void>[] = [];
  const server = require('next/server');
  stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const saved: unknown[] = [];
  stub('../src/lib/push/campaignStats', { saveCampaignStats: async (_: unknown, ...args: unknown[]) => saved.push(args) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { trackFunnel } = require('../src/lib/app/funnelBeacon');
  const urls: string[] = [];
  Object.assign(globalThis, { window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } } });
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(url); return new Response(); });
  const prev = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = 'production';
    trackFunnel('push_open', { src: 'push_earn', locale: 'ja', wide: 1 });
    trackFunnel('push_open', { src: 'push_earn', locale: 'ko' });
    trackFunnel('push_open', { src: 'push_weekly', wide: 1 });
    trackFunnel('push_open', { src: 'push_weekly' });
    for (let i = 0; i < 50 && urls.length < 4; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(urls.length, 4);
    for (const url of urls) {
      await POST(new server.NextRequest(new URL(url, 'https://local.test')));
      await Promise.all(pending.splice(0));
    }
    const day = require('../src/lib/app/funnelSchema').etDay();
    assert.deepEqual(saved.sort(), [
      ['push:stats:earn-wide:' + day, 'ja', { sent: 0, fail: 0, tap: 1 }],
      ['push:stats:earn:' + day, 'ko', { sent: 0, fail: 0, tap: 1 }],
    ].sort());
    assert.equal(cache.get('fx:push_open:push_earn:ios:' + day), 2);
    assert.equal(cache.get('fx:push_open:push_earn:ios:' + day + ':wide'), 1);
    assert.equal(cache.get('fx:push_open:push_weekly:ios:' + day), 2);
    assert.equal(cache.get('fx:push_open:push_weekly:ios:' + day + ':ahead'), 1);
  } finally {
    if (prev === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prev;
  }
});
