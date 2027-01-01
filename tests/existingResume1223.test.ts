import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement as h, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { publishAppActivity } from '../src/lib/native/appActivity';

function mount(t: TestContext) {
  const { DOMImplementation } = require('@xmldom/xmldom');
  const doc = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const) {
    doc[name] = target[name].bind(target);
  }
  doc.visibilityState = 'visible';
  const win = { document: doc, HTMLIFrameElement: class {}, localStorage: { getItem: () => null } };
  doc.defaultView = win;
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  container.addEventListener = () => {};
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishAppActivity(true);
    for (const k of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  const events: string[] = [];
  t.mock.method(require('../src/lib/app/funnelBeacon'), 'trackFunnel',
    (st: string, { src }: { src: string }) => events.push(st + '/' + src));
  t.mock.method(require('../src/lib/app/hardGate'), 'hardGateAllSwitch', async () => true);
  t.mock.method(require('../src/lib/app/gateValue'), 'readGateValue', async () => null);
  t.mock.method(require('../src/lib/app/watchlist'), 'myGateTickers', () => []);
  const ad = { passed: false, checkingGrant: false };
  t.mock.method(require('../src/components/app/useHardGateAdPass'), 'useHardGateAdPass', () => ad);
  const reads: Array<(decision: string) => void> = [];
  let shown = 0;
  const id = require.resolve('../src/components/app/HardGatePaywall');
  const previous = require.cache[id];
  t.after(() => { if (previous) require.cache[id] = previous; else delete require.cache[id]; });
  require.cache[id] = { id, filename: id, loaded: true, exports: {
    prepareHardGate: () => new Promise(resolve => reads.push(decision => resolve({ decision, offers: [], annualOn: false }))),
    HardGatePaywall({ onGateShown }: { onGateShown?: () => void }) {
      useLayoutEffect(() => { shown++; onGateShown?.(); }, [onGateShown]);
      return h('aside');
    },
  } } as NodeModule;
  const { ExistingHardGate } = require('../src/components/app/ExistingHardGate');
  const onSwitch = () => {};
  const render = (tierDecision = 'revenuecat', documentRoute = false) => act(async () => {
    root.render(h(ExistingHardGate, { locale: 'ko', documentRoute, tierDecision, onSwitch }, null));
  });
  return { events, reads, render, root, ad, doc, shown: () => shown };
}

