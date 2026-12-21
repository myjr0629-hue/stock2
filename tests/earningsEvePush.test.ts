import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { earnAttribution, earnSession, earnTapPath } from '../src/lib/app/earnPush';
import { ANN_KEYS } from '../src/lib/push/announce';
import { EARN_SWITCH, earnCopy, evening, eveRelease, runEarnEve } from '../src/lib/push/earningsEve';
import { COMEBACK_SENT_TOKEN_KEY, COMEBACK_SENT_TTL_S } from '../src/lib/push/comebackPush';
import { TRIAL_VALUE_SENT_KEY, TRIAL_VALUE_SENT_TTL_S } from '../src/lib/push/trialValuePush';
import { PA_KEYS, paDevKey, paUidHash } from '../src/lib/proAlerts/core';
import { TRIAL_PUSH_KEY } from '../src/lib/push/trialPush';
import { runNewbieD1 } from '../src/lib/push/runNewbieD1';
import { weeklyStockSentKey } from '../src/lib/push/weeklyPreview';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import type { SignalPushItem } from '../src/lib/push/sendSignal';

// CommonJS 변환 중에도 기존 Lua 모의 모듈은 Node의 ESM 로더로 읽는다(futuresShock 시험과 동일).
const loadModule = new Function('url', 'return import(url)');
const luaModule = loadModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href);
const now = Date.parse('2026-12-17T10:00:00Z');
const card = { ticker: 'MU', date: '2026-12-17', hour: 'amc', pct: 9.3 };
const age = (days: number) => now - days * 86400_000;
function fixture() {
  const kv = new Map<string, string>([[EARN_SWITCH, '1']]);
  const ttl = new Map<string, number>();
  const tokens: string[] = [];
  const sent: SignalPushItem[] = [];
  const stats: unknown[] = [];
  const add = (patch = {}) => {
    const token = randomUUID();
    tokens.push(token);
    const rec = { token, app: 'signum' as const, platform: 'ios', locale: 'ko', createdAt: new Date(age(30)).toISOString(),
      lastSeenAt: new Date(age(4)).toISOString(), preferences: { promo: true }, notifPerm: true };
    kv.set(ANN_KEYS.token(token), JSON.stringify({ ...rec, ...patch }));
    return token;
  };
  let serial = Promise.resolve();
  const lua = (ro: boolean) => (script: string, keys: string[], args: unknown[]) => {
    const run = serial.then(async () => (await luaModule).runLua(script, keys, args, (op: string, k: string, ...rest: string[]) => {
      if (op === 'GET') return kv.get(k) ?? false;
      if (op === 'EXISTS') return [k, ...rest].filter(key => kv.has(key)).length;
      if (op === 'PTTL') return ttl.get(k) ?? (kv.has(k) ? -1 : -2);
      assert.equal(ro, false);
      if (op === 'DEL') { kv.delete(k); ttl.delete(k); return 1; }
      assert.equal(op, 'SET');
      assert.equal(rest[1], 'EX');
      kv.set(k, rest[0]); ttl.set(k, Number(rest[2]) * 1000);
      return 'OK';
    }));
    serial = run.then(() => {});
    return run;
  };
  const redis = {
    get: async (k: string) => kv.get(k),
    hmget: async () => null,
    smembers: async () => tokens,
    mget: async (...keys: string[]) => keys.map(k => JSON.parse(kv.get(k) ?? 'null')),
    evalRo: lua(true), eval: lua(false),
  };
  const deps = {
    redis: redis as never, now: () => now, dry: false, card: async () => card,
    stats: async (...args: unknown[]) => { stats.push(args); return true; },
    send: async (items: SignalPushItem[]) => { sent.push(...items); return new Map(items.map(it => [it.id, 'ok' as const])); },
  };
  const beforeClaim = (fn: () => void) => {
    const claim = lua(false);
    redis.eval = (...args) => { fn(); return claim(...args); };
  };
  return { deps, redis, kv, ttl, add, beforeClaim, sent, stats, run: (dry = false) => runEarnEve({ ...deps, dry }) };
}

