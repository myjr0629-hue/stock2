import assert from 'node:assert/strict';
import type Module from 'node:module';
import test from 'node:test';
import { etDay, LEGAL_TIME_BUCKETS } from '../src/lib/app/funnelSchema';
import { legalTimeBucket } from '../src/lib/app/legalTiming';

function mockModule(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('3·10·30초 경계는 다음 구간에 포함한다', () => {
  assert.deepEqual([0, 2999, 3000, 9999, 10000, 29999, 30000, 80000].map(legalTimeBucket),
    LEGAL_TIME_BUCKETS.flatMap(bucket => [bucket, bucket]));
});

test('안드 셸 법적 고지만 첫 노출부터 시간을 재고 재마운트·새로고침 뒤에도 각 비콘은 한 번만 보낸다', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const sent: URLSearchParams[] = [];
  mockModule('@capacitor/app', { App: { getInfo: async () => ({ version: '1.0' }) } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    sendBeacon(url: string) { sent.push(new URL(url, 'https://local.test').searchParams); return true; },
  } });
  function load() {
    for (const name of ['legalTiming', 'funnelBeacon']) delete require.cache[require.resolve('../src/lib/app/' + name)];
    return require('../src/lib/app/funnelBeacon').trackFunnel;
  }
  for (const platform of ['web', 'ios', 'android']) {
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform === 'web' ? 'android' : platform },
      sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    } });
    let track = load();
    const legal = { src: 'onb_legal' };
    now = 0;
    track('onb_show', legal);
    track('onb_show', { src: 'onb_len' });
    now = 3000;
    track = load();
    if (platform === 'android') track('onb_show', legal);
    track('onb_hide', legal);
    now = 30000;
    track('onb_done', legal);
    if (platform === 'android') {
      track = load();
      track('onb_hide', legal);
      track('onb_done', legal);
    } else assert.equal(storage.size, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(sent.map(q => [q.get('st'), q.get('s'), q.get('elapsed')]), [
      ['onb_show', 'onb_legal', null], ['onb_show', 'onb_len', null],
      ['onb_hide', 'onb_legal', platform === 'android' ? '3to10' : null],
      ['onb_done', 'onb_legal', platform === 'android' ? 'gt30' : null],
    ]);
    for (const q of sent.splice(0)) {
      assert.equal(q.get('p'), platform);
      assert.deepEqual([...q.keys()], ['st', 's', 'p', 'v', ...(q.has('elapsed') ? ['elapsed'] : [])]);
    }
  }
});

