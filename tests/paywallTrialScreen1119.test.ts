/**
 * ★11/19 체험 머리 화면(ProPaywall trialHead · 체험 적용 시) — 첫 실행 first_run · 기존 사용자 trial_announce 공용.
 *   ① 가치 3줄(미국 주식 앱 핵심 · 옵션/퀀트/대가 렌즈 앞세우지 않음) · 머리 설명(24시간 해지 문장) 없음
 *   ② 버튼 바로 위 체험 일정 3단 — 오늘 무료 · 종료 24시간 전까지 해지(장소) · N일 뒤 «스토어 가격 문자열»·주기·자동 갱신
 *   ③ 연간 카드가 위 · 연간 기본 선택 · 월 환산은 스토어 문자열(pricePerMonthString) 그대로
 *   ④ 3.1.2 고지(오늘 결제 없음·자동 갱신·24시간 전 해지·해지 장소) · 복원·약관·개인정보 링크 유지
 *   ⑤ 종료 전 알림·카운트다운·후기·평생 같은 약속/긴급함 문구 없음
 *   ⑥ 체험 없거나 다른 화면(설정 등)은 예전 그대로(가치 3줄·일정 없음)
 * 실행: npx tsx --test tests/paywallTrialScreen1119.test.ts  (네트워크·실결제 없음)
 */
import assert from 'node:assert/strict';
import Module from 'node:module';
import { test } from 'node:test';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
const React = require('react');
(globalThis as any).React = React;
let cursor = 0;
let slots: any[] = [];
let collectEffects = false;
const effects: Array<() => void> = [];
function collectEffect(fn: () => void) { cursor++; if (collectEffects) effects.push(fn); }
const events: Array<[string, Record<string, string>]> = [];
mock('react', {
  ...React,
  useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], (n: any) => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
  useRef: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
  useCallback: (fn: any) => fn,
  useLayoutEffect: collectEffect,
  useEffect: collectEffect,
});
require.extensions['.css'] = (mod) => { mod.exports = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }; };
const win: any = { setTimeout: () => 0, clearTimeout: () => {} };
(globalThis as any).window = win;
(globalThis as any).document = { activeElement: null, body: {}, contains: () => false };
(globalThis as any).HTMLElement = class {};
let offers: any[] = [];
mock('../src/hooks/useProStatus', { useProStatus: () => ({ isPro: false, ready: true, offers, purchasePending: false, iapAvailable: true, refreshOffers: async () => {}, purchase: async () => ({ ok: false, isPro: false, cancelled: true }), purchaseOffer: async () => ({ ok: false }), restore: async () => ({ ok: true, isPro: false }) }) });
mock('next/navigation', { useRouter: () => ({ push: () => {} }) });
mock('../src/lib/app/funnel', { noteFunnelSrc: () => {}, trackFunnel: (stage: string, opts: Record<string, string>) => events.push([stage, opts]), trackFunnelOutcome: () => {} });
mock('../src/lib/app/funnelBeacon', { trackFunnel: (stage: string, opts: Record<string, string>) => events.push([stage, opts]) });
mock('../src/lib/app/ratingMoments', { markSessionError: () => {} });
mock('../src/components/app/RedeemCodeLink', { RedeemCodeLink: () => null });
mock('../src/lib/app/watchlist', { FREE_LIMIT: 5, MAX_ITEMS: 100 });
mock('../src/lib/app/watchlistFlags', { WATCHLIST_CHIP_TIERING: false });
mock('../src/components/app/watchlist/BottomSheet', { afterSheetHistory: async () => {} });
const { ProPaywall } = require('../src/components/app/ProPaywall') as typeof import('../src/components/app/ProPaywall');
const { renderToStaticMarkup } = require('react-dom/server');
function html(props: Record<string, unknown> = {}) { cursor = 0; slots = []; return renderToStaticMarkup(ProPaywall({ locale: 'ko', annualTrialDefault: true, onClose: () => {}, ...props } as any)); }

const M = { plan: 'monthly', priceString: '₩11,900', price: 11900, currencyCode: 'KRW', pkg: { identifier: '$rc_monthly' } };
const A = { plan: 'annual', priceString: '₩89,000', price: 89000, currencyCode: 'KRW', pricePerMonthString: '₩7,417', pkg: { identifier: '$rc_annual' } };
const TRIAL = [{ ...M, trialDays: 7 }, { ...A, trialDays: 7 }];