test('기본 off는 카드·기기 조회도 하지 않는다. 발송 직전 off도 차단', async () => {
  const f = fixture();
  f.add();
  f.kv.delete(EARN_SWITCH);
  const read = f.deps.card;
  f.deps.card = async () => assert.fail();
  await f.run();
  f.deps.card = read;
  f.kv.set(EARN_SWITCH, '1');
  f.beforeClaim(() => f.kv.set(EARN_SWITCH, '0'));
  await f.run();
  assert.equal(f.sent.length + f.stats.length, 0);
});

test('dry는 스위치와 무관하게 언어·플랫폼별 합계만. RC·발송·통계·자리 기록 없음', async () => {
  const f = fixture();
  f.kv.delete(EARN_SWITCH);
  f.add(); f.add({ platform: 'android', locale: 'ja' });
  f.add({ platform: 'android', locale: 'fr', tz: 'Asia/Tokyo' });
  f.add({ platform: 'android', locale: 'en', tz: 'Asia/Seoul', preferences: {} });
  f.add({ preferences: {} }); f.add({ preferences: { promo: false } });
  f.add({ preferences: { promo: true, enabled: false } }); f.add({ notifPerm: false });
  f.add({ lastSeenAt: new Date(age(0.99)).toISOString() });
  f.add({ app: 'wim' }); f.add({ locale: 'en' });
  f.add();
  const before = new Map(f.kv);
  assert.deepEqual(await f.run(true), { ko: { ios: 2, android: 0 }, ja: { ios: 0, android: 1 }, en: { ios: 0, android: 1 } });
  assert.deepEqual(f.kv, before);
  assert.equal(f.sent.length + f.stats.length, 0);
});

test('[1] 기본 동의 지역의 Android도 명시적 true만 dry·발송 대상', async () => {
  const f = fixture();
  const rec = { platform: 'android', locale: 'ja', tz: 'Asia/Tokyo' };
  for (const preferences of [undefined, {}, { promo: null }, { promo: 'true' }, { promo: 1 }, { promo: false }])
    f.add({ ...rec, preferences });
  const allowed = f.add({ ...rec, preferences: { promo: true } });
  assert.equal((await f.run(true) as any).ja.android, 1);
  await f.run();
  assert.equal(f.sent.length, 1);
  assert.ok(f.sent[0].token === allowed);
});

test('[2] 앱 연결 훅 제거, 탭 유지', () => {
  assert.equal(existsSync('src/lib/app/useEarnAudience.ts'), false);
  const layout = readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
  assert.doesNotMatch(layout, /useEarnAudience|earn-audience/);
  assert.match(layout, /earnSession\.tap/);
});

test('[3] 연결 수집 경로·저장 모듈이 없고 기기 등록과 기존 권한 자료만 읽는다', async () => {
  assert.equal(existsSync('src/app/api/push/earn-audience/route.ts'), false);
  assert.equal(existsSync('src/lib/push/earnAudience.ts'), false);
  assert.doesNotMatch(readFileSync('src/lib/push/earningsEve.ts', 'utf8'), /earnOwner|audienceKey|earnBinding|rcVerify/);
  const f = fixture(), token = f.add();
  const read = f.redis.mget;
  f.redis.mget = async (...keys) => {
    assert.ok(keys.length === 3 && keys.includes(ANN_KEYS.token(token))
      && keys.includes(TRIAL_PUSH_KEY(token)) && keys.includes(PA_KEYS.rec(paDevKey(token))));
    return read(...keys);
  };
  await f.run();
  assert.equal(f.sent.length, 1);
});

