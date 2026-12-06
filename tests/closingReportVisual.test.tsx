import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClosingNarrative } from '../src/components/intel/ClosingNarrative';
import { closingSectorName, ClosingSectorRotation } from '../src/components/intel/ClosingSectorRotation';
import { closingTickers, renderClosingText } from '../src/components/intel/closingReportText';

const lines = [
    '2026-12-04 14:59 ET NVDA는 +2.56%, SPY는 −5.40bp, SNOW는 -0pp. 금리는 5.0220003%.',
    'At 2026-12-04 14:59 ET NVDA +2.56%, SPY −5.40bp, SNOW -0pp. Yield 5.0220003%.',
    '2026-12-04 14:59 ETにNVDAは+2.56%、SPYは−5.40bp、SNOWは-0pp。利回りは5.0220003%。',
];
const tickers = closingTickers(lines, [{ ticker: 'SPY' }]);
assert.deepEqual([...tickers].sort(), ['NVDA', 'SNOW', 'SPY']);
const render = (input: string, dates = false) => renderToStaticMarkup(<>{renderClosingText(input, tickers, dates)}</>);
for (const line of lines) {
    const markup = render(line);
    assert.equal(markup.replace(/<[^>]+>/g, ''), line.replace('5.0220003%', '5.02%'));
    for (const symbol of tickers) assert.match(markup, new RegExp(`<strong[^>]*>${symbol}</strong>`));
    assert.match(markup, /text-emerald-300">\+2.56%<\/strong>/);
    assert.match(markup, /text-red-300">−5.40bp<\/strong>/);
    assert.match(markup, /text-slate-200">-0pp<\/strong>/);
    assert.ok(markup.includes('2026-12-04 14:59 ET'));
    assert.match(render(line, true), /<span[^>]*>2026-12-04 14:59 ET<\/span>/);
}
assert.match(render('＋1.2％'), /text-emerald-300">＋1.2％</);
assert.match(render('－2 BP'), /text-red-300">－2 BP</);
assert.equal(render('3-5%'), '3-5%');
const clock = '2026-12-04T14:59:00.123456Z';
assert.equal(render(clock), clock);
assert.equal(render('NVDA1 XXNVDA VIX ETF 14:59'), 'NVDA1 XXNVDA VIX ETF 14:59');
assert.equal(render('1.23456 / 1,234.567890 / -5.555555'), '1.23456 / 1,234.57 / -5.56');
assert.match(render('+0bp -2.0 pp +3bps +0.000000%'), /text-red-300">-2.0 pp</);
assert.match(render('+3bps'), /text-emerald-300">\+3bps</);
const metrics = [{ key: 'S&P 500', value: 7297.07, changePct: -2 }, { key: 'NASDAQ', value: NaN, changePct: 1 }, { key: 'VIX', value: 0, changePct: 0 }];
const legacy = renderToStaticMarkup(<ClosingNarrative locale="en" summary="SPY +2%" tickers={tickers} metrics={metrics} />);
assert.match(legacy, /7,297.07/);
assert.match(legacy, /data-close-metric="VIX"/);
assert.doesNotMatch(legacy, /NASDAQ|<details|Today's verdict/);
const groups = [{ label: 'LEADERS', rows: [{ sector: 'cyber_shield', change: '+2%' }] },
    { label: 'LAGGARDS', rows: [{ sector: 'silicon_core', change: '-1%' }, { sector: 'unknown', change: '—' }, { sector: 'm7', change: '0%' }] }];
for (const [locale, label] of [['ko', '사이버 쉴드'], ['en', 'Cyber Shield'], ['ja', 'サイバーシールド']]) {
    assert.equal(closingSectorName('Cyber Shield (AI Security & Zero Trust)', locale), label);
    const html = renderToStaticMarkup(<ClosingSectorRotation groups={groups} locale={locale} />);
    assert.ok(html.includes(label));
    assert.match(html, /left-1\/2 bg-emerald-300" style="width:50%"/);
    assert.match(html, /right-1\/2 bg-red-300" style="width:25%"/);
    assert.equal((html.match(/style="width:0%"/g) ?? []).length, 2);
    assert.ok(html.includes('unknown') && html.includes('—'));
    assert.doesNotMatch(html, /cyber_shield|truncate|ellipsis/);
}
console.log('ok - ko/en/ja 본문·티커·날짜·반올림, 구형 요약·결측 칩, 섹터 표시명·공유 0축');
