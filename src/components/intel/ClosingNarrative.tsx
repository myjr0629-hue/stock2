import type { ClosingNarrative as Narrative } from '@/lib/ai/closingReport';
import { Activity, Calendar, ChartNoAxesColumn, FileText, Target } from 'lucide-react';
import { renderClosingText } from './closingReportText';
import { EventTimeline, IndexMoveBars, SentenceStack, VixRatioGauge, isCashIndexRow, moveColor, type CloseEvent } from './ClosingVisuals';

const COPY = {
    ko: ['오늘 한 줄 판정', '무슨 일이 있었나', '왜', '그래서 지표는', '내일 볼 것', '리포트 읽기'],
    en: ["Today's verdict", 'What happened', 'Why', 'What the indicators mean', 'What to watch next', 'Read report'],
    ja: ['今日の判定', '何が起きたか', 'なぜ', '指標の意味', '次に注目すること', 'レポートを読む'],
};

type MacroIndicator = { key: string; symbol?: string; basis?: string; value: number; changePct: number };

export function closingMetrics(indicators: MacroIndicator[], locale: string) {
    const nasdaqLabel = locale === 'ko' ? '나스닥 종합' : locale === 'ja' ? 'ナスダック総合' : 'NASDAQ Composite';
    return ['S&P 500', 'NASDAQ', 'VIX'].flatMap(key => {
        // 옛 생성기는 현물이 없으면 선물(ES=F 등)을 같은 키에 저장했다 — 선물 기호면 현물 칸에 쓰지 않는다
        // 선물 기호·근거 없는 옛 저장본(basis:'unverified') 지수 줄은 현물 칸에 쓰지 않는다(관문 12/8)
        const row = indicators.find(m => (m.key === key || (key === 'S&P 500' && m.key === 'S&P500')) && Number.isFinite(m.value) && isCashIndexRow(m));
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
    events?: CloseEvent[];
    vixTerm?: { vix: number; vix3m: number; ratio: number; state: string } | null;
}

export function ClosingNarrative({ narrative, summary, locale, accent = '#94a3b8', metrics = [], tickers, events = [], vixTerm }: Props) {
    const loc = locale === 'ko' || locale === 'ja' ? locale : 'en';
    const copy = COPY[loc];
    const render = (s: string) => renderClosingText(s, tickers);
    const sections = [
        ['whatHappened', Activity], ['why', Target], ['indicators', ChartNoAxesColumn], ['watchNext', Calendar],
    ] as const;
    const paragraph = (index: number) => {
        const [field, Icon] = sections[index];
        if (!narrative) return null;
        return <section key={field} style={{ margin: '18px 0 0' }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontSize: 13, fontWeight: 800, color: '#f1f5f9' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 7, background: 'rgba(148,163,184,0.12)', color: accent, flexShrink: 0 }}>
                    <Icon size={14} aria-hidden="true" />
                </span>
                {copy[index + 1]}
                <span aria-hidden="true" style={{ height: 1, flex: 1, background: 'rgba(148,163,184,0.25)' }} />
            </h4>
            {field === 'indicators' && vixTerm && <VixRatioGauge term={vixTerm} locale={loc} />}
            {field === 'watchNext' && <EventTimeline events={events} locale={loc} />}
            <div style={{ whiteSpace: 'pre-line' }}>
                <SentenceStack text={narrative[field][loc]} render={render} accent={accent} />
            </div>
        </section>;
    };
    const chips = closingMetrics(metrics, loc);
    return <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <div style={{ borderRadius: 12, borderLeft: `4px solid ${accent}`, background: 'rgba(15,23,42,0.9)', padding: '14px 14px 12px' }}>
            {narrative && <h4 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>
                <FileText size={15} aria-hidden="true" />{copy[0]}
            </h4>}
            <p style={{ margin: 0, whiteSpace: 'pre-line', fontSize: 20, fontWeight: 800, lineHeight: 1.4, letterSpacing: '-0.01em', color: '#f8fafc' }}>{render(narrative?.verdict[loc] ?? summary ?? '')}</p>
            {chips.length > 0 && <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                {chips.map(({ key, label, valueText, changePct }) => {
                    const c = moveColor(key, changePct);
                    return (
                        <span key={key} data-close-metric={key} style={{ display: 'inline-flex', flexDirection: 'column', flex: '1 1 0', minWidth: 0, borderRadius: 8, border: '1px solid rgba(148,163,184,0.3)', background: 'rgba(30,41,59,0.9)', padding: '4px 9px', marginRight: 0 }}>
                            <span style={{ display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.02em', color: '#cbd5e1' }}>{label}</span>
                            <span style={{ display: 'block', fontSize: 14, fontWeight: 800, color: '#f8fafc', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                {valueText}{Number.isFinite(changePct) && <span style={{ display: 'block', fontSize: 12, color: c }}>{changePct > 0 ? '▲' : changePct < 0 ? '▼' : ''}{Math.abs(changePct).toFixed(2)}%</span>}
                            </span>
                        </span>
                    );
                })}
            </div>}
            <IndexMoveBars indicators={metrics} locale={loc} />
        </div>
        {paragraph(0)}
        {narrative && <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 8, background: 'rgba(148,163,184,0.12)', fontSize: 13, fontWeight: 800, color: '#e2e8f0' }}>
                {copy[5]}
            </summary>
            {paragraph(1)}{paragraph(2)}{paragraph(3)}
        </details>}
    </div>;
}
