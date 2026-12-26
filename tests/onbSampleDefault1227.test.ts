// 첫 실행 종목 고르기 — 실적 임박 종목이 없는 날 안드는 이유가 준비된 예시 종목을 골라 둔 채 시작한다(주 버튼이 켜진다). iOS·웹은 그대로.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
require.extensions['.css'] = m => { m.exports = { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) }; };
const events: string[] = [];
stub('../src/lib/app/funnelBeacon', { trackFunnel: (stage: string, o: { src: string }) => events.push(stage + '/' + o.src) });
const data = (over: object) => ({ cards: [], priceReady: () => true, levelsReady: () => true, earnings: () => null, earningsDone: true, defaultPicks: [], sample: { t: 'TSLA', whyText: 'x', changePct: 1, basisShort: '' }, ...over });
let value: any;
stub('../src/components/app/firstRunValueData', { cancelAiFollowUps() {}, usePushPreview() {}, useTickerSearch: () => null, useValueData: () => value });
stub('../src/components/app/AppTickerLogo', { AppTickerLogo: () => null });

async function run(platform: string, ...steps: Array<object | string>) {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  Object.assign(doc, { addEventListener() {}, removeEventListener() {} });
  Object.assign(Object.getPrototypeOf(doc.documentElement), { addEventListener() {}, removeEventListener() {}, style: {}, classList: { contains: () => false } });
  doc.defaultView = { document: doc, HTMLIFrameElement: class {}, setTimeout, clearTimeout,
    Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform } };
  Object.assign(globalThis, { window: doc.defaultView, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  events.length = 0;
  const { FirstRunValueStep } = require('../src/components/app/FirstRunValueStep');
  const el = doc.createElement('div'); const root = createRoot(el);
  const props = (b: any) => b[Object.keys(b).find(k => k.startsWith('__reactProps$'))!];
  const chips = () => (Array.from(el.getElementsByTagName('button') as ArrayLike<any>)).filter(b => props(b).className === 'chip');
  for (const s of steps) {
    if (typeof s === 'string') await act(async () => { const b = chips().find(x => x.textContent === s)!; props(b).onClick(); });
    else { value = data(s); await act(async () => root.render(h(FirstRunValueStep, { loc: 'en', active: true, stepLabel: '', onFinish() {} }))); }
  }
  const on = chips().filter(b => props(b)['aria-pressed']).map(b => b.textContent);
  const main = (Array.from(el.getElementsByTagName('button') as ArrayLike<any>)).find(b => props(b).className === 'primaryButton')!;
  const out = { on, disabled: props(main).disabled, dflt: events.filter(e => e === 'onb_pick/onb_dflt').length };
  await act(async () => root.unmount());
  return out;
}

test('안드: 예시 종목을 골라 둔 채 시작하고 주 버튼이 켜진다', async () => {
  assert.deepEqual(await run('android', {}), { on: ['TSLA'], disabled: false, dflt: 1 });
});
test('안드: 다른 종목을 누르면 예시 대신 그 종목 · 늦게 온 실적 기본 선택이 덮지 않는다', async () => {
  assert.deepEqual(await run('android', {}, 'NVDA', { defaultPicks: ['AAPL'] }), { on: ['NVDA'], disabled: false, dflt: 1 });
  assert.deepEqual(await run('android', {}, { defaultPicks: ['AAPL'] }), { on: ['TSLA'], disabled: false, dflt: 1 });
});
test('안드: 고른 것을 스스로 뺀 뒤에는 다시 채우지 않는다', async () => {
  assert.deepEqual(await run('android', {}, 'TSLA', 'TSLA', {}), { on: [], disabled: true, dflt: 1 });
});
test('실적 임박 종목이 있으면 예전처럼 그것 · 예시가 없으면 빈 채', async () => {
  assert.deepEqual(await run('android', { defaultPicks: ['AAPL', 'MSFT'] }), { on: ['AAPL', 'MSFT'], disabled: false, dflt: 1 });
  assert.deepEqual(await run('android', { sample: null }), { on: [], disabled: true, dflt: 0 });
});
test('iOS·웹은 그대로 빈 채 시작', async () => {
  for (const p of ['ios', 'web']) assert.deepEqual(await run(p, {}), { on: [], disabled: true, dflt: 0 });
});
