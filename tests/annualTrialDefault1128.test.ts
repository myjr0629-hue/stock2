import { stripTrustLine, withTrialCopy } from './helpers/hardGateNotice';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Module from 'node:module';
import type { ReactElement } from 'react';
import { readAnnualTrialSwitch, trialDefaultPlan } from '../src/lib/app/annualTrialDefault';
import { trialDaysFor } from '../src/lib/app/proPlans';

const monthly = { plan: 'monthly', priceString: 'CA$12.49', trialDays: 7, pkg: { identifier: 'monthly' } } as const;
const annual = { plan: 'annual', priceString: 'CA$99.49', trialDays: 7, pricePerMonthString: 'CA$8.29', pkg: { identifier: 'annual' } } as const;

test('연간 상품의 iOS 자격 또는 Play 기본 오퍼에서 확인된 7일만 연간 기본', () => {
  const intro = { introPrice: { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1 } };
  const play = { defaultOption: { freePhase: { billingPeriod: { iso8601: 'P7D' } } } };
  for (const days of [trialDaysFor(intro, 'ios', true), trialDaysFor(play, 'android')]) {
    assert.equal(trialDefaultPlan([monthly, { ...annual, trialDays: days }], true), 'annual');
  }
  for (const days of [trialDaysFor(intro, 'ios'), trialDaysFor(intro, 'ios', false), trialDaysFor({}, 'android'), 14]) {
    assert.equal(trialDefaultPlan([monthly, { ...annual, trialDays: days }], true), 'monthly');
  }
  assert.equal(trialDefaultPlan([monthly, annual], false), 'monthly');
});

function mockModule(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('스위치 GET은 권위 읽기 성공만 허용하고 HTTP·JSON 오류면 월간', async (t) => {
  let result = { ok: true, value: null as unknown };
  mockModule('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    assert.equal(key, 'annual-trial:off');
    return result;
  } });
  const { GET } = require('../src/app/api/app/annual-trial/route');
  const env = process.env.ANNUAL_TRIAL_OFF;
  t.after(() => { if (env === undefined) delete process.env.ANNUAL_TRIAL_OFF; else process.env.ANNUAL_TRIAL_OFF = env; });
  delete process.env.ANNUAL_TRIAL_OFF;
  const get = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/app/annual-trial');
    return GET();
  });
  assert.equal(await readAnnualTrialSwitch(), true);
  result = { ok: true, value: '1' };
  assert.equal(await readAnnualTrialSwitch(), false);
  result = { ok: false, value: null };
  assert.equal(await readAnnualTrialSwitch(), false);
  result = { ok: true, value: null };
  process.env.ANNUAL_TRIAL_OFF = '1';
  assert.equal(await readAnnualTrialSwitch(), false);
  get.mock.mockImplementation(async () => Response.json({ on: true }, { status: 503 }));
  assert.equal(await readAnnualTrialSwitch(), false);
  get.mock.mockImplementation(async () => Response.json({ on: 'true' }));
  assert.equal(await readAnnualTrialSwitch(), false);
  get.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal(await readAnnualTrialSwitch(), false);
});

// 실제 JSX의 카드와 CTA 핸들러를 같은 마운트에서 누른다. 스토어·퍼널 전송만 대체한다.
const react = require('react');
let cursor = 0;
let slots: unknown[] = [];
const effects: Array<() => void> = [];
function collectEffect(effect: () => void, deps: unknown[]) {
  const i = cursor++;
  const prev = slots[i] as unknown[] | undefined;
  if (!prev || deps.some((value, index) => !Object.is(value, prev[index]))) effects.push(effect);
  slots[i] = deps;
}

mockModule('react', {
  ...react,
  useState(initial: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (value: unknown) => { slots[i] = value; }];
  },
  useRef(initial: unknown) {
    const i = cursor++;
    return slots[i] ??= { current: initial };
  },
  useEffect: collectEffect,
  useLayoutEffect: collectEffect,
  useCallback: (fn: unknown) => fn,
});
require.extensions['.css'] = mod => { mod.exports = { __esModule: true, default: new Proxy({}, { get: (_, name) => name }) }; };
const events: string[] = [];
const purchases: unknown[][] = [];
mockModule('../src/hooks/useProStatus', { useProStatus: () => ({
  offers: [], ready: true, isPro: false,
  purchase: async (...args: unknown[]) => { purchases.push(args); return { ok: false, cancelled: true }; },
}) });
mockModule('../src/lib/app/funnel', { noteFunnelSrc() {}, trackFunnel: (stage: string, { src }: { src: string }) => events.push(stage + '/' + src) });
mockModule('next/navigation', { useRouter: () => ({}) });
mockModule('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
mockModule('../src/components/app/watchlist/BottomSheet', { afterSheetHistory() {} });
const { ProPaywall } = require('../src/components/app/ProPaywall');
const { renderToStaticMarkup } = require('react-dom/server');

function draw(props: Record<string, unknown>) {
  cursor = 0;
  effects.length = 0;
  return ProPaywall({ locale: 'ko', src: 'daily_open', onClose() {}, offers: [monthly, annual], ...props });
}
type Element = ReactElement<{ children?: unknown; className?: string; 'data-plan'?: string; onClick?: () => void | Promise<void> }>;
function buttons(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!react.isValidElement(node)) return [];
  const el = node as Element;
  return el.type === 'button' ? [el] : buttons(el.props.children);
}

