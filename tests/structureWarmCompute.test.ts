/**
 * 구조 판본 사전 갱신 — 계산 경로의 두 옵션 (2026-10-13). 진짜 structureService·intrinioClient 에 가짜 벤더 응답·인메모리 Redis 를 붙여 돌린다.
 * 실행: node_modules/.bin/ts-node -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/structureWarmCompute.test.ts
 *
 * 지키는 것:
 *   1. expectChainDate — 공급사 최신 날짜보다 이른(또는 날짜 없는) 수집기 프로브는 쓰지 않고 벤더에서 직접 받는다. 날짜가 맞는 프로브는 그대로 쓴다. 옵션이 없으면(기존 호출자) 옛 동작 그대로
 *   2. noPartialStore — 일부 만기가 빠진 부분 체인은 저장하지 않는다(정상 판본을 덮지 않는다). 옵션이 없으면(기존 호출자) 예전처럼 저장
 *   3. refreshStructureForWarm — 위 둘을 싣고, 잠금 키를 scheduleRefresh 와 공유하며, 던지지 않는다. inspectStoredVersions — 판본 정보를 계산 없이 읽는다
 */
import assert from 'node:assert/strict';

process.env.INTRINIO_API_KEY = 'test-key';

let pass = 0;
const t = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e: any) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
};

// ── 인메모리 Redis ──
const mem = new Map<string, any>();
const clone = (v: any) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const R = require.resolve('../src/services/redisClient');
const real = require('../src/services/redisClient');
require.cache[R] = {
  id: R, filename: R, loaded: true, children: [], paths: [],
  exports: {
    ...real,
    getFromCache: async (k: string) => (mem.has(k) ? clone(mem.get(k)) : null),
    setInCache: async (k: string, v: any) => { mem.set(k, clone(v)); return true; },
    mgetFromCache: async (ks: string[]) => ks.map((k) => (mem.has(k) ? clone(mem.get(k)) : null)),
  },
} as any;

// ── 날짜: 오늘 기준 앞으로의 금요일 둘 ──
let E1 = ''; let E2 = '';
{
  const f = (n: number) => { let d = new Date(Date.now() + n * 86400000); while (d.getUTCDay() !== 5) d = new Date(d.getTime() + 86400000); return d.toISOString().slice(0, 10); };
  E1 = f(2); const e2d = new Date(Date.parse(E1 + 'T00:00:00Z') + 7 * 86400000); E2 = e2d.toISOString().slice(0, 10);
}
const STRIKES = [90, 95, 100, 105, 110];
const VENDOR_DATE = '2026-10-09';