test('[5] 동시 실행과 재실행도 한 번, 기존 7일 키와 실적 이벤트만 기록', async () => {
  const f = fixture(), token = f.add();
  const before = new Set(f.kv.keys());
  await Promise.all([f.run(), f.run()]);
  await f.run();
  assert.equal(f.sent.length, 1);
  const dev = devKey(token), gap = ANN_KEYS.dev(dev);
  assert.deepEqual([...f.kv.keys()].filter(k => !before.has(k)).sort(),
    [gap, `push:earn:sent:MU:${card.date}:dev:${dev}`].sort());
  assert.equal(f.kv.get(gap), 'earn');
  assert.equal(f.ttl.get(gap), 7 * 86400_000);
  assert.deepEqual(f.stats, [['2026-12-17', 'ko', 1, 0]]);
  assert.equal(earnTapPath(f.sent[0].data, 'ja'), '/ja/app-view/cmd?t=MU');
  assert.equal(earnTapPath({ ...f.sent[0].data, path: '/app-view/cmd?t=MU&open=1' }, 'ko'), null);
  assert.equal(earnTapPath({ ...f.sent[0].data, t: 'NKE' }, 'en'), null);
});

test('7일 마감 경계·타 캠페인·신규·주간 중복', async () => {
  const f = fixture();
  f.kv.set(SIG_KEYS.sent(devKey(f.add()), 'MU', 'earnings_d1', card.date), '1');
  f.kv.set(ANN_KEYS.dev(devKey(f.add())), '1');
  f.ttl.set(COMEBACK_SENT_TOKEN_KEY(f.add()), (COMEBACK_SENT_TTL_S - 7 * 86400) * 1000 + 1);
  f.ttl.set(TRIAL_VALUE_SENT_KEY('d1', f.add()), (TRIAL_VALUE_SENT_TTL_S - 3 * 86400) * 1000);
  f.ttl.set('push:newbie:d1:sent:' + devKey(f.add()), 390 * 86400_000);
  f.kv.set(weeklyStockSentKey(devKey(f.add({ locale: 'ja' })), 'MU', card.date), '1');
  const allowed = f.add();
  f.ttl.set(COMEBACK_SENT_TOKEN_KEY(allowed), (COMEBACK_SENT_TTL_S - 7 * 86400) * 1000);
  await f.run();
  assert.equal(f.sent.length, 1);
  assert.ok(f.sent[0].token === allowed);
});

test('실행 기록 없음·24시간 경계·오래된 등록 포함, 최근 실행 및 거부 제외', async () => {
  const f = fixture();
  const allowed = [
    f.add({ lastSeenAt: undefined, createdAt: undefined, notifPerm: undefined, app: undefined }),
    f.add({ lastSeenAt: 'invalid' }),
    f.add({ lastSeenAt: new Date(age(1)).toISOString(), firstSeenAt: new Date(age(1.5)).toISOString() }),
    f.add({ lastSeenAt: new Date(age(365)).toISOString() }),
    f.add({ lastSeenAt: new Date(age(3)).toISOString() }),
  ];
  f.add({ lastSeenAt: new Date(age(1) + 1).toISOString() });
  f.add({ preferences: { promo: false } });
  f.add({ preferences: {} });
  f.add({ preferences: { promo: true, enabled: false } });
  f.add({ notifPerm: false });
  f.add({ app: 'wim' });
  assert.equal((await f.run(true) as any).ko.ios, allowed.length);
  await Promise.all([f.run(), f.run()]);
  assert.equal(f.sent.length, allowed.length);
  assert.ok(allowed.every(token => f.sent.some(item => item.token === token)));
  for (const token of allowed) {
    assert.equal(f.ttl.get(ANN_KEYS.dev(devKey(token))), 7 * 86400_000);
    assert.ok(!f.kv.has(SIG_KEYS.sent(devKey(token), 'MU', 'earnings_d1', card.date)));
  }
  assert.equal((await f.run(true) as any).ko.ios, 0);
});

