import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

function stub(name: string, exports: object) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
for (const phase of ['offers', 'listener']) {
  test('구매 화면을 닫은 뒤 늦은 ' + phase + ' 응답이 리스너를 남기지 않는다', async t => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let added = 0;
    let removed = 0;
    stub('@capacitor/core', { Capacitor: { isNativePlatform: () => true } });
    stub('@revenuecat/purchases-capacitor', { Purchases: {
      getCustomerInfo: async () => ({ customerInfo: {} }),
      addCustomerInfoUpdateListener: async () => { added++; if (phase === 'listener') await pending; return 'listener'; },
      removeCustomerInfoUpdateListener: async () => { removed++; },
    } });
    stub('../src/services/revenueCat', {
      initRevenueCat: async () => true, isProFromCustomerInfo: () => false,
      isStoreFlowActive: () => false, subscribeStoreFlow: () => () => {},
      rawProOffers: async () => { if (phase === 'offers') await pending; return []; },
      withTrials: async () => [],
    });
    stub('../src/lib/app/funnel', {});
    delete require.cache[require.resolve('../src/hooks/useProStatus')];
    const { useProStatus } = require('../src/hooks/useProStatus');
    const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
    doc.addEventListener = () => {};
    doc.defaultView = { document: doc, HTMLIFrameElement: class {} };
    Object.assign(globalThis, { window: doc.defaultView, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
    t.after(() => {
      for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key);
    });
    const container = doc.createElement('main');
    container.addEventListener = () => {};
    const root = createRoot(container);
    function Probe() { useProStatus(); return null; }
    await act(async () => root.render(createElement(Probe)));
    assert.equal(added, phase === 'listener' ? 1 : 0);
    await act(async () => root.unmount());
    release();
    await flush();
    assert.equal(added, removed);
  });
}
