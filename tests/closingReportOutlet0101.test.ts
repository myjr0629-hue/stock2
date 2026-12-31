import assert from 'node:assert/strict';
import { eventUnitText } from '../src/lib/ai/crossBriefServe';
import { checkOutputNumbers } from '../src/lib/ai/depthNumbers';

const events = [{ previous: -112.2, estimate: null, unit: 'K' }, { previous: 7.739, estimate: 7.75, unit: 'M' }, { previous: 4.1, unit: '%' }];
const src = '"previous": -112.2, "unit": "K" "previous": 7.739 "estimate": 7.75 "unit": "M"';
const text = '이전치는 -112.2K, 예상치 7.75M, 이전 7.739M';
assert.equal(eventUnitText({ events }), '\n-112.2K | 7.739M | 7.75M');
assert.equal(eventUnitText(null), '');
assert.ok(checkOutputNumbers(text, src).ungrounded.length > 0, '고치기 전 결함 재현');
assert.equal(checkOutputNumbers(text, src + eventUnitText({ events })).ungrounded.length, 0);
assert.ok(checkOutputNumbers('예상치 9.75M', src + eventUnitText({ events })).ungrounded.length > 0, '틀린 숫자는 계속 막는다');

// 근거에 없는 매체 이름
const { evidenceProblems } = require('../scripts/lambda-cross-sector/closingReport.js');
const L = (t: string) => ({ ko: t, en: t, ja: t });
const brief = (why: string) => ({ marketOverview: { summary: L('x') }, closingNarrative: { version: 1, verdict: L('S&P 500 -0.90%'), whatHappened: L('x'), why: L(why), indicators: L('x'), watchNext: L('x'), causeRefs: [] } });
const evidence = { sessionDate: '2026-12-31', regularClose: {}, news: [{ id: 'market-91', source: 'The Wall Street Journal', title: 'Stocks fall', publishedEt: '2026-12-31 15:09 ET' }], events: [] };
const outlet = (why: string) => evidenceProblems(brief(why), evidence).filter((r: string) => r.startsWith('narrative:outlet'));
assert.deepEqual(outlet('로이터 보도'), ['narrative:outlet:ko', 'narrative:outlet:en', 'narrative:outlet:ja']);
assert.deepEqual(outlet('월스트리트저널(WSJ) 보도'), []);
console.log('ok');