test('① 가치 3줄 · 머리 설명 없음 · 옵션 앞세우지 않음', () => {
  offers = [];
  const h = html({ trialHead: true, src: 'first_run', offers: TRIAL });
  assert.ok(h.includes('PRO 7일 무료 체험'));
  const expected = {
    ko: ['주가가 움직인 이유와 위험 요인을 AI가 바로 해설', '종목별 AI 분석과 기관 보유 상세까지 모두 열림', '관심 종목 100개까지 한곳에서 추적'],
    en: ['AI explains why a stock moved, and the risks', 'Full AI analysis and institutional holdings', 'Track up to 100 stocks in one watchlist'],
    ja: ['株価が動いた理由とリスクをAIがすぐ解説', '銘柄別AI分析と機関保有の詳細まで', '気になる株を最大100銘柄まとめてチェック'],
  };
  for (const [locale, rows] of Object.entries(expected)) {
    for (const src of ['first_run', 'hard_gate', 'hard_gate_all']) {
      const values = html({ locale, src, hardGate: src !== 'first_run', trialHead: true, offers: TRIAL }).split('data-trial-vals')[1].split('</ul>')[0];
      assert.deepEqual(Array.from(values.matchAll(/<li[^>]*>([^<]*)<\/li>/g), m => m[1]), rows, locale + '/' + src);
    }
  }
  assert.equal((h.match(/class="val[ "]/g) || []).length, 3, '가치 3줄');
  assert.ok(!/옵션|감마|다크풀|퀀트|대가 렌즈/.test(h), '옵션·고급 지표 앞세우지 않음');
  assert.ok(!h.includes('class="lede"'), '머리 설명 문단 없음');
  // 시세 지연(시간외 15분·허브 폴백)이 있어 체험 화면은 «실시간»을 약속하지 않는다(관문 11192142·11192148)
  for (const loc of ['ko', 'en', 'ja']) assert.ok(!/실시간|real-?time|live|リアルタイム/i.test(html({ locale: loc, trialHead: true, offers: TRIAL }).split('data-trial-vals')[1].split('</ul>')[0]), loc);
});

test('② 일정 3단 — 버튼 바로 위 · 스토어 가격 문자열 · 연간/월간 주기', () => {
  offers = [];
  const h = html({ trialHead: true, src: 'first_run', offers: TRIAL });
  const steps = h.slice(h.indexOf('data-trial-steps'), h.indexOf('</ol>'));
  assert.ok(steps.includes('오늘') && steps.includes('PRO 전부 무료로 열림'));
  assert.ok(steps.includes('종료 24시간 전까지') && steps.includes('기기의 구독 관리에서 해지하면 결제 없음'), '웹·시험 = 기기의 구독 관리');
  assert.ok(steps.includes('7일 뒤') && steps.includes('₩89,000/년 결제 · 이후 매년 자동 갱신'));
  assert.ok(h.indexOf('data-trial-steps') < h.indexOf('7일 무료로 시작'), '일정 → 버튼');
  assert.ok(!h.includes('class="trialTerms"'), '같은 말 한 줄 중복 없음');
  // 월간을 고르면(월간만 체험) 월 가격
  const fm = html({ trialHead: true, src: 'first_run', offers: [{ ...M, trialDays: 7 }, A] });
  assert.ok(fm.includes('월 ₩11,900 결제 · 이후 자동 갱신'));
  // 가격은 받은 문자열 그대로(다른 통화)
  const e = html({ locale: 'en', trialHead: true, offers: [{ ...M, priceString: '$9.99', trialDays: 7 }, { ...A, priceString: '$74.99', pricePerMonthString: '$6.25', trialDays: 7 }] });
  assert.ok(e.includes('$74.99/year, renews automatically') && e.includes('7-day free trial · $6.25/mo') && e.includes('Start 7-day free trial'));
  const j = html({ locale: 'ja', trialHead: true, offers: [{ ...M, priceString: '¥1,280', trialDays: 7 }, { ...A, priceString: '¥12,000', pricePerMonthString: '¥1,000', trialDays: 7 }] });
  assert.ok(j.includes('年額¥12,000を請求・以後毎年自動更新') && j.includes('7日間無料体験 · 月あたり¥1,000') && j.includes('7日間無料で始める'));
});

