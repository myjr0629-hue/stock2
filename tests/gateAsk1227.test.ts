import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { FUNNEL_SRCS, FUNNEL_STAGES, GATE_ASK_REASONS, validGateAsk } from '../src/lib/app/funnelSchema';
import { claimGateAsk, finishGateAsk, gateAskDue, notePlayRetryDay, readGateAskSwitch } from '../src/lib/app/gateAsk';

function stub(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
require.extensions['.css'] = m => { m.exports = { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) }; };
const events: string[] = [];
stub('../src/lib/app/funnel', { trackFunnel: (stage: string, o: { src: string }) => events.push(stage + '/' + o.src) });

const KEY = 'signumhq.app.gateAsk.v1';
const DAY = 86_400_000;

function device(t: TestContext) {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const target = new EventTarget();
  Object.assign(doc, { visibilityState: 'visible', addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target) });
  const proto = Object.getPrototypeOf(doc.documentElement);
  Object.assign(proto, { addEventListener() {}, removeEventListener() {}, style: {}, focus() {}, getBoundingClientRect: () => ({ height: 0 }) });
  const saved = new Map<string, string>();
  const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); } };
  let reach = () => {};
  class Observer {
    constructor(private fn: (entries: object[]) => void) {}
    observe() { reach = () => this.fn([{ isIntersecting: true, intersectionRatio: 1 }]); }
    disconnect() { reach = () => {}; }
  }
  doc.defaultView = { document: doc, localStorage: storage, HTMLIFrameElement: class {} };
  Object.assign(globalThis, { window: doc.defaultView, document: doc, IntersectionObserver: Observer,
    getComputedStyle: () => ({}), IS_REACT_ACT_ENVIRONMENT: true });
  let now = Date.parse('2027-01-01T03:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let reply: () => Response = () => Response.json({ on: true });
  const request = t.mock.method(globalThis, 'fetch', async () => reply());
  const { GateAskCard } = require('../src/components/app/GateAskCard') as typeof import('../src/components/app/GateAskCard');
  const el = doc.createElement('div');
  let root = createRoot(el);
  const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r)); });
  const show = async (props = {}) => {
    await act(async () => root.render(h(GateAskCard, { locale: 'ko', visible: true, trial: true, blocked: false, ...props })));
    await flush();
  };
  const reopen = async (props = {}) => { await act(async () => root.unmount()); root = createRoot(el); await show(props); };
  const buttons = () => Array.from(el.getElementsByTagName('button') as ArrayLike<any>);
  const pick = async (i: number) => {
    const b = buttons()[i];
    const click = b[Object.keys(b).find(k => k.startsWith('__reactProps$'))!].onClick;
    await act(async () => { click(); click(); });
    await flush();
  };
  events.length = 0;
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['window', 'document', 'IntersectionObserver', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  return { el, saved, storage, request, show, reopen, buttons, pick, flush,
    see: async () => { reach(); await flush(); }, later: (ms: number) => { now += ms; }, answer: (r: () => Response) => { reply = r; } };
}

test('스위치는 명시적 1만 켜짐, 읽기 실패는 꺼짐', async t => {
  let value: unknown;
  stub('@upstash/redis', { Redis: { fromEnv: () => ({ get: async (k: string) => {
    assert.equal(k, 'gate-ask:on');
    if (value instanceof Error) throw value;
    return value;
  } }) } });
  const { GET } = require('../src/app/api/app/gate-ask/route');
  const request = t.mock.method(globalThis, 'fetch', async () => GET());
  for (value of [null, undefined, true, 0, '0', 'on', 2, new Error(), 1, '1']) {
    assert.equal(await readGateAskSwitch(), value === 1 || value === '1');
  }
  assert.equal((await GET()).headers.get('cache-control'), 'no-store');
  for (const reply of [() => new Response('{'), () => Response.json({ on: 'true' }), () => Response.json({ on: true }, { status: 503 }), () => { throw Error(); }]) {
    request.mock.mockImplementation(async () => reply());
    assert.equal(await readGateAskSwitch(), false);
  }
});

