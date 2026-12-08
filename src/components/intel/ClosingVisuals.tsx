import type { ReactNode } from 'react';

// 장마감 리포트 그래픽 조각(대표 12/6·12/8 «텍스트만 가득 → 색·그래픽으로 한눈에»).
// 숫자·문장은 저장된 리포트 값 그대로 쓰고, 여기서는 배치와 색만 정한다.

type Loc = 'ko' | 'en' | 'ja';
type Indicator = { key: string; value: number; changePct: number; symbol?: string; basis?: string };

const RISK_UP = new Set(['VIX', 'VIX3M']);   // 오르면 위험이 커지는 지표 — 상승을 붉게
const INDEX_ROWS = new Set(['S&P 500', 'S&P500', 'NASDAQ', 'DOW', 'Russell 2K']);

/** 지수 줄을 «정규장 현물 마감»으로 그려도 되나 — 선물 기호(ES=F 등)이거나, 서버(crossBriefServe)가
 *  현물 근거 없는 옛 생성기 저장본(10/23 이전: 현물이 없으면 선물을 같은 키에 넣었다)이라 basis:'unverified' 로 표시한 줄은 아니다. */
export function isCashIndexRow(row: { key: string; symbol?: string; basis?: string }): boolean {
    if (!INDEX_ROWS.has(row.key)) return true;
    return !/=F$/i.test(row.symbol ?? '') && row.basis !== 'unverified';
}

/** 오르면 나쁜 지표(VIX)는 상승 = 붉은색. 그 밖은 상승 = 초록. */
export function moveColor(key: string, changePct: number): string {
    if (!Number.isFinite(changePct) || Math.abs(changePct) < 0.005) return '#94a3b8';
    const good = RISK_UP.has(key) ? changePct < 0 : changePct > 0;
    return good ? '#10b981' : '#ef4444';
}

// Russell 2K 줄은 RTY=F 선물 등락이라 현물 막대에 넣지 않는다
const INDEX_KEYS: [string, Record<Loc, string>][] = [
    ['S&P 500', { ko: 'S&P 500', en: 'S&P 500', ja: 'S&P 500' }],
    ['NASDAQ', { ko: '나스닥', en: 'Nasdaq', ja: 'ナスダック' }],
    ['DOW', { ko: '다우', en: 'Dow', ja: 'ダウ' }],
];

/** 지수 등락 막대 — 0 축 가운데, 가장 큰 움직임(최소 ±2%)을 끝으로 */
export function IndexMoveBars({ indicators, locale }: { indicators: Indicator[]; locale: Loc }) {
    const rows = INDEX_KEYS.flatMap(([key, label]) => {
        const m = indicators.find(r => r.key === key || (key === 'S&P 500' && r.key === 'S&P500'));
        if (!m || !Number.isFinite(m.changePct) || !isCashIndexRow(m)) return [];
        return [{ key, label: label[locale], pct: m.changePct }];
    });
    if (rows.length < 2) return null;
    const span = Math.max(2, ...rows.map(r => Math.abs(r.pct)));
    return (
        <div data-close-index-bars="" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
            {rows.map(r => {
                const c = moveColor(r.key, r.pct);
                const w = Math.min(50, (Math.abs(r.pct) / span) * 50);
                return (
                    <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 66, flexShrink: 0, fontSize: 11, fontWeight: 700, color: '#cbd5e1' }}>{r.label}</span>
                        <div style={{ position: 'relative', flex: 1, height: 10, borderRadius: 5, background: 'rgba(255,255,255,0.05)' }}>
                            <div style={{ position: 'absolute', left: '50%', top: -2, bottom: -2, width: 1, background: 'rgba(255,255,255,0.25)' }} />
                            <div style={{
                                position: 'absolute', top: 0, bottom: 0, borderRadius: 5, background: c,
                                left: r.pct < 0 ? `${50 - w}%` : '50%', width: `${w}%`,
                            }} />
                        </div>
                        <span style={{ width: 54, flexShrink: 0, textAlign: 'right', fontSize: 12, fontWeight: 800, color: c, fontVariantNumeric: 'tabular-nums' }}>
                            {r.pct > 0 ? '+' : ''}{r.pct.toFixed(2)}%
                        </span>
                    </div>
                );
            })}
        </div>
    );
}