test('② 해지 장소 — iOS App Store · 안드 Google Play', () => {
  offers = [];
  win.Capacitor = { getPlatform: () => 'ios' };
  assert.ok(html({ trialHead: true, offers: TRIAL }).includes('App Store 구독 관리에서 해지하면'));
  win.Capacitor = { getPlatform: () => 'android' };
  assert.ok(html({ trialHead: true, offers: TRIAL }).includes('Google Play 정기 결제에서 해지하면'));
  assert.ok(html({ locale: 'en', trialHead: true, offers: TRIAL }).includes('Cancel in Google Play subscriptions'));
  delete win.Capacitor;
});

test('③ 연간 카드가 위 · 연간 기본 선택 · 월 환산 스토어 문자열', () => {
  offers = [];
  const h = html({ trialHead: true, offers: TRIAL });
  assert.ok(h.indexOf('data-plan="annual"') < h.indexOf('data-plan="monthly"'), '연간이 위');
  assert.match(h, /aria-checked="true" data-plan="annual"/);
  assert.ok(h.includes('7일 무료 체험 · 월 ₩7,417'));
  // 체험 없는 화면(설정)은 예전 순서(월간 → 연간)
  offers = TRIAL;
  const st = html({ src: 'settings' });
  assert.ok(st.indexOf('data-plan="monthly"') < st.indexOf('data-plan="annual"'));
});

test('④ 3.1.2 고지·링크 유지 · ⑤ 약속/긴급함 문구 없음', () => {
  offers = [];
  for (const loc of ['ko', 'en', 'ja']) {
    const h = html({ locale: loc, trialHead: true, offers: TRIAL });
    if (loc === 'ko') assert.ok(h.includes('오늘은 결제되지 않습니다') && h.includes('자동 갱신') && h.includes('24시간 전까지 해지하면') && h.includes('구독 관리 화면'));
    if (loc === 'en') assert.ok(h.includes('won’t be charged today') && h.includes('renews automatically') && h.includes('24 hours'));
    if (loc === 'ja') assert.ok(h.includes('本日は請求されません') && h.includes('自動更新') && h.includes('24時間前'));
    assert.ok(/구매 복원|Restore purchase|購入を復元/.test(h) && /이용약관|Terms of Use|利用規約/.test(h) && /개인정보처리방침|Privacy Policy|プライバシーポリシー/.test(h));
    assert.ok(!/알림을 보내|remind|リマインド|남은 시간|countdown|선착순|limited time|평생|lifetime|買い切り|★★★★/i.test(h), loc);
  }
});

test('⑥ 체험 없음·다른 화면 = 가치 3줄·일정 없음(예전 화면)', () => {
  offers = [];
  const noTrial = html({ trialHead: true, src: 'first_run', offers: [M, A] });
  assert.ok(!noTrial.includes('data-trial-vals') && !noTrial.includes('data-trial-steps') && noTrial.includes('PRO로 바로 열기'));
  offers = TRIAL;
  const settings = html({ src: 'settings' });
  assert.ok(!settings.includes('data-trial-vals') && !settings.includes('data-trial-steps'));
  assert.ok(settings.includes('class="trialTerms"') && settings.includes('7일 무료로 시작'), '설정 페이월은 11/16 그대로(한 줄 조건)');
  const ctx = html({ trialHead: true, context: { title: 't', lede: 'l', cta: 'c', sections: [] } });
  assert.ok(!ctx.includes('data-trial-steps'), '만료 페이월(context)은 체험 화면 아님');
});