test('WebView가 계속 visible인 네이티브 복귀도 진행 중인 옛 판정에 막히지 않는다', async t => {
  const { reads, render, shown, doc, events } = mount(t);
  await render();
  assert.equal(reads.length, 1);
  await act(async () => { publishAppActivity(false); });
  await act(async () => {
    publishAppActivity(true);
    doc.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () => { reads[0]('hg_timeout'); });
  assert.equal(reads.length, 2);
  await act(async () => { reads[1]('gate'); });
  assert.equal(shown(), 1);
  assert.equal(events.filter(e => e.includes('hg_st_leave_')).length, 1);
  assert.equal(events.filter(e => e.endsWith('/hg_ready')).length, 1);
});

test('등급·광고 확인 대기 뒤 한 번만 표시하고 같은 시트 재확인은 제외', async t => {
  const { reads, render, shown, events, ad } = mount(t);
  await render('loading');
  await act(async () => { reads[0]('gate'); });
  ad.checkingGrant = true;
  await render();
  assert.equal(shown(), 0);
  ad.checkingGrant = false;
  await render();
  await render();
  await act(async () => { publishAppActivity(false); publishAppActivity(true); });
  await act(async () => { reads[1]('gate'); });
  assert.equal(shown(), 1);
  assert.deepEqual(events, ['hg_all_check/hard_gate_all', 'hg_all_skip/hg_ready', 'hg_all_diag/hg_rd_open']);
});

for (const reason of ['pro', 'ad', 'doc', 'leave', 'unmount']) {
  test('준비 뒤 열리지 않은 사유를 한 번만 기록 — ' + reason, async t => {
    const { reads, render, shown, events, ad, root } = mount(t);
    await render('loading');
    await act(async () => { reads[0]('gate'); });
    if (reason === 'pro') await render('entitled');
    if (reason === 'ad') { ad.passed = true; await render(); }
    if (reason === 'doc') await render('loading', true);
    if (reason === 'leave') await act(async () => { publishAppActivity(false); });
    if (reason === 'unmount') await act(async () => { root.render(null); });
    assert.equal(shown(), 0);
    assert.deepEqual(events.filter(e => e.includes('hg_rd_')), ['hg_all_diag/hg_rd_' + reason]);
  });
}

test('복귀 뒤 권한 미확인과 과거의 늦은 무료 응답은 열지 않는다', async t => {
  const { reads, render, shown, events, doc } = mount(t);
  await render();
  await act(async () => {
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    publishAppActivity(false);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(reads.length, 1);
  await act(async () => { publishAppActivity(true); });
  await act(async () => { reads[1]('hg_status'); reads[0]('gate'); });
  assert.equal(shown(), 0);
  assert.equal(events.filter(e => e.endsWith('/hg_status')).length, 1);
  assert.equal(events.filter(e => e.includes('hg_st_leave_')).length, 1);
});

for (const [moduleName, method] of [
  ['../src/lib/app/redeem', 'redeemReturnActive'],
  ['../src/services/revenueCat', 'isStoreFlowActive'],
] as const) {
  test('판정 도중 시작된 결제·코드 복귀 보호 — ' + method, async t => {
    const { reads, render, shown, events } = mount(t);
    await render();
    t.mock.method(require(moduleName), method, () => true);
    await act(async () => { reads[0]('gate'); });
    assert.equal(shown(), 0);
    assert.deepEqual(events, ['hg_all_check/hard_gate_all', 'hg_all_skip/hg_entitled']);
  });
}

test('같은 포그라운드의 추가 판정과 준비 교체를 열림에서 분리', async t => {
  const { reads, render, events, shown } = mount(t);
  await render('loading');
  await act(async () => { reads[0]('gate'); });
  await act(async () => { publishAppActivity(true); });
  await act(async () => { reads[1]('gate'); });
  await render();
  assert.equal(shown(), 1);
  assert.deepEqual(events.filter(e => e.startsWith('hg_all_diag/')),
    ['hg_all_diag/hg_same_fg', 'hg_all_diag/hg_rd_replaced', 'hg_all_diag/hg_rd_open']);
});

test('진단은 앱의 허용된 사유만 독립 키에 집계', async t => {
  const writes: string[] = [];
  const jobs: Promise<void>[] = [];
  function mock(name: string, exports: unknown) {
    const id = require.resolve(name);
    const previous = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
    t.after(() => { if (previous) require.cache[id] = previous; else delete require.cache[id]; });
  }
  const server = require('next/server');
  mock('next/server', { ...server, after: (job: () => Promise<void>) => jobs.push(job()) });
  mock('../src/services/redisClient', { getFromCache: async () => null, setInCache: async (k: string) => writes.push(k) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { EXISTING_GATE_DIAGNOSTICS } = require('../src/lib/app/funnelSchema');
  for (const platform of ['ios', 'android', 'web']) {
    for (const src of [...EXISTING_GATE_DIAGNOSTICS, 'settings']) {
      writes.length = 0;
      await POST(new server.NextRequest(`https://local.test/api/funnel-hit?st=hg_all_diag&s=${src}&p=${platform}`));
      await Promise.all(jobs.splice(0));
      if (platform === 'web' || src === 'settings') assert.deepEqual(writes, []);
      else {
        assert.equal(writes.length, 1);
        assert.ok(writes[0].includes(`:hg_all_diag:${src}:${platform}:`));
      }
    }
  }
});

test('준비 이후 등급 대기 중에 코드 복귀가 시작되면 열지 않는다', async t => {
  const { reads, render, events, shown } = mount(t);
  await render('loading');
  await act(async () => { reads[0]('gate'); });
  t.mock.method(require('../src/lib/app/redeem'), 'redeemReturnActive', () => true);
  await render();
  assert.equal(shown(), 0);
  assert.deepEqual(events, ['hg_all_check/hard_gate_all', 'hg_all_skip/hg_ready', 'hg_all_diag/hg_rd_busy']);
});

test('집계표에서 추가 판정과 시트 준비를 건너뜀·열림에 더하지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync('scripts/mkt-funnel.js', 'utf8');
  const lines: string[] = [];
  await runInNewContext(source + '\nproxyKey = () => ""; main()', {
    module: { exports: {} }, __dirname: 'scripts', AbortSignal,
    process: { argv: ['node', 'mkt-funnel', '1'] },
    require: (name: string) => name === 'path' ? require('node:path') : { readFileSync: () => '' },
    console: { log: (line: string) => lines.push(line) },
    fetch: async (url: string) => {
      const keys = new URL(url).searchParams.get('keys')!.split(',');
      const fake: Record<string, number> = {
        'hg_all_check:hard_gate_all': 4, 'hg_all_skip:hg_ready': 3, 'hg_all_skip:hg_st_held': 1,
        'hg_all_diag:hg_same_fg': 2, 'hg_all_diag:hg_rd_pro': 1, 'hg_all_diag:hg_rd_open': 2, 'open:hard_gate_all': 2,
      };
      return { ok: true, json: async () => ({ results: keys.map(k => {
        const [, stage, src, platform] = k.split(':');
        return platform === 'ios' ? fake[stage + ':' + src] ?? null : null;
      }) }) };
    },
  });
  const row = lines.find(l => l.startsWith('ios  판정 시작 4 · 열림 2')) ?? '';
  assert.match(row, /앞선 시트 열림 1/);
  assert.doesNotMatch(row, /시트 준비/);
  assert.ok(lines.some(l => l.includes('추가 판정 2') && l.includes('시트 준비 3')));
  assert.ok(lines.some(l => l.includes('열림 확인 2 · 늦은 PRO 1')));
});

test('카드를 부탁한 뒤 들어온 알림 탭의 종목으로 한 번만 다시 읽는다', async t => {
  const gate = require('../src/lib/app/gateValue');
  const { reads, render, shown } = mount(t);
  const asked: unknown[] = [];
  t.mock.method(gate, 'readGateValue', async (...a: unknown[]) => { asked.push(a[5]); return null; });
  await render();
  const early = asked.length;
  gate.notePushFocus('/ko/app-view/earnings?week=2027-01-18&f=NFLX');
  await act(async () => { reads[0]('gate'); });
  assert.equal(shown(), 1);
  assert.deepEqual(asked.slice(early).at(-1), 'NFLX');
  assert.equal(asked.filter(x => x === 'NFLX').length, 1);
  gate.notePushFocus('/ko/app-view/dash');
});

test('성적표 알림으로 넘어가는 중에는 관문이 뜨지 않고, 성적표를 나오면 뜬다', async t => {
  const gate = require('../src/lib/app/gateValue');
  const { reads, render, shown } = mount(t);
  await render();
  gate.notePushFocus('/ko/app-view/year');
  await act(async () => { reads[0]('gate'); });
  assert.equal(shown(), 0);
  await render('revenuecat', true); // 성적표 도착
  assert.equal(gate.pushTapPath(), null);
  await render();                   // 종목 화면으로 나감
  await act(async () => { reads.at(-1)!('gate'); });
  assert.equal(shown(), 1);
});
