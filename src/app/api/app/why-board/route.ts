// GET /api/app/why-board?loc=en|ko|ja — 첫 화면 «왜 움직였나» 카드. 스위치 why-board:on(EC2 Redis, 1 이면 켬·기본 꺼짐).
// 사용자별 값이 없어(내 종목은 화면이 고른다) 언어마다 한 응답을 1분 나눠 쓴다. 꺼짐·읽기 실패면 화면은 아무것도 그리지 않는다.
import { NextResponse } from 'next/server';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { readGateKey } from '@/services/gateConfigRead';
import { whyBoardRows } from '@/services/whyBoardService';
import { readWhyFeed } from '@/services/whyPageService';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('loc');
  const loc = raw === 'ko' || raw === 'ja' ? raw : 'en';
  const on = await readGateKey('why-board:on');
  if (on !== 1 && on !== '1') {
    // 저장소를 못 읽은 답은 나눠 쓰지 않는다
    return NextResponse.json({ on: false, rows: [] }, { headers: { 'Cache-Control': on === undefined ? 'no-store' : 'public, s-maxage=60' } });
  }
  const now = Date.now();
  const rows = await withinDeadline(() => readWhyFeed(now), 5000).then((moves) => whyBoardRows(moves, loc, now)).catch(() => []);
  return NextResponse.json({ on: true, rows }, { headers: { 'Cache-Control': rows.length ? 'public, s-maxage=60' : 'no-store' } });
}
