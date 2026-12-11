import assert from 'node:assert/strict';
import test from 'node:test';
import { createReturn2 } from '../src/lib/app/return2';
import { newbieTap } from '../src/lib/app/signalTap';
import { upcomingEvents } from '../src/lib/push/newbieD1';
import { createWideData, measuredChange, stockBody, wideItem } from '../src/lib/push/newbieD1Wide';
import type { SignalDevice } from '../src/lib/signals/types';
import type { StoredLine } from '../src/services/watchlistAiLineService';

function storage() {
  const keys = new Map<string, string>();
  return { getItem: (k: string) => keys.get(k) ?? null, setItem: (k: string, v: string) => { keys.set(k, v); } };
}
const at = Date.parse('2026-12-10T04:59:59Z'); // 12/9 23:59:59 ET
const H = 3600_000;
function metrics(on = true) {
  const events: string[][] = [];
  const instance = () => createReturn2(async () => on, (stage, day) => { events.push([stage, day]); });
  return { store: storage(), session: storage(), events, instance, run: instance() };
}

test('두 플랫폼 완료일 ET 귀속, 정확히 72시간까지·콜드 시작·중복 콜백', async () => {
  for (const platform of ['ios', 'android'] as const) for (const age of [2_000, 72 * H, 72 * H + 1]) {
    const m = metrics();
    await Promise.all([0, 1].map(() => m.run.enroll(m.store, m.session, platform, at)));
    await m.instance().enter(m.store, m.session, platform, at + 1000); // same WebView, remounted
    const second = m.instance(), session = storage();
    await Promise.all([0, 1].map(() => second.enter(m.store, session, platform, at + age)));
    await m.instance().enter(m.store, storage(), platform, at + age + 1);
    assert.deepEqual(m.events, [['return2_enrolled', '2026-12-09'],
      ...(age <= 72 * H ? [['return2_open_72h', '2026-12-09']] : [])]);
  }
});

test('권한 창·정확히 30분·화면 이동은 제외, 30분 초과 복귀는 한 번', async () => {
  const { run, store, session, events } = metrics();
  await run.enroll(store, session, 'android', at);
  run.permission(true); run.leave(at); run.permission(false);
  await run.enter(store, session, 'android', at + H);
  run.leave(at + H); await run.enter(store, session, 'android', at + 1.5 * H);
  assert.equal(events.length, 1);
  run.leave(at + 2 * H); run.leave(at + 2.25 * H);
  await run.enter(store, session, 'android', at + 2.5 * H + 1);
  await run.enter(store, session, 'android', at + 2.5 * H + 2);
  assert.equal(events.length, 2);
});

test('스위치 꺼짐·웹·이전 설치 완료·플랫폼 불일치 제외', async () => {
  for (const [on, platform] of [[false, 'ios'], [true, 'web']] as const) {
    const m = metrics(on);
    await m.run.enroll(m.store, m.session, platform, at);
    await m.instance().enter(m.store, storage(), 'ios', at + H);
    assert.deepEqual(m.events, []);
  }
  const m = metrics();
  await m.run.enter(m.store, m.session, 'ios', at);
  await m.run.enroll(m.store, m.session, 'ios', at);
  await m.instance().enter(m.store, storage(), 'android', at + H);
  assert.equal(m.events.length, 1);
});

test('관찰이 끝난 완료일만 조회한다. DST 시작을 걸친 72시간과 ET 자정 경계', async t => {
  const { return2Row } = require('../scripts/mkt-funnel.js');
  const dates = ['2026-03-07', '2026-03-06', '2026-03-05'];
  let observed: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    observed = new URL(url).searchParams.get('keys')!.split(',');
    return Response.json({ results: observed.map(k => k.includes('open_72h') ? 1 : 4) });
  });
  for (const [now, last] of [['2026-03-10T04:59:59Z', '2026-03-05'], ['2026-03-10T05:00:00Z', '2026-03-06']]) {
    const row = await return2Row('fxp', dates, '', { n: 0 }, Date.parse(now));
    assert.ok(observed.every(k => k.endsWith('2026-03-05') || k.endsWith(last)));
    assert.ok(observed.some(k => k.endsWith(last)));
    assert.match(row, /ios .*25%.*android .*25%/);
  }
});

