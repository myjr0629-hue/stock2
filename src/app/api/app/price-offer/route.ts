import { NextResponse } from 'next/server';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { getAuthoritativeCache } from '@/services/redisClient';

export const dynamic = 'force-dynamic';

export async function GET() {
  let on = false;
  try {
    const result = await withinDeadline(() => getAuthoritativeCache<unknown>('price-offer:on'), 1500);
    on = result.ok && (result.value === '1' || result.value === 1);
  } catch { /* 읽기 실패는 꺼짐 */ }
  return NextResponse.json({ on }, { headers: { 'cache-control': 'no-store' } });
}