test('국가는 요청 헤더만 사용하고 ET 1·7일을 실제 수집 키로 판독한다', async t => {
  const cache = new Map<string, unknown>();
  mockModule('../src/services/redisClient', {
    getFromCache: async (key: string) => cache.get(key),
    setInCache: async (key: string, value: unknown) => cache.set(key, value),
  });
  const pending: Promise<void>[] = [];
  mockModule('next/server', { NextResponse: Response, after: (fn: () => Promise<void>) => pending.push(fn()) });
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { androidLegalRows } = require('../scripts/mkt-funnel.js');
  async function hit(st: string, country?: string, elapsed = '', platform = 'android', src = 'onb_legal') {
    const searchParams = new URLSearchParams({ st, s: src, p: platform, country: 'JP', elapsed });
    const headers = new Headers();
    if (country) headers.set('x-vercel-ip-country', country);
    assert.equal((await POST({ nextUrl: { searchParams }, headers })).status, 204);
    await Promise.all(pending.splice(0));
  }
  const read = async (keys: string[]) => keys.map(key => cache.get(key));
  const rows = (dates: string[]) => androidLegalRows('fxp', dates, read, { n: 0 });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T04:59:59Z') });
  const yesterday = etDay();
  await hit('onb_show', 'IN');
  await hit('onb_done', 'IN', 'gt30');
  t.mock.timers.tick(1000);
  const today = etDay();
  assert.notEqual(today, yesterday);
  await hit('onb_show', 'US', 'lt3');
  await hit('onb_show');
  await hit('onb_show', 'FR');
  await hit('onb_hide', 'US', 'lt3');
  await hit('onb_done', 'US', '10to30');
  await hit('onb_hide', 'USA', 'arbitrary');
  await hit('onb_tap', 'US', 'lt3');   // ★12/18 첫 만짐 국가별(시간 버킷 없음)
  const countryOrTime = () => [...cache.entries()].filter(([key]) => /:(country|elapsed):/.test(key));
  const splits = countryOrTime();
  assert.equal(cache.get(`fxp:onb_hide:onb_legal:android:${today}:country:US`), 1);
  assert.equal(cache.get(`fxp:onb_hide:onb_legal:android:${today}:country:xx`), 1);
  assert.ok(!splits.some(([key]) => key.includes('arbitrary') || key.includes(':JP') || /onb_show.*:elapsed:/.test(key)));
  assert.equal(cache.get(`fxp:onb_tap:onb_legal:android:${today}:country:US`), 1);
  assert.ok(!splits.some(([key]) => /onb_tap.*:elapsed:/.test(key)));
  for (const platform of ['ios', 'web']) for (const stage of ['onb_show', 'onb_hide', 'onb_done', 'onb_tap']) {
    await hit(stage, 'US', 'lt3', platform);
  }
  await hit('onb_check', 'IN');
  await hit('onb_done', 'IN', 'lt3', 'android', 'onb_len');
  assert.deepEqual(countryOrTime(), splits);
  for (const days of [1, 7]) {
    const dates = Array.from({ length: days }, (_, i) => etDay(new Date(Date.now() - i * 86400000)));
    assert.deepEqual(await rows(dates), [
      '안드 법적 고지 국가 노출→마침→떠남: ' + (days === 7 ? 'IN 1→1→0 · ' : '') + 'US 1→1→1 · other 1→0→0 · xx 1→0→1',
      '안드 법적 고지 국가 노출→첫 만짐(12/18~): 기록 없음',   // 시험 날짜(12/8)는 집계 시작 전 — 노출도 세지 않는다
      '안드 법적 고지 떠남/마침 시간: lt3 1/0 · 3to10 0/0 · 10to30 0/1 · gt30 0/' + Number(days === 7),
    ]);
  }
  assert.ok((await rows(['2026-01-01'])).every((r: string) => r.endsWith('기록 없음')));
  const failed = await androidLegalRows('fxp', [today], async (_: string[], miss: { n: number }) => { miss.n++; return []; }, { n: 0 });
  // 첫 만짐 행은 12/18 이전 날짜면 읽지 않는다(기록 없음) — 나머지는 조회 실패 그대로.
  assert.ok(failed.every((r: string) => r.includes('첫 만짐') ? r.endsWith('기록 없음') : r.endsWith('미조회')));
});

test('첫 만짐 국가 행은 ET 12/18 이후 노출만 센다(관문 12180136)', async () => {
  const { androidLegalRows } = require('../scripts/mkt-funnel.js');
  const data = new Map<string, number>([
    ['fxp:onb_show:onb_legal:android:2026-12-17:country:US', 60],
    ['fxp:onb_show:onb_legal:android:2026-12-18:country:US', 10],
    ['fxp:onb_tap:onb_legal:android:2026-12-18:country:US', 7],
  ]);
  const rows = await androidLegalRows('fxp', ['2026-12-18', '2026-12-17'], async (keys: string[]) => keys.map(k => data.get(k)), { n: 0 });
  assert.equal(rows[1], '안드 법적 고지 국가 노출→첫 만짐(12/18~): US 10→7');
});

test('동의 버튼이 그려진 뒤 실제로 누를 수 있을 때만 문서에 한 번 기록한다', t => {
  const { markLegalReady } = require('../src/lib/app/legalTiming');
  const frames = new Map<number, () => void>();
  let id = 0;
  const button = { isConnected: true, disabled: false,
    getBoundingClientRect: () => ({ left: 16, top: 500, width: 288, height: 48 }),
    contains: (hit: unknown) => hit === button };
  let covered = true;
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible',
    elementFromPoint(x: number, y: number) {
      assert.deepEqual([x, y], [160, 524]);
      return covered ? {} : button;
    } });
  const window = Object.assign(new EventTarget(), {
    requestAnimationFrame(fn: () => void) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(n: number) { frames.delete(n); },
  });
  const frame = () => { for (const [n, fn] of [...frames]) { frames.delete(n); fn(); } };
  const name = 'signum.android.legal.ready';
  const marks = () => performance.getEntriesByName(name).length;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => {
    performance.clearMarks(name);
    for (const k of ['document', 'window']) Reflect.deleteProperty(globalThis, k);
  });
  markLegalReady(button);
  frame(); frame();
  assert.equal(marks(), 0);
  covered = false;
  window.dispatchEvent(new Event('resize'));
  frame();
  assert.equal(marks(), 0);
  frame();
  assert.equal(marks(), 1);
  markLegalReady(button);
  assert.equal(frames.size, 0);
});
