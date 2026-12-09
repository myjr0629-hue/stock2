import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRegistration } from '../src/lib/push/prefs';
import { newbieDevice, upcomingEvents, newbieItem } from '../src/lib/push/newbieD1';
import { impliedRowKey, type ImpliedPack } from '../src/lib/earnings/earningsImplied';
import { signalTapPath } from '../src/lib/app/signalTap';

const now = Date.parse('2026-12-10T16:00:00Z');
const ago = (hours: number) => new Date(now - hours * 3600_000).toISOString();
const registration = { token: 'device', app: 'signum' as const, platform: 'android', tickers: ['MU', 'NFLX'],
  locale: 'ko', tz: 'America/New_York', notifPerm: true };
const rows = [{ ticker: 'MU', date: '2026-12-24', hour: 'bmo' }, { ticker: 'NFLX', date: '2026-12-12', hour: 'amc' },
  { ticker: 'MU', date: '2026-12-25', hour: 'amc' }];
const cell = { p: 3.5, e: '2026-12-28', f: '2026-12-28', b: 'eod' as const, s: '2026-12-09', r: null };
const pack: ImpliedPack = { v: 1, at: now, day: '2026-12-10', cells: Object.fromEntries(rows.map(r => [impliedRowKey(r.ticker, r.date), cell])) };

test('등록 경로의 최초 시각·18/60시간 경계·기기 언어·가장 가까운 실적·종목 탭 경로', () => {
  const events = upcomingEvents(rows, pack, now);
  assert.deepEqual(events.map(e => e.ticker), ['NFLX', 'MU']); // 14일 포함, 15일 제외
  for (const locale of ['ko', 'en', 'ja'] as const) {
    for (const age of [18, 60]) {
      const first = mergeRegistration(null, { ...registration, locale }, ago(age));
      const rec = mergeRegistration(first, { token: registration.token, app: 'signum' }, ago(0));
      assert.equal(rec.firstSeenAt, ago(age));
      const device = newbieDevice(registration.token, rec, now);
      assert.ok(typeof device !== 'string');
      const item = newbieItem(device, events)!;
      assert.equal(item.platform, 'android');
      assert.equal(item.data.type, 'newbie_d1');
      assert.equal(signalTapPath(item.data.path), '/app-view/flow?t=NFLX&from=sig');
      assert.match(item.title, { ko: /실적/, en: /earnings/, ja: /決算/ }[locale]);
      assert.ok(item.body.includes('2026-12-12') && item.body.includes('±3.5%'));
    }
  }
});

test('기기 현지 09:00 포함 · 21:00 제외 · 다음 허용 회차', () => {
  const rec = mergeRegistration(null, registration, ago(24));
  for (const [time, allowed] of [['13:59', false], ['14:00', true], ['01:59', true], ['02:00', false]] as const) {
    const check = Date.parse('2026-12-' + (time.startsWith('0') ? '11' : '10') + 'T' + time + ':00Z');
    assert.equal(newbieDevice(registration.token, rec, check) !== 'quiet_hours', allowed);
  }
});

test('이미 발표한 실적, 예상폭 누락·유효하지 않은 만기, 저장본 없음은 모두 제외', () => {
  const row = { date: '2026-12-10', hour: 'amc', ticker: 'MU' };
  const key = impliedRowKey(row.ticker, row.date);
  const today = { ...pack, cells: { [key]: cell } };
  // 12/10 관문 ②: 오늘(ET) 발표는 저장본에 실적값이 없어도 «예정»으로 알리지 않는다 — 내일부터만.
  for (const patch of [{}, { hour: 'bmo' }, { hour: '' }, { epsActual: 0 }, { confirmedEtTime: '10:30' }]) {
    assert.deepEqual(upcomingEvents([{ ...row, ...patch }], today, now), []);
  }
  const tomorrow = { ...row, date: '2026-12-11' };
  const tKey = impliedRowKey(tomorrow.ticker, tomorrow.date);
  const tPack = { ...pack, cells: { [tKey]: cell } };
  assert.equal(upcomingEvents([tomorrow], tPack, now).length, 1);
  for (const patch of [{ epsActual: 0 }, { revenueActual: 0 }]) {
    assert.deepEqual(upcomingEvents([{ ...tomorrow, ...patch }], tPack, now), []);
  }
  for (const patch of [{ p: null }, { p: 0 }, { f: null }, { e: tomorrow.date, f: tomorrow.date }]) {
    assert.deepEqual(upcomingEvents([tomorrow], { ...tPack, cells: { [tKey]: { ...cell, ...patch } } }, now), []);
  }
  assert.deepEqual(upcomingEvents(rows, null, now), []);
});

test('퍼널 한 줄은 같은 ET 날짜의 서버 성공 수·앱 탭 합계, 읽기 실패는 미조회', async t => {
  const { newbiePushRow } = require('../scripts/mkt-funnel.js');
  const env = { ...process.env, UPSTASH_REDIS_REST_URL: 'https://stats.invalid', UPSTASH_REDIS_REST_READ_ONLY_TOKEN: 'fixture' };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/mget') {
      const keys = url.searchParams.get('keys')!.split(',');
      assert.deepEqual(keys, ['2026-12-09', '2026-12-10'].flatMap(d => ['ios','android'].map(p => `fx:push_open:push_newbie_d1:${p}:${d}`)));
      return Response.json({ results: [1, 2, 3, null] });
    }
    assert.equal(url.host, 'stats.invalid');
    assert.match(url.pathname, /^\/hget\/push:stats:newbie:2026-12-(09|10)\/sent$/);
    return url.pathname.includes('-09/') ? Response.json({ result: '7' }) : Response.json({ result: null });
  });
  const original = process.env;
  try {
    process.env = env;
    const dates = ['2026-12-09','2026-12-10'];
    assert.equal(await newbiePushRow('fx', dates, 'fixture', { n: 0 }), '신규 설치자 다음 날 알림 · 발송 성공 7 · 탭 6');
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.KV_REST_API_URL;
    assert.match(await newbiePushRow('fx', dates, 'fixture', { n: 0 }), /발송 성공 미조회 · 탭 6/);
  } finally { process.env = original; }
});

test('같은 날 발표는 시각 순 — 장전 MU 가 장후 AAPL 보다 먼저(관문 12100216 ⑤)', () => {
  const same = [{ ticker: 'AAPL', date: '2026-12-12', hour: 'amc', confirmedEtTime: '16:10' }, { ticker: 'MU', date: '2026-12-12', hour: 'bmo', confirmedEtTime: '08:00' }];
  const p: ImpliedPack = { ...pack, cells: Object.fromEntries(same.map(r => [impliedRowKey(r.ticker, r.date), cell])) };
  assert.deepEqual(upcomingEvents(same, p, now).map(e => e.ticker), ['MU', 'AAPL']);
  const noTime = [{ ticker: 'AAPL', date: '2026-12-12', hour: 'amc' }, { ticker: 'MU', date: '2026-12-12', hour: 'bmo' }];
  assert.deepEqual(upcomingEvents(noTime, p, now).map(e => e.ticker), ['MU', 'AAPL']);
});
