import { TrendingDown, TrendingUp } from 'lucide-react';
import type { closingMetrics } from './ClosingNarrative';

const tones = {
    down: { frame: 'border-rose-500/20', background: 'rgba(239,68,68,0.06)', text: 'text-rose-400', bar: 'from-rose-500/60 to-rose-400', Icon: TrendingDown },
    up: { frame: 'border-emerald-500/20', background: 'rgba(34,197,94,0.06)', text: 'text-emerald-400', bar: 'from-emerald-500/60 to-emerald-400', Icon: TrendingUp },
    flat: { frame: 'border-slate-500/20', background: 'rgba(148,163,184,0.06)', text: 'text-slate-300', bar: '', Icon: null },
};

export function ClosingIndexCards({ metrics }: { metrics: ReturnType<typeof closingMetrics> }) {
    const indices = metrics.filter(m => m.key !== 'VIX');
    if (!indices.length) return null;
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {indices.map((idx) => {
                const tone = idx.changePct > 0 ? tones.up : idx.changePct < 0 ? tones.down : tones.flat;
                const barWidth = Math.min(Math.abs(idx.changePct) * 20, 100);
                return (
                    <div key={idx.key} className={`p-4 rounded-xl border ${tone.frame}`} style={{ background: tone.background }}>
                        <div className="flex items-center justify-between mb-1">
                            <span className="text-[12px] font-bold text-slate-300 tracking-wider">{idx.label}</span>
                            {tone.Icon && <tone.Icon className={`w-4 h-4 ${tone.text}`} />}
                        </div>
                        <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-[22px] font-black text-white font-mono">{idx.valueText}</span>
                            <span className={`text-[14px] font-bold font-mono ${tone.text}`}>
                                {idx.changePct > 0 ? '+' : ''}{idx.changePct.toFixed(2)}%
                            </span>
                        </div>
                        <div className="mt-2 h-1.5 rounded-full bg-white/5 overflow-hidden">
                            <div className={`h-full rounded-full transition-all duration-700 bg-gradient-to-r ${tone.bar}`}
                                style={{ width: `${barWidth}%` }} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
