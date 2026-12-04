import assert from 'node:assert/strict';
import { gexRankLine } from '../src/services/guardian/intelligenceNode';
const lo = gexRankLine(0, 21, 'en');
assert.match(lo, /LOW end/); assert.doesNotMatch(lo, /top 100/);
assert.match(gexRankLine(0, 21, 'ja'), /最も低い/);
assert.match(gexRankLine(0, 21, 'ko'), /가장 낮은/);
assert.match(gexRankLine(95, 21, 'en'), /HIGH end.*top 5%/);
assert.match(gexRankLine(50, 21, 'ko'), /중간/);
console.log('gexRank1204 ok');
