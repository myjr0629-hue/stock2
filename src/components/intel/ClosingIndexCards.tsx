import { TrendingDown, TrendingUp } from 'lucide-react';
import type { closingMetrics } from './ClosingNarrative';

export function ClosingIndexCards({ metrics }: { metrics: ReturnType<typeof closingMetrics> }) {
    const indices = metrics.filter(m => m.key !== 'VIX');
    if (!indices.length) return null;
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {indices.map((idx) => {
                const isNeg = idx.changePct < 0;
                const pctAbs = Math.abs(idx.changePct);
                const barWidth = Math.min(pctAbs * 20, 100);
                return (
                    <div key={idx.key} className={`p-4 rounded-xl border ${isNeg ? 'border-rose-500/20' : 'border-emerald-500/20'}`}
                        style={{ background: isNeg ? 'rgba(239,68,68,0.06)' : 'rgba(34,197,94,0.06)' }}>
                        <div className="flex items-center justify-between mb-1">
                            <span className="text-[12px] font-bold text-slate-300 tracking-wider">{idx.label}</span>
                            {isNeg ? <TrendingDown className="w-4 h-4 text-rose-400" /> : <TrendingUp className="w-4 h-4 text-emerald-400" />}
                        </div>
                        <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-[22px] font-black text-white font-mono">
                                {idx.valueText}
                            </span>
                            <span className={`text-[14px] font-bold font-mono ${isNeg ? 'text-rose-400' : 'text-emerald-400'}`}>
                                {isNeg ? '' : '+'}{idx.changePct.toFixed(2)}%
                            </span>
                        </div>
                        {/* Mini change bar */}
                        <div className="mt-2 h-1.5 rounded-full bg-white/5 overflow-hidden">
                            <div className={`h-full rounded-full transition-all duration-700 ${isNeg ? 'bg-gradient-to-r from-rose-500/60 to-rose-400' : 'bg-gradient-to-r from-emerald-500/60 to-emerald-400'}`}
                                style={{ width: `${barWidth}%` }} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