test('체험 기본과 바꿔 누른 상품의 일정·고지·패키지·퍼널', async (t) => {
  const win = { setTimeout: () => 0, clearTimeout() {} };
  Object.assign(globalThis, { window: win, document: { activeElement: null, body: {} }, HTMLElement: class {} });
  t.after(() => { for (const k of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, k); });
  for (const annualOn of [true, false]) {
    slots = [];
    events.length = purchases.length = 0;
    const props = { trialHead: true, annualTrialDefault: annualOn };
    let tree = draw(props);
    for (const effect of effects) effect();
    for (const [index, p] of (annualOn ? [annual, monthly] : [monthly, annual]).entries()) {
      if (index) {
        buttons(tree).find(el => el.props['data-plan'] === p.plan)!.props.onClick!();
        tree = draw(props);
        for (const effect of effects) effect();
      }
      const html: string = renderToStaticMarkup(tree);
      assert.ok(html.includes(`aria-checked="true" data-plan="${p.plan}"`));
      assert.ok(html.includes('7일 무료 체험 · 월 CA$8.29') && html.includes('7일 무료로 시작'));
      const steps = html.split('data-trial-steps')[1].split('</ol>')[0];
      const fine = html.split('class="fine"')[1].split('</p>')[0];
      assert.ok(steps.includes(p.priceString) && fine.includes(p.priceString));
      const other = p === annual ? monthly : annual;
      assert.ok(!steps.includes(other.priceString) && !fine.includes(other.priceString));
      assert.ok(fine.includes(p === annual ? '1년마다' : '매월'));
      assert.ok(fine.includes('7일 무료 체험') && fine.includes('24시간 전까지 해지') && fine.includes('구독 관리'));
      await buttons(tree).find(el => el.props.className === 'cta')!.props.onClick!();
      assert.deepEqual(purchases.at(-1), [p.plan, 'daily_open', p.pkg, undefined]);
    }
    const first = annualOn ? 'annual' : 'monthly';
    const second = annualOn ? 'monthly' : 'annual';
    assert.equal(events.filter(e => e === 'open/daily_open').length, 1);
    assert.equal(events.filter(e => e === 'cta/daily_open').length, 2);
    assert.deepEqual(events.filter(e => e.startsWith('trial_')), [
      `trial_default_${first}/daily_open`, `trial_cta_${first}/daily_open`, `trial_cta_${second}/daily_open`,
    ]);
  }
});

test('연간 자격 모름은 월간, 체험 없는 정가 페이월은 스위치 양쪽 HTML 동일', () => {
  slots = [];
  const mixed = { trialHead: true, annualTrialDefault: true, offers: [monthly, { ...annual, trialDays: null }] };
  const monthlyTree = draw(mixed);
  assert.match(renderToStaticMarkup(monthlyTree), /aria-checked="true" data-plan="monthly"/);
  buttons(monthlyTree).find(el => el.props['data-plan'] === 'annual')!.props.onClick!();
  const paid = renderToStaticMarkup(draw(mixed));
  assert.ok(paid.indexOf('data-plan="annual"') < paid.indexOf('data-plan="monthly"'));
  assert.match(paid, /aria-checked="true" data-plan="annual"/);
  assert.ok(!paid.includes('7일 무료로 시작') && !paid.includes('data-trial-steps'));
  const offers = [monthly, annual].map(p => ({ ...p, trialDays: null }));
  for (const trialHead of [true, false]) {
    slots = [];
    const on = renderToStaticMarkup(draw({ trialHead, offers, annualTrialDefault: true }));
    slots = [];
    assert.equal(on, renderToStaticMarkup(draw({ trialHead, offers, annualTrialDefault: false })));
    assert.match(on, /aria-checked="true" data-plan="annual"/);
    assert.ok(!on.includes('data-trial-steps'));
  }
});

