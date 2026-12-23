import { NextResponse } from 'next/server';
import { getAuthoritativeCache } from '@/services/redisClient';
import { withinDeadline } from '@/lib/app/requestDeadline';

import { adPassRequirement } from '@/lib/app/hardGateAdPass';

export const dynamic = 'force-dynamic';

export async function GET() {
  let required = 0;
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  try {
    const read = await withinDeadline(() => getAuthoritativeCache<unknown>('hard-gate:adpass'), 1500);
    if (read.ok) required = adPassRequirement(read.value);
    else headers['x-ad-pass-read'] = 'failed';
  } catch { headers['x-ad-pass-read'] = 'failed'; }
  // 기존 앱은 on만 읽고 한 편 뒤 통과하므로 한 편 설정에서만 제공한다.
  return NextResponse.json({ required, on: required === 1 }, { headers });
}
