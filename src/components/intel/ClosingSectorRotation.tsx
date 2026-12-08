import { SECTOR_APP_COPY } from '@/lib/app/intelSectorCopy';

type Row = { sector: string; change: string; changePct?: number };

export function closingSectorName(sector: string, locale: string) {
    const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    if (!sector) return '';
    const base = sector.split(/\s*[（(]/)[0].trim().toLowerCase();
    const id = Object.keys(SECTOR_APP_COPY.en).find(id => id === base || SECTOR_APP_COPY.en[id].name.toLowerCase() === base);
    return id ? SECTOR_APP_COPY[loc][id].name : sector;
}

function sectorChange(row: Row) {
    if (typeof row.changePct === 'number' && Number.isFinite(row.changePct)) {
        const value = row.changePct;
        return { value, display: `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(2)}%` };
    }
    const text = String(row.change ?? '').trim().replace(/[−－]/, '-').replace('＋', '+').replace('％', '%');
    const value = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?$/.test(text) ? parseFloat(text) : null;
    return { value, display: row.change };
}

function changeLabel({ value, display }: ReturnType<typeof sectorChange>) {
    if (value == null) return display;
    const color = value > 0 ? 'text-emerald-300' : value < 0 ? 'text-red-300' : 'text-slate-200';
    return <strong className={`font-bold tabular-nums ${color}`}>{display}</strong>;
}

export function ClosingSectorChange({ row }: { row: Row }) {
    return changeLabel(sectorChange(row));
}

export function ClosingSectorRotation({ groups, locale }: {
    groups: { label?: string; rows: Row[] }[];
    locale: string;
}) {
    const chartGroups = groups.map(({ label, rows }) => ({
        label, rows: rows.map(row => ({ sector: row.sector, ...sectorChange(row) })),
    }));
    const max = Math.max(0, ...chartGroups.flatMap(group => group.rows.map(row => Math.abs(row.value ?? 0))));
    return <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-900 p-3">
        {chartGroups.map(({ label, rows }, i) => <div key={i} className="space-y-2">
            {label && <h5 className="text-xs font-bold tracking-wide text-slate-300">{label}</h5>}
            {rows.map(({ sector, value, display }, j) => {
                const positive = value != null && value > 0;
                const negative = value != null && value < 0;
                const barColor = positive ? '#a4f4cf' : negative ? '#ffa2a2' : '#cad5e2';
                const width = max && value != null ? Math.abs(value) / max * 50 : 0;
                return <div key={j}>
                    <div className="flex items-baseline justify-between gap-2 text-sm" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                        <span className="min-w-0 font-medium text-slate-100 [overflow-wrap:anywhere]">{closingSectorName(sector, locale)}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-200">{changeLabel({ value, display })}</span>
                    </div>
                    {/* iOS 15.0–15.3 drops the Tailwind cascade layer, including its color variables. */}
                    <div aria-hidden="true" data-close-bar="" style={{
                        position: 'relative', marginTop: 4, height: 6, borderRadius: 9999, backgroundColor: '#314158',
                    }}>
                        <span style={{ position: 'absolute', top: -2, bottom: -2, left: '50%', width: 1, backgroundColor: '#cad5e2' }} />
                        <span style={{
                            position: 'absolute', top: 0, bottom: 0, [negative ? 'right' : 'left']: '50%',
                            width: `${width}%`, borderRadius: 9999, backgroundColor: barColor,
                        }} />
                    </div>
                </div>;
            })}
        </div>)}
    </div>;
}
