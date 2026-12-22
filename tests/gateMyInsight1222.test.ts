import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

const NOW = Date.parse('2026-12-21T23:30:00Z');
const MU = 'MU 시간외, 양(+) 감마 구간이라 딜러 헤지가 변동을 누르는 구조, 다음 시험대는 Call Wall $950';
const line = (over: Record<string, unknown> = {}) => ({
  v: 1, t: 'MU', at: NOW - 60 * 60_000, spot: 800, lv: { mp: 730, cw: 950, pf: null, gf: 700 }, insight: { ko: MU, en: 'x', ja: 'x' }, ...over,
});

// 출구 검사·세션 기한은 entryOf(기존 시험)가 본다 — 여기서는 그 결과를 받은 뒤의 고르기만
let live = true;
let stored: Record<string, any> = {};
let off = false;
const generated: string[][] = [];
const after: Array<() => unknown> = [];
mock('../src/services/watchlistAiLineService', {
  entryOf: (s: any, loc: string) => (s && live ? { text: 't', insight: s.insight?.[loc], insightUntil: NOW + 3600_000 } : null),
  readLines: async () => ({ lines: stored, failed: new Set(['BAD']), off, shadows: {}, whyOn: false }),
  generateLines: async (t: string[]) => { generated.push(t); return {}; },
});
const { selectMyInsightCard, levelsStillHold, withoutTicker } = require('../src/services/gateMyInsight');

test('본인 종목 해석 카드 — 종목 이름은 한 번만, 만료는 15분', () => {
  const c = selectMyInsightCard({ MU: line() }, ['MU'], 'ko', NOW);
  assert.equal(c.ticker, 'MU');
  assert.equal(c.kind, 'mineai');
  assert.ok(c.why.startsWith('시간외, 양(+) 감마'));
  assert.equal(c.expiresAt, NOW + 15 * 60_000);
});

test('해석 없음·기한 지남이면 카드를 만들지 않는다', () => {
  assert.equal(selectMyInsightCard({ MU: line({ insight: {} }) }, ['MU'], 'ko', NOW), null);
  assert.equal(selectMyInsightCard({ MU: null }, ['MU'], 'ko', NOW), null);
  live = false;
  assert.equal(selectMyInsightCard({ MU: line() }, ['MU'], 'ko', NOW), null);
  live = true;
});

test('가격이 레벨을 건넜을 수 있는 오래된 글은 쓰지 않는다', () => {
  assert.equal(levelsStillHold(line({ spot: 930 }), MU, NOW), false, '콜월 2% 앞·1시간 지남');
  assert.equal(levelsStillHold(line({ spot: 930, at: NOW - 5 * 60_000 }), MU, NOW), true, '5분 전 글');
  assert.equal(levelsStillHold(line({ spot: 710 }), MU, NOW), false, '적지 않은 Gamma Flip 도 감마 구간 글이면 본다');
  assert.equal(levelsStillHold(line({ at: NOW - 8 * 3600_000 }), MU, NOW), false, '7시간 초과');
  assert.equal(levelsStillHold(line({ at: NOW - 40 * 3600_000, facts: { quote: { session: 'closed' } } }), MU, NOW), true, '장이 닫힌 동안의 글');
});

test('앞 종목을 못 쓰면 다음 내 종목으로', () => {
  const c = selectMyInsightCard({ MU: line({ spot: 940 }), COIN: line({ insight: { ko: 'COIN 시간외, 콜 쏠림' } }) }, ['MU', 'COIN'], 'ko', NOW);
  assert.equal(c.ticker, 'COIN');
});

test('종목 이름 떼기 — 비슷한 이름은 건드리지 않는다', () => {
  assert.equal(withoutTicker('MU after-hours: positive gamma', 'MU'), 'after-hours: positive gamma');
  assert.equal(withoutTicker('MUFG 상승', 'MU'), 'MUFG 상승');
});

