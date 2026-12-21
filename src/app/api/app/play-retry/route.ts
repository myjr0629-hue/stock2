import { Redis } from '@upstash/redis';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

async function enabled(key: string) {
  const value = await withinDeadline(() => Redis.fromEnv().get(key), 1500).catch(() => null);
  return value === 1 || value === '1';
}

export async function GET() {
  const [on, existing] = await Promise.all([enabled('play-retry:on'), enabled('play-retry:existing:on')]);
  return Response.json({ on, existing }, { headers: { 'cache-control': 'no-store' } });
}