test('기존 관문만 7일 상품 우선 · 직접 선택 유지 · 신규 관문과 같은 선택의 HTML은 그대로', async t => {
  const Main = require('./helpers/fromMain').fromMain('src/components/app/ProPaywall.tsx', '03516d563').ProPaywall;
  Object.assign(globalThis, { window: { setTimeout: () => 0, clearTimeout() {} },
    document: { activeElement: null, body: {}, visibilityState: 'visible' }, HTMLElement: class {} });
  t.after(() => { for (const k of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, k); });
  for (const annualTrialDefault of [false, true]) for (const trials of ['monthly', 'annual', 'both', 'none']) {
    const list = [monthly, annual].map(p => ({ ...p, trialDays: trials === 'both' || trials === p.plan ? 7 : null }));
    for (const offers of [list, [...list].reverse()]) for (const src of ['hard_gate', 'hard_gate_all']) {
      const props = { locale: 'ko', onClose() {}, src, hardGate: true, trialHead: true, annualTrialDefault, offers };
      const spent = trials === 'none' && src === 'hard_gate_all';   // 1/1 체험을 이미 쓴 사람의 기존 관문은 월간부터
      const corrected = trials === 'annual' && !annualTrialDefault;   // 12/17 신규 관문(hard_gate)도 같은 규칙
      slots = []; cursor = 0;
      // 바뀌는 한 조합도 기존 화면에서 연간을 직접 고른 결과와 대조한다.
      let before = Main(props);
      if (corrected || spent) {
        buttons(before).find(el => el.props['data-plan'] === (spent ? 'monthly' : 'annual'))!.props.onClick!();
        cursor = 0;
        before = Main(props);
      }
      slots = []; events.length = 0;
      const tree = draw(props);
      const html = renderToStaticMarkup(tree);
      assert.equal(stripTrustLine(html), withTrialCopy(renderToStaticMarkup(before)));
      const expected = trials === 'monthly' || (trials === 'both' && !annualTrialDefault) || spent ? monthly : annual;
      assert.ok(html.includes(`aria-checked="true" data-plan="${expected.plan}"`));
      for (const effect of effects) effect();
      await new Promise(r => setImmediate(r));
      assert.deepEqual(events.filter(e => e.startsWith('trial_default_')),
        trials === 'none' ? [] : [`trial_default_${expected.plan}/${src}`]);
      if (corrected) {
        await buttons(tree).find(el => el.props.className === 'cta')!.props.onClick!();
        assert.deepEqual(purchases.at(-1), ['annual', src, annual.pkg, undefined]);
        buttons(tree).find(el => el.props['data-plan'] === 'monthly')!.props.onClick!();
        assert.match(renderToStaticMarkup(draw(props)), /aria-checked="true" data-plan="monthly"/);
      }
    }
  }
});

