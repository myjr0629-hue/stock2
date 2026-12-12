"use client";

import React, { Suspense, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { Loader2, BookOpen } from 'lucide-react';
import { FavoriteToggle } from '@/components/FavoriteToggle';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useFlowData } from '@/hooks/useFlowData';
import { useLivePrice } from '@/hooks/useLivePrice';
import { calcPriceDisplay } from '@/utils/calcPriceDisplay';
import { usePriceFlash, getFlashStyle } from '@/components/ui/PriceDisplay';
import useSWR from 'swr';
import { useMarketStatus } from '@/hooks/useMarketStatus';
import type { FlowRadarProps } from '@/components/FlowRadar';
import { ProGate } from '@/components/gate/FeatureGate';
import { MobileFlowHeader } from '@/components/mobile/MobileFlowHeader';

// [PERF] Lazy-loaded — FlowRadar includes recharts (~100KB)
const FlowRadar = dynamic<FlowRadarProps>(() => import('@/components/FlowRadar').then(m => m.FlowRadar), { ssr: false });

interface FlowPageClientProps {
    ticker: string;
    initialFlowData?: any;
}

export function FlowPageClient({ ticker, initialFlowData }: FlowPageClientProps) {
    const tCommon = useTranslations('common');
    // [PERF] SWR replaces useState+useEffect+fetch+setInterval
    // - Cached data returned instantly on revisit (0ms) via fallbackData
    // - Background refresh every 15s
    // - Deduplication prevents concurrent duplicate requests
    const { data: liveQuote, isLoading: loading, isValidating: quoteLoading } = useFlowData(ticker, {
        chain: 'full',
        refreshInterval: 10000, // [COST OPT] 10s polling (WS provides real-time prices)
        fallbackData: initialFlowData?.liveQuote
    });

    // Sparkline chart data
    const chartFetcher = (url: string) => fetch(url).then(r => r.json());
    const { data: chartRes } = useSWR(
        ticker ? `/api/chart?symbol=${ticker}&range=1d` : null,
        chartFetcher,
        { refreshInterval: 60000, revalidateOnFocus: false }
    );

    const sparklinePath = useMemo(() => {
        const points: number[] = (chartRes?.data || []).map((d: any) => d.close).filter((v: number) => v > 0);
        if (points.length < 2) return null;
        const min = Math.min(...points);
        const max = Math.max(...points);
        const range = max - min || 1;
        const w = 120;
        const h = 32;
        const step = w / (points.length - 1);
        const coords = points.map((p: number, i: number) => {
            const x = i * step;
            const y = h - ((p - min) / range) * (h - 4) - 2;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        return {
            path: coords.join(' '),
            isUp: points[points.length - 1] >= points[0],
            prevClose: points[0],
            lastPrice: points[points.length - 1]
        };
    }, [chartRes]);

    // [S-45] SSOT Integration
    const { status: marketStatus } = useMarketStatus();

    // [PERF] 5s real-time price polling (separate from heavy 60s ticker API)
    const livePrice = useLivePrice(ticker, marketStatus.market);

    // [PHASE 2] Price separated from SWR — SSR + WebSocket only
    const flowSsrFallback = initialFlowData?.liveQuote;
    const flowSession = (liveQuote?.session || flowSsrFallback?.session || 'CLOSED').toUpperCase();
    const { displayPrice, displayChangePct, activeExtPrice, activeExtType, activeExtLabel, activeExtPct } = calcPriceDisplay({
        livePrice: livePrice?.price,
        liveChangePct: livePrice?.changePercent,
        apiDisplayPrice: flowSsrFallback?.display?.price || liveQuote?.display?.price,
        apiDisplayChangePct: flowSsrFallback?.display?.changePctPct || liveQuote?.display?.changePctPct,
        // ★ [2026-09-25] 세션·시간외 칸은 «최신» 값이 먼저다. SSR(페이지 로드 시점)을 먼저 쓰면 정규장에 연 페이지가
        //   16시 뒤에도 PRE CLOSE 에 멈추고, 프리마켓 가격이 로드 시점 값에서 안 움직였다.
        //   폴링(useLivePrice = live/quotes)의 시간외 값도 커맨드처럼 넘긴다 — 서버가 세션·날짜로 골라 준다.
        liveExtPrice: livePrice?.extendedPrice,
        liveExtChangePct: livePrice?.extendedChangePercent,
        liveExtLabel: livePrice?.extendedLabel
            ? (flowSession === 'CLOSED' ? `${livePrice.extendedLabel} (CLOSED)` : livePrice.extendedLabel)
            : undefined,
        session: flowSession,
        prevRegularClose: flowSsrFallback?.prices?.prevRegularClose || liveQuote?.prices?.prevRegularClose,
        prevClose: flowSsrFallback?.prevClose || liveQuote?.prevClose,
        regularCloseToday: flowSsrFallback?.prices?.regularCloseToday || liveQuote?.prices?.regularCloseToday,
        prevChangePct: liveQuote?.prices?.prevChangePct,
        fallbackChangePct: flowSsrFallback?.changePercent || liveQuote?.changePercent || 0,
        lastTrade: flowSsrFallback?.prices?.lastTrade || liveQuote?.prices?.lastTrade || liveQuote?.price,
        extended: liveQuote?.extended || flowSsrFallback?.extended,
        prices: liveQuote?.prices || flowSsrFallback?.prices,
    });

    const isPositive = displayChangePct >= 0;
    const priceFlash = usePriceFlash(displayPrice || 0);
    const pf = getFlashStyle(priceFlash);

    // EXACT SAME rawChain source as COMMAND (L1152)
    const rawChain = liveQuote?.flow?.rawChain || [];
    const allExpiryChain = liveQuote?.flow?.allExpiryChain || [];
    const gammaFlipLevel = liveQuote?.flow?.gammaFlipLevel ?? null;
    const oiPcr = liveQuote?.flow?.oiPcr ?? null;
    // 옵션 레벨 한 벌(구조) — Command·앱 Flow 와 같은 숫자를 FlowRadar 에도 넘긴다(2026-09-25)
    const levels = {
        maxPain: liveQuote?.flow?.maxPain ?? null,
        callWall: liveQuote?.flow?.callWall ?? null,
        putFloor: liveQuote?.flow?.putFloor ?? null,
        levelsExpiration: liveQuote?.flow?.levelsExpiration ?? null,
        // [10/4] 예상 변동 EOD 값의 세션 꼬리표(«10/2 종가») — 같은 체인의 레벨 판본 날짜
        levelsChainDate: liveQuote?.flow?.levelsChainDate ?? null,
    };

    // We no longer rely on isLoading alone because SSR payload is instantly available.
    // However, if there's no data at all (e.g. invalid ticker or SSR failed & SWR starting), then loading.
    const isDataMissing = !liveQuote && loading;

    return (
        <div className="min-h-screen bg-[#0a0f1a] flex flex-col" data-flow>
            {/* Fixed dark background to cover body gradient */}
            <div className="fixed inset-0 bg-[#0a0f1a] -z-50" />

            <div className="flex-1 relative">
                {/* Background Effects */}
                <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
                    <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-indigo-600/30 rounded-full blur-[150px]" />
                    <div className="absolute bottom-1/4 right-1/4 w-[500px] h-[500px] bg-cyan-600/25 rounded-full blur-[150px]" />
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[700px] bg-purple-600/20 rounded-full blur-[180px]" />
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:60px_60px]" />
                </div>

                {/* Content */}
                <main className="relative z-10 mx-auto max-w-[1440px] w-full px-4 sm:px-6 pb-48 min-h-screen">

                    {/* MOBILE HEADER — visible only below md (768px) */}
                    <div className="md:hidden">
                        <MobileFlowHeader
                            ticker={ticker}
                            name={liveQuote?.name}
                            displayPrice={displayPrice}
                            displayChangePct={displayChangePct}
                            activeExtPrice={activeExtPrice}
                            activeExtPct={activeExtPct}
                            activeExtLabel={activeExtLabel}
                            activeExtType={activeExtType}
                        />
                    </div>

                    {/* DESKTOP HEADER — visible only at md (768px) and above */}
                    <div className="hidden md:block sticky top-[78px] z-50 bg-[#0a0f1a] rounded-xl py-1 px-3 border border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.6)]">
                    <div className="flex items-center justify-between gap-2">
                        {/* LEFT ALIGNED: Identity & Desktop Price */}
                        <div className="flex-1 min-w-0">
                            {/* Row 1: Identity (all inline) */}
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="relative w-10 h-10 lg:w-12 lg:h-12 rounded-full overflow-hidden bg-white/10 flex items-center justify-center shrink-0">
                                    <img
                                        loading="lazy"
                                        decoding="async"
                                        src={`https://assets.parqet.com/logos/symbol/${ticker}?format=png`}
                                        alt={`${ticker} logo`}
                                        className="w-full h-full object-cover"
                                        onError={(e) => {
                                            (e.target as HTMLImageElement).style.display = 'none';
                                        }}
                                    />
                                </div>
                                <h1 className="text-2xl lg:text-3xl font-black text-white tracking-tighter font-jakarta shrink-0 truncate">{ticker}</h1>
                                <span className="text-xs text-slate-500 font-bold tracking-tight uppercase font-jakarta truncate max-w-[200px]">{liveQuote?.name || 'Loading...'}</span>
                                <FavoriteToggle ticker={ticker} name={liveQuote?.name} />
                            </div>

                            {/* Row 2: Desktop Price + Extended Badge */}
                            <div className="flex items-baseline gap-3 -mt-0.5 pl-[50px] lg:pl-[58px]">
                                <div className={`text-2xl font-black tracking-tighter tabular-nums leading-none ${pf.color}`}
                                    style={pf.style}>
                                    ${displayPrice?.toFixed(2) || '—'}
                                </div>
                                <div className={`text-sm font-bold tabular-nums tracking-tighter ${isPositive ? "text-emerald-500" : "text-rose-500"}`}>
                                    {displayChangePct > 0 ? "+" : ""}{displayChangePct?.toFixed(2)}%
                                </div>

                                {/* Extended Session Badge */}
                                {activeExtPrice > 0 && (
                                    <div className="flex items-center gap-2 px-2.5 py-0.5 rounded bg-slate-800/50 border border-slate-700/50 backdrop-blur-md">
                                        <div className={`w-1.5 h-1.5 rounded-full ${activeExtType.includes('PRE') ? 'bg-amber-500' : 'bg-indigo-500'} animate-pulse`} />
                                        <div className="flex items-baseline gap-2">
                                            <span className={`text-[11px] font-black uppercase tracking-widest ${activeExtType.includes('PRE') ? 'text-amber-400' : 'text-indigo-400'}`}>
                                                {activeExtLabel}
                                            </span>
                                            <span className="text-xs font-bold text-slate-200 tabular-nums">
                                                ${activeExtPrice.toFixed(2)}
                                            </span>
                                            <span className={`text-[11px] tabular-nums font-bold ${activeExtPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                                {activeExtPct > 0 ? "+" : ""}{activeExtPct.toFixed(2)}%
                                            </span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Guide Link + Sparkline */}
                        <div className="flex items-center gap-2 self-end mb-0.5 shrink-0">
                            <Link href="/how-it-works" className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-500/30 text-[11px] font-bold text-cyan-400 hover:text-white hover:border-cyan-400/50 hover:shadow-[0_0_16px_rgba(6,182,212,0.3)] transition-all duration-300 shadow-[0_0_8px_rgba(6,182,212,0.15)] bg-cyan-950/20">
                                <BookOpen className="w-3 h-3" />
                                GUIDE
                            </Link>

                            {/* Mini Sparkline Chart */}
                            {sparklinePath && (
                                <div className="flex items-center">
                                    <svg width="120" height="32" viewBox="0 0 120 32" className="opacity-70">
                                        <defs>
                                            <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor={sparklinePath.isUp ? '#10b981' : '#f43f5e'} stopOpacity="0.3" />
                                                <stop offset="100%" stopColor={sparklinePath.isUp ? '#10b981' : '#f43f5e'} stopOpacity="0" />
                                            </linearGradient>
                                        </defs>
                                        <polygon
                                            points={`0,32 ${sparklinePath.path} 120,32`}
                                            fill="url(#sparkGrad)"
                                        />
                                        <polyline
                                            points={sparklinePath.path}
                                            fill="none"
                                            stroke={sparklinePath.isUp ? '#10b981' : '#f43f5e'}
                                            strokeWidth="1.5"
                                            strokeLinejoin="round"
                                            strokeLinecap="round"
                                        />
                                    </svg>
                                </div>
                            )}
                        </div>
                    </div>
                    </div>


                    {/* Flow Radar Component */}
                    {isDataMissing ? (
                        <div className="space-y-6 animate-pulse">
                            {/* AI VERDICT Skeleton */}
                            <div className="p-6 bg-[#0d1829]/80 rounded-xl border border-white/5">
                                <div className="flex items-center gap-3 mb-4">
                                    <div className="w-10 h-10 rounded-full bg-slate-700" />
                                    <div className="flex-1">
                                        <div className="h-4 w-32 bg-slate-700 rounded mb-2" />
                                        <div className="h-3 w-48 bg-slate-700/50 rounded" />
                                    </div>
                                    <div className="h-8 w-24 bg-cyan-500/20 rounded-lg" />
                                </div>
                                <div className="h-12 bg-slate-700/50 rounded-lg mb-3" />
                                <div className="h-4 bg-slate-700/30 rounded w-3/4" />
                            </div>

                            {/* Options Grid Skeleton */}
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                {[1, 2, 3, 4].map((i) => (
                                    <div key={i} className="p-4 bg-[#0d1829]/80 rounded-xl border border-white/5">
                                        <div className="h-3 w-20 bg-slate-700 rounded mb-3" />
                                        <div className="h-6 w-16 bg-slate-700/70 rounded mb-2" />
                                        <div className="h-3 w-24 bg-slate-700/30 rounded" />
                                    </div>
                                ))}
                            </div>

                            {/* Chart Skeleton */}
                            <div className="p-6 bg-[#0d1829]/80 rounded-xl border border-white/5">
                                <div className="flex items-center justify-between mb-4">
                                    <div className="h-4 w-40 bg-slate-700 rounded" />
                                    <div className="flex gap-2">
                                        <div className="h-6 w-16 bg-slate-700/50 rounded" />
                                        <div className="h-6 w-16 bg-slate-700/50 rounded" />
                                    </div>
                                </div>
                                <div className="h-[300px] bg-gradient-to-b from-slate-800/50 to-slate-800/20 rounded-lg flex items-center justify-center">
                                    <Loader2 className="w-8 h-8 animate-spin text-cyan-500/50" />
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="min-h-[600px] animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <ErrorBoundary key={ticker} fallbackTitle="Flow Radar Error" fallbackMessage="An error occurred while loading the options flow analysis. Please retry.">
                            {/* [V11 → PERF] Progressive Rendering: render FlowRadar immediately.
                                FlowRadar internally handles currentPrice=0 with isLoading skeleton states.
                                Data fills in progressively as /api/live/ticker responds. */}
                            <FlowRadar
                                ticker={ticker}
                                rawChain={rawChain}
                                allExpiryChain={allExpiryChain}
                                gammaFlipLevel={gammaFlipLevel} netGex={liveQuote?.flow?.netGex} flipDirection={liveQuote?.flow?.flipDirection}
                                oiPcr={oiPcr}
                                maxPain={levels.maxPain}
                                callWall={levels.callWall}
                                putFloor={levels.putFloor}
                                levelsExpiration={levels.levelsExpiration}
                                levelsChainDate={levels.levelsChainDate}
                                currentPrice={displayPrice}
                                squeezeScore={liveQuote?.flow?.squeezeScore}
                                squeezeRisk={liveQuote?.flow?.squeezeRisk}
                                initialFlowData={initialFlowData}
                            />
                            </ErrorBoundary>
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}