test('관문·첫 실행의 실제 카드와 같은 화면의 open/shown/cta · 세 언어', async () => {
  const { GATE_VALUE_BRIDGE } = require('../src/lib/app/gateValue');
  const trial = [{ ...M, trialDays: 7, pkg: { product: { identifier: 'monthly' } } }];
  const doc = (globalThis as any).document;
  doc.visibilityState = 'visible';
  for (const locale of ['ko', 'en', 'ja']) for (const src of ['hard_gate', 'hard_gate_all', 'first_run', 'day0']) {
    const props = { locale, src, trialHead: true, hardGate: src.startsWith('hard_gate'), offers: trial, onClose() {} };
    for (const value of [false, true]) {
      const gateValue = value ? { locale, why: 'SAMPLE', ticker: 'NVDA' } : null;
      cursor = 0; slots = []; effects.length = 0; events.length = 0; collectEffects = true;
      const tree = ProPaywall({ ...props, gateValue } as any);
      collectEffects = false;
      const markup = renderToStaticMarkup(tree);
      assert.equal(markup.includes('data-gate-value'), value);
      assert.equal(markup.includes(GATE_VALUE_BRIDGE[locale]), value);
      if (value) assert.ok(markup.indexOf('SAMPLE') < markup.indexOf('data-trial-vals'));
      for (const effect of effects) effect();
      const button = tree.props.children[0].props.children.find((n: any) => n?.props?.className === 'cta');
      await button.props.onClick();
      await new Promise<void>(r => setImmediate(r));
      const relevant = events.filter(([st]) => ['open', 'cta', 'gate_value_shown'].includes(st));
      assert.deepEqual(relevant.map(([st]) => st), value ? ['open', 'gate_value_shown', 'cta'] : ['open', 'cta']);
      for (const [, opts] of relevant) assert.deepEqual(opts, { src, locale, variant: value ? 'value' : 'base' });
    }
  }
  const mismatched = { locale: 'ja', why: 'SAMPLE', ticker: 'NVDA' };
  assert.equal(html({ src: 'first_run', gateValue: mismatched }), html({ src: 'first_run' }));
  assert.equal(html({ locale: 'ja', src: 'settings', gateValue: mismatched }), html({ locale: 'ja', src: 'settings' }));
});

test('코드 대안은 다른 페이월과 같은 일정·고지·버튼에 실제 체험 일수 한 줄만 추가한다', () => {
  const offers = [M, { ...A, trialDays: 14 }];
  const code = html({ src: 'code_miss', trialHead: true, offers });
  assert.match(code, /대신 PRO 전체를 14일 무료로 써 보세요/);
  assert.match(code, /aria-checked="true" data-plan="annual"/);
  assert.ok(code.includes('14일 무료로 시작'));
  for (const locale of ['ko', 'en', 'ja']) {
    const base = { locale, trialHead: true, offers: TRIAL };
    const extra = html({ ...base, src: 'code_miss' });
    assert.equal(extra.replace(/<p class="codeMiss">[^<]+<\/p>/, ''), html({ ...base, src: 'first_run' }));
  }
});

function controls(src: string) {
  cursor = 0; slots = []; events.length = 0; effects.length = 0; collectEffects = true;
  const tree = ProPaywall({ locale: 'en', src, trialHead: true, offers: TRIAL, onClose() {},
    adPass: { eligible: true, start() {}, label: 'ad' } } as any);
  collectEffects = false;
  const nodes: any[] = [];
  function visit(node: any) {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node?.props) return;
    nodes.push(node.props);
    visit(node.props.children);
  }
  visit(tree);
  const byClass = (name: string) => nodes.find(p => p.className === name);
  const code = nodes.find(p => 'onOpen' in p);
  return { sheet: byClass('sheet'), cta: byClass('cta'), actions: {
    cta: byClass('cta').onClick, close: byClass('close').onClick, restore: byClass('link').onClick,
    plan_change: nodes.find(p => p.role === 'radio' && !p['aria-checked']).onClick,
    code: () => code.onOpen?.(), ad: nodes.find(p => p.children === 'ad').onClick,
  } };
}

test('마운트마다 처음 고른 동작 하나만 기존 출처로 보낸다', async () => {
  for (const src of ['first_run', 'hard_gate', 'hard_gate_all', 'day0']) {
    for (const action of ['cta', 'code', 'restore', 'close', 'plan_change', 'ad'] as const) {
      const { actions } = controls(src);
      await actions[action]();
      await actions.restore();
      await actions.close();
      await new Promise<void>(r => setImmediate(r));
      assert.deepEqual(events.filter(([stage]) => stage === 'first_act'), [['first_act', { src, action }]]);
    }
  }
});

