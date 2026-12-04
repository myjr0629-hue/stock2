import { publicShock } from '@/lib/futuresShock/read';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
    const l = new URL(req.url).searchParams.get('locale');
    const result = await publicShock(l === 'ko' || l === 'ja' ? l : 'en').catch(() => ({ active: false }));
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
}
