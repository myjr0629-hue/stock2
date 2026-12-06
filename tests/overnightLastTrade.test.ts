/** 23/5 야간 세션(21:00~04:00 ET) 체결이 «마지막 체결»로 새지 않는가 — vendorTime.stripOvernightLastTrade · getTickerSnapshot */
import assert from 'node:assert/strict';
import { isUsOvernightEtMs, stripOvernightLastTrade } from '../src/lib/vendorTime';
const RealDate = Date;
function setNow(ms: number) { class F extends RealDate { constructor(...a: any[]) { if (a.length === 0) super(ms); else super(...(a as [any])); } static now() { return ms; } } (globalThis as any).Date = F; }
let n = 0; const t = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log('  ✓ ' + name); };
const et = (y: number, mo: number, d: number, h: number, mi: number, s = 0, edt = false) => RealDate.UTC(y, mo - 1, d, h + (edt ? 4 : 5), mi, s);
(async () => {
  await t('경계(EST): 19:59:59 아님 · 20:00:00 야간 · 03:59:59 야간 · 04:00:00 아님 · 16:00:00.123 마감 경매 아님', () => {
    assert.equal(isUsOvernightEtMs(et(2026, 12, 4, 19, 59, 59)), false);
    assert.equal(isUsOvernightEtMs(et(2026, 12, 4, 20, 0, 0)), true);
    assert.equal(isUsOvernightEtMs(et(2026, 12, 8, 3, 59, 59)), true);
    assert.equal(isUsOvernightEtMs(et(2026, 12, 8, 4, 0, 0)), false);
    assert.equal(isUsOvernightEtMs(et(2026, 12, 4, 16, 0, 0) + 123), false);
  });
  await t('일요일 21:00 첫 세션 야간 · 서머타임(EDT) 경계도 ET 벽시계 기준', () => {
    assert.equal(isUsOvernightEtMs(et(2026, 12, 6, 21, 0)), true);
    assert.equal(isUsOvernightEtMs(et(2026, 7, 7, 20, 0, 0, true)), true);
    assert.equal(isUsOvernightEtMs(et(2026, 7, 7, 19, 59, 59, true)), false);
  });
  await t('strip: 야간 체결이면 last 3필드만 비움 · 정규장·EOD·호가 보존 · 아니면 원본 객체 그대로', () => {
    const rt = { last_price: 999, last_time: new RealDate(et(2026, 12, 6, 21, 20)).toISOString(), last_size: 10, normal_market_hours_last_price: 345.87, eod_close_price: 345.87, bid_price: 1 };
    const s: any = stripOvernightLastTrade(rt);
    assert.equal(s.last_price, null); assert.equal(s.last_time, null); assert.equal(s.last_size, null);
    assert.equal(s.normal_market_hours_last_price, 345.87); assert.equal(s.eod_close_price, 345.87); assert.equal(s.bid_price, 1);
    const post = { ...rt, last_time: new RealDate(et(2026, 12, 4, 19, 59, 50)).toISOString() };
    assert.equal(stripOvernightLastTrade(post), post);
    assert.equal(stripOvernightLastTrade(null), null);
  });
  await t('strip: qualified 야간이면 qualified 2필드도 비움 · 시각 없는 last 는 «지금»이 야간일 때만 비움', () => {
    const q: any = stripOvernightLastTrade({ last_price: 1, last_time: new RealDate(et(2026, 12, 4, 15, 0)).toISOString(), qualified_last_price: 997, qualified_last_time: new RealDate(et(2026, 12, 7, 3, 0)).toISOString() });
    assert.equal(q.qualified_last_price, null); assert.equal(q.qualified_last_time, null); assert.equal(q.last_price, 1);
    const noTime = { last_price: 999, last_time: null, eod_close_price: 100 };
    const a: any = stripOvernightLastTrade(noTime, et(2026, 12, 6, 21, 30));
    assert.equal(a.last_price, null); assert.equal(a.eod_close_price, 100);
    assert.equal(stripOvernightLastTrade(noTime, et(2026, 12, 7, 10, 0)), noTime);
  });
  // ── getTickerSnapshot 통합(벤더·Redis 대역) ──
  process.env.INTRINIO_API_KEY = 'test-key';
  const store = new Map<string, any>();
  const redisPath = require.resolve('../src/services/redisClient');
  (require as any).cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, children: [], paths: [], exports: {
    getFromCache: async (k: string) => (store.has(k) ? store.get(k) : null), setInCache: async (k: string, v: any) => { store.set(k, v); return true; },
    mgetFromCache: async (ks: string[]) => ks.map((k) => (store.has(k) ? store.get(k) : null)) } };
  const FRI = '2026-12-04';
  const base = { eod_close_price: 345.87, eod_close_date: FRI, normal_market_hours_last_price: 345.87, normal_market_hours_last_time: '2026-12-04T21:00:00.000Z',
    last_price: 344.95, last_time: '2026-12-05T00:59:50.000Z', last_size: 100, bid_price: 344.9, ask_price: 345.0, open_price: 347, high_price: 349, low_price: 344,
    market_volume: 34509572, updated_on: '2026-12-05T01:00:00.000Z', source: 'cboe_one_delayed' };
  let rt: any = base;
  const HIST = { stock_prices: [{ date: FRI, close: 345.87, open: 347, high: 349, low: 344, volume: 34509572 }, { date: '2026-12-03', close: 346.85 }, { date: '2026-12-02', close: 340 }] };
  (globalThis as any).fetch = async (url: string) => { const u = String(url); const res = (s: number, b: any) => ({ ok: s < 300, status: s, json: async () => b });
    if (/AAPL\/prices\/realtime/.test(u)) return res(200, rt); if (/AAPL\/prices(\?|$)/.test(u)) return res(200, HIST); return res(404, {}); };
  setNow(RealDate.UTC(2026, 11, 7, 2, 30));   // 일 21:30 ET
  const { getTickerSnapshot } = require('../src/services/intrinioClient');
  await t('일 21:30 · 벤더 마지막 체결이 야간 999 → lastTrade 는 999 가 아님(정규장 종가) · 일봉·등락률은 야간 전과 동일', async () => {
    rt = base; store.clear(); const a = (await getTickerSnapshot('AAPL')).ticker;
    rt = { ...base, last_price: 999, last_time: '2026-12-07T02:20:00.000Z', last_size: 10 }; store.clear(); const b = (await getTickerSnapshot('AAPL')).ticker;
    assert.notEqual(b.lastTrade.p, 999); assert.equal(b.lastTrade.p, 345.87);
    assert.deepEqual(b.day, a.day); assert.deepEqual(b.prevDay, a.prevDay); assert.equal(b.todaysChangePerc, a.todaysChangePerc);
    assert.ok(!JSON.stringify(b).includes('999'));
  });
  await t('마지막 정상값(Redis)에 야간 체결이 남아 있어도 429 때 999 를 내지 않음', async () => {
    store.clear();
    rt = { ...base, last_price: 999, last_time: '2026-12-07T02:20:00.000Z', last_size: 10 };
    store.set('intrinio:snap:lastgood:v1:AAPL', { rt, at: RealDate.UTC(2026, 11, 7, 2, 25) });
    (globalThis as any).fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const s = await getTickerSnapshot('AAPL');
    assert.ok(s?.ticker?.lastTrade, '마지막 정상값 경로로 응답해야 함');
    assert.ok(!JSON.stringify(s).includes('999'));
  });
  await t('월 09:30:05 ET 개장 직후 · 기본·Edge·qualified 가 모두 야간 시각(999·998·997) → 어느 것도 lastTrade·day.c 가 되지 않음', async () => {
    setNow(RealDate.UTC(2026, 11, 7, 14, 30, 5));
    const ov = (h: number, mi: number, sec: number) => new RealDate(et(2026, 12, 7, h, mi, sec)).toISOString();
    const reg = { ...base, normal_market_hours_last_price: null, normal_market_hours_last_time: null, qualified_last_price: 997, qualified_last_time: ov(3, 59, 58),
      last_price: 999, last_time: ov(3, 59, 30), last_size: 5 };
    const edge = { ...reg, last_price: 998, last_time: ov(3, 59, 59), qualified_last_price: null, source: 'equities_edge' };
    (globalThis as any).fetch = async (url: string) => { const u = String(url); const res = (st: number, b: any) => ({ ok: st < 300, status: st, json: async () => b });
      if (/AAPL\/prices\/realtime/.test(u)) return res(200, /source=equities_edge/.test(u) ? edge : reg); if (/AAPL\/prices(\?|$)/.test(u)) return res(200, HIST); return res(404, {}); };
    store.clear();
    const s = (await getTickerSnapshot('AAPL')).ticker;
    for (const bad of [997, 998, 999]) { assert.notEqual(s.lastTrade.p, bad); assert.notEqual(s.day.c, bad); }
    assert.ok(!/99[789]/.test(JSON.stringify({ lt: s.lastTrade, day: s.day, min: s.min })));
  });
  await t('Lambda 어댑터 getTickerSnapshot 도 같은 규칙(일 21:30 야간 999 → lastTrade 999 아님)', async () => {
    setNow(RealDate.UTC(2026, 11, 7, 2, 30));
    const night = { ...base, last_price: 999, last_time: '2026-12-07T02:20:00.000Z', last_size: 10 };
    (globalThis as any).fetch = async (url: string) => { const u = String(url); const res = (st: number, b: any) => ({ ok: st < 300, status: st, json: async () => b });
      if (/AAPL\/prices\/realtime/.test(u)) return res(200, night); if (/AAPL\/prices(\?|$)/.test(u)) return res(200, HIST); return res(404, {}); };
    const L = require('../harvest_lambda/intrinio-adapter.js');
    const r = await L.getTickerSnapshot('AAPL');
    assert.ok(r?.ticker?.lastTrade, 'Lambda 응답');
    assert.notEqual(r.ticker.lastTrade.p, 999);
    assert.ok(!JSON.stringify(r.ticker).includes('999'));
  });
  console.log(`\n✅ overnightLastTrade: ${n}건 통과`);
})().catch((e) => { console.error(e); process.exit(1); });