/** VIX 기간 구조 — 비율이 1.0(경계선)보다 낮으면 평상시, 넘으면 단기 공포가 더 큼 */
export function VixRatioGauge({ term, locale }: { term: { vix: number; vix3m: number; ratio: number; state: string }; locale: Loc }) {
    if (!Number.isFinite(term.ratio)) return null;
    const lo = 0.8, hi = 1.2;
    const pos = Math.max(0, Math.min(1, (term.ratio - lo) / (hi - lo))) * 100;
    const edge = ((1 - lo) / (hi - lo)) * 100;
    // 생성기가 원값(VIX > VIX3M)으로 정한 상태를 그대로 따른다 — 반올림한 비율로 다시 판정하면 같은 화면의 기간구조 타일과 갈린다
    const back = term.state === 'BACKWARDATION' || (term.state !== 'CONTANGO' && term.ratio > 1);
    const c = back ? '#ef4444' : term.ratio >= 0.95 ? '#f59e0b' : '#10b981';   // CONTANGO 라도 0.95 이상은 경계 접근(주황)
    const L = {
        ko: { title: 'VIX 단기/3개월 비율', calm: '평상시', fear: '단기 공포', line: '1.0 = 경계' },
        en: { title: 'VIX / VIX3M ratio', calm: 'Normal', fear: 'Near-term fear', line: '1.0 = line' },
        ja: { title: 'VIX 短期/3か月 比率', calm: '平常', fear: '短期の恐怖', line: '1.0 = 境界' },
    }[locale];
    return (
        <div data-close-vix-gauge="" style={{ margin: '6px 0 10px', padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#cbd5e1' }}>{L.title}</span>
                <span style={{ fontSize: 14, fontWeight: 900, color: c, fontVariantNumeric: 'tabular-nums' }}>{term.ratio.toFixed(3)}</span>
            </div>
            <div style={{ position: 'relative', height: 8, borderRadius: 4, background: 'linear-gradient(90deg, rgba(16,185,129,0.35), rgba(245,158,11,0.35) 50%, rgba(239,68,68,0.4))' }}>
                <div style={{ position: 'absolute', left: `${edge}%`, top: -3, bottom: -3, width: 1.5, background: 'rgba(255,255,255,0.55)' }} />
                <div style={{ position: 'absolute', left: `calc(${pos}% - 6px)`, top: -3, width: 12, height: 14, borderRadius: 4, background: c, boxShadow: `0 0 6px ${c}` }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, fontWeight: 700, color: '#94a3b8', marginTop: 4 }}>
                <span>{L.calm}</span><span>{L.line}</span><span>{L.fear}</span>
            </div>
        </div>
    );
}

export type CloseEvent = { at?: string; timeEt?: string; event: string; impact?: string; estimate?: number | string | null; previous?: number | string | null; unit?: string | null };

const TZ: Record<Loc, string> = { ko: 'Asia/Seoul', ja: 'Asia/Tokyo', en: 'America/New_York' };

/** 다음 일정 타임라인 — 시각(이용자 시간대) · 중요도 점 · 예상/이전 */
export function EventTimeline({ events, locale }: { events: CloseEvent[]; locale: Loc }) {
    const rows = events.filter(e => e && e.event).slice(0, 5);
    if (!rows.length) return null;
    const L = { ko: ['예상', '이전'], en: ['est.', 'prev.'], ja: ['予想', '前回'] }[locale];
    const when = (e: CloseEvent) => {
        const d = e.at ? new Date(e.at) : null;
        if (!d || Number.isNaN(d.getTime())) return e.timeEt ?? '';
        const s = d.toLocaleString(locale === 'en' ? 'en-US' : locale, { timeZone: TZ[locale], month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
        return locale === 'en' ? `${s} ET` : s;
    };
    // 일정 원자료는 단위(1.3M·1.9%)를 따로 줄 때가 있다 — 단위가 있으면 붙이고, 문자열 값은 그대로 쓴다
    const num = (v: number | string | null | undefined, unit?: string | null) => {
        const u = typeof unit === 'string' ? unit.trim() : '';
        if (typeof v === 'string') {
            const s = v.trim();
            if (!s) return null;
            return u && /^[-+]?\d[\d,]*(?:\.\d+)?$/.test(s) ? s + u : s;   // 숫자만 든 문자열이면 단위를 붙인다
        }
        if (typeof v !== 'number' || !Number.isFinite(v)) return null;
        return v.toLocaleString('en-US', { maximumFractionDigits: 2 }) + u;
    };
    return (
        <div data-close-events="" style={{ display: 'flex', flexDirection: 'column', gap: 0, margin: '6px 0 10px', borderLeft: '2px solid rgba(148,163,184,0.25)', paddingLeft: 12 }}>
            {rows.map((e, i) => {
                const high = e.impact === 'HIGH';
                const est = num(e.estimate, e.unit), prev = num(e.previous, e.unit);
                return (
                    <div key={i} style={{ position: 'relative', padding: '6px 0' }}>
                        <span style={{ position: 'absolute', left: -18, top: 11, width: 10, height: 10, borderRadius: 5, background: high ? '#ef4444' : '#f59e0b', boxShadow: high ? '0 0 6px #ef4444' : 'none' }} />
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px' }}>
                            <span style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>{when(e)}</span>
                            <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{e.event}</span>
                        </div>
                        {(est || prev) && (
                            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 1, fontVariantNumeric: 'tabular-nums' }}>
                                {est && <span>{L[0]} <b style={{ color: '#e2e8f0' }}>{est}</b></span>}
                                {est && prev && <span style={{ margin: '0 6px', opacity: 0.5 }}>·</span>}
                                {prev && <span>{L[1]} {prev}</span>}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

const CLOSERS = '」』）)"\'”’';
const ABBR = /(?:^|\s)(?:Corp|Inc|Co|Ltd|Ltd|vs|etc|Mr|Ms|Dr|St|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$/i;

/** 문단을 문장 단위로 — 소수점(1.02)·약어 안에서는 자르지 않는다. 글자는 하나도 버리지 않는다. */
export function splitSentences(text: string): string[] {
    const t = String(text ?? '').trim();
    if (!t) return [];
    // 구형 iOS 웹뷰(16.4 미만)는 정규식 lookbehind 가 있으면 번들 전체를 못 읽는다 — 손으로 자른다
    const parts: string[] = [];
    let buf = '';
    for (let i = 0; i < t.length; i++) {
        const ch = t[i];
        buf += ch;
        if (ch === '。') {
            let closed = false;
            while (i + 1 < t.length && CLOSERS.includes(t[i + 1])) { buf += t[++i]; closed = true; }   // 「…。」 닫는 따옴표는 같은 문장에
            if (closed && i + 1 < t.length && /[とっ]/.test(t[i + 1])) continue;                    // 「…。」と述べた — 인용 안 마침표만 이어 붙인다
            parts.push(buf); buf = ''; continue;
        }
        if ((ch === '.' && !/(^|[\s.])[A-Z]\.$/.test(buf.slice(-3)) && !ABBR.test(buf)) || ch === '!' || ch === '?') {   // U.S.·Corp. 같은 약어는 자르지 않음
            let j = i + 1;
            while (j < t.length && /\s/.test(t[j])) j++;
            if (j > i + 1 && j < t.length && !/[\d.,)%]/.test(t[j])) { parts.push(buf); buf = ''; i = j - 1; }
        }
    }
    if (buf) parts.push(buf);
    const out = parts.map(s => s.trim()).filter(Boolean);
    return out.length ? out : [t];
}

/** 문장 카드 — 첫 문장은 굵은 핵심, 나머지는 색 점 줄 */
export function SentenceStack({ text, render, accent }: { text: string; render: (s: string) => ReactNode; accent: string }) {
    const parts = splitSentences(text);
    if (parts.length <= 1) return <p style={{ margin: 0, fontSize: 15, lineHeight: 1.75, color: '#e2e8f0' }}>{render(text)}</p>;
    const [lead, ...rest] = parts;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.65, fontWeight: 700, color: '#f8fafc' }}>{render(lead)}</p>
            {rest.map((s, i) => (
                <div key={i} style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
                    <span style={{ flexShrink: 0, width: 6, height: 6, borderRadius: 3, marginTop: 9, background: accent }} />
                    <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.7, color: '#cbd5e1' }}>{render(s)}</p>
                </div>
            ))}
        </div>
    );
}