test('시트 안 CTA 전체 노출·기한·실제 스크롤을 마운트당 한 번씩 구분한다', async t => {
  const src = 'first_run';
  let now = 100;
  let frame: FrameRequestCallback;
  let timeout: () => void;
  let delay: number;
  let visibility: () => void;
  let notify: (entries: any[]) => void;
  let observed: unknown;
  let options: IntersectionObserverInit | undefined;
  const sheet = Object.assign(new EventTarget(), { scrollTop: 0 });
  const button = {};
  class Observer {
    constructor(callback: (entries: any[], source: Observer) => void, init: IntersectionObserverInit) { notify = entries => callback(entries, this); options = init; }
    observe(target: unknown) { observed = target; }
    disconnect() {}
    takeRecords() { return []; }
  }
  t.mock.method(performance, 'now', () => now);
  Object.assign(win, {
    IntersectionObserver: Observer, requestAnimationFrame: (cb: FrameRequestCallback) => { frame = cb; return 1; },
    cancelAnimationFrame() {}, setTimeout: (cb: () => void, ms: number) => { if (ms !== 40) { timeout = cb; delay = ms; } return 1; },
  });
  const doc = (globalThis as any).document;
  doc.addEventListener = (name: string, cb: () => void) => { if (name === 'visibilitychange') visibility = cb; };
  doc.removeEventListener = () => {};
  const sample = (ratio: number) => notify([{ target: button, isIntersecting: ratio > 0, intersectionRatio: ratio, boundingClientRect: { height: 46, width: 320 }, time: now }]);
  try {
    for (const scenario of ['seen', 'below', 'scroll', 'early-scroll', 'late-layout', 'resume']) {
      now = 100; sheet.scrollTop = 0;
      const { sheet: root, cta } = controls(src);
      root.ref.current = sheet;
      assert.ok(cta.ref, '실제 CTA를 관찰한다');
      cta.ref.current = button;
      const cleanups = effects.map(run => run()).filter(fn => typeof fn === 'function') as unknown as (() => void)[];
      frame!(now);
      assert.equal(delay!, 1500);
      assert.equal(observed, button); assert.equal(options?.root, sheet); assert.equal(options?.threshold, 1);
      sample(0.99);
      if (scenario === 'seen') { sample(1); sample(1); }
      if (scenario === 'early-scroll') { sheet.scrollTop = 50; sheet.dispatchEvent(new Event('scroll')); sample(1); }
      if (scenario === 'resume') {
        doc.visibilityState = 'hidden'; visibility!(); now += 3000;
        doc.visibilityState = 'visible'; visibility!(); frame!(now);
        assert.equal(delay!, 1500, '숨김 동안은 기한을 세지 않음(관문 12/8 15:5x)');
        sample(1);
      }
      now += 1500;
      if (scenario !== 'seen') timeout!();
      if (scenario === 'scroll') { sheet.scrollTop = 50; sheet.dispatchEvent(new Event('scroll')); sample(1); sample(1); }
      if (scenario === 'late-layout') sample(1);
      await new Promise<void>(r => setImmediate(r));
      const stages = scenario === 'seen' || scenario === 'resume' ? ['cta_seen'] : scenario.includes('scroll') ? ['cta_below', 'cta_scrolled'] : ['cta_below'];
      assert.deepEqual(events.filter(([st]) => st.startsWith('cta_')), stages.map(st => [st, { src }]), scenario);
      cleanups.forEach(fn => fn());
    }
  } finally { delete win.IntersectionObserver; }
});

const receipt = { ticker: 'MU', implied: 3, actual: -1.15, date: '2026-10-13' };
const base = { locale: 'en', ticker: 'MU', why: 'SAMPLE' };
const flush = () => new Promise<void>(r => setImmediate(r));
function withIos<T>(fn: () => T): T {
  const prev = win.Capacitor; win.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' };
  try { return fn(); } finally { if (prev === undefined) delete win.Capacitor; else win.Capacitor = prev; }
}
function mountReceipt(src: string, withReceipt: boolean, kind?: string, hidden = false, platform = 'ios') {
  const doc = (globalThis as any).document;
  const target = new EventTarget();
  doc.addEventListener = target.addEventListener.bind(target);
  doc.removeEventListener = target.removeEventListener.bind(target);
  doc.visibilityState = hidden ? 'hidden' : 'visible';
  cursor = 0; slots = []; effects.length = 0; collectEffects = true;
  const prevCap = win.Capacitor; win.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform };
  const tree = ProPaywall({ src, locale: 'en', trialHead: true, offers: TRIAL, onClose() {},
    gateValue: { ...base, kind, receipt: withReceipt ? receipt : undefined } } as any);
  collectEffects = false;
  if (prevCap === undefined) delete win.Capacitor; else win.Capacitor = prevCap;
  const markup = renderToStaticMarkup(tree);
  const sheet = tree.props.children[0].props;
  const cleanup = effects.map(run => run());
  return {
    markup,
    visibility(state: string) { doc.visibilityState = state; target.dispatchEvent(new Event('visibilitychange')); },
    async click() { await sheet.children.find((n: any) => n?.props?.className === 'cta').props.onClick(); await flush(); },
    unmount() { for (const f of cleanup) if (typeof f === 'function') (f as Function)(); },
  };
}

