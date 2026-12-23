/**
 * 발표가 끝난 뒤 확인 목록에 들어온 종목(MU 12/17)도 채점표에 실리게 — 예상 변동폭 되살리기 (2026-12-24)
 * 실행: node -r ./scripts/offline-test-preload.cjs -r ./scripts/offline-test-typescript.cjs tests/earningsExpectedBackfill1224.test.ts
 */
import assert from 'node:assert/strict';

process.env.EC2_REDIS_PROXY_KEY = 'test-proxy';
const store = new Map<string, any>();
(globalThis as any).fetch = async (url: string, init?: { method?: string; body?: string }) => {
  const u = new URL(url);
  if (u.pathname === '/get') return Response.json({ result: store.get(u.searchParams.get('key') || '') ?? null });
  if (u.pathname === '/mget') {
    const keys = (u.searchParams.get('keys') || '').split(',').filter(Boolean).map(decodeURIComponent);
    return Response.json({ results: keys.map((k) => store.get(k) ?? null) });
  }
  if (u.pathname === '/set' && init?.method === 'POST') { const b = JSON.parse(init.body || '{}'); store.set(b.key, b.value); return Response.json({ ok: true }); }
  return new Response('not found', { status: 404 });
};
const B = require('../src/services/earningsExpectedBackfill') as typeof import('../src/services/earningsExpectedBackfill');
const SVC = require('../src/services/earningsActualsService') as typeof import('../src/services/earningsActualsService');
const SC = require('../src/lib/earnings/earningsScorecard') as typeof import('../src/lib/earnings/earningsScorecard');

let n = 0;
const ta = async (name: string, fn: () => Promise<void>) => { store.clear(); await fn(); n++; console.log(`  ✓ ${name}`); };
const ms = (iso: string) => Date.parse(iso);
const NOW = ms('2026-12-23T21:55:00Z');   // 12/23 16:55 ET — 반응일(12/18) 한참 뒤
const MU = { ticker: 'MU', date: '2026-12-17', hour: 'amc' as const };
const leg = (type: 'call' | 'put', strike: number, bid: number, ask: number, exp = '2026-12-18', date = '2026-12-17') => ({
  details: { contract_type: type, strike_price: strike, expiration_date: exp, ticker: `${type}${strike}` },
  last_quote: { bid, ask }, day: { close: (bid + ask) / 2 }, _intrinio: { date, bid, ask, close: (bid + ask) / 2 },
});
const chainOf = (rows: any[], extra: object = {}) => async () => ({ results: rows, ...extra });
const good = [leg('call', 100, 5, 5.2), leg('put', 100, 4.8, 5), leg('call', 110, 1, 1.2), leg('put', 110, 11, 11.2)];
const deps = (over: Partial<import('../src/services/earningsExpectedBackfill').BackfillDeps> = {}) => ({
  closeOn: async () => 100, expirations: async () => ['2026-12-18', '2026-12-24', '2027-01-15'], chain: chainOf(good), ...over,
});
const entry = (ticker: string, date: string, hour: 'amc' | 'bmo') => ({ ticker, date, hour, sourceKind: 'company-pr' as const, sourceUrl: 'https://example.com', announcedOn: '', verifiedAt: '', quote: 'x' });

