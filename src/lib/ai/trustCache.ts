/**
 * 신뢰 레이어 캐시 단계(표면 공용) — 저장된 «템플릿 + 기준»을 읽어 쓸지·표기할지·다시 만들지 정한다.
 * Flow AI INTEL(/api/flow/ai-analysis)·Command 딥 분석(/api/command/deep-analysis)의 신뢰 경로가 같이 쓴다.
 *
 * 결정(보고서 §5.2 ② · 대표 지시 T5-③):
 *   fresh  → 그대로 낸다(자리표는 요청 화면 값으로 채운다)
 *   mild   → «생성 HH:MM ET 기준» 표기를 붙여 낸다(가격이 1% 이상 움직임)
 *   stale  → 가격이 기준 수준을 넘었거나 2% 이상 움직였거나 세션이 바뀜 → 재생성(종목당 5분에 1회).
 *            슬롯이 차면 감마 변경은 원문을 유지하고, 가격 변경은 생성 시각 표기와 방향·위치 서술 제거를 적용한다.
 *   재료 미완결 → 저장된 정상본이 있으면 그것을 낸다(표기 포함), 없으면 호출자가 422.
 */
import { getFromCache, claimAiRegenSlot } from '@/services/redisClient';
import { asOfLabel, dropDirectionSentences, type StaleVerdict } from '@/lib/ai/trustLayer';
import { fillTrustAnalysis, FL_LOCALES, type MaterialVerdict } from '@/lib/ai/flowTrust';
import { scrubNumericBraces, type FlowTokens } from '@/lib/ai/flowTokens';

export type PresentMode = 'plain' | 'mild' | 'stale';
type SlotsFn = (a: any) => Array<{ path: string; obj: Record<string, string> }>;

/** 저장본 → 화면 글 + 메타. 채울 수 없는 자리표가 있으면 null. */
export function presentTrust(c: any, slotsOf: SlotsFn, tokensNow: FlowTokens | null, mode: PresentMode, labelPath = 'structuralThesis'): { analysis: any; meta: Record<string, unknown> } | null {
    const { analysis, missing } = fillTrustAnalysis(c.tpl, slotsOf, tokensNow, c.basisTokens || null);
    if (missing.length) return null;
    // 숫자만 든 중괄호(«$237.5({240})»·«SMA 50일선({218.92})»)는 괄호째 걷는다 — 모델이 평문 숫자를 자리표처럼 감싼 것(10/7 운영 NVDA Command AI 탭). 이미 저장된 글도 나가는 길에서 고친다.
    for (const { obj } of slotsOf(analysis)) for (const loc of FL_LOCALES) if (typeof obj[loc] === 'string') obj[loc] = scrubNumericBraces(obj[loc]).text;
    // 마지막 안전망 — 채운 뒤에도 «{이름}» 이 남은 글은 화면에 내보내지 않는다(중괄호가 사용자에게 보이는 사고 방지)
    for (const { obj } of slotsOf(analysis)) for (const loc of FL_LOCALES) if (typeof obj[loc] === 'string' && /\{\s*[A-Za-z][A-Za-z0-9_]{1,30}\s*\}/.test(obj[loc])) return null;
    if (mode !== 'plain') {
        for (const { path, obj } of slotsOf(analysis)) {
            for (const loc of FL_LOCALES) {
                if (typeof obj[loc] !== 'string') continue;
                let t = obj[loc];
                if (mode === 'stale') { const d = dropDirectionSentences(t, loc); if (d.usable && d.text) t = d.text; }
                if (path === labelPath) t = `${t} ${asOfLabel(loc, c.generatedAt)}`.trim();
                obj[loc] = t;
            }
        }
    }
    return {
        analysis,
        meta: {
            ticker: c.ticker, session: c.session, triggerReason: c.triggerReason, generatedAt: c.generatedAt,
            model: c.model, usedFallback: c.usedFallback, fromCache: true, basis: c.basis,
            ...(mode !== 'plain' ? { asOfLabeled: true, staleMode: mode } : {}),
        },
    };
}

