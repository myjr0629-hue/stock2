// 2026-12-30 — «GEX는 최근 37거래일 중» 의 37 은 GEX 값이 아니다
import assert from 'node:assert/strict';
import { checkGuardianLiterals } from '../src/lib/ai/guardianNumbers';

const nums = { GEX: 7, RLSI: 38, VIX: 16 } as any;
for (const s of [
    '오늘 GEX는 최근 37거래일 중 상위 1%(백분위 100)에 있어, 딜러 감마가 평소보다 큽니다.',
    '오늘 GEX는 최근 37개 거래일 가운데 가장 높은 쪽에 있습니다.',
    '今日のGEXは直近37営業日の上位1%にあり、ディーラーのガンマが大きいです。',
    'GEX over 37 sessions sits near the top.',
    '오늘 GEX는 +7로 딜러 헤지가 변동을 줄입니다.',
]) assert.deepEqual(checkGuardianLiterals(s, nums), [], s);

// 진짜 틀린 값은 그대로 막는다
for (const s of ['오늘 GEX는 37로 높습니다.', '오늘 GEX는 +37이라 딜러 헤지가 큽니다.', '今日のGEXは37です。', 'RLSI는 52로 회복했습니다.', 'VIX 24 수준입니다.'])
    assert.ok(checkGuardianLiterals(s, nums).length > 0, s);
console.log('guardianGexPeriod1230 통과');
