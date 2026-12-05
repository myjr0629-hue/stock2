import { cashSessionPhaseAt } from '../marketCalendar';
import { factsAtEvent, type ShockBackdrop, triggersFor, observedSample, sampleOf, sessionAt, type Facts, type Sample, type Shock, type Trigger } from './event';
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
    if (!e) return { status: events.length ? 'already-seen' : 'below-threshold' };
    const f = factsAtEvent(await d.context(b, e.at), e.at, history);
    // A provider/JSON failure is handled by the ladder. A rejected factual draft gets one rewrite.
    const drafts: { raw: string; reasons: string[] }[] = [];
    for (let i = 0; i < 2; i++) {
        if (!dry && !await d.takeAttempt(e)) break;
        const raw = await d.generate(f, e, dry, i > 0);
        const reasons: string[] = [];
        const shock = checkedShock(f, e, raw, reasons, history);
        if (dry) drafts.push({ raw: raw.slice(0, 6000), reasons });
        if (!shock) continue;
        if (dry) return { status: 'dry', qualified: events.length > 0, shock };
        if (!sampleOf(b, d.now()) || !await d.enabled()) return { status: 'inactive' };
        if (!await d.publish(shock)) return { status: 'already-seen' };
        await d.push(shock);
        return { status: 'published', id: e.id };
    }
    return dry ? { status: 'rejected', trigger: e, drafts } : { status: 'rejected' };
}
