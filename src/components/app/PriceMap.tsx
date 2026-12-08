// 가격 지도 — 종목 화면 맨 위 숫자 칸(맥스페인·감마 플립·VWAP·당일 범위)을 «한 줄 위의 위치»로 묶는다.
// 대표 12/8: «종목 상황도 한눈에 읽히고, 고급 지표로 떠먹여 주는 해석». 숫자는 화면에 이미 보이는 값 그대로,
// 여기서는 배치·색과 «그래서 지금 어디에 있나»만 말한다(예측·매매 권유 없음).
// 구형 iOS 웹뷰(15.0~15.3: @layer 무시, 16.4 미만: 정규식 lookbehind 불가) 대비 인라인 스타일만 쓴다.

import type { CSSProperties } from 'react';

type Loc = 'ko' | 'en' | 'ja';

export interface PriceMapProps {
    price: number;
    maxPain?: number | null;
    gammaFlip?: number | null;
    vwap?: number | null;
    low?: number | null;
    high?: number | null;
    locale: string;
}

const RED = '#ef4444', GREEN = '#10b981', AMBER = '#f59e0b', VIOLET = '#a78bfa', CYAN = '#22d3ee';
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const money = (v: number) => `$${v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v.toFixed(2)}`;
const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;

const COPY = {
    ko: {
        title: '가격 지도', sub: '주요 가격대 사이 지금 위치',
        mp: '맥스페인', gf: '감마 플립', vwap: 'VWAP', amp: '변동 증폭 구간', damp: '변동 완충 구간',
        gfBelow: (gf: string, d: string) => `감마 플립 ${gf} 아래(${d}) — 딜러 헤지가 움직임을 키우는 구간이라 하루 변동이 커지기 쉽습니다.`,
        gfAbove: (gf: string, d: string) => `감마 플립 ${gf} 위(${d}) — 딜러 헤지가 움직임을 눌러 주는 구간이라 변동이 잦아들기 쉽습니다.`,
        mpLine: (mp: string, d: string) => `맥스페인 ${mp} — 옵션 매수자 손실이 가장 커지는 만기 가격, 현재가 대비 ${d}.`,
        vwapAbove: (v: string, d: string) => `오늘 평균 체결가(VWAP) ${v}보다 ${d} 높게 거래 — 장중 매수 쪽이 우세했습니다.`,
        vwapBelow: (v: string, d: string) => `오늘 평균 체결가(VWAP) ${v}보다 ${d} 낮게 거래 — 장중 매도 쪽이 우세했습니다.`,
    },
    en: {
        title: 'Price Map', sub: 'Where price sits between key levels',
        mp: 'Max Pain', gf: 'Gamma Flip', vwap: 'VWAP', amp: 'Amplified zone', damp: 'Dampened zone',
        gfBelow: (gf: string, d: string) => `Below the ${gf} gamma flip (${d}) — dealer hedging tends to amplify moves, so daily swings run larger.`,
        gfAbove: (gf: string, d: string) => `Above the ${gf} gamma flip (${d}) — dealer hedging tends to dampen moves, so swings tend to shrink.`,
        mpLine: (mp: string, d: string) => `Max pain ${mp} — the expiry price where option buyers lose the most, ${d} from here.`,
        vwapAbove: (v: string, d: string) => `Trading ${d} above today's VWAP ${v} — buyers had the upper hand intraday.`,
        vwapBelow: (v: string, d: string) => `Trading ${d} below today's VWAP ${v} — sellers had the upper hand intraday.`,
    },
    ja: {
        title: '価格マップ', sub: '主要価格帯の中の現在位置',
        mp: 'マックスペイン', gf: 'ガンマフリップ', vwap: 'VWAP', amp: '変動増幅ゾーン', damp: '変動緩衝ゾーン',
        gfBelow: (gf: string, d: string) => `ガンマフリップ ${gf} の下（${d}）— ディーラーのヘッジが値動きを増幅しやすく、日中の振れが大きくなりがちです。`,
        gfAbove: (gf: string, d: string) => `ガンマフリップ ${gf} の上（${d}）— ディーラーのヘッジが値動きを抑えやすく、振れが小さくなりがちです。`,
        mpLine: (mp: string, d: string) => `マックスペイン ${mp} — オプション買い手の損失が最大になる満期価格、現在値比 ${d}。`,
        vwapAbove: (v: string, d: string) => `本日の平均約定価格（VWAP）${v} を ${d} 上回って推移 — 日中は買いが優勢でした。`,
        vwapBelow: (v: string, d: string) => `本日の平均約定価格（VWAP）${v} を ${d} 下回って推移 — 日中は売りが優勢でした。`,
    },
};

