import type { ClosingNarrative as Narrative } from '@/lib/ai/closingReport';
import { Activity, Calendar, ChartNoAxesColumn, FileText, Target } from 'lucide-react';
import { renderClosingText } from './closingReportText';

const COPY = {
    ko: ['오늘 한 줄 판정', '무슨 일이 있었나', '왜', '그래서 지표는', '내일 볼 것', '리포트 읽기'],
    en: ["Today's verdict", 'What happened', 'Why', 'What the indicators mean', 'What to watch next', 'Read report'],
    ja: ['今日の判定', '何が起きたか', 'なぜ', '指標の意味', '次に注目すること', 'レポートを読む'],
};

type MacroIndicator = { key: string; symbol?: string; value: number; changePct: number };

export function closingMetrics(indicators: MacroIndicator[], locale: string) {
    const nasdaqLabel = locale === 'ko' ? '나스닥 종합' : locale === 'ja' ? 'ナスダック総合' : 'NASDAQ Composite';
    return ['S&P 500', 'NASDAQ', 'VIX'].flatMap(key => {
        const row = indicators.find(m => (m.key === key || (key === 'S&P 500' && m.key === 'S&P500')) && Number.isFinite(m.value));
        if (!row) return [];
        return [{
            key, sourceKey: row.key, label: key === 'NASDAQ' && row.symbol === '^IXIC' ? nasdaqLabel : key,
            valueText: row.value.toLocaleString(locale, { useGrouping: true, minimumFractionDigits: 2, maximumFractionDigits: 2 }),
            changePct: row.changePct,
        }];
    });
}

interface Props {
    narrative?: Narrative;
    summary?: string;
    locale: string;
    accent?: string;
    metrics?: MacroIndicator[];
    tickers?: ReadonlySet<string>;
}

export function ClosingNarrative({ narrative, summary, locale, accent = '#94a3b8', metrics = [], tickers }: Props) {
    const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    const copy = COPY[loc];
    const sections = [
        ['whatHappened', Activity], ['why', Target], ['indicators', ChartNoAxesColumn], ['watchNext', Calendar],
    ] as const;
    const paragraph = (index: number) => {
        const [field, Icon] = sections[index];
        return narrative && <section key={field} className="my-4">
            <h4 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-100">
                <Icon size={15} aria-hidden="true" />{copy[index + 1]}
                <span aria-hidden="true" className="h-px flex-1 bg-slate-700" />
            </h4>
            <p className="whitespace-pre-line text-[15px] leading-7 text-slate-200">{renderClosingText(narrative[field][loc], tickers)}</p>
        </section>;
    };
    return <div className="min-w-0 [overflow-wrap:anywhere]">
        <div className="rounded-lg border-l-4 bg-slate-900 p-3 sm:p-4" style={{ borderColor: accent }}>
            {narrative && <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-200">
                <FileText size={15} aria-hidden="true" />{copy[0]}
            </h4>}
            <p className="whitespace-pre-line text-xl font-bold leading-snug tracking-tight text-slate-50 sm:text-2xl">{renderClosingText(narrative?.verdict[loc] ?? summary ?? '', tickers)}</p>
            <div className="flex flex-wrap gap-x-1.5">
                {closingMetrics(metrics, loc).map(({ key, label, valueText }) => (
                    <span key={key} data-close-metric={key} className="mt-2 inline-flex flex-col rounded-md border border-slate-600 bg-slate-800 px-2 py-1">
                        <span className="text-[11px] font-bold tracking-wide text-slate-300">{label}</span>
                        <span className="text-sm font-bold tabular-nums text-slate-50">{valueText}</span>
                    </span>
                ))}
            </div>
        </div>
        {paragraph(0)}
        {narrative && <details>
            <summary className="cursor-pointer text-sm font-bold text-slate-200">
                {copy[5]}
            </summary>
            {paragraph(1)}{paragraph(2)}{paragraph(3)}
        </details>}
    </div>;
}
