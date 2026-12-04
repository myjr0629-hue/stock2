import { publicShock, shockProAccess } from '@/lib/futuresShock/read';
import { clientIpFrom } from '@/lib/guruLens/proAccess';

export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
    const params = new URL(req.url).searchParams;
    const l = params.get('locale');
    const uid = req.headers.get('x-rc-app-user-id');
    const pro = () => params.get('access') === 'pro' && uid
        ? shockProAccess(uid, req.headers.get('x-rc-platform') === 'android' ? 'android' : 'ios', clientIpFrom(req.headers)).catch(() => false)
        : Promise.resolve(false);
    const result = await publicShock(l === 'ko' || l === 'ja' ? l : 'en', pro).catch(() => ({ active: false }));
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store', Vary: 'x-rc-app-user-id, x-rc-platform' } });
}