// ── 가짜 벤더 ──
let missingExp: string | null = null; // 이 만기의 체인은 빈 응답으로
let nullOiStrikes = 0;               // 앞에서부터 이 개수의 행사가는 OI 를 null 로(신규 상장 행사가 모양)
let deadFarStrikes: number[] = [];
let activeFarNull: number[] = [];
let farSides = ['call', 'put'];
let markOnlyNull: number[] = [];     // 같은 행사가 계약을 OI·거래·종가·호가 없이 EOD mark 만 남긴 모양으로 바꾼다    // 먼 행사가인데 거래·호가가 있고 OI 만 빠진 계약   // 월물의 옛 행사가 모양 — 거래·호가·OI 없이 목록에만 있는 먼 행사가(12/12 NVDA $490~$2,500)
const intrinioCalls: string[] = [];
(globalThis as any).fetch = async (url: any) => {
  const u = new URL(String(url));
  if (!u.hostname.includes('intrinio.com')) return new Response('not found', { status: 404 });
  const p = u.pathname.replace(/^\//, '');
  intrinioCalls.push(p);
  if (p.startsWith('options/expirations/')) return Response.json({ expirations: [E1, E2] });
  let m = /^options\/chain\/[A-Z]+\/(\d{4}-\d{2}-\d{2})\/eod$/.exec(p);
  if (m) {
    const exp = m[1];
    if (exp === missingExp) return Response.json({ chain: [] });
    const chain: any[] = [];
    for (const k of STRIKES) for (const type of ['call', 'put']) {
      chain.push({
        option: { code: `XYZ${exp.replace(/-/g, '')}${type[0].toUpperCase()}${k}`, ticker: 'XYZ', expiration: exp, strike: k, type },
        prices: { date: VENDOR_DATE, close: 1, close_bid: 0.9, close_ask: 1.1, mark: 1, volume: 10, open: 1, high: 1, low: 1, open_interest: STRIKES.indexOf(k) < nullOiStrikes && type === 'call' ? null : 1000 + k * (type === 'call' ? 2 : 3), implied_volatility: 0.4, delta: 0.5, gamma: 0.02, theta: -0.01, vega: 0.05 },
      });
    }
    for (const c of chain) if (markOnlyNull.includes(c.option.strike)) c.prices = { date: VENDOR_DATE, close: null, close_bid: null, close_ask: null, mark: 1, volume: null, open: null, high: null, low: null, open_interest: null };
    for (const k of activeFarNull) for (const type of farSides) {
      chain.push({
        option: { code: `XYZ${exp.replace(/-/g, '')}${type[0].toUpperCase()}${k}`, ticker: 'XYZ', expiration: exp, strike: k, type },
        prices: { date: VENDOR_DATE, close: 0.5, close_bid: 0.4, close_ask: 0.6, mark: 0.5, volume: 5, open: 0.5, high: 0.5, low: 0.5, open_interest: null },
      });
    }
    for (const k of deadFarStrikes) for (const type of ['call', 'put']) {
      chain.push({
        option: { code: `XYZ${exp.replace(/-/g, '')}${type[0].toUpperCase()}${k}`, ticker: 'XYZ', expiration: exp, strike: k, type },
        prices: { date: VENDOR_DATE, close: null, close_bid: null, close_ask: null, mark: null, volume: null, open: null, high: null, low: null, open_interest: null },
      });
    }
    return Response.json({ chain });
  }
  if (p.startsWith('options/greeks/by_ticker/')) return Response.json({ contracts: [], next_page: null });
  return new Response('not found', { status: 404 });
};

const SS = require('../src/services/structureService') as typeof import('../src/services/structureService');

/** 수집기 프로브(슬림) — chainDate 를 바꿔 가며 쓴다 */
function putProbe(chainDate: string | null) {
  const exactResults: any[] = [];
  for (const k of STRIKES) for (const type of ['call', 'put']) {
    exactResults.push({
      details: { strike_price: k, contract_type: type, expiration_date: E1 },
      strike_price: k, contract_type: type, open_interest: 500 + k, implied_volatility: 0.4,
      greeks: { gamma: 0.02, implied_volatility: 0.4 }, day: { volume: 10, close: 1 }, last_quote: { midpoint: 1 },
    });
  }
  mem.set('polygon:snapshot:probe:XYZ', {
    probeResults: exactResults, exactResults, expirations: [E1, E2], weeklyExpiry: E1,
    chainDate, chainDates: chainDate ? { [E1]: chainDate } : {}, _ts: Date.now(), _ticker: 'XYZ', _source: 'lambda-flow-harvest', greeksSource: 'eod',
  });
}
const SPOT = { price: 100, prevClose: 99 };
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const log = console.log, warn = console.warn, err = console.error;
  console.log = () => { }; console.warn = () => { }; console.error = () => { };
  try { return await fn(); } finally { console.log = log; console.warn = warn; console.error = err; }
};

