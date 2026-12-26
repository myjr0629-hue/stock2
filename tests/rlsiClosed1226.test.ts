// 장이 닫혀 실시간 거래량이 비어도 마지막 정규장 등락을 그대로 센다
import assert from 'node:assert/strict';
import { upShare } from '../src/services/guardian/rlsiEngine';

const t = (c: number | null, v?: number) => ({ todaysChangePerc: c, day: { v } });
assert.equal(upShare([t(1), t(0.5), t(-1), t(2)], false), 0.75, '휴장: 거래량이 없어도 센다');
assert.equal(upShare([t(1), t(0.5), t(-1), t(2)], true), 0.5, '정규장: 거래 없는 종목은 세지 않는다');
assert.ok(Math.abs(upShare([t(1, 1e7), t(-1, 1e7)], true) - 0.5) < 1e-9);
assert.equal(upShare([t(1, 1e7), t(-1, 500)], true), 1);
assert.equal(upShare([t(null, 1e7), t(1, 1e7)], true), 1, '기준 종가가 없는 종목은 하락으로 세지 않는다');
assert.equal(upShare([], false), 0.5); assert.equal(upShare(null, true), 0.5);
console.log('휴장 점수 통과');
