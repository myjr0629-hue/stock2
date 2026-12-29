// 2026-12-30 — 금리 수준 뒤 «전일 종가 대비 3bp» 는 같은 지표의 변화량이다(맞는 문장이 orphan-number 로 버려졌다)
import assert from 'node:assert/strict';
import { orphanNumberReasons } from '../src/lib/ai/claimChecks';
import { driverClaimReasons } from '../src/lib/ai/tacticalDrivers';

const T = { tactical: true };
const ok = [
    '미국 10년물 금리는 5.07%로 전일 종가 대비 3bp 상승했습니다.',
    '미국 10년물 금리 5.07%의 전일 대비 3bp 상승이 뒷받침합니다.',
    '미국 10년물 금리 5.07%(전일 종가 대비 3bp 상승)',
    '米10年債利回りは5.07%で前日終値比3bp上昇しました。',
    '米10年債利回りの5.07%（前日終値比+3bp）が裏付けます。',
];
for (const s of ok) assert.deepEqual(orphanNumberReasons(s, T), [], s);

// 주어가 없거나, 앞 숫자가 % 수준이 아니거나, bp 가 아니면 그대로 걸린다
for (const s of ['전일 종가 대비 3bp 상승했습니다.', '흐름은 5.07%로 전일 종가 대비 3bp 상승했습니다.', '미국 10년물 금리는 5.07%로 전일 종가 대비 3.2% 상승했습니다.', '미국 10년물 금리는 5.07%와 3bp 상승했습니다.'])
    assert.ok(orphanNumberReasons(s, T).length > 0, s);
// 공유 호출(관심종목·순환매)은 그대로
assert.ok(orphanNumberReasons(ok[0]).length > 0);

// 틀린 값·반대 부호는 자료 대조가 계속 막는다
const drivers = JSON.stringify({ 'US 10-year Treasury yield': { levelPct: 5.07, changeBpVsPreviousClose: 3 } });
assert.deepEqual(driverClaimReasons(ok[0], drivers), []);
assert.ok(driverClaimReasons('미국 10년물 금리는 5.07%로 전일 종가 대비 8bp 상승했습니다.', drivers).length > 0);
assert.ok(driverClaimReasons('미국 10년물 금리는 5.07%로 전일 종가 대비 3bp 하락했습니다.', drivers).length > 0);
console.log('tacticalBpAfterLevel1230 통과');
