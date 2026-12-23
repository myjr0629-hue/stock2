import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function stub(name: string, exports: object) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const confirmed = { ok: true, isPro: true };
const cancelled = { ok: false, isPro: false, cancelled: true };
let result = confirmed;
let unavailable = false;
let firstRead: Promise<unknown>;
stub('../src/services/revenueCat', {
  initRevenueCat: async () => true,
  isProFromCustomerInfo: (info: any) => !!info.entitlements.active.pro,
  purchasePro: async () => result,
  purchaseExpiredOffer: async () => result,
  restorePro: async () => { if (unavailable) throw Error('bridge unavailable'); return result; },
});
stub('@revenuecat/purchases-capacitor', { Purchases: {
  getCustomerInfo: () => firstRead,
  addCustomerInfoUpdateListener: async () => {},
} });
stub('../src/lib/app/funnel', { trackFunnelOutcome() {} });
const { useProStatus } = require('../src/hooks/useProStatus') as typeof import('../src/hooks/useProStatus');
const ent = require('../src/lib/app/proEntitlement') as typeof import('../src/lib/app/proEntitlement');
const { storeProSignal } = require('../src/lib/app/gatePaywall');

function actions() {
  let api!: ReturnType<typeof useProStatus>;
  function Probe() { api = useProStatus('ko'); return null; }
  renderToStaticMarkup(createElement(Probe));
  return api;
}

let now = Date.now();
for (const kind of ['regular', 'offer', 'restore']) {
  test(kind + ' · SDK 변경 알림이 없어도 확인된 구매만 기능 잠금을 해제한다', async t => {
    t.mock.method(Date, 'now', () => ++now);
    const api = actions();
    const run = () => kind === 'regular' ? api.purchase('monthly', 'hard_gate')
      : kind === 'restore' ? api.restore('hard_gate')
        : api.purchaseOffer({ pkg: { product: {} } } as never);
    ent.confirmExpiredStorePro(Date.now());
    result = cancelled;
    assert.equal((await run()).isPro, false);
    assert.equal(ent.getProSnapshot().isPro, false);
    result = confirmed;
    assert.equal((await run()).isPro, true);
    assert.equal(storeProSignal.active(), true);
    assert.equal(ent.getProSnapshot().isPro, true);
    ent.confirmExpiredStorePro(Date.now());
    assert.equal(ent.getProSnapshot().isPro, false);
  });
}

test('복원 초기화 예외도 구매 화면이 처리할 수 있는 실패로 끝나고 다시 시도할 수 있다', async () => {
  const api = actions();
  unavailable = true;
  try { assert.equal((await api.restore('hard_gate')).ok, false); }
  finally { unavailable = false; }
  assert.equal((await api.restore('hard_gate')).isPro, true);
});

test('구매 전에 시작한 무료 조회가 늦게 와도 기능 잠금이 돌아오지 않는다', async t => {
  now = Math.max(now, Date.now());
  t.mock.method(Date, 'now', () => ++now);
  Object.assign(globalThis, { window: { location: { hostname: 'example.test' } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  let release!: (info: object) => void;
  firstRead = new Promise(resolve => { release = resolve; });
  const stop = ent.subscribePro(() => {});
  t.after(stop);
  await new Promise(resolve => setImmediate(resolve));
  storeProSignal.mark();
  ent.notifyProPurchased(true);
  release({ customerInfo: { entitlements: { active: {} } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storeProSignal.active(), true);
  assert.equal(ent.getProSnapshot().isPro, true);
});
