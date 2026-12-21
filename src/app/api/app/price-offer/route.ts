import { NextResponse } from 'next/server';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { getAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET() {
  let on: boolean | null = null;
  try {
    const result = await withinDeadline(() => getAuthoritativeCache<unknown>('price-offer:on'), 1500);
    if (result.ok) on = result.value === '1' || result.value === 1;
  } catch { /* 실패해도 할인은 열지 않는다. */ }
  return NextResponse.json({ on: on ?? false }, { status: on === null ? 503 : 200, headers: { 'cache-control': 'no-store' } });
}
