// 공급사 대기열 순서 — 가격 조회가 옵션 체인·재무 묶음 뒤에서 기다리지 않는다(동시 호출 수는 그대로).
import assert from 'node:assert/strict';
const S = process.cwd() + '/src/services/';
const stub = (id: string, exports: any) => { const p = require.resolve(id); require.cache[p] = { id: p, filename: p, loaded: true, exports } as any; };
stub(S + 'redisClient', new Proxy({ getFromCache: async () => null, setInCache: async () => true }, { get: (t: any, k) => t[k] ?? (async () => null) }));
process.env.INTRINIO_API_KEY = 'SECRET-TEST-KEY';
const { bgStore, newBgCtx, runWithBg } = require(process.cwd() + '/src/lib/intrinioBackground');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let order: string[] = [], active = 0, peak = 0;
(globalThis as any).fetch = async (url: string) => {
    const path = new URL(url).pathname.slice(1);
    order.push(path); peak = Math.max(peak, ++active);
    await sleep(20); active--;
    const body = /\/chain\//.test(path) ? { chain: [{ option: { code: path } }] }
        : /\/realtime$/.test(path) ? { last_price: 105, last_time: new Date().toISOString() }
        : { stock_prices: [{ date: '2026-12-22', close: 100 }] };
    return { ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
};
const client = () => { delete require.cache[require.resolve(S + 'intrinioClient')]; order = []; active = peak = 0; return require(S + 'intrinioClient'); };
const chains = (c: any, n: number) => Promise.all(Array.from({ length: n }, (_, i) => c.getOptionChainEodRowsIntrinio('AAA', `2027-01-${String(i + 1).padStart(2, '0')}`)));
const isPrice = (p: string) => p.startsWith('securities/');
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log('ok -', name); } catch (e: any) { failed++; console.log('not ok -', name, '\n', e.message); } };

(async () => {
    await test('체인 28건이 먼저 서 있어도 뒤에 온 가격 조회가 바로 나간다', async () => {
        const c = client(), rest = chains(c, 28);
        await sleep(5);
        await c.getTickerSnapshot('BBB');
        const last = order.map(isPrice).lastIndexOf(true);
        assert.ok(order.some(isPrice)); assert.ok(last < 16, `가격 마지막 순번 ${last}`);
        await rest; assert.equal(order.filter((p) => p.includes('/chain/')).length, 28, '체인도 전부 나간다'); assert.equal(peak, 4, '동시 호출 수는 그대로');
    });
    await test('가격 조회가 몰려도 옵션 조회가 굶지 않는다', async () => {
        const c = client(), rest = chains(c, 20);
        await sleep(5);
        const prices = Promise.all(Array.from({ length: 24 }, (_, i) => c.getTickerSnapshot('P' + String.fromCharCode(65 + i))));
        await rest; await prices;
        const lastChain = order.map(isPrice).lastIndexOf(false);
        const runs = order.slice(0, lastChain).map((p) => (isPrice(p) ? 'p' : 'c')).join('').split('c').map((r) => r.length);
        assert.equal(Math.max(...runs), 3, '옵션이 기다리는 동안 가격은 세 건까지만 이어 나간다');
        assert.equal(order.filter((p) => !isPrice(p)).length, 20);
    });
    await test('배경 갱신 흐름의 가격 조회는 앞지르지 않는다', async () => {
        const c = client(), rest = chains(c, 20);
        await sleep(5);
        await runWithBg(newBgCtx('test'), () => c.getTickerSnapshot('CCC'));
        assert.ok(order.findIndex(isPrice) >= 20, String(order.findIndex(isPrice))); await rest;
    });
    process.exit(failed ? 1 : 0);
})();