(async () => {
  console.log('1. expectChainDate — 프로브 거름');
  await t('옵션 없음(기존 호출자): 날짜 없는 프로브도 그대로 쓴다 — 벤더 호출 0', async () => {
    mem.clear(); intrinioCalls.length = 0; putProbe(null);
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, {}));
    assert.equal(d.debug.chainSource, 'lambda-probe');
    assert.equal(intrinioCalls.filter((x) => x.startsWith('options/chain')).length, 0);
  });
  await t('expectChainDate: 날짜 없는 프로브는 거르고 벤더 직접 — 체인 날짜가 판본에 실린다', async () => {
    mem.clear(); intrinioCalls.length = 0; putProbe(null);
    const run: any = { expectChainDate: VENDOR_DATE };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(d.debug.chainSource, 'vendor-direct');
    assert.equal(d.chainDate, VENDOR_DATE);
    assert.ok(intrinioCalls.some((x) => x.startsWith('options/chain')));
  });
  await t('expectChainDate: 공급사 날짜보다 이른 프로브(10/8)도 거른다', async () => {
    mem.clear(); intrinioCalls.length = 0; putProbe('2026-10-08');
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, { expectChainDate: VENDOR_DATE }));
    assert.equal(d.debug.chainSource, 'vendor-direct');
    assert.equal(d.chainDate, VENDOR_DATE);
  });
  await t('expectChainDate: 날짜가 맞는 프로브(10/9)는 그대로 쓴다 — 벤더 호출 0', async () => {
    mem.clear(); intrinioCalls.length = 0; putProbe(VENDOR_DATE);
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, { expectChainDate: VENDOR_DATE }));
    assert.equal(d.debug.chainSource, 'lambda-probe');
    assert.equal(d.chainDate, VENDOR_DATE);
    assert.equal(intrinioCalls.filter((x) => x.startsWith('options/chain')).length, 0);
  });

  console.log('2. noPartialStore — 부분 체인 저장 거름');
  await t('옵션 없음(기존 호출자): 한 만기가 빠진 체인도 예전처럼 저장한다', async () => {
    mem.clear(); missingExp = E2;
    const run: any = {};
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(run.stored, true);
    assert.ok(mem.get('structure:v3:XYZ'));
    assert.equal(d.options_status, 'OK');
  });
  await t('noPartialStore: 한 만기가 빠지면 저장하지 않는다 — 있던 정상 판본을 덮지 않는다', async () => {
    mem.clear(); missingExp = E2;
    mem.set('structure:v3:XYZ', { data: { sentinel: 'good-version', chainDate: '2026-10-08' }, timestamp: 1 });
    const run: any = { noPartialStore: true };
    await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(run.stored, false);
    assert.equal(mem.get('structure:v3:XYZ').data.sentinel, 'good-version');
  });
  await t('noPartialStore: 체인이 완전하면 저장한다', async () => {
    mem.clear(); missingExp = null;
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(run.stored, true);
    assert.equal(mem.get('structure:v3:XYZ').data.chainDate, VENDOR_DATE);
    assert.equal(d.partial, false);
  });

  await t('noPartialStore: 일부 계약의 OI 가 null(oi_missing, 20% 미만)인 정상 체인은 저장한다 — 10/12 저녁 첫 실행에서 이 경우를 막아 헛호출이 됐다', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 1; // 계약 10개 중 1개 = 10%
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    nullOiStrikes = 0;
    assert.equal(d.partial, true);
    assert.ok(/^oi_missing/.test(d.partialReason), d.partialReason);
    assert.equal(d.options_status, 'OK');
    assert.equal(run.stored, true);
    assert.ok(mem.get('structure:v3:XYZ'));
  });
  await t('noPartialStore: OI null 이 20% 이상이면 상태가 OK 가 아니므로 저장하지 않는다', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 3; // 10개 중 3개 = 30%
    mem.set('structure:v3:XYZ', { data: { sentinel: 'good-version', chainDate: '2026-10-08' }, timestamp: 1 });
    const run: any = { noPartialStore: true };
    await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    nullOiStrikes = 0;
    assert.notEqual(run.stored, true, '상태 PENDING — 성공 분기로 가지 않아 저장하지 않는다');
    assert.equal(mem.get('structure:v3:XYZ').data.sentinel, 'good-version');
  });

  await t('[12/12] 월물의 빈 먼 행사가(OI null, 현재가 2배 밖)는 결측 비율에서 빼고 레벨을 낸다 — 근처 계약 결측 0이면 OK', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 0; deadFarStrikes = [300, 350, 400, 450, 500, 600, 700, 800]; // 16/26 = 62% null, 전부 2× 밖
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    deadFarStrikes = [];
    assert.equal(d.options_status, 'OK');
    assert.ok(/^oi_missing:16\//.test(d.partialReason), d.partialReason);   // 결측은 사실대로 밝힌다
    assert.ok(d.maxPain > 0, 'MAX PAIN 이 나온다');
    assert.equal(run.stored, true);
  });
  await t('[12/12] 거래·호가가 있는 먼 계약의 OI 결측은 빈 행이 아니다 — 예전처럼 세서 막는다(정상 판본 보호)', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 0; activeFarNull = [205, 210];   // 10 + 4 중 4 null(29%), 거래 있음
    mem.set('structure:v3:XYZ', { data: { sentinel: 'good-version', chainDate: '2026-10-08' }, timestamp: 1 });
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    activeFarNull = [];
    assert.notEqual(d.options_status, 'OK');
    assert.notEqual(run.stored, true);
    assert.equal(mem.get('structure:v3:XYZ').data.sentinel, 'good-version');
  });
  await t('[12/12] 수집기 슬림 판본(중간값만, bid·ask 없음)의 OI 결측은 빈 행이 아니다 — 예전처럼 막는다', async () => {
    mem.clear(); missingExp = null; putProbe(null);
    const pr = mem.get('polygon:snapshot:probe:XYZ');
    for (const c of pr.exactResults.slice(0, 3)) { c.open_interest = null; c.day = { volume: 0, close: 0 }; c.last_quote = { midpoint: 1.2 }; }   // 10 중 3 = 30%
    pr.probeResults = pr.exactResults; mem.set('polygon:snapshot:probe:XYZ', pr);
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, {}));
    assert.notEqual(d.options_status, 'OK');
  });
  await t('[12/12] 수집기 슬림 판본: 실시간 합성가 중간값만 남은 계약도 빈 행이 아니다 — 막는다', async () => {
    mem.clear(); missingExp = null; putProbe(null);
    const pr = mem.get('polygon:snapshot:probe:XYZ');
    for (const c of pr.exactResults.slice(0, 3)) { c.open_interest = null; c.day = { volume: 0, close: 0 }; c.last_quote = { midpoint: 1.2 }; c._quoteSource = 'live'; }
    pr.probeResults = pr.exactResults; mem.set('polygon:snapshot:probe:XYZ', pr);
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, {}));
    assert.notEqual(d.options_status, 'OK');
  });
  await t('[12/12] 공급사 직접 경로: EOD mark 만 있는 OI 결측 계약은 빈 행이 아니다 — 막는다', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 0; markOnlyNull = [95, 100];   // 근처 2행사가×2 = 4건 OI null, EOD mark 만 있음
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    markOnlyNull = [];
    assert.notEqual(d.options_status, 'OK');
    assert.notEqual(run.stored, true);
  });
  await t('[12/12] 근처 계약 결측 20% 이상은 먼 빈 행사가가 있어도 예전처럼 막는다', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 3; deadFarStrikes = [300, 400];
    const run: any = { noPartialStore: true };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    nullOiStrikes = 0; deadFarStrikes = [];
    assert.notEqual(d.options_status, 'OK');
    assert.notEqual(run.stored, true);
  });

  await t('[12/23] 지금 판본보다 이른 날짜의 프로브는 쓰지 않고 벤더에서 직접 받아 저장한다', async () => {
    mem.clear(); missingExp = null; putProbe('2026-10-07');
    const run: any = { prevStatus: 'OK', prevChainDate: '2026-10-08' };
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(d.chainDate, VENDOR_DATE);
    assert.equal(run.stored, true);
  });
  // 12/23 운영: 주가 급락 다음 날 새 행사가(NVDA 46/216·COIN 58/124)를 결측으로 세어 종목 전체가 하루 전 판본에 머물렀다
  const LISTED = [101, 102, 103, 104, 106];
  const withPrev = (over: any = {}) => ({ prevStatus: 'OK', prevChainDate: '2026-10-08', prevStrikes: { expiration: E1, withOi: STRIKES }, ...over });
  await t('[12/23] 직전 판본에 없던 새 행사가는 결측으로 세지 않는다 — 비율이 커도 저장하고 부분 입력은 밝힌다', async () => {
    mem.clear(); missingExp = null; nullOiStrikes = 0; activeFarNull = [101, 102, 103];   // 16 중 6(38%)
    const run: any = withPrev();
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.equal(d.options_status, 'OK');
    assert.equal(run.stored, true);
    assert.ok(/^oi_missing:6\//.test(d.partialReason), d.partialReason);
    activeFarNull = [];
  });
  await t('[12/23] 직전 판본에 OI 가 있던 행사가의 결측은 새 상장이 아니다 — 막는다', async () => {
    mem.clear(); activeFarNull = LISTED;
    const run: any = withPrev({ prevStrikes: { expiration: E1, withOi: [...STRIKES, ...LISTED] } });
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.notEqual(d.options_status, 'OK');
    assert.notEqual(run.stored, true);
    activeFarNull = [];
  });
  await t('[12/23] 만기가 바뀌어 비교할 판본이 없으면 5개 행사가 이상이 전부 콜·풋 쌍으로 빌 때만 새 상장', async () => {
    for (const [strikes, calls, ok] of [[LISTED, 0, true], [LISTED.slice(0, 4), 0, false], [LISTED, 1, false]] as const) {
      mem.clear(); activeFarNull = [...strikes]; nullOiStrikes = calls;
      const run: any = withPrev({ prevStrikes: { expiration: '2026-01-02', withOi: STRIKES } });
      const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
      assert.equal(d.options_status === 'OK', ok, strikes.length + '/' + calls);
    }
    activeFarNull = []; nullOiStrikes = 0;
  });
  await t('[12/23 야간 검토] 비교할 판본이 없고 풋만 온 행사가는 새 상장이 아니다 — 잘린 체인일 수 있어 막는다', async () => {
    mem.clear(); activeFarNull = LISTED; farSides = ['put'];
    const run: any = withPrev({ prevStrikes: undefined });
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.notEqual(d.options_status, 'OK');
    assert.notEqual(run.stored, true);
    activeFarNull = []; farSides = ['call', 'put'];
  });
  await t('[12/23] 새 행사가가 너무 많아 남은 계약이 40% 미만이면 막는다', async () => {
    mem.clear(); activeFarNull = [101, 102, 103, 104, 106, 107, 108, 109];   // 26 중 16(62%)
    const run: any = withPrev();
    const d: any = await quiet(() => SS.getStructureData('XYZ', null, SPOT, true, run));
    assert.notEqual(d.options_status, 'OK');
    activeFarNull = [];
  });

  console.log('3. refreshStructureForWarm · inspectStoredVersions');
  await t('refreshStructureForWarm — 날짜 없는 프로브가 있어도 벤더 직접으로 새 판본을 저장하고 결과를 돌려준다', async () => {
    mem.clear(); missingExp = null; putProbe(null);
    // 이 경로는 현재가를 직접 받는다(주입 없음) — 가짜 벤더가 가격 엔드포인트를 안 주므로 가격은 0 → 판본이 못 만들어질 수 있다. 여기서는 던지지 않고 결과를 돌려주는지만 본다.
    const r = await quiet(() => SS.refreshStructureForWarm('XYZ', { expectChainDate: VENDOR_DATE }));
    assert.equal(r.ticker, 'XYZ');
    assert.ok(['stored', 'not-stored'].includes(r.outcome), r.outcome);
    assert.ok(r.ms >= 0);
  });
  await t('refreshStructureForWarm — scheduleRefresh 와 같은 잠금 키(structure:refresh:{T}): 방금 건 잠금이 있으면 건너뛴다', async () => {
    mem.clear(); mem.set('structure:refresh:LOCKD', Date.now());
    const r = await SS.refreshStructureForWarm('LOCKD', { expectChainDate: VENDOR_DATE, minLockMs: 60_000 });
    assert.equal(r.outcome, 'skipped-lock');
  });
  await t('refreshStructureForWarm — 던지지 않는다(안쪽 오류는 error 결과로)', async () => {
    const real = (globalThis as any).fetch;
    (globalThis as any).fetch = async () => { throw new Error('boom'); };
    try {
      mem.clear();
      const r = await quiet(() => SS.refreshStructureForWarm('ERRT', { expectChainDate: VENDOR_DATE }));
      assert.ok(['error', 'not-stored'].includes(r.outcome), r.outcome);
    } finally { (globalThis as any).fetch = real; }
  });
  await t('inspectStoredVersions — 판본 정보(체인 날짜·시각·상태·옛 모양)를 계산·갱신 예약 없이 읽는다', async () => {
    mem.clear(); intrinioCalls.length = 0;
    mem.set('structure:v3:AAA', { data: { chainDate: VENDOR_DATE, options_status: 'OK', expiration: E1, structure: { gexCum: [1, 2] } }, timestamp: 12345 });
    mem.set('structure:v3:BBB', { data: { chainDate: null, options_status: 'OK', expiration: E1, structure: { strikes: [1] } }, timestamp: 777 }); // gexCum 없음 = 옛 모양
    const m = await SS.inspectStoredVersions(['AAA', 'BBB', 'CCC']);
    assert.ok(m);
    assert.deepEqual(m!.get('AAA'), { hasVersion: true, chainDate: VENDOR_DATE, timestamp: 12345, status: 'OK', usable: true, legacy: false });
    assert.equal(m!.get('BBB')!.legacy, true);
    assert.equal(m!.get('BBB')!.chainDate, null);
    assert.equal(m!.get('CCC')!.hasVersion, false);
    assert.equal(m!.get('CCC')!.usable, false);
    assert.equal(intrinioCalls.length, 0);
  });

  console.log(`\n${process.exitCode ? '실패 있음' : '전부 통과'} — ${pass}건 통과`);
  process.exit(process.exitCode ?? 0);
})();
