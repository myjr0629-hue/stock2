// ============================================================================
// TacticalReportDeck v3.0 — PREMIUM POST-MARKET REPORT
// Design: Glassmorphism + Scoreboard + Newsletter + Smart Tactical Grouping
// Data source: Supabase daily_sector_snapshots
// LOCKED until next market close
// ============================================================================
'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useLocale } from 'next-intl';
import {
    Lock, Camera, TrendingUp, TrendingDown, Shield,
    Target, BarChart3, Brain, RefreshCw, Clock, AlertCircle,
    Swords, ShieldCheck, ArrowDownRight, Newspaper, CircleDot,
    Activity, Gauge, Globe, Zap, Eye
} from 'lucide-react';
import { ProGate } from '@/components/gate/FeatureGate';
import type { SectorConfig, SnapshotData, TickerSnapshot, BriefingData, NewsDigestItem } from '@/types/sector';
import { yieldChangeBp, fmtBp } from '@/lib/yieldChange';

interface TacticalReportDeckProps {
    config: SectorConfig;
    /** Tickers to gate behind ProGate blur (e.g., ['TSLA', 'NVDA']) */
    lockedTickers?: string[];
    /** undefined: standalone latest report; null: cross-report date unavailable, do not fetch latest. */
    date?: string | null;
}

// ── Helpers ──
function fmtGex(v: number | null | undefined): string {
    if (v == null || !Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(0)}M`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
    return v.toFixed(0);
}

function getLogoUrl(ticker: string): string {
    return `https://assets.parqet.com/logos/symbol/${ticker}?format=png`;
}

// Verdict grouping config
const VERDICT_GROUPS = {
    ATTACK: {
        verdicts: ['BUY_DIP', 'OVERSOLD_ZONE'],
        icon: Swords,
        label: 'ATTACK_LABEL',
        labelEN: 'BULLISH',
        color: '#10b981',
        borderGlow: 'rgba(16, 185, 129, 0.3)',
        emptyMsg: 'ATTACK_EMPTY',
    },
    DEFEND: {
        verdicts: ['HOLD'],
        icon: ShieldCheck,
        label: 'DEFEND_LABEL',
        labelEN: 'NEUTRAL',
        color: '#f59e0b',
        borderGlow: 'rgba(245, 158, 11, 0.3)',
        emptyMsg: 'DEFEND_EMPTY',
    },
    RETREAT: {
        verdicts: ['HEDGE', 'TRIM', 'ELEVATED_RISK', 'OVERBOUGHT_ZONE'],
        icon: ArrowDownRight,
        label: 'RETREAT_LABEL',
        labelEN: 'BEARISH',
        color: '#f43f5e',
        borderGlow: 'rgba(244, 63, 94, 0.3)',
        emptyMsg: 'RETREAT_EMPTY',
    },
};

type GroupKey = 'ATTACK' | 'DEFEND' | 'RETREAT';

// ── SVG Context Gauge Component ──
function ContextGauge({ score, size = 140 }: { score: number; size?: number }) {
    const radius = (size - 20) / 2;
    const cx = size / 2;
    const cy = size / 2;
    const startAngle = 135;
    const endAngle = 405;
    const totalArc = endAngle - startAngle;
    const scoreAngle = startAngle + (Math.min(score, 100) / 100) * totalArc;

    const polarToCartesian = (r: number, angleDeg: number) => {
        const rad = ((angleDeg - 90) * Math.PI) / 180;
        return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
    };

    const describeArc = (r: number, start: number, end: number) => {
        const s = polarToCartesian(r, start);
        const e = polarToCartesian(r, end);
        const largeArc = end - start > 180 ? 1 : 0;
        return `M ${s.x} ${s.y} A ${r} ${r} 0 ${largeArc} 1 ${e.x} ${e.y}`;
    };

    const getColor = (s: number) => {
        if (s >= 70) return '#06b6d4';
        if (s >= 50) return '#10b981';
        if (s >= 30) return '#f59e0b';
        return '#f43f5e';
    };

    const color = getColor(score);

    return (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <path d={describeArc(radius, startAngle, endAngle)}
                fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="7" strokeLinecap="round" />
            <path d={describeArc(radius, startAngle, scoreAngle)}
                fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
                style={{ filter: `drop-shadow(0 0 8px ${color}80)` }} />
            <text x={cx} y={cy - 2} textAnchor="middle" fill="white"
                fontSize="32" fontWeight="900" fontFamily="'Inter', sans-serif">
                {score.toFixed(1)}
            </text>
            <text x={cx} y={cy + 18} textAnchor="middle" fill="rgba(255,255,255,0.5)"
                fontSize="9" fontWeight="700" letterSpacing="2" fontFamily="'Inter', sans-serif">
                CONTEXT SCORE
            </text>
        </svg>
    );
}

// ── Gamma Signal Light ──
function GammaSignal({ regime, pcr }: { regime: string; pcr: number }) {
    const isLong = regime === 'LONG';
    const isShort = regime === 'SHORT';

    return (
        <div className="flex flex-col items-center gap-2.5">
            <div className="flex items-center gap-2.5">
                <div className={`w-6 h-6 rounded-full transition-all duration-500 ${isShort ? 'shadow-[0_0_14px_rgba(244,63,94,0.7)]' : ''}`}
                    style={{ backgroundColor: isShort ? '#f43f5e' : 'rgba(244,63,94,0.12)' }} />
                <div className={`w-6 h-6 rounded-full transition-all duration-500 ${!isLong && !isShort ? 'shadow-[0_0_14px_rgba(245,158,11,0.7)]' : ''}`}
                    style={{ backgroundColor: !isLong && !isShort ? '#f59e0b' : 'rgba(245,158,11,0.12)' }} />
                <div className={`w-6 h-6 rounded-full transition-all duration-500 ${isLong ? 'shadow-[0_0_14px_rgba(16,185,129,0.7)]' : ''}`}
                    style={{ backgroundColor: isLong ? '#10b981' : 'rgba(16,185,129,0.12)' }} />
            </div>
            <span className="text-xs font-black tracking-wider"
                style={{ color: isShort ? '#f43f5e' : isLong ? '#10b981' : '#f59e0b' }}>
                {isShort ? 'RISK OFF' : isLong ? 'RISK ON' : regime === 'NEUTRAL' ? 'NEUTRAL' : '—'}
            </span>
            <span className="text-[10px] text-white/40 font-mono">PCR {pcr.toFixed(2)}</span>
        </div>
    );
}

