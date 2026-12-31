import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readClosingMoves } from '../src/lib/ai/closingMoves';
import { moveKey } from '../src/lib/ai/moveEvidence';
import { closingReportProblems } from '../src/lib/ai/closingReport';
import { buildGenerationGuard, evaluateServedV4, selectServedBrief } from '../src/lib/ai/crossBriefServe';
import * as C from '../scripts/lambda-cross-sector/closingReport';

const day = '2026-12-22', now = new Date(day + 'T22:04:00Z');
const chips = 'NVDA MU TSM ARM MRVL INTC SNDK AVGO QCOM AMAT'.split(' ');
const title = 'Chip stocks fall after House passes bill tightening AI export controls';
const cash = { spx: { sessionDate: day, changePct: -0.42 }, nasdaq: { sessionDate: day, changePct: -1.08 } };
const market = C.newsEvidence([{ title: 'Oil falls', publishedAt: day + 'T17:00:00Z', source: 'Wire' }], day, now);
function doc(ticker: string, headline = title, sector = 'SMH') {
    return { at: Date.parse(day + 'T21:20:00Z'), status: 'ai',
        facts: { ticker, date: day, session: 'closed', change: -3, sector: { symbol: sector, change: -2 } },
        line: { cause: 'sector', en: ticker + ' fell after the House passed a bill tightening chip export controls.',
            ko: '하원 법안 통과 소식에 반도체주가 하락했습니다.', ja: '下院の法案可決を受けて半導体株が下落しました。' },
        cited: [{ title: headline, source: 'Wire', publishedAt: day + 'T18:44:01Z' }] };
}
async function items(docs: ReturnType<typeof doc>[], closes = cash, date = day, tickers: any[] = []) {
    const store = new Map(docs.map(d => [moveKey(d.facts.ticker, date), d]));
    const requests: string[][] = [];
    const clock = new Date(date + 'T22:04:00Z'), minutes = C.cashCloseMinutes(date);
    const result = await readClosingMoves(async keys => {
        requests.push(keys);
        return keys.map(k => store.get(k) ?? null);
    }, [{ data: { tickers } }], date, clock, minutes, closes);
    assert.equal(requests.flat().length, new Set(requests.flat()).size);
    assert.ok(requests.every(batch => batch.length <= 50));
    assert.ok(requests.flat().every(k => k.startsWith('wl-ai:move:v2:' + date + ':')));
    return C.newsEvidence(result, date, clock, minutes, 'move');
}
const evidence = (news: any[]) => ({ sessionDate: day, regularClose: cash, news, events: [] });
const prompt = (news: any[]) => C.buildClosingPrompt({ sessionDate: day, evidence: evidence(news), sectorSummaries: [],
    macroStr: '', levelsSection: '', keyLevelsSchema: '', keyLevelsRequirement: '' });
const repair = (news: any[]) => C.narrativeRepairPrompt({ sessionDate: day, evidence: evidence(news), reasons: [], narrative: {}, macroStr: '' });

test('12/22 정규장과 마감 글의 같은 기사, 중복 종목 제외, 첫 후보와 인과 제한을 고침에도 유지', async () => {
    const docs = chips.map(t => doc(t));
    docs[0].facts.session = 'reg';
    docs[0].at = Date.parse(day + 'T19:00:00Z');
    docs[0].line.en = 'Shares fell as restrictions tightened.';
    docs[0].cited[0].title = title.toUpperCase().replace(' ', '   ');
    const result = await items(docs, cash, day, [{ ticker: 'NVDA' }, { ticker: 'NVDA' }]);
    assert.equal(result.length, 1);
    assert.deepEqual(Object.keys(result[0]), Object.keys(market[0]));
    assert.equal(result[0].id, 'move-1');
    assert.equal(result[0].title, title);
    assert.equal(result[0].publishedEt, day + ' 13:44 ET');
    assert.match(result[0].description, /10 distinct stocks in Semiconductors \(SMH\) fell/);
    for (const p of [prompt, repair]) {
        const text = p([...result, ...market]);
        assert.ok(text.indexOf(title) < text.indexOf('Oil falls'));
        assert.match(text, /at least 3 stocks.*FIRST candidate/);
        assert.match(text, /Never attribute the whole index/);
    }
    assert.match(prompt(result), /Never assert proven causality/);
});