test('실적 날짜 전용 1~14일·ko/en/ja 원문·기기 언어 목적지', async () => {
  const date = '2026-12-09';
  const rows = ['09','10','23','24'].map(d => ({ ticker: 'MU', date: date.slice(0,8) + d, hour: '' }));
  assert.deepEqual(upcomingEvents(rows, null, at), []);
  const events = upcomingEvents([...rows, { ...rows[1], ticker: 'FIN', epsActual: 0 }], null, at, true);
  assert.deepEqual(events.map(e => e.date), ['2026-12-10','2026-12-23']);
  for (const locale of ['ko','en','ja'] as const) {
    const device: SignalDevice = { token: 'fixture', dev: 'fixture', tz: 'UTC', platform: 'ios', locale, tickers: ['MU'] };
    const source = { line: 'stored ' + locale, reason: 'ok' };
    const data = { stock: async () => ({ ticker: 'MU', body: source.line }), closing: async () =>
      ({ date, lines: { ko: source, en: source, ja: source } }) };
    for (const rank of [2,3,4]) {
      const hit = await wideItem({ ...device, tickers: rank === 4 ? [] : ['MU'] }, rank === 2 ? events : [], data, at);
      assert.equal(hit?.rank, rank);
      const item = hit!.item;
      const tap = newbieTap(item.data, locale)!;
      assert.equal(tap.src, 'push_newbie_d1_d1r' + rank);
      assert.equal(tap.target, '/' + locale + (rank === 4 ? '/app-view/intel?tab=report&date=' + date : '/app-view/flow?t=MU&from=sig'));
      assert.equal(item.body, rank === 2 ? { ko: 'MU 실적 12/10 — 발표 전 체크포인트 보기', en: 'MU earnings 12/10 — View the pre-earnings checklist', ja: 'MU 決算 12/10 — 発表前のチェックポイントを見る' }[locale] : source.line);
    }
  }
  assert.equal(newbieTap({ type: 'newbie_d1', src: 'push_newbie_d1_d1r4', date: '2026-02-30' }, 'ko'), null);
});

test('저장 시세 0·결측·지난 세션·다른 종목과 AI 한 줄', () => {
  const now = Date.parse('2026-12-10T17:43:00Z'), ticker = 'MU';
  const q = { subject: ticker, price: 111, session: 'reg', comparisonBasis: 'previous-regular-close',
    sessionDate: '2026-12-10', inputAsOf: new Date(now).toISOString(), changePct: 0 };
  const rec = (quote: object) => ({ t: ticker, at: now, facts: { quote } }) as StoredLine;
  assert.equal(stockBody(ticker, rec(q), 'en', now), '0% from the previous close');
  for (const patch of [{ changePct: null }, { changePct: Infinity }, { subject: 'X' }, { sessionDate: '2026-12-09' }])
    assert.equal(stockBody(ticker, rec({ ...q, ...patch }), 'en', now), null);
  assert.equal(stockBody(ticker, rec(q), 'ko', now + 24 * H), null);
  const line = 'Trading volume was higher in the regular session.';
  assert.equal(stockBody(ticker, rec({}), 'en', now, line), line);
});

test('리포트는 휴장·주말을 건너 직전 거래일의 저장본과 해당 언어만 한 번 읽는다', async t => {
  const id = require.resolve('../src/services/redisClient');
  const original = require.cache[id];
  t.after(() => { if (original) require.cache[id] = original; else delete require.cache[id]; });
  const reads: string[] = [];
  let generatedAt = '2026-11-27T22:00:00Z';
  const en = 'The benchmark index finished the session higher on Friday.';
  require.cache[id] = { exports: { getFromCache: async (key: string) => {
    reads.push(key);
    return key === 'postmarket:cross-brief-v3:2026-11-27'
      ? { generatedAt, structured: { marketOverview: { summary: { en } } } } : null;
  } } } as NodeJS.Module;
  const monday = createWideData('2026-11-30');
  const report = await monday.closing();
  assert.equal(report?.date, '2026-11-27');
  assert.equal(report?.lines.en.line, en);
  assert.equal(report?.lines.ja.line, null);
  await monday.closing();
  assert.equal(reads.length, 2);
  generatedAt = '2026-11-26T22:00:00Z';
  assert.equal(await createWideData('2026-11-30').closing(), null);
  reads.length = 0;
  assert.equal(await createWideData('2026-11-27').closing(), null);
  assert.ok(reads.every(key => key.endsWith('2026-11-25')));
});

