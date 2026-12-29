// 앱 «내 종목 2026년 성적표»(app-view/year)의 숫자. 저장 자료(yearReturns2026.json)만 읽고, 계산은 웹 /my-2026 과 같은 myCard 하나를 쓴다. (2026-12-30)
import { NextResponse } from 'next/server';
import { toLoc } from '@/lib/seo/earningsPage';
import { MY_COPY, myCard, myName } from '@/lib/seo/my2026';
import { dayText, moveText } from '@/lib/seo/yearReturns';
import type { YearCard } from '@/lib/app/yearCard';

export const dynamic = 'force-dynamic';
const MAX = 100;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, l = toLoc(q.get('l') ?? 'en'), c = MY_COPY[l];
  const picks = [...new Set((q.get('t') ?? '').slice(0, 900).toUpperCase().split(',').map((x) => x.trim().replace('-', '.')).filter((x) => /^[A-Z]{1,5}(?:\.[A-Z])?$/.test(x)))].slice(0, MAX);
  if (!picks.length) return NextResponse.json({ error: 'tickers required' }, { status: 400 });
  const headers = { 'Cache-Control': 'public, max-age=0, s-maxage=3600' };
  const card = myCard(picks);
  if (!card) return NextResponse.json({ card: null, missing: picks }, { headers });
  const body: YearCard = {
    tier: c.tiers[card.tier], avg: moveText(card.avg), up: card.avg >= 0, beat: c.beat(card.beat),
    spy: moveText(card.spy), asOf: c.asOf(dayText(card.asOf, l), card.full), shareText: c.shareText(moveText(card.avg), card.beat),
    rows: card.picks.map((p) => ({ t: p.t, name: myName(p.t, l), pct: moveText(p.pct), up: p.pct >= 0 })), missing: card.unknown,
  };
  return NextResponse.json({ card: body }, { headers });
}
