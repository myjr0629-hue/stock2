// 크론 — 모델 비교 과제 하나를 대신 돌린다. 사용자 화면·서빙 경로와 무관하고, 과제가 없으면 읽기 한 번으로 끝난다.
// 과제는 저장소에만 넣을 수 있다: ai-compare:job = { id, state: true 또는 조회 조건('hours=3&purpose=Guardian&raw=1') } 또는 { id, capture: 시간 } 또는 { id, ab: 비교 요청 본문 }
// 모델 호출·크레딧 정지선·시험 지출 표식은 전부 admin/ai-ab 의 것을 그대로 쓴다. 결과는 ai-compare:result:<id> (2일).
import { NextRequest, NextResponse } from 'next/server';
import { getFromCache, setInCache } from '@/services/redisClient';
import { POST as runCompare } from '@/app/api/admin/ai-ab/route';
import { GET as ladderState, POST as ladderAction } from '@/app/api/admin/ai-ladder/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const JOB = 'ai-compare:job';
interface Job { id: string; state?: boolean | string; capture?: number; ab?: Record<string, unknown> }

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
        : job.ab ? await runCompare(call(job.ab)) : null;
    const result = res ? await res.json().catch(() => null) : { error: 'empty-job' };
    await setInCache(`ai-compare:result:${job.id}`, { at: Date.now(), status: res?.status ?? 0, result }, 2 * 86400);
    return NextResponse.json({ ok: true, id: job.id, status: res?.status ?? 0 });
}