test('Play 예고 · main HTML 비교와 실제 선택 상품별 노출·구매군', async t => {
  const Main = require('./helpers/fromMain').fromMain('src/components/app/ProPaywall.tsx', 'a47fef6a7').ProPaywall;
  const trace: any[] = [];
  const module = require('../src/lib/app/funnel');
  t.mock.method(module, 'trackFunnel', (stage, opts) => trace.push([stage, opts]));
  let platform = 'android', on = true, arm = 't';
  const win = { localStorage: { getItem: () => arm }, Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform }, setTimeout: () => 0, clearTimeout() {} };
  Object.assign(globalThis, { window: win, document: { activeElement: null, body: {}, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, HTMLElement: class {} });
  t.after(() => { for (const k of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, k); });
  let offline = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/app/play-notice');
    if (offline) throw Error('offline');
    return Response.json({ on });
  });
  for (const scenario of ['off', 'control', 'android', 'day0', 'ios', 'web', 'paid', 'code', 'noFreePhase', 'shortTrial', 'gateTerms', 'offline', 'ko', 'ja']) {
    slots = []; trace.length = 0;
    require('../src/lib/app/playNotice').resetPlayNoticeSwitchForTest();   // 스위치는 페이지당 한 번 읽는다 — 시나리오마다 새 페이지
    platform = ['ios', 'web'].includes(scenario) ? scenario : 'android';
    offline = scenario === 'offline';
    on = scenario !== 'off'; arm = scenario === 'control' ? 'c' : 't';
    const offer = { ...monthly, trialDays: scenario === 'paid' ? 0 : scenario === 'shortTrial' ? 3 : 7,
      pkg: { product: { currencyCode: 'INR', defaultOption: { freePhase: scenario === 'noFreePhase' ? null : { billingPeriod: { iso8601: 'P7D' } } } } } };
    const props = { locale: scenario === 'ko' || scenario === 'ja' ? scenario : 'en', src: scenario === 'day0' ? 'day0' : scenario === 'code' ? 'code_miss' : scenario === 'gateTerms' ? 'gate_first' : 'first_run',
      trialHead: scenario !== 'gateTerms', offers: [offer], onClose() {} };
    cursor = 0; effects.length = 0;
    const baseline = withTrialCopy(renderToStaticMarkup(Main(props)));
    slots = [];
    let tree = draw(props);
    for (let i = 0; i < 3; i++) {
      for (const effect of effects) effect();
      await new Promise(r => setImmediate(r));
      tree = draw(props);
    }
    const html = renderToStaticMarkup(tree);
    const treated = ['android', 'day0', 'gateTerms', 'ko', 'ja'].includes(scenario);
    if (treated) {
      assert.match(html, scenario === 'ko' ? /무료 체험을 시작할 때 Google Play가 결제 수단을 확인합니다./ :
        scenario === 'ja' ? /無料体験の開始時にGoogle Playがお支払い方法を確認します。/ : /Google Play checks your payment method/);
      assert.equal(stripTrustLine(html.replace(/<p class="playNotice" data-play-notice="">[^<]+<\/p>/, '')), baseline);
    }
    else assert.equal(stripTrustLine(html), baseline, scenario);
    assert.equal(trace.filter(([st, o]) => st === 'open' && o.arm === arm).length, treated || scenario === 'control' ? 1 : 0, scenario);
    if (treated || scenario === 'control') {
      await buttons(tree).find(b => b.props.className === 'cta')!.props.onClick!();
      assert.equal(trace.filter(([st, o]) => st === 'cta' && o.arm === arm).length, 1);
      assert.equal(purchases.at(-1)?.at(-1), arm);
    }
  }

  // 같은 마운트에서 7일 월간 → 정가 연간 → 월간. 정가 탭은 arm 없이, 노출은 한 번.
  platform = 'android'; on = true; arm = 't'; offline = false;
  require('../src/lib/app/playNotice').resetPlayNoticeSwitchForTest();
  slots = []; trace.length = 0;
  const trial = { ...monthly, pkg: { product: { defaultOption: { freePhase: { billingPeriod: { iso8601: 'P7D' } } } } } };
  const paid = { ...annual, trialDays: null };
  const props = { src: 'hard_gate_all', trialHead: true, offers: [trial, paid] };
  async function settle() {
    let tree = draw(props);
    for (let i = 0; i < 3; i++) {
      for (const effect of effects) effect();
      await new Promise(r => setImmediate(r));
      tree = draw(props);
    }
    return tree;
  }
  let tree = await settle();
  assert.match(renderToStaticMarkup(tree), /data-play-notice/);
  buttons(tree).find(b => b.props['data-plan'] === 'annual')!.props.onClick!();
  tree = await settle();
  assert.doesNotMatch(renderToStaticMarkup(tree), /data-play-notice/);
  await buttons(tree).find(b => b.props.className === 'cta')!.props.onClick!();
  assert.equal(purchases.at(-1)?.at(-1), undefined);
  buttons(tree).find(b => b.props['data-plan'] === 'monthly')!.props.onClick!();
  tree = await settle();
  assert.match(renderToStaticMarkup(tree), /data-play-notice/);
  assert.equal(trace.filter(([st, opts]) => st === 'open' && opts.arm).length, 1);
});

test('첫 실행·재제안 · 체험 조합·스위치·상품 순서별 기본 플랜·버튼·선택 패키지 동일(first_run 연간만 체험·연간 기본 꺼짐은 main 유지)', async t => {
  Object.assign(globalThis, { window: { setTimeout: () => 0, clearTimeout() {} },
    document: { activeElement: null, body: {}, visibilityState: 'visible' }, HTMLElement: class {} });
  t.after(() => { for (const k of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, k); });
  for (const annualOn of [true, false]) for (const trials of ['monthly', 'annual', 'both']) {
    const list = [monthly, annual].map(p => ({ ...p, trialDays: trials === 'both' || trials === p.plan ? 7 : null }));
    const expected = trials === 'annual' || (trials === 'both' && annualOn) ? annual : monthly;
    for (const offers of [list, [...list].reverse()]) {
      let baseline = '';
      for (const src of ['first_run', 'day0', 'reoffer']) {
        slots = [];
        const tree = draw({ src, trialHead: true, annualTrialDefault: annualOn, offers });
        for (const effect of effects) effect();
        const html = renderToStaticMarkup(tree);
        // 관문 12140957 #1: first_run 은 main 그대로(연간만 체험·연간 기본 꺼짐이면 월간 선택) — day0·reoffer는 체험 플랜 우선
        if (src === 'first_run' && trials === 'annual' && !annualOn) {
          assert.ok(html.includes('aria-checked="true" data-plan="' + monthly.plan + '"'));
          continue;
        }
        if (baseline) assert.equal(html, baseline);
        baseline = html;
        assert.ok(html.includes('aria-checked="true" data-plan="' + expected.plan + '"'));
        assert.ok(html.includes('7일 무료로 시작'));
        await buttons(tree).find(el => el.props.className === 'cta')!.props.onClick!();
        assert.deepEqual(purchases.at(-1), [expected.plan, src, expected.pkg, undefined]);
      }
    }
  }
});