(async () => {
  await ta('기준 세션 날짜로 체인을 부르고, 이미 지난 첫 만기로 계산한다', async () => {
    let asked: any = null;
    const r = await B.backfillExpectedFromEodChain(MU, deps({ chain: async (_t, o) => { asked = o; return { results: good }; } }), NOW);
    assert.deepEqual(asked, { expiration: '2026-12-18', underlyingPrice: 100, date: '2026-12-17' });
    assert.ok(r.snap, r.why); assert.equal(r.snap!.pct, 10); assert.equal(r.snap!.session, '2026-12-17');
    assert.equal(r.snap!.expiry, '2026-12-18'); assert.equal(r.snap!.src, 'eod-chain'); assert.equal(r.snap!.method, 'monthly');
  });
  await ta('추측하지 않는다 — 다른 날짜 체인·잘린 체인·종가 없음·월물뿐이면 비운다', async () => {
    const why = async (o: any) => (await B.backfillExpectedFromEodChain(MU, deps(o), NOW)).why;
    assert.equal(await why({ chain: chainOf(good.map((x) => ({ ...x, _intrinio: { ...x._intrinio, date: '2026-12-22' } }))) }), 'chain_date_mismatch');
    assert.equal(await why({ chain: chainOf(good, { expirationsTruncated: ['2026-12-18'] }) }), 'chain_failed');
    assert.equal(await why({ closeOn: async () => null }), 'no_base_close');
    assert.equal(await why({ expirations: async () => null }), 'expirations_failed');
    assert.equal(await why({ expirations: async () => ['2026-12-18', '2027-01-15'] }), 'monthly_only');
  });
  const bars = async (_t: string, _f: string, _to: string) => [{ date: '2026-12-17', close: 100 }, { date: '2026-12-18', close: 112 }];
  const base = { runLock: async () => 'ok' as const, readObservation: async () => null, bars, fmp: bars };
  await ta('늦게 들어온 MU 가 한 회차 만에 채점표의 완전한 쌍이 된다', async () => {
    const r = await SVC.runActualsCycle({ nowMs: NOW, list: [entry('MU', '2026-12-17', 'amc')], deps: { ...base, backfillExpected: (c) => B.backfillExpectedFromEodChain(c, deps(), NOW) } });
    assert.deepEqual(r.expectedSaved, ['MU|2026-12-17:10']); assert.equal(r.actualsSaved.length, 1);
    const pair = SC.scorecardPairOf(store.get('earnings:actuals:v1:MU:2026-12-17'), NOW);
    assert.equal(pair?.row.expectedPct, 10); assert.equal(pair?.row.actualPct, 12); assert.equal(pair?.row.beyond, true);
  });
  await ta('반응일 마감 전에는 되살리기를 부르지 않는다 · 저장된 값은 덮지 않는다', async () => {
    let calls = 0;
    const backfillExpected = async () => { calls++; return { why: 'x' } as const; };
    await SVC.runActualsCycle({ nowMs: ms('2026-12-18T11:20:00Z'), list: [entry('MU', '2026-12-17', 'amc')], deps: { ...base, backfillExpected } });
    assert.equal(calls, 0);
    store.set('earnings:actuals:v1:NKE:2026-12-17', { v: 1, ticker: 'NKE', date: '2026-12-17', hour: 'amc', at: NOW, actual: null,
      expected: { pct: 7.4, method: 'monthly', straddlePct: 7.4, expiry: '2026-12-18', session: '2026-12-17', basis: 'eod', strike: 34, straddle: 2.53, spot: 34.01, capturedAt: NOW - 1000, src: 'page' } });
    await SVC.runActualsCycle({ nowMs: NOW, list: [entry('NKE', '2026-12-17', 'amc')], deps: { ...base, backfillExpected } });
    assert.equal(calls, 0); assert.equal(store.get('earnings:actuals:v1:NKE:2026-12-17').expected.pct, 7.4);
  });
  await ta('한 회차 최대 2종목 · 실패는 사유만 남기고 actual 은 저장된다', async () => {
    let calls = 0;
    const list = ['AA', 'BB', 'CC'].map((x) => entry(x, '2026-12-17', 'amc'));
    const r = await SVC.runActualsCycle({ nowMs: NOW, list, deps: { ...base, backfillExpected: async () => { calls++; throw new Error('vendor'); } } });
    assert.equal(calls, 2); assert.equal(r.actualsSaved.length, 3); assert.deepEqual(r.expectedSaved, []);
    assert.equal(r.skipped.filter((x) => x.reason.startsWith('expected:backfill_error')).length, 2);
  });
  console.log(`earningsExpectedBackfill1224: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
