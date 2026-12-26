/** Weekly publication: a sell-off is not a data fault. Memory stores and synthetic facts only. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { guruCompany } from './helpers/guruCompany';
import { memoryPublication } from './helpers/guruPublication';
import { HEAD_KEY, makeSnapshot, publishSnapshot } from '../src/lib/guruLens/pipeline';
import { collectCompanies, GURU_UNIVERSE, type RewindPrice } from '../src/lib/guruLens/sources';
import { FIELDS, type Company } from '../src/lib/guruLens/types';

const calls = { sec: 0, prices: 0, paid: 0 };
const at = (date: string, price: number, offHigh: number) => ({ priceDate: date, price, offHigh });
/** 40 names 10% below the high (0 pass «max pessimism»), one week later `n` of them 35% below. */
async function week(edit: (cs: Company[]) => void, rewind?: RewindPrice) {
    const db = memoryPublication();
    const before = Array.from({ length: 40 }, (_, i) => ({ ...guruCompany(), ticker: `T${i}`, ...at('2026-12-11', 20, -0.1) }));
    const old = makeSnapshot(before, calls, new Date('2026-12-13T07:00:00Z'));
    assert.equal((await publishSnapshot(db, old, before, null, null, 40)).published, true);
    assert.equal(old.lenses.max_pessimism.passCount, 0);
    const now = before.map((c) => ({ ...c, ...at('2026-12-18', 20, -0.1) }));
    edit(now);
    return publishSnapshot(db, makeSnapshot(now, calls, new Date('2026-12-20T07:00:00Z')), now, old,
        await db.read<any>(HEAD_KEY), 40, rewind);
}
const fall = (cs: Company[]) => cs.slice(0, 15).forEach((c) => Object.assign(c, at('2026-12-18', 14.4, -0.35)));
const rewound = (trusted = true): RewindPrice => (company, date) => {
    assert.equal(date, '2026-12-11', 'rewinds to the session of the previous publication');
    return { company: { ...company, price: 20, offHigh: -0.1 }, trusted };
};

test('15 names fall below the threshold on price alone → published, and the report says why', async () => {
    const r = await week(fall, rewound());
    assert.equal(r.published, true);
    assert.deepEqual(r.priceDriven, [{ lens: 'max_pessimism', from: 0, to: 15, unexplained: 0 }]);
});
test('the same jump without price evidence stays held', async () => {
    for (const rewind of [undefined, rewound(false), () => null] as Array<RewindPrice | undefined>) {
        const r = await week(fall, rewind);
        assert.equal(r.reason, 'held');
        assert.ok(r.holds.some((h) => h.code === 'pass_count' && h.detail === 'max_pessimism: 0 → 15'));
    }
});
test('changed filings are not excused by the price check', async () => {
    const r = await week((cs) => {
        fall(cs);
        cs.slice(20, 40).forEach((c) => { c.oi = { ...c.oi }; for (const y in c.oi) c.oi[y] = null; });
    }, rewound());
    assert.equal(r.reason, 'held');
    assert.ok(r.holds.every((h) => !h.detail.startsWith('max_pessimism')), 'only the data-driven lens is held');
});

// ── collectCompanies on cached synthetic sources (no network) ──
const session = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86400_000).toISOString().slice(0, 10);
const N = 700;
function sources(opts: { newYear: number; down?: boolean }) {
    const cik = new Map(GURU_UNIVERSE.map((r, i) => [r.t, r.t === 'XOM' ? 34088 : 1000 + i]));
    const closes = Array.from({ length: N }, (_, i) => [session(i), i < N - 3 ? 100 : 100 - (i - (N - 4)) * 10] as [string, number]);
    const chart = { currency: 'USD', closes, highs: closes.map(([, c]) => c + 1), high: 101, splits: [] };
    const cache = {
        read: async <T>(key: string) => {
            if (key.includes(':price:')) return chart as T;
            const per = key.match(/:CY(\d{4})/)![1];
            const rows = [...cik.values()].filter((_, i) => per !== '2026' || i < cik.size * opts.newYear);
            return Object.fromEntries(rows.map((c) => [c, { val: 1e9, end: `${per}-12-31`, concept: 'x', unit: 'USD' }])) as T;
        },
        write: async () => true,
    };
    const fetcher = (async () => Response.json(Object.fromEntries([...cik].map(([ticker, cik_str]) => [ticker, { ticker, cik_str }])))) as unknown as typeof fetch;
    return { cache, fetcher };
}
test('January keeps the last reported fiscal year until the new one has been filed', async () => {
    const now = new Date('2027-01-03T07:00:00Z');
    for (const [newYear, expected] of [[0, 2025], [0.5, 2025], [0.95, 2026]]) {
        const s = sources({ newYear });
        const { companies } = await collectCompanies(s.cache, now, s.fetcher);
        assert.equal(companies[0].year, expected);
        assert.ok(FIELDS.every((f) => companies[0][f][expected] !== undefined));
    }
});
test('rewind rebuilds the earlier session with the same formula and distrusts implausible jumps', async () => {
    const s = sources({ newYear: 0 });
    const { companies, rewind } = await collectCompanies(s.cache, new Date('2027-01-03T07:00:00Z'), s.fetcher);
    const c = companies[0];
    assert.equal(c.price, 70);
    assert.equal(c.offHigh, 70 / 101 - 1);
    const earlier = rewind(c, session(N - 4))!;
    assert.equal(earlier.company.price, 100);
    assert.equal(earlier.company.offHigh, 100 / 101 - 1);
    assert.equal(earlier.company.priceDate, c.priceDate, 'split and freshness checks keep today’s date');
    assert.equal(earlier.trusted, true, '10% sessions are ordinary');
    assert.deepEqual(rewind(c, c.priceDate)!.company, c, 'no elapsed session = identical inputs');
    assert.equal(rewind(c, session(100)), null, 'too little history');
});