test('기사 제목이 달라도 원인 절 전체가 같으면 합산하고, 업종을 분리해 큰 사건 셋만 남긴다', async () => {
    const docs = chips.map((t, i) => doc(t, 'Distinct title ' + i, i < 4 ? 'SMH' : i < 7 ? 'XLK' : i < 9 ? 'XLF' : 'XLE'));
    docs[9].line.en = 'Shares fell after the House passed a bill tightening energy exports.';
    const news = await items(docs.reverse());
    assert.deepEqual(news.map(n => n.id), ['move-1', 'move-2', 'move-3']);
    assert.deepEqual(news.map(n => n.description.split(' ')[0]), ['4', '3', '2']);
    assert.match(news[0].description, /SMH/);
    const pair = [doc('NVDA'), doc('ARM', 'Different')];
    pair[1].line.en = pair[1].line.en.replace('chip', 'steel');
    assert.equal((await items(pair)).length, 2);
});

test('장전·전날·마감 이후·미래·출처 결측·잘못된 저장본·개별 기업 사유 제외', async () => {
    const docs = chips.map(t => doc(t));
    docs[0].facts.session = 'pre';
    docs[1].facts.date = '2026-12-21';
    docs[2].cited[0].publishedAt = day + 'T21:00:01Z';
    docs[3].cited[0].publishedAt = day + 'T21:00:00Z';
    docs[4].cited[0].publishedAt = '2026-12-22T01:00:00Z';
    docs[5].at = now.getTime() + 1;
    docs[6].cited[0].source = '';
    docs[7].line.cause = 'company';
    docs[8].status = 'none';
    docs[9].cited[0].publishedAt = day + 'T12:00:00';
    assert.deepEqual(await items(docs), []);
    for (const [date, end] of [['2026-12-24', '18:00:00Z'], ['2026-06-15', '20:00:00Z']]) {
        const d = doc('NVDA');
        d.facts.date = date;
        d.at = Date.parse(date + 'T21:10:00Z');
        d.cited[0].publishedAt = date + 'T' + end;
        assert.deepEqual(await items([d], cash, date), []);
        d.cited[0].publishedAt = new Date(Date.parse(d.cited[0].publishedAt) - 1).toISOString();
        assert.equal((await items([d], cash, date)).length, 1);
    }
});

test('두 지수와 반대인 사건 또는 마감에 방향이 뒤집힌 종목은 제외, 혼조일에는 업종 범위만 허용', async () => {
    const up = { sessionDate: day, changePct: 1 };
    assert.deepEqual(await items(chips.map(t => doc(t)), { spx: up, nasdaq: up }), []);
    assert.deepEqual(await items([doc('NVDA')], cash, day, [{ ticker: 'NVDA', change_pct: 1 }]), []);
    const news = await items([doc('EXTRA')], { spx: up, nasdaq: cash.nasdaq }, day, [{ ticker: 'EXTRA' }]);
    assert.equal(news.length, 1);
    assert.match(prompt(news), /only which sector/);
});

test('키 없음·부분 응답·읽기 장애·모양 이상은 생성과 고침 입력 모두 기존 바이트 유지', async () => {
    for (const read of [async () => { throw Error('offline'); }, async () => [],
        async (keys: string[]) => keys.map(() => null), async (keys: string[]) => keys.map(() => ({ status: 'ai', cited: {} }))]) {
        const rows = await readClosingMoves(read, [], day, now, 960, cash);
        const merged = [...C.newsEvidence(rows, day, now, 960, 'move'), ...market];
        assert.deepEqual(merged, market);
        for (const p of [prompt, repair]) assert.equal(p(merged), p(market));
        assert.doesNotMatch(prompt(merged), /distinct stocks/);
    }
});

