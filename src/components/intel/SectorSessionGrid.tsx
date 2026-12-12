// ============================================================================
// SectorSessionGrid V2 — 통합 실시간 상황판
// TACTICAL DECK + Flow Dashboard + Daily Briefing 흡수
// ============================================================================
'use client';

import { gammaLabel, totalNetGex } from '@/lib/gammaModel';
import { etDateOf, sessionCloseMinutes } from '@/lib/marketCalendar';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useEffect, useCallback } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { impliedMoveSessionNote } from '@/lib/impliedMove';
import {
    Activity, Radio, RefreshCw, TrendingUp,
    DollarSign, Shield, Target, ChevronRight,
    AlertTriangle, Moon, Sun, Clock, Sparkles
} from 'lucide-react';
import { ProGate } from '@/components/gate/FeatureGate';
import type { SectorConfig } from '@/types/sector';
import type { IntelQuote } from '@/hooks/useIntelSharedData';
import { PriceDisplayCard, tickerDelay } from '@/components/ui/PriceDisplay';
import { formatLevelPrice } from '@/lib/optionLevelGate';

interface SectorSessionGridProps {
    config: SectorConfig;
    quotes: IntelQuote[];
    loading?: boolean;
    refreshing?: boolean;
    /** Tickers to gate behind ProGate blur (e.g., ['TSLA', 'NVDA']) */
    lockedTickers?: string[];
}