test('[4] 기존 기기의 유효한 PRO·검증 체험만 제외, 미확인·만료·다른 기기 기록 포함', async () => {
  const f = fixture();
  const trial = (verified: boolean, expiresAt: number) => {
    const token = f.add();
    f.kv.set(TRIAL_PUSH_KEY(token), JSON.stringify({ token, verified, expiresAt }));
    return token;
  };
  const price = (proUntil: number, mismatch = false) => {
    const token = f.add(), uidHash = paUidHash(randomUUID());
    f.kv.set(PA_KEYS.rec(paDevKey(token)), JSON.stringify({ token: mismatch ? randomUUID() : token, proUntil, uidHash }));
    return { token, uidHash };
  };
  trial(true, now + 1);
  price(now + 1);
  const cached = price(now);
  f.kv.set(PA_KEYS.pro(cached.uidHash), JSON.stringify({ until: now + 1 }));
  const allowed = [f.add(), trial(false, now + 1), trial(true, now), price(now).token, price(now + 1, true).token];
  assert.equal((await f.run(true) as any).ko.ios, allowed.length);
  await f.run();
  assert.equal(f.sent.length, allowed.length);
  assert.ok(allowed.every(token => f.sent.some(item => item.token === token)));
});

test('주간 예약·언어별 완료·다른 종목·다른 발표일은 통과, 같은 기기의 MU 성공만 차단', async () => {
  const f = fixture();
  f.kv.set('push:sent:weekly:2026-12-14:ko', '1');
  f.kv.set('push:lock:weekly:2026-12-14:ko', '1');
  const allowed = [f.add(), f.add(), f.add()];
  f.kv.set(weeklyStockSentKey(devKey(allowed[0]), 'AMD', card.date), '1');
  f.kv.set(weeklyStockSentKey(devKey(allowed[1]), 'MU', '2026-12-16'), '1');
  f.kv.set(weeklyStockSentKey(devKey(f.add({ preferences: { morning: false, promo: true } })), 'MU', card.date), '1');
  assert.equal((await f.run(true) as any).ko.ios, 3);
  await f.run();
  assert.equal(f.sent.length, 3);
  assert.ok(allowed.every(token => f.sent.some(item => item.token === token)));
});

test('[6] 관심 종목과 같은 발표의 D-1은 제외, 다른 종목·날짜는 통과, 신호 기록 불변', async () => {
  const f = fixture();
  f.add({ watchlist: { t: ['AMD', ' mu '] } });
  f.add({ watchlist: { t: ['MU'] }, preferences: { signals: false, promo: true } });
  const signal = (token: string, ticker = 'MU', date = card.date) => SIG_KEYS.sent(devKey(token), ticker, 'earnings_d1', date);
  f.kv.set(signal(f.add()), 'existing');
  const allowed = [f.add({ watchlist: { t: ['AMD'] } }), f.add()];
  f.kv.set(signal(allowed[0], 'AMD'), 'existing');
  f.kv.set(signal(allowed[1], 'MU', '2026-12-16'), 'existing');
  const records = () => [...f.kv].filter(([key]) => key.startsWith('push:sig:'));
  const before = records();
  assert.equal((await f.run(true) as any).ko.ios, allowed.length);
  await f.run();
  assert.equal(f.sent.length, allowed.length);
  assert.ok(allowed.every(token => f.sent.some(item => item.token === token)));
  assert.deepEqual(records(), before);
});

test('[6] 조회와 예약 사이 생긴 D-1 기록·관심 종목도 차단', async () => {
  for (const signal of [true, false]) {
    const f = fixture(), token = f.add();
    const key = ANN_KEYS.token(token);
    const rec = JSON.parse(f.kv.get(key)!);
    f.beforeClaim(() => signal
      ? f.kv.set(SIG_KEYS.sent(devKey(token), 'MU', 'earnings_d1', card.date), '1')
      : f.kv.set(key, JSON.stringify({ ...rec, watchlist: { t: ['MU'] } })));
    await f.run();
    assert.equal(f.sent.length + f.stats.length + f.ttl.size, 0);
  }
});

