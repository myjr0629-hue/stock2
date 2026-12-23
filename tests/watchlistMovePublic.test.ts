import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { gateFunnelDetail } from '../src/lib/app/funnelSchema';
import { whyFits, type WatchlistWhyLine } from '../src/lib/app/watchlistAiLine';

const cache = new Map<string, unknown>();
let fail = false;
const file = require.resolve('../src/services/redisClient');
const mget = async (keys: string[]) => { if (fail) throw Error(); return keys.map(k => cache.get(k) ?? null); };
require.cache[file] = { id: file, filename: file, loaded: true, exports: { getFromCache: async (k: string) => cache.get(k) ?? null, mgetFromCache: mget, mgetFromCacheStrict: mget, setInCache: async () => true, claimAiRegenSlot: async () => true } } as never;
const { readMoves, readClosedMoves, whyLineOf, moveDay, moveUntil, MOVE_PUBLIC_SWITCH } = require('../src/services/watchlistMovePublic') as typeof import('../src/services/watchlistMovePublic');
const { selectMyMoveCard, selectPopularMoveCard, fitMoveLine } = require('../src/services/gateMyInsight') as typeof import('../src/services/gateMyInsight');
const { moveKey } = require('../src/services/watchlistMoveShadow') as typeof import('../src/services/watchlistMoveShadow');

const at = Date.parse('2026-12-22T10:00:00Z');           // 05:00 ET
const line = { cause: 'sector', evidence: [1], en: 'Chip stocks fell after the House passed a bill tightening AI export controls, and AMD fell with the group.',
  ko: '하원이 AI 수출 통제를 강화하는 법안을 통과시키면서 반도체주가 하락했고, AMD도 업종과 함께 떨어졌습니다.', ja: '下院がAI輸出規制を強化する法案を可決したため半導体株が下落し、AMDも業種とともに下げました。' };
const doc = (o: object = {}, facts: object = {}) => ({ at: at - 60_000, status: 'ai', line, cited: [{ title: 'T', source: 'CNBC', publishedAt: '2026-12-22T09:26:00Z', ref: 'x', host: 'h' }],
  facts: { ticker: 'AMD', date: '2026-12-22', session: 'pre', change: -4.7, ...facts }, ...o });
const put = (d: object, day = '2026-12-22') => cache.set(moveKey('AMD', day), d);
beforeEach(() => { cache.clear(); fail = false; cache.set(MOVE_PUBLIC_SWITCH, 1); });

test('only a checked line of the current session leaves the store', async () => {
  put(doc());
  const m = (await readMoves(['AMD', 'AMD', 'NVDA'], at)).AMD;
  assert.equal(m.text.ko, line.ko);
  assert.deepEqual(Object.keys(m.sources[0]).sort(), ['publishedAt', 'source', 'title']);
  assert.equal(m.until, Date.parse('2026-12-22T14:30:00Z'));
  for (const bad of [doc({ status: 'none', reason: 'number' }), doc({ line: { ...line, ja: '' } }), doc({}, { date: '2026-12-21' }), doc({ at: at + 1 }), doc({ at: at - 3 * 3600_000 }), { status: 'ai' }, 'x']) {
    put(bad as object);
    assert.deepEqual(await readMoves(['AMD'], at), {}, JSON.stringify(bad).slice(0, 60));
  }
  put(doc());
  assert.deepEqual(await readMoves(['AMD'], Date.parse('2026-12-22T14:30:00Z')), {}); // 개장 순간 프리마켓 글은 끝난다
  cache.delete(MOVE_PUBLIC_SWITCH);
  assert.deepEqual(await readMoves(['AMD'], at), {});
  cache.set(MOVE_PUBLIC_SWITCH, 1);
  assert.equal((await readMoves(['AMD'], at, true)).AMD.ticker, 'AMD');
  fail = true;
  assert.deepEqual(await readMoves(['AMD'], at), {});
  await assert.rejects(readMoves(['AMD'], at, true));
});

test('the closing line lives until the next pre-market, across nights, weekends and holidays', () => {
  assert.equal(moveDay(Date.parse('2026-12-23T08:59:00Z')), '2026-12-22');  // 03:59 ET
  assert.equal(moveDay(Date.parse('2026-12-23T09:00:00Z')), '2026-12-23');
  assert.equal(moveDay(Date.parse('2026-12-27T18:00:00Z')), '2026-12-24');  // 일요일, 성탄 휴장 뒤
  assert.equal(moveUntil('2026-12-24', 'closed'), Date.parse('2026-12-28T09:00:00Z'));
  assert.equal(moveUntil('2026-12-24', 'reg'), Date.parse('2026-12-24T18:00:00Z')); // 조기 폐장
});

