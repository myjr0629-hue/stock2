import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { readFollow, saveFollow, updateFollowDate, claimFollow, finishFollow, FOLLOW_KEY, followCopy } from '../src/lib/app/followEarning';
import { record } from './earningsScorecardFixture';

function storage() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, removeItem: (k: string) => values.delete(k), setItem: (k: string, v: string) => { values.set(k, v); } };
}
const before = Date.parse('2026-10-10T12:00:00Z');
const original = '2026-10-15', corrected = '2026-10-13';
const numbers = { expected: '±3.0%', actual: '−2.0%' };

test('한 발표만 저장하고 이전 날짜 응답과 이미 소진한 카드의 갱신을 거른다', () => {
  const store = storage();
  assert.equal(saveFollow(store, 'JPM', '2026-02-30'), false);
  assert.equal(saveFollow(store, 'JPM', original), true);
  const saved = readFollow(store)!;
  assert.equal(saveFollow(store, 'IBM', original), false);
  assert.equal(updateFollowDate(store, saved, corrected), true);
  assert.equal(updateFollowDate(store, saved, original), false);
  const pending = readFollow(store)!;
  assert.equal(claimFollow(store, pending, 'a'), true);
  assert.equal(claimFollow(store, pending, 'b'), false);
  assert.equal(finishFollow(store, pending, 'b', true), false);
  assert.equal(finishFollow(store, pending, 'a', true), true);
  assert.equal(updateFollowDate(store, pending, corrected), false);
  assert.deepEqual(readFollow(store), { ticker: 'JPM', originalDate: original, date: corrected, shown: true });
});

test('Web Locks 없는 두 문서의 쓰기와 되읽기 사이에 소유자가 바뀌면 패자가 표시하지 않는다', () => {
  const store = storage();
  saveFollow(store, 'JPM', original);
  const saved = readFollow(store)!;
  const racingStore = { ...store, setItem(key: string, raw: string) {
    const other = JSON.parse(raw);
    other.claim.owner = 'second';
    store.setItem(key, JSON.stringify(other));
  } };
  assert.equal(claimFollow(racingStore, saved, 'first'), false);
  assert.equal(finishFollow(store, saved, 'first', false), false);
  assert.equal(finishFollow(store, saved, 'second', false), true);
  assert.equal(claimFollow(store, saved, 'next'), true);
});

function mock(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('GET 공지 행 교체 뒤 저장일·근접일 조회, 철회·다른 종목·다음 분기 제외', async t => {
  let flag: unknown;
  let badStore = false, batches = 0;
  const row = record();
  row.actual!.at = row.at = Date.parse('2026-10-13T23:00:00Z');
  const notices = [{ ticker: 'JPM', date: corrected, hour: 'bmo' }];
  const calendar = require('../src/lib/earningsConfirmed');
  mock('../src/lib/earningsConfirmed', { ...calendar, CONFIRMED_EARNINGS: notices });
  const batchKeys: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/get') {
      assert.equal(url.searchParams.get('key'), 'follow-earning:on');
      return Response.json({ result: flag });
    }
    assert.equal(url.pathname, '/mget');
    const keys = url.searchParams.get('keys')!.split(',');
    batches++;
    batchKeys.push(keys);
    if (badStore) return Response.json({});
    return Response.json({ results: keys.map(key => key === 'earnings:actuals:v1:JPM:' + corrected ? row : null) });
  });
  const { GET } = require('../src/app/api/app/follow-earning/route');
  const get = async (query = '', status = 200) => {
    const res = await GET(new Request('https://local.invalid/api/app/follow-earning' + query));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.status, status);
    return res.json();
  };
  let now = before;
  t.mock.method(Date, 'now', () => now);
  const query = '?t=JPM&date=' + original;
  for (flag of [null, 0, '0']) assert.deepEqual(await get(query), { on: false });
  assert.equal(batches, 0);
  flag = '1';
  assert.deepEqual(await get(), { on: true });
  const identity = { on: true, ticker: 'JPM', date: corrected };
  assert.deepEqual(await get(query), { ...identity, result: null });
  notices[0].date = '2027-01-15';
  now = Date.parse('2026-11-02T15:00:00Z');
  assert.deepEqual(await get('?t=JPM&date=' + corrected), { ...identity, result: numbers });
  assert.equal(batchKeys.at(-1)![0], 'earnings:actuals:v1:JPM:' + corrected);
  assert.deepEqual(await get(query), { ...identity, result: numbers });
  assert.equal(batchKeys.at(-1)!.length, 61);
  assert.equal((await get('?t=JPM&date=2027-01-15')).result, null);
  row.ticker = 'IBM';
  assert.equal((await get(query)).result, null);
  row.ticker = 'JPM';
  row.actual!.check = null;
  assert.equal((await get(query)).result, null);
  badStore = true;
  assert.deepEqual(await get(query, 503), { on: true });
});

