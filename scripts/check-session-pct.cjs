// 정규장에서 운영 담당자가 수동 실행. 공개 GET만 사용하고 응답 본문은 저장하지 않는다.
require('./offline-test-typescript.cjs');
const { cashSessionPhaseAt, etDateOf, prevTradingDate } = require('../src/lib/marketCalendar');
const { APP_SECTOR_STOCKS } = require('../src/lib/app/intelSectorLists');
const site = 'https://www.signumhq.com/api';
const kst = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium' });

async function get(url) {
    const at = Date.now();
    let status = '응답 없음';
    try {
        const res = await fetch(url, { method: 'GET', redirect: 'error', credentials: 'omit',
            headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        status = res.status;
        return res.ok ? await res.json() : null;
    } catch { return null; }
    finally { console.log(kst.format(at), 'KST', url, 'HTTP', status, Date.now() - at, 'ms'); }
}

async function check(read = get, now = Date.now()) {
    if (cashSessionPhaseAt(now) !== 'regular') throw new Error('미국 정규장에 실행하세요.');
    const day = etDateOf(now), prev = prevTradingDate(day);
    const symbols = Object.values(APP_SECTOR_STOCKS).map(list => list[0]);
    const chart = await read(site + '/chart?symbol=AMD&range=1m');
    console.log('AMD 공개 차트 날짜 (ET)', chart?.data?.map(r => r.etDate) ?? null);
    const peers = (await read(site + '/live/related?t=NVDA'))?.topRelated?.slice(0, 4) ?? [];
    const fast = await read(site + '/intel/fast-all?app=1');
    const rows = Object.values(fast?.sectors ?? {}).flatMap(s => (s.data ?? []).map(q => ({ ...q, at: s.meta?.computedAt })));
    const valid = t => typeof t === 'string' && /^[A-Z][A-Z.-]{0,9}$/.test(t);
    const batch = [...new Set([...symbols, ...rows.map(q => q.ticker).filter(valid)])];
    const quotes = await read(site + '/live/quotes?symbols=' + batch.join(','));
    const closes = new Map();
    for (const t of new Set([...peers.map(p => p.ticker).filter(valid), ...symbols])) {
        const data = await read('https://api.nasdaq.com/api/quote/' + t + '/historical?assetclass=stocks&fromdate=' + prev + '&todate=' + prev);
        const row = data?.data?.tradesTable?.rows?.find(r => {
            const [m, d, y] = String(r.date).split('/');
            return [y, m.padStart(2, '0'), d?.padStart(2, '0')].join('-') === prev;
        });
        const close = Number(String(row?.close).replace(/[$,]/g, ''));
        if (Number.isFinite(close) && close > 0) closes.set(t, close);
    }
    const result = [];
    function compare(source, ticker, q, pct, current) {
        const close = closes.get(ticker), price = q?.price;
        const expected = close && Number.isFinite(price) && price > 0 ? (price / close - 1) * 100 : null;
        const diff = expected != null && Number.isFinite(pct) ? Math.abs(pct - expected) : null;
        const verdict = !current || diff == null ? '미확인' : diff <= 0.1 + 1e-10 ? '통과' : '초과';
        result.push({ source, ticker, price, asOf: q?.asOf ?? q?.regularTime ?? q?.at, prev, close, base: q?.prevClose ?? q?.previousClose, pct, errorPP: diff?.toFixed(4), verdict });
    }
    const isToday = ms => Number.isFinite(ms) && etDateOf(ms) === day && cashSessionPhaseAt(ms) === 'regular';
    for (const p of peers) compare('related', p.ticker, p, p.change, p.session === day && isToday(p.asOf));
    for (const t of symbols) {
        const q = quotes?.data?.[t], f = rows.find(r => r.ticker === t);
        compare('quotes', t, q, q?.changePercent, q?.session === 'regular' && isToday(q.regularTime));
        compare('intel', t, f, f?.changePct, f?.session === 'REG' && isToday(f.at) && !f.missingFields?.includes('changePct'));
    }
    console.table(result);
    return new Set(peers.map(p => p.ticker)).size === 4 && symbols.length === 10 && result.every(r => r.verdict === '통과');
}

module.exports = { check };
if (require.main === module) check().then(ok => { process.exitCode = ok ? 0 : 1; })
    .catch(e => { console.error(e.message); process.exitCode = 1; });
