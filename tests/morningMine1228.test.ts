import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import Module from 'node:module';
import { EventEmitter } from 'node:events';
import { devKey } from '../src/lib/signals/plan';
import { morningTap, reportPushPath } from '../src/lib/app/reportLink';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { PUSH_LINE_MAX } from '../src/lib/push/aiLine';
import { MORNING_MINE_SWITCH, MORNING_POP_SWITCH, prepareMorningMine } from '../src/lib/push/morningMine';
import { applyConfirmedEarnings, type OverlayRow } from '../src/lib/earningsConfirmed';
import { impliedRowKey } from '../src/lib/earnings/earningsImplied';
import { FakeStore } from './_signalsFixtures';

const day = '2026-12-28', previous = '2026-12-24', next = '2026-12-29';
let now = Date.parse(day + 'T13:10:00Z');
Date.now = () => now;
const store = new FakeStore();
const values = new Map<string, any>();
const quotes = new Map<string, any>();
let events: OverlayRow[], pack: any, frozen: Map<string, any>;
let reads: string[][], failure: string, after: Promise<void>[];
const messages = new Map<string, any[]>();
const add = (id: string, t = ['AMD'], extra = {}) => store.addDevice(id, { watchlist: { t }, ...extra });
const quote = (price = 102, at = now - 60_000, base = previous) => ({
  at: now, rt: { last_price: price, last_time: new Date(at).toISOString(), eod_close_date: base, eod_close_price: 100, source: 'delayed_sip' },
});
const record = (token: string, t = ['AMD'], locale: 'ko' | 'ja' | 'en' = 'ko') =>
  ({ token, platform: 'ios' as const, locale, data: { watchlist: { t } } });
const plan = (t: string[], date = day) => prepareMorningMine([record('fixture', t)], date, 'all');
const pick = async (t: string[], date = day) => (await plan(t, date)).selected.get('fixture')?.example;