export type CacheStage =
    | { action: 'serve'; cached: any; mode: PresentMode; retryAfterMs?: number }
    | { action: 'generate'; reasons: string[] }
    | { action: 'none' };

type SlotIO = {
    get: (key: string) => Promise<any>;
    set: (key: string, value: any, ttlSec: number) => Promise<any>;
};

// Read pre-existing slots too. Only an atomic, successful reservation permits regeneration.
export async function regenDelayMs(key: string, ttl = 300, io?: SlotIO) {
    const taken = io ? await io.get(key) : await getFromCache<{ at: number }>(key);
    if (taken) return Math.max(1000, (Number(taken.at) || Date.now()) + ttl * 1000 - Date.now());
    const claimed = await (io?.set ?? claimAiRegenSlot)(key, { at: Date.now() }, ttl);
    return claimed ? 0 : ttl * 1000;
}

/**
 * 캐시를 읽고 결정한다. recheck 가 사유를 돌려주면 저장본은 버린다(예측어 사전 갱신 등).
 * staleness 는 (저장본) → StaleVerdict. 재료가 미완결이면 재생성하지 않는다.
 */
export async function resolveTrustCache(a: {
    key: string;
    slotKey: string;
    ticker: string;
    material: MaterialVerdict;
    recheck: (tpl: any, basisTokens: FlowTokens) => string[];
    staleness: (cached: any) => StaleVerdict;
    regenTtlSec?: number;
    /** 이 나이(ms)보다 어린 저장본은 낡음 재생성 대상이 아니다(기본 3분) */
    minAgeMs?: number;
    log?: string;
    /** 시험용 — 저장소 주입(기본 redisClient) */
    io?: SlotIO;
}): Promise<CacheStage> {
    const get = a.io?.get ?? getFromCache;
    const cached = await get(a.key);
    let usable: any = null;
    if (cached?.tpl && cached.basisTokens && cached.basisState && cached.trust === 1) {
        const re = a.recheck(cached.tpl, cached.basisTokens);
        if (re.length) console.warn(`[${a.log || 'AI/trust'}] 저장본 재검사 탈락 — 버림: ${a.ticker} ${re.slice(0, 3).join(' | ')}`);
        else usable = cached;
    }
    if (!usable) return { action: 'none' };
    const v = a.staleness(usable);
    const gammaChanged = v.reasons.some(r => r.startsWith('gamma:'));
    if (!a.material.ok) return { action: 'serve', cached: usable, mode: gammaChanged ? 'plain' : 'mild' };
    const ageMs = Date.now() - new Date(usable.generatedAt || 0).getTime();
    const minAge = a.minAgeMs ?? 180000;
    if (ageMs >= 0 && ageMs < minAge) {
        if (gammaChanged) return { action: 'serve', cached: usable, mode: 'plain', retryAfterMs: minAge - ageMs };
        return { action: 'serve', cached: usable, mode: v.level === 'fresh' ? 'plain' : 'mild' };
    }
    if (v.level === 'fresh') return { action: 'serve', cached: usable, mode: 'plain' };
    if (v.level === 'mild') return { action: 'serve', cached: usable, mode: 'mild' };
    // stale — 재생성 슬롯(종목당 5분에 1회)을 얻으면 다시 만든다
    const retryAfterMs = await regenDelayMs(a.slotKey, a.regenTtlSec, a.io);
    if (retryAfterMs) return gammaChanged
        ? { action: 'serve', cached: usable, mode: 'plain', retryAfterMs }
        : { action: 'serve', cached: usable, mode: 'stale' };
    console.log(`[${a.log || 'AI/trust'}] 낡음 → 재생성: ${a.ticker} ${v.reasons.join(',')}`);
    return { action: 'generate', reasons: v.reasons };
}
