import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { readFollow, saveFollow, updateFollow, FOLLOW_KEY, followCopy } from '../src/lib/app/followEarning';
import { record } from './earningsScorecardFixture';

function storage() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}
const before = Date.parse('2026-10-10T12:00:00Z');
const original = '2026-10-15', corrected = '2026-10-13';
const numbers = { expected: '±3.0%', actual: '−2.0%' };

test('미래 발표 하나만 저장하고 날짜 정정 전 응답·재저장·중복 노출을 거른다', () => {
  const store = storage();
  for (const date of ['2026-02-30', '2026-10-01']) assert.equal(saveFollow(store, 'JPM', { date }, before), false);
  assert.equal(saveFollow(store, 'JPM', { date: original, epsActual: 0 }, before), false);
  assert.equal(saveFollow(store, 'JPM', { date: original }, before), true);
  const saved = readFollow(store)!;
  assert.equal(saveFollow(store, 'IBM', { date: original }, before), false);
  assert.equal(updateFollow(store, saved, corrected, null), true);
  assert.equal(updateFollow(store, saved, original, numbers), false);
  const pending = readFollow(store)!;
  assert.equal(updateFollow(store, pending, corrected, numbers), true);
  assert.equal(updateFollow(store, pending, corrected, numbers), false);
  assert.equal(updateFollow(store, pending, corrected, null), false);
  assert.deepEqual(readFollow(store), { ticker: 'JPM', originalDate: original, date: corrected, shown: numbers });
});

function mock(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('GET 기본 꺼짐·저장소 실패·일정 변경·다음 분기 제외·늦은 실행의 확정 결과', async t => {
  let flag: unknown;
  let reads = 0;
  const row = record();
  row.actual!.at = row.at = Date.parse('2026-10-13T23:00:00Z');
  mock('@upstash/redis', { Redis: { fromEnv: () => ({ get: async (key: string) => {
    assert.equal(key, 'follow-earning:on');
    if (flag instanceof Error) throw flag;
    return flag;
  } }) } });
  mock('../src/services/redisClient', { getAuthoritativeCache: async (key: string) => {
    assert.equal(key, 'earnings:actuals:v1:JPM:2026-10-13');
    reads++;
    return { ok: true, value: row };
  } });
  const { GET } = require('../src/app/api/app/follow-earning/route');
  const get = async (query = '') => {
    const res = await GET(new Request('https://local.invalid/api/app/follow-earning' + query));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return res.json();
  };
  let now = before;
  t.mock.method(Date, 'now', () => now);
  const query = '?t=JPM&date=' + original;
  for (flag of [null, 0, '0', new Error()]) assert.deepEqual(await get(query), { on: false });
  flag = '1';
  assert.deepEqual(await get(), { on: true });
  assert.deepEqual(await get('?t=JPM&date=2027-01-15'), { on: true });
  const identity = { on: true, ticker: 'JPM', date: corrected };
  assert.deepEqual(await get(query), identity);
  assert.equal(reads, 0);
  now = Date.parse('2026-11-02T15:00:00Z');
  assert.deepEqual(await get(query), { ...identity, result: numbers });
  row.actual!.check = null;
  assert.deepEqual(await get(query), { ...identity, result: null });
});

test('375폭 DOM · 세 언어 off HTML 동일 · 저장·복귀·한 번 노출·탭·지정 발표 상세', async t => {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const events = new EventTarget(), store = storage();
  doc.addEventListener = events.addEventListener.bind(events);
  doc.removeEventListener = events.removeEventListener.bind(events);
  doc.visibilityState = 'visible';
  let covered = false, scrolled = 0;
  doc.querySelector = () => covered ? {} : null;
  const elem = Object.getPrototypeOf(doc.documentElement);
  Object.assign(elem, { addEventListener() {}, removeEventListener() {}, style: {},
    getBoundingClientRect: () => ({ top: 66, bottom: 66 }), scrollIntoView: () => scrolled++ });
  doc.defaultView = { document: doc, localStorage: store, innerWidth: 375, innerHeight: 812, HTMLIFrameElement: class {} };
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    t.after(() => { Reflect.deleteProperty(globalThis, 'navigator'); });
  }
  Object.assign(globalThis, { window: doc.defaultView, document: doc, HTMLElement: elem.constructor, IS_REACT_ACT_ENVIRONMENT: true });
  const container = doc.createElement('main');
  doc.documentElement.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of ['window','document','HTMLElement','IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, k);
  });
  const hits: string[] = [], paths: string[] = [];
  mock('next/navigation', { useRouter: () => ({ push: (url: string) => paths.push(url) }) });
  mock('../src/lib/app/funnelBeacon', { trackFunnel: (stage: string, { src }: { src: string }) => {
    assert.equal(stage, 'onestock_why'); hits.push(src);
  } });
  mock('../src/lib/app/coveringSheet', { coveringSheet: () => false });
  require.extensions['.css'] = mod => { mod.exports = { strip: 'strip', card: 'card' }; };
  let enabled = false, ready = false;
  t.mock.method(Date, 'now', () => before);
  t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(
    enabled && url.includes('?') ? { on: true, ticker: 'JPM', date: corrected, result: ready ? numbers : null } : { on: enabled }));
  const { FollowEarningButton: Button, FollowEarningCard: Card, FollowEarningDetail: Detail } = require('../src/components/app/FollowEarning');
  const draw = async (...children: any[]) => act(async () => root.render(h(Fragment, null, h('p', null, '기존 화면'), ...children)));
  const click = async () => {
    const el = container.getElementsByTagName('button')[0];
    await act(async () => el[Object.keys(el).find(k => k.startsWith('__reactProps$'))!].onClick());
  };
  const resume = async () => act(async () => { events.dispatchEvent(new Event('app:resume')); });
  await draw();
  const base = container.toString();
  for (const locale of ['ko','en','ja'] as const) {
    await draw(h(Button, { locale, date: original, ticker: 'JPM' }), h(Card, { locale }), h(Detail, { locale, date: corrected, ticker: 'JPM' }));
    assert.equal(container.toString(), base);
    assert.ok(followCopy[locale].save);
  }
  enabled = true;
  await draw(h(Button, { locale: 'ko', date: original, ticker: 'JPM' }));
  await resume();
  await click(); await click();
  assert.match(container.textContent, /발표 저장됨/);
  await draw(h(Card, { locale: 'ko' }));
  assert.equal(container.toString(), base);
  assert.equal(readFollow(store)?.date, corrected);
  ready = true; enabled = false;
  await resume();
  assert.equal(container.toString(), base);
  assert.equal(readFollow(store)?.shown, null);
  ready = enabled = covered = true;
  await resume();
  assert.equal(readFollow(store)?.shown, null);
  covered = false;
  await draw();
  await draw(h(Card, { locale: 'ko' }), h(Card, { locale: 'ko' }));
  assert.equal(container.getElementsByTagName('button').length, 1);
  assert.match(container.textContent, /2026-10-13 · 예상 ±3.0% → 실제 −2.0%/);
  await click();
  assert.deepEqual(paths, ['/ko/app-view/cmd?t=JPM&earning=2026-10-13']);
  for (const date of [original, corrected]) {
    await draw(h(Detail, { locale: 'ko', date, ticker: 'JPM' }));
    assert.equal(container.getElementsByTagName('section').length, Number(date === corrected));
  }
  assert.equal(scrolled, 1);
  await draw(h(Card, { locale: 'en' }));
  assert.equal(container.toString(), base);
  assert.deepEqual(hits, ['follow_save','follow_card_shown','follow_card_tap']);
  assert.ok(store.getItem(FOLLOW_KEY));
});
