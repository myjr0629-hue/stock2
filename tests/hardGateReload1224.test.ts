import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createHardGateRuns, hardGateDue, HARD_GATE_RELOAD_AT_KEY, HARD_GATE_RUNS_KEY } from '../src/lib/app/hardGateDelay';

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

function setup(t: TestContext) {
  const sessionStorage = storage();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return { sessionStorage, local: storage() };
}

const now = Date.UTC(2026, 11, 24);
test('장기 복귀 뒤 셸 갱신은 2회차를 유지하고 다음 콜드 스타트는 3회차', async t => {
  const { sessionStorage, local } = setup(t);
  const running = createHardGateRuns();
  running.enter(local, false, now - 3600_000);
  running.leave(now - 3500_000);
  const resumed = running.enter(local, true, now);
  assert.equal(resumed.count, 2);

  const layout = readFileSync('src/app/layout.tsx', 'utf8');
  const guard = layout.split('id="stale-shell-guard"')[1].split('`')[1]
    .replace(/var MINE = .*;/, "var MINE = 'old';")
    .replace('${HARD_GATE_RELOAD_AT_KEY}', HARD_GATE_RELOAD_AT_KEY);
  let check!: () => Promise<void>;
  let stamp = 'old', clock = now;
  const reloads: (string | null)[] = [];
  runInNewContext(guard, {
    sessionStorage, Date: { now: () => clock },
    document: { visibilityState: 'visible', addEventListener() {} }, window: { addEventListener() {} },
    setTimeout: (fn: typeof check) => { check = fn; },
    fetch: async () => ({ ok: true, json: async () => ({ stamp }) }),
    navigator: { serviceWorker: { getRegistrations: async () => { clock += 5000; return []; } } },
    location: { reload: () => reloads.push(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY)) },
  });
  await check();
  assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), null);
  stamp = 'new';
  clock += 60_000;
  await check();
  assert.deepEqual(reloads, [String(clock)]);
  const reloaded = createHardGateRuns().enter(local, false, clock + 100);
  assert.equal(reloaded.count, 2);
  assert.equal(reloaded.markedAt, resumed.markedAt);
  assert.equal(hardGateDue(reloaded, 3), 'pass');
  assert.equal(local.getItem(HARD_GATE_RUNS_KEY), '2');
  assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), null);
  assert.equal(createHardGateRuns().enter(local, false, clock + 200).count, 3);
  clock += 60_000;
  await check();
  assert.equal(reloads.length, 1);
  assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), null);
});

test('새 인스턴스 첫 호출만 표식 소비 · 경계·오래됨·미래·손상·회차 없음', t => {
  const { sessionStorage, local } = setup(t);
  for (const [stamp, expected] of [[now, 2], [now - 60_000, 2], [now - 60_001, 3], [now + 1, 3], ['bad', 3]] as const) {
    local.setItem(HARD_GATE_RUNS_KEY, '2');
    sessionStorage.setItem(HARD_GATE_RELOAD_AT_KEY, String(stamp));
    assert.equal(createHardGateRuns().enter(local, true, now).count, expected);
    assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), null);
  }
  const runs = createHardGateRuns();
  local.removeItem(HARD_GATE_RUNS_KEY);
  sessionStorage.setItem(HARD_GATE_RELOAD_AT_KEY, String(now));
  assert.equal(runs.enter(local, false, now).count, 1);
  assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), null);
  runs.leave(now);
  sessionStorage.setItem(HARD_GATE_RELOAD_AT_KEY, String(now + 3600_000));
  assert.equal(runs.enter(local, true, now + 3600_000).count, 2);
  assert.equal(sessionStorage.getItem(HARD_GATE_RELOAD_AT_KEY), String(now + 3600_000));
  sessionStorage.getItem = () => { throw Error('unavailable'); };
  assert.equal(createHardGateRuns().enter(local, false, now + 3600_000).count, 3);
});