function mock(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as Module;
}
mock('../src/lib/earningsConfirmed', {
  applyConfirmedEarnings: (_: unknown, today: string, opts?: Parameters<typeof applyConfirmedEarnings>[2]) =>
    opts ? applyConfirmedEarnings([], today, opts) : applyConfirmedEarnings(
      [{ ticker: 'EST', date: today, hour: 'bmo', dateStatus: 'est' }],
      today, { confirmed: events as any, pending: [] }),
});
mock('../src/lib/earningsCalendarOnly', {
  ...require('../src/lib/earningsCalendarOnly'),
  CALENDAR_ONLY_EARNINGS: [{ ticker: 'EXTRA', date: day, hour: 'amc' }],
});
mock('../src/services/earningsImpliedService', { readImpliedPack: async () => pack });
mock('../src/services/frozenExpectedService', { readFrozenExpected: async (_: unknown, t: number, opts: any) => {
  assert.equal(opts.persist, false);
  assert.ok(t <= now);
  return frozen;
} });
mock('../src/services/intrinioClient', { SNAP_LAST_GOOD_PREFIX: 'quote:' });
mock('../src/services/redisClient', {
  getFromCache: async (k: string) => {
    if (k === MORNING_MINE_SWITCH && failure === 'mode') throw Error();
    if (k === MORNING_MINE_SWITCH && failure === 'slow_mode') return new Promise(() => {});
    return values.get(k);
  },
  setInCache: async (k: string, v: any) => { values.set(k, v); },
  mgetFromCacheStrict: async (keys: string[]) => {
    reads.push(keys);
    if (failure === 'down') throw Error();
    if (failure === 'short') return [];
    if (failure === 'hang') return new Promise(() => {});
    if (failure === 'late') now += 2001;
    return keys.map(k => quotes.get(k.slice('quote:'.length)) ?? null);
  },
});
mock('@upstash/redis', { Redis: { fromEnv: () => ({
  smembers: (k: string) => store.smembers(k),
  mget: (...keys: string[]) => store.mget(keys),
  del: (k: string) => store.del([k]),
  srem: (k: string, ...ids: string[]) => store.srem(k, ids),
}) } });
mock('next/server', { NextResponse: Response, after: (fn: () => Promise<void>) => after.push(fn()) });
function save(id: string, item: any) {
  messages.set(id, [...(messages.get(id) ?? []), item]);
}
function sendEach(items: any[]) {
  const responses = items.map(({ token, data, notification }) => {
    save(token, { data, notification });
    return token === 'a:gone' ? { success: false, error: { code: 'not-registered' } } : { success: true };
  });
  return { responses, successCount: responses.filter(r => r.success).length };
}
mock('firebase-admin', { apps: [{}], messaging: () => ({
  sendEach, sendEachForMulticast: (m: any) => sendEach(m.tokens.map((token: string) => ({ token, ...m }))),
}) });
const http = { connect: () => ({ close() {}, request(h: any) {
  const id = h[':path'].split('/').pop();
  const req = new EventEmitter();
  return Object.assign(req, { setEncoding() {}, write(raw: string) {
    const { aps, ...data } = JSON.parse(raw);
    save(id, { data, notification: aps.alert });
  }, end() {
    const retry = id === 'retry' && messages.get(id)?.length === 1;
    req.emit('response', { ':status': retry ? 400 : id === 'gone' ? 410 : 200 });
    if (retry) req.emit('data', 'BadDeviceToken');
    req.emit('end');
  } });
} }) };
const load = (Module as any)._load;
(Module as any)._load = function(id: string, ...args: any[]) {
  if (id === 'server-only') return {};
  if (id === 'node:http2') return http;
  if (id === 'node:crypto') return { ...load.call(this, id, ...args), createSign: () => ({ update() {}, sign: () => Buffer.alloc(0) }) };
  return load.call(this, id, ...args);
};
const { sendPushByType, PUSH_CONTENT } = require('../src/lib/push/send');
const { GET } = require('../src/app/api/cron/push/route');
const { POST } = require('../src/app/api/funnel-hit/route');
(Module as any)._load = load;
for (const name of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_KEY_P8']) process.env[name] = 'mock';
process.env.VERCEL_ENV = 'preview';
const send = (morningDeadline?: number) => sendPushByType('morning', { reportDate: day, bodies: { ko: 'AI' }, morningDeadline });
const first = (id: string) => messages.get(id)![0];
beforeEach(() => {
  now = Date.parse(day + 'T13:10:00Z');
  events = []; pack = null; frozen = new Map(); failure = ''; reads = []; after = [];
  store.sets.clear(); store.m.clear(); store.writes.length = 0;
  values.clear(); messages.clear(); quotes.clear();
  values.set(MORNING_MINE_SWITCH, 'all');
  quotes.set('AMD', quote());
});

test('확정 일정만 오늘 장전 → 장후 → 다음 거래일 → 절대 등락 순, 오늘 미상·미확정 제외', async () => {
  events = [
    { ticker: 'AM', date: day, hour: 'bmo' }, { ticker: 'PM', date: day, hour: 'amc' },
    { ticker: 'UNKN', date: day, hour: '' }, { ticker: 'NEXT', date: next, hour: '' },
    { ticker: 'LATER', date: '2026-12-30', hour: 'bmo' },
  ];
  assert.equal((await pick(['AMD', 'NEXT', 'PM', 'AM']))?.ticker, 'AM');
  assert.equal((await pick(['AMD', 'NEXT', 'PM']))?.ticker, 'PM');
  assert.equal((await pick(['AMD', 'NEXT']))?.body, '다음 거래일');
  assert.equal(reads.length, 0);
  assert.equal((await pick(['EST', 'UNKN', 'LATER', 'AMD']))?.ticker, 'AMD');
  assert.equal(await pick(['EST', 'UNKN', 'LATER']), undefined);
});

test('앱 캘린더 추가 공지도 확정한 날짜·시각으로만 사용', async () => {
  assert.equal((await pick(['EXTRA']))?.body, '오늘 장 마감 후');
  assert.equal(reads.length, 0);
});

test('첫 만기·묶음 나이·관측 거래일 검사, 장전은 고정값만 사용하고 폭이 없으면 일정만', async () => {
  events = [{ ticker: 'PM', date: day, hour: 'amc' }, { ticker: 'AM', date: day, hour: 'bmo' }];
  const key = impliedRowKey('PM', day);
  const cell = { p: 4, b: 'eod', s: previous, e: next, f: next };
  pack = { at: now, day, v: 1, cells: { [key]: cell } };
  assert.match((await pick(['PM']))!.body, /±4\.0%/);
  for (const bad of [{ s: '2026-12-23' }, { f: day }, { p: NaN }, { e: day, f: day }]) {
    pack.cells[key] = { ...cell, ...bad };
    assert.equal((await pick(['PM']))!.body, '오늘 장 마감 후');
  }
  pack.cells[key] = cell;
  for (const at of [now + 1, now - 3600_001]) {
    pack.at = at;
    assert.equal((await pick(['PM']))!.body, '오늘 장 마감 후');
  }
  pack = null;
  const fixed = { capturedAt: now - 86400_000 * 4, pct: 3.2, session: previous };
  frozen.set(impliedRowKey('AM', day), fixed);
  assert.match((await pick(['AM']))!.body, /±3\.2%/);
  fixed.session = '2026-12-23';
  assert.equal((await pick(['AM']))!.body, '오늘 장 시작 전');
});

test('1.5% 포함, 표시 반올림 전 문턱과 절대값 순위, 시세 한 번만 읽기', async () => {
  quotes.set('UP', quote(101.5)); quotes.set('DOWN', quote(98.5)); quotes.set('LOW', quote(101.4999));
  assert.match((await pick(['UP']))!.body, /\+1\.5%/);
  assert.match((await pick(['DOWN']))!.body, /-1\.5%/);
  assert.equal((await plan(['LOW'])).summary.skipped.below_threshold, 1);
  quotes.set('DOWN', quote(97.99));
  reads = [];
  const r = await prepareMorningMine([record('a', ['amd', 'DOWN', 'AMD']), record('b', ['AMD'])], day, 'all');
  assert.equal(r.selected.get('a')!.example.ticker, 'DOWN');
  assert.deepEqual(reads, [['quote:AMD', 'quote:DOWN']]);
});

test('45분 포함, 미래·시각 누락·호가·공정가·직전 종가 미확인 제외', async () => {
  quotes.set('AMD', quote(104, now - 45 * 60_000));
  assert.ok(await pick(['AMD']));
  for (const invalid of [
    quote(104, now - 45 * 60_000 - 1), quote(104, now + 1), quote(104, now, '2026-12-23'),
    quote(104, now, '2026-12-27'), { ...quote(), at: now + 1 }, { ...quote(), at: now - 3600_000 },
    ...[{ eod_close_date: '' }, { eod_close_price: 0 }, { last_time: day + 'T08:05:00' },
      { source: 'equities_edge' }, { source: 'quote_mid' }, { source: undefined }, { security: { ticker: 'XYZ' } },
      { last_time: undefined }, { last_price: Infinity }, { last_price: null, ask_price: 104 }]
      .map(fields => ({ ...quote(), rt: { ...quote().rt, ...fields } })),
  ]) {
    quotes.set('AMD', invalid);
    assert.equal(await pick(['AMD']), undefined);
  }
});

test('뉴욕 04:00 경계와 DST, 휴장·주말·정규장·날짜 불일치, 조기 폐장 뒤 종가와 다음 거래일', async () => {
  for (const date of ['2026-12-25', '2026-12-26', '2026-12-27']) {
    now = Date.parse(date + 'T13:10Z');
    assert.equal((await plan(['AMD'], date)).summary.skipped.outside_pre, 1);
  }
  now = Date.parse(previous + 'T18:00Z');
  assert.equal(await pick(['AMD'], previous), undefined);
  now = Date.parse(previous + 'T13:10Z');
  assert.equal(await pick(['AMD'], day), undefined);
  events = [{ ticker: 'AM', date: day, hour: 'bmo' }];
  assert.equal((await pick(['AM'], previous))?.body, '다음 거래일');
  assert.equal(reads.length, 0);
  for (const [d, hour, base] of [[day, '09', previous], ['2026-07-06', '08', '2026-07-02']]) {
    const open = Date.parse(d + 'T' + hour + ':00Z');
    now = open + 60_000;
    quotes.set('AMD', quote(105, open - 1, base));
    assert.equal(await pick(['AMD'], d), undefined);
    quotes.set('AMD', quote(105, open, base));
    assert.ok(await pick(['AMD'], d));
    now = open + 330 * 60_000;
    assert.equal(await pick(['AMD'], d), undefined);
  }
});

test('세 언어 티커·프리마켓·부호·길이, 모든 실적 일정과 폭 유무', async () => {
  const locs = ['ko', 'en', 'ja'] as const;
  const labels = ['프리마켓', 'premarket', 'プレマーケット'];
  const t = 'ABCDEFGHIJ';
  quotes.set(t, quote(97));
  events = [{ ticker: 'AM', date: day, hour: 'bmo' }, { ticker: 'PM', date: day, hour: 'amc' }, { ticker: 'NEXT', date: next, hour: '' }];
  const cell = { p: 4.2, b: 'eod', s: previous, e: '2026-12-31', f: '2026-12-31' };
  for (const withWidth of [false, true]) {
    if (withWidth) {
      pack = { at: now, day, v: 1, cells: Object.fromEntries(events.map(e => [impliedRowKey(e.ticker, e.date), cell])) };
      frozen.set(impliedRowKey('AM', day), { capturedAt: now - 1, pct: 4.2, session: previous });
    }
    for (const ticker of [t, 'AM', 'PM', 'NEXT']) {
      const result = await prepareMorningMine(locs.map(l => record(l, [ticker], l)), day, 'all');
      locs.forEach((l, i) => {
        const { title, body } = result.selected.get(l)!.example;
        assert.ok(title.includes(ticker) && title.length <= 28 && body.length <= PUSH_LINE_MAX[l]);
        assert.doesNotMatch(title + body, /\p{Extended_Pictographic}/u);
        if (ticker === t) {
          assert.ok(title.includes(labels[i]));
          assert.match(body, /-3\.0%/);
        } else assert.equal(body.includes('±4.2%'), withWidth);
      });
    }
  }
});

test('기본·off·오류·알 수 없는 모드와 늦은 회차는 개인화 조회 없이 기존 본문', async () => {
  add('a:one');
  for (const mode of [undefined, 'off', true, 'bad', 'all']) {
    values.set(MORNING_MINE_SWITCH, mode);
    if (mode === 'all') failure = 'mode';
    await send();
  }
  failure = 'slow_mode';
  await send(now + 20);
  failure = '';
  await send(now - 1);
  assert.equal(reads.length, 0);
  assert.equal(messages.get('a:one')!.length, 7);
  for (const m of messages.get('a:one')!) {
    assert.deepEqual(m.notification, { title: PUSH_CONTENT.morning.ko.title, body: 'AI' });
    assert.equal(m.data.src, undefined);
    assert.equal(m.data.path, reportPushPath('morning', 'ko'));
  }
});

test('half는 가능한 기기만 고정 배정하고 마감 배정 양쪽 모두에서 두 군이 나온다', async () => {
  values.set(MORNING_MINE_SWITCH, 'half');
  const ids = Array.from({ length: 128 }, (_, i) => 'a:' + i);
  for (const id of ids) add(id);
  add('a:empty', []); add('a:miss', ['MISS']); add('a:other', ['AMD'], { app: 'wim' });
  const groups = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const { stats } = await send();
    const s = stats.morningMine;
    assert.deepEqual(s.skipped, { no_watchlist: 2, no_quote: 1 });
    assert.equal(s.mine.targets + s.control.targets, ids.length);
    assert.equal(s.mine.sent, s.mine.targets);
    assert.equal(s.control.sent, s.control.targets);
    for (const id of ids) {
      const { data, notification } = messages.get(id)![i];
      assert.equal(data.src, first(id).data.src);
      groups.add((parseInt(devKey(id)[0], 16) < 8 ? 'why' : 'control') + data.src);
      if (data.src === 'push_morning_control') {
        assert.equal(notification.body, 'AI');
        assert.equal(data.t, undefined);
        assert.equal(data.path, reportPushPath('morning', 'ko'));
      } else {
        assert.equal(data.src, 'push_morning_mine');
        assert.equal(data.t, 'AMD');
      }
    }
    for (const id of ['a:empty', 'a:miss', 'a:other']) assert.equal(first(id).data.src, undefined);
    now += 60_000;
  }
  assert.equal(groups.size, 4);
  now = Date.parse(next + 'T13:10:00Z');
  events = [{ ticker: 'AMD', date: next, hour: 'amc' }];
  await sendPushByType('morning', { reportDate: next });
  for (const id of ids) assert.equal(messages.get(id)![2].data.src, first(id).data.src);
  assert.equal(store.writes.length, 0);
});

