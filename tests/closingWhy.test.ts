import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import Module from 'node:module';
import { EventEmitter } from 'node:events';
import { closingTap, matchesReportTarget, reportPushPath } from '../src/lib/app/reportLink';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { devKey, SIG_KEYS } from '../src/lib/signals/plan';
import { runSignals } from '../src/lib/signals/run';
import { deps, fakeReaders, FakeKv, FakeSender, FakeStore } from './_signalsFixtures';
import type { PublicMove } from '../src/services/watchlistMovePublic';

const date = '2026-12-22';
let day = date;
const close = () => Date.parse(day + 'T22:10:00Z');
Date.now = close;
const text = {
  ko: '주요 고객이 주문을 취소했다는 소식에 주가가 내렸습니다.',
  ja: '主要顧客が発注を取り消したとの報道で株価が下落しました。',
  en: 'Shares fell after a major customer canceled an order for chips.',
};
function move(ticker = 'AMD', change = -5): PublicMove {
  return { ticker, change, date: day, at: close() - 60000, until: close() + 7200000, session: 'closed',
    cause: 'company', text, sources: [{ title: ticker + ' shares fell after a customer canceled an order', source: 'News', publishedAt: '' }] };
}
let store: FakeStore;
let moves: Record<string, PublicMove>;
let reads: string[][], writes: number, connections: number, batches: number;
let read: (tickers: string[]) => Promise<Record<string, PublicMove>>;
const fcm: any[] = [];
const apns = new Map<string, string[]>();
const failed = new Map<string, string>();
const counts = new Map<string, any>();
let after: Promise<void>[] = [];
let failClaim = false;
const redis = {
  get: (k: string) => store.get(k),
  smembers: (k: string) => store.smembers(k),
  mget: (...ks: string[]) => store.mget(ks),
  srem: (k: string, ...members: string[]) => store.srem(k, members),
  del: (k: string) => store.del([k]),
  async eval(script: string, keys: string[], args: unknown[]) {
    writes++;
    const { runLua, LuaTable } = await import('./_giftLuaMock.mjs');
    const result = await runLua(script, keys, args, (cmd: string, k: string, v: string, ex: string, ttl: string) => {
      if (cmd === 'TIME') {
        const t = new LuaTable();
        t.set(1, String(close() / 1000)); t.set(2, '0');
        return t;
      }
      if (cmd === 'GET') return store.m.get(k);
      if (cmd === 'DEL') return Number(store.m.delete(k));
      assert.equal(cmd, 'SET');
      assert.ok(ex === 'EX' && Number(ttl) > 0);
      store.m.set(k, v);
      return 'OK';
    });
    if (result instanceof LuaTable) {
      if (failClaim) throw Error('lost reply');
      return Array.from({ length: result.len() }, (_, i) => result.get(i + 1));
    }
    return result;
  },
};
function batch(items: any[]) {
  batches++;
  const responses = items.map(({ token }) => failed.has(token) ? { success: false, error: { code: failed.get(token) } } : { success: true });
  return { responses, successCount: responses.filter(r => r.success).length };
}
const messaging = {
  sendEachForMulticast: (item: any) => { fcm.push(item); return batch(item.tokens.map((token: string) => ({ token }))); },
  sendEach: (items: any[]) => { fcm.push(...items); return batch(items); },
};
const http = { connect() {
  connections++;
  return { close() {}, request(headers: any) {
    const token = headers[':path'].split('/').pop();
    const list = apns.get(token) ?? [];
    apns.set(token, list);
    const req = new EventEmitter();
    return Object.assign(req, { setEncoding() {}, write(body: string) { list.push(body); }, end() {
      const code = failed.get(token)?.split(',')[list.length - 1] ?? 'ok';
      req.emit('response', { ':status': code === 'ok' ? 200 : code === 'gone' ? 410 : 400 });
      req.emit('data', code);
      req.emit('end');
    } });
  } };
} };