test('수집 경로는 완료일·플랫폼으로만 기록하고 랭크 탭은 전체와 해당 순위에 각각 1건', async t => {
  const writes = new Map<string, unknown>(), pending: Promise<void>[] = [];
  function mock(id: string, exports: object) {
    const path = require.resolve(id), original = require.cache[path];
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
    require.cache[path] = { exports } as NodeJS.Module;
  }
  let switchValue = 1;
  mock('../src/services/gateConfigRead', { readGateKey: async () => switchValue });
  mock('../src/services/redisClient', { getFromCache: async (k: string) => writes.get(k),
    setInCache: async (k: string, v: unknown) => writes.set(k, v) });
  const server = require('next/server');
  mock('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const hit = async (query: string) => {
    await POST(new server.NextRequest('https://local.test/api/funnel-hit?' + query));
    await Promise.all(pending.splice(0));
  };
  t.mock.method(Date, 'now', () => at + 72 * H);
  for (const p of ['ios', 'android']) {
    await hit('st=return2_open_72h&s=app&p=' + p + '&cohort=2026-12-09');
    assert.equal(writes.get('fxp:return2_open_72h:app:' + p + ':2026-12-09'), 1);
  }
  for (const [p, day] of [['web', '2026-12-09'], ['ios', '2026-12-08'], ['ios', '2026-02-30'], ['ios', '2026-12-13']])
    await hit('st=return2_open_72h&s=app&p=' + p + '&cohort=' + day);
  assert.equal(writes.size, 2);
  t.mock.method(Date, 'now', () => at + 2000);
  await hit('st=return2_enrolled&s=app&p=ios&cohort=2026-12-09');
  assert.equal(writes.get('fxp:return2_enrolled:app:ios:2026-12-09'), 1);
  switchValue = 0;
  await hit('st=return2_enrolled&s=app&p=android&cohort=2026-12-09');
  assert.ok(!writes.has('fxp:return2_enrolled:app:android:2026-12-09'));
  await hit('st=push_open&s=push_newbie_d1_d1r4&p=ios');
  for (const s of ['push_newbie_d1', 'push_newbie_d1_d1r4']) assert.equal(writes.get('fxp:push_open:' + s + ':ios:2026-12-10'), 1);
});

test('서버 스위치는 공용 원본의 1만 켬', async t => {
  const id = require.resolve('../src/services/gateConfigRead');
  const original = require.cache[id];
  t.after(() => { if (original) require.cache[id] = original; else delete require.cache[id]; });
  let current: unknown;
  require.cache[id] = { exports: { readGateKey: async (k: string) => {
    assert.equal(k, 'return-2nd-launch-metrics:on'); return current;
  } } } as NodeJS.Module;
  const { GET } = require('../src/app/api/app/return2-metrics/route');
  for (const v of [undefined, null, 0, '0', 1, '1']) {
    current = v;
    assert.deepEqual(await (await GET()).json(), { on: v === 1 || v === '1' });
  }
});

test('AI 생성과 무관한 저장 스냅샷은 오늘 체결과 직전 거래일 종가로만 등락을 계산한다', () => {
  const t = '2026-12-10T17:41:00Z', now = Date.parse(t) + 60_000;
  const quote = { normal_market_hours_last_price: 101, normal_market_hours_last_time: t, eod_close_price: 100, eod_close_date: '2026-12-09' };
  const read = (patch: Partial<typeof quote>, at = now) => measuredChange({ rt: { ...quote, ...patch } }, '2026-12-10', '2026-12-09', at);
  assert.equal(read({}), 1);
  assert.equal(read({ normal_market_hours_last_price: 100 }), 0);
  assert.equal(read({ eod_close_price: 0 }), null);
  assert.equal(read({ eod_close_date: '2026-12-08' }), null);
  assert.equal(read({ normal_market_hours_last_time: '2026-12-09T17:41:00Z' }), null);
  assert.equal(read({}, now + 31 * 60_000), null);
});

test('저장 시세를 읽은 종목은 AI 저장본 없이도 3순위로 보내고 반복 조회하지 않는다', async t => {
  const ids = ['../src/services/intrinioClient', '../src/services/redisClient', '../src/services/watchlistAiLineService'].map(p => require.resolve(p));
  const originals = ids.map(id => require.cache[id]);
  t.after(() => ids.forEach((id, i) => { if (originals[i]) require.cache[id] = originals[i]; else delete require.cache[id]; }));
  let reads = 0;
  const date = '2026-12-10', time = date + 'T17:40:00Z';
  const exports = [
    { SNAP_LAST_GOOD_PREFIX: 'intrinio:snap:lastgood:v1:' },
    { mgetFromCache: async (keys: string[]) => {
      reads++;
      assert.deepEqual(keys, ['intrinio:snap:lastgood:v1:A', 'intrinio:snap:lastgood:v1:B']);
      return [null, { rt: { normal_market_hours_last_price: 101, normal_market_hours_last_time: time, eod_close_price: 100, eod_close_date: '2026-12-09' } }];
    } },
    { aiLineOff: () => { assert.fail('불필요한 AI 조회'); } },
  ];
  ids.forEach((id, i) => { require.cache[id] = { exports: exports[i] } as NodeJS.Module; });
  const data = createWideData(date);
  const now = Date.parse(time) + 60_000;
  assert.deepEqual(await data.stock(['A','B'], 'ja', now), { ticker: 'B', body: '前営業日終値比 +1%' });
  assert.deepEqual(await data.stock(['B'], 'en', now), { ticker: 'B', body: '+1% from the previous close' });
  assert.equal(reads, 1);
});
