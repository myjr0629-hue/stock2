/** Real URL bridge and subscription-management wrapper; no browser, SDK or network access. */
import assert from 'node:assert/strict';
import Module from 'node:module';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
let native = true, plat = 'android', fails = false, popup: object | null = null, popupThrows = false;
const nativeUrls: string[] = [], fallbackUrls: string[] = [];
const g = globalThis as any;
g.window = { open: (url: string) => {
  fallbackUrls.push(url);
  if (popupThrows) throw new Error('offline');
  return popup;
} };
g.document = { documentElement: { classList: { contains: () => false } } };
mock('@capacitor/core', { Capacitor: { isNativePlatform: () => native, getPlatform: () => native ? plat : 'web' } });
mock('@capacitor/browser', { Browser: { open: async ({ url }: { url: string }) => {
  nativeUrls.push(url);
  if (fails) throw new Error('offline');
} } });
const bridgePath = require.resolve('../src/lib/native/capacitorBridge');
function load() {
  delete require.cache[bridgePath];
  nativeUrls.length = 0; fallbackUrls.length = 0;
  return require(bridgePath);
}
let count = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn(); count++; console.log(`  ✓ ${name}`);
}
(async () => {
  const url = 'https://play.google.com/redeem';
  await test('네이티브 Browser.open 성공만 opened · 폴백 호출 없음', async () => {
    assert.equal(await load().openExternalUrl(url), 'opened');
    assert.deepEqual(nativeUrls, [url]); assert.deepEqual(fallbackUrls, []);
  });
  for (const isNative of [true, false]) {
    for (const result of ['null', 'object', 'throw']) {
      await test(`${isNative ? '네이티브 실패' : '웹'}: 폴백 ${result}는 열기 성공이 아님 · 기존 URL 1회 전달`, async () => {
        native = isNative; fails = true;
        popup = result === 'object' ? {} : null; popupThrows = result === 'throw';
        const bridge = load();
        if (popupThrows) await assert.rejects(bridge.openExternalUrl(url), /offline/);
        else assert.equal(await bridge.openExternalUrl(url), popup ? 'unconfirmed' : 'failed');
        assert.deepEqual(nativeUrls, isNative ? [url] : []);
        assert.deepEqual(fallbackUrls, [url]);
      });
    }
  }
  await test('구독 관리 호출자는 기존 Promise<void>·스토어 URL·폴백 동작 유지', async () => {
    native = true; fails = true; popup = null; popupThrows = false; load();
    const wrapper = require.resolve('../src/lib/app/subscriptionManagement');
    delete require.cache[wrapper];
    const { openSubscriptionManagement } = require(wrapper);
    assert.equal(await openSubscriptionManagement('APP_STORE'), undefined);
    assert.equal(await openSubscriptionManagement('PLAY_STORE'), undefined);
    assert.equal(await openSubscriptionManagement(), undefined);
    assert.deepEqual(fallbackUrls, [
      'https://apps.apple.com/account/subscriptions',
      'https://play.google.com/store/account/subscriptions',
      'https://play.google.com/store/account/subscriptions',
    ]);
    assert.deepEqual(nativeUrls, fallbackUrls);
  });
  await test('iOS 구독 관리: iOS 네이티브는 itms-apps 1회만(시간 폴백 없음) · 안드로이드·웹의 App Store 구독은 기존 https', async () => {
    fails = false; popup = null; popupThrows = false;
    const timers: Array<() => void> = [];
    const realSetTimeout = g.window.setTimeout;
    g.window.setTimeout = (fn: () => void) => { timers.push(fn); return 0; };
    const hrefSets: string[] = []; let hrefVal = '';
    g.window.location = { get href() { return hrefVal; }, set href(v: string) { hrefVal = v; if (v) hrefSets.push(v); } };
    const settle = async () => { timers.splice(0).forEach((f) => f()); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
    const wrapperPath = require.resolve('../src/lib/app/subscriptionManagement');
    const fresh = () => { const b = load(); delete require.cache[wrapperPath]; return { b, open: require(wrapperPath).openSubscriptionManagement }; };
    // iOS 네이티브: 스킴 1회, 앱 전환 뒤 WebView 가 visible 이어도 인앱 브라우저 추가 열림 없음
    native = true; plat = 'ios'; g.document.visibilityState = 'visible';
    let { b, open } = fresh();
    await open('APP_STORE'); await settle();
    assert.equal(g.window.location.href, b.APPLE_SUBSCRIPTIONS_SCHEME);
    assert.deepEqual(hrefSets, [b.APPLE_SUBSCRIPTIONS_SCHEME]);
    assert.deepEqual(nativeUrls, []); assert.deepEqual(fallbackUrls, []);
    // 안드로이드 네이티브에서 App Store 구독: 스킴 시도 없이 기존 https
    plat = 'android'; g.window.location.href = ''; ({ open } = fresh());
    await open('APP_STORE'); await settle();
    assert.equal(g.window.location.href, '');
    assert.deepEqual(nativeUrls, ['https://apps.apple.com/account/subscriptions']);
    // 웹: 기존 https(window.open)
    native = false; ({ open } = fresh());
    await open('APP_STORE'); await settle();
    assert.equal(g.window.location.href, ''); assert.deepEqual(fallbackUrls, ['https://apps.apple.com/account/subscriptions']);
    native = true; plat = 'android';
    g.window.setTimeout = realSetTimeout; delete g.window.location;
  });
  console.log(`\n✅ externalUrl: ${count}건 통과`);
})().catch((error) => { console.error(error); process.exit(1); });
