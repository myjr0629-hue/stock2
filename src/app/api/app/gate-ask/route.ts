import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

// 기존 관문의 «왜 아직인지» 질문. 기본 꺼짐, 읽기 실패도 꺼짐.
export async function GET() {
  const value = await withinDeadline(() => Redis.fromEnv().get('gate-ask:on'), 1500).catch(() => null);
  return Response.json({ on: value === 1 || value === '1' }, { headers: { 'cache-control': 'no-store' } });
}
