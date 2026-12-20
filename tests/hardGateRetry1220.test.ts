/**
 * ★12/20 신규 관문 — 청크 선로딩(같은 약속 재사용)과 같은 세션 1회 재시도(관문 회차·설정 실패/시간 초과만).
 * src/lib/app/gateChunk.ts · src/lib/app/hardGateRetry.ts · src/lib/app/hardGate.ts(retryHardGateConfig)
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChunkLoader, gatePrefetchBucket } from '../src/lib/app/gateChunk';
import { createGateRetry, gateRetryBlocked, gateRetryKind, GATE_RETRY_DELAY_MS, type GateRetryEnv } from '../src/lib/app/hardGateRetry';
import type { HardGateRun } from '../src/lib/app/hardGateDelay';
import { paywallMounted, resetPaywallPresenceForTest } from '../src/lib/app/paywallPresence';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const runOf = (count: number | null, ageMs = 0): HardGateRun => ({ count, at: 1_000 + ageMs, markedAt: 1_000 });
const on3 = { on: true, delay: 3 };
const failed = { on: false, delay: 3, readFailed: true as const };

test('선로딩과 판정이 같은 import 약속을 쓴다(한 번만 받는다) · 비콘은 실행당 1번', async () => {
  let loads = 0;
  let resolve!: (m: { mod: number }) => void;
  const loader = createChunkLoader(() => { loads++; return new Promise<{ mod: number }>(r => { resolve = r; }); });
  const beacons: string[] = [];
  let clock = 0;
  const prefetched = loader.prefetch(src => beacons.push(src), () => clock);
  assert.ok(prefetched);
  const judged = loader.get();
  assert.equal(judged, prefetched);
  assert.equal(loader.prefetch(src => beacons.push(src), () => clock), null);   // 두 번째 선로딩은 없음
  assert.equal(loads, 1);
  clock = 2500;
  resolve({ mod: 1 });
  assert.deepEqual(await judged, { mod: 1 });
  await flush();
  assert.deepEqual(beacons, ['hg_pf_start', 'hg_pf_2to5']);
  assert.equal(loader.get(), judged);
  assert.equal(loads, 1);
  for (const src of beacons) assert.ok(isFunnelSrc(src));
  assert.deepEqual([0, 1999, 2000, 4999, 5000, 7999, 8000, 120_000].map(gatePrefetchBucket),
    ['hg_pf_lt2', 'hg_pf_lt2', 'hg_pf_2to5', 'hg_pf_2to5', 'hg_pf_5to8', 'hg_pf_5to8', 'hg_pf_8p', 'hg_pf_8p']);
});

test('청크 실패면 선로딩은 실패 비콘, 다음 판정은 새로 받는다', async () => {
  let loads = 0;
  const loader = createChunkLoader(() => ++loads === 1 ? Promise.reject(Error('chunk')) : Promise.resolve('ok'));
  const beacons: string[] = [];
  const first = loader.prefetch(src => beacons.push(src));
  await assert.rejects(first!);
  await flush();
  assert.deepEqual(beacons, ['hg_pf_start', 'hg_pf_fail']);
  assert.equal(await loader.get(), 'ok');
  assert.equal(loads, 2);
});

test('재시도 대상 — 관문 회차에서 «설정 실패·저장값 없음» 또는 «시간 초과»만', () => {
  for (const platform of ['android', 'ios']) {
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: failed, unresolved: true, timedOut: false }), 'cfg');
    assert.equal(gateRetryKind({ run: runOf(7), platform, config: failed, unresolved: true, timedOut: false }), 'cfg');
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: on3, unresolved: false, timedOut: true }), 'to');
    // 저장값(24시간)으로 판정했으면 설정 재시도는 없다 · 설정 성공·시간 초과 아님도 없다
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: failed, unresolved: false, timedOut: false }), null);
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: on3, unresolved: false, timedOut: false }), null);
    // 스위치 꺼짐(확정)은 시간 초과여도 없음
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: { on: false, delay: 3 }, unresolved: false, timedOut: true }), null);
    // 설정 도착 전
    assert.equal(gateRetryKind({ run: runOf(3), platform, config: null, unresolved: true, timedOut: true }), null);
  }
  assert.equal(gateRetryKind({ run: runOf(3), platform: 'web', config: failed, unresolved: true, timedOut: true }), null);
  assert.equal(gateRetryKind({ run: null, platform: 'android', config: failed, unresolved: true, timedOut: true }), null);
});

test('1~2회차·횟수 모름은 어떤 조건에서도 재시도하지 않는다(delay 1·72시간 경과 포함)', () => {
  for (const count of [1, 2, null]) for (const platform of ['android', 'ios']) {
    for (const ageMs of [0, 73 * 3600_000]) {
      for (const config of [failed, on3, { on: true, delay: 1 }, { on: true, delay: 2 }]) {
        for (const timedOut of [false, true]) {
          assert.equal(gateRetryKind({ run: runOf(count, ageMs), platform, config, unresolved: true, timedOut }), null,
            `count=${count} ${platform} age=${ageMs} ${JSON.stringify(config)} timedOut=${timedOut}`);
        }
      }
    }
  }
});

function fakeEnv(current: () => HardGateRun | null) {
  const timers = new Map<object, { at: number; fn: () => void }>();
  const reports: string[] = [];
  const listeners = new Set<() => void>();
  let now = 0;
  let visible = true;
  const env: GateRetryEnv = {
    setTimeout(fn, ms) { const id = {}; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { timers.delete(id as object); },
    visible: () => visible,
    whenVisible(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    current,
    report: src => reports.push(src),
  };
  return {
    env, reports, listeners,
    get pending() { return timers.size; },
    tick(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at <= now && timers.delete(id)) timer.fn();
      }
    },
    setVisible(value: boolean) { visible = value; if (value) for (const fn of [...listeners]) fn(); },
  };
}

test('재시도는 실행(세션)당 한 번 — 25초 뒤 한 번 부르고 결과도 한 번만 센다', () => {
  const run = runOf(3);
  const retry = createGateRetry();
  const f = fakeEnv(() => run);
  let fired = 0;
  assert.equal(retry.schedule(run, 'cfg', () => { fired++; return true; }, f.env), true);
  assert.deepEqual(f.reports, ['hg_rt_cfg']);
  // 같은 세션의 두 번째 예약(다른 종류·다른 회차 포함)은 없다
  assert.equal(retry.schedule(run, 'to', () => { fired++; return true; }, f.env), false);
  assert.equal(retry.schedule(runOf(4), 'cfg', () => { fired++; return true; }, f.env), false);
  f.tick(GATE_RETRY_DELAY_MS - 1);
  assert.equal(fired, 0);
  f.tick(1);
  assert.equal(fired, 1);
  assert.equal(retry.kind(run), 'cfg');
  assert.equal(retry.begin(run, 21_000), true);
  assert.equal(retry.judging(run), true);
  assert.equal(retry.begin(run, 21_000), false);
  assert.equal(retry.settle(run, 'open'), true);
  assert.equal(retry.settle(run, 'fail'), false);
  assert.equal(retry.judging(run), false);
  f.tick(60_000);
  assert.equal(fired, 1);
  assert.deepEqual(f.reports, ['hg_rt_cfg', 'hg_rt_open']);
  for (const src of f.reports) assert.ok(isFunnelSrc(src));
});

test('백그라운드면 앞으로 돌아올 때까지 미루고, 회차가 바뀌었으면 gone · 판정이 끝나지 않으면 감시 시간 뒤 fail', () => {
  let current: HardGateRun | null = runOf(3);
  const run = current;
  const retry = createGateRetry();
  const f = fakeEnv(() => current);
  let fired = 0;
  retry.schedule(run, 'to', () => { fired++; return true; }, f.env);
  f.setVisible(false);
  f.tick(GATE_RETRY_DELAY_MS);
  assert.equal(fired, 0);
  assert.equal(f.listeners.size, 1);
  f.setVisible(true);
  assert.equal(fired, 1);
  assert.equal(f.listeners.size, 0);
  retry.begin(run, 21_000);
  f.tick(20_999);
  assert.deepEqual(f.reports, ['hg_rt_to']);
  f.tick(1);
  assert.deepEqual(f.reports, ['hg_rt_to', 'hg_rt_fail']);

  const other = createGateRetry();
  const g = fakeEnv(() => current);
  other.schedule(run, 'cfg', () => { fired++; return true; }, g.env);
  current = runOf(4);   // 31분 넘는 복귀로 새 회차
  g.tick(GATE_RETRY_DELAY_MS);
  assert.equal(fired, 1);
  assert.deepEqual(g.reports, ['hg_rt_cfg', 'hg_rt_gone']);

  const unmounted = createGateRetry();
  const u = fakeEnv(() => run);
  unmounted.schedule(run, 'cfg', () => false, u.env);
  u.tick(GATE_RETRY_DELAY_MS);
  assert.deepEqual(u.reports, ['hg_rt_cfg', 'hg_rt_gone']);
});

test('다른 시트·결제 화면·광고 흐름·평점 요청이 있으면 겹침(busy) · 앱이 뒤면 hidden', t => {
  const store = new Map<string, string>();
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  let modal = false;
  const doc = { visibilityState: 'visible', querySelector: (sel: string) => modal && sel === '[aria-modal="true"]' ? {} : null };
  Object.assign(globalThis, { localStorage, document: doc, window: { localStorage } });
  t.after(() => { for (const k of ['localStorage', 'document', 'window']) Reflect.deleteProperty(globalThis, k); resetPaywallPresenceForTest(); });
  resetPaywallPresenceForTest();
  assert.equal(gateRetryBlocked('/ko/app-view/dash'), null);
  const release = paywallMounted();
  assert.equal(gateRetryBlocked('/ko/app-view/dash'), 'busy');
  release();
  modal = true;
  assert.equal(gateRetryBlocked('/ko/app-view/dash'), 'busy');
  modal = false;
  store.set('signum_interstitial_frequency', JSON.stringify({ lastShownAt: Date.now() - 1000 }));
  assert.equal(gateRetryBlocked('/ko/app-view/dash'), 'busy');
  store.clear();
  assert.equal(gateRetryBlocked('/ko/app-view/settings'), 'busy');
  assert.equal(gateRetryBlocked('/ko/app-view/terms'), 'busy');
  doc.visibilityState = 'hidden';
  assert.equal(gateRetryBlocked('/ko/app-view/dash'), 'hidden');
});

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('설정 재시도 — 실패·저장값 없음 회차만 다시 읽고, 설정 읽기 비콘은 다시 남기지 않는다', async t => {
  const localStorage = storage();
  Object.assign(globalThis, { window: { localStorage } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const start = Date.UTC(2026, 11, 20);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  t.mock.method(performance, 'now', () => Date.now() - start);
  const events: string[] = [];
  t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', (_stage: string, { src }: { src: string }) => { events.push(src); });
  let fail = true;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; return fail ? new Response(null, { status: 503 }) : Response.json({ ok: true, on: true, delay: 3 }); });
  for (const file of ['../src/lib/app/hardGateDelay', '../src/lib/app/hardGate']) delete require.cache[require.resolve(file)];
  const runs = require('../src/lib/app/hardGateDelay');
  const gate = require('../src/lib/app/hardGate');
  const runStore = storage();
  runStore.setItem(runs.HARD_GATE_RUNS_KEY, '2');
  const run = runs.hardGateRuns.enter(runStore, false);
  assert.equal(run.count, 3);
  const first = await gate.hardGateConfig();
  assert.equal(first.readFailed, true);
  assert.equal(gate.gateConfigUnresolved(run), true);
  assert.deepEqual(events, ['hg_cfg_fail', 'hg_cfg_gate_503']);
  assert.equal(requests, 2);

  // 다시 실패하면 null — 비콘 추가 없음
  assert.equal(await gate.retryHardGateConfig(), null);
  assert.equal(requests, 4);
  assert.deepEqual(events, ['hg_cfg_fail', 'hg_cfg_gate_503']);

  fail = false;
  const next = await gate.retryHardGateConfig();
  assert.deepEqual(next, { on: true, delay: 3, oneStock: false, oneStockRead: 'none' });
  assert.equal(await gate.hardGateConfig(), next);
  assert.equal(gate.gateConfigUnresolved(run), false);
  assert.deepEqual(events, ['hg_cfg_fail', 'hg_cfg_gate_503']);
  // 성공한 뒤에는 다시 읽지 않는다
  assert.equal(await gate.retryHardGateConfig(), null);
  assert.equal(requests, 5);
  assert.deepEqual(gate.activeHardGateRun(), { count: 3, due: 'runs' });

  // 저장값(24시간 안)으로 판정한 회차는 재시도 대상이 아니다
  fail = true;
  const resumed = runs.hardGateRuns;
  resumed.leave(Date.now());
  t.mock.timers.setTime(start + 31 * 60_000);
  const run4 = resumed.enter(runStore, true);
  assert.equal(run4.count, 4);
  const cached = await gate.hardGateConfig();
  assert.equal(cached.on, true);
  assert.equal(cached.readFailed, undefined);
  assert.equal(gate.gateConfigUnresolved(run4), false);
  const before = requests;
  assert.equal(await gate.retryHardGateConfig(), null);
  assert.equal(requests, before);
});

test('저장값으로 1~2회차·꺼짐이면 선로딩하지 않고, 저장값이 없으면 기본 delay 의 관문 회차만 선로딩', t => {
  const localStorage = storage();
  Object.assign(globalThis, { window: { localStorage } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { gatePrefetchWanted } = require('../src/lib/app/hardGate');
  assert.equal(gatePrefetchWanted(runOf(1)), false);
  assert.equal(gatePrefetchWanted(runOf(2)), false);
  assert.equal(gatePrefetchWanted(runOf(3)), true);
  assert.equal(gatePrefetchWanted(runOf(2, 72 * 3600_000)), true);
  const key = 'signumhq.app.hardGate.config.v1.hard-gate';
  localStorage.setItem(key, JSON.stringify({ on: true, delay: 2, at: Date.now() }));
  assert.equal(gatePrefetchWanted(runOf(1)), false);
  assert.equal(gatePrefetchWanted(runOf(2)), true);
  localStorage.setItem(key, JSON.stringify({ on: false, at: Date.now() }));
  assert.equal(gatePrefetchWanted(runOf(3)), false);
});