function mock(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as Module;
}
mock('@upstash/redis', { Redis: { fromEnv: () => redis } });
mock('firebase-admin', { apps: [{}], messaging: () => messaging });
mock('../src/services/watchlistMovePublic', { readMoves: (ts: string[], _: number, strict: boolean) => {
  assert.equal(strict, true);
  reads.push(ts);
  return read(ts);
} });
let switchMode: unknown = null;
mock('../src/services/redisClient', {
  getFromCache: async (k: string) => {
    if (k !== 'closing-why:mode') return counts.get(k);
    if (switchMode === 'fail') throw new Error('down');
    return switchMode;
  },
  setInCache: async (k: string, v: any) => { counts.set(k, v); },
});
mock('../src/lib/ai/crossBriefServe', {
  selectServedBrief: async () => ({ date: day, brief: { generatedAt: new Date(close()).toISOString() } }),
});
mock('next/server', { NextResponse: Response, after: (fn: () => Promise<void>) => after.push(fn()) });
const load = (Module as any)._load;
(Module as any)._load = function(id: string, ...args: any[]) {
  if (id === 'server-only') return {};
  if (id === 'node:http2') return http;
  if (id === 'node:crypto') return { ...load.call(this, id, ...args), createSign: () => ({ update() {}, sign: () => Buffer.alloc(0) }) };
  return load.call(this, id, ...args);
};
const { sendPushByType, PUSH_CONTENT, sendWimQuizPush } = require('../src/lib/push/send') as typeof import('../src/lib/push/send');
const { GET } = require('../src/app/api/cron/push/route');
const { POST } = require('../src/app/api/funnel-hit/route');
(Module as any)._load = load;
globalThis.fetch = async () => { throw Error('offline'); };
for (const name of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_KEY_P8']) process.env[name] = 'mock';
const send = () => sendPushByType('closing', { reportDate: day, bodies: { ko: 'AI', en: 'AI' } });
const add = (id: string, t = ['AMD'], locale = 'ko', extra = {}) =>
  store.addDevice(id, { watchlist: { t }, tz: 'Asia/Seoul', locale, ...extra });
const key = (id: string) => SIG_KEYS.whyDay(day, devKey(id));
const ios = (id: string) => JSON.parse(apns.get(id)![0]);
beforeEach(() => {
  day = date;
  store = new FakeStore();
  reads = []; writes = connections = batches = 0;
  failClaim = false;
  after = []; counts.clear(); failed.clear(); fcm.length = 0; apns.clear();
  moves = { AMD: move() };
  read = async ts => Object.fromEntries(ts.filter(t => moves[t]).map(t => [t, moves[t]]));
  switchMode = 'all';
});

test('기본 꺼짐과 모닝은 기존 요청 바이트·선호 그대로, 추가 읽기와 선점 없음', async () => {
  switchMode = null;
  add('a:1'); add('i'); add('excluded', ['AMD'], 'ko', { preferences: { enabled: false } });
  const result = await send();
  const notification = { title: PUSH_CONTENT.closing.ko.title, body: 'AI' };
  const data = { type: 'closing', locale: 'ko', date, path: '/ko/app-view/intel?tab=report&date=' + date, url: '/ko/intel?tab=report&date=' + date };
  assert.equal(JSON.stringify(fcm[0]), JSON.stringify({ tokens: ['a:1'], notification, data }));
  assert.equal(apns.get('i')![0], JSON.stringify({ aps: { alert: notification, sound: 'default' }, ...data }));
  assert.equal(result.stats.closingWhy, undefined);
  assert.equal(result.sent, 2);
  switchMode = 'all';
  await sendPushByType('morning', { reportDate: day });
  const path = reportPushPath('morning', 'ko');
  assert.deepEqual(fcm[1], { tokens: ['a:1'], notification: PUSH_CONTENT.morning.ko, data: { type: 'morning', locale: 'ko', path, url: path } });
  store.sets.set('push:token_list:wim', new Set(['i']));
  await sendWimQuizPush();
  assert.equal(JSON.parse(apns.get('i')![2]).type, 'quiz');
  assert.equal(reads.length + writes, 0);
});

test('언어별 유효 후보 가운데 절대 등락 최대, 1% 포함, 부적합은 기존 본문', async () => {
  moves.MU = move('MU', -1);
  moves.NVDA = move('NVDA', -0.99);
  moves.MSFT = { ...move('MSFT', -10), until: close() };
  moves.AAPL = move('AAPL', 6);
  moves.META = { ...move('META'), session: 'reg' };
  moves.TSLA = { ...move('TSLA'), date: '2026-12-21' };
  moves.INTC = { ...move('INTC'), text: { ...text, ko: '...' } };
  add('a:1', ['MU', 'AMD', 'MSFT', 'AAPL'], 'en');
  add('i', ['MU'], 'ja');
  const invalid = ['NVDA', 'MSFT', 'AAPL', 'META', 'TSLA', 'INTC', 'NONE'];
  invalid.forEach(t => add(t, [t]));
  add('none', []);
  add('skip', ['MU'], 'ko', { preferences: { closing: false } });
  const { stats } = await send();
  assert.equal(stats.closingWhy?.why.sent, 2);
  assert.deepEqual(fcm[0].notification, { title: '⚡ AMD −5.0% at close', body: '✦ ' + text.en });
  assert.equal(fcm[0].data.path, '/en/app-view/cmd?t=AMD');
  assert.deepEqual(ios('i').aps.alert, { title: '⚡ MU −1.0% · 終値', body: '✦ ' + text.ja });
  for (const id of [...invalid, 'none']) assert.equal(apns.get(id)![0], apns.get('none')![0]);
  assert.equal(ios('none').aps.alert.body, 'AI');
  assert.equal(ios('none').src, undefined);
  assert.equal(apns.has('skip'), false);
  assert.equal(reads.length, 1);
});

test('절반은 날짜와 순서에 독립, 대조군 표식 없음, 일반 기기 제외', async () => {
  switchMode = 'half';
  const ids = Array.from({ length: 48 }, (_, i) => 'sample' + i);
  const groups = [];
  for (day of [date, '2026-12-23']) {
    store = new FakeStore(); apns.clear(); moves.AMD = move();
    ids.reverse().forEach(id => add(id));
    add('other', []);
    const { stats } = await send();
    const treatment = ids.filter(id => ios(id).src === 'push_closing_why');
    groups.push(treatment.sort());
    assert.ok(treatment.length && treatment.length < ids.length);
    assert.equal(stats.closingWhy!.why.sent, treatment.length);
    assert.equal(stats.closingWhy!.control.sent, ids.length - treatment.length);
    assert.equal(ios('other').src, undefined);
    for (const id of ids) {
      assert.equal(store.m.has(key(id)), treatment.includes(id));
      if (!treatment.includes(id)) {
        const { src, ...base } = ios(id);
        assert.equal(src, 'push_closing_control');
        assert.deepEqual(base, ios('other'));
      }
    }
  }
  assert.deepEqual(groups[0], groups[1]);
});

test('실제 신호 실행기와 양방향 중복 차단, 현지 표식만 있어도 제외', async () => {
  const sender = new FakeSender(), kv = new FakeKv();
  const d = deps(store, kv, fakeReaders({}), sender);
  store.m.set(SIG_KEYS.mode, 'live');
  kv.m.set(SIG_KEYS.whyOn, 1);
  const time = (hm: string) => Date.parse(day + 'T' + hm + ':00Z');
  d.readers.moves = async (_, now) => ({ AMD: { ...move(), at: now! - 1000 } });
  d.readers.moveQuotes = async (_, session, at) => new Map([['AMD', { session, date, at, change: -5 }]]);
  const run = (hm: string) => runSignals(d, { now: time(hm), kind: 'cron', phase: 'why' });
  add('prior', ['AMD'], 'ko', { tz: 'America/New_York' });
  await run('21:40');
  assert.equal(sender.items.length, 1);
  add('next');
  add('local');
  store.m.set(SIG_KEYS.whyLocal('2026-12-23', devKey('local')), '1');
  const result = await send();
  assert.equal(result.stats.closingWhy!.skipped.why_cap, 2);
  assert.equal(ios('prior').src, undefined);
  assert.equal(ios('next').src, 'push_closing_why');
  assert.ok(store.m.has(key('next')) && store.m.has(SIG_KEYS.whyLocal('2026-12-23', devKey('next'))));
  await run('23:20');
  assert.equal(sender.items.length, 1);
  store.m.delete(key('next'));
  store.m.delete(SIG_KEYS.whyLocal('2026-12-23', devKey('next')));
  await run('23:25');
  assert.equal(sender.items.length, 2);
});

test('둘째 읽기 실패·지연 또는 선점 응답 유실이면 모두 기존 요청, 뒤늦은 선점 없음', async () => {
  add('first'); add('second:2', Array.from({ length: 100 }, (_, i) => 'X' + i));
  const normal = read;
  for (const failure of ['error', 'timeout', 'claim']) {
    reads = []; apns.clear(); fcm.length = 0;
    failClaim = failure === 'claim';
    read = async ts => {
      if (ts.includes('AMD') || failClaim) return normal(ts);
      if (failure === 'error') throw Error();
      return new Promise(() => {});
    };
    const result = await send();
    assert.equal(result.sent, 2);
    assert.equal(result.stats.closingWhy!.skipped[failure === 'timeout' ? 'timeout' : 'unavailable'], 2);
    assert.equal(ios('first').src, undefined);
    assert.equal(ios('first').aps.alert.body, 'AI');
    assert.equal(fcm[0].data.src, undefined);
    assert.equal(store.ledgerKeys().length, 0);
    assert.equal(reads.length, 2);
    if (!failClaim) assert.equal(writes, 0);
  }
});

test('게이트웨이 재시도 본문 유지, 영구 실패만 삭제, 미수락 표식 회수', async () => {
  for (const [id, reason] of Object.entries({ retry: 'BadDeviceToken,ok', both: 'BadDeviceToken,BadDeviceToken', gone: 'gone',
    transient: 'unavailable', 'a:bad': 'messaging/registration-token-not-registered', 'a:temp': 'internal' })) {
    add(id); failed.set(id, reason);
  }
  add('a:ok');
  const result = await send();
  assert.deepEqual([result.sent, result.pruned, result.stats.fail], [2, 3, 5]);
  assert.equal(result.stats.closingWhy!.why.sent, 2);
  assert.equal(apns.get('retry')![0], apns.get('retry')![1]);
  assert.equal(connections, 2);
  for (const id of ['gone', 'both', 'a:bad']) assert.ok(!store.m.has('push:tokens:' + id));
  for (const id of ['transient', 'a:temp', 'retry', 'a:ok']) assert.ok(store.m.has('push:tokens:' + id));
  assert.ok(store.m.has(key('retry')) && store.m.has(key('a:ok')));
  assert.equal(store.ledgerKeys().length, 4);
});

test('드라이런은 꺼져 있어도 절반 미리보기, 식별자·쓰기·발송 없이 언어당 세 종목까지', async () => {
  switchMode = null;
  for (const t of ['AMD', 'MU', 'NVDA', 'AAPL']) {
    moves[t] = move(t);
    for (const loc of ['ko', 'en', 'ja']) add('device-' + t + loc, [t], loc);
  }
  add('other', []);
  const r = await (await GET(new Request('https://local.invalid/api/cron/push?dry=1&test=1&date=' + date))).json();
  const s = r.targets.closingWhy;
  assert.equal(s.why.targets + s.control.targets, 12);
  assert.equal(s.skipped.no_watchlist, 1);
  for (const loc of ['ko', 'en', 'ja']) assert.equal(s.examples[loc].length, 3);
  assert.equal(writes + counts.size + apns.size + fcm.length, 0);
  for (const id of await store.smembers('push:token_list')) assert.ok(!JSON.stringify(r).includes(devKey(id)));
  assert.ok(!JSON.stringify(r).includes('device-'));
});

test('탭은 저장 언어와 검증한 종목만 사용, 퍼널은 두 출처와 마감 전체에 한 번씩', async () => {
  const data = { type: 'closing', date, t: 'AMD', src: 'push_closing_why', path: '//invalid' };
  const why = closingTap(data, 'ja')!;
  const control = closingTap({ ...data, src: 'push_closing_control' }, 'ko')!;
  assert.equal(why.target, '/ja/app-view/cmd?t=AMD');
  assert.ok(!matchesReportTarget('/ja/app-view/cmd', '?t=MU', why.target));
  assert.equal(control.target, reportPushPath('closing', 'ko', day));
  assert.equal(closingTap({ ...data, t: 'AMD&x=1' }, 'ko')!.src, 'push_closing');
  for (const { src } of [why, control]) {
    assert.ok(isFunnelSrc(src));
    await POST({ nextUrl: new URL('https://local.invalid/?st=push_open&p=ios&s=' + src), headers: new Headers() });
    await Promise.all(after);
    assert.equal(counts.get('fxp:push_open:' + src + ':ios:' + date), 1);
  }
  assert.equal(counts.get('fxp:push_open:push_closing:ios:' + date), 2);
});

test('준비 관문과 완료 표식 사이 한 번만 발송, 비교군별 수락 수 저장', async () => {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args: any[]) { super(...(args.length ? args : [close()]) as [number]); }
  } as DateConstructor;
  try {
    switchMode = 'half';
    for (let i = 0; i < 16; i++) add('a:' + i);
    const cron = async () => (await GET(new Request('https://local.invalid/api/cron/push?type=closing'))).json();
    assert.equal((await cron()).reason, 'sectors-not-ready');
    assert.equal(reads.length + writes + batches, 0);
    counts.set('push:report-ready:closing', day);
    assert.equal((await cron()).sent, 16);
    const stats = counts.get('push:stats:closing:' + day);
    assert.equal(stats.closingWhy.why.sent + stats.closingWhy.control.sent, 16);
    assert.ok(stats.closingWhy.why.sent && stats.closingWhy.control.sent);
    assert.ok(!JSON.stringify(stats).includes('AMD'));
    assert.equal((await cron()).reason, 'already-sent');
    assert.equal(batches, 1);
  } finally { globalThis.Date = RealDate; }
});

