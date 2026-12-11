import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { readFollow, saveFollow, markCardRendered, canRenderCard, FOLLOW_KEY } from '../src/lib/app/followEarning';
import { APP_SESSION_REVIEW } from '../src/lib/app/reviewMoments';
import { record } from './earningsScorecardFixture';

function storage() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, removeItem: (k: string) => values.delete(k), setItem: (k: string, v: string) => { values.set(k, v); } };
}
const before = Date.parse('2026-10-10T12:00:00Z');
const original = '2026-10-15', corrected = '2026-10-13';
const runsKey = APP_SESSION_REVIEW.storageKey;

test('한 발표만 저장하고 이전 소진 기록을 되살리지 않는다', () => {
  const store = storage(), session = storage();
  assert.equal(saveFollow(store, 'JPM', '2026-02-30'), false);
  assert.equal(saveFollow(store, 'JPM', corrected), true);
  assert.equal(saveFollow(store, 'IBM', corrected), false);
  for (const shown of [true, { expected: '±3.0%', actual: '−2.0%' }]) {
    store.setItem(FOLLOW_KEY, JSON.stringify({ ticker: 'JPM', originalDate: original, date: corrected, shown }));
    assert.equal(readFollow(store)?.done, true);
  }
  store.setItem(FOLLOW_KEY, JSON.stringify({ ticker: 'JPM', originalDate: original, date: corrected, shown: null }));
  const saved = readFollow(store)!;
  assert.equal(canRenderCard(store, session, saved), false);
  store.setItem(runsKey, '7');
  assert.equal(markCardRendered(store, session, saved), true);
  assert.equal(markCardRendered(store, session, saved), false);
  store.setItem(runsKey, '10'); // 대시보드를 건너뛴 실행도 포함
  assert.equal(canRenderCard(store, session, readFollow(store)!), false);
  assert.equal(markCardRendered(store, session, saved), false);
});

function mock(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('GET은 저장한 발표의 푸시 후보만 ready로 돌려주고 기록·장부를 쓰지 않는다', async t => {
  let flag: unknown, badStore = false;
  let row: ReturnType<typeof record> | null = record();
  row.actual!.at = row.at = Date.parse('2026-10-13T23:00:00Z');
  const notices = [{ ticker: 'JPM', date: corrected, hour: 'bmo' }];
  const calendar = require('../src/lib/earningsConfirmed');
  mock('../src/lib/earningsConfirmed', { ...calendar, CONFIRMED_EARNINGS: notices });
  const { RESULT_KEYS, resultValueFingerprint } = require('../src/lib/signals/earningsResult');
  const { Redis } = require('@upstash/redis');
  let ledger: unknown[] = [null, null], batches = 0;
  t.mock.method(Redis, 'fromEnv', () => ({ mget: async (...keys: string[]) => {
    assert.deepEqual(keys, [RESULT_KEYS.fp('JPM', corrected), RESULT_KEYS.corrected('JPM', corrected)]);
    batches++;
    return ledger;
  } }));
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(init?.method ?? 'GET', 'GET');
    assert.equal(url.pathname, '/get');
    const key = url.searchParams.get('key');
    if (key === 'follow-earning:on') return Response.json({ result: flag });
    assert.equal(key, 'earnings:actuals:v1:JPM:' + corrected);
    return Response.json(badStore ? {} : { result: row });
  });
  const { GET } = require('../src/app/api/app/follow-earning/route');
  const query = '?t=JPM&date=' + corrected;
  const get = async (suffix = query, status = 200) => {
    const res = await GET(new Request('https://local.invalid/api/app/follow-earning' + suffix));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.status, status);
    return res.json();
  };
  let now = before;
  t.mock.method(Date, 'now', () => now);
  for (flag of [null, 0, '0']) assert.deepEqual(await get(), { on: false, ready: false });
  const no = { on: true, ready: false }, yes = { on: true, ready: true };
  flag = '1';
  for (const q of ['', '?t=JPM&date=invalid', query]) assert.deepEqual(await get(q), no);
  assert.equal(batches, 0);
  now = Date.parse('2026-10-14T15:00:00Z');
  assert.deepEqual(await get(), yes); // 첫 지문을 쓰기 전에도 푸시 후보
  ledger = [resultValueFingerprint(row), null];
  assert.deepEqual(await get(), yes);
  ledger[1] = 'corrected';
  assert.deepEqual(await get(), no);
  assert.deepEqual(await get(query + '&save=1', 409), no);
  ledger[1] = null;
  row.actual!.pct = 1;
  assert.deepEqual(await get(), no); // 정정 표식을 쓰기 전 지문 불일치
  ledger = [null, null];
  row.actual!.pct = -2;
  notices[0].hour = 'amc';
  assert.deepEqual(await get(), no);
  notices[0].hour = '';
  assert.deepEqual(await get(query + '&save=1', 409), no);
  notices[0].hour = 'bmo';
  notices[0].date = original;
  assert.deepEqual(await get(), no);
  notices[0].date = '2027-01-15';
  assert.deepEqual(await get(), no);
  notices[0].date = corrected;
  row.actual!.check = null;
  assert.deepEqual(await get(), no);
  row.actual!.check = 'fmp';
  now = Date.parse('2026-10-19T15:00:00Z');
  assert.deepEqual(await get(), no);
  now = Date.parse('2026-10-14T15:00:00Z');
  ledger = [];
  assert.deepEqual(await get(query, 503), no);
  ledger = [null, null];
  badStore = true;
  assert.deepEqual(await get(query, 503), no);
  badStore = false;
  row = null;
  assert.deepEqual(await get(), no);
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
  assert.deepEqual(await res.json(), { on: false, ready: false });
  const attempts = paths.length;
  assert.ok(attempts >= 1 && attempts <= 2);
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.deepEqual(paths, Array(attempts).fill('/get'));
});

