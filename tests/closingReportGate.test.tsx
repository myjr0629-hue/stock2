import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppClosingMacroTiles } from '../src/components/intel/AppClosingMacroTiles';
import { closingMetrics, ClosingNarrative } from '../src/components/intel/ClosingNarrative';
import { ClosingIndexCards } from '../src/components/intel/ClosingIndexCards';
import { closingTickers, renderClosingText } from '../src/components/intel/closingReportText';
import october from './fixtures/crossBriefServe.v4.json';

// 12/4 저장 응답의 원래 macroIndicators 행. 정수·한 자리 값도 같은 두 자리 규칙을 검증한다.
const indices = [
    { key: 'S&P 500', value: 7297.07, changePct: -1.4705681186820734, category: 'equity' },
    { key: 'NASDAQ', value: 24186.78, changePct: -2.366443583958296, category: 'equity' },
];
const legacyRows = [{ ...indices[0], key: 'S&P500', value: 7000 }, { ...indices[1], value: 24000.1 }];
for (const [locale, nasdaq] of [['ko', '나스닥 종합'], ['en', 'NASDAQ Composite'], ['ja', 'ナスダック総合']]) {
    for (const [rows, sp, composite] of [
        [indices, '7,297.07', '24,186.78'],
        [legacyRows, '7,000.00', '24,000.10'],
    ] as const) {
        for (const component of [
            <ClosingNarrative metrics={rows} locale={locale} />,
            <AppClosingMacroTiles indicators={rows} locale={locale} />,
        ]) {
            const text = renderToStaticMarkup(component).replace(/<[^>]*>/g, '');
            assert.ok(text.includes('S&amp;P 500' + sp), locale);
            assert.ok(text.includes(nasdaq + composite), locale);
        }
    }
}
console.log('ok - 12/4 앱 판정 칩·지수 타일 ko/en/ja, 구형 키와 두 자리 고정');

for (const changePct of [0, -0, 1.25, -1.25]) {
    const metrics = closingMetrics([{ ...indices[0], changePct }], 'ko');
    const html = renderToStaticMarkup(<ClosingIndexCards metrics={metrics} />);
    if (changePct === 0) {
        assert.match(html, /text-slate-300">0\.00%</);
        assert.doesNotMatch(html, /<svg|emerald|rose|[+-]0\.00%/);
    } else {
        assert.ok(html.includes(changePct > 0 ? 'lucide-trending-up' : 'lucide-trending-down'));
        assert.ok(html.includes(changePct > 0 ? 'text-emerald-400">+1.25%' : 'text-rose-400">-1.25%'));
    }
}
console.log('ok - 웹 지수 타일 상승·하락·보합·음의 0');

const { structured, optionLevels, macroIndicators, date } = october.brief;
assert.equal(date, '2026-10-09');
const tickers = closingTickers(structured, optionLevels, macroIndicators);
const render = (value: string) => renderToStaticMarkup(<>{renderClosingText(value, tickers)}</>);
const impact = structured.newsImpact.items.find(item => item.impact.en.includes('AI infrastructure demand'))!;
assert.ok(render(impact.impact.en).includes('AI infrastructure demand'));
const reason = structured.sectorRotation.winners.find(row => row.reason.en.includes('IBM security pact'))!.reason;
for (const line of Object.values(reason)) {
    for (const ticker of ['ZS', 'IBM']) assert.ok(render(line).includes('>' + ticker + '</strong>'), line);
}
for (const ticker of ['AI', 'ON', 'ALL', 'NOW', 'IT', 'A', 'NET', 'TEAM']) {
    assert.equal(render(ticker + ' infrastructure'), ticker + ' infrastructure');
    for (const term of ['$' + ticker, '(' + ticker + ')', '（' + ticker + '）', ticker + ' −2.15%', ticker + ' $100.00', ticker + ' 12.50']) {
        assert.ok(render(term).includes('>' + ticker + '</strong>'), term);
    }
}
const legacyRotation = closingTickers({ sectorRotation: { reason: 'QZZZX +1.5%, QZZZY unquoted' } });
assert.ok(legacyRotation.has('QZZZX'));
assert.ok(!legacyRotation.has('QZZZY'));
assert.equal(render('GAIN XIBM (UNKNOWN) 14:59 ET'), 'GAIN XIBM (UNKNOWN) 14:59 ET');
console.log('ok - 10/9 AI 일반 문맥, 세 언어 ZS·IBM, 동형어의 가격·등락률·괄호·캐시태그');
