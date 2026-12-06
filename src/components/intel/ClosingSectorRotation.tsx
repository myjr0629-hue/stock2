import { SECTOR_APP_COPY } from '@/lib/app/intelSectorCopy';
import { renderClosingText } from './closingReportText';

type Row = { sector: string; change: string; changePct?: number };

export function closingSectorName(sector: string, locale: string) {
    const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    if (!sector) return '';
    const base = sector.split(/\s*[（(]/)[0].trim().toLowerCase();
    const id = Object.keys(SECTOR_APP_COPY.en).find(id => id === base || SECTOR_APP_COPY.en[id].name.toLowerCase() === base);
    return id ? SECTOR_APP_COPY[loc][id].name : sector;
}

function chartValue(row: Row) {
    if (typeof row.changePct === 'number' && Number.isFinite(row.changePct)) return row.changePct;
    const text = String(row.change ?? '').trim().replace('−', '-');
    return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?$/.test(text) ? parseFloat(text) : null;
}

export function ClosingSectorRotation({ groups, locale, useNumericChange = false }: {
    groups: { label?: string; rows: Row[] }[];
    locale: string;
    useNumericChange?: boolean;
}) {
    const max = Math.max(0, ...groups.flatMap(group => group.rows.map(row => Math.abs(chartValue(row) ?? 0))));
    return <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-900 p-3">
        {groups.map(({ label, rows }, i) => <div key={i} className="space-y-2">
            {label && <h5 className="text-xs font-bold tracking-wide text-slate-300">{label}</h5>}
            {rows.map((row, j) => {
                const value = chartValue(row);
                const display = useNumericChange && value != null && Number.isFinite(row.changePct)
                    ? `${value >= 0 ? '+' : ''}${value.toFixed(2)}%` : row.change;
                const positive = value != null && value > 0;
                const width = max && value != null ? Math.abs(value) / max * 50 : 0;
                return <div key={j}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="min-w-0 font-medium text-slate-100 [overflow-wrap:anywhere]">{closingSectorName(row.sector, locale)}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-200">{renderClosingText(display ?? '')}</span>
                    </div>
                    <div aria-hidden="true" data-close-bar="" className="relative mt-1 h-1.5 rounded-full bg-slate-700">
                        <span className="absolute -inset-y-0.5 left-1/2 w-px bg-slate-300" />
                        <span className={`absolute inset-y-0 rounded-full ${positive ? 'left-1/2 bg-emerald-300' : 'right-1/2 bg-red-300'}`} style={{ width: `${width}%` }} />
                    </div>
                </div>;
            })}
        </div>)}
    </div>;
}