test('앱 DOM · 꺼짐 HTML · 미확정 재검사 · 실행당 렌더 · 상세 이동과 닫기', async t => {
  const doc = new (require('@xmldom/xmldom').DOMImplementation)().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  const events = new EventTarget(), store = storage();
  doc.addEventListener = events.addEventListener.bind(events);
  doc.removeEventListener = events.removeEventListener.bind(events);
  doc.visibilityState = 'visible';
  const elem = Object.getPrototypeOf(doc.documentElement);
  Object.assign(elem, { addEventListener() {}, removeEventListener() {}, style: {} });
  doc.defaultView = { document: doc, localStorage: store, sessionStorage: storage(), HTMLIFrameElement: class {},
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) };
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
  require.extensions['.css'] = mod => { mod.exports = { strip: 'strip', card: 'card' }; };
  let enabled = false, ready = false, now = before;
  const queries: string[] = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    queries.push(url);
    return Response.json({ on: enabled, ready: enabled && ready });
  });
  const { FollowEarningButton: Button, FollowEarningCard: Card } = require('../src/components/app/FollowEarning');
  const draw = async (...children: any[]) => act(async () => root.render(h(Fragment, null, h('p', null, '기존 화면'), ...children)));
  const click = async (index = 0) => {
    const el = container.getElementsByTagName('button')[index];
    await act(async () => el[Object.keys(el).find(k => k.startsWith('__reactProps$'))!].onClick());
  };
  const resume = async () => act(async () => { events.dispatchEvent(new Event('app:resume')); });
  await draw();
  const base = container.toString();
  store.setItem(FOLLOW_KEY, JSON.stringify({ ticker: 'JPM', originalDate: original, date: corrected, shown: null }));
  store.setItem(runsKey, '5');
  ready = true;
  for (const locale of ['ko','en','ja'] as const) {
    await draw();
    await draw(h(Button, { locale, hour: 'bmo', date: original, ticker: 'JPM' }), h(Card, { locale }));
    assert.equal(container.toString(), base);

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
  await draw(h(Button, { locale: 'ko', hour: 'bmo', date: corrected, ticker: 'JPM' }));
  const savesBefore = queries.length;
  await click(); await click();
  assert.equal(queries.length, savesBefore + 1);
  assert.match(queries.at(-1)!, /save=1/);
  assert.match(container.textContent, /발표 저장됨/);
  assert.equal(readFollow(store)?.date, corrected);
  const card = (locale: string) => h(Card, { locale });
  await draw(card('ko'));
  assert.equal(container.toString(), base);
  ready = true;
  await resume();
  const copy = [
    ['ko', '저장한 발표 결과가 나왔습니다 · JPM', corrected + ' 실적 · 예상과 실제를 확인하세요'],
    ['en', 'Your saved earnings result is out · JPM', corrected + ' earnings · See expected vs actual'],
    ['ja', '保存した決算の結果が出ました · JPM', corrected + ' 決算 · 予想と実際を確認'],
  ];
  for (const [locale, title, body] of copy) {
    await draw();
    await draw(card(locale));
    assert.equal(container.getElementsByTagName('strong')[0].textContent, title);
    assert.equal(container.getElementsByTagName('span')[0].textContent, body);
    assert.equal(container.getElementsByTagName('button')[1].textContent, '×');
  }
  assert.deepEqual(hits, ['follow_save', 'follow_card_shown']);
  ready = false;
  await resume();
  assert.equal(container.toString(), base);
  ready = true;
  for (const run of [6, 7, 8]) {
    store.setItem(runsKey, String(run));
    doc.defaultView.sessionStorage = storage();
    const beforeRun = queries.length;
    await draw();
    await draw(card('ko'));
    await resume();
    assert.equal(container.toString() === base, run === 8);
    if (run === 8) assert.equal(queries.length, beforeRun);
  }
  assert.deepEqual(hits, ['follow_save', ...Array(3).fill('follow_card_shown')]);
  store.setItem(runsKey, '1'); // 설정에서 앱 실행 카운터를 초기화한 경우
  await resume();
  assert.equal(container.toString(), base);
  for (const [index, metric] of ['follow_card_tap', 'follow_card_close'].entries()) {
    store.removeItem(FOLLOW_KEY);
    doc.defaultView.sessionStorage = storage();
    saveFollow(store, 'JPM', corrected);
    await draw();
    await draw(card('en'));
    await click(index);
    assert.equal(readFollow(store)?.done, true);
    assert.equal(container.toString(), base);
    await draw(); await draw(card('en')); await resume();
    assert.equal(container.toString(), base);
    assert.deepEqual(hits.slice(-2), ['follow_card_shown', metric]);
  }
  assert.deepEqual(paths, ['/en/app-view/cmd?t=JPM']);
});
