import { adviceHit } from '@/lib/ai/adviceGuard';
import { checkAmounts } from '@/lib/ai/amountGuard';
import * as contract from '../../../scripts/lambda-cross-sector/closingReport';

export type BriefLocale = 'ko' | 'en' | 'ja';
export type ReportText = Record<BriefLocale, string>;
export interface ClosingNarrative {
    version: 1;
    verdict: ReportText;
    whatHappened: ReportText;
    why: ReportText;
    indicators: ReportText;
    watchNext: ReportText;
    causeRefs: { newsId: string; kind: 'reported_context' | 'retrospective' | 'after_close' }[];
}

/** New reports only. Old stored reports keep the existing serving policy. */
export function closingReportProblems(brief: any): string[] {
    if (!brief?.reportEvidence && !brief?.structured?.closingNarrative) return [];
    const errors: string[] = contract.evidenceProblems(brief.structured, brief.reportEvidence);
    if (brief.date && brief.reportEvidence?.regularClose?.spx?.sessionDate !== brief.date) errors.push('narrative:report-date');
    const n = brief.structured?.closingNarrative;
    for (const field of contract.FIELDS as (keyof Omit<ClosingNarrative, 'version' | 'causeRefs'>)[]) {
        for (const loc of ['ko', 'en', 'ja'] as const) {
            const text = n?.[field]?.[loc];
            if (typeof text !== 'string') continue;
            if (adviceHit(text)) errors.push(`narrative:${field}:${loc}:advice`);
            if (loc !== 'en' && !checkAmounts(n?.[field]?.en || '', text, loc).ok) errors.push(`narrative:${field}:${loc}:amount`);
        }
    }
    return [...new Set(errors)];
}

/**
 * 새로 만드는 장마감 서사의 문장 결함(12/4 운영본) — 생성 고침 루프에서만 쓴다(서빙 재검사·저장본 소급 없음 → 화면 공백 위험 0).
 *   ① 한·일 본문에 영어 낱말이 섞임(«two指数は割れました») — 따옴표·괄호 안(기사 제목·출처)은 보지 않는다. 지수·종목 고유명(대문자 시작)은 허용.
 *   ② verdict 의 «엇갈림/割れ/split» 이 실제 등락과 맞지 않음 — 세 지수가 같은 방향인데 엇갈림, 또는 S&P·NASDAQ 가 같은 방향인데 «두 지수가 엇갈»
 *      (12/3: S&P +0.06%·NASDAQ +0.34%·다우 −0.20% 인데 ko «두 지수가 엇갈렸고»).
 */
const QUOTED = /'[^']*'|"[^"]*"|‘[^’]*’|“[^”]*”|«[^»]*»|「[^」]*」|『[^』]*』|\([^)]*\)|（[^）]*）/g;
const STRAY_EN = /(?<![A-Za-z&\d])(?:[a-z]{2,}|Two|Three|Both|And|The)(?![A-Za-z])/;   // 숫자 뒤 단위(13bp)는 제외
/** 대문자 고유명 이어짐(«Bloomberg Markets and Finance»·«The Wall Street Journal»)은 통째로 지운 뒤 본다 */
const PROPER = /[A-Z][\w.&'-]*(?:\s+(?:(?:and|of|the|for|&)\s+)?[A-Z][\w.&'-]*)+/g;
const SPLIT: Record<BriefLocale, RegExp> = { ko: /엇갈/, en: /\b(?:split|mixed|diverg\w*)\b/i, ja: /割れ|まちまち|明暗/ };
const TWO_INDEX: Record<BriefLocale, RegExp> = {
    ko: /(?:두|양)\s*지수[^.。]{0,12}엇갈/,
    en: /\b(?:two|both)\s+ind(?:ices|exes)\b[^.]{0,30}\b(?:split|mixed|diverg\w*)\b|\bsplit result\b(?![^.]{0,20}\bDow\b)/i,
    ja: /(?:両|二つの|2|two)\s*指数[^。]{0,12}(?:割れ|まちまち|明暗)/,
};
export function closingWordingProblems(brief: any): string[] {
    const n = brief?.structured?.closingNarrative;
    if (!n) return [];
    const out: string[] = [];
    for (const field of contract.FIELDS as string[]) {
        for (const loc of ['ko', 'ja'] as const) {
            const text = n?.[field]?.[loc];
            if (typeof text === 'string' && STRAY_EN.test(text.replace(QUOTED, ' ').replace(PROPER, ' '))) out.push(`narrative:${field}:${loc}:stray-english`);
        }
    }
    const rc = brief?.reportEvidence?.regularClose || {};
    const sp = rc.spx?.changePct, nq = rc.nasdaq?.changePct, dj = rc.dow?.changePct;
    if ([sp, nq].every(Number.isFinite)) {
        const same = (a: number, b: number) => (a > 0 && b > 0) || (a < 0 && b < 0);
        const allSame = same(sp, nq) && (!Number.isFinite(dj) || same(sp, dj));
        for (const loc of ['ko', 'en', 'ja'] as const) {
            const v = n?.verdict?.[loc];
            if (typeof v !== 'string' || !SPLIT[loc].test(v)) continue;
            if (allSame || (same(sp, nq) && TWO_INDEX[loc].test(v))) out.push(`narrative:verdict:${loc}:split-mismatch`);
        }
    }
    return [...new Set(out)];
}

export function narrativeLengthCeiling(path: string, locale: BriefLocale): number | null {
    const field = /^closingNarrative\.(verdict|whatHappened|why|indicators|watchNext)\./.exec(path)?.[1];
    return field ? (contract.LIMITS as Record<string, Record<BriefLocale, number>>)[field][locale] : null;
}
