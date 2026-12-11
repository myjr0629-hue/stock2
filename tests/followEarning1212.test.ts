import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { readFollow, saveFollow, markCardRendered, canRenderCard, FOLLOW_KEY } from '../src/lib/app/followEarning';
import { APP_SESSION_REVIEW } from '../src/lib/app/reviewMoments';
import { record } from './earningsScorecardFixture';

function storage() {
  return new class {
    [key: string]: any;
    getItem(key: string) { return Object.hasOwn(this, key) ? this[key] as string : null; }
    removeItem(key: string) { delete this[key]; }
    setItem(key: string, value: string) { this[key] = String(value); }
    clear() { for (const key of Object.keys(this)) this.removeItem(key); }
  };
}
const before = Date.parse('2026-10-10T12:00:00Z');
const original = '2026-10-15', corrected = '2026-10-13';
const runsKey = APP_SESSION_REVIEW.storageKey;

test('한 발표만 저장하고 이전 소진 기록을 되살리지 않는다', t => {
  t.mock.method(Date, 'now', () => before);
  const store = storage(), session = storage();
  assert.equal(saveFollow(store, 'JPM', '2026-02-30', 'bmo'), false);
  assert.equal(saveFollow(store, 'JPM', corrected, 'bmo'), true);
  assert.equal(saveFollow(store, 'IBM', corrected, 'bmo'), false);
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

test('휴일 전 장후는 다음 거래일 조기폐장 기준이며 유효기간의 마지막 1ms까지 포함한다', () => {
  const { reactionFinalAt } = require('../src/lib/earnings/earningsActuals');
  const { RESULT_MAX_AGE_MS } = require('../src/lib/signals/earningsResult');
  const store = storage(), session = storage();
  store.setItem(runsKey, '1');
  saveFollow(store, 'JPM', '2026-11-25', 'amc');
  const saved = readFollow(store)!;
  const end = Date.parse('2026-11-27T13:30:00-05:00') + RESULT_MAX_AGE_MS;
  assert.equal(reactionFinalAt('2026-11-27') + RESULT_MAX_AGE_MS, end);
  assert.equal(canRenderCard(store, session, saved, end), true);
  assert.equal(canRenderCard(store, session, saved, end + 1), false);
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
  const previous = calendar.CONFIRMED_EARNINGS;
  calendar.CONFIRMED_EARNINGS = notices;
  t.after(() => { calendar.CONFIRMED_EARNINGS = previous; });
  const { RESULT_KEYS, resultValueFingerprint } = require('../src/lib/signals/earningsResult');
  const { Redis } = require('@upstash/redis');
  let ledger: unknown[] = [null, null], batches = 0;
  let duringLedger: (() => void) | undefined;
  const reads: string[] = [];
  t.mock.method(Redis, 'fromEnv', () => ({ mget: async (...keys: string[]) => {
    assert.deepEqual(keys, [RESULT_KEYS.fp('JPM', corrected), RESULT_KEYS.corrected('JPM', corrected)]);
    batches++;
    await Promise.resolve();
    duringLedger?.();
    reads.push('ledger resolved');
    return ledger;
  } }));
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(init?.method ?? 'GET', 'GET');
    assert.equal(url.pathname, '/get');
    const key = url.searchParams.get('key');
    if (key === 'follow-earning:on') return Response.json({ result: flag });
    assert.equal(key, 'earnings:actuals:v1:JPM:' + corrected);
    reads.push('record');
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
  const empty = { on: true, ready: false };
  const no = { ...empty, date: corrected, hour: 'bmo' }, yes = { ...no, ready: true };
  flag = '1';
  for (const q of ['', '?t=JPM&date=invalid']) assert.deepEqual(await get(q), empty);
  assert.deepEqual(await get(), no);
  await t.test('저장용 GET은 같은 종목·날짜·장 구분의 회사 공지만 승인한다', async () => {
    assert.deepEqual(await get(query + '&save=1&hour=bmo'), no);
    for (const q of [query + '&save=1', query + '&save=1&hour=amc', '?t=IBM&date=' + corrected + '&save=1&hour=bmo',
      '?t=JPM&date=' + original + '&save=1&hour=bmo']) assert.deepEqual(await get(q, 409), empty);
  });
  assert.equal(batches, 0);
  now = Date.parse('2026-10-14T15:00:00Z');
  assert.deepEqual(await get(), yes); // 첫 지문을 쓰기 전에도 푸시 후보
  assert.deepEqual(await get('?t=JPM&date=' + original), yes); // 변경일 원본·장부에서 나온 결과
  await t.test('장부 응답 도중 철회·메타데이터 변경·두 번째 읽기 실패는 ready가 아니다', async () => {
    const initial = row!;
    for (const change of ['delete', 'change', 'error']) {
      row = initial;
      reads.length = 0;
      duringLedger = () => {
        if (change === 'error') badStore = true;
        else row = change === 'delete' ? null : { ...initial, at: initial.at + 1 };
      };
      assert.deepEqual(await get(query, change === 'error' ? 503 : 200), change === 'error' ? empty : no);
      assert.deepEqual(reads, ['record', 'ledger resolved', 'record']);
      badStore = false;
    }
    row = initial;
    duringLedger = undefined;
  });
  ledger = [resultValueFingerprint(row), null];
  assert.deepEqual(await get(), yes);
  ledger[1] = 'corrected';
  assert.deepEqual(await get(), no);
  now = Date.parse('2026-10-13T22:55:00Z');
  const beforeSaveCheck = batches;
  assert.deepEqual(await get(query + '&save=1&hour=bmo', 409), empty);
  assert.equal(batches, beforeSaveCheck + 1);
  now = Date.parse('2026-10-14T15:00:00Z');
  ledger[1] = null;
  row.actual!.pct = 1;
  assert.deepEqual(await get(), no); // 정정 표식을 쓰기 전 지문 불일치
  ledger = [null, null];
  row.actual!.pct = -2;
  notices[0].hour = 'amc';
  assert.deepEqual(await get(), { ...no, hour: 'amc' });
  notices[0].hour = '';
  assert.deepEqual(await get(query + '&save=1&hour=bmo', 409), empty);
  notices[0].hour = 'bmo';
  await t.test('저장일 앞뒤 10일까지 현재 공지일을 반환하고 11일과 다음 분기는 제외한다', async () => {
    for (const date of ['2026-10-03', original, '2026-10-23']) {
      notices[0].date = date;
      now = before - 10 * 86400_000;
      assert.deepEqual(await get(), { ...no, date });
    }
    for (const date of ['2026-10-02', '2026-10-24', '2027-01-15']) {
      notices[0].date = date;
      assert.deepEqual(await get(), empty);
    }
  });
  now = Date.parse('2026-10-14T15:00:00Z');
  notices[0].date = corrected;
  row.actual!.check = null;
  assert.deepEqual(await get(), no);
  row.actual!.check = 'fmp';
  now = Date.parse('2026-10-19T15:00:00Z');
  assert.deepEqual(await get(), no);
  now = Date.parse('2026-10-14T15:00:00Z');
  ledger = [];
  assert.deepEqual(await get(query, 503), empty);
  ledger = [null, null];
  badStore = true;
  assert.deepEqual(await get(query, 503), empty);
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

test('앱 DOM · 꺼짐 HTML · 미확정 재검사 · 실행당 렌더 · 영수증 이동과 닫기', async t => {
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
  let replacement: string | undefined, rejectSave = false;
  const queries: string[] = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    queries.push(url);
    const params = new URL(url, 'https://local.invalid').searchParams;
    if (rejectSave && params.has('save')) return Response.json({ on: enabled, ready: false }, { status: 409 });
    return Response.json({ on: enabled, ready: enabled && ready, date: replacement ?? params.get('date'), hour: params.get('hour') ?? 'bmo' });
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
  await t.test('공지 없는 추정일은 버튼이 없고 탭 중 공지가 사라져도 저장하지 않는다', async () => {
    rejectSave = true;
    await resume();
    assert.equal(container.toString(), base);
    rejectSave = false;
    await resume();
    assert.match(container.textContent, /이번 발표 결과 알림 받기/);
    rejectSave = true;
    await click();
    assert.equal(readFollow(store), null);
    assert.equal(container.toString(), base);
    rejectSave = false;
    await resume();
  });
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
    saveFollow(store, 'JPM', corrected, 'bmo');
    await draw();
    await draw(card('en'));
    await click(index);
    assert.equal(readFollow(store)?.done, true);
    assert.equal(container.toString(), base);
    await draw(); await draw(card('en')); await resume();
    assert.equal(container.toString(), base);
    assert.deepEqual(hits.slice(-2), ['follow_card_shown', metric]);
  }
  assert.deepEqual(paths, ['/en/receipts/earnings?week=2026-10-12#receipt-JPM-2026-10-13']);
  await t.test('공지 변경은 미확정 때 저장하고 다음 GET·카드·이동도 변경일을 사용한다', async () => {
    await draw();
    store.removeItem(FOLLOW_KEY);
    saveFollow(store, 'JPM', original, 'amc');
    replacement = corrected;
    ready = false;
    await draw(card('ko'));
    assert.equal(readFollow(store)?.date, corrected);
    assert.equal(readFollow(store)?.hour, 'bmo');
    assert.equal(container.toString(), base);
    replacement = undefined;
    ready = true;
    await resume();
    assert.match(queries.at(-1)!, /date=2026-10-13/);
    assert.match(container.textContent, /2026-10-13/);
    await click();
    assert.equal(paths.at(-1), '/ko/receipts/earnings?week=2026-10-12#receipt-JPM-2026-10-13');
  });
  await t.test('한 번만 표시 후 3회 실행 경과 또는 결과 유효기간 초과 시 진입·복귀 GET 0회', async () => {
    const { reactionFinalAt, nextTradingDate } = require('../src/lib/earnings/earningsActuals');
    const { RESULT_MAX_AGE_MS } = require('../src/lib/signals/earningsResult');
    for (const limit of ['run', 'bmo', 'amc', 'legacy']) {
      await draw();
      const hour = limit === 'amc' ? 'amc' : 'bmo';
      store.setItem(FOLLOW_KEY, JSON.stringify({ ticker: 'JPM', date: corrected, hour: limit === 'legacy' ? undefined : hour, firstRun: 7, renders: 1 }));
      store.setItem(runsKey, limit === 'run' ? '10' : '7');
      now = limit === 'run' ? before : reactionFinalAt(hour === 'amc' ? nextTradingDate(corrected) : corrected) + RESULT_MAX_AGE_MS + 1;
      const count = queries.length;
      await draw(card('ko'));
      await resume();
      assert.equal(container.toString(), base, limit);
      assert.equal(queries.length, count, limit);
    }
  });
  await t.test('영수증 앵커는 좁은 화면의 제목·넓은 화면의 동일 종목과 날짜 행으로 스크롤한다', async () => {
    const Template = require('../src/app/[locale]/receipts/earnings/template').default;
    const scrolled: string[] = [];
    let wide = false;
    const target = { getClientRects: () => wide ? [] : [{}], scrollIntoView: () => scrolled.push('heading') };
    const tableRow = (ticker: string, date: string) => ({
      cells: [{ querySelector: (query: string) => ({ textContent: query === 'span' ? date : ticker }) }],
      scrollIntoView: () => scrolled.push(ticker + date),
    });
    const url = new URL(paths.at(-1)!, 'https://local.invalid');
    Object.assign(globalThis, { location: url });
    doc.getElementById = (id: string) => id === 'receipt-JPM-' + corrected ? target : null;
    doc.querySelectorAll = () => [tableRow('IBM', corrected), tableRow('JPM', original), tableRow('JPM', corrected)];
    for (wide of [false, true]) {
      await draw();
      await draw(h(Template, null, h('p', null, '영수증')));
    }
    assert.deepEqual(scrolled, ['heading', 'JPM' + corrected]);
    Reflect.deleteProperty(globalThis, 'location');
  });
  await t.test('설정의 캐시 초기화 확인을 누르면 저장·실행·세션 기록이 지워지고 재진입 GET은 0회다', async () => {
    mock('next-intl', { useLocale: () => 'ko' });
    mock('../src/hooks/useProStatus', { useProStatus: () => ({ isPro: false }) });
    mock('../src/lib/gift/useGift', { useGiftShare: () => ({}) });
    mock('../src/lib/invite/useInvite', { useInviteConfig: () => null });
    mock('../src/lib/native/capacitorBridge', { isNativeApp: false, getNativeAppVersion: async () => null, hapticImpact() {} });
    for (const path of ['ProPaywall', 'InviteBoxSheet', 'CancelReasonFlow']) mock('../src/components/app/' + path, { [path]: () => null });
    mock('../src/services/adManager', { adManager: { needsPrivacyOptions: () => false } });
    const session = doc.defaultView.sessionStorage;
    Object.assign(globalThis, { localStorage: store, sessionStorage: session });
    doc.defaultView.clearTimeout = clearTimeout;
    doc.defaultView.location = new URL('https://local.invalid/ko/app-view/settings');
    store.setItem('signumhq.app.onboarding.v1', '1');
    session.setItem(FOLLOW_KEY + '.rendered', 'JPM|' + corrected);
    assert.ok(readFollow(store));
    const Settings = require('../src/app/[locale]/app-view/settings/page').default;
    await draw(h(Settings));
    const clickProp = (node: any) => node[Object.keys(node).find(k => k.startsWith('__reactProps$'))!]?.onClick;
    const row = Array.from(container.getElementsByTagName('div') as Iterable<any>).reverse().find(node => node.textContent.includes('캐시 초기화') && clickProp(node));
    assert.ok(row);
    await act(async () => clickProp(row)());
    const confirm = Array.from(container.getElementsByTagName('button') as Iterable<any>).find(node => node.textContent === '초기화');
    assert.ok(confirm);
    const originalTimer = globalThis.setTimeout;
    const timer = t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => ms === 1500 ? 0 : originalTimer(fn, ms));
    await act(async () => clickProp(confirm)());
    timer.mock.restore();
    assert.equal(readFollow(store), null);
    assert.equal(store.getItem(runsKey), null);
    assert.equal(session.getItem(FOLLOW_KEY + '.rendered'), null);
    assert.equal(store.getItem('signumhq.app.onboarding.v1'), '1');
    const count = queries.length;
    await draw(card('ko')); await resume();
    assert.equal(queries.length, count);
    for (const k of ['localStorage', 'sessionStorage']) Reflect.deleteProperty(globalThis, k);
  });
});
