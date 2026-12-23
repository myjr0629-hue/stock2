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
  let attempts = 0;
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
        attempts++;
        if (mode === 'configureFailure' || (mode === 'failOnce' && attempts === 1)) throw new Error('configure failed');
        calls.push('configured');
      },
    } },
  };
  const exports = {} as { initRevenueCat(): Promise<boolean> };
  vm.runInNewContext(source, { window: {}, exports, require: (name: string) => modules[name] ?? {} });
  return { init: exports.initRevenueCat, calls, attempts: () => attempts, setPlatform: (p: typeof platform) => { platform = p; } };
}

for (const os of ['ios', 'android'] as const) {
  test(os + ' · 셸 확인 전 호출 뒤 네이티브에서 다시 초기화', async () => {
    const sdk = setup('web');
    assert.equal(await sdk.init(), false);
    sdk.setPlatform(os);
    assert.equal(await sdk.init(), true);
    assert.equal(sdk.attempts(), 1);
  });
  test(os + ' · 초기화 실패 뒤 다음 호출만 재시도하고 동시 호출을 합친다', async () => {
    const sdk = setup(os, 'failOnce');
    await assert.rejects(Promise.all([sdk.init(), sdk.init()]), /configure failed/);
    assert.equal(sdk.attempts(), 1);
    assert.deepEqual(await Promise.all([sdk.init(), sdk.init()]), [true, true]);
    assert.equal(await sdk.init(), true);
    assert.equal(sdk.attempts(), 2);
  });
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
