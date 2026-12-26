/** SEC frames + the prototype's public Yahoo chart. No application endpoints or paid fetches. */
import sp500 from '../../../data/sp500/sp500-2026-09-16.json';
import { UNIVERSE } from '../universe';
import { Company, Field, FIELDS, Series } from './types';
import { num } from './rules';

const collected = new Set(UNIVERSE);
export const GURU_UNIVERSE = sp500.filter((r) => collected.has(r.t));
export interface SourceCache {
    read<T>(key: string): Promise<T | null>;
    write<T>(key: string, value: T, ttl?: number): Promise<boolean>;
}
export interface Fact {
    val: number;
    end: string;
    start?: string;
    accn?: string;
    concept: string;
    unit: string;
}
type Frame = Record<string, Fact>;
const concepts: Record<Field, string[]> = {
    ni: ['NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'ProfitLoss'],
    eq: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
    rev: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet'],
    eps: ['EarningsPerShareDiluted'],
    ocf: ['NetCashProvidedByUsedInOperatingActivities'],
    capex: ['PaymentsToAcquirePropertyPlantAndEquipment'],
    divpaid: ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends'],
    dps: ['CommonStockDividendsPerShareDeclared'],
    oi: ['OperatingIncomeLoss'],
    gp: ['GrossProfit', 'CostOfRevenue', 'CostOfGoodsAndServicesSold'],
    da: ['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization'],
    wsh: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
    assets: ['Assets'],
    liab: ['Liabilities'],
    ca: ['AssetsCurrent'],
    cl: ['LiabilitiesCurrent'],
    ltd: [
        'LongTermDebtNoncurrent',
        'LongTermDebt',
        'LongTermDebtAndCapitalLeaseObligations',
        'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities',
        'SeniorNotes',
        'LongTermNotesPayable',
    ],
    cash: ['CashAndCashEquivalentsAtCarryingValue'],
    ppe: ['PropertyPlantAndEquipmentNet'],
};
const instant = new Set<Field>(['eq', 'assets', 'liab', 'ca', 'cl', 'ltd', 'cash', 'ppe']);
const long = new Set<Field>(['ni', 'eq', 'rev', 'eps', 'ocf', 'capex', 'divpaid', 'dps']);
const unitOf = (f: Field) => (f === 'wsh' ? 'shares' : f === 'eps' || f === 'dps' ? 'USD-per-shares' : 'USD');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export function splitAdjustedShares(
    shares: number,
    end: string,
    date: string,
    splits: Company['splits'],
): { shares: number; multiplier: number } {
    const multiplier = splits.filter((s) => s.date > end && s.date <= date).reduce((v, s) => v * s.ratio, 1);
    return { shares: shares * multiplier, multiplier };
}
/** Equal-date daily returns only; missing sessions never shift the market against a stock. */
export function alignedBeta(stock: Array<[string, number]>, market: Array<[string, number]>): number | null {
    const byDate = new Map(market),
        aligned = stock.filter(([d]) => byDate.has(d));
    if (aligned.length < 200) return null;
    const a: number[] = [],
        b: number[] = [];
    for (let i = 1; i < aligned.length; i++) {
        a.push(aligned[i][1] / aligned[i - 1][1] - 1);
        b.push(byDate.get(aligned[i][0])! / byDate.get(aligned[i - 1][0])! - 1);
    }
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length,
        am = mean(a),
        bm = mean(b);
    const variance = b.reduce((s, x) => s + (x - bm) ** 2, 0);
    return variance > 0 ? a.reduce((s, x, i) => s + (x - am) * (b[i] - bm), 0) / variance : null;
}
interface Chart {
    currency: string;
    closes: Array<[string, number]>;
    /** Daily highs on the same sessions as `closes` (needed to recompute the 52-week high at an earlier date). */
    highs: number[];
    high: number;
    splits: Company['splits'];
}
export function parseChart(raw: any, today: string): Chart {
    const result = raw?.chart?.result?.[0],
        q = result?.indicators?.quote?.[0];
    if (!q || !Array.isArray(result.timestamp)) throw new Error('price_missing');
    const bars = result.timestamp
        .map((ts: number, i: number) => ({
            date: new Date(ts * 1000).toISOString().slice(0, 10),
            close: q.close?.[i],
            high: q.high?.[i],
        }))
        .filter((b: any) => b.date < today && num(b.close) && b.close > 0 && num(b.high) && b.high > 0);
    if (bars.length < 253) throw new Error('price_history_short');
    const splits = Object.values<any>(result.events?.splits ?? {}).map((s) => ({
        date: new Date(s.date * 1000).toISOString().slice(0, 10),
        ratio: s.numerator / s.denominator,
    }));
    if (splits.some((s) => !num(s.ratio) || s.ratio <= 0)) throw new Error('split_invalid');
    return {
        currency: result.meta?.currency ?? '',
        closes: bars.map((b: any) => [b.date, b.close]),
        highs: bars.map((b: any) => b.high),
        high: Math.max(...bars.slice(-252).map((b: any) => b.high)),
        splits,
    };
}
/** Price-derived inputs from the bars up to index `n` (exclusive). One formula for today and for any earlier session. */
function priceInputs(p: Chart, spy: Chart, n = p.closes.length) {
    const closes = p.closes.slice(0, n),
        last = closes[n - 1],
        price = last[1];
    const high = n === p.closes.length ? p.high : Math.max(...p.highs.slice(0, n).slice(-252));
    const market = n === p.closes.length ? spy.closes : spy.closes.filter(([d]) => d <= last[0]);
    return {
        priceDate: last[0],
        price,
        offHigh: price / high - 1,
        ret12m: n > 252 ? price / closes[n - 1 - 252][1] - 1 : null,
        mom12_1: n > 252 ? closes[n - 22][1] / closes[n - 253][1] - 1 : null,
        beta: alignedBeta(closes.slice(-260), market.slice(-260)),
    };
}
/** Largest one-session close move that is ordinary for an S&P 500 name. Larger ones (missed split, bad bar) are not trusted
 * as an explanation for a pass-count change. 25% also catches an unapplied 4:3 split. */
const TRUSTED_SESSION_MOVE = 0.25;
/** Same company and filings with the prices of an earlier session, from today's download. Null when it cannot be rebuilt. */
export type RewindPrice = (company: Company, date: string) => { company: Company; trusted: boolean } | null;
function rewindFrom(prices: Map<string, Chart>, spy: Chart): RewindPrice {
    return (company, date) => {
        const p = prices.get(company.ticker);
        if (!p || p.highs?.length !== p.closes.length) return null;
        const n = p.closes.filter(([d]) => d <= date).length;
        if (n < 253) return null;
        const moves = p.closes.slice(n).map(([, c], i) => Math.abs(c / p.closes[n - 1 + i][1] - 1));
        const { priceDate: _, ...inputs } = priceInputs(p, spy, n);
        return { company: { ...company, ...inputs }, trusted: moves.every((m) => m <= TRUSTED_SESSION_MOVE) };
    };
}
/** Annual frames for the calendar year just ended stay almost empty until the 10-K season. Use a year only once
 * at least this share of the companies that reported the year before has reported it. */
const YEAR_COVERAGE = 0.9;
export async function collectCompanies(
    cache: SourceCache,
    now = new Date(),
    fetcher: typeof fetch = fetch,
): Promise<{
    companies: Company[];
    calls: { sec: number; prices: number; paid: number };
    failures: string[];
    rewind: RewindPrice;
}> {
    const date = now.toISOString().slice(0, 10);
    const deadline = Date.now() + 240_000,
        calls = { sec: 0, prices: 0, paid: 0 };
    const failures: string[] = [];
    const json = async (url: string, sec: boolean) => {
        if (Date.now() > deadline) throw new Error('source_deadline');
        if (sec) calls.sec++;
        else calls.prices++;
        const res = await fetcher(url, {
            headers: {
                'User-Agent': sec
                    ? 'SIGNUM HQ research contact@signumhq.com'
                    : 'Mozilla/5.0 (SIGNUM HQ research)',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(15_000),
        });
        if (res.status === 404 && sec) return null;
        if (!res.ok) throw new Error(sec ? 'sec_fetch_failed' : 'price_fetch_failed');
        return res.json();
    };
    // Fresh CIK table once per run: otherwise a replacement can stay hidden behind an old cache.
    const tickers = await json('https://www.sec.gov/files/company_tickers.json', true);
    const cikMap = new Map(
        Object.values<any>(tickers ?? {}).map((r) => [String(r.ticker).toUpperCase(), Number(r.cik_str)]),
    );
    // Historical CIK only for the replacement documented in REPORT-PROTO. Both identities are retained.
    const ids = GURU_UNIVERSE.map((r) => ({
        ...r,
        reportedCik: cikMap.get(r.t) ?? 0,
        cik: r.t === 'XOM' ? 34088 : (cikMap.get(r.t) ?? 0),
    }));
    const cikSet = new Set(ids.map((r) => r.cik));
    const frameMemo = new Map<string, Frame>();
    const frame = async (tax: string, c: string, u: string, per: string): Promise<Frame> => {
        const key = `guru:source:v1:frame:${tax}:${c}:${u}:${per}:${date}`;
        if (frameMemo.has(key)) return frameMemo.get(key)!;
        const hit = await cache.read<Frame>(key);
        if (hit) {
            frameMemo.set(key, hit);
            return hit;
        }
        await wait(140); // sequential SEC requests: <8/s, no retries/fan-out
        const raw = await json(`https://data.sec.gov/api/xbrl/frames/${tax}/${c}/${u}/${per}.json`, true);
        const selected: Frame = {};
        if (raw) {
            if (raw.uom !== u.replace('-per-', '/') || raw.ccp !== per || raw.tag !== c)
                throw new Error('frame_unit_or_period');
            for (const row of raw.data ?? [])
                if (cikSet.has(row.cik) && num(row.val) && row.end <= date)
                    selected[String(row.cik)] = {
                        val: row.val,
                        end: row.end,
                        start: row.start,
                        accn: row.accn,
                        concept: c,
                        unit: u,
                    };
        }
        frameMemo.set(key, selected);
        await cache.write(key, selected, 8 * 86400);
        return selected;
    };
    const filed = async (y: number) => {
        const fr = await frame('us-gaap', concepts.ni[0], unitOf('ni'), `CY${y}`);
        return ids.filter((r) => fr[r.cik]).length;
    };
    const lastYear = now.getUTCFullYear() - 1;
    const year = (await filed(lastYear)) < (await filed(lastYear - 1)) * YEAR_COVERAGE ? lastYear - 1 : lastYear;
    const series = new Map<string, Record<Field, Series>>(),
        facts = new Map<string, Map<string, Fact>>();
    ids.forEach((r) => {
        series.set(r.t, Object.fromEntries(FIELDS.map((f) => [f, {}])) as Record<Field, Series>);
        facts.set(r.t, new Map());
    });
    for (const f of FIELDS) {
        for (let y = year - (long.has(f) ? 11 : 3); y <= year; y++) {
            const per = `CY${y}${instant.has(f) ? 'Q4I' : ''}`,
                frames: Frame[] = [];
            for (const c of concepts[f]) frames.push(await frame('us-gaap', c, unitOf(f), per));
            for (const r of ids) {
                const available = frames.map((fr) => fr[r.cik]).filter(Boolean);
                let fact = f === 'ltd' ? available.sort((a, b) => b.val - a.val)[0] : available[0];
                if (f === 'gp' && fact && fact.concept !== 'GrossProfit') {
                    const rev = series.get(r.t)!.rev[y];
                    fact = num(rev) ? { ...fact, val: rev - fact.val } : (undefined as unknown as Fact);
                }
                series.get(r.t)![f][y] = fact?.val ?? null;
                if (fact) facts.get(r.t)!.set(`${f}:${y}`, fact);
            }
        }
    }
    // Latest available quarter, then preceding two. No invented share count or million multiplier.
    const latestQ = Math.floor(now.getUTCMonth() / 3) - 1;
    const shareFrames: Frame[] = [];
    for (let i = 0; i < 3; i++) {
        const q = latestQ - i,
            yy = now.getUTCFullYear() + Math.floor(q / 4),
            qq = (((q % 4) + 4) % 4) + 1;
        shareFrames.push(
            await frame('dei', 'EntityCommonStockSharesOutstanding', 'shares', `CY${yy}Q${qq}I`),
        );
    }
    const chart = async (t: string): Promise<Chart | null> => {
        // v2: daily highs added
        const key = `guru:source:v2:price:${t}:${date}`;
        const hit = await cache.read<Chart>(key);
        if (hit) return hit;
        try {
            const value = parseChart(
                await json(
                    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t.replaceAll('.', '-'))}?range=2y&interval=1d&events=split`,
                    false,
                ),
                date,
            );
            await cache.write(key, value, 8 * 86400);
            return value;
        } catch {
            failures.push(`price:${t}`);
            return null;
        }
    };
    const spy = await chart('SPY');
    if (!spy) throw new Error('market_history_missing');
    const prices = new Map<string, Chart>();
    let cursor = 0;
    await Promise.all(
        Array.from({ length: 3 }, async () => {
            while (cursor < ids.length) {
                const r = ids[cursor++],
                    p = await chart(r.t);
                if (p) prices.set(r.t, p);
            }
        }),
    );
    const companies: Company[] = ids.map((r) => {
        const fs = series.get(r.t)!,
            p = prices.get(r.t),
            sh = shareFrames.map((fr) => fr[r.cik]).find(Boolean);
        const at = p ? priceInputs(p, spy) : null,
            priceDate = at?.priceDate ?? '';
        const adjusted = sh ? splitAdjustedShares(sh.val, sh.end, priceDate, p?.splits ?? []) : null;
        const issues: string[] = [];
        if (!r.reportedCik) issues.push('cik_missing');
        if (!p) issues.push('price_missing');
        if (!sh) issues.push('shares_missing');
        // Historical shares/EPS remain as reported. A split across compared annual periods
        // needs basis reconciliation before interpreting dilution or EPS growth.
        if (p?.splits.some((s) => s.date >= `${year - 3}-01-01` && s.date <= `${year}-12-31`))
            issues.push('historical_split_basis_review');
        // Preserve raw facts; suspect rows are held, never silently repaired from EPS.
        for (let y = year - 3; y <= year; y++) {
            const ni = fs.ni[y],
                eps = fs.eps[y],
                wsh = fs.wsh[y];
            if (num(wsh) && wsh > 0 && wsh < 1e5) issues.push(`share_unit:${y}`);
            if (num(ni) && num(eps) && num(wsh) && eps * wsh !== 0) {
                const k = Math.abs(ni / (eps * wsh));
                if (k > 50 || k < 0.02 || ni * eps < 0) issues.push(`net_income_digits:${y}`);
            }
        }
        return {
            ...fs,
            ticker: r.t,
            name: r.name,
            sector: r.sector,
            cik: r.cik,
            reportedCik: r.reportedCik,
            year,
            priceDate,
            price: at?.price ?? 0,
            currency: p?.currency ?? '',
            shares: adjusted?.shares ?? null,
            sharesDate: sh?.end ?? null,
            splitMultiplier: adjusted?.multiplier ?? 1,
            splits: p?.splits ?? [],
            offHigh: at?.offHigh ?? null,
            ret12m: at?.ret12m ?? null,
            mom12_1: at?.mom12_1 ?? null,
            beta: at?.beta ?? null,
            issues,
        };
    });
    return { companies, calls, failures, rewind: rewindFrom(prices, spy) };
}
