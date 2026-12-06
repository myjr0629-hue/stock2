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
                const bar = positive ? 'left-1/2 bg-emerald-300' : negative ? 'right-1/2 bg-red-300' : 'left-1/2 bg-slate-300';
                const width = max && value != null ? Math.abs(value) / max * 50 : 0;
                return <div key={j}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="min-w-0 font-medium text-slate-100 [overflow-wrap:anywhere]">{closingSectorName(sector, locale)}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-200">{changeLabel({ value, display })}</span>
                    </div>
                    <div aria-hidden="true" data-close-bar="" className="relative mt-1 h-1.5 rounded-full bg-slate-700">
                        <span className="absolute -inset-y-0.5 left-1/2 w-px bg-slate-300" />
                        <span className={`absolute inset-y-0 rounded-full ${bar}`} style={{ width: `${width}%` }} />
                    </div>
                </div>;
            })}
        </div>)}
    </div>;
}