// ── Render HTML string with <mark> highlights ──
function HighlightedText({ html, className }: { html: string; className?: string }) {
    const parts = html.split(/(<mark>.*?<\/mark>)/g);
    return (
        <span className={className}>
            {parts.map((part, i) => {
                if (part.startsWith('<mark>') && part.endsWith('</mark>')) {
                    const text = part.slice(6, -7);
                    return (
                        <span key={i} className="px-1 py-0.5 rounded"
                            style={{ backgroundColor: 'rgba(250, 204, 21, 0.18)', color: '#fcd34d' }}>
                            {text}
                        </span>
                    );
                }
                return <span key={i}>{part}</span>;
            })}
        </span>
    );
}

// ── Build locale-aware analysis text from structured data + i18n keys ──
//
// ⚠️ 이 함수는 예전에 「없는 값」을 「중립적인 값」으로 바꿔 말하고 있었다:
//      const pcr = t.pcr || 1  → PCR 미측정이 「균형」 이라는 판정이 됐고
//      t.gamma_regime || 'NEUTRAL' → 감마 미측정이 「중립」 으로 표시됐다
//    이건 틀린 숫자보다 나쁘다. 사용자는 그걸 판정 결과로 읽는다.
//    지금은 못 잰 축은 **문장에서 아예 빼거나** 「—」 로 쓴다.
function buildLocaleAnalysis(t: TickerSnapshot, a: any): string {
    const arrow = t.change_pct == null ? '·' : t.change_pct >= 0 ? '▲' : '▼';
    const changePct = t.change_pct == null ? '—' : `${t.change_pct.toFixed(2)}%`;

    // RSI
    let rsiNote = '';
    if (t.rsi != null && t.rsi > 0) {
        const rsiVal = Math.round(t.rsi);
        if (t.rsi < 30) rsiNote = ` RSI ${rsiVal}(${a('rsiOversold')}).`;
        else if (t.rsi > 70) rsiNote = ` RSI ${rsiVal}(${a('rsiOverbought')}).`;
        else rsiNote = ` RSI ${rsiVal}.`;
    }

    // RVOL
    let rvolNote = '';
    if (t.rvol != null && t.rvol > 0) {
        const rvolVal = t.rvol.toFixed(1);
        if (t.rvol > 1.5) rvolNote = ` RVOL ${rvolVal}x(${a('rvolSurge')}).`;
        else if (t.rvol < 0.5) rvolNote = ` RVOL ${rvolVal}x(${a('rvolWeak')}).`;
        else rvolNote = ` RVOL ${rvolVal}x.`;
    }

    // Gamma regime — 못 쟀으면 「중립」이라고 말하지 않고 문장에서 뺀다
    const regimeNote = t.gamma_regime === 'LONG' ? ` ${a('regimeLong')}.`
        : t.gamma_regime === 'SHORT' ? ` ${a('regimeShort')}.`
            : t.gamma_regime === 'NEUTRAL' ? ` ${a('regimeNeutral')}.`
                : '';

    // PCR — 못 쟀으면 「균형」이 아니다
    const pcrNote = t.pcr != null && t.pcr > 0
        ? ` PCR ${t.pcr.toFixed(2)} (${t.pcr < 0.7 ? a('pcrBullish') : t.pcr > 1.2 ? a('pcrBearish') : a('pcrBalanced')}).`
        : '';

    // Max Pain distance
    const price = t.close_price;
    let maxPainNote = '';
    if (t.max_pain != null && t.max_pain > 0 && price != null && price > 0) {
        const dist = Math.abs((price - t.max_pain) / t.max_pain * 100).toFixed(1);
        const dir = price > t.max_pain ? a('maxPainAbove') : a('maxPainBelow');
        maxPainNote = ` ${a('closedVsMaxPain', { mp: t.max_pain, dir, dist })}`;
    }

    // Key level proximity
    let levelNote = '';
    if (t.call_wall != null && t.call_wall > 0 && price != null && price > 0) {
        const distToWall = ((t.call_wall - price) / price * 100).toFixed(1);
        if (parseFloat(distToWall) < 2 && parseFloat(distToWall) > 0) {
            levelNote = ` ${a('callWallNear', { wall: t.call_wall, dist: distToWall })}`;
        }
    }
    if (t.put_floor != null && t.put_floor > 0 && price != null && price > 0) {
        const distToFloor = ((price - t.put_floor) / price * 100).toFixed(1);
        if (parseFloat(distToFloor) < 2 && parseFloat(distToFloor) > 0) {
            levelNote = ` ${a('putFloorNear', { floor: t.put_floor, dist: distToFloor })}`;
        }
    }

    // Verdict
    const verdictMap: Record<string, string> = {
        'BUY_DIP': a('verdictBuyDip'),
        'HOLD': a('verdictHold'),
        'HEDGE': a('verdictHedge'),
        'TRIM': a('verdictTrim'),
    };
    const verdictLabel = verdictMap[t.verdict] || t.verdict;

    return `${arrow} ${changePct}.${rsiNote}${rvolNote}${regimeNote}${pcrNote}${maxPainNote}${levelNote} [${verdictLabel}]`;
}

