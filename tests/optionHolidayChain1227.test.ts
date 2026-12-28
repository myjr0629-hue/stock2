/**
 * 휴장일 날짜로 온 옵션 체인(2026-12-25 · 2027-01-01) — 직전 거래일 체인이 유지되는가. 진짜 intrinioClient·structureService·gammaCache 에
 * 가짜 벤더와 인메모리 Redis 를 붙인다(네트워크·브라우저·env 없음).
 * 실행: node -r ./scripts/offline-test-preload.cjs -r ./scripts/offline-test-typescript.cjs tests/optionHolidayChain1227.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { maxPainGapPct } from '../src/lib/app/maxPainGap';

process.env.INTRINIO_API_KEY = 'test-key';
let pass = 0;
const t = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e: any) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
};

// ── 시계 ──
const RealDate = Date;
let nowMs = RealDate.now();
class FakeDate extends RealDate {
  constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(nowMs); }
  static now() { return nowMs; }
}
(globalThis as any).Date = FakeDate;
const at = (iso: string) => { nowMs = RealDate.parse(iso); };   // 겨울 = ET −05:00

// ── 인메모리 Redis: 구조 판본은 운영과 같은 문(gammaCache)을 지난다 ──
const mem = new Map<string, any>();
const clone = (v: any) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const R = require.resolve('../src/services/redisClient');
const real = require('../src/services/redisClient');
const gammaCache = require('../src/lib/gammaCache');
const raw = async (ks: string[]) => ks.map((k) => (mem.has(k) ? clone(mem.get(k)) : null));
require.cache[R] = { id: R, filename: R, loaded: true, children: [], paths: [], exports: {
  ...real,
  getFromCache: async (k: string) => (await gammaCache.readGammaEditions([k], raw))[0],
  setInCache: async (k: string, v: any) => { mem.set(k, clone(v)); return true; },
  mgetFromCache: async (ks: string[]) => gammaCache.readGammaEditions(ks, raw),
} } as any;

// ── 가짜 벤더: «최신»은 휴장 평일에도 새 날짜를 낸다(거래량 0) ──
const EXPS = ['2026-12-31', '2027-01-08', '2027-01-15', '2027-01-22', '2027-02-19'];
let latest = '2026-12-25';
let datedFails = false;
const HOLIDAYS = ['2026-12-25', '2027-01-01'];
const calls: string[] = [];
(globalThis as any).fetch = async (url: any) => {
  const u = new URL(String(url));
  if (!u.hostname.includes('intrinio.com')) return new Response('not found', { status: 404 });
  const p = u.pathname.replace(/^\//, '');
  if (p.startsWith('options/expirations/')) return Response.json({ expirations: EXPS });
  const m = /^options\/chain\/[A-Z]+\/(\d{4}-\d{2}-\d{2})\/eod$/.exec(p);
  if (!m) return new Response('not found', { status: 404 });
  const asked = u.searchParams.get('date');
  calls.push(asked ?? 'latest');
  if (asked && datedFails) return Response.json({ chain: [] });
  const date = asked ?? latest;
  const chain: any[] = [];
  for (const k of [90, 95, 100, 105, 110]) for (const type of ['call', 'put']) chain.push({
    option: { code: `XYZ${m[1].replace(/-/g, '')}${type[0].toUpperCase()}${k}`, ticker: 'XYZ', expiration: m[1], strike: k, type },
    prices: { date, close: 1, close_bid: 0.9, close_ask: 1.1, mark: 1, volume: HOLIDAYS.includes(date) ? 0 : type === 'call' ? 20 : 10,
      open_interest: 1000 + k * (type === 'call' ? 2 : 3), implied_volatility: 0.4, delta: 0.5, gamma: 0.02, theta: -0.01, vega: 0.05 },
  });
  return Response.json({ chain });
};

const cal = require('../src/lib/marketCalendar');
const H = require('../src/lib/optionHolidayChain');
const I = require('../src/services/intrinioClient');
const S = require('../src/services/optionHolidayChainService');
const { optionFlowBasisDate } = require('../src/lib/app/optionFlowBasis');
const reset = () => { mem.clear(); calls.length = 0; datedFails = false; };

const probe = (chainDate: string, volume: number, weeklyExpiry = '2026-12-31') => ({
  _ts: nowMs, _source: 'lambda-flow-harvest', weeklyExpiry, chainDate, chainDates: { [weeklyExpiry]: chainDate }, expirations: EXPS,
  exactResults: [90, 95, 100, 105, 110].flatMap((k) => ['call', 'put'].map((ct) => ({
    details: { strike_price: k, contract_type: ct, expiration_date: weeklyExpiry }, open_interest: 1000 + k * (ct === 'call' ? 2 : 3),
    greeks: { gamma: 0.02, delta: 0.5 }, implied_volatility: 0.4, day: { volume, close: 1 } }))),
  probeResults: [],
});

(async () => {
  await t('거래일 체인: 벤더 호출은 예전처럼 한 번(날짜 지정 없음)', async () => {
    at('2026-12-22T11:00:00-05:00'); reset(); latest = '2026-12-21';
    await I.getOptionChainSnapshotIntrinio('XYZ', { expiration: '2026-12-31' });
    assert.deepEqual(calls, ['latest']);
  });
  // 시각별 — [시각(ET), 벤더 최신, 써야 할 체인 날짜]
  const moments: [string, string, string, string][] = [
    ['12/24 조기 폐장 전 12:59', '2026-12-24T12:59:00-05:00', '2026-12-23', '2026-12-23'],
    ['12/24 조기 폐장 뒤 13:01', '2026-12-24T13:01:00-05:00', '2026-12-23', '2026-12-23'],
    ['12/24 저녁 새 체인', '2026-12-24T20:30:00-05:00', '2026-12-24', '2026-12-24'],
    ['12/25 휴장 저녁', '2026-12-25T21:00:00-05:00', '2026-12-25', '2026-12-24'],
    ['12/26 토', '2026-12-26T12:00:00-05:00', '2026-12-25', '2026-12-24'],
    ['12/27 일', '2026-12-27T12:00:00-05:00', '2026-12-25', '2026-12-24'],
    ['12/28 월 프리마켓', '2026-12-28T07:00:00-05:00', '2026-12-25', '2026-12-24'],
    ['12/28 월 정규장', '2026-12-28T11:00:00-05:00', '2026-12-25', '2026-12-24'],
    ['12/28 월 저녁 새 체인', '2026-12-28T20:30:00-05:00', '2026-12-28', '2026-12-28'],
    ['1/1 금 휴장', '2027-01-01T21:00:00-05:00', '2027-01-01', '2026-12-31'],
    ['1/2 토', '2027-01-02T12:00:00-05:00', '2027-01-01', '2026-12-31'],
    ['1/3 일', '2027-01-03T12:00:00-05:00', '2027-01-01', '2026-12-31'],
    ['1/4 월 개장 전', '2027-01-04T08:30:00-05:00', '2027-01-01', '2026-12-31'],
    ['1/4 월 정규장', '2027-01-04T10:00:00-05:00', '2027-01-01', '2026-12-31'],
    ['1/4 월 저녁 새 체인', '2027-01-04T20:30:00-05:00', '2027-01-04', '2027-01-04'],
  ];
  for (const [name, when, vendor, want] of moments) await t(`${name}: 벤더 최신 ${vendor} → ${want} 체인·거래량 있음`, async () => {
    at(when); reset(); latest = vendor;
    const exp = cal.pickWeeklyOptionExpiry(EXPS);
    const res = await I.getOptionChainSnapshotIntrinio('XYZ', { expiration: exp });
    assert.ok(res.results.length > 0);
    for (const c of res.results) { assert.equal(c._intrinio.date, want); assert.ok(c.day.volume > 0); }
    assert.equal(await I.probeVendorEodDate(), want, '사전 갱신이 휴장일을 새 판본으로 보지 않는다');
    assert.equal(cal.isRecentOptionSession(want), true, 'ATM 기준가를 얻는 날짜다(IV 스큐)');
    // 수집기 저장본(같은 벤더 날짜)
    const p = probe(vendor, vendor === want ? 7 : 0, exp);
    const got = await S.settleProbeForSession('XYZ', p, { fetch: true });
    assert.equal(got.chainDate, want);
    assert.ok(got.exactResults.every((c: any) => c.day.volume > 0));
    if (vendor === want) assert.equal(got, p, '거래일 저장본은 같은 객체 그대로');
    assert.equal(optionFlowBasisDate({ dataFreshness: { premium: 'EOD', volume: 'EOD', chainDate: vendor } }), want);
  });

  await t('휴장일 체인: 한 번 확인한 뒤에는 거래일을 바로 묻는다(호출 두 배 방지)', async () => {
    at('2027-01-18T12:00:00-05:00'); reset(); latest = '2027-01-01';
    await I.getOptionChainSnapshotIntrinio('XYZ', { expiration: '2027-01-22' });
    assert.deepEqual(calls, ['latest', '2026-12-31']);
    calls.length = 0;
    await I.getOptionChainSnapshotIntrinio('ABC', { expiration: '2027-01-22' });
    assert.deepEqual(calls, ['2026-12-31']);
  });
  await t('거래일 조회가 실패하면: 미결제약정은 남고 거래량은 0 이 아니라 null', async () => {
    at('2027-01-19T12:00:00-05:00'); reset(); latest = '2026-12-25'; datedFails = true;
    const res = await I.getOptionChainSnapshotIntrinio('XYZ', { expiration: '2027-01-22' });
    assert.ok(res.results.every((c: any) => c.open_interest > 0 && c.day.volume === null));
    const got = await S.settleProbeForSession('FAIL', probe('2026-12-25', 0), { fetch: true });
    assert.equal(got.chainDate, '2026-12-24');
    assert.ok(got.exactResults.every((c: any) => c.day.volume === null && c.open_interest > 0));
  });
  await t('같은 종목·거래일은 공급사에 한 번만 묻는다(동시 요청 포함) · fetch 를 켜지 않으면 묻지 않는다', async () => {
    at('2026-12-26T12:00:00-05:00'); reset(); latest = '2026-12-25';
    await S.settleProbeForSession('ONE', probe('2026-12-25', 0));
    assert.equal(calls.length, 0);
    await Promise.all([1, 2, 3].map(() => S.settleProbeForSession('ONE', probe('2026-12-25', 0), { fetch: true })));
    await S.settleProbeForSession('ONE', probe('2026-12-25', 0), { fetch: true });
    assert.deepEqual(calls, ['2026-12-24']);
    const saved = await S.settleProbeForSession('ONE', probe('2026-12-25', 0));
    assert.ok(saved.exactResults.every((c: any) => c.day.volume > 0));
  });

  const structure = require('../src/services/structureService');
  await t('이미 저장된 12/25 구조 판본: 다시 계산하지 않고 12/24 로 읽힌다 · 거래일 판본은 그대로', async () => {
    const stored = { timestamp: 1, data: { chainDate: '2026-12-25', historyChainDate: '2026-12-25', ivSourceDate: '2026-12-25', maxPain: 135, impliedMove: { pct: 3, chainDate: '2026-12-25', session: '2026-12-24' } } };
    const out = gammaCache.settleEdition('structure:v3:XYZ', stored);
    assert.deepEqual([out.data.chainDate, out.data.historyChainDate, out.data.ivSourceDate, out.data.impliedMove.chainDate, out.data.maxPain], ['2026-12-24', '2026-12-24', '2026-12-24', '2026-12-24', 135]);
    const ok = { timestamp: 1, data: { chainDate: '2026-12-24' } };
    assert.equal(gammaCache.settleEdition('structure:v3:XYZ', ok), ok);
  });
  await t('구조 계산: 휴장일 저장본과 거래일 저장본의 맥스페인·벽·미결제약정이 같다 · 저장된 휴장일 판본 위에도 저장된다', async () => {
    const run = async (p: any, prev?: any) => {
      at('2026-12-28T07:00:00-05:00'); mem.clear(); latest = '2026-12-25';
      mem.set('polygon:snapshot:probe:XYZ', p);
      if (prev) mem.set('structure:v3:XYZ', prev);
      const opts: any = { prevChainDate: prev ? (await gammaCache.readGammaEditions(['structure:v3:XYZ'], raw))[0].data.chainDate : null };
      const out = await structure.getStructureData('XYZ', undefined, { price: 100 }, true, opts);
      return out;
    };
    const good = await run({ ...probe('2026-12-24', 7), _ts: RealDate.parse('2026-12-28T06:50:00-05:00') });
    const hol = await run({ ...probe('2026-12-25', 0), _ts: RealDate.parse('2026-12-28T06:50:00-05:00') }, { timestamp: 1, data: { chainDate: '2026-12-25', options_status: 'OK' } });
    assert.equal(good.chainDate, '2026-12-24');
    assert.equal(hol.chainDate, '2026-12-24');
    for (const k of ['maxPain', 'netGex', 'gammaFlipLevel', 'pcr']) assert.deepEqual(hol[k], good[k], k);
    assert.deepEqual(hol.levels, good.levels);
    assert.equal(mem.get('structure:v3:XYZ').data.maxPain, good.maxPain, '새 계산이 «뒤로 간다»로 막히지 않는다');
  });

  // ── 플로우 화면: 결측이면 확신·균형을 말하지 않는다 ──
  const FLOW = 'src/app/[locale]/app-view/flow/page.tsx';
  const src = fs.readFileSync(FLOW, 'utf8');
  const ast = ts.createSourceFile('page.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const decls = new Map<string, ts.Expression>();
  (function visit(n: ts.Node) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !decls.has(n.name.text)) decls.set(n.name.text, n.initializer);
    ts.forEachChild(n, visit);
  })(ast);
  const value = (name: string, ctx: any = {}) => vm.runInNewContext(
    ts.transpileModule(`(${decls.get(name)!.getText(ast)})`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { useMemo: (f: any) => f(), opiExtreme: (o: number) => o >= 70 || o <= 30, maxPainGapPct, ...ctx });
  const copy = value('APP_FLOW_COPY');
  for (const locale of ['ko', 'en', 'ja']) await t(`플로우 ${locale}: 거래량 결측 → 확신 «—»·균형 문구 없음 · 거래량이 있으면 예전과 같다`, () => {
    const flowCopy = copy[locale];
    const base = { flowCopy, locale, opi: 72, compositeScore: 13, squeezeProb: 11, overviewDirection: 'neutral' };
    assert.equal(value('convictionLabel', { ...base, callPct: null }), '—');
    assert.equal(value('convictionLabel', { ...base, callPct: 69.7 }), 'HIGH CONVICTION');
    const miss = value('overviewSignal', { ...base, callPct: null });
    assert.notEqual(miss.body, flowCopy.signals.neutral.body);
    assert.equal(miss.title, '—');
    assert.equal(value('overviewSignal', { ...base, callPct: 50 }), flowCopy.signals.neutral);
    assert.equal(value('overviewSignal', { ...base, callPct: null, overviewDirection: 'bullish' }), flowCopy.signals.bullish);
    const text = (callPct: number | null, pcText: string, premiumBiasLabel: string) =>
      value('regimeInsightText', { ...base, callPct, pcText, premiumBiasLabel, ivRankVal: 1 });
    assert.equal(text(null, '—', '—'), 'IV Rank 1%, P/C —');
    assert.ok(text(69.7, '0.43', flowCopy.callDominant).includes(flowCopy.callDominant));
  });
  await t('플로우 Max Pain 거리 = (현재가 − 맥스페인) ÷ 현재가 (커맨드와 같은 부호)', () => {
    const d = value('mpDiff', { maxPainVal: 135, displayPrice: 141.83 });
    assert.equal(d.toFixed(2), '4.82');
    assert.equal(value('mpDiff', { maxPainVal: 0, displayPrice: 141.83 }), 0);
    assert.equal(value('mpDiff', { maxPainVal: 135, displayPrice: 0 }), 0);
  });
  console.log(`통과 ${pass}`);
  process.exit(process.exitCode ?? 0);
})();
