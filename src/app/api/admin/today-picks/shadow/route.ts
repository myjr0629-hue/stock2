import { NextResponse } from 'next/server';
import { adminAuthorized } from '@/lib/ai/adminAuth';
import { etDateOf } from '@/lib/marketCalendar';
import { getFromCache } from '@/services/redisClient';
import { shadowKey, type ShadowDoc } from '@/services/todayPicksShadow';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
    if (!adminAuthorized(request.headers)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    const q = new URL(request.url).searchParams;
    const loc = q.get('loc') ?? 'ko';
    const day = q.get('date') ?? etDateOf(Date.now());
    if ((loc !== 'ko' && loc !== 'en' && loc !== 'ja') || !/^\d{4}-\d{2}-\d{2}$/.test(day)
        || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
        return NextResponse.json({ error: 'Invalid locale or date' }, { status: 400, headers });
    const doc = await getFromCache<ShadowDoc>(shadowKey(loc, day));
    return NextResponse.json(doc ?? { error: 'No shadow edition' }, { status: doc ? 200 : 404, headers });
}