test('세 언어 원인 문장과 causeRefs는 생성·v4·Lambda 서빙 통과, 본문 ID·시각 변조는 거부', async () => {
    const news = await items(chips.map(t => doc(t)));
    const stamp = news[0].publishedEt;
    const verdict = { ko: 'S&P 500 -0.42%, 나스닥 종합 -1.08%로 하락했습니다.',
        en: 'S&P 500 -0.42% and NASDAQ Composite -1.08% closed lower.', ja: 'S&P 500 -0.42%、ナスダック総合 -1.08%で下落しました。' };
    const why = { ko: `Wire(${stamp})가 하원의 수출통제 법안 통과를 보도했고 반도체 10종목이 하락했습니다. 직접적인 인과는 확인되지 않았습니다.`,
        en: `Wire (${stamp}) reported House passage of the export bill as 10 chip stocks fell. Direct causality is unconfirmed.`,
        ja: `Wire（${stamp}）が下院の輸出規制法案可決を報じ、半導体株10銘柄が下落しました。直接の因果関係は未確認です。` };
    const text = { ko: '자료가 없습니다.', en: 'No data available.', ja: '資料はありません。' };
    const lists = { ko: [], en: [], ja: [] };
    const structured = { marketOverview: { tone: 'BEARISH', summary: verdict, keyDrivers: lists },
        sectorRotation: { winners: [], losers: [], rotationInsight: text },
        outlook: { bias: 'NEUTRAL', keyLevels: [], catalysts: lists, risks: lists, opportunities: lists },
        closingNarrative: { version: 1, verdict, why, whatHappened: text, indicators: text, watchNext: text,
            causeRefs: [{ newsId: news[0].id, kind: 'reported_context' }] } };
    const brief = { date: day, generatedAt: now.toISOString(), structured, reportEvidence: evidence(news), reportSource: prompt(news) };
    const guard = buildGenerationGuard({ brief, source: brief.reportSource, provider: 'a55', model: 'test', now });
    assert.deepEqual(guard.reasons, []);
    assert.deepEqual(evaluateServedV4({ ...brief, guard }, day).reasons, []);
    const serve = () => selectServedBrief(async key => key.includes('v3') ? brief : null, [day]);
    assert.equal((await serve())?.source, 'v3');
    const en = why.en;
    why.en = 'move-1 ' + en;
    assert.ok(closingReportProblems(brief).includes('narrative:news-id-text'));
    assert.equal(await serve(), null);
    why.en = en.replace('13:44', '13:45');
    assert.ok(closingReportProblems(brief).includes('narrative:why:cross-lang-facts'));
    assert.ok(closingReportProblems(brief).includes('narrative:news-time:en'));
});

test('Lambda GET 일괄 읽기와 Vercel의 실제 조립 코드가 같은 뉴스와 같은 순서를 만든다', async () => {
    const db = new Map(chips.map(t => [moveKey(t, day), doc(t)]));
    const read = async (keys: string[]) => keys.map(k => db.get(k) ?? null);
    const sectorNews = C.newsEvidence([{ title: 'Industry', publishedAt: day + 'T17:00:00Z' }], day, now, 960, 'm7');
    const expected = [...await items(chips.map(t => doc(t))), ...market, ...sectorNews];
    const lambda = readFileSync('scripts/lambda-cross-sector/index.js', 'utf8');
    const reader = lambda.slice(lambda.indexOf('async function readMoveBatch'), lambda.indexOf('async function redisSet'));
    const requests: string[] = [];
    const readMoveBatch = new Function('fetch', 'EC2_PROXY_URL', 'EC2_PROXY_KEY', reader + '\nreturn readMoveBatch;')(
        async (url: string, options: RequestInit) => {
            requests.push(options.method ?? 'GET');
            const keys = new URL(url).searchParams.get('keys')!.split(',');
            return { ok: true, json: async () => ({ results: await read(keys) }) };
        }, 'https://cache.invalid', true);
    for (const source of [lambda, readFileSync('src/app/api/intel/cross-sector-brief/route.ts', 'utf8')]) {
        const start = source.indexOf('const moves = await readClosingMoves(');
        const snippet = source.slice(start, source.indexOf('const prompt = CLOSING.buildClosingPrompt', start));
        const deps = { CLOSING: C, readClosingMoves, readMoveBatch, mgetFromCacheStrict: read, validSnapshots: [],
            todayDate: day, now, closeMinutes: 960, idxSpx: cash.spx, idxNasdaq: cash.nasdaq, cashCloses: cash,
            readings: {}, whyNews: [], marketNews: market, sectorSummaries: [{ news: sectorNews }], upcomingEvents: [] };
        const assembled = await new Function(...Object.keys(deps), 'return (async () => {' + snippet +
            'return reportEvidence; })()')(...Object.values(deps));
        assert.deepEqual(assembled.news, expected);
    }
    assert.ok(requests.length > 0 && requests.every(m => m === 'GET'));
});
