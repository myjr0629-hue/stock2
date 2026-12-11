import assert from 'node:assert/strict';
import { test } from 'node:test';

test('hg_mark uses a registered Android bridge immediately and bounds a stalled version lookup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hits: URLSearchParams[] = [];
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { sendBeacon(url: string) { hits.push(new URL(url, 'https://app.test').searchParams); return true; } },
  });
  const modulePath = require.resolve('../src/lib/app/funnelBeacon');
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    delete require.cache[modulePath];
  });
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  for (const slow of [false, true]) {
    let reads = 0;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { Capacitor: {
      isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: { App: { getInfo() {
        reads++;
        return slow ? new Promise(() => {}) : Promise.resolve({ version: '1.2.3' });
      } } },
    } } });
    delete require.cache[modulePath];
    hits.length = 0;
    require(modulePath).trackFunnel('fr_judge', { src: 'hg_mark' });
    assert.equal(reads, 1);
    await flush();
    if (slow) {
      t.mock.timers.tick(1499);
      await flush();
      assert.equal(hits.length, 0);
      t.mock.timers.tick(1);
      await flush();
    }
    assert.deepEqual(hits.map(q => [q.get('st'), q.get('s'), q.get('p'), q.get('v')]),
      [['fr_judge', 'hg_mark', 'android', slow ? 'na' : '1.2.3']]);
  }
});
