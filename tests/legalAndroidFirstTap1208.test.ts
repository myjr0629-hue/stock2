import assert from 'node:assert/strict';
import type Module from 'node:module';
import test from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

// 12/8 c28 재현: 안드 «동의하고 계속»을 설정(onb 모드) 응답 전에 누르면 기다리는 동안의 재렌더가 동의를 false 로 되돌려
// 첫 누름이 멈췄다. 이제 첫 누름 한 번으로 응답 뒤 다음 단계로 간다.
test('안드 한 번 누름: 설정 응답 전 첫 누름 한 번으로 법적 고지를 넘어간다', async t => {
  const { DOMImplementation, XMLSerializer } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const events = new EventTarget();
  doc.addEventListener = events.addEventListener.bind(events);
  doc.removeEventListener = events.removeEventListener.bind(events);
  doc.documentElement.classList = { toggle() {}, remove() {} };
  doc.visibilityState = 'visible';
  const proto = Object.getPrototypeOf(doc.documentElement);
  proto.addEventListener = proto.removeEventListener = () => {};
  proto.style = {};
  let platform = 'android', locale = 'en', desired = 'en';
  const cap = { isNativePlatform: () => platform !== 'web', getPlatform: () => platform };
  const store = () => {
    const values = new Map<string, string>();
    return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), clear: () => values.clear() };
  };
  const win = Object.assign(new EventTarget(), { document: doc, localStorage: store(), sessionStorage: store(),
    Capacitor: cap, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  require.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_, name) => name === '__esModule' ? false : name }); };
  mockModule('next-intl', { useLocale: () => locale });
  mockModule('next/link', (props: object) => h('a', props));
  mockModule('next/dynamic', () => () => null);
  mockModule('../src/i18n/routing', { usePathname: () => '/' + locale + '/app-view/dash' });
  mockModule('../src/lib/appLocale', { resolveAppLocale: () => desired });
  const tracked: string[] = [];
  mockModule('../src/lib/app/funnelBeacon', { observeFunnelPlatform: () => platform, trackFunnel(st: string, o?: { src?: string }) { tracked.push(st + ':' + (o?.src ?? '')); } });
  mockModule('../src/lib/app/hardGate', { hardGateCohort: () => 'existing' });
  mockModule('@capacitor/core', { Capacitor: { isNativePlatform: () => false } });
  let release!: (m: string) => void;
  let pendingMode = new Promise<string>(r => { release = r; });
  mockModule('../src/components/app/onboardingMode', { useOnbMode: () => null, loadOnbMode: () => pendingMode });
  mockModule('../src/components/app/useHardGateTier', { useHardGateTier: () => 'revenuecat' });
  mockModule('../src/components/app/useOneStock', { useDashboardAsk() {}, usePublishedOneStock() {}, useOneStockOffer: () => ({}) });
  mockModule('../src/components/app/useHardGateAdPass', { useHardGateAdPass: () => ({ passed: false }) });
  const { AppFirstRunOnboarding } = require('../src/components/app/AppFirstRunOnboarding');
  const container = doc.createElement('main');
  const root = createRoot(container);
  const onLegal = () => new (require('@xmldom/xmldom').XMLSerializer)().serializeToString(container).includes('data-legal-onetap');
  try {
    await act(async () => root.render(h(AppFirstRunOnboarding, { onExistingGateSwitch() {} })));
    assert.ok(onLegal(), 'starts on the legal step');
    const button = container.getElementsByTagName('button')[0];
    const propsKey = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
    await act(async () => { (button as any)[propsKey].onClick(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    assert.ok(onLegal(), 'still waiting for the mode');
    await act(async () => { release('v2'); await pendingMode; await new Promise(r => setTimeout(r, 0)); });
    assert.equal(onLegal(), false, 'one tap is enough');
    assert.equal(tracked.filter(t => t === 'onb_done:onb_legal').length, 1, 'finish counted once');
    // The screen goes away (locale re-mount) while the mode is loading: no finish is counted for it.
    await act(async () => root.render(null));
    win.localStorage.clear(); win.sessionStorage.clear(); tracked.length = 0;
    pendingMode = new Promise<string>(r => { release = r; });
    await act(async () => root.render(h(AppFirstRunOnboarding, { key: 'second', onExistingGateSwitch() {} })));
    const again = container.getElementsByTagName('button')[0];
    const key2 = Object.keys(again).find(k => k.startsWith('__reactProps$'))!;
    await act(async () => { (again as any)[key2].onClick(); });
    await act(async () => root.render(null));
    await act(async () => { release('v2'); await pendingMode; await new Promise(r => setTimeout(r, 0)); });
    assert.equal(tracked.filter(t => t === 'onb_done:onb_legal').length, 0, 'no finish from a screen that went away');
    Object.assign(globalThis, { Capacitor: cap });
    t.after(() => { Reflect.deleteProperty(globalThis, 'Capacitor'); });
    const mount = async () => act(async () => root.render(h(AppFirstRunOnboarding, { onExistingGateSwitch() {} })));
    const stop = async () => act(async () => root.render(null));
    const agree = async () => {
      const button = container.getElementsByTagName('button')[0];
      const key = Object.keys(button).find(k => k.startsWith('__reactProps$'))!;
      assert.ok(!(button as any)[key].disabled);
      await act(async () => { (button as any)[key].onClick(); });
    };
    for (const scenario of ['언어 이동 대기', '설정 대기 중 재마운트', '마친 고지 재실행', '동의 전 재실행']) {
      await t.test(scenario, async () => {
        await stop();
        win.localStorage.clear(); win.sessionStorage.clear(); tracked.length = 0;
        locale = 'en'; desired = scenario === '언어 이동 대기' ? 'ko' : 'en';
        pendingMode = new Promise<string>(r => { release = r; });
        await mount();
        if (scenario === '언어 이동 대기') {
          assert.ok(onLegal());
          assert.equal(container.getElementsByTagName('button')[0].textContent, '동의하고 계속');
          assert.ok(container.toString().includes('/ko/app-view/terms'));
          assert.equal(container.getElementsByTagName('button')[0].hasAttribute('disabled'), false);
          return;
        }
        if (scenario !== '동의 전 재실행') await agree();
        if (scenario === '설정 대기 중 재마운트') {
          await stop();
          locale = desired = 'ko';
          await mount();
        }
        await act(async () => { release('v2'); await pendingMode; });
        if (scenario !== '설정 대기 중 재마운트') {
          await stop();
          win.sessionStorage.clear();
          await mount();
        }
        assert.equal(onLegal(), scenario === '동의 전 재실행');
        assert.equal(tracked.filter(t => t === 'onb_done:onb_legal').length, scenario === '동의 전 재실행' ? 0 : 1);
        assert.equal(tracked.filter(t => /^onb_done:onb_l(en|ko|ja)$/.test(t)).length, scenario === '동의 전 재실행' ? 0 : 1);
        assert.equal(win.localStorage.getItem('signumhq.app.onboarding.v1'), null);
      });
    }
  } finally { await act(async () => root.unmount()); }
});
