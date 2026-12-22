import { cashSessionPhaseAt } from '../marketCalendar';
import { factsAtEvent, LIMITS, type ShockBackdrop, triggersFor, observedSample, sampleOf, sessionAt, type Facts, type Sample, type Shock, type Trigger } from './event';
import { checkedShock } from './commentary';

export interface ShockDeps {
    now(): number;
    enabled(): Promise<boolean>;
    backdrop(now: number): Promise<ShockBackdrop>;
    samples(session: string, sample: Sample, dry: boolean): Promise<Sample[]>;
    reserve(e: Trigger): Promise<boolean>;
    takeAttempt(e: Trigger): Promise<boolean>;
    context(b: ShockBackdrop, at: number): Promise<Facts>;
    generate(f: Facts, e: Trigger, dry: boolean, retry: boolean): Promise<string>;
    publish(shock: Shock): Promise<boolean>;
    push(shock: Shock): Promise<void>;
    /** 이미 내보낸 브리핑(만료 전) — 원인이 비어 있으면 새 기사로 다시 쓴다 */
    current?(): Promise<Shock | null>;
    /** 다시 쓰기 한 번을 예약(간격·횟수 상한) */
    takeRevision?(e: Trigger): Promise<boolean>;
    /** 원인이 확인됐을 때만 같은 사건의 글을 바꾼다. 알림은 보내지 않는다 */
    revise?(shock: Shock): Promise<boolean>;
}

/** 첫 브리핑은 급변을 감지한 순간 한 번 쓰인다. 그때 원인 기사가 없었으면 뒤에 밝혀져도 «원인 없음»이 만료까지 남았다(12/22).
 *  같은 세션·같은 방향이고 움직임이 절반 이상 남아 있을 때만, 지금 수치로 다시 쓴다. */
async function revisionOf(d: ShockDeps, b: ShockBackdrop, history: Sample[], now: number): Promise<Trigger | undefined> {
    if (!d.current || !d.takeRevision || !d.revise) return;
    const shown = await d.current().catch(() => null);   // 다시 쓰기는 덤 — 읽기 실패가 감지·알림을 멈추지 않는다
    if (!shown || shown.sources?.length || shown.expiresAt <= now || shown.session !== sessionAt(now)) return;
    const live = triggersFor(b, history, now, true).find(t => t.basis === 'settlement' && t.direction === shown.direction);
    if (!live || Math.abs(live.pct) < LIMITS.settle / 2 || live.at < shown.at) return;
    const e = { ...live, id: shown.id, stage: shown.stage, day: shown.day };
    return await d.takeRevision(e) ? e : undefined;
}

export async function runShock(d: ShockDeps, dry = false) {
    const now = d.now();
    if (cashSessionPhaseAt(now) === 'regular' || (!dry && !await d.enabled())) return { status: 'inactive' };
    const b = await d.backdrop(now), sample = observedSample(b, now);
    if (!sample) return { status: 'no-live-nq' };
    const history = await d.samples(sessionAt(now), sample, dry);
    const events = triggersFor(b, history, now);
    let e: Trigger | undefined;
    if (dry) e = events[0] ?? triggersFor(b, history, now, true)[0];
    else {
        for (const candidate of events) {
            if (await d.reserve(candidate)) { e = candidate; break; }
        }
    }
    const revising = !e && !dry ? await revisionOf(d, b, history, now) : undefined;
    e ??= revising;
    if (!e) return { status: events.length ? 'already-seen' : 'below-threshold' };
    const f = factsAtEvent(await d.context(b, e.at), e.at, history);
    // A provider/JSON failure is handled by the ladder. A rejected factual draft gets one rewrite.
    const drafts: { raw: string; reasons: string[] }[] = [];
    for (let i = 0; i < 2; i++) {
        if (!dry && !revising && !await d.takeAttempt(e)) break;
        const raw = await d.generate(f, e, dry, i > 0);
        const reasons: string[] = [];
        const shock = checkedShock(f, e, raw, reasons, history);
        if (dry) drafts.push({ raw: raw.slice(0, 6000), reasons });
        if (!shock) continue;
        if (dry) return { status: 'dry', qualified: events.length > 0, shock };
        if (!sampleOf(b, d.now()) || !await d.enabled()) return { status: 'inactive' };
        if (revising) return { status: shock.sources.length && await d.revise!(shock) ? 'revised' : 'already-seen' };
        if (!await d.publish(shock)) return { status: 'already-seen' };
        await d.push(shock);
        return { status: 'published', id: e.id };
    }
    return dry ? { status: 'rejected', trigger: e, drafts } : { status: 'rejected' };
}
