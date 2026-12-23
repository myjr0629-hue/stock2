import { withinDeadline } from '@/lib/app/requestDeadline';
import { getAuthoritativeCache } from './redisClient';

type GateKey = 'why-board:on' | 'return-2nd-launch-metrics:on' | 'follow-earning:on' | 'gate:playnotice:on' | 'gate:exitoffer:on' | 'hard-gate:on' | 'hard-gate:delay' | 'gate:onestock:on' | 'gate:onestock:ask' | 'gate:onestock:autoopen';

// 스위치의 원본은 EC2 Redis 하나다. 주 저장소의 null 은 확인된 미설정(정상 꺼짐)이고,
// 조회 실패·시간 초과는 undefined 로 돌려 라우트가 503 을 내게 한다(앱은 재시도 → 24시간 저장값).
// 12/7: Upstash 사본 보조 읽기는 오래된 사본이 명시 off 를 on 으로 덮는 경로가 있어 쓰지 않는다.
export async function readGateKey(key: GateKey): Promise<unknown> {
  try {
    const timeout = key === 'gate:onestock:ask' || key === 'gate:onestock:autoopen' ? 300 : 1500;
    const primary = await withinDeadline(() => getAuthoritativeCache<unknown>(key), timeout);
    if (primary.ok) return primary.value;
  } catch { /* 확인 불가 */ }
  return undefined;
}