export function PriceMap({ price, maxPain, gammaFlip, vwap, low, high, locale }: PriceMapProps) {
    if (!pos(price)) return null;
    const loc: Loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    const L = COPY[loc];
    // 현재가에서 35% 넘게 떨어진 값은 축을 망가뜨린다(벤더 이상값) — 지도에서 뺀다
    const near = (v: unknown): v is number => pos(v) && Math.abs(v / price - 1) <= 0.35;
    const gf = near(gammaFlip) ? gammaFlip : null;
    const mp = near(maxPain) ? maxPain : null;
    const vw = near(vwap) ? vwap : null;
    const lo = near(low) ? low : null;
    const hi = near(high) && (lo == null || (high as number) > lo) ? high : null;
    if (gf == null && mp == null) return null;   // 옵션 가격대가 없으면 «지도»가 아니다

    const vals = [price, gf, mp, vw, lo, hi].filter(pos);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const padV = Math.max((maxV - minV) * 0.08, price * 0.004);
    const a = minV - padV, b = maxV + padV;
    const x = (v: number) => ((v - a) / (b - a)) * 100;

    // 위쪽 라벨(옵션 가격대) — 서로 가까우면 한 줄 위로 올린다
    const tops = [gf != null ? { k: 'gf', v: gf, label: L.gf, c: VIOLET } : null, mp != null ? { k: 'mp', v: mp, label: L.mp, c: AMBER } : null]
        .filter((t): t is { k: string; v: number; label: string; c: string } => !!t)
        .sort((p, q) => p.v - q.v);
    const stacked = tops.length === 2;   // 두 라벨은 폭이 넓어(약 35%) 가까우면 겹친다 — 항상 두 줄로

    const lines: { c: string; text: string }[] = [];
    if (gf != null) {
        const d = pct((price / gf - 1) * 100);
        lines.push(price < gf ? { c: RED, text: L.gfBelow(money(gf), d) } : { c: GREEN, text: L.gfAbove(money(gf), d) });
    }
    if (mp != null) lines.push({ c: AMBER, text: L.mpLine(money(mp), pct((mp / price - 1) * 100)) });
    if (vw != null) {
        const d = pct(Math.abs(price / vw - 1) * 100).replace('+', '');
        lines.push(price >= vw ? { c: GREEN, text: L.vwapAbove(money(vw), d) } : { c: RED, text: L.vwapBelow(money(vw), d) });
    }

    const labelBox = (left: number): CSSProperties => ({
        position: 'absolute', left: `${Math.max(0, Math.min(100, left))}%`,
        transform: left > 82 ? 'translateX(-100%)' : left < 18 ? 'none' : 'translateX(-50%)', whiteSpace: 'nowrap',
    });

    return (
        <div data-price-map="" style={{ margin: '12px 0 0', padding: '12px 12px 10px', borderRadius: 14, background: 'linear-gradient(180deg, rgba(167,139,250,0.07), rgba(15,23,42,0.35))', border: '1px solid rgba(167,139,250,0.22)' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 900, letterSpacing: '0.02em', color: '#e2e8f0' }}>{L.title}</span>
                <span style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8' }}>{L.sub}</span>
            </div>

            {/* 위: 옵션 가격대 라벨 */}
            <div style={{ position: 'relative', height: stacked ? 30 : 16 }}>
                {tops.map((t, i) => (
                    <span key={t.k} style={{ ...labelBox(x(t.v)), top: stacked && i === 1 ? 0 : stacked ? 15 : 0, fontSize: 10, fontWeight: 800, color: t.c, fontVariantNumeric: 'tabular-nums' }}>
                        {t.label} {money(t.v)}
                    </span>
                ))}
            </div>

            {/* 레일: 감마 플립 기준 좌(증폭)·우(완충) 색, 당일 범위 띠, 현재가 핀 */}
            <div style={{ position: 'relative', height: 26 }}>
                <div style={{ position: 'absolute', left: 0, right: 0, top: 10, height: 6, borderRadius: 3, background: 'rgba(148,163,184,0.18)', overflow: 'hidden' }}>
                    {gf != null && <>
                        <div style={{ position: 'absolute', left: 0, width: `${x(gf)}%`, top: 0, bottom: 0, background: 'rgba(239,68,68,0.28)' }} />
                        <div style={{ position: 'absolute', left: `${x(gf)}%`, right: 0, top: 0, bottom: 0, background: 'rgba(16,185,129,0.22)' }} />
                    </>}
                    {lo != null && hi != null && (
                        <div style={{ position: 'absolute', left: `${x(lo)}%`, width: `${x(hi) - x(lo)}%`, top: 1, bottom: 1, borderRadius: 2, background: 'rgba(34,211,238,0.55)' }} />
                    )}
                </div>
                {tops.map(t => (
                    <div key={t.k} style={{ position: 'absolute', left: `${x(t.v)}%`, top: 4, width: 2, height: 18, marginLeft: -1, borderRadius: 1, background: t.c }} />
                ))}
                {vw != null && <div style={{ position: 'absolute', left: `${x(vw)}%`, top: 7, width: 2, height: 12, marginLeft: -1, background: CYAN, opacity: 0.9 }} />}
                <div style={{ position: 'absolute', left: `${x(price)}%`, top: 3, width: 14, height: 20, marginLeft: -7, borderRadius: 5, background: '#f8fafc', boxShadow: '0 0 10px rgba(248,250,252,0.7)', border: '2px solid #0f172a' }} />
            </div>

            {/* 아래: VWAP·현재가·양 끝 구간 이름 */}
            <div style={{ position: 'relative', height: 16 }}>
                <span style={{ ...labelBox(x(price)), fontSize: 11, fontWeight: 900, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{money(price)}</span>
            </div>
            {vw != null && Math.abs(x(vw) - x(price)) >= 36 && (
                <div style={{ position: 'relative', height: 14, marginTop: -16 }}>
                    <span style={{ ...labelBox(x(vw)), fontSize: 10, fontWeight: 700, color: CYAN, fontVariantNumeric: 'tabular-nums' }}>VWAP {money(vw)}</span>
                </div>
            )}
            {gf != null && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 9.5, fontWeight: 800 }}>
                    <span style={{ color: '#fca5a5' }}>◀ {L.amp}</span>
                    <span style={{ color: '#6ee7b7' }}>{L.damp} ▶</span>
                </div>
            )}

            {/* 해석 — 숫자로 «그래서 지금 무엇을 뜻하나» */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                {lines.map((l, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                        <span style={{ flexShrink: 0, width: 6, height: 6, borderRadius: 3, marginTop: 6, background: l.c, boxShadow: `0 0 6px ${l.c}` }} />
                        <span style={{ fontSize: 12, lineHeight: 1.55, color: '#cbd5e1' }}>{l.text}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
