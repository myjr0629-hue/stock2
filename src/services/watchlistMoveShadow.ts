import { moveKey } from './watchlistMovePublic';
import { createHash } from 'node:crypto';
import { etDateOf, prevTradingDate, sessionCloseMinutes } from '@/lib/marketCalendar';
import { etWallTimeToMs } from '@/lib/marketSession';
import { FreshTierSkipped, withFreshTier } from '@/lib/ai/freshTier';
import { LADDER_PURPOSES, runLadder, type LadderDeps } from '@/lib/ai/llmLadder';
import { upstashStore, type LlmStore } from '@/lib/ai/llmStore';
import { tickerName } from '@/lib/app/tickerNames';
import { buildMoveFacts, MOVE_SYSTEM, REVIEW_SYSTEM, movePeer, moveGroupLabel, releaseTime, isMoveEtf, type MoveArticle, type MoveFacts, isCompanyTitle, inWindow, moveDirection, whyMove } from '@/lib/ai/watchlistMove';
import { alreadyReported, checkMove, groupExplains, publisher, relatedEarlier, restatedInSession, reviewFailure, type MoveLine } from '@/lib/ai/watchlistMoveGuard';
import { buildWhyFacts, type WhyTickerNews } from '@/lib/ai/watchlistWhy';
import { claimAiRegenSlot, mgetFromCacheStrict, setInCache } from './redisClient';
import { articleRef, mergeMoveNews, moveNewsKey, refreshMoveNews } from './watchlistMoveNews';
import type { EarningsRow } from './earningsCalendarService';

const TTL = 5 * 86400;
// 확인된 이유는 공개 «왜» 페이지의 지난 이력이 된다 — 5일이면 연휴 한 번에 지워져 검색에 오른 페이지가 비어 버린다
const VERIFIED_TTL = 35 * 86400;
// 12/30 급변일에 장중 800회를 다 써 마감 전 2시간 넘게 이유가 비었다(IONQ +7%·CRWD·NVDA). 1회 약 $0.0006 — 상한까지 써도 하루 $1.6.
export const MOVE_CAP = 2600;
// 장중에 다 쓰면 가장 많이 읽히는 마감 뒤 이유를 만들지 못한다 — 마감 몫을 남긴다
export const MOVE_CAP_OPEN = 2000;
// 호출을 하지 못해 답이 없는 것 — 저장돼 있어도 «답»이 아니므로 다시 묻는다
const UNASKED = new Set(['cap', 'budget-unavailable']);
// 형식 검사에서만 떨어졌던 문장이 지금 규칙으로는 통과하면, 저장된 «없음»을 되풀이하지 않고 다시 묻는다
const FORM = new Set(['style', 'number', 'publisher']);
const nowPasses = (d: Decision & { facts?: MoveFacts }) => {
    if (d.status !== 'none' || !d.facts || !d.writer || !(FORM.has(d.reason) || d.reason === 'review-fresh')) return false;
    const c = checkMove(d.writer.raw, d.facts);
    return c.ok && (FORM.has(d.reason) || restatedInSession(c.cited, d.facts, c.line.cause));
};
const unasked = (d: (Decision & { facts?: MoveFacts }) | null | undefined) => !!d && d.status === 'none' && (UNASKED.has(d.reason) || nowPasses(d));
export const moveDueKey = (ticker: string, date: string) => 'wl-ai:move-due:v2:' + date + ':' + ticker;
export { moveKey };
const releaseKey = (day: string) => 'wl-ai:move-actuals:v2:' + day;

export async function callMoveModel(system: string, input: object, dryRun = false, deps: Partial<LadderDeps> = {}) {
    const res = await withFreshTier(() => runLadder({
        purpose: 'WatchlistLine', system, locale: 'multi', userPrompt: JSON.stringify(input),
        dryRun, expectJson: true, timeoutMs: 10_000, maxTokens: system === REVIEW_SYSTEM ? 250 : 500,
    }, async () => { throw new FreshTierSkipped(['no-legacy']); }, {
        ...deps,
        allowlist: () => ({ WatchlistLine: { ...LADDER_PURPOSES.WatchlistLine, retries: 0, sonnet: undefined, openai: undefined } }),
    }));
    return { raw: res.text, cost: res.costUsd, usage: res.usage, model: res.model };
}