test('all은 iOS 재시도와 Android 성공만 집계, 알림 끔 제외 및 죽은 기기 정리', async () => {
  for (const id of ['retry', 'gone', 'a:gone', 'a:ok']) add(id, ['AMD'], { locale: 'ja' });
  add('off', ['AMD'], { preferences: { enabled: false } });
  add('a:off', ['AMD'], { preferences: { morning: false } });
  const { stats, sent, pruned } = await send();
  assert.equal(messages.size, 4);
  assert.equal(sent, 2);
  assert.equal(stats.optedOut, 2);
  assert.equal(pruned, 2);
  for (const id of ['gone', 'a:gone']) assert.ok(!store.m.has('push:tokens:' + id));
  assert.deepEqual(stats.morningMine.mine, { targets: 4, sent: 2 });
  assert.deepEqual(stats.morningMine.control, { targets: 0, sent: 0 });
  assert.deepEqual(messages.get('retry')![1], first('retry'));
  assert.deepEqual(first('a:ok'), first('retry'));
  assert.deepEqual(first('retry').data, { type: 'morning', locale: 'ja', t: 'AMD', src: 'push_morning_mine',
    path: '/ja/app-view/cmd?t=AMD', url: '/ja/ticker?ticker=AMD' });
});

test('묶음 실패·불완전 응답·시간 초과는 실적 후보도 포함해 전원 원래 문장', async () => {
  events = [{ ticker: 'AM', date: day, hour: 'bmo' }];
  add('i', ['AM']); add('a:one');
  for (failure of ['down', 'short', 'late', 'hang']) {
    messages.clear();
    const { stats, sent } = await send(failure === 'hang' ? now + 25 : undefined);
    assert.equal(sent, 2);
    const s = stats.morningMine;
    const reason = failure === 'late' || failure === 'hang' ? 'timeout' : 'unavailable';
    assert.deepEqual(s.skipped, { [reason]: 2 }, failure);
    assert.equal(s.mine.targets + s.control.targets, 0);
    for (const id of ['i', 'a:one']) {
      assert.equal(first(id).data.src, undefined);
      assert.equal(first(id).notification.body, 'AI');
    }
  }
});