function assertReceiptEvents(src: string, withReceipt: boolean, variant = 'value') {
  const detail = { src, locale: 'en', variant, ...(withReceipt && { rcpt: 1 }) };
  assert.deepEqual(events.filter(([stage]) => stage === 'gate_value_shown' || stage === 'cta'),
    [['gate_value_shown', detail], ['cta', detail]]);
  assert.deepEqual(events.filter(([stage]) => stage === 'open'), [['open', { src, locale: 'en', variant }]]);
}

test('관문 카드 렌더링만으로 즉시 shown/cta를 동일하게 표시 · 기존 여백과 본문 순서 유지', async () => {
  for (const src of ['hard_gate', 'hard_gate_all', 'first_run', 'day0']) for (const kind of ['mine', undefined]) {
    for (const withReceipt of [false, true]) {
      events.length = 0;
      const sheet = mountReceipt(src, withReceipt, kind);
      assert.equal(sheet.markup.match(/data-gate-receipt/g)?.length ?? 0, Number(withReceipt));
      if (withReceipt) {
        assert.match(sheet.markup, /SAMPLE.*data-gate-receipt.*Last report MU: priced ±3.0% → moved −1\.15%.*Get daily insights.*data-trial-vals.*class="cta"/);
        assert.equal(sheet.markup.replace(/<p class="fine" data-gate-receipt="">[^<]+<\/p>/, ''),
          withIos(() => html({ src, locale: 'en', trialHead: true, annualTrialDefault: false, offers: TRIAL, gateValue: { ...base, kind } })));
      }
      await sheet.click();
      assertReceiptEvents(src, withReceipt, kind);
      sheet.unmount();
    }
  }
  for (const src of ['hard_gate_onestock', 'settings']) {
    assert.doesNotMatch(html({ src, locale: 'en', onAskAction() {}, gateValue: { ...base, receipt } }), /data-gate-receipt/);
  }
});

test('숨김 중에는 기존 열림을 보류 · 복귀 후 시야 측정 없이 한 번만 집계', async () => {
  events.length = 0;
  const sheet = mountReceipt('first_run', true, undefined, true);
  await flush();
  assert.equal(events.some(([stage]) => stage === 'gate_value_shown'), false);
  sheet.visibility('visible');
  sheet.visibility('hidden');
  sheet.visibility('visible');
  await sheet.click();
  assertReceiptEvents('first_run', true);
  sheet.unmount();
});

test('하드 관문 재마운트 · 첫 카드에 영수증이 있거나 없어도 같은 회차의 CTA 분류를 고정한다', async () => {
  const { hardGateRuns } = require('../src/lib/app/hardGateDelay');
  for (const withReceipt of [true, false]) {
    const run = hardGateRuns.enter(null, false, 100);
    events.length = 0;
    mountReceipt('hard_gate', withReceipt, 'mine').unmount();
    const again = mountReceipt('hard_gate', !withReceipt);
    await again.click();
    again.unmount();
    assertReceiptEvents('hard_gate', withReceipt, 'mine');
    hardGateRuns.leave(200);
    assert.notEqual(hardGateRuns.enter(null, true, 2000000), run);
  }
});

test('영어 iOS 관문 · 영수증과 체험 플랜 두 개가 있을 때만 시트 높이 보정', () => {
  const gateValue = { ...base, receipt };
  const gate = { src: 'hard_gate', hardGate: true, locale: 'en', trialHead: true, offers: TRIAL, gateValue };
  for (const src of ['hard_gate', 'hard_gate_all']) for (const kind of [undefined, 'mine']) {
    const markup = withIos(() => html({ ...gate, src, gateValue: { ...gateValue, kind } }));
    assert.match(markup, /class="sheet receiptTrial"/);
    assert.match(markup, /data-gate-receipt.*data-trial-steps.*data-trust-line.*<button type="button" class="cta">Start 7-day free trial<\/button>.*Restore purchase/);
  }
  for (const changes of [{ gateValue: base }, { offers: [M, A] }, { offers: [TRIAL[0]] },
    { locale: 'ko', gateValue: { ...gateValue, locale: 'ko' } },
    { src: 'first_run', hardGate: false }, { src: 'day0', hardGate: false }]) {
    assert.doesNotMatch(withIos(() => html({ ...gate, ...changes })), /receiptTrial/);
  }
  const previous = win.Capacitor;
  win.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  try { assert.doesNotMatch(html(gate), /receiptTrial|data-gate-receipt/); }
  finally { win.Capacitor = previous; }
});