test('screens show it only while session, direction and size still match', () => {
  const w: WatchlistWhyLine = { why: 'x', next: null, until: at + 1, session: 'pre', change: -4.7 };
  assert.equal(whyFits(w, 'pre', -4.2, at), true);
  for (const [s, c, now] of [['reg', -4.2, at], ['pre', 0.8, at], ['pre', -0.4, at], ['pre', null, at], ['pre', -4.2, at + 1]] as const) assert.equal(whyFits(w, s, c, now), false);
  const closed = { ...w, session: 'closed' as const };
  for (const s of ['closed', 'post', 'night', undefined]) assert.equal(whyFits(closed, s, -4, at), true);
  for (const s of ['pre', 'reg']) assert.equal(whyFits(closed, s, -4, at), false);
  assert.equal(whyFits(undefined, 'pre', -4, at), false);
});

test('big-mover row and paywall card reuse the same line', async () => {
  put(doc({}, { session: 'closed', date: '2026-12-21' }), '2026-12-21');
  const row = { ticker: 'AMD', session: '2026-12-21', changePct: -4.7 };
  assert.equal((await readClosedMoves([row], at)).AMD.en, line.en);
  assert.deepEqual(await readClosedMoves([{ ...row, changePct: 4.7 }], at), {});
  put(doc({}, { date: '2026-12-21' }), '2026-12-21');
  assert.deepEqual(await readClosedMoves([row], at), {});                    // 프리마켓 글은 마감 이유가 아니다
  put(doc());
  const moves = await readMoves(['AMD'], at);
  assert.equal(selectMyMoveCard(moves, ['TSLA', 'AMD'], 'en', at)?.why, 'Chip stocks fell after the House passed a bill tightening AI export controls');
  assert.equal(selectMyMoveCard(moves, ['AMD'], 'ko', at)?.kind, 'mineai');
  assert.equal(selectMyMoveCard(moves, ['TSLA'], 'ko', at), null);
  // 내 종목이 없을 때는 가장 크게 움직인 인기 종목의 이유 — 따로 센다
  const two = { AMD: moves.AMD, MU: { ...moves.AMD, ticker: 'MU', change: -6 } };
  assert.deepEqual([selectPopularMoveCard(two, 'ko', at)?.ticker, selectPopularMoveCard(two, 'ko', at)?.kind], ['MU', 'whypop']);
  assert.equal(selectPopularMoveCard({}, 'ko', at), null);
  // 일본어는 끊긴 말로 끝나지 않는다
  const ja = '下院がAI輸出規制を強化する法案を可決したため半導体株が下落し、ラムリサーチも業種全体とともに大きく値を下げました。';
  assert.equal(fitMoveLine(ja, 'ja'), '下院がAI輸出規制を強化する法案を可決したため半導体株が下落しました。');
  assert.equal(fitMoveLine('下院がAI輸出規制を強化する法案を可決したことを受け、半導体株とともにエヌビディアの株価も下落しました。', 'ja')?.endsWith('下落しました。'), true);   // 세 줄까지
  assert.equal(fitMoveLine('AMDは下げました。', 'ja'), 'AMDは下げました。');
  assert.equal(fitMoveLine('Chip stocks fell as Congress passed a chip-export control bill; Nvidia dropped with the group.', 'en'), 'Chip stocks fell as Congress passed a chip-export control bill; Nvidia dropped with the group.');
  assert.equal(fitMoveLine('하원이 AI 수출 통제를 강화하는 법안을 통과시키면서 반도체주가 하락했고, 마이크론도 업종과 함께 떨어졌습니다.', 'ko')?.endsWith('떨어졌습니다.'), true);
  assert.equal(fitMoveLine('하원이 중국의 첨단 칩 접근을 겨냥한 포괄적 수출통제 법안을 통과시키면서 반도체주가 하락했고, 인텔도 업종 전체와 함께 큰 폭으로 떨어졌습니다.', 'ko'),
    '하원이 중국의 첨단 칩 접근을 겨냥한 포괄적 수출통제 법안을 통과시키면서 반도체주가 하락했습니다.');
  assert.equal(fitMoveLine('마이크론이 실적 발표 뒤 내렸습니다.', 'ko'), '마이크론이 실적 발표 뒤 내렸습니다.');
  assert.equal(fitMoveLine('하원이 AI 수출 통제를 강화하는 법안을 통과시킨 뒤 반도체 업종과 함께 엔비디아 주가가 장전 거래에서 떨어졌습니다.', 'ko')?.endsWith('떨어졌습니다.'), true);
  assert.equal(fitMoveLine('하원이 중국의 첨단 칩 접근을 겨냥한 포괄적 수출통제 법안을 통과시킨 뒤 반도체 업종과 함께 엔비디아 주가가 장전 거래에서 큰 폭으로 떨어졌습니다.', 'ko'), null);
  assert.equal(selectPopularMoveCard(two, 'ko', moves.AMD.until), null);
  assert.deepEqual(gateFunnelDetail('cta', 'hard_gate_all', 'ko', 'whypop'), { locale: 'ko', variant: 'whypop' });
  assert.deepEqual(whyLineOf(moves.AMD, 'ja'), { why: line.ja, next: null, until: moves.AMD.until, session: 'pre', change: -4.7 });
});
