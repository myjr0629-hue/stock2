import assert from 'node:assert/strict';
import { measurementFetch, measure } from '../scripts/wl-insight-measure';
import { inFreshTier } from '../src/lib/ai/freshTier';
import { buildLineFacts } from '../src/lib/ai/watchlistLine';
import { factChips } from '../src/lib/ai/watchlistV3';
import samples from './fixtures/watchlist-v3/input.json';

async function main() {
    const upstream: Request[] = [];
    const store = 'https://store.invalid', proxy = 'https://proxy.invalid';
    const model = 'https://api.anthropic.com/v1/messages';
    const transport = measurementFetch(async (url, init) => {
        const req = new Request(url, init);
        upstream.push(req);
        return Response.json({ result: null });
    }, [store], proxy);
    const post = (url: string, obj: unknown) => transport(url, { method: 'POST', body: JSON.stringify(obj) });
    assert.equal((await post(store + '/pipeline', [['get', 'a'], ['set', 'b', 'x']])).ok, false);
    assert.equal((await post(store, ['incrbyfloat', 'ledger', 1])).ok, false);
    assert.equal((await post(proxy + '/set', {})).ok, false);
    assert.equal((await transport(proxy + '/del?key=a')).ok, false);
    assert.equal((await post(model, {})).ok, false);
    assert.equal(upstream.length, 0);
    const read = await post(store + '/pipeline', [['get', 'a/b'], ['mget', 'b', 'c']]);
    assert.deepEqual(await read.json(), [{ result: null }, { result: null }]);
    assert.equal((await transport(proxy + '/mget?keys=a,b')).ok, true);
    assert.deepEqual(upstream.map(r => [r.method, r.url]), [
        ['GET', store + '/get/a%2Fb'], ['GET', store + '/mget/b/c'], ['GET', proxy + '/mget?keys=a,b'],
    ]);

    const realtime = samples[0].realtime;
    let active = 0, peak = 0;
    const rows: any[] = [];
    await measure(['nvda,ANT', 'nvda', 'SOXL', 'EMPTY'], {
        batch: async (tickers, mode) => {
            assert.equal(mode, 'price');
            assert.deepEqual(tickers, ['NVDA', 'ANT', 'SOXL', 'EMPTY']);
            return { results: tickers.filter(t => t !== 'EMPTY').map(ticker => ({ ticker, realtime })) };
        },
        evidence: async () => ({ stockInput: ticker => ({ ticker, news: [], earnings: [], flow: null, insider: null }) }),
        model: async opts => {
            assert.ok(inFreshTier());
            const ticker = JSON.parse(opts.userPrompt.split('\n\nFACTS')[0].replace(/^STOCK_FACTS\n/, '')).subject;
            assert.match(opts.userPrompt, /TOP EVIDENCE \[positioning\]/);
            assert.equal((await post(model, {})).ok, true);
            assert.equal((await post(model, {})).ok, false);
            assert.equal((await post('https://api.openai.com/v1/responses', {})).ok, false);
            peak = Math.max(peak, ++active);
            await new Promise(resolve => setTimeout(resolve, 5));
            active--;
            const insight = {
                ko: ticker + ' 장전, Gamma Flip $140 위라 딜러 헤지가 추가 변동을 누르기 쉬운 구간',
                en: ticker + ' pre-market: above Gamma Flip $140, dealer hedging can dampen further swings',
                ja: ticker + ' 寄り前、Gamma Flip $140の上にあり、ディーラーのヘッジが値動きを抑えやすい局面',
            };
            if (ticker === 'ANT') insight.ko = insight.ko.replace('위라', '아래라');
            const chips = factChips(buildLineFacts(ticker, realtime)!);
            if (ticker === 'SOXL') chips.ko = '';
            return { text: JSON.stringify({ ...chips, insight }), provider: 'a55' };
        },
    }, row => rows.push(row));
    assert.equal(peak, 2);
    assert.deepEqual(upstream.filter(r => r.method !== 'GET').map(r => r.url), [model, model, model]);
    const ant = rows.find(r => r.ticker === 'ANT');
    assert.match(ant.insight.ko, /아래라/);
    assert.ok(ant.reasons.includes('ko:insight:level-side'));
    assert.equal(ant.session, 'pre');
    assert.equal(rows.find(r => r.ticker === 'EMPTY').provider, null);
    assert.equal(rows.find(r => r.ticker === 'SOXL').chipFallback, true);
    assert.deepEqual(rows.at(-1), { type: 'summary', requested: 4, called: 3, passed: 2, passRate: 0.5,
        modelPassRate: 2 / 3, reasonCounts: { 'insight:level-side': 1, nodata: 1 } });
    console.log('측정 모의 통과 — 요청 4 · 모델 3 · 동시 최대 2 · 해석 통과 2 · 원격 쓰기 0');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
