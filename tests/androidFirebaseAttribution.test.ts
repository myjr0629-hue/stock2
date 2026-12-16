import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Each scenario gets a fresh module, including initRevenueCat's single-flight state.
const source = ts.transpileModule(readFileSync('src/services/revenueCat.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup(platform: 'android' | 'ios' | 'web', mode = 'available') {
  const calls: string[] = [];
  const modules: Record<string, unknown> = {
    '@/config/iap': { IAP_LIVE: true, RC_API_KEY_IOS: true, RC_API_KEY_ANDROID: true },
    '@capacitor/core': { Capacitor: {
      isNativePlatform: () => platform !== 'web',
      getPlatform: () => platform,
      isPluginAvailable: (name: string) => {
        calls.push(name);
        return mode !== 'legacy';
      },
      registerPlugin: (name: string) => ({
        linkRevenueCat: async () => {
          calls.push(name + '.linkRevenueCat');
          if (mode === 'failure') throw new Error('unavailable');
          if (mode === 'pending') await new Promise(() => {});
        },
      }),
    } },
    '@revenuecat/purchases-capacitor': { LOG_LEVEL: {}, Purchases: {
      setLogLevel: async () => {},
      configure: async () => {
        await Promise.resolve();
        if (mode === 'configureFailure') throw new Error('configure failed');
        calls.push('configured');
      },
    } },
  };
  const exports = {} as { initRevenueCat(): Promise<boolean> };
  vm.runInNewContext(source, { window: {}, exports, require: (name: string) => modules[name] ?? {} });
  return { init: exports.initRevenueCat, calls };
}

for (const mode of ['available', 'failure', 'pending']) {
  test('Android links once after configure, without blocking purchases — ' + mode, async () => {
    const { init, calls } = setup('android', mode);
    assert.deepEqual(await Promise.all([init(), init()]), [true, true]);
    assert.equal(await init(), true);
    assert.deepEqual(calls, ['configured', 'FirebaseAttribution', 'FirebaseAttribution.linkRevenueCat']);
  });
}

test('No attribution on legacy Android, iOS, web, or failed configuration', async () => {
  const legacy = setup('android', 'legacy');
  assert.equal(await legacy.init(), true);
  assert.deepEqual(legacy.calls, ['configured', 'FirebaseAttribution']);
  const ios = setup('ios');
  assert.equal(await ios.init(), true);
  assert.deepEqual(ios.calls, ['configured']);
  const web = setup('web');
  assert.equal(await web.init(), false);
  assert.deepEqual(web.calls, []);
  const failed = setup('android', 'configureFailure');
  await assert.rejects(failed.init(), /configure failed/);
  assert.deepEqual(failed.calls, []);
});