test('영어가 두 줄을 넘으면 마지막 절만 뗀다', () => {
  const { fitTwoLines } = require('../src/services/gateMyInsight');
  assert.equal(fitTwoLines('after-hours: positive gamma zone, so dealer hedging tends to damp moves, the next test is Call Wall $950', 'en'),
    'after-hours: positive gamma zone, so dealer hedging tends to damp moves');
  assert.equal(fitTwoLines('after-hours: calls took 97% of large premium, so Call Wall $400 is the next test', 'en'),
    'after-hours: calls took 97% of large premium, so Call Wall $400 is the next test');
  assert.equal(fitTwoLines('x'.repeat(90), 'en'), null);
  assert.equal(fitTwoLines(MU, 'ko'), MU);
  assert.equal(fitTwoLines('時間外、正ガンマ圏でありディーラーのヘッジが変動を抑える傾向、次の節目はCall Wall $215', 'ja'), '時間外、正ガンマ圏でありディーラーのヘッジが変動を抑える傾向');
  assert.equal(fitTwoLines('時間外、大口プレミアムの97%がコールに集中', 'ja'), '時間外、大口プレミアムの97%がコールに集中');
  assert.equal(fitTwoLines('時間外、' + '長'.repeat(50), 'ja'), null, '«時間外»만 남기지 않는다');
});

test('카드 GET — 실적 카드 먼저, 없으면 본인 종목 해석, 그것도 없으면 기존 카드와 뒤에서 확인', async () => {
  const now = Date.now();
  let rows: any[] = [];
  mock('next/server', { ...require('next/server'), after: (f: () => unknown) => { after.push(f); } });
  mock('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  mock('../src/services/todayPicksService', { readPicks: async () => ({ doc: {}, off: false }) });
  mock('../src/lib/todayPicks/view', { buildView: () => ({ off: false, etDate: '2026-12-21', at: Date.now(), items: [{ ai: true, kind: 'gamma', ticker: 'NVDA', why: '일반' }] }) });
  mock('../src/services/earningsCalendarService', { readCachedMarketEarningsCalendar: async () => ({ rows }) });
  mock('../src/services/earningsImpliedService', { readImpliedPack: async () => null });
  mock('../src/services/gateReceipt', { readGateReceipts: async () => () => null });
  const { GET } = require('../src/app/api/today-picks/route');
  const get = async (t: string, loc = 'ko') => (await (await GET(new Request(`https://x.test/api/today-picks?loc=${loc}&gateValue=1&t=${t}`))).json()).card;

  stored = { MU: line({ at: now }) };
  assert.deepEqual([(await get('MU')).ticker, (await get('MU')).kind], ['MU', 'mineai']);
  assert.equal(after.length, 0, '쓸 카드가 있으면 생성하지 않는다');

  const { freezeMsOf } = require('../src/lib/earnings/frozenExpected');
  const ymd = (d: number) => new Date(now + d * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  let d = 2; while (![2, 3, 4].includes(new Date(ymd(d) + 'T12:00:00Z').getUTCDay()) || freezeMsOf(ymd(d), 'bmo') == null) d++;
  rows = [{ ticker: 'MU', date: ymd(d), hour: 'amc' }];
  assert.equal((await get('MU')).kind, 'mine', '실적 카드가 먼저');

  rows = []; stored = { MU: null };
  const c = await get('MU,BAD,COIN,AVGO');
  assert.deepEqual([c.ticker, c.kind], ['NVDA', undefined]);
  await Promise.all(after.map(f => f()));
  assert.deepEqual(generated, [['MU', 'COIN']], '최대 2종목·쉬는 중인 종목 제외');

  off = true; stored = { MU: line({ at: now }) };
  assert.equal((await get('MU')).ticker, 'NVDA', 'wlai:off 면 기존 카드');
  off = false;
});

test('퍼널은 새 카드를 따로 센다', () => {
  const { gateFunnelDetail } = require('../src/lib/app/funnelSchema');
  assert.deepEqual(gateFunnelDetail('open', 'hard_gate_all', 'ko', 'mineai'), { locale: 'ko', variant: 'mineai' });
  assert.equal(gateFunnelDetail('open', 'hard_gate_all', 'ko', 'other'), null);
});
