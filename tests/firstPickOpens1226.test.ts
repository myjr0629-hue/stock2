import test from 'node:test';
import assert from 'node:assert/strict';
import { openFirstPick } from '../src/lib/app/firstRunValue';
import { loadOnbMode, _resetOnbModeForTest } from '../src/components/app/onboardingMode';

test('담은 첫 종목이 Command·Flow 의 첫 종목이 된다', () => {
  const run = (picks: string[], saved: string[], before?: string) => {
    const m = new Map<string, string>(before ? [['app-active-ticker', before]] : []);
    openFirstPick({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }, picks, (t) => saved.includes(t));
    return m.get('app-active-ticker');
  };
  assert.equal(run(['AMD', 'TSLA'], ['AMD', 'TSLA']), 'AMD');
  assert.equal(run(['AMD', 'TSLA'], ['TSLA']), 'TSLA', '담기지 않은 종목은 건너뛴다');
  assert.equal(run(['AMD'], ['AMD'], 'MSFT'), 'MSFT', '이미 본 종목은 바꾸지 않는다');
  assert.equal(run(['AMD'], []), undefined);
  openFirstPick(null, ['AMD'], () => true);
  openFirstPick({ getItem: () => { throw Error('차단'); }, setItem: () => {} }, ['AMD'], () => true);
});

test('설정 읽기: 일시 실패는 한 번 다시, 끄기는 바로', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; _resetOnbModeForTest(); });
  const run = async (...answers: any[]) => {
    let n = 0;
    globalThis.fetch = (async () => { const a = answers[n++]; if (a === 'net') throw Error('net'); return { ok: a !== 500, json: async () => a }; }) as any;
    _resetOnbModeForTest();
    return [await loadOnbMode(), n];
  };
  assert.deepEqual(await run({ v2: true }), ['v2', 1]);
  for (const bad of ['net', 500, { v2: false, reason: 'slow' }, { v2: false, reason: 'error' }]) {
    assert.deepEqual(await run(bad, { v2: true }), ['v2', 2]);
    assert.deepEqual(await run(bad, bad), ['legacy', 2]);
  }
  for (const reason of ['switch', 'env']) assert.deepEqual(await run({ v2: false, reason }), ['legacy', 1]);
});