test('꺼짐·읽기 실패면 아무것도 그리지 않고, 하루로 세지도 않는다', async t => {
  const d = device(t);
  for (const reply of [() => Response.json({ on: false }), () => new Response(null, { status: 503 })]) {
    d.answer(reply);
    await d.reopen();
    assert.equal(d.el.childNodes.length, 0);
  }
  assert.deepEqual(JSON.parse(d.saved.get(KEY)!), { days: [], done: false });
  d.answer(() => Response.json({ on: true }));
  await d.reopen();
  assert.equal(d.buttons().length, 5);
});

test('첫 답이 보인 날만 하루로 세고, 하루 한 번·최대 3일', async t => {
  const d = device(t);
  await d.show();
  assert.deepEqual(events, [], '화면 아래에 있는 동안은 보임이 아니다');
  await d.reopen();
  assert.equal(d.buttons().length, 5, '못 본 날은 다시 열어도 묻는다');
  for (let day = 1; day <= 3; day++) {
    await d.see();
    assert.equal(events.length, day);
    assert.equal(d.buttons().length, 5, '보인 뒤에도 이 화면에서는 그대로 둔다');
    await d.reopen();
    assert.equal(d.buttons().length, 0, '같은 날 다시 묻지 않는다');
    d.later(DAY);
    await d.reopen();
    assert.equal(d.buttons().length, day < 3 ? 5 : 0);
  }
  assert.deepEqual(events, Array(3).fill('gate_ask_show/hard_gate_all'));
  const calls = d.request.mock.callCount();
  d.later(DAY * 30);
  await d.reopen();
  assert.equal(d.request.mock.callCount(), calls, '끝난 기기는 스위치도 읽지 않는다');
});

for (const [i, reason] of GATE_ASK_REASONS.entries()) {
  test('답은 연속 탭에도 한 번, 다시 묻지 않는다 — ' + reason, async t => {
    const d = device(t);
    await d.show();
    await d.see();
    await d.pick(i);
    assert.deepEqual(events, ['gate_ask_show/hard_gate_all', 'gate_ask_pick/' + reason]);
    assert.equal(d.buttons().length, 0);
    assert.match(d.el.textContent, reason === 'ga_renew' ? /체험이 끝나기 24시간 전까지/ : /알려 주셔서 고맙습니다/);
    d.later(DAY);
    await d.reopen();
    assert.equal(d.buttons().length, 0);
  });
}

test('체험이 없는 화면에서는 체험 해지 안내를 하지 않는다', async t => {
  const d = device(t);
  await d.show({ trial: false });
  await d.pick(1);
  assert.match(d.el.textContent, /알려 주셔서 고맙습니다/);
});

test('세 언어 모두 질문·답 5개·안내가 있고 서로 다르다', async t => {
  const seen = new Set<string>();
  const d = device(t);
  for (const [locale, renew] of [['ko', /24시간 전/], ['en', /24 hours before/], ['ja', /24時間前/]] as const) {
    d.saved.clear();
    await d.reopen({ locale });
    const names = d.buttons().map(b => b.textContent);
    assert.equal(names.length, 5);
    names.forEach(name => { assert.ok(name.trim()); seen.add(name); });
    assert.equal(d.buttons().every(b => b.getAttribute('type') === 'button'), true);
    await d.pick(1);
    assert.match(d.el.textContent, renew);
  }
  assert.equal(seen.size, 15);
});

test('Play 취소 질문이 뜬 날은 거두고, 다음 날 다시 묻는다', async t => {
  const d = device(t);
  await d.show();
  notePlayRetryDay();
  await d.show({ blocked: true });
  assert.equal(d.buttons().length, 0);
  await d.show({ blocked: false });
  assert.equal(d.buttons().length, 0);
  await d.reopen();
  assert.equal(d.buttons().length, 0);
  assert.deepEqual(events, []);
  d.later(DAY);
  await d.reopen();
  assert.equal(d.buttons().length, 5);
});

test('저장소를 못 쓰거나 값이 깨졌으면 묻지 않는다', async t => {
  const d = device(t);
  d.saved.set(KEY, '{"days":3}');
  assert.equal(gateAskDue(), false);
  d.saved.clear();
  const set = d.storage.setItem;
  for (const broken of [() => {}, () => { throw Error(); }]) {
    d.storage.setItem = broken;
    assert.equal(gateAskDue(), false);
    assert.equal(claimGateAsk(), false);
    finishGateAsk();
    await d.reopen();
    assert.equal(d.buttons().length, 0);
  }
  d.storage.setItem = set;
  assert.equal(gateAskDue(), true);
});

