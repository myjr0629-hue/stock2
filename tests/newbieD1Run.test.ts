import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import type { Redis } from '@upstash/redis';
import { FLASH_KEYS } from '../src/lib/signals/earningsFlash';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import { runNewbieD1 } from '../src/lib/push/runNewbieD1';
import { ANN_KEYS } from '../src/lib/push/announce';
import type { SignalPushItem, SendOutcome } from '../src/lib/push/sendSignal';
import { TRIAL_PUSH_OWNER_KEY } from '../src/lib/push/trialVerify';

// ts-node의 CommonJS 변환과 별개로 기존 ESM 모의 모듈을 로드한다.
const loadModule = new Function('url', 'return import(url)');
const luaModule = loadModule(pathToFileURL(require.resolve('./_giftLuaMock.mjs')).href);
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
    const exec = queue.then(async () => (await luaModule).runLua(script, keys, args, (op: string, k: string, ...args: string[]) => {
      if (op === 'GET') return kv.get(k) ?? false;
      if (op === 'EXISTS') return Number(kv.has(k));
      assert.ok(!readOnly);
      assert.ok(k.startsWith("push:sig:why:") || k.startsWith("push:sig:cap:") || k === counter || k.startsWith('push:newbie:d1:sent:'));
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

test('[5] 실적 7일 기록이 있으면 신규 기본·확장 모두 건너뛰고 만료 뒤 허용', async () => {
  for (const wide of [false, true]) {
    const f = fixture();
    if (wide) f.kv.set('newbie-d1-wide:on', '1');
    const gap = ANN_KEYS.dev(devKey(f.tokens[0]));
    f.kv.set(gap, 'earn');
    for (const dry of [true, false]) assert.equal((await f.run(dry)).skipped.earn_recent, 1);
    assert.equal(f.sent.length + f.ttl.size, 0);
    assert.equal(f.kv.get(gap), 'earn');
    f.kv.delete(gap);
    assert.equal((await f.run()).wouldSend, 1);
  }
});

test('성공·일시 실패·응답 유실·죽은 기기 모두 한 번 시도하고 서버 통계를 남긴다', async () => {
  for (const outcome of ['ok', 'fail', 'dead', 'lost'] as const) {
    const f = fixture();
    f.redis.get = async key => (key === 'newbie-d1-push:on' ? 1 : null) as never; // Upstash deserializes "1".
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
  f.redis.get = async key => (key === 'newbie-d1-push:on' ? 1 : null) as never;
  (f.redis as any).multi = () => ({ hincrby() { return this; }, expire() { return this; }, async exec() { throw Error('stats down'); } });
  const r = await f.run();
  assert.equal(r.wouldSend, 1);
  assert.equal(r.skipped.stats_write_failed, 1);
  assert.equal(f.sent.length, 1);
});

test('확장 순위는 기기별로 선택하고 한 건만 예약·전송한다', async () => {
  const f = fixture(4);
  const wide = 'newbie-d1-wide:on';
  f.kv.set(wide, '1');
  f.register({ watchlist: { t: ['DD', 'MU'] } }, f.tokens[0]);
  f.register({ watchlist: { t: ['DD'] } }, f.tokens[1]);
  f.register({ watchlist: { t: ['QQQ'] } }, f.tokens[2]);
  f.register({ watchlist: undefined }, f.tokens[3]);
  const deps = {
    ...f.deps,
    events: async () => [{ ticker: 'DD', date: '2026-12-11', dateStatus: 'confirmed' as const, time: '08:00', pct: null }, ...await f.deps.events()],
    wideData: () => ({
      stock: async () => ({ ticker: 'QQQ', body: '전 거래일 종가 대비 +1.2%' }),
      closing: async () => ({ date: '2026-12-09', lines: {
        ko: { line: '저장된 리포트 첫 문장', reason: 'ok' },
        en: { line: null, reason: 'no-text' }, ja: { line: null, reason: 'no-text' },
      } }),
    }),
  };
  f.tokens.reverse();
  const run = (dry = false) => runNewbieD1(f.redis as unknown as Redis, dry, deps);
  assert.equal((await run(true)).wouldSend, 4);
  assert.equal(f.sent.length, 0);
  assert.equal((await run()).wouldSend, 4);
  assert.deepEqual(f.sent.map(item => item.data.src), [undefined, 'push_newbie_d1_d1r2', 'push_newbie_d1_d1r3', 'push_newbie_d1_d1r4']);
  assert.deepEqual(f.stats, { sent: 4, sent_d1r1: 1, sent_d1r2: 1, sent_d1r3: 1, sent_d1r4: 1 });
  assert.equal((await run()).skipped.already_sent, 4);
});

test('확장 꺼짐·미설정·읽기 실패는 모두 기존 결과·페이로드·통계와 바이트 동일', async () => {
  const id = devKey('device-0');
  const expected = JSON.stringify([
    { on: true, candidates: 1, wouldSend: 1, skipped: {}, preview: [] },
    [{ id, token: 'device-0', platform: 'ios', title: 'MU 실적 발표 예정',
      body: '2026-12-14 발표 예정 · 옵션 예상 변동폭 ±3.5%',
      data: { type: 'newbie_d1', t: 'MU', path: '/app-view/flow?t=MU&from=sig' },
      thread: 'sig-MU', quiet: false }],
    { sent: 1 },
  ]);
  for (const mode of ['0', 'missing', 'error']) {
    const f = fixture(), get = f.redis.get;
    f.redis.get = async k => {
      if (k !== 'newbie-d1-wide:on') return get(k);
      if (mode === 'error') throw Error();
      return mode === '0' ? '0' : null;
    };
    const result = await runNewbieD1(f.redis as unknown as Redis, false, { ...f.deps,
      wideData: () => { assert.fail('확장 데이터 조회'); },
    });
    assert.equal(JSON.stringify([result, f.sent, f.stats]), expected);
  }
});

test('확장 60건 상한·동시 예약·스위치 해제·마감 수신 거부·자료 누락', async () => {
  const f = fixture(12);
  f.kv.set('newbie-d1-wide:on', '1');
  assert.equal((await f.run(true)).wouldSend, 10);
  f.kv.set(counter, '58');
  await Promise.all([f.run(), f.run()]);
  assert.equal(f.sent.length, 2);
  assert.equal(f.kv.get(counter), '60');
  const g = fixture();
  g.kv.set('newbie-d1-wide:on', '1');
  const claim = g.redis.eval;
  g.redis.eval = (...args) => { g.kv.delete('newbie-d1-wide:on'); return claim(...args); };
  assert.equal((await g.run()).skipped.wide_off, 1);
  assert.equal(g.sent.length, 0);
  g.kv.set('newbie-d1-wide:on', '1');
  g.register({ watchlist: undefined, preferences: { closing: false } });
  assert.equal((await g.run()).skipped.muted, 1);

  const h = fixture(2);
  h.kv.set('newbie-d1-wide:on', '1');
  h.register({ watchlist: undefined }, h.tokens[1]);
  const result = await runNewbieD1(h.redis as unknown as Redis, false, { ...h.deps, events: async () => [],
    wideData: () => ({ stock: async () => null, closing: async () => null }),
  });
  assert.equal(result.skipped.no_data, 2);
  assert.equal(h.ttl.size, 0);
  assert.deepEqual(h.sent, []);
});

test('앞 묶음의 4순위 100대가 뒤 묶음의 1순위를 밀어내지 않는다', async () => {
  for (const wide of [false, true]) {
    const f = fixture(102);
    for (const token of f.tokens.slice(0, 100)) f.register({ watchlist: undefined }, token);
    if (wide) f.kv.set('newbie-d1-wide:on', '1');
    const line = { line: '저장된 리포트 첫 문장', reason: 'ok' };
    const deps = { ...f.deps, wideData: () => ({
      stock: async () => null,
      closing: async () => ({ date: '2026-12-09', lines: { ko: line, en: line, ja: line } }),
    }) };
    // 회차·하루 상한 모두 뒤 1순위보다 앞선 4순위로 소진될 수 있는 입력.
    f.kv.set(counter, '28');
    const plan = await runNewbieD1(f.redis as unknown as Redis, true, deps);
    assert.deepEqual(plan.preview.slice(0, 2).map(p => p.ticker), ['MU', 'MU']);
    await runNewbieD1(f.redis as unknown as Redis, false, deps);
    assert.deepEqual(f.sent.filter(i => !i.data.src).map(i => i.token), f.tokens.slice(100));
    assert.equal(f.sent.length, wide ? 10 : 2);
  }
});

const whyText = {
  ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.',
  en: 'Shares rose after quarterly sales beat Wall Street estimates.',
  ja: '四半期売上高が市場予想を上回り、株価が上昇しました。',
};
test('D+1 확장은 내 종목의 유효한 이유를 실적보다 먼저 고르고 Command로 연다', async () => {
  const { newbieTap } = await import('../src/lib/app/signalTap');
  for (const locale of ['ko', 'en', 'ja'] as const) {
    const f = fixture();
    f.register({ locale });
    f.kv.set('newbie-d1-wide:on', '1');
    const deps = { ...f.deps, moves: async () => ({
      MU: { ticker: 'MU', session: 'reg' as const, date: day, at: now, until: now + 60_000,
        change: 2, text: whyText, cause: 'company' as const, sources: [{ title: "Micron shares rose after quarterly sales beat estimates.", source: 'News', publishedAt: new Date(now).toISOString() }] },
    }) };
    const run = (dry = false) => runNewbieD1(f.redis as unknown as Redis, dry, deps);
    await run(true);
    assert.equal(f.sent.length + f.ttl.size, 0);
    await run();
    assert.equal(f.sent[0]?.body, '✦ ' + whyText[locale]);
    assert.equal(newbieTap(f.sent[0].data, locale)?.target, '/' + locale + '/app-view/cmd?t=MU');
    assert.equal(f.kv.get(SIG_KEYS.whyDay(day, devKey(f.tokens[0]))), '1');
    assert.equal(f.kv.get(SIG_KEYS.whyLocal(day, devKey(f.tokens[0]))), '1');
  }
});

test('신규 이유도 기존 현지·ET 하루 표식과 예약 직전 만료를 지킨다', async () => {
  for (const block of ['local', 'et', 'expired']) {
    const f = fixture();
    f.kv.set('newbie-d1-wide:on', '1');
    const dev = devKey(f.tokens[0]);
    if (block === 'local') f.kv.set(SIG_KEYS.whyLocal(day, dev), '1');
    if (block === 'et') f.kv.set(SIG_KEYS.whyDay(day, dev), '1');
    let clock = now;
    const result = await runNewbieD1(f.redis as unknown as Redis, false, {
      ...f.deps, now: () => clock, moves: async () => {
        if (block === 'expired') clock += 60_000;
        return { MU: { ticker: 'MU', session: 'reg', date: day, at: now, until: now + 60_000,
          change: 2, text: whyText, cause: 'company', sources: [{ title: 'Micron shares rose after quarterly sales beat estimates.', source: 'News', publishedAt: new Date(now).toISOString() }] } };
      },
    });
    assert.equal(result.skipped[block === 'expired' ? 'no_data' : 'why_cap'], 1);
    assert.equal(f.sent.length + f.ttl.size, 0);
  }
});

test('담은 종목이 없는 신규는 장마감 리포트 대신 오늘 크게 움직인 종목의 이유를 받는다', async () => {
  const { newbieTap } = await import('../src/lib/app/signalTap');
  const line = { line: '저장된 리포트 첫 문장', reason: 'ok' };
  const move = { ticker: 'MU', session: 'reg' as const, date: day, at: now, until: now + 60_000,
    change: 5, text: whyText, cause: 'company' as const, sources: [{ title: 'Micron shares rose after quarterly sales beat estimates.', source: 'News', publishedAt: new Date(now).toISOString() }] };
  const go = async (patch: object, board: (() => Promise<string[]>) | undefined, moves = { MU: move } as Record<string, typeof move>) => {
    const f = fixture();
    f.register(patch);
    f.kv.set('newbie-d1-wide:on', '1');
    await runNewbieD1(f.redis as unknown as Redis, false, { ...f.deps, events: async () => [], board,
      moves: async tickers => Object.fromEntries(Object.entries(moves).filter(([t]) => tickers.includes(t))),
      wideData: () => ({ stock: async () => null, closing: async () => ({ date: '2026-12-09', lines: { ko: line, en: line, ja: line } }) }) });
    return f;
  };
  for (const locale of ['ko', 'en', 'ja'] as const) {
    const f = await go({ watchlist: undefined, locale }, async () => ['MU']);
    assert.equal(f.sent[0].body, '✦ ' + whyText[locale]);
    assert.equal(newbieTap(f.sent[0].data, locale)?.target, `/${locale}/app-view/cmd?t=MU`);
    assert.deepEqual(f.stats, { sent: 1, sent_d1r3: 1, sent_board: 1 });
    assert.equal(f.kv.get(SIG_KEYS.whyDay(day, devKey(f.tokens[0]))), '1');
  }
  // 이유 판이 비었거나 꺼졌거나 이유가 확인되지 않으면 지금처럼 리포트. 담은 종목이 있는 사람은 남의 종목으로 바꾸지 않는다.
  for (const f of [
    await go({ watchlist: undefined }, async () => []), await go({ watchlist: undefined }, undefined),
    await go({ watchlist: undefined }, async () => ['MU'], {}), await go({ watchlist: { t: ['DD'] } }, async () => ['MU']),
  ]) {
    assert.equal(f.sent[0].data.src, 'push_newbie_d1_d1r4');
    assert.equal(f.stats.sent_board, undefined);
  }
});
