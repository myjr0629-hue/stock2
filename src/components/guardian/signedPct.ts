/** 부호 있는 % — 반올림한 «뒤» 부호를 정한다. −0.03 이 «-0.0%», +0.03 이 «+0.0%» 로 보이던 것을 «0.0%» 로. */
export function signedPct(value: number | null | undefined, digits = 1): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const text = Math.abs(value).toFixed(digits);
    if (Number(text) === 0) return `${text}%`;
    return `${value > 0 ? '+' : '-'}${text}%`;
}