test('기존 관문만 질문을 켜고, 자리는 결제 시트의 맨 끝이다', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const source = (name: string) => readFileSync('src/components/app/' + name, 'utf8');
  assert.match(source('ExistingHardGate.tsx'), /<sheet\.Paywall gateAsk /);
  assert.doesNotMatch(source('AppFirstRunOnboarding.tsx'), /gateAsk/);
  assert.match(source('ProPaywall.tsx'), /\{gateAsk && <GateAskCard [^\n]+\n      <\/div>\n      \{retry\.prompt/);
  assert.match(source('usePlayRetry.ts'), /notePlayRetryDay\(\);\n\s+record\('retry_show', src\)/);
  assert.match(source('GateAskCard.module.css'), /\.choice\.choice \{ min-height: 44px !important; \}/);
  assert.match(readFileSync('src/app/[locale]/app-view/settings/page.tsx', 'utf8'), /\.\.\.GATE_ASK_PERSIST_KEYS/);
});

test('서버는 맞는 조합만 자기 키 하나로 센다', async t => {
  const writes: string[] = [];
  const jobs: Promise<void>[] = [];
  stub('../src/services/redisClient', { getFromCache: async () => 2, setInCache: async (k: string, v: number) => { writes.push(`${k}=${v}`); },
    getAuthoritativeCache: async () => ({ ok: true, value: null }), setAuthoritativeCache: async () => true });
  stub('next/server', { ...require('next/server'), after: (job: () => Promise<void>) => { jobs.push(job()); } });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { NextRequest } = require('next/server');
  t.mock.method(Date, 'now', () => Date.parse('2027-01-02T12:00:00Z'));
  const { etDay } = require('../src/lib/app/funnelSchema');
  for (const st of FUNNEL_STAGES.filter(s => s.startsWith('gate_ask'))) for (const s of FUNNEL_SRCS) for (const p of ['ios', 'android', 'web'] as const) {
    writes.length = 0;
    const res = await POST(new NextRequest(`https://signumhq.com/api/funnel-hit?st=${st}&s=${s}&p=${p}&v=1.2`, { method: 'POST' }));
    await Promise.all(jobs.splice(0));
    assert.equal(res.status, 204);
    const ok = p !== 'web' && (st === 'gate_ask_show' ? s === 'hard_gate_all' : s.startsWith('ga_'));
    assert.equal(validGateAsk(st, s, p), ok);
    assert.deepEqual(writes, ok ? [`fxp:${st}:${s}:${p}:${etDay()}=3`] : []);
  }
});

test('판독은 플랫폼별 보임과 이유를 기존 관문 칸에 한 줄로 낸다', async () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const lines: string[] = [];
  await require('node:vm').runInNewContext(readFileSync('scripts/mkt-funnel.js', 'utf8') + '\nproxyKey = () => ""; main()', {
    module: { exports: {} }, __dirname: 'scripts', AbortSignal, process: { argv: ['node', 'mkt-funnel', '1'] },
    require: (name: string) => name === 'path' ? require('node:path') : { readFileSync: () => '' },
    console: { log: (line: string) => lines.push(line) },
    fetch: async (url: string) => ({ ok: true, json: async () => ({ results: new URL(url).searchParams.get('keys')!.split(',').map(k => {
      const [, stage, src, platform] = k.split(':');
      if (platform !== 'ios') return null;
      return stage === 'gate_ask_show' ? 9 : stage === 'gate_ask_pick' ? 1 + GATE_ASK_REASONS.findIndex(r => r === src) : null;
    }) }) }),
  });
  assert.deepEqual(lines.filter(l => l.includes('아직인 이유')).map(l => l.trim()), [
    '아직인 이유(보임 9)  더 써 보고 1 · 자동 결제 걱정 2 · 가격 3 · 무엇이 열리는지 모름 4 · 쿠폰 찾는 중 5',
    '아직인 이유(보임 0)  더 써 보고 0 · 자동 결제 걱정 0 · 가격 0 · 무엇이 열리는지 모름 0 · 쿠폰 찾는 중 0',
  ]);
});