// Form failures a second attempt can repair. Missing or conflicting evidence is never retried.
const REWRITE: Record<string, string> = {
    number: 'Write no digits at all in any language. Keep the same event and citations.',
    style: 'Rewrite in plain natural words: exactly one sentence per language with one final period, in that language only, within the length limits. Keep the same event and citations.',
    magnitude: 'Use plain rose or fell. Keep the same event and citations.',
    'language-policy': 'Say only rose or fell. Never use words for buying or selling (sell-off, sold, bought, 매수, 매도, 売り, 買い), advice, predictions or options terms. Keep the same event and citations.',
};
const FOCUS = {
    number: 'Omit all numbers, including words for counts.',
    style: 'Combine stock, direction and event in one short sentence per language.',
    lead: 'Use only the headline identified by "focus" if it explicitly explains the measured move. Keep the same event. Drop all details from other titles and any inferred effects. If the title is insufficient, answer none.',
};
const RECHECK = 'Check the stated headline ids for a specific event linked to the measured move. A matching verb is not proof. If the link is vague, conflicting or unsupported, answer none again.';
const RESTATE = 'The cited headline does not say this stock or its group moved that way. Check the stated headline ids instead and cite one that links the measured move to a specific event. If the link is vague, conflicting or unsupported, answer none.';
const SELF = ' A generic word such as "chipmaker" or "the company" in a headline about this stock usually means the stock itself; never turn it into another party.';
const CORRECT = 'Correct it, or cite only the one headline that supports the whole sentence. When the headline joins several things to the move, name only the one event right after "as", "after" or "on" and drop the rest in every language. If that is impossible, answer none.' + SELF;
const SWAP = 'The headline you cited was rejected and has been removed. Check the stated headline ids for one headline that alone links the measured move to a specific event, and cite it. If it is not trusted, also cite one trusted headline reporting the same event. Say nothing the first does not say. If the link is vague, conflicting or unsupported, answer none.' + SELF;
// Headlines that state this stock's or its group's measured move together with a cause word. The writer sometimes
// answers none while one of these is in the list; it is asked once more with their ids. Every check still applies.
const CAUSE_WORD = /\b(?:as|after|on(?!\s+(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day\b)|amid|following|due to|because)\s+\S/i;
export function statedCauses(f: MoveFacts) {
    return f.articles.flatMap((a, i) => inWindow(a, f) && (CAUSE_WORD.test(a.title) || whyMove(a.title)) && (['company', 'sector'] as const).some(c =>
        (c === 'sector' ? groupExplains(f, a.title) : isCompanyTitle(f.ticker, a.title)) && moveDirection(f.ticker, a.title, f.change, c, f.date)) ? [i + 1] : []).slice(0, 8);
}
type Answer = { raw: string } & Partial<Awaited<ReturnType<typeof callMoveModel>>>;
type Audit = { writer: Answer | null; review: Answer | null; cited: MoveArticle[] };
type Decision = Audit & ({ status: 'none'; reason: string } | { status: 'ai'; line: MoveLine });
const none = (reason: string, audit: Audit = { writer: null, review: null, cited: [] }): Decision =>
    ({ ...audit, status: 'none', reason });

// A reworded instruction is a new question even when the headlines are the same.
export const PROMPTS = createHash('sha256').update(MOVE_SYSTEM + REVIEW_SYSTEM + JSON.stringify({ REWRITE, FOCUS, RECHECK, RESTATE, CORRECT, SWAP })).digest('hex').slice(0, 12);
function identity(f: MoveFacts) {
    return [PROMPTS, f.date, f.ticker, Math.sign(f.change), f.session === 'closed', f.releaseAt];
}
const evidenceId = (a: MoveArticle) => JSON.stringify([a.title, publisher(a), a.publishedAt]);
function inputKey(f: MoveFacts) {
    const stable = [...identity(f), f.articles.map(evidenceId).sort()];
    return 'wl-ai:move-result:v2:' + createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

function reuse(saved: Decision, f: MoveFacts): Decision {
    const audit = { writer: saved.writer, review: saved.review, cited: saved.cited };
    if (saved.status === 'none') return none(saved.reason, audit);
    // A move can shrink below 5% without changing direction. Re-check
    // against current values and remap citation numbers if order changed.
    const evidence = saved.cited.map(a => 1 + f.articles.findIndex(x => evidenceId(a) === evidenceId(x)));
    const checked = checkMove(JSON.stringify({ ...saved.line, evidence }), f);
    return checked.ok ? { ...audit, status: 'ai', line: checked.line } : none(checked.reason, audit);
}

function previousClose(date: string) {
    const prev = prevTradingDate(date);
    return etWallTimeToMs(prev, sessionCloseMinutes(prev));
}

export async function decideMove(facts: MoveFacts, at: number, store: Pick<LlmStore, 'incrByFloat'>,
    claim: typeof claimAiRegenSlot, model: (system: string, input: object) => Promise<Answer>, earlier: MoveArticle[] = []) {
    if (isMoveEtf(facts.ticker)) return none('etf');
    if (!Number.isFinite(facts.change) || Math.abs(facts.change) < 0.7) return none('small');
    if (!facts.articles.length) return none('no-title');
    const key = inputKey(facts);
    const audit: Audit = { writer: null, review: null, cited: [] };
    const reserve = async () => {
        const counter = 'wl-ai:move-count:v2:' + etDateOf(at);
        const n = await store.incrByFloat(counter, 1, TTL);
        if (n == null || !Number.isInteger(n) || n < 1) return 'budget-unavailable';
        if (n <= (facts.session === 'closed' ? MOVE_CAP : MOVE_CAP_OPEN)) return null;
        await store.incrByFloat(counter, -1, TTL);   // 부르지 않은 요청이 마감 몫을 갉아먹지 않게 되돌린다
        return 'cap';
    };
    async function run(): Promise<Decision> {
        const stop = await reserve();
        if (stop) return none(stop);
        const { articles, start, end, releaseAt, ...prices } = facts;
        const list = (as: MoveArticle[]) => as.map(({ title, source, publishedAt }, i) =>
            ({ id: i + 1, title, source, publishedAt, trusted: publisher(as[i]).trusted }));
        let view = facts;   // the headlines the writer currently sees
        const names = Object.fromEntries((['en', 'ko', 'ja'] as const).map(l => [l, tickerName(facts.ticker, l) || undefined]));
        const input = { ...prices, names, moved: `${facts.ticker} ${facts.change > 0 ? 'ROSE' : 'FELL'}`, start: new Date(start), end: new Date(end), releaseAt: releaseAt && new Date(releaseAt), headlines: list(articles) };
        try { audit.writer = await model(MOVE_SYSTEM, input); }
        catch { return none('writer-unavailable'); }
        let checked = checkMove(audit.writer.raw, facts);
        const rewrite = async (fix: string, extra: object = {}) => {
            if (await reserve()) return false;
            const first = audit.writer!;
            try {
                const again = await model(MOVE_SYSTEM, { ...input, ...extra, rejected: first.raw, fix });
                audit.writer = { ...again, cost: (first.cost ?? 0) + (again.cost ?? 0) };
                checked = checkMove(again.raw, view);
                return true;
            } catch { return false; /* keep the first verdict */ }
        };
        const missed = !checked.ok && (checked.reason === 'writer-none' ? RECHECK : checked.reason === 'subject-direction' ? RESTATE : null);
        const stated = missed ? statedCauses(facts) : [];
        if (missed && stated.length) await rewrite(missed, { stated });
        // The event was found but the wording broke a form rule: one rewrite with that rule named.
        if (!checked.ok && Object.hasOwn(REWRITE, checked.reason)) {
            const lead = checked.cited[0];
            // Keeping every citation can repeat a detail borrowed from a different title.
            if (Math.abs(facts.change) >= 3 && (checked.reason === 'number' || checked.reason === 'style') && lead && publisher(lead).trusted) {
                await rewrite(FOCUS[checked.reason] + ' ' + FOCUS.lead, { focus: facts.articles.indexOf(lead) + 1 });
            } else await rewrite(REWRITE[checked.reason]);
        }
        const audited = async (): Promise<Decision> => {
            const draft = checked;
            audit.cited = draft.cited;
            if (!draft.ok) return none(draft.reason, audit);
            const limit = await reserve();
            if (limit) return none(limit, audit);
            const { en, ko, ja } = draft.line;
            const question = { measured: { stock: `${facts.ticker} ${facts.change > 0 ? 'rose' : 'fell'}`, session: facts.session, group: facts.sector && `${moveGroupLabel(facts.ticker) ?? 'its group'}, which ${facts.ticker} belongs to, ${facts.sector.change > 0 ? 'rose' : 'fell'}` }, cause: draft.line.cause, session_date: facts.date, previous_close: new Date(previousClose(facts.date)), titles: draft.cited.map(a => a.title), earlier: relatedEarlier(draft.cited[0], earlier, facts.ticker).map(({ title, publishedAt }) => ({ title, publishedAt })), en, ko, ja };
            const ask = async () => {
                const r = await model(REVIEW_SYSTEM, question);
                audit.review = { ...r, cost: (audit.review?.cost ?? 0) + (r.cost ?? 0) };
                return reviewFailure(r.raw);
            };
            let reason: string | null;
            try {
                reason = await ask();
                // An answer that left out a field is not a verdict. Ask the same question once more.
                if ((reason === 'review-schema' || reason === 'review-json') && !await reserve()) reason = await ask();
            } catch { return none('review-unavailable', audit); }
            if (reason === 'review-fresh' && restatedInSession(draft.cited, facts, draft.line.cause)) reason = null;
            return reason ? none(reason, audit) : { ...audit, status: 'ai', line: draft.line };
        };
        const verdict = await audited();
        // The auditor names what is wrong. One correction, then the same audit again.
        const note = verdict.status === 'none' && /^review-(?!json|schema|unavailable)/.test(verdict.reason) && String(JSON.parse(audit.review!.raw).reason).slice(0, 400);
        if (!note) return verdict;
        const rejected = new Set(checked.cited.map(evidenceId));
        // The correction may keep the rejected headline or give up while another headline states the cause
        // plainly. Take the rejected ones away and ask once more; every check and the audit still apply.
        const swap = async (last: Decision): Promise<Decision> => {
            for (const a of checked.cited) rejected.add(evidenceId(a));
            view = { ...facts, articles: articles.filter(a => !rejected.has(evidenceId(a))) };
            const other = statedCauses(view);
            if (!other.length || !await rewrite(SWAP, { headlines: list(view.articles), stated: other })) return last;
            return checked.ok ? audited() : last;
        };
        // A secondary Why headline disappears with the rejected lead at SWAP.
        // Point it out during the existing correction, before removing both.
        const secondary = checked.cited.slice(1).filter(a => whyMove(a.title));
        const hints = secondary.length ? statedCauses(facts).filter(id => secondary.includes(articles[id - 1])) : [];
        if (!await rewrite('An auditor rejected this: ' + note + ' ' + CORRECT, hints.length ? { stated: hints } : {})) return verdict;
        const second = checked.ok ? await audited() : verdict;
        return second.status === 'none' && /^review-(?!json|schema|unavailable)/.test(second.reason) ? swap(second) : second;
    }
    try {
        const [saved, prev] = await mgetFromCacheStrict<Decision & { facts: MoveFacts; prompts?: string }>([key, moveKey(facts.ticker, facts.date)]);
        if (saved && !unasked(saved)) return reuse(saved, facts);
        // Losing a headline alone never authorizes a new call.
        if (prev?.facts?.articles.length && !unasked(prev) && prev.prompts === PROMPTS && JSON.stringify(identity(prev.facts)) === JSON.stringify(identity(facts))
            && facts.articles.every(a => prev.facts.articles.some(x => evidenceId(a) === evidenceId(x)))) return reuse(prev, facts);
        // 못 물은 뒤의 재시도는 30분에 한 번(크론 간격) — 한도에 다시 걸려도 다음 회차에 또 시도한다
        const slot = saved ? key + ':again:' + Math.floor(at / 1800_000) : key + ':claim';
        if (!await claim(slot, { at }, TTL)) {
            // A failed NX can mean contention or a storage fault. Do not
            // replace the winner's result if it has already been published.
            const [winner] = await mgetFromCacheStrict<Decision>([key]);
            return winner ? reuse(winner, facts) : none('claim-unavailable');
        }
        const result = await run();
        if (!await setInCache(key, { at, facts, ...result }, TTL)) return none('result-write', audit);
        return result;
    } catch { return none('storage', audit); }
}

interface Pulse { items?: { headline?: string; summaryEN?: string; publishedAt: string; source: string }[] }
interface Brief { date: string; guard?: { ok: boolean }; reportEvidence?: { news?: (MoveArticle & { id?: string })[] } }
interface Calendar { rows?: EarningsRow[]; generatedAt?: string }
type Actuals = Record<string, number>;

// Retain actuals observed after the bell before the rolling calendar drops
// yesterday. An estimated time or conference-call time is never a release.
async function readReleases(calendar: Calendar | null, at: number, day: string, prev: string, old: Actuals, today: Actuals) {
    const generated = Date.parse(calendar?.generatedAt ?? '');
    const releases = { ...today };
    const previous = { ...old };
    if (generated <= at && at - generated <= 6 * 3600_000 && Array.isArray(calendar?.rows)) {
        for (const row of calendar.rows) {
            const ms = releaseTime(row);
            if (ms == null || ms > generated) continue;
            if (row.date === day) releases[row.ticker] = ms;
            if (row.date === prev) previous[row.ticker] = ms;
        }
    }
    if (Object.keys(releases).some(t => today[t] !== releases[t])) await setInCache(releaseKey(day), releases, TTL);
    return (t: string) => [releases[t], previous[t]].filter(Number.isFinite);
}

export async function prepareMoveBatch(ts: string[], rows: Record<string, any>, at: number, digest: Pulse | null,
    calendar: Calendar | null, news: Map<string, WhyTickerNews | null>) {
    const day = etDateOf(at), prev = prevTradingDate(day);
    const keys = ['newsarchive:v1:' + day, 'postmarket:cross-brief-v4:' + day, releaseKey(prev), releaseKey(day), ...ts.map(moveNewsKey),
        'newsarchive:v1:' + prev, ...ts.map(t => moveKey(t, prev))];
    const docs = await mgetFromCacheStrict<unknown>(keys).catch(() => null);
    const archive = docs?.[0] as Pulse | null;
    const report = docs?.[1] as Brief | null;
    const releases = await readReleases(docs ? calendar : null, at, day, prev, (docs?.[2] ?? {}) as Actuals, (docs?.[3] ?? {}) as Actuals);
    const pulse = (...ps: (Pulse | null | undefined)[]): MoveArticle[] => ps.flatMap(p => Array.isArray(p?.items) ? p.items : [])
        .map(a => ({ title: a.headline || a.summaryEN || '', publishedAt: a.publishedAt, source: a.source, via: 'pulse' }));
    const common = pulse(archive, digest);
    // What was already public when the previous session closed: yesterday's digest, yesterday's candidates for this stock and its own archive.
    const closedAt = previousClose(day), before = pulse(docs?.[4 + ts.length] as Pulse | null);
    const earlierFor = (i: number, own: MoveArticle[]) => [...before, ...((docs?.[5 + ts.length + i] as { facts?: MoveFacts } | null)?.facts?.articles ?? []), ...own]
        .filter(a => { const ms = Date.parse(a?.publishedAt); return typeof a?.title === 'string' && ms < closedAt && ms >= closedAt - 5 * 86400_000; });
    if (report?.date === day && report.guard?.ok === true) {
        for (const a of report.reportEvidence?.news ?? []) {
            // 마감 리포트로 보낸 인용을 다음 왜 회차의 새 기사로 되먹이지 않는다.
            if (/^move-\d+$/.test(a.id ?? '')) continue;
            common.push({ title: a.title, publishedAt: a.publishedAt, source: a.source, via: 'close' });
        }
    }
    // The post row's changePct describes the regular close, not extended trading.
    const cashRows = Object.fromEntries(Object.entries(rows).map(([t,r]) => [t, r.session === 'post' ? { ...r, session: 'closed' } : r]));
    return async (ticker: string) => {
        const f = buildWhyFacts(ticker, cashRows[ticker], null, [], null, movePeer(ticker), cashRows, at);
        let facts: MoveFacts | null = null;
        let until = at + 300_000;
        let result: Decision = none('quote');
        if (f && f.date === day && f.until > Date.now()) {
            until = f.until;
            // buildStockQuote rounds for display. Thresholds use the raw observation.
            const row = cashRows[ticker];
            f.change = f.session === 'pre' ? row.extendedChangePct : row.changePct;
            facts = buildMoveFacts(f, at, [], releases(ticker));
            if (!docs) result = none('storage');
            else if (isMoveEtf(ticker, row.name, row.assetClass)) result = none('etf');
            else if (Math.abs(f.change) < 0.7) result = none('small');
            else {
                const old = docs[4 + ts.indexOf(ticker)];
                const current = news.get(ticker);
                const fresh = current?.ticker === ticker && Array.isArray(current.items) ? current.items.flatMap(a => {
                    const source = (a as { source?: string }).source;
                    if (!a.url || !source || !isCompanyTitle(ticker, a.headline)) return [];
                    return [{ title: a.headline, publishedAt: a.published, source, via: 'ticker' as const,
                        ref: articleRef(a.url) }];
                }) : [];
                try {
                    const own = await refreshMoveNews(ticker, Array.isArray(old) ? old : [], at);
                    const merged = mergeMoveNews(fresh, own, at);
                    const earlier = earlierFor(ts.indexOf(ticker), merged);
                    facts = buildMoveFacts(f, at, [...merged, ...common].filter(a => !alreadyReported(a, earlier, ticker)), releases(ticker));
                    result = await decideMove(facts, at, upstashStore, claimAiRegenSlot, callMoveModel, earlier);
                } catch { result = none('storage'); }
            }
        }
        if (result.status === 'none' && result.reason === 'claim-unavailable') {
            const [existing] = await mgetFromCacheStrict<{ at: number }>([moveKey(ticker, day)]);
            if (existing && existing.at >= at) return;
        }
        // A verified event stays true for the rest of its session. New headlines may add a better reason,
        // but an empty or rejected retry must not erase one that still matches today's price.
        if (result.status === 'none' && facts && f) {
            const [prev] = await mgetFromCacheStrict<Decision & { facts: MoveFacts; prompts?: string }>([moveKey(ticker, day)]).catch(() => [null]);
            // A sentence written under older instructions does not outlive an actual answer to the current ones.
            const overruled = !!result.writer && !UNASKED.has(result.reason) && !result.reason.endsWith('-unavailable') && prev?.prompts !== PROMPTS;
            if (!overruled && prev?.status === 'ai' && prev.facts?.date === facts.date && prev.facts.session === facts.session
                && Math.sign(prev.facts.change) === Math.sign(facts.change) && Math.abs(facts.change) >= 0.7) {
                const cited = prev.cited.filter(a => !facts!.articles.some(x => evidenceId(a) === evidenceId(x)));
                const merged = { ...facts, articles: [...cited, ...facts.articles] };
                const kept = reuse(prev, merged);
                if (kept.status === 'ai') { facts = merged; result = kept; }
            }
        }
        if (!await setInCache(moveKey(ticker, day), { at, until, facts, prompts: PROMPTS, ...result }, result.status === 'ai' ? VERIFIED_TTL : TTL)) throw new Error('move-write');
        await setInCache(moveDueKey(ticker, day), until, 900);
    };
}
