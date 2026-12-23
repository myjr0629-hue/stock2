// 크론 — 모델 비교 과제 하나를 대신 돌린다. 사용자 화면·서빙 경로와 무관하고, 과제가 없으면 읽기 한 번으로 끝난다.
// 과제는 저장소에만 넣을 수 있다: ai-compare:job = { id, state: true 또는 조회 조건('hours=3&purpose=Guardian&raw=1') } 또는 { id, capture: 시간 } 또는 { id, ab: 비교 요청 본문(여러 개면 배열) }
//   또는 { id, signals: '조회 조건' } = 내 종목 알림 드라이런(항상 dry=1 — 보내지도 쓰지도 않는다)
// 모델 호출·크레딧 정지선·시험 지출 표식은 전부 admin/ai-ab 의 것을 그대로 쓴다. 결과는 ai-compare:result:<id> (2일).
import { NextRequest, NextResponse } from 'next/server';
import { getFromCache, setInCache } from '@/services/redisClient';
import { POST as runCompare } from '@/app/api/admin/ai-ab/route';
import { GET as signalAlerts } from '@/app/api/cron/signal-alerts/route';
import { GET as ladderState, POST as ladderAction } from '@/app/api/admin/ai-ladder/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const JOB = 'ai-compare:job';
function signalsRequest(query: string, authorization: string) {
    const q = new URLSearchParams(query);
    for (const k of ['mode', 'probe', 'status']) q.delete(k);
    q.set('dry', '1');
    return new Request('https://internal.local/?' + q, { headers: { authorization } });
}
// ab 가 배열이면 여섯 개씩 나눠 돌린다(최대 60개) — 순서 그대로 돌려준다
async function runAll(runs: (() => Promise<Response>)[]) {
    const out: unknown[] = [];
    for (let i = 0; i < Math.min(60, runs.length); i += 6) {
        out.push(...await Promise.all(runs.slice(i, i + 6).map(run => run().then(r => r.json()).catch(() => null))));
    }
    return NextResponse.json({ ok: true, many: out });
}
interface Job { id: string; state?: boolean | string; capture?: number; ab?: Record<string, unknown> | Record<string, unknown>[]; signals?: string }

export async function GET(req: NextRequest) {
    const secret = process.env.CRON_SECRET;
    const authorization = req.headers.get('authorization');
    if (!secret || authorization !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const job = await getFromCache<Job>(JOB);
    if (!job || typeof job.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(job.id)) return NextResponse.json({ ok: true, idle: true });
    // 먼저 비운다 — 시간 초과로 끊겨도 같은 과제를 두 번 돌려 크레딧을 쓰지 않는다
    if (!await setInCache(JOB, { id: '' }, 3600)) return NextResponse.json({ ok: false, error: 'job-clear' });
    const call = (body?: unknown) => new NextRequest('https://internal.local/' + (typeof job.state === 'string' ? '?' + job.state : ''), {
        method: body ? 'POST' : 'GET', headers: { authorization }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const res = job.state ? await ladderState(call())
        : job.capture ? await ladderAction(call({ action: 'capture', on: true, hours: Math.min(24, Number(job.capture) || 1) }))
        : Array.isArray(job.ab) ? await runAll(job.ab.map(body => () => runCompare(call(body))))
        : job.ab ? await runCompare(call(job.ab))
        : typeof job.signals === 'string' ? await signalAlerts(signalsRequest(job.signals, authorization)) : null;
    const result = res ? await res.json().catch(() => null) : { error: 'empty-job' };
    await setInCache(`ai-compare:result:${job.id}`, { at: Date.now(), status: res?.status ?? 0, result }, 2 * 86400);
    return NextResponse.json({ ok: true, id: job.id, status: res?.status ?? 0 });
}