// ── Ticker Card Component (compact, used in tactical groups) ──
function TacticalTickerCard({ t, analysisText }: { t: TickerSnapshot; analysisText: string }) {
    const isUp = (t.change_pct ?? 0) >= 0;
    const hasChg = t.change_pct != null;
    return (
        <div className="bg-white/[0.03] rounded-lg p-3 border border-white/[0.06] hover:bg-white/[0.06] hover:border-white/[0.1] transition-all duration-200">
            {/* Row 1: Logo + Ticker + Change */}
            <div className="flex items-center gap-2.5 mb-1.5">
                <div className="w-7 h-7 rounded-md bg-[#0a0f14] overflow-hidden border border-white/10 flex-shrink-0">
                    <img src={getLogoUrl(t.ticker)} alt={t.ticker}
                        className="w-full h-full object-cover"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                </div>
                <span className="text-[13px] font-extrabold text-white font-jakarta">{t.ticker}</span>
                <span className={`text-[13px] font-extrabold ml-auto font-num ${!hasChg ? 'text-white/40' : isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {hasChg ? `${isUp ? '+' : ''}${t.change_pct!.toFixed(2)}%` : '—'}
                </span>
            </div>
            {/* Row 2: Price + Context */}
            <div className="flex items-center justify-between mb-1.5">
                <span className="text-[13px] font-bold text-white font-num">{t.close_price != null ? `$${t.close_price.toFixed(2)}` : '—'}</span>
                <div className={`flex items-center gap-1 px-2 py-0.5 rounded-md border backdrop-blur-md text-[11px] font-bold ${(t.alpha_score ?? 0) >= 75 ? 'bg-amber-500/15 border-amber-500/30 text-amber-200' :
                    (t.alpha_score ?? 0) >= 50 ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200' :
                        'bg-white/[0.05] border-white/[0.10] text-white/60'}`}>
                    <span className="opacity-80 font-jakarta">Ctx</span>
                    <span className="text-[13px] font-bold font-num">{t.alpha_score != null ? t.alpha_score.toFixed(0) : '—'}</span>
                </div>
            </div>
            {/* Row 3: Analysis — locale-aware, white, readable */}
            <p className="text-[13px] text-white/90 font-medium leading-relaxed">
                {analysisText}
            </p>
        </div>
    );
}


// ── Client-side briefing generator (for legacy snapshots without structured briefing) ──
function generateClientBriefing(all: TickerSnapshot[], summary: any, tr: any): BriefingData {
    // ⚠️ 등락률 미측정 종목이 「주도주」로 뽑히면 안 된다.
    type Chg = TickerSnapshot & { change_pct: number };
    const sorted = all.filter((t): t is Chg => t.change_pct != null && Number.isFinite(t.change_pct));
    if (!sorted.length) {
        return {
            headline: tr('noKeyLevels'),
            bullets: [], watchpoints: [tr('noKeyLevels')],
        } as BriefingData;
    }
    const topGainer = sorted[0];
    const topLoser = sorted[sorted.length - 1];
    const gainers = summary.gainers || 0;
    const losers = summary.losers || 0;
    const total = sorted.length;
    const allUp = losers === 0;
    const allDown = gainers === 0;
    const pcr = summary.avg_pcr || 0;
    const outlookKR = summary.outlook === 'BULLISH' ? tr('bullishBias') : summary.outlook === 'BEARISH' ? tr('bearishBias') : tr('neutral');

    // Headline
    let headline = '';
    if (allUp) {
        headline = tr('allUpHeadline', { ticker: topGainer.ticker, pct: topGainer.change_pct.toFixed(2) });
    } else if (allDown) {
        headline = tr('allDownHeadline', { ticker: topLoser.ticker, pct: topLoser.change_pct.toFixed(2) });
    } else if (gainers >= losers) {
        headline = tr('mixedUpHeadline', { gainers: String(gainers), losers: String(losers), ticker: topGainer.ticker });
    } else {
        headline = tr('mixedDownHeadline', { losers: String(losers), ticker: topLoser.ticker });
    }

    // Bullets — 5 detailed items
    const bullets: string[] = [];
    const leaderPct = topGainer.change_pct >= 0 ? '+' : '';
    const leaderExtra = gainers > 1 ? tr('leadingStockExtra', { count: String(gainers - 1) }) : '';
    bullets.push(tr('leadingStock', { ticker: `${topGainer.ticker} ${leaderPct}${topGainer.change_pct.toFixed(2)}`, pct: '', price: topGainer.close_price != null ? topGainer.close_price.toFixed(2) : '—', extra: leaderExtra }));
    const loserExtra = losers > 1 ? tr('weakStockExtra', { count: String(losers - 1) }) : '';
    bullets.push(tr('weakStock', { ticker: `${topLoser.ticker} ${topLoser.change_pct.toFixed(2)}`, pct: '', price: topLoser.close_price != null ? topLoser.close_price.toFixed(2) : '—', extra: loserExtra }));

    const gammaLong = sorted.filter(t => t.gamma_regime === 'LONG').length;
    const gammaShort = sorted.filter(t => t.gamma_regime === 'SHORT').length;
    if (!gammaLong && !gammaShort) {
        bullets.push('—');
    } else if (gammaLong === total) {
        bullets.push(tr('gammaAllLong'));
    } else if (gammaShort === total) {
        bullets.push(tr('gammaAllShort'));
    } else {
        bullets.push(tr('gammaMixed', { short: String(gammaShort), total: String(total), long: String(gammaLong) }));
    }

    const pcrEmoji = pcr < 0.8 ? '🟢' : pcr > 1.2 ? '🔴' : '🟡';
    const pcrComment = pcr < 0.7 ? tr('pcrCallStrong')
        : pcr < 0.8 ? tr('pcrCallSlight')
            : pcr > 1.3 ? tr('pcrPutPanic')
                : pcr > 1.2 ? tr('pcrPutDominant')
                    : tr('pcrBalanced');
    bullets.push(`${pcrEmoji} PCR ${tr('alphaAvg', { score: pcr.toFixed(2) }).replace('📊 ', '').replace('Sector avg Score', '').replace('セクター平均Score', '').replace('섹터 평균 Score', '').trim()} → ${outlookKR}. ${pcrComment}`);

    const avgAlpha = summary.avg_alpha || 0;
    const highAlpha = sorted.filter(t => t.alpha_score != null && t.alpha_score >= 60);
    const lowAlpha = sorted.filter(t => t.alpha_score != null && t.alpha_score < 40);
    let alphaComment = tr('alphaAvg', { score: avgAlpha.toFixed(1) });
    if (highAlpha.length > 0) alphaComment += tr('alphaHigh', { tickers: highAlpha.map(t => t.ticker).join(', ') });
    if (lowAlpha.length > 0) alphaComment += tr('alphaLow', { tickers: lowAlpha.map(t => t.ticker).join(', ') });
    bullets.push(alphaComment);

    // Watchpoints
    const watchpoints: string[] = [];
    sorted.forEach(t => {
        if (t.call_wall != null && t.call_wall > 0 && t.close_price != null && t.close_price > 0) {
            const dist = ((t.call_wall - t.close_price) / t.close_price * 100);
            if (dist > 0 && dist < 3) {
                watchpoints.push(tr('callWallNear', { ticker: t.ticker, wall: String(t.call_wall), dist: dist.toFixed(1) }));
            }
        }
        if (t.put_floor != null && t.put_floor > 0 && t.close_price != null && t.close_price > 0) {
            const dist = ((t.close_price - t.put_floor) / t.close_price * 100);
            if (dist > 0 && dist < 3) {
                watchpoints.push(tr('putFloorNear', { ticker: t.ticker, floor: String(t.put_floor), dist: dist.toFixed(1) }));
            }
        }
    });
    if (watchpoints.length === 0) {
        watchpoints.push(tr('noKeyLevels'));
    }

    return { headline, bullets, watchpoints };
}


// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function TacticalReportDeck({ config, lockedTickers, date }: TacticalReportDeckProps) {
    const tr = useTranslations('tacticalReport');
    const gt = useTranslations('gate');
    const locale = useLocale();
    const [snapshot, setSnapshot] = useState<SnapshotData | null>(null);
    const [snapshotDate, setSnapshotDate] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const accentColor = config.theme.accentHex;

    useEffect(() => {
        let active = true;
        setSnapshot(null);
        setSnapshotDate(null);
        setError(null);
        setLoading(true);
        if (date === null) {
            setError(tr('noSnapshotData'));
            setLoading(false);
            return;
        }
        const query = new URLSearchParams(config.apiEndpoints.snapshot.split('?')[1]);
        if (date) query.set('date', date);
        const endpoint = `${config.apiEndpoints.snapshot.split('?')[0]}?${query}`;
        async function fetchSnapshot() {
            try {
                const res = await fetch(endpoint, { cache: 'no-store' });
                if (!active) return;
                if (!res.ok) {
                    if (res.status === 404) {
                        setError(tr('snapshotNotReady'));
                    } else {
                        setError(tr('snapshotLoadFail'));
                    }
                    setLoading(false);
                    return;
                }
                const text = await res.text();
                if (!active) return;
                if (!text) { setError(tr('emptyResponse')); setLoading(false); return; }
                let data: any;
                try { data = JSON.parse(text); } catch { setError(tr('jsonParseError')); setLoading(false); return; }

                if (data.success && data.snapshot && (!date || data.snapshot_date === date)) {
                    setSnapshot(data.snapshot);
                    setSnapshotDate(data.snapshot_date);
                    setError(null);
                } else {
                    setError(tr('noSnapshotData'));
                }
            } catch (e: any) {
                if (active) setError(tr('networkError'));
            } finally {
                if (active) setLoading(false);
            }
        }
        fetchSnapshot();
        return () => { active = false; };
    }, [config.apiEndpoints.snapshot, date, tr]);

    // ── Loading state ──
    if (loading) {
        return (
            <div className="rounded-2xl border-2 border-white/[0.08] overflow-hidden"
                style={{ background: 'linear-gradient(145deg, rgba(10,15,24,0.97), rgba(15,20,30,0.97))' }}>
                <div className="backdrop-blur-xl p-10 flex items-center justify-center min-h-[300px]">
                    <RefreshCw className="w-6 h-6 animate-spin text-white/20" />
                </div>
            </div>
        );
    }

    // ── Error/Empty state ──
    if (error || !snapshot) {
        return (
            <div className="rounded-2xl border-2 border-white/[0.08] overflow-hidden"
                style={{ background: 'linear-gradient(145deg, rgba(10,15,24,0.97), rgba(15,20,30,0.97))' }}>
                <div className="backdrop-blur-xl p-8">
                    <div className="flex items-center gap-3 mb-4">
                        <Camera className="w-4 h-4" style={{ color: accentColor }} />
                        <span className="text-xs font-bold text-white tracking-wider uppercase font-jakarta">
                            {config.shortName} POST-MARKET REPORT
                        </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-white/50">
                        <AlertCircle className="w-4 h-4" />
                        <span>{error || tr('noSnapshotData')}</span>
                    </div>
                    <p className="text-[11px] text-white/25 mt-3">
                        {tr('snapshotAutoGenNote')}
                    </p>
                </div>
            </div>
        );
    }

    const { tickers, sector_summary: summary, meta } = snapshot;
    const snapshotTime = new Date(meta.snapshot_timestamp);
    const lockedUntil = new Date(meta.locked_until);
    const isLocked = new Date() < lockedUntil;

    const timeStr = snapshotTime.toLocaleString('en-US', {
        timeZone: 'America/New_York',
        month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
    });

    // 등락률을 못 잰 종목은 순위에 넣지 않는다 — 0 으로 두면 「보합」처럼
    // 한가운데 끼어들어 「주도주 / 최대 낙폭」 이 거짓이 된다.
    const ranked = [...tickers]
        .filter(t => t.change_pct != null && Number.isFinite(t.change_pct))
        .sort((a, b) => (b.change_pct as number) - (a.change_pct as number));
    const sorted = ranked.concat(tickers.filter(t => t.change_pct == null || !Number.isFinite(t.change_pct)));   // 미측정은 뒤에 붙여 표시만
    const topGainer = ranked[0];
    const topLoser = ranked[ranked.length - 1];
    const outlookColor = summary.outlook === 'BULLISH' ? '#10b981' :
        summary.outlook === 'BEARISH' ? '#f43f5e' : '#64748b';

    // Generate briefing data (from structured or client-side fallback)
    const rawBriefing: BriefingData = summary.briefing || generateClientBriefing(sorted, summary, tr);
    // Select locale-appropriate briefing fields (fallback to KR)
    const briefing: BriefingData = {
        ...rawBriefing,
        headline: locale === 'en' ? (rawBriefing.headlineEN || rawBriefing.headline)
            : locale === 'ja' ? (rawBriefing.headlineJP || rawBriefing.headline)
                : rawBriefing.headline,
        bullets: locale === 'en' ? (rawBriefing.bulletsEN?.length ? rawBriefing.bulletsEN : rawBriefing.bullets)
            : locale === 'ja' ? (rawBriefing.bulletsJP?.length ? rawBriefing.bulletsJP : rawBriefing.bullets)
                : rawBriefing.bullets,
        watchpoints: locale === 'en' ? (rawBriefing.watchpointsEN?.length ? rawBriefing.watchpointsEN : rawBriefing.watchpoints)
            : locale === 'ja' ? (rawBriefing.watchpointsJP?.length ? rawBriefing.watchpointsJP : rawBriefing.watchpoints)
                : rawBriefing.watchpoints,
    };
    // Group tickers by verdict
    const groups: Record<GroupKey, TickerSnapshot[]> = {
        ATTACK: sorted.filter(t => VERDICT_GROUPS.ATTACK.verdicts.includes(t.verdict)),
        DEFEND: sorted.filter(t => VERDICT_GROUPS.DEFEND.verdicts.includes(t.verdict)),
        RETREAT: sorted.filter(t => VERDICT_GROUPS.RETREAT.verdicts.includes(t.verdict)),
    };

    // Determine active groups (non-empty)
    const activeGroups = (['ATTACK', 'DEFEND', 'RETREAT'] as GroupKey[]).filter(k => groups[k].length > 0);
    const emptyGroups = (['ATTACK', 'DEFEND', 'RETREAT'] as GroupKey[]).filter(k => groups[k].length === 0);

    // Smart layout: if only 1 group active, full width. If 2, 50/50. If 3, equal.
    const getColSpan = () => {
        if (activeGroups.length === 1) return 'col-span-3';
        if (activeGroups.length === 2) return 'col-span-1'; // will use a different grid
        return 'col-span-1';
    };

    // Glass panel style
    const glass = 'backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] rounded-xl';

    return (
        <div className="rounded-2xl overflow-hidden relative"
            style={{
                background: 'linear-gradient(145deg, rgba(10,15,24,0.97), rgba(15,20,30,0.97))',
                border: `2px solid ${accentColor}30`,
                boxShadow: `0 0 40px ${accentColor}10, inset 0 1px 0 rgba(255,255,255,0.05)`,
            }}>
            {/* ── CLASSIFIED Watermark ── */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-0"
                style={{ opacity: 0.06 }}>
                {[...Array(8)].map((_, i) => (
                    <div key={i} className="absolute whitespace-nowrap"
                        style={{
                            transform: 'rotate(-35deg)',
                            top: `${i * 120 - 60}px`,
                            left: '-120px',
                            fontSize: '42px',
                            fontWeight: 900,
                            letterSpacing: '18px',
                            color: 'white',
                        }}>
                        CLASSIFIED &nbsp;&nbsp; CLASSIFIED &nbsp;&nbsp; CLASSIFIED &nbsp;&nbsp; CLASSIFIED &nbsp;&nbsp; CLASSIFIED
                    </div>
                ))}
            </div>

            {/* ── Ambient glow ── */}
            <div className="absolute top-0 right-0 w-80 h-80 blur-[120px] rounded-full pointer-events-none opacity-10"
                style={{ backgroundColor: accentColor }} />
            <div className="absolute bottom-0 left-0 w-60 h-60 blur-[100px] rounded-full pointer-events-none opacity-8"
                style={{ backgroundColor: outlookColor }} />

            <div className="relative z-10 p-7">
                {/* ══════════════════════════════════════════════
                    HEADER — Emphasized border bar
                   ══════════════════════════════════════════════ */}
                <div className="flex items-center justify-between mb-7 pb-5 border-b border-white/[0.08]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg flex items-center justify-center"
                            style={{ backgroundColor: `${accentColor}20`, border: `1px solid ${accentColor}40` }}>
                            <Camera className="w-4.5 h-4.5" style={{ color: accentColor }} />
                        </div>
                        <div>
                            <div className="text-sm font-extrabold text-white tracking-[0.2em] uppercase font-jakarta">
                                {config.shortName} POST-MARKET REPORT
                            </div>
                            <div className="text-[11px] text-white/60 font-num mt-0.5">{timeStr} ET</div>
                        </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                        {isLocked && (
                            <span className="flex items-center gap-1.5 text-[11px] font-bold text-amber-400 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 font-jakarta">
                                <Lock className="w-3 h-3" />
                                LOCKED
                            </span>
                        )}
                        <span className="text-[11px] font-bold px-3 py-1.5 rounded-lg font-jakarta"
                            style={{
                                backgroundColor: `${outlookColor}15`,
                                color: outlookColor,
                                border: `1px solid ${outlookColor}30`,
                            }}>
                            {summary.outlook}
                        </span>
                    </div>
                </div>

                {/* ══════════════════════════════════════════════
                    1. SCOREBOARD PANEL
                   ══════════════════════════════════════════════ */}
                <div className={`${glass} p-6 mb-6`}>
                    <div className="grid grid-cols-3 gap-6 items-center">
                        {/* LEFT: MVP + Worst */}
                        <div className="flex flex-col gap-3">
                            {/* MVP */}
                            <div className="flex items-center gap-3">
                                <div className="w-12 h-12 rounded-xl bg-[#0a0f14] overflow-hidden border border-white/10 flex-shrink-0">
                                    <img src={topGainer ? getLogoUrl(topGainer.ticker) : undefined} alt={topGainer?.ticker ?? ''}
                                        className="w-full h-full object-cover"
                                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                                </div>
                                <div>
                                    <div className="text-[11px] text-white/70 font-bold tracking-wider font-jakarta">MVP</div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-base font-extrabold text-white font-jakarta">{topGainer?.ticker ?? '—'}</span>
                                        <span className={`text-base font-extrabold font-num ${topGainer?.change_pct == null ? 'text-white/40' : topGainer.change_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                            {topGainer?.change_pct == null ? '—' : `${topGainer.change_pct >= 0 ? '+' : ''}${topGainer.change_pct.toFixed(2)}%`}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            {/* Worst */}
                            <div className="flex items-center gap-3 opacity-60">
                                <div className="w-8 h-8 rounded-lg bg-[#0a0f14] overflow-hidden border border-white/10 flex-shrink-0">
                                    <img src={topLoser ? getLogoUrl(topLoser.ticker) : undefined} alt={topLoser?.ticker ?? ''}
                                        className="w-full h-full object-cover"
                                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                                </div>
                                <div>
                                    <div className="text-[11px] text-white/60 font-bold tracking-wider font-jakarta">WORST</div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold text-white/70 font-jakarta">{topLoser?.ticker ?? '—'}</span>
                                        <span className={`text-sm font-bold font-num ${topLoser?.change_pct == null ? 'text-white/40' : 'text-rose-400'}`}>
                                            {topLoser?.change_pct == null ? '—' : `${topLoser.change_pct.toFixed(2)}%`}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            {/* W/L Record */}
                            <div className="flex items-center gap-3 mt-1">
                                <span className="text-emerald-400 text-lg font-extrabold font-num">{summary.gainers}W</span>
                                <span className="text-white/50 text-base">—</span>
                                <span className="text-rose-400 text-lg font-extrabold font-num">{summary.losers}L</span>
                            </div>
                        </div>

                        {/* CENTER: Context Score Gauge */}
                        <div className="flex flex-col items-center">
                            <ContextGauge score={summary.avg_alpha} size={140} />
                        </div>

                        {/* RIGHT: Gamma Signal Light */}
                        <div className="flex flex-col items-center">
                            <div className="text-[11px] text-white/70 font-bold tracking-wider mb-3 font-jakarta">GAMMA REGIME</div>
                            <GammaSignal regime={summary.dominant_regime} pcr={summary.avg_pcr} />
                            <div className="flex items-center gap-3 mt-3 text-[11px] text-white/60 font-num">
                                <span>GEX {fmtGex(summary.total_gex)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <div className={`grid ${summary.newsDigest && summary.newsDigest.length > 0 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'} gap-4 mb-5`}>
                    {/* LEFT: NEXT DAY OUTLOOK */}
                    <div className={`${glass} p-5`}>
                        <div className="flex items-center gap-2 mb-4">
                            <Brain className="w-5 h-5 text-amber-400" />
                            <span className="text-[13px] font-bold text-white uppercase tracking-[0.15em] font-jakarta">{tr('nextDayOutlook')}</span>
                        </div>

                        {/* Headline */}
                        <h3 className="text-[16px] font-bold text-white leading-snug mb-4 font-jakarta">
                            {briefing.headline}
                        </h3>

                        {/* Bullet Points — infographic style */}
                        <div className="space-y-3 mb-4">
                            {briefing.bullets.map((bullet, i) => {
                                // Map bullet index to infographic icons
                                const icons = [
                                    <TrendingUp key="i" className="w-4 h-4 text-emerald-400" />,
                                    <Shield key="i" className="w-4 h-4 text-amber-400" />,
                                    <Gauge key="i" className="w-4 h-4 text-cyan-400" />,
                                    <BarChart3 key="i" className="w-4 h-4 text-purple-400" />,
                                    <Activity key="i" className="w-4 h-4 text-orange-400" />,
                                    <Target key="i" className="w-4 h-4 text-sky-400" />,
                                ];
                                // Strip emoji from start of bullet text
                                const cleanBullet = bullet.replace(/^[\u{1F300}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE00}-\u{FEFF}]\s*/u, '');
                                return (
                                    <div key={i} className="flex items-start gap-2.5">
                                        <div className="mt-0.5 flex-shrink-0">{icons[i % icons.length]}</div>
                                        <HighlightedText html={cleanBullet} className="text-[13px] text-white/90 leading-relaxed" />
                                    </div>
                                );
                            })}
                        </div>

                        {/* Watchpoints */}
                        {briefing.watchpoints.length > 0 && (
                            <div className="bg-white/[0.04] rounded-lg p-3 border border-white/[0.08] mb-4">
                                <div className="flex items-center gap-1.5 mb-2">
                                    <Eye className="w-3.5 h-3.5 text-amber-400" />
                                    <span className="text-[11px] font-bold text-white/80 uppercase tracking-wider font-jakarta">{tr('watchpoints')}</span>
                                </div>
                                {briefing.watchpoints.map((wp, i) => {
                                    const cleanWp = wp.replace(/^[\u{1F300}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE00}-\u{FEFF}]\s*/u, '');
                                    return (
                                        <div key={i} className="flex items-start gap-2 mb-1.5 last:mb-0">
                                            <Target className="w-3 h-3 mt-0.5 text-amber-400/60 flex-shrink-0" />
                                            <span className="text-[12px] text-white/80 leading-relaxed">{cleanWp}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Macro Context */}
                        {summary.macroContext && (
                            <div className="bg-white/[0.04] rounded-lg p-3 border border-white/[0.08]">
                                <div className="flex items-center gap-1.5 mb-2.5">
                                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                                    <span className="text-[11px] font-bold text-white/80 uppercase tracking-wider font-jakarta">{tr('marketContext')}</span>
                                </div>
                                <div className="grid grid-cols-4 gap-2">
                                    {[
                                        { label: 'VIX', ...summary.macroContext.vix },
                                        { label: 'S&P 500', ...summary.macroContext.spx },
                                        { label: 'NASDAQ', ...summary.macroContext.nq },
                                        { label: 'US 10Y', ...summary.macroContext.tnx },
                                    ].map(m => (
                                        <div key={m.label} className="text-center">
                                            <div className="text-[10px] text-white/50 font-bold mb-0.5">{m.label}</div>
                                            <div className="text-[14px] text-white font-bold font-num">
                                                {m.label === 'US 10Y' ? `${m.price}%` : m.price.toLocaleString()}
                                            </div>
                                            <div className={`text-[11px] font-bold font-num ${m.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                {/* 금리 변화는 bp — 수익률의 상대 %(+1.08%)는 «+1.08%p»로 읽힌다 */}
                                                {m.label === 'US 10Y'
                                                    ? fmtBp(yieldChangeBp({ level: m.price, chgPct: m.changePct }))
                                                    : `${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%`}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* RIGHT: NEWS DIGEST */}
                    {summary.newsDigest && summary.newsDigest.length > 0 && (
                        <div className={`${glass} p-5`}>
                            <div className="flex items-center gap-2 mb-3">
                                <Newspaper className="w-4 h-4 text-cyan-400" />
                                <span className="text-[12px] font-bold text-white uppercase tracking-[0.15em] font-jakarta">{tr('newsDigestTitle')}</span>
                                {summary.newsSentimentOverall && (
                                    <span className={`ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full ${summary.newsSentimentOverall === 'BULLISH' ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25' :
                                        summary.newsSentimentOverall === 'BEARISH' ? 'bg-red-500/15 text-red-400 border border-red-500/25' :
                                            summary.newsSentimentOverall === 'MIXED' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/25' :
                                                'bg-white/5 text-white/50 border border-white/10'
                                        }`}>
                                        {summary.newsSentimentOverall === 'BULLISH' ? tr('bullishSentiment') :
                                            summary.newsSentimentOverall === 'BEARISH' ? tr('bearishSentiment') :
                                                summary.newsSentimentOverall === 'MIXED' ? tr('mixedSentiment') :
                                                    tr('neutralSentiment')}
                                    </span>
                                )}
                            </div>

                            {/* News Items */}
                            <div className="space-y-3">
                                {summary.newsDigest.map((news, i) => {
                                    const sentimentColor = news.sentiment === 'positive' ? '#10b981' :
                                        news.sentiment === 'negative' ? '#f43f5e' : '#94a3b8';
                                    const title = locale === 'ko' ? news.summaryKR :
                                        locale === 'ja' ? news.summaryJP : news.headline;
                                    const insight = locale === 'ko' ? news.insightKR :
                                        locale === 'ja' ? news.insightJP : news.insightEN;
                                    const hoursAgo = Math.max(1, Math.round((Date.now() - new Date(news.publishedAt).getTime()) / 3600000));

                                    return (
                                        <div key={i} className="group relative">
                                            <div className="flex items-start gap-2.5">
                                                <CircleDot className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" style={{ color: sentimentColor }} />
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-[14px] text-white font-semibold leading-snug">
                                                        {title}
                                                    </div>
                                                    {insight && (
                                                        <div className="text-[13px] text-cyan-200/90 mt-1 leading-relaxed line-clamp-2">
                                                            → {insight}
                                                        </div>
                                                    )}
                                                    <div className="flex items-center gap-2 mt-1.5">
                                                        {news.tickers.slice(0, 3).map(t => (
                                                            <span key={t} className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-white/70 font-num">
                                                                {t}
                                                            </span>
                                                        ))}
                                                        <span className="text-[10px] text-white/50 ml-auto font-num">
                                                            {news.source} · {hoursAgo}h
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                            {i < (summary.newsDigest?.length || 0) - 1 && (
                                                <div className="border-b border-white/[0.08] mt-3" />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* ══════════════════════════════════════════════
                    3. TACTICAL SENTIMENT — Smart Grouped Layout
                   ══════════════════════════════════════════════ */}
                <div className="mb-5">
                    <div className="flex items-center gap-2 mb-4">
                        <Shield className="w-4 h-4 text-purple-400" />
                        <span className="text-[12px] font-bold text-white uppercase tracking-[0.15em] font-jakarta">TACTICAL SENTIMENT</span>
                        {/* Summary badges */}
                        <div className="flex items-center gap-1.5 ml-auto">
                            {(['ATTACK', 'DEFEND', 'RETREAT'] as GroupKey[]).map(key => {
                                const g = VERDICT_GROUPS[key];
                                const count = groups[key].length;
                                return (
                                    <span key={key} className="text-[11px] font-bold px-2.5 py-1 rounded-md font-jakarta"
                                        style={{
                                            backgroundColor: count > 0 ? `${g.color}15` : 'rgba(255,255,255,0.03)',
                                            color: count > 0 ? g.color : 'rgba(255,255,255,0.2)',
                                            border: `1px solid ${count > 0 ? `${g.color}25` : 'rgba(255,255,255,0.05)'}`,
                                        }}>
                                        {g.label === 'ATTACK_LABEL' ? tr('attackLabel') : g.label === 'DEFEND_LABEL' ? tr('defendLabel') : g.label === 'RETREAT_LABEL' ? tr('retreatLabel') : g.label} {count}
                                    </span>
                                );
                            })}
                        </div>
                    </div>

                    {/* ── Active Groups (with tickers) ── */}
                    <div className={`grid gap-4 ${activeGroups.length === 1 ? 'grid-cols-1' : activeGroups.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                        {activeGroups.map(key => {
                            const g = VERDICT_GROUPS[key];
                            const items = groups[key];
                            const Icon = g.icon;

                            return (
                                <div key={key} className={`${glass} p-5`}
                                    style={{ borderColor: `${g.color}20` }}>
                                    {/* Group Header */}
                                    <div className="flex items-center gap-2 mb-4 pb-3 border-b border-white/[0.06]">
                                        <div className="w-7 h-7 rounded-lg flex items-center justify-center"
                                            style={{ backgroundColor: `${g.color}15` }}>
                                            <Icon className="w-3.5 h-3.5" style={{ color: g.color }} />
                                        </div>
                                        <span className="text-sm font-extrabold" style={{ color: g.color }}>
                                            {g.label === 'ATTACK_LABEL' ? tr('attackLabel') : g.label === 'DEFEND_LABEL' ? tr('defendLabel') : g.label === 'RETREAT_LABEL' ? tr('retreatLabel') : g.label}
                                        </span>
                                        <span className="text-xs text-white/30 font-bold ml-1 font-jakarta">
                                            {g.labelEN}
                                        </span>
                                        <span className="text-xs font-bold ml-auto px-2 py-0.5 rounded-md font-num"
                                            style={{ backgroundColor: `${g.color}15`, color: g.color }}>
                                            {tr('tickerCount', { count: String(items.length) })}
                                        </span>
                                    </div>

                                    {/* Ticker Cards — 2-col when many items */}
                                    <div className={`grid gap-2 ${items.length > 3 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                                        {items.map(t => {
                                            const a = (key: string, params?: Record<string, string | number>) =>
                                                tr(`analysis.${key}`, params as any);
                                            const card = (
                                                <TacticalTickerCard key={t.ticker} t={t}
                                                    analysisText={buildLocaleAnalysis(t, a)} />
                                            );
                                            if (lockedTickers?.includes(t.ticker)) {
                                                return (
                                                    <ProGate key={t.ticker} title={`${t.ticker} Report`} fomoMessage={gt('fomoM7LockedTicker', { ticker: t.ticker })} mode="blur" compact description={gt('descAiDeep')}>
                                                        {card}
                                                    </ProGate>
                                                );
                                            }
                                            return card;
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* ── Empty Groups Summary Bar ── */}
                    {emptyGroups.length > 0 && (
                        <div className="mt-3 flex items-center gap-3">
                            {emptyGroups.map(key => {
                                const g = VERDICT_GROUPS[key];
                                const Icon = g.icon;
                                return (
                                    <div key={key} className="flex items-center gap-2 bg-white/[0.02] rounded-lg px-4 py-2.5 border border-white/[0.04] flex-1">
                                        <Icon className="w-3.5 h-3.5" style={{ color: `${g.color}99` }} />
                                        <span className="text-[12px] font-bold" style={{ color: `${g.color}` }}>
                                            {g.label === 'ATTACK_LABEL' ? tr('attackLabel') : g.label === 'DEFEND_LABEL' ? tr('defendLabel') : g.label === 'RETREAT_LABEL' ? tr('retreatLabel') : g.label}
                                        </span>
                                        <span className="text-[12px] text-white/60 ml-auto">{g.emptyMsg === 'ATTACK_EMPTY' ? tr('attackEmpty') : g.emptyMsg === 'DEFEND_EMPTY' ? tr('defendEmpty') : g.emptyMsg === 'RETREAT_EMPTY' ? tr('retreatEmpty') : g.emptyMsg}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* ══════════════════════════════════════════════
                    FOOTER — Signature
                   ══════════════════════════════════════════════ */}
                <div className="pt-4 border-t border-white/[0.06] flex items-center justify-between">
                    <div className="flex items-center gap-2.5 text-[11px] text-white/50 font-jakarta">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{tr('snapshotLabel')}: {snapshotDate}</span>
                        {isLocked && (
                            <span className="flex items-center gap-1 ml-2">
                                <Lock className="w-2.5 h-2.5" /> Locked until next close
                            </span>
                        )}
                    </div>
                    <div className="text-[11px] text-white/50 italic font-jakarta">
                        Generated by SIGNUM AI Core • Valid until Next Open
                    </div>
                </div>
            </div>
        </div>
    );
}
