import { adminAuthorized } from '@/lib/ai/adminAuth';
import { processShock } from '@/lib/futuresShock/service';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export async function GET(req: Request) {
    if (!process.env.CRON_SECRET?.trim() || !/^Bearer [^\s]+$/i.test(req.headers.get('authorization') || '') || !adminAuthorized(req.headers))
        return Response.json({ error: 'unauthorized' }, { status: 401 });
    const q = new URL(req.url).searchParams;
    if (q.get('dry') !== '1' || q.get('force') !== '1') return Response.json({ error: 'dry=1&force=1 required' }, { status: 400 });
    try { return Response.json(await processShock(true), { headers: { 'Cache-Control': 'no-store' } }); }
    catch { return Response.json({ error: 'unavailable' }, { status: 503 }); }
}