test('탭에서 저장된 언어와 검증한 종목만 사용, 두 출처와 모닝 전체 누름 집계', async () => {
  const data = { type: 'morning', t: 'AMD', src: 'push_morning_mine', path: '//ignored', url: '//ignored' };
  const mine = morningTap(data, 'en')!;
  const control = morningTap({ ...data, src: 'push_morning_control' }, 'en')!;
  assert.equal(mine.target, '/en/app-view/cmd?t=AMD');
  assert.equal(control.target, reportPushPath('morning', 'en'));
  assert.equal(morningTap({ ...data, t: 'AMD?x' }, 'en')!.src, 'push_morning');
  assert.equal(morningTap({ ...data, type: 'closing' }, 'en'), null);
  for (const { src } of [mine, control]) {
    assert.ok(isFunnelSrc(src));
    assert.ok(require('../scripts/mkt-funnel.js').SRCS.includes(src));
    await POST({ nextUrl: new URL('https://local.invalid/?st=push_open&p=ios&s=' + src), headers: new Headers() });
    await Promise.all(after);
    assert.equal(values.get('fxp:push_open:' + src + ':ios:' + day), 1);
  }
  assert.equal(values.get('fxp:push_open:push_morning:ios:' + day), 2);
});

test('기존 준비·중복 방지, 꺼진 드라이런은 무발송·무기록, 실제 경로의 통계에는 식별자·종목 없음', async () => {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args: any[]) { super(...(args.length ? args : [now]) as [number]); }
  } as DateConstructor;
  try {
    const cron = async (query = '') => (await GET(new Request('https://local.invalid/api/cron/push?type=morning' + query))).json();
    add('a:fixture');
    assert.equal((await cron()).reason, 'report-not-ready');
    values.clear();
    const s = (await cron('&dry=1&test=1')).targets.morningMine;
    assert.equal(s.mode, 'off');
    assert.equal(s.examples.ko[0].ticker, 'AMD');
    assert.ok(!JSON.stringify(s).includes('a:fixture'));
    assert.equal(messages.size + store.writes.length + values.size, 0);
    values.set(MORNING_MINE_SWITCH, 'all');
    values.set('guardian:morning_briefing:v3', { generatedAt: new Date(now).toISOString() });
    assert.equal((await cron()).sent, 1);
    const stats = values.get('push:stats:morning:' + day);
    assert.deepEqual(stats.morningMine.mine, { targets: 1, sent: 1 });
    assert.doesNotMatch(JSON.stringify(stats), /AMD|a:fixture/);
    assert.equal((await cron()).reason, 'already-sent');
    assert.equal(messages.get('a:fixture')!.length, 1);
  } finally { globalThis.Date = RealDate; }
});