test('7일 제한과 같은 발표 중복 차단은 별개', async () => {
  const f = fixture(), token = f.add();
  await f.run();
  f.deps.card = async () => ({ ...card, ticker: 'AMD' });
  await f.run();
  assert.equal(f.sent.length, 1);
  f.kv.delete(ANN_KEYS.dev(devKey(token)));
  f.deps.card = async () => card;
  await f.run();
  assert.equal(f.sent.length, 1);
});

test('발송 직전 동의 철회·등록 삭제 차단', async () => {
  const f = fixture(), t = f.add();
  const key = ANN_KEYS.token(t), original = f.kv.get(key)!;
  f.beforeClaim(() => f.kv.set(key, JSON.stringify({ ...JSON.parse(original), preferences: { promo: false } })));
  await f.run();
  f.kv.set(key, original);
  f.beforeClaim(() => f.kv.delete(key));
  await f.run();
  assert.equal(f.sent.length + f.stats.length, 0);
});

test('[6] 전송 실패 기기는 이벤트·7일 공지 기록을 되돌리고 기존 D-1 장부는 비워 둔다(관문 12161019 #2)', async () => {
  const f = fixture(), token = f.add();
  f.deps.send = async () => { throw Error(); };
  await f.run();
  assert.deepEqual(f.stats, [['2026-12-17', 'ko', 0, 1]]);
  const dev = devKey(token);
  for (const k of [SIG_KEYS.sent(dev, card.ticker, 'earnings_d1', card.date), `push:earn:sent:${card.ticker}:${card.date}:dev:${dev}`])
    assert.ok(!f.kv.has(k) && !f.ttl.has(k), k);
  assert.ok(![...f.kv.keys()].some(k => f.kv.get(k) === 'earn'));
});

test('예약 직후 스위치 off 면 기록을 되돌려 다른 캠페인을 막지 않는다(관문 12161019 #2)', async () => {
  const f = fixture(), token = f.add();
  f.beforeClaim(() => {});
  const claim = f.redis.eval;
  let n = 0;
  f.redis.eval = (async (...args: unknown[]) => { const r = await (claim as (...a: unknown[]) => Promise<unknown>)(...args); if (++n === 1) f.kv.delete(EARN_SWITCH); return r; }) as typeof f.redis.eval;
  await f.run();
  assert.equal(f.sent.length, 0);
  const dev = devKey(token);
  assert.ok(!f.kv.has(`push:earn:sent:${card.ticker}:${card.date}:dev:${dev}`));
  assert.ok(![...f.kv.keys()].some(k => f.kv.get(k) === 'earn'));
});

test('[5] 아테네 19시 발송 뒤 관심 종목 추가, 43분 후 신규 D+1은 건너뛴다', async () => {
  const f = fixture(), start = Date.parse('2026-12-16T17:00:00Z');
  const seen = new Date(start - 30 * 3600_000).toISOString();
  const token = f.add({ tz: 'Europe/Athens', firstSeenAt: seen, lastSeenAt: seen });
  f.deps.now = () => start;
  f.deps.card = async () => ({ ...card, hour: 'bmo' });
  await f.run();
  assert.equal(f.sent.length, 1);
  const key = ANN_KEYS.token(token);
  f.kv.set(key, JSON.stringify({ ...JSON.parse(f.kv.get(key)!), watchlist: { t: [card.ticker] } }));
  f.kv.set('newbie-d1-push:on', '1');
  const result = await runNewbieD1(f.deps.redis, false, {
    now: () => start + 43 * 60_000,
    events: async () => [{ ...card, time: '08:00' }],
    send: async item => { f.sent.push(item); return 'ok'; },
  });
  assert.equal(result.skipped.earn_recent, 1);
  assert.equal(f.sent.length, 1);
});

