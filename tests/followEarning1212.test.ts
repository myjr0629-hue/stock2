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
  now = Date.parse('2026-10-14T15:00:00Z');
  assert.deepEqual(await get(query), { ...identity, result: numbers }); // 스냅샷 없는 구버전 기록
  await t.test('현재 공지의 장·날짜 정정이 지난 스냅샷보다 우선한다', async () => {
    row.notice = { ticker: 'JPM', date: corrected, hour: 'bmo' };
    notices[0].hour = 'amc';
    const { resultEligibility } = require('../src/lib/signals/earningsResult');
    assert.deepEqual(resultEligibility(notices[0], row, now), { ok: false, reason: 'record_mismatch' });
    assert.deepEqual(await get(query), { ...identity, result: null }); // 정정 공지가 스냅샷보다 우선
    notices[0].date = original;
    assert.deepEqual(await get(query), { ...identity, date: original, result: null });
  });
  notices[0].date = '2027-01-15';
  assert.deepEqual(await get('?t=JPM&date=' + corrected), { ...identity, result: numbers });
  assert.equal(batchKeys.at(-1)![0], 'earnings:actuals:v1:JPM:' + corrected);
  assert.deepEqual(await get(query), { ...identity, result: numbers });
  assert.equal(batchKeys.at(-1)!.length, 61);
  assert.equal((await get('?t=JPM&date=2027-01-15')).result, null);
  now = Date.parse('2026-11-02T15:00:00Z');
  assert.equal((await get(query)).result, null); // 푸시의 4일 기한
  now = Date.parse('2026-10-14T15:00:00Z');
  delete row.notice;
  assert.equal((await get(query + '&hour=bmo')).result, null);
  row.notice = { ticker: 'JPM', date: corrected, hour: 'amc' };
  assert.equal((await get(query)).result, null);
  row.notice.hour = 'bmo';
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
  let barTop: number | null = null, cssHeight = '', bodyTop = 66;
  doc.querySelector = (selector: string) => selector === '.app-tabbar'
    ? barTop === null ? null : { getBoundingClientRect: () => ({ top: barTop, height: 60 }) }
    : covered ? {} : null;
  const elem = Object.getPrototypeOf(doc.documentElement);
  Object.assign(elem, { addEventListener() {}, removeEventListener() {}, style: {},
    getBoundingClientRect: () => ({ top: bodyTop, bottom: bodyTop + 40, height: 40, left: 10, right: 320, width: 310 }), scrollIntoView: () => scrolled++ });
  doc.defaultView = { document: doc, localStorage: store, innerWidth: 375, innerHeight: 812, getComputedStyle: () => ({ getPropertyValue: (key: string) => key === '--app-tabbar-height' ? cssHeight : '' }), HTMLIFrameElement: class {} };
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
    await draw(h(Button, { locale, hour: 'bmo', date: original, ticker: 'JPM' }), h(Card, { locale }), h(Detail, { locale, date: corrected, ticker: 'JPM' }));
    assert.equal(container.toString(), base);
    assert.ok(followCopy[locale].save);
  }
  store.removeItem(FOLLOW_KEY);
  enabled = true;
  for (const [ticker, date, at] of [['NKE', '2026-12-17', '2026-12-17T16:05:00-05:00'], ['C', corrected, '2026-10-13T08:10:00-04:00']]) {
    now = Date.parse(at);
    ready = false;
    await draw(h(Button, { locale: 'ko', hour: ticker === 'NKE' ? 'amc' : 'bmo', date, ticker }));
    assert.match(container.textContent, /이번 발표 결과 알림 받기/);
    ready = true;
    await resume();
    assert.equal(container.toString(), base);
  }
  now = Date.parse('2026-10-14T03:58:00Z'); // UTC 14일, ET 13일
  const button = (date: string, hour: string | null) => h(Button, { ticker: 'HD', date, hour, locale: 'ko' });
  ready = false;
  await t.test('과거일·빈 장 구분·장중 발표는 저장 버튼과 조회가 없다', async () => {
    const beforeInvalid = queries.length;
    for (const [date, hour] of [['2026-10-12', 'bmo'], [corrected, ''], [original, null], [original, 'dmh']] as const) {
      await draw(button(date, hour));
      assert.equal(container.toString(), base);
    }
    assert.equal(queries.length, beforeInvalid);
  });
  await t.test('ET 오늘 미확정 버튼을 누를 때 확정됐으면 조회 후 저장 없이 제거한다', async () => {
    await draw(button(corrected, 'bmo'));
    assert.match(container.textContent, /이번 발표 결과 알림 받기/);
    const beforeTap = queries.length;
    ready = true;
    await click();
    assert.equal(queries.length, beforeTap + 1);
    assert.equal(container.toString(), base);
    assert.equal(readFollow(store), null);
  });
  await t.test('상세를 열어 둔 채 ET 자정을 넘으면 탭 없이 버튼이 사라진다', async () => {
    ready = false;
    now = Date.parse('2026-10-14T03:59:59.980Z');
    await draw(button(corrected, 'bmo'));
    await resume();
    assert.match(container.textContent, /이번 발표 결과 알림 받기/);
    now += 20;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(container.toString(), base);
    assert.equal(readFollow(store), null);
    now = before;
  });
  ready = false;
  await draw(h(Button, { locale: 'ko', hour: 'bmo', date: original, ticker: 'JPM' }));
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
  await t.test('철회 후 탭은 이동 없이 제거하고 확정 탭만 새 GET 후 이동한다', async () => {
    // 이미 그린 수치를 철회한 뒤 탭하면 GET 한 번 후 이동 없이 제거한다.
    const beforeWithdraw = queries.length;
    ready = false;
    await click();
    assert.equal(queries.length, beforeWithdraw + 1);
    assert.deepEqual(paths, []);
    assert.equal(container.toString(), base);
    assert.equal(readFollow(store)?.claim, undefined);
    ready = true;
    await resume();
    await observe(1);
    const beforeNavigate = queries.length;
    await click();
    assert.equal(queries.length, beforeNavigate + 1);
    assert.deepEqual(paths, ['/ko/app-view/cmd?t=JPM&earning=2026-10-13']);
  });
  await t.test('본문 교차율 100%여도 탭바 요소·CSS·기본 높이 아래에서 소진되지 않는다', async () => {
    // 뷰포트 교차율이 100%여도 실제 탭바·CSS 높이·기본 60px 경계 아래면 미소진.
    for (const [bar, css, top] of [[700, '', 700], [null, '92px', 701], [null, '', 733]] as const) {
      barTop = bar; cssHeight = css; bodyTop = top;
      await observe(1);
      mono += 1100;
      await observe(1);
      assert.equal(readFollow(store)?.shown, null);
    }
  });
  await t.test('본문 절반이 1초 연속 보이면 즉시 제거되고 같은 화면과 복귀에서 수치가 사라진다', async () => {
    bodyTop = 732; // 기본 경계 752px 안에 정확히 20/40px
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
    assert.equal(container.toString(), base);
    covered = true;
    await draw(h(Card, { locale: 'ko' }));
    covered = ready = false;
    await resume();
    assert.equal(container.toString(), base);
  });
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
  assert.deepEqual(hits, ['follow_save','follow_card_tap','follow_card_shown']);
});
