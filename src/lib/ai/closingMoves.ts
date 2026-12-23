import { etClock, etWallTimeToMs } from '../marketSession';
import { MOVE_TICKERS, moveEventKeys, moveKey } from './moveEvidence';
import { SECTOR_ETF_KO, SECTOR_NAME_EN } from './sectorLabels';
import type { MoveArticle, MoveFacts } from './watchlistMove';
import type { MoveLine } from './watchlistMoveGuard';

type Article = Pick<MoveArticle, 'title' | 'source' | 'publishedAt'>;
type Doc = { status: string; at: number; facts: MoveFacts; line: MoveLine; cited: Article[] };
type Snapshot = { data?: { tickers?: { ticker: string; change_pct?: number | null }[] } | null };
type Close = { changePct: number };
type Read = (keys: string[]) => Promise<unknown[]>;
type Event = { sector: string; sign: number; leads: Map<string, Article> };

function usable(a: Article, start: number, end: number) {
    if (typeof a?.title !== 'string' || !a.title.trim() || a.title.length > 420 ||
        typeof a.source !== 'string' || !a.source.trim() || a.source.length > 100 || a.source === 'not provided' ||
        /https?:|[\r\n<>]/i.test(a.title + a.source) || typeof a.publishedAt !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(a.publishedAt)) return false;
    const ms = Date.parse(a.publishedAt);
    return ms >= start && ms <= end;
}

// 같은 업종·방향에서 모든 종목이 직접 공유하는 기사 또는 원인 절만 센다.
// 보조 인용이 겹친다고 서로 다른 사건의 종목 수를 더하지 않는다.
function representatives(groups: Map<string, Event>) {
    const used = new Set<string>();
    const items = [];
    for (const { sector, sign, leads } of [...groups.values()].sort((a, b) => b.leads.size - a.leads.size)) {
        if ([...leads.keys()].some(t => used.has(t))) continue;
        for (const t of leads.keys()) used.add(t);
        // 첫 인용은 왜 엔진이 주어와 등락 방향을 확인한 기사다.
        const counts = new Map<string, number>();
        for (const a of leads.values()) counts.set(a.title, (counts.get(a.title) ?? 0) + 1);
        const { title, source, publishedAt } = [...leads.values()].sort((a, b) =>
            counts.get(b.title)! - counts.get(a.title)! || Date.parse(a.publishedAt) - Date.parse(b.publishedAt))[0];
        const label = SECTOR_NAME_EN[SECTOR_ETF_KO[sector]];
        const description = `${leads.size} distinct stock${leads.size === 1 ? '' : 's'} in ${label} (${sector}) ${sign > 0 ? 'rose' : 'fell'} in reports on this event.`;
        items.push({ title, source, publishedAt, description });
        if (items.length === 3) break;
    }
    return items;
}

export async function readClosingMoves(read: Read, snapshots: Snapshot[], date: string, now: Date, closeMinutes: number,
    closes: { spx: Close; nasdaq: Close }) {
    try {
        const rows = snapshots.flatMap(s => Array.isArray(s.data?.tickers) ? s.data.tickers : []);
        const changes = new Map(rows.filter(r => Number.isFinite(r?.change_pct)).map(r => [r.ticker, r.change_pct!]));
        const tickers = [...new Set([...MOVE_TICKERS, ...rows.map(r => r?.ticker).filter(t => typeof t === 'string' && /^[A-Z][A-Z.-]{0,9}$/.test(t))])];
        const batches = [];
        for (let i = 0; i < tickers.length; i += 50) {
            const keys = tickers.slice(i, i + 50).map(t => moveKey(t, date));
            batches.push(read(keys).then(values => {
                if (!Array.isArray(values) || values.length !== keys.length) throw Error('Incomplete move batch');
                return values;
            }));
        }
        const docs = (await Promise.all(batches)).flat() as (Doc | null)[];
        const start = etWallTimeToMs(date, 240), close = etWallTimeToMs(date, closeMinutes);
        const market = Math.sign(closes.spx.changePct) === Math.sign(closes.nasdaq.changePct) ? Math.sign(closes.spx.changePct) : 0;
        const groups = new Map<string, Event>();
        docs.forEach((doc, i) => {
            const f = doc?.facts, sector = f?.sector?.symbol;
            if (doc?.status !== 'ai' || !Number.isFinite(doc.at) || doc.at > now.getTime() ||
                !f || f.ticker !== tickers[i] || f.date !== date || !['reg', 'closed'].includes(f.session) ||
                doc.line?.cause !== 'sector' || typeof doc.line.en !== 'string' || !doc.line.en.trim() || doc.line.en.length > 340 ||
                typeof sector !== 'string' || !Object.hasOwn(SECTOR_ETF_KO, sector) || !Number.isFinite(f.sector?.change) ||
                !Number.isFinite(f.change) || !f.change || !Array.isArray(doc.cited) || !doc.cited.length) return;
            if (etClock(doc.at).date !== date || (f.session === 'closed' && doc.at < close)) return;
            const sign = Math.sign(f.change);
            if ((market && market !== sign) || Math.sign(f.sector!.change) !== sign ||
                (changes.has(f.ticker) && Math.sign(changes.get(f.ticker)!) !== sign)) return;
            // 마감 뒤 작성된 글도 허용하되 인용 자체는 마감 직전까지만 사용한다.
            const end = Math.min(doc.at, close - 1);
            if (!doc.cited.every(a => usable(a, start, end))) return;
            for (const key of moveEventKeys(doc.cited, doc.line.en, true)) {
                const id = [sector, sign, key].join('/');
                const group = groups.get(id) ?? { sector, sign, leads: new Map<string, Article>() };
                group.leads.set(f.ticker, doc.cited[0]);
                groups.set(id, group);
            }
        });
        return representatives(groups);
    } catch {
        return [];
    }
}