test('현지 전날 19시 · AMC/BMO · 동결·실제 발표 후 제외 · 카드 숫자와 3언어', () => {
  const us = Date.parse('2026-12-17T00:00:00Z');
  const at = eveRelease(card, us)!;
  assert.ok(evening(us, at, 'America/New_York'));
  assert.ok(evening(now, at, 'Asia/Seoul'));
  assert.ok(evening(now, at, 'Asia/Tokyo'));
  assert.ok(!evening(now - 3600_000, at, 'Asia/Seoul'));
  const bmo = eveRelease({ ...card, hour: 'bmo' }, us)!;
  assert.ok(evening(us, bmo, 'America/New_York'));
  assert.ok(!evening(now, bmo, 'Asia/Seoul'));
  assert.equal(eveRelease(card, at), null);
  for (const patch of [{ epsActual: 0 }, { hour: '' }, { pct: NaN }, { date: 'bad' }, { pct: 0 }])
    assert.equal(eveRelease({ ...card, ...patch }, now), null);
  assert.match(earnCopy(card, 'ko', true).title, /^\(광고\) 마이크론 실적 D-1 .*±9\.3%/);
  assert.match(earnCopy(card, 'ko', true).body, /수신거부/);
  assert.match(earnCopy(card, 'ja', false).title, /マイクロン.*±9\.3%/);
  assert.match(earnCopy({ ...card, ticker: 'AMD', pct: 6.7 }, 'en', false).title, /AMD earnings tomorrow.*±6\.7%/);
});

test('탭 유효 시간·실제 관문과 체험만 한 번', () => {
  const a = earnAttribution();
  assert.ok(!a.take('hard_gate_all', 'open', now));
  a.tap(now);
  assert.ok(!a.take('settings', 'open', now));
  assert.ok(a.take('hard_gate_all', 'open', now));
  assert.ok(!a.take('hard_gate_all', 'open', now));
  assert.ok(!a.take('hard_gate', 'hg_trial_start', now));
  assert.ok(a.take('hard_gate_all', 'hg_trial_start', now));
  assert.ok(!a.take('hard_gate_all', 'hg_trial_start', now));
  a.tap(now);
  assert.ok(!a.take('hard_gate_all', 'open', now + 31 * 60_000));
});

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('관리자 인증 · dry 시각 모의 · 실발송에 at 금지', async t => {
  const f = fixture();
  f.add({ lastSeenAt: undefined });
  f.add({ locale: 'en', platform: 'android' });
  f.kv.delete(EARN_SWITCH);
  stub('@upstash/redis', { Redis: { fromEnv: () => f.redis } });
  stub('../src/lib/push/sendSignal', { sendSignalPushes: async () => assert.fail() });
  stub('../src/services/weeklyPreviewStocks', { readWeeklyStocks: async () => [card] });
  stub('../src/services/redisClient', {});
  const { GET } = require('../src/app/api/cron/earnings-eve-push/route');
  const url = 'https://local.test/api/cron/earnings-eve-push';
  const prev = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await GET(new Request(url + '?dry=1'))).status, 401);
    const secret = randomUUID();
    process.env.CRON_SECRET = secret;
    assert.equal((await GET(new Request(url + '?dry=1'))).status, 401);
    const headers = { authorization: 'Bearer ' + secret };
    const at = new Date(now).toISOString();
    assert.equal((await GET(new Request(url + '?at=' + at, { headers }))).status, 400);
    const r = await GET(new Request(url + '?dry=1&at=' + at, { headers }));
    assert.equal(r.status, 200);
    const seoul = await r.json();
    assert.equal(seoul.ko.ios, 1);
    assert.equal(seoul.en.android, 0);
    const us = await GET(new Request(url + '?dry=1&at=2026-12-17T00:00:00Z', { headers }));
    assert.equal(us.status, 200);
    const ny = await us.json();
    assert.equal(ny.en.android, 1);
    assert.equal(ny.ko.ios, 0);
    // 실제 시각보다 10분 뒤 미리보기여도 첫 묶음부터 time_up이 되지 않는다.
    t.mock.method(Date, 'now', () => now - 600_000);
    t.mock.method(require('../src/lib/push/runNewbieD1'), 'loadEvents', async () =>
      [{ ticker: 'MU', date: '2026-12-18', time: '08:00', pct: 4.2 }]);
    f.add({ firstSeenAt: new Date(age(2)).toISOString(), tz: 'Asia/Seoul', watchlist: { t: ['MU'] } });
    const future = await (await GET(new Request(url + '?dry=1&at=' + at, { headers }))).json();
    assert.equal(future.newbieD2.skipped.time_up, undefined);
    assert.equal(future.newbieD2.wouldSend, 1);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  }
});

