import { NextResponse } from 'next/server';
import { readOneStockCard } from '@/services/oneStockCard';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { card, today } = await readOneStockCard(Date.now());
  // 관문 12141439 ①: 오늘 발표 종목은 장 마감 동결 전후로 예상폭이 바뀐다 → 캐시하지 않는다(다른 날은 300초 그대로).
  const cache = card && card.date === today ? 'no-store' : 'public, max-age=300, s-maxage=300';
  return NextResponse.json(card, { headers: { 'cache-control': cache } });
}
