import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

export async function GET() {
  const value = await withinDeadline(() => Redis.fromEnv().get('codeuser-week:on'), 1500).catch(() => null);
  return Response.json({ on: value === 1 || value === '1' }, { headers: { 'cache-control': 'no-store' } });
}