// ── Sparkline ──
function MiniSparkline({ data, color }: { data: number[]; color: string }) {
    if (!data || data.length < 2) return null;
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const h = 24;
    const points = data.map((v, i) => {
        const x = (i / (data.length - 1)) * 100;
        const y = h - ((v - min) / range) * h;
        return `${x},${y}`;
    }).join(' ');

    return (
        <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="w-full h-6">
            <polyline points={points} fill="none" stroke={color}
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <defs>
                <linearGradient id={`sg-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity="0.3" />
                    <stop offset="100%" stopColor={color} stopOpacity="0" />
                </linearGradient>
            </defs>
            <polygon points={`0,${h} ${points} 100,${h}`} fill={`url(#sg-${color.replace('#', '')})`} />
        </svg>
    );
}

// ── Price Position Bar (from TACTICAL DECK) ──
function PricePositionBar({ price, maxPain, putFloor, callWall }: {
    price: number; maxPain: number; putFloor: number; callWall: number;
}) {
    if (!maxPain || !price) return null;
    const low = putFloor || maxPain * 0.95;
    const high = callWall || maxPain * 1.05;
    const range = high - low || 1;
    const pricePos = Math.max(0, Math.min(100, ((price - low) / range) * 100));
    const painPos = Math.max(0, Math.min(100, ((maxPain - low) / range) * 100));

    return (
        <div className="relative w-full h-3 rounded-full" style={{ isolation: 'isolate' }}>
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 bg-white/[0.15] rounded-full overflow-hidden">
                <div className="absolute left-0 top-0 h-full bg-rose-500/15 rounded-l-full"
                    style={{ width: `${Math.max(0, painPos - 5)}%` }} />
                <div className="absolute right-0 top-0 h-full bg-emerald-500/15 rounded-r-full"
                    style={{ width: `${Math.max(0, 100 - painPos - 5)}%` }} />
                <div className="absolute top-0 w-0.5 h-full bg-amber-400/60"
                    style={{ left: `${painPos}%` }} />
            </div>
            <div className="absolute w-2.5 h-2.5 rounded-full border-2 border-white shadow-lg shadow-white/30 z-10"
                style={{
                    left: `${pricePos}%`, top: '50%',
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: pricePos > painPos ? '#10b981' : '#f43f5e'
                }} />
        </div>
    );
}

// ── Flow indicator (thin bar from Flow Dashboard) ──
function FlowBar({ pcr, changePct, ss }: { pcr: number; changePct: number; ss: any }) {
    const flowScore = (1 - Math.min(pcr || 1, 2)) + (changePct / 5);
    const isCall = flowScore > 0.2;
    const isPut = flowScore < -0.2;
    const barColor = isCall ? '#10b981' : isPut ? '#f43f5e' : '#475569';
    const width = Math.max(10, Math.min(100, Math.abs(flowScore) * 60 + 10));
    const label = isCall ? ss('callInflow') : isPut ? ss('putDominant') : ss('searchingDirection');

    return (
        <div className="flex items-center gap-2">
            <span className={`text-xs font-semibold w-12 font-jakarta ${isCall ? 'text-emerald-400' : isPut ? 'text-rose-400' : 'text-slate-300'}`}>
                {label}
            </span>
            <div className="flex-1 h-1.5 bg-white/[0.15] rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${width}%`, backgroundColor: barColor, boxShadow: `0 0 6px ${barColor}40` }} />
            </div>
        </div>
    );
}

// ════════════════════════════════════════════════════════════════════════════
// Conclusion Rule Engine — 구조 판정 → 근거 압축 → 전환 조건
// 8 categories (C1~C8) + fallback, priority-ordered
// ════════════════════════════════════════════════════════════════════════════
type ConclusionCode = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8' | 'CF';

interface AnalysisContext {
    gammaRegime: string;
    pcr: number;
    squeeze: number;
    npM: number;                   // net premium in millions
    npDir: 'call' | 'put' | 'flat';
    whaleIdx: number;
    darkPool: number;
    ivSkew: number;
    price: number;
    maxPain: number;
    callWall: number;
    putFloor: number;
    distToCall: number;
    distToPut: number;
    maxPainDist: number;           // % distance from MP (positive = above)
    pricePctInTunnel: number;
    histType: 'toShort' | 'toLong' | 'none';
}

function deriveContext(q: IntelQuote): AnalysisContext {
    const { price, maxPain, callWall, putFloor, pcr } = q;
    const np = q.netPremium || 0;
    const npM = np / 1e6;
    const range = (callWall > 0 && putFloor > 0) ? callWall - putFloor : 1;
    return {
        gammaRegime: gammaLabel(q.gex),
        pcr: pcr || 1,
        squeeze: (q as any).squeezeScore || 0,
        npM,
        npDir: Math.abs(npM) < 1 ? 'flat' : npM > 0 ? 'call' : 'put',
        whaleIdx: (q as any).whaleIndex || 0,
        darkPool: (q as any).darkPoolPct || 0,
        ivSkew: q.ivSkew || 0,
        price: price || 0,
        maxPain: maxPain || 0,
        callWall: callWall || 0,
        putFloor: putFloor || 0,
        distToCall: (callWall > 0 && price > 0) ? ((callWall - price) / price * 100) : 999,
        distToPut: (putFloor > 0 && price > 0) ? ((price - putFloor) / price * 100) : 999,
        // [2026-09-29] 맥스페인이 없으면 거리도 «없음»(NaN) — 0 으로 두면 «맥스페인 근처»(C3)로 분류돼 «Max Pain ($0)» 이라고 썼다
        maxPainDist: maxPain > 0 ? ((price - maxPain) / maxPain * 100) : NaN,
        pricePctInTunnel: range > 0 ? ((price - putFloor) / range * 100) : 50,
        histType: 'none',
    };
}

function resolveConclusion(ctx: AnalysisContext): ConclusionCode {
    const isSG = ctx.gammaRegime === 'SHORT';
    const isLG = ctx.gammaRegime === 'LONG';
    const nearCW = ctx.distToCall < 2;
    const nearPF = ctx.distToPut < 2;
    const aboveMP = ctx.maxPainDist > 2.5;
    const belowMP = ctx.maxPainDist < -2.5;
    const nearMP = Math.abs(ctx.maxPainDist) < 1;
    const strongPut = ctx.npDir === 'put' && Math.abs(ctx.npM) >= 3;
    const strongCall = ctx.npDir === 'call' && Math.abs(ctx.npM) >= 3;
    const heavyInst = ctx.whaleIdx >= 70;
    const stealth = ctx.whaleIdx >= 40 && ctx.darkPool >= 40;
    const highSkew = ctx.ivSkew > 2.5;
    const coiling = ctx.squeeze >= 50 || ctx.distToCall < 1.5 || ctx.distToPut < 1.5;

    // R1 — 레짐 전환 감시 (C8)
    if (ctx.histType !== 'none') return 'C8';

    // R2 — 하방 압력 우세 (C2)
    if ((isSG && ctx.pcr > 1.2 && nearPF) ||
        (isSG && strongPut && aboveMP) ||
        (isSG && strongPut && highSkew)) return 'C2';

    // R3 — 상방 반응 우호 (C1)
    if ((isSG && ctx.pcr < 0.8 && ctx.squeeze >= 50 && nearCW) ||
        (isLG && strongCall && ctx.pcr < 0.9) ||
        (strongCall && heavyInst && nearCW)) return 'C1';

    // R4 — 만기 수렴 압력 (C3)
    if ((nearMP && isLG && ctx.squeeze < 30) ||
        (aboveMP && !strongCall && !nearCW) ||
        (belowMP && !strongPut && !nearPF)) return 'C3';

    // R5 — 지지 흡수 관찰 (C6)
    if ((nearPF && stealth) ||
        (nearPF && isLG && ctx.pcr > 1.0) ||
        (nearPF && heavyInst && ctx.npDir !== 'put')) return 'C6';

    // R6 — 저항 마찰 확대 (C7)
    if ((nearCW && isLG && ctx.pcr >= 0.9) ||
        (nearCW && !strongCall) ||
        (nearCW && ctx.pricePctInTunnel >= 80)) return 'C7';

    // R7 — 변동성 응축 (C4)
    if ((coiling && Math.abs(ctx.maxPainDist) < 3 && !strongCall && !strongPut) ||
        (ctx.squeeze >= 50 && (isSG || isLG)) ||
        (ctx.distToCall < 2.5 && ctx.distToPut < 2.5)) return 'C4';

    // R8 — 지표 상충 (C5)
    if ((!isSG && !isLG) ||
        (strongPut && nearCW) ||
        (strongCall && nearPF) ||
        (heavyInst && ctx.npDir === 'flat' && !coiling)) return 'C5';

    // Fallback
    return 'CF';
}

function buildConclusionText(code: ConclusionCode, ctx: AnalysisContext, ss: any): string {
    const mp = `$${formatLevelPrice(ctx.maxPain)}`;
    const cw = `$${formatLevelPrice(ctx.callWall)}`;
    const pf = `$${formatLevelPrice(ctx.putFloor)}`;
    const npAbs = Math.abs(ctx.npM).toFixed(1);
    const pcr = ctx.pcr.toFixed(2);

    const verdict = ss(`concl${code}`);
    const reason = ss(`concl${code}Reason`, { mp, cw, pf, npAbs, pcr, whale: String(ctx.whaleIdx), dp: ctx.darkPool.toFixed(0), skew: ctx.ivSkew.toFixed(1) });
    const shift = ss(`concl${code}Shift`, { mp, cw, pf });

    return `📋 ${verdict} ${reason} ${shift}`;
}

// ════════════════════════════════════════════════════════════════════════════
// MAIN ANALYSIS GENERATOR — 4-block pipeline
// Priority → Structural → Flow → Conclusion
// ════════════════════════════════════════════════════════════════════════════

function generateAnalysis(q: IntelQuote, ss: any, histType: 'toShort' | 'toLong' | 'none' = 'none'): string {
    const { price, maxPain, callWall, putFloor, gex, pcr, gammaRegime, changePct, session } = q;
    if (!price || price === 0) return ss('dataWaiting');

    const squeeze = (q as any).squeezeScore || 0;
    const np = q.netPremium || 0;
    const npM = np / 1e6;
    const whaleIdx = (q as any).whaleIndex || 0;
    const darkPool = (q as any).darkPoolPct || 0;
    const skew = q.ivSkew || 0;
    const im = q.impliedMovePct || 0;
    const isShortGamma = gammaLabel(gex) === 'SHORT';
    const isLongGamma = gammaLabel(gex) === 'LONG';

    // ── 거리 계산 ──
    const maxPainDist = maxPain > 0 ? ((price - maxPain) / maxPain * 100) : 0;
    const toCallWall = (callWall > 0 && price > 0) ? ((callWall - price) / price * 100) : 999;
    const toPutFloor = (putFloor > 0 && price > 0) ? ((price - putFloor) / price * 100) : 999;

    // ════════════════════════════════════════════════
    // BLOCK 1 — PRIORITY SIGNAL (headline)
    // ════════════════════════════════════════════════
    let prioritySignal = '';
    const gammaCtxCW = isShortGamma ? ss('shortGammaCallSqueeze') : isLongGamma ? ss('longGammaCallStable') : '—';
    const gammaCtxPF = isShortGamma ? ss('shortGammaPutRisk') : isLongGamma ? ss('longGammaPutHedge') : '—';

    if (isShortGamma && pcr < 0.7 && squeeze >= 60 && callWall > 0) {   // 콜월이 없으면 «돌파 목표 $X» 문구를 고르지 않는다
        prioritySignal = ss('synthSqueezeImminent', { pcr: pcr.toFixed(2), squeeze: Math.round(squeeze).toString(), cw: `$${formatLevelPrice(callWall)}` });
    } else if (isShortGamma && pcr > 1.3 && toPutFloor < 2) {
        prioritySignal = ss('synthCrashRisk', { pcr: pcr.toFixed(2), pf: `$${formatLevelPrice(putFloor)}`, dist: toPutFloor.toFixed(1) });
    } else if (toCallWall < 1.5 && toCallWall > 0) {
        prioritySignal = ss('synthCallWallBreak', { cw: `$${formatLevelPrice(callWall)}`, dist: toCallWall.toFixed(1), gammaContext: gammaCtxCW });
    } else if (toPutFloor < 1.5 && toPutFloor > 0) {
        prioritySignal = ss('synthPutFloorBreak', { pf: `$${formatLevelPrice(putFloor)}`, dist: toPutFloor.toFixed(1), gammaContext: gammaCtxPF });
    } else if (skew > 3 && Math.abs(changePct) < 1) {
        prioritySignal = ss('synthStealthHedge', { changePct: `${changePct > 0 ? '+' : ''}${changePct.toFixed(1)}`, skew: skew.toFixed(1) });
    } else if (squeeze >= 70) {
        prioritySignal = ss('synthSqueezeExtreme', { val: Math.round(squeeze).toString(), gammaContext: gammaCtxPF });
    }

    // PRE/POST session — short prefix when applicable
    let sessionPrefix = '';
    const sess = session || 'reg';
    if ((sess === 'pre' || sess === 'PRE') && q.extendedPrice > 0) {
        const preVsMP = maxPain > 0 ? Math.abs((q.extendedPrice - maxPain) / maxPain * 100) : 999;
        sessionPrefix = preVsMP < 1
            ? ss('synthPreMaxPainPin', { price: `$${q.extendedPrice.toFixed(2)}` })
            : ss('synthPreMarket', { price: `$${q.extendedPrice.toFixed(2)}`, changePct: `${q.extendedChangePct >= 0 ? '+' : ''}${q.extendedChangePct.toFixed(2)}` });
    } else if ((sess === 'post' || sess === 'POST') && q.extendedPrice > 0) {
        sessionPrefix = ss('synthPostMarket', { price: `$${q.extendedPrice.toFixed(2)}`, changePct: `${q.extendedChangePct >= 0 ? '+' : ''}${q.extendedChangePct.toFixed(2)}` });
    }

    // ════════════════════════════════════════════════
    // BLOCK 2 — STRUCTURAL CONTEXT
    // ════════════════════════════════════════════════
    let structural = '';
    if (maxPain > 0 && callWall > 0 && putFloor > 0) {
        const range = callWall - putFloor;
        const pricePct = range > 0 ? ((price - putFloor) / range * 100) : 50;
        const cwStr = `$${formatLevelPrice(callWall)}`;
        const pfStr = `$${formatLevelPrice(putFloor)}`;
        const mpStr = `$${formatLevelPrice(maxPain)}`;

        if (Math.abs(maxPainDist) < 1) {
            structural = ss('synthMaxPainPin', { mp: mpStr });
        } else if (maxPainDist > 2.5) {
            structural = ss('synthAboveMaxPain', { mp: mpStr, dist: maxPainDist.toFixed(1) });
        } else if (maxPainDist < -2.5) {
            structural = ss('synthBelowMaxPain', { mp: mpStr, dist: maxPainDist.toFixed(1) });
        }

        if (pricePct >= 80) {
            structural += ' ' + ss('structTunnelUpper', { cw: cwStr });
        } else if (pricePct <= 20) {
            structural += ' ' + ss('structTunnelLower', { pf: pfStr });
        } else {
            structural += ' ' + (toCallWall < toPutFloor
                ? ss('structResistCloser', { cw: cwStr, pf: pfStr })
                : ss('structSupportMid', { pf: pfStr, cw: cwStr }));
        }
    }

    // ════════════════════════════════════════════════
    // BLOCK 3 — FLOW CONTEXT
    // ════════════════════════════════════════════════
    const flowParts: string[] = [];
    let usedNetPremSignal = false; // dedup tracker

    if (isShortGamma && pcr < 0.7) {
        flowParts.push(ss('shortGammaCallSqueeze'));
    } else if (isShortGamma && pcr > 1.2) {
        flowParts.push(ss('shortGammaPutRisk'));
    } else if (isLongGamma && pcr < 0.8) {
        flowParts.push(ss('longGammaCallStable'));
    } else if (isLongGamma && pcr > 1.2) {
        flowParts.push(ss('longGammaPutHedge'));
    }

    if (Math.abs(npM) >= 1) {
        flowParts.push(npM > 0
            ? ss('netPremCallInflow', { val: npM.toFixed(1) })
            : ss('netPremPutInflow', { val: Math.abs(npM).toFixed(1) }));
        usedNetPremSignal = true;
    }

    if (whaleIdx >= 70) {
        flowParts.push(ss('whaleHeavyAnalysis', { idx: String(whaleIdx) }));
    } else if (whaleIdx >= 40 && darkPool >= 40) {
        flowParts.push(ss('whaleDarkPoolCombo', { idx: String(whaleIdx), pct: darkPool.toFixed(0) }));
    } else if (darkPool >= 45) {
        flowParts.push(ss('darkPoolHighAnalysis', { pct: darkPool.toFixed(0) }));
    }

    // ════════════════════════════════════════════════
    // BLOCK 4 — CONCLUSION (replaces old Takeaway)
    // 규칙 엔진 → 구조 판정 · 근거 · 전환 조건
    // ════════════════════════════════════════════════
    const ctx = deriveContext(q);
    ctx.histType = histType;
    const conclusionCode = resolveConclusion(ctx);
    const conclusion = buildConclusionText(conclusionCode, ctx, ss);

    // ════════════════════════════════════════════════
    // ASSEMBLY — 4블록 조합
    // ════════════════════════════════════════════════
    const sections: string[] = [];

    if (sessionPrefix) sections.push(sessionPrefix);
    if (prioritySignal) sections.push(prioritySignal);
    if (structural) sections.push(structural);
    if (flowParts.length > 0) sections.push(flowParts.join(' '));
    sections.push(conclusion);

    return sections.join(' ') || ss('collectingData');
}

function getWhaleLabel(idx: number, ss: any): string {
    if (idx >= 70) return ss('whaleHeavy') || 'WHALE HEAVY';
    if (idx >= 40) return ss('whaleMedium') || 'WHALE ACTIVE';
    return '';
}

function getDarkPoolLabel(pct: number, ss: any): string {
    if (pct >= 50) return ss('darkPoolDominant') || 'DARK POOL DOMINANT';
    if (pct >= 40) return ss('darkPoolHigh') || 'DARK POOL HIGH';
    return '';
}

// ── Format helpers ──
function formatGex(gex: number): string {
    const abs = Math.abs(gex);
    if (abs >= 1e9) return `${(gex / 1e9).toFixed(1)}B`;
    if (abs >= 1e6) return `${(gex / 1e6).toFixed(0)}M`;
    if (abs >= 1e3) return `${(gex / 1e3).toFixed(0)}K`;
    return gex.toFixed(0);
}

function getLogoUrl(ticker: string): string {
    return `https://assets.parqet.com/logos/symbol/${ticker}?format=png`;
}

// ── Analysis Text Highlighter (subtle, Bloomberg-style) ──
function highlightAnalysis(text: string): React.ReactNode[] {
    const pattern = /(\$[\d,.]+[BMK]?|[+-]?\d+\.?\d*%|SHORT Gamma|LONG Gamma)/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIndex) {
            parts.push(text.slice(lastIndex, match.index));
        }
        const word = match[0];
        parts.push(<span key={match.index} className="text-white font-semibold">{word}</span>);
        lastIndex = pattern.lastIndex;
    }

    if (lastIndex < text.length) {
        parts.push(text.slice(lastIndex));
    }

    return parts;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

// Disclaimer text per locale
const DISCLAIMER: Record<string, string> = {
    ko: 'AI 분석 참고자료 • 참고용 데이터입니다',
    en: 'INTELLIGENCE ONLY • FOR INFORMATIONAL PURPOSES ONLY',
    ja: '情報提供のみ • 参考用データです',
};

// ── Market Session Detection (ET timezone) ──
type MarketSession = 'PRE_MARKET' | 'LIVE' | 'POST_MARKET' | 'CLOSED';

interface SessionInfo {
    key: MarketSession;
    label: string;
    color: string;
    icon: typeof Radio;
    pulse: boolean;
}

const SESSION_LABELS: Record<MarketSession, string> = {
    PRE_MARKET: 'PRE-MKT',
    LIVE: 'LIVE',
    POST_MARKET: 'POST-MKT',
    CLOSED: 'CLOSED',
};

function getMarketSession(): MarketSession {
    const now = new Date();
    // Convert to ET
    const etStr = now.toLocaleString('en-US', { timeZone: 'America/New_York' });
    const et = new Date(etStr);
    const day = et.getDay(); // 0=Sun, 6=Sat
    const hours = et.getHours();
    const minutes = et.getMinutes();
    const closeMinutes = sessionCloseMinutes(etDateOf(now.getTime()));
    const time = hours * 60 + minutes; // minutes since midnight

    // Weekend
    if (day === 0 || day === 6) return 'CLOSED';

    // Pre-market: 4:00 - 9:30
    if (time >= 240 && time < 570) return 'PRE_MARKET';
    if (time >= 570 && time < closeMinutes) return 'LIVE';
    if (time >= closeMinutes && time < 1200) return 'POST_MARKET';
    // Closed: 20:00 - 4:00
    return 'CLOSED';
}

function getSessionInfo(session: MarketSession): Omit<SessionInfo, 'label'> {
    switch (session) {
        case 'PRE_MARKET': return { key: session, color: '#f59e0b', icon: Sun, pulse: true };
        case 'LIVE': return { key: session, color: '#34d399', icon: Radio, pulse: true };
        case 'POST_MARKET': return { key: session, color: '#a78bfa', icon: Moon, pulse: false };
        case 'CLOSED': return { key: session, color: '#64748b', icon: Clock, pulse: false };
    }
}

export function SectorSessionGrid({ config, quotes, loading, refreshing, lockedTickers }: SectorSessionGridProps) {
    const ss = useTranslations('sectorSession');
    const gt = useTranslations('gate');
    const router = useRouter();
    const locale = useLocale();
    const accentColor = config.theme.accentHex;

    const sorted = useMemo(() =>
        [...quotes].sort((a, b) => b.changePct - a.changePct),
        [quotes]
    );

    // Market session state — updates every 30s
    const [session, setSession] = useState<MarketSession>(getMarketSession);
    useEffect(() => {
        const id = setInterval(() => setSession(getMarketSession()), 30_000);
        return () => clearInterval(id);
    }, []);
    const sInfo = getSessionInfo(session);

    // Phase B: DynamoDB history context → Conclusion engine modifier
    const [historyTypes, setHistoryTypes] = useState<Record<string, 'toShort' | 'toLong' | 'none'>>({});
    useEffect(() => {
        if (sorted.length === 0) return;
        const tickers = sorted.map(q => q.ticker).join(',');
        const regimes = sorted.map(q => gammaLabel(q.gex)).join(',');
        const controller = new AbortController();
        fetch(`/api/intel/gex-history?tickers=${tickers}&regimes=${regimes}`, { signal: controller.signal })
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (!data) return;
                const types: Record<string, 'toShort' | 'toLong' | 'none'> = {};
                for (const [ticker, ctx] of Object.entries(data) as [string, any][]) {
                    if (ctx.regimeChanged && ctx.prevRegime) {
                        types[ticker] = ctx.prevRegime === 'LONG' ? 'toShort' : 'toLong';
                    }
                }
                setHistoryTypes(types);
            })
            .catch(() => {}); // silent fail — history is supplementary
        return () => controller.abort();
    }, [sorted.map(q => q.ticker + gammaLabel(q.gex)).join(',')]);  // eslint-disable-line react-hooks/exhaustive-deps
    const SessionIcon = sInfo.icon;
    const sessionLabel = SESSION_LABELS[session];

    // ── Perplexity AI Analysis ──
    const [perplexityData, setPerplexityData] = useState<Record<string, { ko: string; en: string; ja: string }>>({}); 
    const [perplexityLoading, setPerplexityLoading] = useState(false);

    useEffect(() => {
        if (sorted.length === 0) return;
        const controller = new AbortController();
        setPerplexityLoading(true);

        const stocksPayload = sorted.map(q => ({
            ticker: q.ticker,
            price: q.price || 0,
            changePct: q.changePct || 0,
            gex: q.gex || 0,
            pcr: q.pcr || 0,
            gammaRegime: gammaLabel(q.gex), gammaFlipLevel: q.gammaFlipLevel, flipDirection: q.flipDirection,
            netPremium: q.netPremium || 0,
            callWall: q.callWall || 0,
            putFloor: q.putFloor || 0,
            maxPain: q.maxPain || 0,
            whaleIndex: (q as any).whaleIndex || 0,
            darkPoolPct: (q as any).darkPoolPct || 0,
            ivSkew: q.ivSkew || 0,
            impliedMovePct: q.impliedMovePct || 0,
            squeezeScore: (q as any).squeezeScore || 0,
            contextScore: q.alphaScore || 0,
        }));

        console.log('[Perplexity] Fetching analysis for', stocksPayload.length, 'stocks');

        fetch('/api/intel/perplexity-analysis', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stocks: stocksPayload }),
            signal: controller.signal,
        })
            .then(r => {
                console.log('[Perplexity] Response status:', r.status);
                return r.ok ? r.json() : null;
            })
            .then(data => {
                if (data?.analyses) {
                    console.log('[Perplexity] Got analyses for', Object.keys(data.analyses).length, 'stocks');
                    setPerplexityData(data.analyses);
                }
            })
            .catch((e) => { if (e?.name !== 'AbortError') console.error('[Perplexity] Fetch error:', e); })
            .finally(() => setPerplexityLoading(false));

        return () => controller.abort();
    }, [sorted.map(q => q.ticker).join(',')]);  // eslint-disable-line react-hooks/exhaustive-deps

    const stats = useMemo(() => {
        if (sorted.length === 0) return null;
        const totalGex = totalNetGex(sorted.map(q => q.gex));
        const avgPcr = sorted.reduce((s, q) => s + (q.pcr || 0), 0) / sorted.length;
        const gammaLong = sorted.filter(q => gammaLabel(q.gex) === 'LONG').length;
        const gammaShort = sorted.filter(q => gammaLabel(q.gex) === 'SHORT').length;
        const callDom = sorted.filter(q => {
            const fs = (1 - Math.min(q.pcr || 1, 2)) + (q.changePct / 5);
            return fs > 0.2;
        }).length;

        // Korean insight
        const gexInsight = !totalGex ? '—' : totalGex > 0
            ? ss('dealerLongGamma')
            : ss('dealerShortGamma');
        const pcrInsight = avgPcr < 0.8
            ? ss('callDomBullish')
            : avgPcr > 1.1
                ? ss('putDomBearish')
                : ss('searchingDirection');

        return { totalGex, avgPcr, gammaLong, gammaShort, callDom, gexInsight, pcrInsight };
    }, [sorted]);

    // ── Sector Summary One-Liner ──
    const sectorSummary = useMemo(() => {
        if (sorted.length === 0) return { text: ss('summNoData'), color: 'var(--app-lbl-anchor)' };
        const up = sorted.filter(q => q.changePct > 0).length;
        const down = sorted.filter(q => q.changePct < 0).length;
        const total = sorted.length;
        const leader = sorted[0]; // highest changePct (sorted desc)
        const laggard = sorted[sorted.length - 1]; // lowest
        const avgChange = (sorted.reduce((s, q) => s + q.changePct, 0) / total);

        if (session === 'CLOSED') {
            const closedColor = avgChange > 0 ? '#34d399' : avgChange < 0 ? '#fb7185' : 'rgb(148,163,184)';
            return {
                text: ss('summClosed', {
                    avg: (avgChange >= 0 ? '+' : '') + avgChange.toFixed(1),
                    leader: leader.ticker,
                    pct: (leader.changePct >= 0 ? '+' : '') + leader.changePct.toFixed(1)
                }),
                color: closedColor
            };
        }

        // Bullish: majority up and leader is positive
        if (up > down && leader.changePct > 0) {
            return {
                text: ss('summBullish', {
                    leader: leader.ticker,
                    pct: leader.changePct.toFixed(1),
                    up: String(up),
                    total: String(total)
                }),
                color: '#34d399'
            };
        }
        // Bearish: majority down
        if (down > up && laggard.changePct < 0) {
            return {
                text: ss('summBearish', {
                    leader: laggard.ticker,
                    pct: laggard.changePct.toFixed(1),
                    down: String(down),
                    total: String(total)
                }),
                color: '#fb7185'
            };
        }
        // Mixed
        return {
            text: ss('summMixed', {
                leader: leader.ticker,
                lpct: '+' + leader.changePct.toFixed(1),
                laggard: laggard.ticker,
                dpct: laggard.changePct.toFixed(1)
            }),
            color: 'rgba(255,255,255,0.6)'
        };
    }, [sorted, session, ss]);

    if (loading) {
        return (
            <div className="w-full bg-white/[0.03] backdrop-blur-xl border border-white/[0.08] rounded-xl p-8 flex items-center justify-center min-h-[300px]">
                <RefreshCw className="w-6 h-6 animate-spin" style={{ color: accentColor }} />
            </div>
        );
    }

    return (
        <div className="w-full bg-white/[0.03] backdrop-blur-xl border border-white/[0.15] rounded-xl p-5 shadow-[0_8px_32px_rgba(0,0,0,0.3)] relative overflow-hidden transition-all duration-500 hover:border-white/[0.22]">
            {/* Ambient glow */}
            <div className="absolute top-0 left-1/4 w-1/2 h-1/2 blur-[100px] rounded-full pointer-events-none mix-blend-screen opacity-20"
                style={{ backgroundColor: accentColor }} />

            {/* ── Header ── */}
            <div className="flex items-center justify-between mb-5 relative z-10">
                <h3 className="text-sm font-bold uppercase tracking-[0.2em] flex items-center gap-2 font-jakarta flex-shrink-0"
                    style={{ color: accentColor }}>
                    <Activity className="w-4 h-4 animate-pulse" style={{ color: accentColor }} />
                    {config.icon} {config.shortName} SESSION GRID
                </h3>
                {/* Sector Status One-Liner (fills gap) */}
                <span className="flex-1 text-center text-[13px] font-medium font-jakarta px-4 truncate hidden md:inline"
                    style={{ color: sectorSummary.color }}>
                    {sectorSummary.text}
                </span>
                <div className="flex items-center gap-3 flex-shrink-0">
                    <span className="text-xs text-white/60 font-medium tracking-wider hidden lg:inline px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.06]">
                        {DISCLAIMER[locale] || DISCLAIMER.en}
                    </span>
                    {refreshing && <RefreshCw className="w-3 h-3 animate-spin" style={{ color: `${accentColor}99` }} />}
                    <span className="text-xs uppercase flex items-center gap-1.5 font-bold tracking-wider px-2.5 py-1 rounded-full backdrop-blur-sm font-jakarta"
                        style={{
                            color: sInfo.color,
                            backgroundColor: `${sInfo.color}15`,
                            borderColor: `${sInfo.color}30`,
                            borderWidth: '1px'
                        }}>
                        <SessionIcon className={`w-3 h-3 ${sInfo.pulse ? 'animate-pulse' : ''}`} style={{ color: sInfo.color }} />
                        {sessionLabel}
                    </span>
                </div>
            </div>

            {/* ── 4-Column Card Grid ── */}
            <div className="grid grid-cols-4 gap-3 mb-4 relative z-10">
                {sorted.map((q, idx) => {
                    const isUp = q.changePct >= 0;
                    const regimeColor = gammaLabel(q.gex) === 'LONG' ? '#06b6d4' :
                        gammaLabel(q.gex) === 'SHORT' ? '#f59e0b' : '#64748b';
                    const regimeLabel = gammaLabel(q.gex) === 'LONG' ? ss('stableFlow') :
                        gammaLabel(q.gex) === 'SHORT' ? ss('volExpansion') : ss('searchingDirection');
                    const sparkColor = isUp ? '#10b981' : '#f43f5e';
                    const histType = historyTypes[q.ticker] || 'none';
                    const analysis = generateAnalysis(q, ss, histType);
                    const isHighGex = Math.abs(q.gex) > 50e6;
                    const isExtremePcr = q.pcr < 0.5 || q.pcr > 1.5;
                    const hasAlert = isHighGex || isExtremePcr;

                    const card = (
                        <div
                            key={q.ticker}
                            onClick={() => router.push(`/ticker?ticker=${q.ticker}`)}
                            className={`
                                relative flex flex-col rounded-xl border transition-all duration-300 overflow-hidden group cursor-pointer
                                bg-white/[0.02] backdrop-blur-md
                                hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(0,0,0,0.4)]
                                ${idx === 0
                                    ? 'border-emerald-500/30 hover:border-emerald-400/50'
                                    : idx === sorted.length - 1
                                        ? 'border-rose-500/30 hover:border-rose-400/50'
                                        : 'border-white/[0.10] hover:border-white/[0.18]'
                                }
                            `}
                        >
                            {/* Glass shine */}
                            <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/15 to-transparent" />

                            {/* ── Card Body ── */}
                            <div className="p-3.5">

                                {/* Row 1: Rank + Logo + Ticker + Alpha + Alert */}
                                <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-2">
                                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded backdrop-blur-sm font-num ${idx === 0
                                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                                            : idx === sorted.length - 1
                                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/20'
                                                : 'bg-white/[0.05] text-white/50 border border-white/[0.08]'
                                            }`}>
                                            {idx + 1}
                                        </span>
                                        <div className="w-7 h-7 rounded-full bg-[#0a0f14] overflow-hidden border border-white/10 flex-shrink-0">
                                            <img src={getLogoUrl(q.ticker)} alt={q.ticker}
                                                className="w-full h-full object-cover"
                                                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                                        </div>
                                        <span className="text-[15px] font-extrabold text-white tracking-tight font-jakarta">{q.ticker}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        {hasAlert && (
                                            <AlertTriangle className="w-3 h-3 text-amber-400 animate-pulse" />
                                        )}
                                        <div className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md border backdrop-blur-md text-xs font-bold font-jakarta ${q.alphaScore >= 75 ? 'bg-amber-500/10 border-amber-500/20 text-amber-300' :
                                            q.alphaScore >= 50 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300' :
                                                'bg-white/[0.03] border-white/[0.06] text-white/40'
                                            }`}>
                                            <span className="opacity-60">Ctx</span>
                                            <span className="text-sm font-bold font-num">{q.alphaScore > 0 ? q.alphaScore.toFixed(1) : '-'}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Row 2: Price */}
                                <div className="mb-2">
                                    <PriceDisplayCard
                                        intradayPrice={q.price}
                                        intradayChangePct={q.changePct}
                                        extendedPrice={q.extendedPrice}
                                        extendedChangePct={q.extendedChangePct}
                                        extendedLabel={q.extendedLabel as 'POST' | 'PRE' | ''}
                                        showArrows={true}
                                        priceFlash={q.priceFlash}
                                        staggerMs={tickerDelay(q.ticker)}
                                    />
                                </div>

                                {/* Row 3: 4-Quad Indicators */}
                                <div className="grid grid-cols-2 gap-1.5 mb-2">
                                    <div className={`px-2 py-1.5 rounded-md border ${q.gex > 0 ? 'bg-emerald-500/10 border-emerald-500/25' : q.gex < 0 ? 'bg-rose-500/10 border-rose-500/25' : 'bg-white/[0.04] border-white/[0.20]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">GEX</div>
                                        <div className={`text-sm font-bold font-num ${q.gex > 0 ? 'text-emerald-400' : q.gex < 0 ? 'text-rose-400' : 'text-white/50'}`}>
                                            {q.gex == null ? '—' : `${q.gex > 0 ? '+' : ''}${formatGex(q.gex)}`}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${q.pcr < 0.8 ? 'bg-emerald-500/10 border-emerald-500/25' : q.pcr > 1.1 ? 'bg-rose-500/10 border-rose-500/25' : 'bg-white/[0.04] border-white/[0.20]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">PCR</div>
                                        <div className={`text-sm font-bold font-num ${q.pcr < 0.8 ? 'text-emerald-400' : q.pcr > 1.1 ? 'text-rose-400' : 'text-white'}`}>
                                            {q.pcr > 0 ? q.pcr.toFixed(2) : '-'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${(q as any).squeezeScore >= 70 ? 'bg-orange-500/10 border-orange-500/25' : (q as any).squeezeScore >= 40 ? 'bg-amber-500/10 border-amber-500/25' : 'bg-white/[0.04] border-white/[0.20]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">SQUEEZE</div>
                                        <div className={`text-sm font-bold font-num ${(q as any).squeezeScore >= 70 ? 'text-orange-400' : (q as any).squeezeScore >= 40 ? 'text-amber-400' : 'text-white/70'}`}>
                                            {(q as any).squeezeScore > 0 ? `${Math.round((q as any).squeezeScore)}%` : '-'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${q.netPremium > 0 ? 'bg-emerald-500/10 border-emerald-500/25' : q.netPremium < 0 ? 'bg-rose-500/10 border-rose-500/25' : 'bg-white/[0.04] border-white/[0.20]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">NET PREM</div>
                                        <div className={`text-sm font-bold font-num ${q.netPremium > 0 ? 'text-emerald-400' : q.netPremium < 0 ? 'text-rose-400' : 'text-white/70'}`}>
                                            {q.netPremium !== 0 ? `${q.netPremium > 0 ? '+' : ''}$${(q.netPremium / 1e6).toFixed(1)}M` : '-'}
                                        </div>
                                    </div>
                                    <div className="px-2 py-1.5 rounded-md border bg-white/[0.03] border-white/[0.15]">
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">PUT FLOOR</div>
                                        <div className="text-sm font-bold font-num text-rose-300">
                                            {q.putFloor > 0 ? `$${formatLevelPrice(q.putFloor)}` : '—'}
                                        </div>
                                    </div>
                                    <div className="px-2 py-1.5 rounded-md border bg-white/[0.03] border-white/[0.15]">
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">CALL WALL</div>
                                        <div className="text-sm font-bold font-num text-emerald-300">
                                            {q.callWall > 0 ? `$${formatLevelPrice(q.callWall)}` : '—'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${q.whaleIndex >= 60 ? 'bg-violet-500/10 border-violet-500/25' : q.whaleIndex >= 30 ? 'bg-white/[0.04] border-white/[0.20]' : 'bg-white/[0.03] border-white/[0.15]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">🐋 WHALE</div>
                                        <div className={`text-sm font-bold font-num ${q.whaleIndex >= 60 ? 'text-violet-300' : q.whaleIndex >= 30 ? 'text-white/70' : 'text-white/40'}`}>
                                            {q.whaleIndex > 0 ? q.whaleIndex : '-'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${q.darkPoolPct >= 40 ? 'bg-slate-500/15 border-slate-400/30' : 'bg-white/[0.03] border-white/[0.15]'}`}>
                                        <div className="text-xs text-white/80 uppercase font-medium tracking-wider font-jakarta">DARK POOL</div>
                                        <div className={`text-sm font-bold font-num ${q.darkPoolPct >= 40 ? 'text-slate-200' : 'text-white/40'}`}>
                                            {q.darkPoolPct > 0 ? `${q.darkPoolPct.toFixed(0)}%` : '-'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${Math.abs(q.ivSkew) >= 5 ? 'bg-violet-500/10 border-violet-500/25' : Math.abs(q.ivSkew) >= 3 ? 'bg-purple-500/10 border-purple-500/25' : 'bg-white/[0.03] border-white/[0.15]'}`}>
                                        <div className="text-xs text-white/70 uppercase font-medium tracking-wider font-jakarta">IV SKEW</div>
                                        <div className={`text-sm font-bold font-num ${q.ivSkew > 3 ? 'text-rose-400' : q.ivSkew < -3 ? 'text-emerald-400' : 'text-white/70'}`}>
                                            {q.ivSkew !== 0 ? `${q.ivSkew > 0 ? '+' : ''}${q.ivSkew.toFixed(1)}%` : '-'}
                                        </div>
                                    </div>
                                    <div className={`px-2 py-1.5 rounded-md border ${q.impliedMovePct >= 5 ? 'bg-amber-500/10 border-amber-500/25' : q.impliedMovePct >= 3 ? 'bg-yellow-500/10 border-yellow-500/20' : 'bg-white/[0.03] border-white/[0.15]'}`}>
                                        <div className="text-xs text-white/70 uppercase font-medium tracking-wider font-jakarta">IMP MOVE</div>
                                        <div className={`text-sm font-bold font-num ${q.impliedMovePct >= 5 ? 'text-amber-400' : q.impliedMovePct >= 3 ? 'text-yellow-300' : 'text-white/70'}`}>
                                            {q.impliedMovePct > 0 ? `±${q.impliedMovePct.toFixed(1)}%` : '-'}
                                        </div>
                                        {q.impliedMovePct > 0 && impliedMoveSessionNote(q, locale) ? <div className="text-[10px] text-white/45 leading-none mt-0.5">{impliedMoveSessionNote(q, locale)}</div> : null}
                                    </div>
                                </div>

                                {/* Row 3.5: Gamma Tunnel Mini-Bar */}
                                {q.putFloor > 0 && q.callWall > 0 && q.putFloor < q.callWall && (
                                    (() => {
                                        const range = q.callWall - q.putFloor;
                                        const pricePct = Math.max(0, Math.min(100, ((q.price - q.putFloor) / range) * 100));
                                        const isNearPut = pricePct < 20;
                                        const isNearCall = pricePct > 80;
                                        const dotColor = isNearPut ? '#f87171' : isNearCall ? '#34d399' : '#fbbf24';
                                        return (
                                            <div className="mb-2 px-1">
                                                <div className="flex items-center justify-between mb-1">
                                                    <span className="text-xs font-bold text-rose-400/90 font-num">${formatLevelPrice(q.putFloor)}</span>
                                                    <span className="text-xs font-semibold text-white/70 font-jakarta tracking-wide">GAMMA TUNNEL</span>
                                                    <span className="text-xs font-bold text-emerald-400/90 font-num">${formatLevelPrice(q.callWall)}</span>
                                                </div>
                                                <div className="relative h-2.5 rounded-full overflow-hidden bg-white/[0.06] border border-white/[0.12]">
                                                    {/* Gradient background */}
                                                    <div className="absolute inset-0 rounded-full"
                                                        style={{ background: 'linear-gradient(90deg, rgba(248,113,113,0.25) 0%, rgba(251,191,36,0.15) 30%, rgba(251,191,36,0.15) 70%, rgba(52,211,153,0.25) 100%)' }} />
                                                    {/* Price position dot */}
                                                    <div className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full shadow-lg border-2 border-white/40 transition-all duration-500"
                                                        style={{ left: `calc(${pricePct}% - 6px)`, backgroundColor: dotColor, boxShadow: `0 0 8px ${dotColor}80` }} />
                                                </div>
                                                <div className="text-center mt-0.5">
                                                    <span className="text-xs font-semibold font-num" style={{ color: dotColor }}>
                                                        ${q.price.toFixed(0)} ({pricePct < 50 ? `↓${(50 - pricePct).toFixed(0)}%` : pricePct > 50 ? `↑${(pricePct - 50).toFixed(0)}%` : 'CENTER'})
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })()
                                )}

                                {/* Row 4: Position Bar */}
                                <div className="mb-2 px-0.5">
                                    <PricePositionBar price={q.price} maxPain={q.maxPain} putFloor={q.putFloor} callWall={q.callWall} />
                                    <div className="flex justify-between text-xs mt-1 font-semibold font-jakarta">
                                        <span className="text-rose-400/80">Put</span>
                                        <span className="text-amber-300 font-num">⬥ Pain ${q.maxPain > 0 ? formatLevelPrice(q.maxPain) : '-'}</span>
                                        <span className="text-emerald-400/80">Call</span>
                                    </div>
                                </div>

                                {/* Row 5: Flow Indicator */}
                                <div className="mb-2">
                                    <FlowBar pcr={q.pcr} changePct={q.changePct} ss={ss} />
                                </div>

                                {/* Row 6: Sparkline */}
                                <div className="mb-2 px-0.5">
                                    <MiniSparkline data={q.sparkline} color={sparkColor} />
                                </div>
                            </div>

                            {/* ── Card Footer: AI Analysis + Regime ── */}
                            <div className="px-3.5 pb-3 pt-0">
                                {/* AI Analysis — Perplexity (primary) or Rule-based (fallback) */}
                                <div className="bg-white/[0.04] border border-white/[0.15] rounded-lg p-2.5 mb-2">
                                    {perplexityData[q.ticker] ? (
                                        <>
                                            <p className="text-[13px] font-medium text-slate-300 leading-relaxed">
                                                {highlightAnalysis(perplexityData[q.ticker][locale as 'ko' | 'en' | 'ja'] || perplexityData[q.ticker].en)}
                                            </p>
                                            <div className="flex items-center gap-1 mt-1.5">
                                                <img src="/signum-sg-vectorized.svg" alt="AI" width={11} height={11} style={{ objectFit: 'contain' as const, filter: 'drop-shadow(0 0 2px rgba(245,158,11,0.3))', animation: 'aiLogoPulse 2.5s ease-in-out infinite' }} />
                                                <span className="text-[12px] text-cyan-400 font-bold tracking-wider uppercase">AI News Context</span>
                                            </div>
                                        </>
                                    ) : perplexityLoading ? (
                                        <div className="flex items-center gap-2.5 py-1">
                                            <div className="relative flex-shrink-0">
                                                <div className="w-6 h-6 rounded-full border border-cyan-500/30 flex items-center justify-center">
                                                    <img src="/signum-sg-vectorized.svg" alt="AI" width={14} height={14} style={{ objectFit: 'contain' as const, filter: 'drop-shadow(0 0 3px rgba(6,182,212,0.4))' }} />
                                                </div>
                                                <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-cyan-400 animate-spin" style={{ animationDuration: '2s' }} />
                                            </div>
                                            <span className="text-[13px] text-cyan-300/80 font-bold tracking-wider font-jakarta">{locale === 'ko' ? 'AI 분석 중...' : locale === 'ja' ? 'AI分析中...' : 'AI analyzing...'}</span>
                                        </div>
                                    ) : (
                                        <p className="text-[13px] font-medium text-slate-300 leading-relaxed">{analysis}</p>
                                    )}
                                </div>

                                {/* Regime + Alerts + Navigate */}
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-1.5">
                                        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: regimeColor }} />
                                        <span className="text-xs font-semibold font-jakarta" style={{ color: regimeColor }}>
                                            {regimeLabel}
                                        </span>
                                        {isHighGex && (
                                            <span className="text-xs font-semibold px-1.5 py-0.5 bg-purple-500/15 text-purple-300 rounded border border-purple-500/25 font-jakarta">
                                                High GEX
                                            </span>
                                        )}
                                        {isExtremePcr && (
                                            <span className="text-xs font-semibold px-1.5 py-0.5 bg-amber-500/15 text-amber-300 rounded border border-amber-500/25 font-jakarta">
                                                PCR ⚠
                                            </span>
                                        )}
                                        {q.whaleIndex >= 60 && (
                                            <span className="text-xs font-semibold px-1.5 py-0.5 bg-violet-500/15 text-violet-300 rounded border border-violet-500/25 font-jakarta">
                                                🐋 Whale
                                            </span>
                                        )}
                                        {q.darkPoolPct >= 40 && (
                                            <span className="text-xs font-semibold px-1.5 py-0.5 bg-slate-500/15 text-slate-300 rounded border border-slate-400/25 font-jakarta">
                                                🕶️ D.Pool
                                            </span>
                                        )}
                                    </div>
                                    <ChevronRight className="w-3 h-3 text-white/15 group-hover:text-white/50 transition-colors" />
                                </div>
                            </div>
                        </div>
                    );

                    // If this ticker is in the locked list, wrap with ProGate blur
                    if (lockedTickers?.includes(q.ticker)) {
                        return (
                            <ProGate key={q.ticker} title={`${q.ticker} Analysis`} fomoMessage={gt('fomoM7LockedTicker', { ticker: q.ticker })} mode="blur" compact description={gt('descAiDeep')}>
                                {card}
                            </ProGate>
                        );
                    }
                    return card;
                })}
            </div>

            {/* ── Footer: Aggregate Stats with Korean Insights ── */}
            {stats && (
                <div className="relative z-10 border-t border-white/[0.05] pt-3">
                    <div className="grid grid-cols-4 gap-2">
                        <div className="bg-white/[0.02] backdrop-blur-md rounded-lg px-3 py-2 border border-white/[0.04]">
                            <div className="flex items-center justify-between mb-0.5">
                                <span className="text-xs text-white/50 font-medium uppercase tracking-wider font-jakarta">{ss('totalGex')}</span>
                                <span className={`text-sm font-bold font-num ${(stats.totalGex ?? 0) > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                    {(stats.totalGex ?? 0) > 0 ? '+' : ''}{stats.totalGex == null ? '—' : formatGex(stats.totalGex)}
                                </span>
                            </div>
                            <p className="text-xs text-white/60 font-medium">{stats.gexInsight}</p>
                        </div>
                        <div className="bg-white/[0.02] backdrop-blur-md rounded-lg px-3 py-2 border border-white/[0.04]">
                            <div className="flex items-center justify-between mb-0.5">
                                <span className="text-xs text-white/50 font-medium uppercase tracking-wider font-jakarta">{ss('avgPcr')}</span>
                                <span className={`text-sm font-bold font-num ${stats.avgPcr < 0.8 ? 'text-emerald-400' : stats.avgPcr > 1.1 ? 'text-rose-400' : 'text-white'}`}>
                                    {stats.avgPcr.toFixed(2)}
                                </span>
                            </div>
                            <p className="text-xs text-white/60 font-medium">{stats.pcrInsight}</p>
                        </div>
                        <div className="bg-white/[0.02] backdrop-blur-md rounded-lg px-3 py-2 border border-white/[0.04]">
                            <div className="flex items-center justify-between mb-0.5">
                                <span className="text-xs text-white/50 font-medium uppercase tracking-wider font-jakarta">{ss('gamma')}</span>
                                <div className="flex items-center gap-1">
                                    <span className="text-sm font-bold font-num text-cyan-400">{stats.gammaLong}L</span>
                                    <span className="text-xs text-white/20">/</span>
                                    <span className="text-sm font-bold font-num text-amber-400">{stats.gammaShort}S</span>
                                </div>
                            </div>
                            <p className="text-xs text-white/60 font-medium">
                                {gammaLabel(stats.totalGex) === 'SHORT' ? ss('shortGammaDomMoveRisk') : gammaLabel(stats.totalGex) === 'LONG' ? ss('longGammaDomStable') : '—'}
                            </p>
                        </div>
                        <div className="bg-white/[0.02] backdrop-blur-md rounded-lg px-3 py-2 border border-white/[0.04]">
                            <div className="flex items-center justify-between mb-0.5">
                                <span className="text-xs text-white/50 font-medium uppercase tracking-wider font-jakarta">FLOW</span>
                                <div className="flex items-center gap-1">
                                    <span className="text-sm font-bold font-num text-emerald-400">{stats.callDom}C</span>
                                    <span className="text-xs text-white/20">/</span>
                                    <span className="text-sm font-bold font-num text-rose-400">{sorted.length - stats.callDom}P</span>
                                </div>
                            </div>
                            <p className="text-xs text-white/60 font-medium">
                                {stats.callDom > sorted.length / 2 ? ss('callInflowDom') : ss('putHedgeDom')}
                            </p>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
