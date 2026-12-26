/**
 * 저장된 AI 글의 «Gamma Flip» 숫자를 지금 카드 값에 맞춘다(글을 버리지 않는다).
 * AI 글은 몇 시간 다시 쓰이고 방어 카드는 몇 분마다 새로 계산돼, 같은 화면에서 글은 7,370 · 카드는 7,400 처럼 갈렸다.
 * 숫자가 바뀌어도 문장의 뜻(전환점 아래/위에서 헤지 방향이 바뀐다)은 그대로다. 그래서:
 *   · «Gamma Flip» 바로 앞뒤의 지수 숫자만 바꾼다 — 지지·저항·날짜·퍼센트·다른 수는 건드리지 않는다
 *   · 방향이 «아래=음, 위=양»일 때만(반대 방향·방향 모름이면 문장 뜻까지 바뀔 수 있어 손대지 않는다)
 *   · 지금 값에서 15% 넘게 떨어진 숫자는 다른 뜻일 수 있어 둔다
 * 숫자가 이미 같으면 글자 하나 바뀌지 않는다.
 */
const NUM = String.raw`\d{1,2},\d{3}|\d{4,5}`;
const FLIP = String.raw`(?:gamma[ -]?flip|감마\s*(?:플립|전환점?)|ガンマ・?\s*(?:フリップ|転換点?))`;
const JOIN = String.raw`(?:\s*(?:\((?:SPY|S&P 500)[^)]*\)|at|of|level|point|near|around|is|=|:|은|는|이|가|지점|수준|が|は|の|水準))*\s*`;
const BEFORE = new RegExp(String.raw`(?<![\d.,/-])(${NUM})(?=\s*(?:의|の|S&P 500)?\s*${FLIP})`, 'gi');
const AFTER = new RegExp(String.raw`(${FLIP}${JOIN})(${NUM})(?![\d%/]|[.,]\d|\s*%)`, 'gi');

export function alignGammaFlipText(text: string, flip: number | null | undefined, direction: string | null | undefined): string {
    if (!text || typeof flip !== 'number' || !Number.isFinite(flip) || flip <= 0 || direction !== 'NEG_TO_POS') return text;
    const fix = (raw: string): string => {
        const n = Number(raw.replace(',', ''));
        if (n === flip || Math.abs(n / flip - 1) > 0.15) return raw;
        return raw.includes(',') ? flip.toLocaleString('en-US') : String(flip);
    };
    return text.replace(BEFORE, m => fix(m)).replace(AFTER, (_m, head: string, n: string) => head + fix(n));
}

/** 판정의 감마 해석·Tactical 두 칸만. 바뀐 것이 없으면 같은 객체를 돌려준다. */
export function alignVerdictFlip<V extends { gammaInsight?: unknown; realityInsight?: unknown }>(
    verdict: V, shield: { gammaFlipPoint?: number | null; flipDirection?: string | null } | null | undefined,
): V {
    let out = verdict;
    for (const field of ['gammaInsight', 'realityInsight'] as const) {
        const text = verdict?.[field];
        if (typeof text !== 'string') continue;
        const next = alignGammaFlipText(text, shield?.gammaFlipPoint, shield?.flipDirection);
        if (next !== text) out = { ...out, [field]: next };
    }
    return out;
}
