import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'cache-control': 'no-store' };
  try {
    const value = await withinDeadline(() => Redis.fromEnv().get('reverse24:on'), 1500);
    return Response.json({ on: value === 1 || value === '1' }, { headers });
  } catch {
    // 조회 실패는 비상 끄기 신호가 아니다.
    return Response.json({ on: false }, { status: 503, headers });
  }
}
