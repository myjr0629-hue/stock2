import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
const monthly = { plan: 'monthly', priceString: '$10', trialDays: 7, pkg: { product: { identifier: 'monthly' } } };
const annual = { plan: 'annual', priceString: '$90', trialDays: 7, pkg: { product: { identifier: 'annual' } } };
const events: string[] = [];
let fresh: () => Promise<object[]>;
let purchasePending = false, sharedPro = false, inStore = false, pro = false, sdkFree = true, redeeming = false;
let restored: object, purchases = 0;
stub('next/navigation', { useRouter: () => ({}) });
stub('../src/services/revenueCat', { getProOffers: () => fresh(), isStoreFlowActive: () => inStore });
stub('../src/lib/app/proEntitlement', { previewFlag: () => false, getProSnapshot: () => ({ isPro: sharedPro }) });
stub('../src/lib/app/redeem', { confirmedNonProNow: async () => sdkFree, redeemReturnActive: () => redeeming });
stub('../src/hooks/useProStatus', { useProStatus: () => ({
  ready: true, isPro: pro, purchasePending, storeFlowActive: inStore,
  restore: async (src: string) => { events.push('restore/' + src); return restored; },
  purchase: async () => { purchases++; return { ok: false, isPro: false, cancelled: true }; },
}) });
stub('../src/lib/app/funnel', { noteFunnelSrc() {}, trackFunnel(stage: string, opts: { src: string }) {
  if (stage === 'fr_judge' && opts.src.startsWith('hg_restore_')) events.push(opts.src);
} });
stub('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
stub('../src/components/app/RedeemCodeLink', { RedeemCodeLink: ({ onOpen }: any) => createElement('button', { onClick: onOpen }, 'code') });
stub('../src/components/app/TrialReminderLine', { TrialReminderLine: () => null });
require.extensions['.css'] = m => { m.exports = { __esModule: true, default: new Proxy({}, { get: (_, k) => k }) }; };
const { ProPaywall } = require('../src/components/app/ProPaywall');

for (const mode of ['monthly', 'annual', 'twice', 'no trial', 'days', 'product', 'plan', 'price', 'error', 'restored',
  'pending', 'pro', 'shared', 'sdk', 'covered', 'hidden', 'code', 'ad', 'background', 's1', 'existing', 'stock', 'android',
  'failure', 'late pro', 'late store', 'late sheet', 'late plan', 'late code', 'unmount', 'tap other', 'focus failed'] as const) {
  test('ProPaywall 복원 · ' + mode, async t => {
    const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
    const target = new EventTarget();
    Object.assign(doc, { visibilityState: mode === 'background' ? 'hidden' : 'visible',
      addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) });
    const proto = Object.getPrototypeOf(doc.documentElement);
    let focuses = 0, scrolls = 0;
    Object.assign(proto, { addEventListener() {}, removeEventListener() {}, dataset: {}, style: {},
      focus() {
        if (mode === 'focus failed') return;
        doc.activeElement = this;
        if (this.getAttribute('class') === 'cta') focuses++;
      },
      scrollIntoView(opts: object) { assert.deepEqual(opts, { block: 'nearest' }); scrolls++; },
    });
    const platform = mode === 'android' ? 'android' : 'ios';
    doc.defaultView = { document: doc, Capacitor: { getPlatform: () => platform, isNativePlatform: () => true },
      HTMLIFrameElement: class {}, location: { pathname: '', hostname: 'app.test' }, setTimeout, clearTimeout };
    Object.assign(globalThis, { window: doc.defaultView, document: doc, HTMLElement: proto.constructor, IS_REACT_ACT_ENVIRONMENT: true });
    t.mock.method(globalThis, 'fetch', async () => Response.json({ on: false }));
    const el = doc.createElement('div');
    doc.documentElement.appendChild(el);
    const root = createRoot(el);
    t.after(async () => { if (mode !== 'unmount') await act(async () => root.unmount()); });
    const button = (name: string) => Array.from(el.getElementsByTagName('button') as ArrayLike<Element>)
      .find(b => b.textContent === name || b.getAttribute('class') === name || b.getAttribute('data-plan') === name);
    const tap = async (name: string) => {
      const b = button(name);
      assert.ok(b, name);
      assert.ok(!b.hasAttribute('disabled'));
      await act(async () => (b as any)[Object.keys(b).find(k => k.startsWith('__reactProps$'))!].onClick());
    };
    const src = mode === 'existing' ? 'hard_gate_all' : mode === 'stock' ? 'hard_gate_onestock' : 'hard_gate';
    purchases = events.length = 0;
    purchasePending = mode === 'pending';
    pro = mode === 'pro';
    sharedPro = mode === 'shared';
    sdkFree = mode !== 'sdk';
    redeeming = mode === 'code';
    inStore = false;
    restored = { ok: mode !== 'error', isPro: mode === 'restored' };
    const offers = mode === 'no trial' ? [{ ...monthly, trialDays: null }] : [monthly, annual];
    let release!: () => void;
    let reads = 0;
    fresh = async () => {
      reads++;
      if (mode.startsWith('late ') || mode === 'unmount') await new Promise<void>(resolve => { release = resolve; });
      if (mode === 'failure') throw Error();
      if (mode === 'days') return [{ ...monthly, trialDays: 3 }];
      if (mode === 'product') return [{ ...monthly, pkg: annual.pkg }];
      if (mode === 'plan') return [{ ...monthly, plan: 'annual' }];
      if (mode === 'price') return [{ ...monthly, priceString: '$11' }];
      return structuredClone(offers);
    };
    await act(async () => root.render(createElement(ProPaywall, {
      src, locale: 'ko', offers, hardGate: true, trialHead: true, onClose() {},
      gateVisible: mode !== 'hidden', onS1Shown: mode === 's1' ? () => {} : undefined,
      adPass: mode === 'ad' ? { busy: true } : undefined,
    })));
    if (mode === 'annual') await tap('annual');
    if (mode === 'covered') doc.querySelectorAll = () => [el.firstChild, {}];
    await tap('구매 복원');
    assert.ok(button('code') && button('구매 복원'));
    if (mode === 'error') assert.doesNotMatch(el.textContent, /복원할 구매가 없습니다/);
    else if (mode === 'restored') assert.match(el.textContent, /복원되었습니다/);
    else assert.match(el.textContent, /복원할 구매가 없습니다/);
    if (mode.startsWith('late ') || mode === 'unmount') {
      assert.equal(reads, 1);
      if (mode === 'late pro') sharedPro = true;
      if (mode === 'late store') inStore = true;
      if (mode === 'late sheet') doc.querySelectorAll = () => [el.firstChild, {}];
      if (mode === 'late plan') await tap('annual');
      if (mode === 'late code') await tap('code');
      if (mode === 'unmount') await act(async () => root.unmount());
      await act(async () => release());
    }
    const focused = ['monthly', 'annual', 'twice', 'tap other'].includes(mode);
    const none = !['s1', 'existing', 'stock', 'android', 'error', 'restored'].includes(mode);
    const expected = ['restore/' + src, ...(none ? ['hg_restore_none'] : []), ...(focused ? ['hg_restore_focus'] : [])];
    assert.deepEqual(events, expected);
    assert.equal(purchases, 0);
    assert.equal(focuses, Number(focused));
    assert.equal(scrolls, Number(focused));
    if (!focused) return;
    assert.equal(doc.activeElement, button('cta'));
    if (mode === 'twice') {
      await tap('구매 복원');
      assert.equal(reads, 1);
      assert.equal(focuses, 1);
      assert.equal(events.filter(e => e === 'hg_restore_none').length, 2);
      return;
    }
    if (mode === 'tap other') await tap('annual');
    await tap('cta');
    await tap('cta');
    assert.equal(purchases, 2);
    assert.equal(events.filter(e => e === 'hg_restore_cta').length, Number(mode !== 'tap other'));
  });
}

test('iOS 정규 관문 보고 · 날짜 합계와 미조회 구분', async () => {
  const { restoreTrialRow } = require('../scripts/mkt-funnel.js');
  const values = new Map([['fx:fr_judge:hg_restore_none:ios:a', 3], ['fx:fr_judge:hg_restore_none:ios:b', 1],
    ['fx:fr_judge:hg_restore_focus:ios:b', 2], ['fx:fr_judge:hg_restore_cta:ios:b', 1]]);
  const report = await restoreTrialRow('fx', ['a', 'b'], (keys: string[]) => keys.map(k => values.get(k)), { n: 0 });
  assert.match(report, /복원 없음 4 → 초점 복귀 2 → 체험 버튼 1/);
  assert.match(await restoreTrialRow('fx', ['a'], (_: unknown, miss: { n: number }) => { miss.n++; return []; }, { n: 0 }), /미조회/);
});
