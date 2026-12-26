// ============================================================================
// 로펌 소송 모집 광고(집단소송 «투자자 모집» 보도자료) 판정 — 뉴스 펄스 수집·저장본 출구 공용 (2026-12-27)
// ----------------------------------------------------------------------------
// 왜: 홈 «TOP SIGNAL» 자리에 «Rosen Law Firm urged Boeing investors to secure counsel…» 이 올라왔다.
//   유선 뉴스에는 이런 모집 광고가 하루 수십 건 섞이고, 모델은 그것을 «최신 기사»로 골랐다.
//
// 두 단계로 본다:
//   ① isSpam(언더커런트 공용 목록)이 후보를 고른다 — 다만 그 목록은 'lawsuit'·'deadline' 낱말 하나로도 걸려
//      «캐나다 관세 시한»·«FTC 의 Roblox 제소»처럼 진짜 시장 뉴스까지 지운다(12/27 실제 제목으로 측정).
//   ② 그래서 «모집» 이라는 증거(로펌 이름 + 투자자 상대, 또는 변호사 선임·대표 원고·손실 투자자 문구)가 함께 있을 때만 광고로 본다.
//   목록에 없는 로펌(Kaplan Fox 등)의 모집 글도 ② 의 이름 목록으로 잡는다.
// ============================================================================
import { isSpam } from '@/app/api/undercurrent/shared';

/** 투자자 집단소송을 «모집»하는 로펌 — 이름이 나와도 투자자·주주 문맥이 있어야 광고로 본다 */
const FIRMS = /rosen(?: law|,)|pomerantz|glancy|levi & korsinsky|bronstein|kahn swick|faruqi|hagens|robbins (?:geller|llp)|kirby mcinerney|kaplan fox|suewallst|bfa law|frank r\. cruz|howard g\. smith|schall law|portnoy law|johnson fistel|berger montague|gross law firm|bragar eagel|halper sadeh|holzer & holzer|law offices? of/i;
const INVESTORS = /investors?|shareholders?|securities|stockholders?|class action|deadline|law firm|investigat/i;
/** 이름이 없어도 모집 글임이 분명한 문구 */
const SOLICITS = new RegExp([
    String.raw`secure (?:legal )?counsel`,
    String.raw`lead[- ]plaintiff`,
    String.raw`opportunity to lead`,
    String.raw`investors? (?:with|who)\b[^.]{0,40}\b(?:losses|lost)`,
    String.raw`suffered losses`,
    String.raw`recover(?:y of)? (?:your )?losses`,
    String.raw`contact the firm`,
    String.raw`investor alert`,
    String.raw`investors? (?:of|to|are|in)\b[^.]{0,80}\b(?:class action)[^.]{0,30}(?:deadline|notice|investigation)`,
    String.raw`class action (?:notice|reminder)`,
    String.raw`investors?: class action`,
].join('|'), 'i');

export interface NewsText { title?: string | null; body?: string | null }

export function isLawFirmAd({ title, body }: NewsText): boolean {
    const text = `${title || ''} ${body || ''}`;
    if (FIRMS.test(text) && INVESTORS.test(text)) return true;
    return isSpam({ title: title || '', description: body || '' } as Parameters<typeof isSpam>[0]) && SOLICITS.test(text);
}

/** 저장된 다이제스트·보관본 항목 — 원문 제목이 남아 있으면 그것도, 없으면 AI 요약(영어)으로 판정한다 */
export function isLawFirmAdItem(it: { headline?: string; summaryEN?: string; analysisEN?: string; original?: { headline?: string; body?: string } } | null | undefined): boolean {
    if (!it) return false;
    return isLawFirmAd({ title: it.original?.headline || it.headline, body: it.original?.body })
        || isLawFirmAd({ title: it.headline, body: it.summaryEN });
}
