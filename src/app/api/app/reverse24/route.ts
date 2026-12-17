import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'cache-control': 'no-store' };
  try {
    // 같은 신규 설치의 두 실험을 한 번에 읽는다. S1이 꺼져 있으면 기존 본문 그대로다.
    const [value, s1] = await withinDeadline(() => Redis.fromEnv().mget<[unknown, unknown]>('reverse24:on', 'gate:s1'), 1500);
    return Response.json({ on: value === 1 || value === '1', ...((s1 === 1 || s1 === '1') && { s1: true }) }, { headers });
  } catch {
    // 조회 실패는 비상 끄기 신호가 아니다.
    return Response.json({ on: false }, { status: 503, headers });
  }
}
