// 가격 지도 — 종목 화면 맨 위 숫자 칸(맥스페인·감마 플립·VWAP·당일 범위)을 «한 줄 위의 위치»로 묶는다.
// 대표 12/8: «종목 상황도 한눈에 읽히고, 고급 지표로 떠먹여 주는 해석». 숫자는 화면에 이미 보이는 값 그대로,
// 여기서는 배치·색과 «그래서 지금 어디에 있나»만 말한다(예측·매매 권유 없음).
// 구형 iOS 웹뷰(15.0~15.3: @layer 무시, 16.4 미만: 정규식 lookbehind 불가) 대비 인라인 스타일만 쓴다.
//
// 12/8 관문(코덱스 9건) 반영:
//   · 거리는 위 칸과 같은 함수·같은 기준(감마 플립 = gammaFlipDistancePct, 맥스페인 «괴리» = (현재−MP)/MP, VWAP = vwapDistancePct), 소수 둘째 자리.
//   · 감마 구간의 성격(완충/증폭)은 «플립의 어느 쪽인가»가 아니라 순 GEX 부호로 판정한다 — 누적 GEX 가 위로 갈수록 음으로 꺾이는 분포도 있다.
//     순 GEX 를 모르면 구간을 칠하지도, 완충·증폭을 말하지도 않는다.
//   · VWAP 은 «장중 누가 우세했다»를 단정하지 않는다(가격·VWAP 만으로는 판별 불가). 정규장이 아니면 «직전 정규장» VWAP·종가 짝으로 말한다.
//   · 시간외(PRE·POST)에는 정규장 종가 핀 + 시간외 가격 표식을 따로 그리고, 해석은 «정규장 종가 기준»이라고 밝힌다.
//   · 가격 글자는 $1,000 이상도 센트까지, 레벨은 위 칸과 같은 formatLevelPrice.
//   · 같은 가격(±0.05%)은 «위»가 아니라 «걸침/부근». 경계 35% 는 부동소수점 오차 허용. 고·저는 둘 다 있을 때만 축에 넣는다.
//   · 현재가 핀은 속이 빈 고리 — 가까운 지표 선이 가려지지 않는다.

import type { CSSProperties } from 'react';
import { gammaFlipDistancePct } from '@/lib/gammaFlipDistance';
import { formatLevelPrice } from '@/lib/optionLevelGate';
import { vwapDistancePct } from '@/lib/vwap';

type Loc = 'ko' | 'en' | 'ja';

export interface PriceMapProps {
    /** 위 칸들과 같은 «현재가»(정규장 가격 — 시간외에는 정규장 종가) */
    price: number;
    maxPain?: number | null;
    gammaFlip?: number | null;
    vwap?: number | null;
    low?: number | null;
    high?: number | null;
    /** 순 GEX(달러) — 부호로 구간 성격(양 = 딜러 롱 감마·완충, 음 = 숏 감마·증폭). 모르면 null */
    netGex?: number | null;
    /** 'REGULAR' | 'PRE' | 'POST' | 'CLOSED' … */
    session?: string | null;
    /** 시간외 가격(PRE·POST 일 때만 그린다) */
    extPrice?: number | null;
    locale: string;
}

