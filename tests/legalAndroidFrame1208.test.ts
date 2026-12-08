import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type Module from 'node:module';
import test from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

// 실제 컴포넌트를 마운트한다. 레이아웃이 없는 오프라인 DOM에서는 첫 프레임의 마크업만 대조한다.
test('영·한·일 iOS/웹 법적 고지의 DOM 바이트와 안드 한 번 누름 문구를 보존한다', async () => {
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
  let platform = 'web', locale = 'en';
  const cap = { isNativePlatform: () => platform !== 'web', getPlatform: () => platform };
  const store = () => {
    const values = new Map<string, string>();
    return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), clear: () => values.clear() };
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
  mockModule('../src/lib/appLocale', { resolveAppLocale: () => locale });
  mockModule('../src/lib/app/funnelBeacon', { observeFunnelPlatform: () => platform, trackFunnel() {} });
  mockModule('../src/lib/app/hardGate', { hardGateCohort: () => 'existing' });
  mockModule('@capacitor/core', { Capacitor: { isNativePlatform: () => false } });
  mockModule('../src/components/app/onboardingMode', { useOnbMode: () => 'v2' });
  mockModule('../src/components/app/useHardGateTier', { useHardGateTier: () => 'revenuecat' });
  mockModule('../src/components/app/useOneStock', { useDashboardAsk() {}, usePublishedOneStock() {}, useOneStockOffer: () => ({}) });
  mockModule('../src/components/app/useHardGateAdPass', { useHardGateAdPass: () => ({ passed: false }) });
  const { AppFirstRunOnboarding } = require('../src/components/app/AppFirstRunOnboarding');
  const { legalAgreeLabel } = require('../src/lib/app/legalOneTap');
  const baseline: Record<string, string> = {
    en: 'c402980988a2d017f7e678470338c690d7667faeb6c6a086e660fbf7e6dd1d5d',
    ko: '2d4179397e1d47887ad5e4b17664f151402bd439eaa23de0c5a1c6bd84888c71',
    ja: '146893c45ae6f380f22b554d4bc29735edbc55a1590c6659c778eb39732a72d5',
  };
  const container = doc.createElement('main');
  const root = createRoot(container);
  try {
    for (locale of ['en', 'ko', 'ja']) for (platform of ['ios', 'web', 'android']) {
      win.localStorage.clear();
      win.sessionStorage.clear();
      await act(async () => root.render(h(AppFirstRunOnboarding, { key: locale + platform, onExistingGateSwitch() {} })));
      const markup = new XMLSerializer().serializeToString(container.firstChild);
      assert.equal(container.getElementsByTagName('li').length, 4);
      assert.equal(container.getElementsByTagName('a').length, 2);
      if (platform === 'android') {
        assert.ok(markup.includes('data-legal-onetap'));
        assert.equal(container.getElementsByTagName('button')[0].textContent, legalAgreeLabel(locale));
      } else {
        const digest = createHash('sha256').update(markup).digest('hex');
        assert.equal(digest, baseline[locale], platform + '/' + locale);
      }
    }
  } finally { await act(async () => root.unmount()); }
});
