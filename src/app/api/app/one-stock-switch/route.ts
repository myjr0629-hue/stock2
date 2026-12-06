import { NextResponse } from 'next/server';
import { getAuthoritativeCache } from '@/services/redisClient';
import { withinDeadline } from '@/lib/app/requestDeadline';

export const dynamic = 'force-dynamic';

// ★12/6 종목 1개 무료 스위치(gate:onestock:on) — 기존 /api/app/hard-gate 응답과 완전히 분리한다.
// 클라이언트는 신규 설치 1회차·관문 켜짐·이번 실행 관문 없음(유예)일 때만 부른다. 실패 = 꺼짐.
export async function GET() {
  let on = false;
  try {
    const result = await withinDeadline(() => getAuthoritativeCache<unknown>('gate:onestock:on'), 1500);
    on = result.ok && (result.value === 1 || result.value === '1');
  } catch { on = false; }
  return NextResponse.json({ on }, { headers: { 'cache-control': 'no-store' } });
}