test('375×667 · 시트의 첫 스크롤 영역과 주 버튼 하단 비교 (ko/en/ja)', t => {
  const { readFileSync } = require('node:fs');
  const css = readFileSync(require.resolve('../src/components/app/ProPaywall.module.css'), 'utf8');
  const rules = new Map<string, Record<string, string>>();
  const root = require('postcss').parse(css);
  root.walkRules((rule: any) => {
    const props: Record<string, string> = {};
    rule.walkDecls((d: any) => { props[d.prop] = d.value; });
    rules.set(rule.selector, props);
  });
  const px = (name: string, prop: string, index = 0) => parseFloat(rules.get('.' + name)![prop].split(' ')[index]);
  const line = (name: string) => px(name, 'font-size') * px(name, 'line-height');
  const border = px('sheet', 'border');
  const width = Math.min(375 - 2 * px('overlay', 'padding'), px('sheet', 'max-width')) - 2 * (border + px('sheet', 'padding', 1));
  assert.equal(width - px('gateValue', 'padding-left') - px('gateValue', 'border-left'), 270);
  const visible = 667 * px('sheet', 'max-height') / 100 - 2 * border;
  const body = 1.45; // app-tokens.css --f-body
  const head = px('head', 'padding') + px('eyebrow', 'font-size') * body + px('title', 'margin') + line('title');
  const card = px('gateValue', 'margin-top') + px('gateInsight', 'max-height') + px('gateBridge', 'margin') + px('gateBridge', 'line-height');
  const plan = Math.max(px('plan.plan', 'min-height'), 2 * (px('plan', 'padding') + px('plan', 'border'))
    + px('planName', 'font-size') * body + px('planMain', 'gap') + line('planSub'));
  const plans = px('plans', 'margin') + px('plans', 'gap') + px('plans', 'margin', 2) + plan;
  const fixed = head + card + plans + px('cta.cta', 'min-height');
  // 실제 렌더 문구를 macOS 시스템 글꼴로 계산한 줄 수. MU 장후 ±14.1%, 영수증 ±3.0% → −1.15%, 연간·월간 2종.
  // 시트 안쪽 기준으로 양수는 남은 높이, 음수는 스크롤이 필요한 높이. 추가 안내가 있는 경우도 따로 계산한다.
  for (const [locale, receipts, vals, steps, notice] of [
    ['ko', 1, 3, 4, 1], ['en', 2, 4, 6, 2], ['ja', 1, 3, 4, 2],
  ] as const) {
    const why = require('../src/lib/app/gateMyStock').myStockWhy({ date: '2026-12-17', hour: 'amc' }, 14.1, locale);
    const props = { src: 'hard_gate', hardGate: true, locale, trialHead: true, gateValue: { ...base, locale, why, receipt } };
    for (const offers of [TRIAL, [M, A]]) {
      const markup = withIos(() => html({ ...props, offers, alerts: false }));
      assert.match(markup, /class="gateInsight".*class="fine" data-gate-receipt="".*class="gateBridge".*class="cta"/);
      assert.equal(markup.match(/data-plan=/g)?.length, 2);
    }
    const receiptHeight = px('fine', 'margin') + receipts * line('fine');
    // 일정 아래와 신뢰 문구 위의 세로 여백은 큰 쪽 하나만 적용된다. Play에는 영수증이 없다.
    const common = fixed + plan + px('vals', 'margin') + 2 * px('vals', 'gap') + vals * line('val')
      + steps * line('step') + 2 * px('steps', 'gap') + line('trustLine');
    const trial = common + receiptHeight + Math.max(px('steps', 'margin', 2), px('trustLine', 'margin'));
    const withPlay = common + px('steps', 'margin', 2) + notice * line('playNotice')
      + Math.max(px('playNotice', 'margin', 2), px('trustLine', 'margin'));
    const benefit = 2 * px('benefit', 'padding') + px('benefit', 'border-bottom');
    const regular = fixed + receiptHeight + px('plan.plan', 'min-height') + px('lede', 'margin') + line('lede')
      + px('benefits', 'margin') + px('benefits', 'border-top') + 4 * benefit
      + (locale === 'en' ? 2 : 1) * px('benefitLead', 'font-size') * px('benefit', 'line-height') + 3 * line('benefit');
    const withAlerts = regular + benefit + line('benefit');
    let trialVisible = visible, saved = 0;
    if (locale === 'en') {
      const compact = rules.get('.sheet.receiptTrial .plans')!.margin.split(' ').map(parseFloat);
      saved = px('plans', 'margin') - compact[0] + px('plans', 'margin', 2) - compact[2]
        + px('vals', 'margin') - parseFloat(rules.get('.sheet.receiptTrial .vals')!['margin-top']);
      assert.ok(visible < trial && trial - receiptHeight < visible, '기존 88vh에서 두 줄 영수증이 있을 때 CTA 일부 잘림');
      const media = root.nodes.find((n: any) => n.name === 'media' && n.nodes.some((r: any) => r.selector === '.sheet.receiptTrial'));
      assert.equal(media?.params, '(max-height: 700px)');
      assert.equal(rules.get('.sheet.receiptTrial')?.['max-height'], '100%');
      trialVisible = 667 - 2 * (px('overlay', 'padding') + border);
      assert.ok(trialVisible - (trial - saved) >= 22);
      for (const height of [844, 932]) assert.ok(height * px('sheet', 'max-height') / 100 - 2 * border > trial);
    }
    const room = [trialVisible - (trial - saved), visible - withPlay, visible - regular, visible - withAlerts].map(n => +n.toFixed(2));
    t.diagnostic(`${locale} · iOS 체험 첫 영역 ${trialVisible.toFixed(2)}px · 체험/Play 안내 포함/일반/알림 포함 여유(px) ${room.join(' / ')}`);
    assert.deepEqual(room.map(n => n >= 0), [true, locale !== 'en', true, locale !== 'en']);
  }
});