const RED = '#ef4444', GREEN = '#10b981', AMBER = '#f59e0b', VIOLET = '#a78bfa', CYAN = '#22d3ee', SLATE = '#94a3b8';
const AT_PCT = 0.05;      // 이 안이면 «같은 가격»
const NEAR_LIMIT = 0.35;  // 현재가에서 35% 넘게 떨어진 값은 축을 망가뜨린다(벤더 이상값)
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const level = (v: number) => `$${formatLevelPrice(v)}`;
const pct2 = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(2)}%`;

const COPY = {
    ko: {
        title: '가격 지도', sub: '주요 가격대 사이 지금 위치', subClose: '정규장 종가 기준 위치',
        mp: '맥스페인', gf: '감마 플립', amp: '변동 증폭', damp: '변동 완충',
        gfSide: (gf: string, d: string, above: boolean) => `감마 플립 ${gf} ${above ? '위' : '아래'}(${d})`,
        gfAt: (gf: string, d: string) => `감마 플립 ${gf}에 걸침(${d})`,
        long: ' — 순 GEX 플러스(딜러 롱 감마): 헤지가 움직임을 눌러 주는 쪽이라 변동이 잦아들기 쉬운 자리입니다.',
        short: ' — 순 GEX 마이너스(딜러 숏 감마): 헤지가 움직임을 키우는 쪽이라 하루 변동이 커지기 쉬운 자리입니다.',
        atEdge: ' — 딜러 헤지 방향이 바뀌는 경계 바로 위입니다.',
        noRegime: ' — 이 가격을 넘나들면 딜러 헤지 방향이 바뀝니다.',
        mpLine: (mp: string, d: string) => `맥스페인 ${mp} — 옵션 매수자 손실이 가장 커지는 만기 가격 · 현재가 괴리 ${d}.`,
        vwapLine: (v: string, d: string, reg: boolean, at: boolean) => at
            ? `${reg ? '오늘' : '직전 정규장'} 거래량 가중 평균가(VWAP) ${v} 부근(${d}) — ${reg ? '오늘 거래된 물량의 평균 단가와 거의 같은 가격입니다.' : '그날 평균 단가와 거의 같은 가격에 마감했습니다.'}`
            : `${reg ? '오늘' : '직전 정규장'} 거래량 가중 평균가(VWAP) ${v} 대비 ${d} — ${reg ? '오늘 거래된 물량의 평균 단가보다' : '그날 평균 단가보다'} ${d.startsWith('-') ? '아래' : '위'}${reg ? '에서 거래 중입니다.' : '에서 마감했습니다.'}`,
        ext: (lbl: string, p: string, d: string) => `${lbl} ${p}(정규장 종가 대비 ${d}) — 지도의 점선 표식. 위 해석은 정규장 종가 기준입니다.`,
        extCross: (lbl: string, above: boolean) => ` ${lbl} 가격은 감마 플립 ${above ? '위' : '아래'}로 넘어가 있습니다.`,
    },
    en: {
        title: 'Price Map', sub: 'Where price sits between key levels', subClose: 'Position at the regular close',
        mp: 'Max Pain', gf: 'Gamma Flip', amp: 'Amplified', damp: 'Dampened',
        gfSide: (gf: string, d: string, above: boolean) => `${above ? 'Above' : 'Below'} the ${gf} gamma flip (${d})`,
        gfAt: (gf: string, d: string) => `Sitting on the ${gf} gamma flip (${d})`,
        long: ' — net GEX positive (dealers long gamma): hedging leans against moves, so swings tend to shrink here.',
        short: ' — net GEX negative (dealers short gamma): hedging chases moves, so daily swings tend to run larger here.',
        atEdge: ' — right at the line where dealer hedging switches direction.',
        noRegime: ' — crossing this price switches the direction of dealer hedging.',
        mpLine: (mp: string, d: string) => `Max pain ${mp} — the expiry price where option buyers lose the most · gap ${d}.`,
        vwapLine: (v: string, d: string, reg: boolean, at: boolean) => at
            ? `${reg ? "At today's" : "At the last session's"} VWAP ${v} (${d}) — ${reg ? 'about the average price paid today.' : 'closed near that day’s average price paid.'}`
            : `${d} vs ${reg ? "today's" : "the last session's"} VWAP ${v} — ${reg ? 'trading' : 'closed'} ${d.startsWith('-') ? 'below' : 'above'} the average price paid ${reg ? 'today' : 'that day'}.`,
        ext: (lbl: string, p: string, d: string) => `${lbl} ${p} (${d} vs regular close) — dashed marker. Readings above use the regular close.`,
        extCross: (lbl: string, above: boolean) => ` The ${lbl} price has crossed ${above ? 'above' : 'below'} the gamma flip.`,
    },
    ja: {
        title: '価格マップ', sub: '主要価格帯の中の現在位置', subClose: '通常取引終値ベースの位置',
        mp: 'マックスペイン', gf: 'ガンマフリップ', amp: '変動増幅', damp: '変動緩衝',
        gfSide: (gf: string, d: string, above: boolean) => `ガンマフリップ ${gf} の${above ? '上' : '下'}（${d}）`,
        gfAt: (gf: string, d: string) => `ガンマフリップ ${gf} 付近（${d}）`,
        long: ' — ネットGEXプラス（ディーラーのロングガンマ）：ヘッジが値動きを抑える側で、振れが小さくなりやすい位置です。',
        short: ' — ネットGEXマイナス（ディーラーのショートガンマ）：ヘッジが値動きを増幅する側で、日中の振れが大きくなりやすい位置です。',
        atEdge: ' — ディーラーのヘッジ方向が切り替わる境目です。',
        noRegime: ' — この価格をまたぐとディーラーのヘッジ方向が切り替わります。',
        mpLine: (mp: string, d: string) => `マックスペイン ${mp} — オプション買い手の損失が最大になる満期価格・現在値の乖離 ${d}。`,
        vwapLine: (v: string, d: string, reg: boolean, at: boolean) => at
            ? `${reg ? '本日' : '直近の通常取引'}の出来高加重平均価格（VWAP）${v} 付近（${d}）— ${reg ? '本日の平均約定単価とほぼ同じ価格です。' : 'その日の平均単価付近で引けました。'}`
            : `${reg ? '本日' : '直近の通常取引'}の出来高加重平均価格（VWAP）${v} 比 ${d} — ${reg ? '本日の平均約定単価より' : 'その日の平均単価より'}${d.startsWith('-') ? '下' : '上'}${reg ? 'で推移しています。' : 'で引けました。'}`,
        ext: (lbl: string, p: string, d: string) => `${lbl} ${p}（通常取引終値比 ${d}）— 点線の目印。上の解釈は通常取引終値ベースです。`,
        extCross: (lbl: string, above: boolean) => ` ${lbl}価格はガンマフリップの${above ? '上' : '下'}に抜けています。`,
    },
};

export function PriceMap({ price, maxPain, gammaFlip, vwap, low, high, netGex, session, extPrice, locale }: PriceMapProps) {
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
    const sess = String(session ?? '').toUpperCase();
    const regular = sess === 'REGULAR' || sess === 'REG' || sess === 'OPEN';
    const extSession = sess === 'PRE' || sess === 'POST';
    const ext = extSession && near(extPrice) && Math.abs((extPrice as number) / price - 1) * 100 >= AT_PCT / 10 ? (extPrice as number) : null;
    const extLabel = sess === 'PRE' ? (loc === 'en' ? 'Pre-market' : loc === 'ja' ? 'プレ' : '프리마켓') : (loc === 'en' ? 'After-hours' : loc === 'ja' ? 'アフター' : '애프터');
    const regime: 'long' | 'short' | null = typeof netGex === 'number' && Number.isFinite(netGex) && netGex !== 0 ? (netGex > 0 ? 'long' : 'short') : null;

    const vals = [price, gf, mp, vw, lo, hi, ext].filter(pos);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const padV = Math.max((maxV - minV) * 0.08, price * 0.004);
    const a = minV - padV, b = maxV + padV;
    const x = (v: number) => ((v - a) / (b - a)) * 100;

    // 감마 구간 색 — 현재가가 있는 쪽 = 순 GEX 성격, 반대쪽 = 반대 성격. 순 GEX 를 모르거나 플립에 걸쳐 있으면 칠하지 않는다.
    const gfD = gf != null ? gammaFlipDistancePct(price, gf) : null;
    const atFlip = gfD != null && Math.abs(gfD) < AT_PCT;
    const priceAbove = gfD != null && gfD > 0;
    const zones = gf != null && regime && !atFlip ? (() => {
        const here = regime === 'long' ? 'damp' : 'amp';
        const there = here === 'damp' ? 'amp' : 'damp';
        return priceAbove ? { left: there, right: here } : { left: here, right: there };
    })() : null;
    const zoneColor = (z: string) => z === 'damp' ? 'rgba(16,185,129,0.22)' : 'rgba(239,68,68,0.28)';
    const zoneText = (z: string) => z === 'damp' ? { c: '#6ee7b7', t: L.damp } : { c: '#fca5a5', t: L.amp };

    const lines: { c: string; text: string }[] = [];
    if (gf != null && gfD != null) {
        const d = pct2(gfD);
        let text = atFlip ? L.gfAt(level(gf), d) : L.gfSide(level(gf), d, priceAbove);
        text += atFlip ? L.atEdge : regime === 'long' ? L.long : regime === 'short' ? L.short : L.noRegime;
        const c = atFlip || !regime ? VIOLET : regime === 'long' ? GREEN : RED;
        if (ext != null && !atFlip) {
            const extAbove = ext > gf;
            if (extAbove !== priceAbove) text += L.extCross(extLabel, extAbove);
        }
        lines.push({ c, text });
    }
    if (mp != null) lines.push({ c: AMBER, text: L.mpLine(level(mp), pct2(((price - mp) / mp) * 100)) });
    if (vw != null) {
        const dv = vwapDistancePct(price, vw);
        if (dv != null) lines.push({ c: CYAN, text: L.vwapLine(money(vw), pct2(dv), regular, Math.abs(dv) < AT_PCT) });
    }
    if (ext != null) lines.push({ c: SLATE, text: L.ext(extLabel, money(ext), pct2(((ext - price) / price) * 100)) });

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
                <span style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8' }}>{regular ? L.sub : L.subClose}</span>
            </div>

            {/* 위: 옵션 가격대 라벨 */}
            <div style={{ position: 'relative', height: stacked ? 30 : 16 }}>
                {tops.map((t, i) => (
                    <span key={t.k} style={{ ...labelBox(x(t.v)), top: stacked && i === 1 ? 0 : stacked ? 15 : 0, fontSize: 10, fontWeight: 800, color: t.c, fontVariantNumeric: 'tabular-nums' }}>
                        {t.label} {level(t.v)}
                    </span>
                ))}
            </div>

            {/* 레일: 감마 구간 색(순 GEX 로 판정), 당일 범위 띠, 현재가 고리, 지표 선(고리 위에 그려 가려지지 않게) */}
            <div style={{ position: 'relative', height: 26 }}>
                <div style={{ position: 'absolute', left: 0, right: 0, top: 10, height: 6, borderRadius: 3, background: 'rgba(148,163,184,0.18)', overflow: 'hidden' }}>
                    {zones && gf != null && <>
                        <div data-zone={zones.left} style={{ position: 'absolute', left: 0, width: `${x(gf)}%`, top: 0, bottom: 0, background: zoneColor(zones.left) }} />
                        <div data-zone={zones.right} style={{ position: 'absolute', left: `${x(gf)}%`, right: 0, top: 0, bottom: 0, background: zoneColor(zones.right) }} />
                    </>}
                    {lo != null && hi != null && (
                        <div style={{ position: 'absolute', left: `${x(lo)}%`, width: `${x(hi) - x(lo)}%`, top: 1, bottom: 1, borderRadius: 2, background: 'rgba(34,211,238,0.55)' }} />
                    )}
                </div>
                {ext != null && <div data-ext="" style={{ position: 'absolute', left: `${x(ext)}%`, top: 4, width: 12, height: 18, marginLeft: -6, borderRadius: 4, border: '2px dashed #cbd5e1', boxSizing: 'border-box' }} />}
                <div data-pin="" style={{ position: 'absolute', left: `${x(price)}%`, top: 4, width: 16, height: 18, marginLeft: -8, borderRadius: 6, border: '3px solid #f8fafc', boxShadow: '0 0 10px rgba(248,250,252,0.6)', boxSizing: 'border-box' }} />
                {tops.map(t => (
                    <div key={t.k} style={{ position: 'absolute', left: `${x(t.v)}%`, top: 2, width: 2, height: 22, marginLeft: -1, borderRadius: 1, background: t.c }} />
                ))}
                {vw != null && <div style={{ position: 'absolute', left: `${x(vw)}%`, top: 6, width: 2, height: 14, marginLeft: -1, background: CYAN, opacity: 0.95 }} />}
            </div>

            {/* 아래: 현재가(시간외면 종가)·VWAP·구간 이름 */}
            <div style={{ position: 'relative', height: 16 }}>
                <span style={{ ...labelBox(x(price)), fontSize: 11, fontWeight: 900, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{money(price)}</span>
            </div>
            {vw != null && Math.abs(x(vw) - x(price)) >= 36 && (
                <div style={{ position: 'relative', height: 14, marginTop: -16 }}>
                    <span style={{ ...labelBox(x(vw)), fontSize: 10, fontWeight: 700, color: CYAN, fontVariantNumeric: 'tabular-nums' }}>VWAP {money(vw)}</span>
                </div>
            )}
            {zones && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 9.5, fontWeight: 800 }}>
                    <span style={{ color: zoneText(zones.left).c }}>◀ {zoneText(zones.left).t}</span>
                    <span style={{ color: zoneText(zones.right).c }}>{zoneText(zones.right).t} ▶</span>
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
