// 공포·탐욕 지수 옆의 «증시 하락»을 지수의 변화로 읽어 한국어 새 글이 떨어지던 오탐(2026-12-29 운영 실측 문장)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driverClaimReasons } from '../src/lib/ai/tacticalDrivers';

const D = JSON.stringify({ 'CNN Fear & Greed index': { score: 52, zone: 'neutral' } });
const R = (t: string) => driverClaimReasons(t, D).filter((r) => r.includes('feargreed'));
test('운영에서 떨어진 정상 문장은 통과', () => {
  for (const t of [
    '시장은 공격을 부담으로 받아들이는 모습이지만, 공포·탐욕 지수 52는 중립으로 하락에도 심리가 아직 흔들리지 않았음을 보여 줍니다.',
    '시장은 공습을 부담으로 받아들이는 모습이지만, 공포·탐욕 지수 52는 중립으로 하락이 심리까지 흔들지는 않았음을 보여 줍니다.',
    '공포·탐욕 지수는 하락에도 52로 중립입니다.', '恐怖・強欲指数52は中立で下落にもかかわらず心理は揺らいでいません。', '恐怖・強欲指数52は中立で下落が心理を揺らしていません。',
  ]) assert.deepEqual(R(t), [], t);
});
test('지수 자체가 변했다는 주장은 계속 막는다', () => {
  for (const t of [
    '공포·탐욕 지수가 52로 하락했습니다.', '공포·탐욕 지수 52는 중립으로 하락했습니다.', '공포·탐욕 지수는 상승해 52입니다.', '공포·탐욕 지수가 52(중립)로 내렸습니다.',
    '공포·탐욕 지수는 52로 하락세입니다.', 'The Fear & Greed index fell to 52.', '恐怖・強欲指数は52に下落しました。', '恐怖・強欲指数は52で中立に下落した。',
  ]) assert.deepEqual(R(t), ['tactical:driver-unsupported-change:feargreed'], t);
  assert.deepEqual(R('공포·탐욕 지수 58은 중립입니다.'), ['tactical:driver-value:feargreed']);
  assert.deepEqual(R('공포·탐욕 지수 52는 공포 구간입니다.'), ['tactical:driver-zone:feargreed']);
});
