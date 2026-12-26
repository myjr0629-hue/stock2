import { NextRequest, NextResponse } from 'next/server';
import { recordRun, runGuruLens } from '@/lib/guruLens/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(req: NextRequest) {
    // Fail closed in every environment. Never accept a secret in URL parameters.
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`)
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const at = new Date();
    try {
        const result = await runGuruLens(at);
        const { excluded, ...summary } = result as typeof result & { excluded?: unknown[] };
        await recordRun(at, { ...summary, ...(excluded ? { excludedCount: excluded.length } : {}) });
        return NextResponse.json(result, {
            status: result.published ? 200 : 202,
            headers: { 'Cache-Control': 'no-store' },
        });
    } catch (e) {
        await recordRun(at, { published: false, reason: 'pipeline_failed', error: e instanceof Error ? e.message.slice(0, 200) : 'unknown' });
        return NextResponse.json(
            { published: false, reason: 'pipeline_failed', previousPreserved: true },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
        );
    }
}
