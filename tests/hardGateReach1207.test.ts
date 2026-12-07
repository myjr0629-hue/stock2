import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { flushPreviousGateReach, gateReachBlocker, noteGateBlocker, reportGateUnopened, reportGateOpen, watchGateReach } from '../src/lib/app/hardGateReach';

test('도달 회차의 마지막 상태와 실제 열림·기존 사유를 15초까지 관찰한다', async t => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  Object.assign(globalThis, { document: page, window: new EventTarget() });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: string[] = [];
  t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel', (stage: string, { src }: { src: string }) => {
    assert.equal(stage, src === 'hard_gate' ? 'open' : 'fr_judge');
    assert.ok(isFunnelSrc(src));
    events.push(src);
  });
  const run = () => ({ count: 3, at: 1, markedAt: 1 });
  const ready = { existing: false, afterOnboarding: true, oneStock: false, passed: false,
    gateSwitch: true, legalDoc: false, checkingGrant: false, tierLoading: false };
  for (const [overrides, reason] of [
    [{ existing: true }, 'hg_nr_existing'], [{ afterOnboarding: false }, 'hg_nr_onb'],
    [{ oneStock: true }, 'hg_nr_stock'], [{ passed: true }, 'hg_nr_granted'],
    [{ gateSwitch: null }, 'hg_nr_switch'], [{ gateSwitch: false }, 'hg_nr_switch'],
    [{ legalDoc: true }, 'hg_nr_doc'], [{ checkingGrant: true }, 'hg_nr_adpass'],
    [{ tierLoading: true }, 'hg_nr_tier'], [{}, 'hg_nr_other'],
  ] as const) {
    const current = run();
    const blocker = gateReachBlocker({ ...ready, ...overrides });
    noteGateBlocker(current, blocker);
    t.mock.timers.tick(15_000);
    assert.deepEqual(events, [], '미도달은 제외');
    watchGateReach(current);
    noteGateBlocker(current, 'hg_nr_unmount');
    t.mock.timers.tick(14_999);
    watchGateReach(current);
    noteGateBlocker(current, blocker);
    assert.deepEqual(events, []);
    t.mock.timers.tick(1);
    watchGateReach(current);
    window.dispatchEvent(new Event('pagehide'));
    t.mock.timers.tick(15_000);
    assert.deepEqual(events, []);
    flushPreviousGateReach();
    flushPreviousGateReach();
    assert.deepEqual(events.splice(0), [reason]);
  }
  for (const reason of ['hg_nr_unmount', 'hg_nr_held', 'hg_nr_closed', 'hg_nr_beacon', 'hg_nr_stale'] as const) {
    const current = run();
    watchGateReach(current);
    if (reason === 'hg_nr_unmount') noteGateBlocker(current, reason);
    else reportGateUnopened(current, reason);
    t.mock.timers.tick(15_000);
    reportGateUnopened(current, reason);
    assert.deepEqual(events, []);
    flushPreviousGateReach();
    flushPreviousGateReach();
    assert.deepEqual(events.splice(0), [reason]);
  }
  const first = run(), second = run();
  watchGateReach(first);
  flushPreviousGateReach();
  watchGateReach(second);
  reportGateUnopened(first, 'hg_nr_stale');
  document.dispatchEvent(new Event('app:pause'));
  window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(events.splice(0), ['hg_nr_stale']);
  flushPreviousGateReach();
  assert.deepEqual(events.splice(0), ['hg_nr_hidden']);

  for (const hidden of [true, false]) {
    const current = run();
    watchGateReach(current);
    if (hidden) document.dispatchEvent(new Event('app:pause'));
    reportGateOpen(current, {});
    watchGateReach(current);
    reportGateOpen(current, {});
    t.mock.timers.tick(15_000);
    page.dispatchEvent(new Event('app:pause'));
    flushPreviousGateReach();
    assert.deepEqual(events.splice(0), ['hard_gate']);
  }
});