test('종목을 담지 않은 기기는 켰을 때만 인기 종목 절반 시험, 담은 기기의 배정·문장은 그대로', async () => {
  values.set(MORNING_MINE_SWITCH, 'half'); values.set(MORNING_POP_SWITCH, 'half');
  quotes.set('TSLA', quote(96)); quotes.set('ODD', quote(150));
  const own = Array.from({ length: 40 }, (_, i) => 'a:o' + i), none = Array.from({ length: 64 }, (_, i) => 'a:n' + i);
  for (const id of own) add(id); for (const id of none) add(id, []);
  add('a:wim', [], { app: 'wim' });
  const { stats } = await send();
  const s = stats.morningMine;
  assert.deepEqual(s.skipped, { no_watchlist: 1 });
  assert.equal(s.mine.targets + s.control.targets, 40);
  assert.equal(s.pop.sent + s.popControl.sent, 64);
  assert.ok(s.pop.sent > 10 && s.popControl.sent > 10);
  for (const id of none) {
    const { data, notification } = first(id);
    if (data.src === 'push_morning_popctl') { assert.equal(notification.body, 'AI'); assert.equal(data.t, undefined); }
    else { assert.equal(data.src, 'push_morning_pop'); assert.equal(data.t, 'TSLA'); assert.match(notification.body, /-4\.0%/); }
  }
  for (const id of own) assert.ok(/^push_morning_(mine|control)$/.test(first(id).data.src));
  assert.equal(first('a:wim').data.src, undefined);
  messages.clear(); values.set(MORNING_POP_SWITCH, 'off');
  assert.equal((await send()).stats.morningMine.pop, undefined);
  for (const id of none) assert.equal(first(id).data.src, undefined);
  messages.clear(); values.set(MORNING_POP_SWITCH, 'all'); values.set(MORNING_MINE_SWITCH, 'off');
  await send();
  for (const id of none) assert.equal(first(id).data.src, undefined);
  const data = { type: 'morning', t: 'TSLA', src: 'push_morning_pop' };
  assert.equal(morningTap(data, 'ja')!.target, '/ja/app-view/cmd?t=TSLA');
  assert.equal(morningTap({ ...data, t: '//x' }, 'ja')!.src, 'push_morning');
  assert.equal(morningTap({ ...data, src: 'push_morning_popctl' }, 'ja')!.src, 'push_morning_popctl');
  for (const src of ['push_morning_pop', 'push_morning_popctl']) {
    assert.ok(isFunnelSrc(src)); assert.ok(require('../scripts/mkt-funnel.js').SRCS.includes(src));
  }
});
