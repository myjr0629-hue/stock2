import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';

const cache = new Map<string, unknown>();
const id = require.resolve('../src/services/redisClient');
require.cache[id] = { id, filename: id, loaded: true, exports: {
  mgetFromCache: async (ks: string[]) => ks.map(k => cache.get(k) ?? null), mgetFromCacheStrict: async (ks: string[]) => ks.map(k => cache.get(k) ?? null),
} } as Module;
const aid = require.resolve('../src/services/watchlistAiLineService');
require.cache[aid] = { id: aid, filename: aid, loaded: true, exports: { entryOf: () => null, readLines: async () => null } } as Module;
const { readLastClose, moveKey, MOVE_PUBLIC_SWITCH } = require('../src/services/watchlistMovePublic');
const { selectLastCloseCard, closeDateLead, withoutTicker } = require('../src/services/gateMyInsight');

const doc = (ticker: string, change: number, session = 'closed', status = 'ai') => ({ at: Date.parse('2026-12-22T22:00:00Z'), status,
  facts: { ticker, date: '2026-12-22', session, change },
  line: { cause: 'sector', evidence: [1], en: 'AMD fell with chip stocks after the House passed the Export Controls Modernization Act.',
    ko: 'AMD는 하원이 수출통제현대화법을 통과시킨 뒤 반도체주와 함께 하락했습니다.', ja: 'AMDは、米下院が輸出管理現代化法を可決したことを受け、半導体株とともに下落しました。' } });
const at = (hm: string) => Date.parse(`2026-12-23T${hm}:00-05:00`);
cache.set(MOVE_PUBLIC_SWITCH, 1);
cache.set(moveKey('AMD', '2026-12-22'), doc('AMD', -5.8));
cache.set(moveKey('MU', '2026-12-22'), doc('MU', -3.3, 'reg'));
cache.set(moveKey('KO', '2026-12-22'), doc('KO', 1, 'closed', 'none'));

test('프리마켓부터 11:00 ET 전까지만, 확인된 마감 이유만 읽는다', async () => {
  const last = await readLastClose(['AMD', 'MU', 'KO'], at('04:30'));
  assert.equal(last.date, '2026-12-22');
  assert.deepEqual(Object.keys(last.moves), ['AMD']);
  assert.equal(await readLastClose(['AMD'], at('03:59')), null, '04:00 전은 기존 읽기가 마감 글을 쓴다');
  assert.ok(await readLastClose(['AMD'], at('10:59')));
  assert.equal(await readLastClose(['AMD'], at('11:00')), null);
  assert.equal(await readLastClose(['AMD'], Date.parse('2026-12-26T15:00:00Z')), null, '쉬는 날');
});

test('날짜를 앞에 밝히고 회사 이름의 조사를 깨지 않는다', async () => {
  const last = await readLastClose(['AMD'], at('08:00'));
  assert.equal(selectLastCloseCard(last, ['AMD'], 'ko', at('08:00')).why, '12/22(화) AMD는 하원이 수출통제현대화법을 통과시킨 뒤 반도체주와 함께 하락했습니다.');
  assert.match(selectLastCloseCard(last, ['AMD'], 'en', at('08:00')).why, /^Dec 22: AMD fell with chip stocks/);
  assert.match(selectLastCloseCard(last, null, 'ja', at('08:00')).why, /^12\/22\(火\) AMDは/);
  assert.equal(selectLastCloseCard(last, null, 'ja', at('08:00')).kind, 'whypop');
  assert.equal(selectLastCloseCard(last, ['NVDA'], 'ko', at('08:00')), null);
  assert.equal(closeDateLead('2027-01-04', 'en'), 'Jan 4: ');
  assert.equal(withoutTicker('AMD는 하락했습니다.', 'AMD'), 'AMD는 하락했습니다.');
  assert.equal(withoutTicker('AMD fell.', 'AMD'), 'fell.');
});
