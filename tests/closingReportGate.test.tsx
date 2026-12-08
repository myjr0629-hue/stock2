import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toServedPayload } from '../src/lib/ai/crossBriefServe';
import { ClosingSectorRotation } from '../src/components/intel/ClosingSectorRotation';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppClosingMacroTiles } from '../src/components/intel/AppClosingMacroTiles';
import { closingMetrics, ClosingNarrative } from '../src/components/intel/ClosingNarrative';
import { ClosingIndexCards } from '../src/components/intel/ClosingIndexCards';
import { closingTickers, renderClosingText } from '../src/components/intel/closingReportText';
import october from './fixtures/crossBriefServe.v4.json';

// 12/4 저장값과 현물 근거를 확인한 서빙 행. 정수·한 자리 값도 두 자리로 표시한다.
const indices = [
    { key: 'S&P 500', value: 7297.07, changePct: -1.4705681186820734, category: 'equity' },
    { key: 'NASDAQ', symbol: '^IXIC', value: 24186.78, changePct: -2.366443583958296, category: 'equity' },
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

test('같은 NASDAQ 키의 구형 저장본과 근거 있는 현물 종가를 서빙부터 구분한다', () => {
    const date = '2026-12-04';
    const cash = { symbol: '^IXIC', sessionDate: date, price: 24186.78, changePct: indices[1].changePct };
    for (const source of ['v2', 'v3', 'v4'] as const) {
        for (const [value, evidence, confirmed] of [
            [20456.75, undefined, false],
            [20456.75, cash, false],
            [cash.price, { ...cash, symbol: 'NQ=F' }, false],
            [cash.price, { ...cash, changePct: 0 }, false],
            [cash.price, { ...cash, sessionDate: '2026-12-03' }, false],
            [cash.price, cash, true],
        ] as const) {
            const brief = { date, macroIndicators: [{ key: 'NASDAQ', category: 'equity', value, changePct: cash.changePct }], reportEvidence: evidence && { regularClose: { nasdaq: evidence } } };
            const { macroIndicators } = toServedPayload({ source, date, brief });
            for (const [locale, composite] of [['ko', '나스닥 종합'], ['en', 'NASDAQ Composite'], ['ja', 'ナスダック総合']]) {
                const label = confirmed ? composite : 'NASDAQ';
                const formatted = value === cash.price ? '24,186.78' : '20,456.75';
                const metrics = closingMetrics(macroIndicators, locale);
                if (!confirmed) {
                    // 현물 근거와 맞지 않는 줄(근거 없음·값/날짜/기호 불일치 — 10/23 이전 생성기는 선물을 같은 키에 넣었다) — 판정 칩·지수 카드는 현물처럼 그리지 않는다
                    assert.equal(macroIndicators[0].basis, 'unverified');
                    assert.equal(metrics.length, 0);
                    const chip = renderToStaticMarkup(<ClosingNarrative metrics={macroIndicators} locale={locale} />).replace(/<[^>]*>/g, '');
                    assert.ok(!chip.includes(formatted), chip);
                    const tiles = renderToStaticMarkup(<AppClosingMacroTiles indicators={macroIndicators} locale={locale} />).replace(/<[^>]*>/g, '');
                    assert.ok(tiles.includes('NASDAQ'), tiles);   // 기존 매크로 타일 칸은 그대로 둔다(칸 숨김 금지)
                    continue;
                }
                for (const component of [
                    <ClosingNarrative metrics={macroIndicators} locale={locale} />,
                    <AppClosingMacroTiles indicators={macroIndicators} locale={locale} />,
                    <ClosingIndexCards metrics={metrics} />,
                ]) {
                    const text = renderToStaticMarkup(component).replace(/<[^>]*>/g, '');
                    assert.ok(text.includes(label + formatted), text);
                }
            }
        }
    }
});

test('스타일시트가 없어도 섹터 0축과 양·음 막대의 위치·폭·색이 남는다', () => {
    const html = renderToStaticMarkup(<ClosingSectorRotation locale="ko" groups={[{ rows: [
        { sector: 'm7', change: '+2%' }, { sector: 'm7', change: '-1%' }, { sector: 'm7', change: '0%' },
    ] }]} />);
    const tracks = [...html.matchAll(/<div[^>]*data-close-bar=""([^>]*)><span([^>]*)><\/span><span([^>]*)>/g)];
    assert.equal(tracks.length, 3);
    for (const [index, [, track, axis, fill]] of tracks.entries()) {
        assert.match(track, /position:relative/);
        assert.match(track, /height:6px/);
        assert.match(axis, /position:absolute/);
        assert.match(axis, /left:50%/);
        assert.match(axis, /width:1px/);
        assert.match(axis, /top:-2px/);
        assert.match(axis, /bottom:-2px/);
        assert.match(fill, /position:absolute/);
        assert.match(fill, /top:0/);
        assert.match(fill, /bottom:0/);
        assert.ok(fill.includes(index === 1 ? 'right:50%' : 'left:50%'));
        assert.ok(fill.includes('width:' + [50, 25, 0][index] + '%'));
        for (const element of [track, axis, fill]) assert.match(element, /background-color:#[a-f0-9]{6}/i);
    }
    assert.notEqual(tracks[0][3].match(/background-color:(#[a-f0-9]+)/i)?.[1], tracks[1][3].match(/background-color:(#[a-f0-9]+)/i)?.[1]);
});

test('12/4 영문 동사·일본어 조사 뒤 등락률을 티커 문맥으로 인식한다', () => {
    for (const [symbol, line] of [['ARM', 'ARM lost 10.15%'], ['SNOW', 'SNOWの+3.38%']]) {
        const html = render(line);
        assert.ok(html.includes('>' + symbol + '</strong>'), line);
        assert.equal(html.replace(/<[^>]*>/g, ''), line);
    }
    for (const line of ['AI lost momentum', 'AI lost 10 customers', 'AIの需要', 'ARM lost 10.15 dollars']) {
        assert.equal(render(line), line);
    }
});

test('12/8 관문: S&P·다우 현물 기호, Russell(RTY=F) 막대 제외, VIX 색은 VIX 숫자에만', () => {
    const date = '2026-12-07';
    const spx = { symbol: '^GSPC', sessionDate: date, price: 7222.54, changePct: -1.02 };
    const dow = { symbol: '^DJI', sessionDate: date, price: 50420.61, changePct: -0.67 };
    const brief = { date, reportEvidence: { regularClose: { spx, dow } }, macroIndicators: [
        { key: 'S&P 500', value: spx.price, changePct: spx.changePct }, { key: 'DOW', value: dow.price, changePct: dow.changePct },
        { key: 'Russell 2K', value: 2727, changePct: -1.69 }, { key: 'VIX', value: 23.26, changePct: 7.34 }] };
    const { macroIndicators } = toServedPayload({ source: 'v3', date, brief });
    assert.equal(macroIndicators[0].symbol, '^GSPC');
    assert.equal(macroIndicators[1].symbol, '^DJI');
    const html = renderToStaticMarkup(<ClosingNarrative metrics={macroIndicators} locale="en" />);
    assert.match(html, /data-close-index-bars/);
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /Russell/);
    const color = (t: string) => (render(t).match(/text-(emerald|red)-300">([^<]*)</g) ?? []).join(' ');
    assert.match(color('VIX +3%에도 나스닥은 +1% 상승했다.'), /red-300">\+3%.*emerald-300">\+1%/);
    assert.match(color('VIX +3.00%、日経平均は-1.00%。'), /red-300">\+3.00%.*red-300">-1.00%/);
    assert.match(color('VIX (near-term fear gauge) rose +7.34% to 23.26'), /red-300">\+7.34%/);
    assert.match(color('VIX 하락과 함께 반도체는 +1%'), /emerald-300">\+1%/);
    assert.match(color('VIX, a fear gauge, rose +7.34%'), /red-300">\+7.34%/);
    // 원본이 NQ=F 를 밝힌 줄은 값이 같아도 현물로 덮어쓰지 않는다 · 근거와 다른 지수 줄은 미확인
    const nq = { symbol: '^IXIC', sessionDate: date, price: 23826.04, changePct: -1.49 };
    const served = toServedPayload({ source: 'v3', date, brief: { date, reportEvidence: { regularClose: { nasdaq: nq, spx } }, macroIndicators: [
        { key: 'NASDAQ', symbol: 'NQ=F', value: nq.price, changePct: nq.changePct }, { key: 'S&P 500', value: 100, changePct: 1 }] } }).macroIndicators;
    assert.equal(served[0].symbol, 'NQ=F');
    const claimed = toServedPayload({ source: 'v3', date, brief: { date, reportEvidence: { regularClose: { nasdaq: { ...nq, price: 100 } } }, macroIndicators: [
        { key: 'NASDAQ', symbol: '^IXIC', value: 27366.17, changePct: 1 }] } }).macroIndicators;
    assert.equal(claimed[0].basis, 'unverified'); assert.equal(claimed[0].symbol, undefined);
    assert.match(color('VIX rose as much as +7.34%'), /red-300">\+7.34%/);
    assert.match(color('The VIX fell as stocks gained +1.25%.'), /emerald-300">\+1.25%/);
    assert.match(color('VIX as of the close: +7.34%'), /red-300">\+7.34%/);
    assert.equal(served[1].basis, 'unverified');
    assert.equal(closingMetrics(served, 'ko').filter(m => m.key !== 'VIX').length, 0);
});

