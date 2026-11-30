import { NextResponse } from 'next/server';
import { getAuthoritativeCache } from '@/services/redisClient';
import { hardGateDelay } from '@/lib/app/hardGateDelay';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

async function read(key: string) {
  try {
    const result = await withinDeadline(() => getAuthoritativeCache<unknown>(key), 1500);
    return result.ok ? result.value : null;
  } catch { return null; }
}

export async function GET() {
  const [enabled, delay] = await Promise.all([
    process.env.HARD_GATE_ON === '1' ? 1 : read('hard-gate:on'),
    read('hard-gate:delay'),
  ]);
  return NextResponse.json({ on: enabled === 1 || enabled === '1', delay: hardGateDelay(delay) },
    { headers: { 'cache-control': 'no-store' } });
}
