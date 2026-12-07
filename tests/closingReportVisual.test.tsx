import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClosingIndexCards } from '../src/components/intel/ClosingIndexCards';
import { renderToStaticMarkup } from 'react-dom/server';
import { closingMetrics, ClosingNarrative } from '../src/components/intel/ClosingNarrative';
import { closingSectorName, ClosingSectorChange, ClosingSectorRotation } from '../src/components/intel/ClosingSectorRotation';
import { closingTickers, renderClosingText } from '../src/components/intel/closingReportText';

const rendererSource = readFileSync(join(__dirname, '../src/components/intel/closingReportText.tsx'), 'utf8');
assert.equal(rendererSource.includes('(?<'), false, '구형 WKWebView의 번들 파싱');
assert.equal(readFileSync(join(__dirname, '../src/components/intel/ClosingVisuals.tsx'), 'utf8').includes('(?<'), false, '구형 WKWebView의 번들 파싱(그래픽 조각)');

const lines = [
    '2026-12-04 14:59 ET NVDA는 +2.56%, SPY는 −5.40bp, SNOW는 -0pp. 금리는 5.0220003%.',
    'At 2026-12-04 14:59 ET NVDA +2.56%, SPY −5.40bp, SNOW -0pp. Yield 5.0220003%.',
    '2026-12-04 14:59 ETにNVDAは+2.56%、SPYは−5.40bp、SNOWは-0pp。利回りは5.0220003%。',
];
const tickers = closingTickers(lines, [{ ticker: 'SPY' }]);

const render = (input: string, dates = false) => renderToStaticMarkup(<>{renderClosingText(input, tickers, dates)}</>);
for (const line of lines) {
    const markup = render(line);
    assert.equal(markup.replace(/<[^>]+>/g, ''), line.replace('5.0220003%', '5.02%'));
    for (const symbol of ['NVDA', 'SPY', 'SNOW']) assert.match(markup, new RegExp(`<strong[^>]*>${symbol}</strong>`));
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
    assert.match(html, /left:50%;width:50%;[^"]*background-color:#a4f4cf/);
    assert.match(html, /right:50%;width:25%;[^"]*background-color:#ffa2a2/);
    assert.equal((html.match(/;width:0%;/g) ?? []).length, 2);
    assert.ok(html.includes('unknown') && html.includes('—'));
    assert.doesNotMatch(html, /cyber_shield|truncate|ellipsis/);
}
console.log('ok - ko/en/ja 본문·티커·날짜·반올림, 구형 요약·결측 칩, 섹터 표시명·공유 0축');

const fromReport = closingTickers({
    newsImpact: { items: [{ impactChain: [{ indicator: 'PLTR' }, { indicator: 'ORCL' }, { indicator: 'VIX' }] }] },
    sectorRotation: { winners: [{ sector: 'XLF', leader: 'ADBE', reason: { en: 'IBM +2.15%' } }] },
    stocks: [{ ticker: 'BRK.B' }, { symbol: 'UBER' }],
}, [{ ticker: 'QQQ' }], [{ key: 'TLT' }]);
for (const symbol of ['PLTR', 'ORCL', 'MRVL', 'S', 'RGTI', 'XLF', 'ADBE', 'IBM', 'BRK.B', 'UBER', 'QQQ', 'TLT']) {
    assert.match(renderToStaticMarkup(<>{renderClosingText(symbol, fromReport)}</>), /<strong[^>]*>/, symbol);
}
assert.equal(renderToStaticMarkup(<>{renderClosingText('S&P 500, VIX, ETF, ET', fromReport)}</>), 'S&amp;P 500, VIX, ETF, ET');
for (const [changePct, change, display, color, bar] of [
    [-1.4, '+3.20%', '−1.40%', 'red', 'right'],
    [3.2, '-1.40%', '+3.20%', 'emerald', 'left'],
] as const) {
    const html = renderToStaticMarkup(<ClosingSectorRotation locale="en" groups={[{ rows: [{ sector: 'm7', change, changePct }] }]} />);
    assert.ok(html.includes(`text-${color}-300">${display}</strong>`));
    assert.ok(html.includes(`${bar}:50%;width:50%`));
    assert.ok(!html.includes(change));
    const detail = renderToStaticMarkup(<ClosingSectorChange row={{ sector: 'm7', change, changePct }} />);
    assert.ok(detail.includes(`text-${color}-300">${display}</strong>`));
}

// 2026-12-04 종가를 현물 근거와 대조한 서빙 행.
const savedIndices = [
    { key: 'S&P 500', value: 7297.07, changePct: -1.4705681186820734 },
    { key: 'NASDAQ', symbol: '^IXIC', value: 24186.78, changePct: -2.366443583958296 },
];
for (const spKey of ['S&P 500', 'S&P500']) {
    for (const [locale, nasdaq] of [['ko', '나스닥 종합'], ['en', 'NASDAQ Composite'], ['ja', 'ナスダック総合']]) {
        const indices = [{ ...savedIndices[0], key: spKey }, savedIndices[1]];
        const chip = renderToStaticMarkup(<ClosingNarrative metrics={indices} locale={locale} />);
        const tiles = renderToStaticMarkup(<ClosingIndexCards metrics={closingMetrics(indices, locale)} />);
        for (const html of [chip, tiles]) {
            const text = html.replace(/<[^>]*>/g, '');
            assert.ok(text.includes('S&amp;P 5007,297.07'), spKey);
            assert.ok(text.includes(nasdaq + '24,186.78'), nasdaq);
            assert.doesNotMatch(text, /NASDAQ 100|24,187/);
        }
    }
}
console.log('ok - WKWebView 소스, 응답·섹터 티커, 반대 부호 행, 12/4 칩·타일 및 구형 키');