test('스위치 통신 실패 때 공용 읽기 종료 후 SDK 추가 시도가 없다', async t => {
  const { _resetEcBreakerForTest } = require('../src/services/redisClient');
  _resetEcBreakerForTest();
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    paths.push(new URL(input).pathname);
    throw new TypeError('fetch failed');
  });
  const { GET } = require('../src/app/api/app/follow-earning/route');
  const res = await GET(new Request('https://local.invalid/api/app/follow-earning?t=JPM&date=' + corrected));
  assert.deepEqual(await res.json(), { on: false });
  const attempts = paths.length;
  assert.ok(attempts >= 1 && attempts <= 2);
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.deepEqual(paths, Array(attempts).fill('/get'));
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
  let enabled = false, ready = false, actual = numbers.actual, now = before;
  const queries: string[] = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    queries.push(url);
    const params = new URL(url, 'https://local.invalid').searchParams;
    const ticker = params.get('t');
    const date = ticker === 'JPM' ? corrected : params.get('date');
    return Response.json(enabled ? { on: true, ticker, date, result: ready ? { ...numbers, actual } : null } : { on: false });
  });
  let mono = 0;
  t.mock.method(performance, 'now', () => mono);
  const observers = new Map<Element, (entries: object[]) => void>();
  class Observer {
    el?: Element;
    constructor(private callback: (entries: object[]) => void) {}
    observe(el: Element) { this.el = el; observers.set(el, this.callback); }
    disconnect() { if (this.el) observers.delete(this.el); }
  }
  Object.assign(globalThis, { IntersectionObserver: Observer });
  t.after(() => Reflect.deleteProperty(globalThis, 'IntersectionObserver'));
  const observe = async (ratio: number, height = 40) => act(async () => {
    for (const [el, callback] of observers) {
      assert.match(el.textContent!, /저장한 발표 결과/);
      callback([{ isIntersecting: ratio > 0, intersectionRatio: ratio, boundingClientRect: { height, width: 310 } }]);
    }
  });
  const { FollowEarningButton: Button, FollowEarningCard: Card, FollowEarningDetail: Detail } = require('../src/components/app/FollowEarning');
  const draw = async (...children: any[]) => act(async () => root.render(h(Fragment, null, h('p', null, '기존 화면'), ...children)));
  const click = async () => {
    const el = container.getElementsByTagName('button')[0];
    await act(async () => el[Object.keys(el).find(k => k.startsWith('__reactProps$'))!].onClick());
  };
  const resume = async () => act(async () => { events.dispatchEvent(new Event('app:resume')); });
  await draw();
  const base = container.toString();
  store.setItem(FOLLOW_KEY, JSON.stringify({ ticker: 'JPM', originalDate: original, date: corrected, shown: null }));
  ready = true;
  for (const locale of ['ko','en','ja'] as const) {
    await draw();
    await draw(h(Button, { locale, date: original, ticker: 'JPM' }), h(Card, { locale }), h(Detail, { locale, date: corrected, ticker: 'JPM' }));
    assert.equal(container.toString(), base);
    assert.ok(followCopy[locale].save);
  }
  store.removeItem(FOLLOW_KEY);
  enabled = true;
  for (const [ticker, date, at] of [['NKE', '2026-12-17', '2026-12-17T16:05:00-05:00'], ['C', corrected, '2026-10-13T08:10:00-04:00']]) {
    now = Date.parse(at);
    ready = false;
    await draw(h(Button, { locale: 'ko', date, ticker }));
    assert.match(container.textContent, /이번 발표 결과 알림 받기/);
    ready = true;
    await resume();
    assert.equal(container.toString(), base);
  }
  ready = false;
  await draw(h(Button, { locale: 'ko', date: original, ticker: 'JPM' }));
  await click(); await click();
  assert.match(container.textContent, /발표 저장됨/);
  await draw(h(Card, { locale: 'ko' }));
  assert.equal(container.toString(), base);
  assert.equal(readFollow(store)?.date, corrected);
  ready = true; enabled = false;
  await resume();
  assert.equal(container.toString(), base);
  ready = enabled = covered = true;
  await resume();
  await observe(1);
  assert.equal(readFollow(store)?.claim, undefined);
  covered = false;
  ready = false;
  await observe(1);
  assert.equal(container.toString(), base); // 시트 뒤에서 철회
  ready = true;
  await draw();
  await draw(h(Card, { locale: 'ko' }), h(Card, { locale: 'ko' }));
  assert.doesNotMatch(container.textContent, /−2.0%/);
  await observe(1, 0); // 812px 화면 맨 아래에 닿는 높이 0 표식
  assert.equal(readFollow(store)?.claim, undefined);
  await observe(0.49);
  assert.equal(container.getElementsByTagName('button').length, 1);
  assert.ok(readFollow(store)?.claim);
  mono += 2000;
  await observe(0.49);
  assert.equal(readFollow(store)?.shown, null);
  await observe(0.5);
  mono += 999;
  await observe(0.5);
  assert.equal(readFollow(store)?.shown, null);
  await draw();
  assert.equal(readFollow(store)?.claim, undefined);
  await draw(h(Card, { locale: 'ko' }));
  actual = '+1.0%';
  await observe(0.5);
  assert.match(container.textContent, /실제 \+1\.0%/);
  await observe(0.5); // 렌더 후 연속 노출 시작
  mono += 900;
  await observe(0.49);
  mono += 200;
  await observe(0.5);
  mono += 999;
  await observe(0.5);
  assert.equal(readFollow(store)?.shown, null);
  mono++;
  await observe(0.5);
  assert.equal(readFollow(store)?.shown, true);
  assert.equal(store.getItem(FOLLOW_KEY)!.includes('%'), false);
  await click();
  assert.deepEqual(paths, ['/ko/app-view/cmd?t=JPM&earning=2026-10-13']);
  store.setItem(FOLLOW_KEY, JSON.stringify({ ...readFollow(store), shown: numbers })); // v1 기기
  ready = false;
  await draw(h(Detail, { locale: 'ko', date: corrected, ticker: 'JPM' }));
  assert.equal(container.toString(), base);
  assert.match(queries.at(-1)!, /t=JPM&date=2026-10-13$/);
  ready = true;
  for (const date of [original, corrected]) {
    await draw(h(Detail, { locale: 'ko', date, ticker: 'JPM' }));
    assert.equal(container.getElementsByTagName('section').length, Number(date === corrected));
  }
  assert.match(container.textContent, /실제 \+1\.0%/);
  assert.equal(scrolled, 1);
  await draw(h(Card, { locale: 'en' }));
  assert.equal(container.toString(), base);
  assert.deepEqual(hits, ['follow_save','follow_card_shown','follow_card_tap']);
});
