// 가격 지도 — 종목 화면 맨 위 숫자 칸(맥스페인·감마 플립·VWAP·당일 범위)을 «한 줄 위의 위치»로 묶는다.
// 대표 12/8: «종목 상황도 한눈에 읽히고, 고급 지표로 떠먹여 주는 해석». 숫자는 화면에 이미 보이는 값 그대로,
// 여기서는 배치·색과 «그래서 지금 어디에 있나»만 말한다(예측·매매 권유 없음).
// 구형 iOS 웹뷰(15.0~15.3: @layer 무시, 16.4 미만: 정규식 lookbehind 불가) 대비 인라인 스타일만 쓴다.
//
// 12/8 관문 반영(1차 9건 · 2차 9건):
//   · 거리는 위 칸과 같은 함수·같은 기준(감마 플립 = gammaFlipDistancePct, 맥스페인 «괴리» = (현재−MP)/MP, VWAP = vwapDistancePct), 소수 둘째 자리.
//   · 플립 양쪽의 성격(완충/증폭)은 이 지도에서 말하지 않는다 — 계약 전체 순 GEX 는 현재가 쪽 구간의 근거가 못 되고,
//     그 해석(변동 흡수·확대)은 Flow 의 잠금 안 PRO 내용이다. 여기서는 «플립을 넘나들면 헤지 방향이 바뀐다»는 사실만.
//   · VWAP 은 «장중 누가 우세했다»도, «오늘/어제»도 단정하지 않는다(개장 직후엔 직전장 VWAP 이 올 수 있다) — 평균 체결 단가 대비 위치만.
//   · 시간외 가격 표식은 그리지 않는다(이월가·종가 결측 경로에서 새 체결처럼 보였다). 핀은 위 칸들과 같은 현재가.
//   · 가격 글자는 $1,000 이상도 센트까지, 레벨은 위 칸과 같은 formatLevelPrice.
//   · 같은 가격(±0.05%)은 «위»가 아니라 «걸침/부근». 경계 35% 는 부동소수점 오차 허용. 고·저는 둘 다 있을 때만 축에 넣는다.
//   · 현재가 핀은 속이 빈 고리 — 가까운 지표 선이 가려지지 않는다.

import type { CSSProperties } from 'react';
import { maxPainGapPct } from '@/lib/app/maxPainGap';
import { signedPercent } from '@/lib/app/displayNumbers';
import { gammaFlipDistancePct } from '@/lib/gammaFlipDistance';
import { formatLevelPrice } from '@/lib/optionLevelGate';
import { vwapDistancePct } from '@/lib/vwap';

type Loc = 'ko' | 'en' | 'ja';

export interface PriceMapProps {
    /** 위 칸들(맥스페인 괴리·감마 플립 상회/하회)과 같은 «현재가» */
    price: number;
    maxPain?: number | null;
    gammaFlip?: number | null;
    vwap?: number | null;
    low?: number | null;
    high?: number | null;
    locale: string;
}

const AMBER = '#f59e0b', VIOLET = '#a78bfa', CYAN = '#22d3ee';
const AT_PCT = 0.05;      // 이 안이면 «같은 가격»
const NEAR_LIMIT = 0.35;  // 현재가에서 35% 넘게 떨어진 값은 축을 망가뜨린다(벤더 이상값)
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const level = (v: number) => `$${formatLevelPrice(v)}`;
const pct2 = (v: number) => signedPercent(v, 2);

const COPY = {
    ko: {
        title: '가격 지도', sub: '주요 가격대 사이 지금 위치', mp: '맥스페인', gf: '감마 플립',
        gfSide: (gf: string, d: string, above: boolean) => `감마 플립 ${gf} ${above ? '위' : '아래'}(${d}) — 이 가격을 넘나들면 딜러 헤지 방향이 바뀝니다.`,
        gfAt: (gf: string, d: string) => `감마 플립 ${gf}에 걸침(${d}) — 딜러 헤지 방향이 바뀌는 경계 바로 위입니다.`,
        mpLine: (mp: string, d: string) => `맥스페인 ${mp} — 옵션 매수자 손실이 가장 커지는 만기 가격 · 현재가 괴리 ${d}.`,
        vwapLine: (v: string, d: string, at: boolean, up: boolean) => at
            ? `거래량 가중 평균가(VWAP) ${v} 부근(${d}) — 평균 체결 단가와 거의 같은 가격입니다.`
            : `거래량 가중 평균가(VWAP) ${v} 대비 ${d} — 평균 체결 단가보다 ${up ? '위' : '아래'}입니다.`,
    },
    en: {
        title: 'Price Map', sub: 'Where price sits between key levels', mp: 'Max Pain', gf: 'Gamma Flip',
        gfSide: (gf: string, d: string, above: boolean) => `${above ? 'Above' : 'Below'} the ${gf} gamma flip (${d}) — crossing it switches the direction of dealer hedging.`,
        gfAt: (gf: string, d: string) => `Sitting on the ${gf} gamma flip (${d}) — right at the line where dealer hedging switches direction.`,
        mpLine: (mp: string, d: string) => `Max pain ${mp} — the expiry price where option buyers lose the most · gap ${d}.`,
        vwapLine: (v: string, d: string, at: boolean, up: boolean) => at
            ? `At the VWAP ${v} (${d}) — about the average price paid.`
            : `${d} vs the VWAP ${v} — ${up ? 'above' : 'below'} the average price paid.`,
    },
    ja: {
        title: '価格マップ', sub: '主要価格帯の中の現在位置', mp: 'マックスペイン', gf: 'ガンマフリップ',
        gfSide: (gf: string, d: string, above: boolean) => `ガンマフリップ ${gf} の${above ? '上' : '下'}（${d}）— この価格をまたぐとディーラーのヘッジ方向が切り替わります。`,
        gfAt: (gf: string, d: string) => `ガンマフリップ ${gf} 付近（${d}）— ディーラーのヘッジ方向が切り替わる境目です。`,
        mpLine: (mp: string, d: string) => `マックスペイン ${mp} — オプション買い手の損失が最大になる満期価格・現在値の乖離 ${d}。`,
        vwapLine: (v: string, d: string, at: boolean, up: boolean) => at
            ? `出来高加重平均価格（VWAP）${v} 付近（${d}）— 平均約定単価とほぼ同じ価格です。`
            : `出来高加重平均価格（VWAP）${v} 比 ${d} — 平均約定単価より${up ? '上' : '下'}です。`,
    },
};