test('12/14 영수증은 iOS 만 — 안드는 카드 데이터가 있어도 줄을 그리지 않고 rcpt 도 없다', () => {
  const sheet = mountReceipt('hard_gate', true, undefined, false, 'android');
  assert.equal(sheet.markup.match(/data-gate-receipt/g)?.length ?? 0, 0);
});

test('day0 안드로이드 영수증 노출·집계 없음', async () => {
  events.length = 0;
  const sheet = mountReceipt('day0', true, 'mine', false, 'android');
  assert.doesNotMatch(sheet.markup, /data-gate-receipt/);
  await sheet.click();
  assertReceiptEvents('day0', false, 'mine');
  sheet.unmount();
});

test('안드 기존 관문은 첫 교차 뒤 비활성·잘림·중앙 가림을 별도 구분한다', t => {
  const { existingGateCtaState } = require('../src/lib/app/paywallCtaVisibility');
  const doc = (globalThis as any).document;
  const previous = { width: win.innerWidth, height: win.innerHeight, hit: doc.elementFromPoint };
  t.after(() => {
    win.innerWidth = previous.width; win.innerHeight = previous.height; doc.elementFromPoint = previous.hit;
  });
  win.innerWidth = 360; win.innerHeight = 640;
  const sheet = { clientTop: 1, clientHeight: 561, getBoundingClientRect: () => ({ top: 29 }) };
  let bottom = 590;
  const button = {
    disabled: false, closest: () => null,
    getBoundingClientRect: () => ({ left: 40, right: 320, width: 280, height: 46, top: bottom - 46, bottom }),
    contains: (node: unknown) => node === button,
  };
  const state = () => existingGateCtaState(sheet, button);
  doc.elementFromPoint = (x: number, y: number) => { assert.deepEqual([x, y], [180, 567]); return button; };
  assert.equal(state(), 'hg_cta_ready');
  doc.elementFromPoint = () => ({});
  assert.equal(state(), 'hg_cta_covered');
  bottom = 592;
  assert.equal(state(), 'hg_cta_clipped');
  bottom = 590;
  button.disabled = true;
  assert.equal(state(), 'hg_cta_disabled');
  button.disabled = false;
  assert.equal(existingGateCtaState(sheet, { ...button, closest: () => sheet }), 'hg_cta_disabled');
});
