import { yieldChangeBp } from '@/lib/yieldChange';
import { closingMetrics } from './ClosingNarrative';
import { moveColor } from './ClosingVisuals';

// Category glyphs for the macro grid — line icons (Lucide-style) so each indicator
// reads at a glance instead of as a wall of text (volatility/equity/bond/commodity/fx).
export function MacroIcon({ category, size = 12 }: { category: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (category) {
    case 'volatility': return (<svg {...common}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>);
    case 'equity': return (<svg {...common}><line x1="6" y1="20" x2="6" y2="14" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="18" y1="20" x2="18" y2="10" /></svg>);
    case 'bond': return (<svg {...common}><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>);
    case 'commodity': return (<svg {...common}><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" /></svg>);
    case 'fx': return (<svg {...common}><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>);
    default: return (<svg {...common}><circle cx="12" cy="12" r="9" /></svg>);
  }
}

type MacroTile = { key: string; value: number; changePct: number; category: string; symbol?: string };

export function AppClosingMacroTiles({ indicators, locale }: { indicators: MacroTile[]; locale: string }) {
  const metrics = closingMetrics(indicators, locale);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '7px' }}>
      {indicators.map((m, i) => {
        const metric = metrics.find(row => row.sourceKey === m.key);
        // 금리(10Y)는 값에 %, 변화는 bp — 수익률의 상대 %(▲1.08%)는 «+1.08%p»로 읽힌다
        const bp = m.key === 'US 10Y' ? yieldChangeBp({ level: m.value, chgPct: m.changePct }) : null;
        const up = bp != null ? bp >= 0 : m.changePct >= 0;
        const flat = bp != null ? bp === 0 : Math.abs(m.changePct) < 0.005;
        // VIX 는 오르면 위험 — 상승을 붉게(대표 12/8 캡처: 하락장에서 VIX ▲ 가 초록이라 «좋은 신호»로 읽힘)
        const good = bp != null ? up : moveColor(m.key, m.changePct) === '#10b981';
        const c = flat ? 'var(--text-muted)' : good ? '#10b981' : '#ef4444';
        const val = metric?.valueText ?? (m.key === 'US 10Y' ? `${m.value.toFixed(2)}%`
          : Math.abs(m.value) >= 1000
          ? m.value.toLocaleString(undefined, { maximumFractionDigits: 0 })
          : m.value.toLocaleString(undefined, { maximumFractionDigits: 2 }));
        return (
          <div key={i} style={{
            display: 'flex', alignItems: 'center', flexWrap: metric ? 'wrap' : 'nowrap', gap: '8px',
            padding: '8px 10px', borderRadius: '11px',
            background: flat ? 'rgba(255,255,255,0.025)' : good ? 'rgba(16,185,129,0.05)' : 'rgba(239,68,68,0.045)',
            border: '1px solid transparent',
            borderLeft: `2.5px solid ${c}`
          }}>
            <div style={{ width: 24, height: 24, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: c, background: flat ? 'rgba(255,255,255,0.05)' : good ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.10)' }}>
              <MacroIcon category={m.category} size={13} />
            </div>
            <div style={{ minWidth: metric ? 'min-content' : 0, flex: 1 }}>
              <div style={{ fontSize: '9px', color: 'var(--text-muted)', fontWeight: 700, letterSpacing: '0.02em', whiteSpace: metric ? 'normal' : 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{metric?.label ?? (/=F$/i.test(m.symbol ?? '') ? m.symbol : m.key)}</div>
              <div style={{ fontSize: '13.5px', color: 'var(--text)', fontWeight: 800, fontFamily: 'var(--font-mono, monospace)', lineHeight: 1.2 }}>{val}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
              <span style={{ fontSize: '8px', color: c, lineHeight: 1 }}>{flat ? '' : up ? '▲' : '▼'}</span>
              <span style={{ fontSize: '10px', color: c, fontWeight: 800, fontFamily: 'var(--font-mono, monospace)' }}>{bp != null ? `${Math.abs(bp)}bp` : `${Math.abs(m.changePct).toFixed(2)}%`}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