test('늦은 회차는 추가 조회를 생략하고 기존 발송', async () => {
  add('i');
  const result = await sendPushByType('closing', { reportDate: day, whyDeadline: close() - 1 });
  assert.equal(result.sent, 1);
  assert.equal(ios('i').src, undefined);
  assert.equal(reads.length + writes, 0);
});

test('혼합 발송도 언어별 iOS 연결과 Android 묶음 수 유지', async () => {
  moves.MU = { ...move('MU', 2), sources: [{ title: 'Micron shares rose after quarterly sales beat estimates', source: 'News', publishedAt: '' }],
    text: { ...text, ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.' } };
  for (let i = 0; i < 1024; i++) add(i % 2 ? 'i' + i : 'a:' + i, [i % 4 < 2 ? 'AMD' : 'MU']);
  const start = performance.now();
  const result = await send();
  const ms = Math.round(performance.now() - start);
  assert.equal(result.stats.closingWhy!.why.sent, 1024);
  assert.equal(ios('i3').aps.alert.title, '⚡ MU +2.0% · 마감');
  assert.equal(ios('i1').aps.alert.title, '⚡ AMD −5.0% · 마감');
  assert.deepEqual([connections, batches, reads.length, writes], [1, 2, 1, 1]);
  console.log('offline ms', ms);
});

test('스위치는 half·all 만 켠다 — 없음·오타·읽기 실패는 꺼짐', async () => {
  const { closingMode } = require('../src/lib/push/closingWhy');
  for (const [v, want] of [[null, 'off'], ['on', 'off'], [1, 'off'], ['fail', 'off'], ['half', 'half'], ['all', 'all']] as const) {
    switchMode = v;
    assert.equal(await closingMode(), want);
  }
  switchMode = null;
});
