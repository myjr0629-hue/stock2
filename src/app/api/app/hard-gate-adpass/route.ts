import { NextResponse } from 'next/server';
import { getAuthoritativeCache } from '@/services/redisClient';
import { withinDeadline } from '@/lib/app/requestDeadline';

import { adPassRequirement } from '@/lib/app/hardGateAdPass';

export const dynamic = 'force-dynamic';

export async function GET() {
  let required = 0;
  try {
    const read = await withinDeadline(() => getAuthoritativeCache<unknown>('hard-gate:adpass'), 1500);
    if (read.ok) required = adPassRequirement(read.value);
  } catch { /* 읽기 실패·시간 초과는 off */ }
  // 기존 앱은 on만 읽고 한 편 뒤 통과하므로 한 편 설정에서만 제공한다.
  return NextResponse.json({ required, on: required === 1 }, { headers: { 'cache-control': 'no-store' } });
}