test('기존 관문 열림·체험 출처를 보존하고 push_earn 한 줄과 tap을 기록', async t => {
  const cache = new Map<string, unknown>();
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
    earnSession.tap(Date.now());
    trackFunnel('push_open', { src: 'push_earn', locale: 'ko' });
    trackFunnel('open', { src: 'hard_gate_all' });
    trackFunnel('hg_trial_start', { src: 'hard_gate_all' });
    for (let i = 0; i < 50 && urls.length < 3; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(urls.length, 3);
    for (const url of urls) {
      await POST(new server.NextRequest(new URL(url, 'https://local.test')));
      await Promise.all(pending.splice(0));
    }
    const day = require('../src/lib/app/funnelSchema').etDay();
    assert.equal(cache.get('fx:open:hard_gate_all:ios:' + day), 1);
    assert.equal(cache.get('fx:hg_trial_start:hard_gate_all:ios:' + day), 1);
    assert.deepEqual(saved, [['push:stats:earn:' + day, 'ko', { sent: 0, fail: 0, tap: 1 }]]);
    cache.set('push:stats:earn:' + day + ':ko', { sent: 3, fail: 2, tap: 1 });
    const { earnPushRow } = require('../scripts/mkt-funnel.js');
    const line = await earnPushRow('fx', [day], (keys: string[]) => keys.map(k => cache.get(k)), { n: 0 });
    assert.match(line, /발송 3 · 실패 2 · 탭 1 → 관문 열림 1 → 체험 시작 1/);
  } finally {
    if (prev === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prev;
  }
});

test('[5] 서울 일요일 19시 월요일 장전 실적 발송, 67분 후 주간 미리보기는 건너뛴다', async t => {
  const f = fixture(), start = Date.parse('2026-12-20T10:00:00Z');
  const token = f.add({ tz: 'Asia/Seoul' });
  const monday = { ...card, date: '2026-12-21', hour: 'bmo' };
  f.deps.now = () => start;
  f.deps.card = async () => monday;
  await f.run();
  assert.equal(f.sent.length, 1);
  t.mock.method(Date, 'now', () => start + 67 * 60_000);
  stub('@upstash/redis', { Redis: { fromEnv: () => ({
    mget: async (...keys: string[]) => keys.map(key => f.kv.get(key) ?? null),
  }) } });
  stub('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  stub('../src/services/weeklyPreviewStocks', { readWeeklyStocks: async () => [monday, { ...monday, ticker: 'AMD' }] });
  stub('../src/lib/push/send', { planPush: async () => ({ targets: { ios: { ko: [token] }, android: { ko: [] } } }) });
  stub('../src/lib/push/sendSignal', { sendSignalPushes: f.deps.send });
  const { GET } = require('../src/app/api/cron/weekly-preview-push/route');
  const response = await GET(new Request('https://local.test/api/cron/weekly-preview-push?locale=ko'));
  assert.equal((await response.json()).reason, 'no-targets');
  assert.equal(f.sent.length, 1);
});