export function PriceMap({ price, maxPain, gammaFlip, vwap, low, high, locale }: PriceMapProps) {
    if (!pos(price)) return null;
    const loc: Loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    const L = COPY[loc];
    const near = (v: unknown): v is number => pos(v) && Math.abs(v / price - 1) <= NEAR_LIMIT + 1e-9;
    const gf = near(gammaFlip) ? gammaFlip : null;
    const mp = near(maxPain) ? maxPain : null;
    if (gf == null && mp == null) return null;   // 옵션 가격대가 없으면 «지도»가 아니다
    const vw = near(vwap) ? vwap : null;
    const bothRange = near(low) && near(high) && (high as number) > (low as number);
    const lo = bothRange ? (low as number) : null;
    const hi = bothRange ? (high as number) : null;

    const vals = [price, gf, mp, vw, lo, hi].filter(pos);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const padV = Math.max((maxV - minV) * 0.08, price * 0.004);
    const a = minV - padV, b = maxV + padV;
    const x = (v: number) => ((v - a) / (b - a)) * 100;

    const lines: { c: string; text: string }[] = [];
    if (gf != null) {
        const gfD = gammaFlipDistancePct(price, gf);
        if (gfD != null) {
            const d = pct2(gfD);
            lines.push({ c: VIOLET, text: Math.abs(gfD) < AT_PCT ? L.gfAt(level(gf), d) : L.gfSide(level(gf), d, gfD > 0) });
        }
    }
    if (mp != null) lines.push({ c: AMBER, text: L.mpLine(level(mp), pct2(maxPainGapPct(price, mp) ?? 0)) });
    if (vw != null) {
        const dv = vwapDistancePct(price, vw);
        if (dv != null) lines.push({ c: CYAN, text: L.vwapLine(money(vw), pct2(dv), Math.abs(dv) < AT_PCT, dv > 0) });
    }

    const tops = [gf != null ? { k: 'gf', v: gf, label: L.gf, c: VIOLET } : null, mp != null ? { k: 'mp', v: mp, label: L.mp, c: AMBER } : null]
        .filter((t): t is { k: string; v: number; label: string; c: string } => !!t)
        .sort((p, q) => p.v - q.v);
    const stacked = tops.length === 2;   // 두 라벨은 폭이 넓어(약 35%) 가까우면 겹친다 — 항상 두 줄로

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
                        {t.label} {level(t.v)}
                    </span>
                ))}
            </div>

            {/* 레일: 당일 범위 띠, 현재가 고리, 지표 선(고리 위에 그려 가려지지 않게) */}
            <div style={{ position: 'relative', height: 26 }}>
                <div style={{ position: 'absolute', left: 0, right: 0, top: 10, height: 6, borderRadius: 3, background: 'rgba(148,163,184,0.18)', overflow: 'hidden' }}>
                    {lo != null && hi != null && (
                        <div style={{ position: 'absolute', left: `${x(lo)}%`, width: `${x(hi) - x(lo)}%`, top: 1, bottom: 1, borderRadius: 2, background: 'rgba(34,211,238,0.55)' }} />
                    )}
                </div>
                <div data-pin="" style={{ position: 'absolute', left: `${x(price)}%`, top: 4, width: 16, height: 18, marginLeft: -8, borderRadius: 6, border: '3px solid #f8fafc', boxShadow: '0 0 10px rgba(248,250,252,0.6)', boxSizing: 'border-box' }} />
                {tops.map(t => (
                    <div key={t.k} style={{ position: 'absolute', left: `${x(t.v)}%`, top: 2, width: 2, height: 22, marginLeft: -1, borderRadius: 1, background: t.c }} />
                ))}
                {vw != null && <div style={{ position: 'absolute', left: `${x(vw)}%`, top: 6, width: 2, height: 14, marginLeft: -1, background: CYAN, opacity: 0.95 }} />}
            </div>

            {/* 아래: 현재가·VWAP */}
            <div style={{ position: 'relative', height: 16 }}>
                <span style={{ ...labelBox(x(price)), fontSize: 11, fontWeight: 900, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{money(price)}</span>
            </div>
            {vw != null && Math.abs(x(vw) - x(price)) >= 36 && (
                <div style={{ position: 'relative', height: 14, marginTop: -16 }}>
                    <span style={{ ...labelBox(x(vw)), fontSize: 10, fontWeight: 700, color: CYAN, fontVariantNumeric: 'tabular-nums' }}>VWAP {money(vw)}</span>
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
