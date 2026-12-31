// 시장 전체의 «왜» 만들기 — 크론만 부른다. 화면은 저장본만 읽는다(스위치 market-why:on). (2027-01-01)
import { checkMarket, enoughCoverage, MARKET_REVIEW, MARKET_SYSTEM, MARKET_MIN_MOVE, marketFacts, marketReviewFailure, marketWhyKey, type MarketWhyDoc } from '@/lib/ai/marketMove';
import type { MoveArticle } from '@/lib/ai/watchlistMove';
import { publisher } from '@/lib/ai/watchlistMoveGuard';
import { googleNewsSearchUrl } from '@/lib/news/company';
import { fetchRssPool, type RssArticle } from '@/lib/news/rss';
import { marketDirection, type MarketView } from '@/lib/seo/whyMarket';
import { getFromCache, setInCache } from './redisClient';
import { callMoveModel } from './watchlistMoveShadow';

const TTL = 35 * 86400;
const yahoo = (s: string) => 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' + encodeURIComponent(s) + '&region=US&lang=en-US';
export async function marketArticles(fetchPool = fetchRssPool): Promise<MoveArticle[]> {
  const pools = await Promise.all<RssArticle[]>([
    ...['^GSPC', '^DJI', '^IXIC'].map(s => fetchPool('yahoo', yahoo(s), 40, 4000)),
    ...['"stock market today"', '("Wall Street" OR "S&P 500" OR "US stocks") (fall OR falls OR slide OR slides OR drop OR rise OR rises OR gain OR gains OR climb)'].map(q => fetchPool('gnews', googleNewsSearchUrl(q), 100, 4000)),
  ].map(p => p.catch(() => [])));
  return pools.flat().map(a => ({ title: a.title, source: a.publisher.name, host: a.sourceHost, publishedAt: a.published_utc, via: 'rss' as const }));
}
const REWRITE = 'Your answer broke this rule: ';
type Model = (system: string, input: object) => Promise<{ raw: string }>;

/** 문장이 이미 있으면 90분마다, 없으면 회차마다. 마감 뒤에는 마감 기사로 한 번 더. */
export async function makeMarketWhy(view: MarketView, at: number, deps: { articles?: typeof marketArticles; model?: Model; force?: boolean } = {}): Promise<MarketWhyDoc | null> {
  const direction = marketDirection(view.indices), q = (t: string) => view.indices.find(i => i.ticker === t)?.quote?.change ?? 0;
  if (view.session === 'pre' || direction === 'unknown' || direction === 'mixed') return null;
  const change = Math.abs(q('SPY')) >= Math.abs(q('QQQ')) ? q('SPY') : q('QQQ'), session = view.session === 'closed' ? 'closed' as const : 'reg' as const;
  if (Math.abs(change) < MARKET_MIN_MOVE) return null;
  const key = marketWhyKey(view.day), prev = await getFromCache<MarketWhyDoc>(key).catch(() => null);
  const same = prev?.status === 'ai' && prev.date === view.day && Math.sign(prev.change) === Math.sign(change);
  if (!deps.force && same && (at - prev!.at < 90 * 60_000 && prev!.session === session || prev!.session === 'closed')) return prev!;
  const f = marketFacts(view.day, session, change, await (deps.articles ?? marketArticles)(), at);
  const base = { at, date: view.day, session, change, count: f.articles.length };
  const run = async (): Promise<MarketWhyDoc> => {
    if (!enoughCoverage(f)) return { ...base, status: 'none', reason: 'coverage' };
    const model: Model = deps.model ?? ((system, input) => callMoveModel(system, input));
    const input = { moved: 'U.S. stocks ' + (change > 0 ? 'ROSE' : 'FELL'), date: view.day, headlines: f.articles.map((a, i) => ({ id: i + 1, title: a.title, source: a.source, trusted: publisher(a).trusted })) };
    let raw = (await model(MARKET_SYSTEM, input)).raw, c = checkMarket(raw, f), fix = c.ok ? '' : c.reason;
    for (let turn = 0; turn < 2; turn++) {
      if (!c.ok) {
        if (turn) break;
        raw = (await model(MARKET_SYSTEM, { ...input, rejected: raw, fix: REWRITE + fix })).raw; c = checkMarket(raw, f);
        if (!c.ok) break;
      }
      const verdict = (await model(MARKET_REVIEW, { measured: input.moved, session_date: view.day, sentences: { en: c.line.en, ko: c.line.ko, ja: c.line.ja }, cited: c.cited.map(a => ({ title: a.title, source: a.source })) })).raw;
      const bad = marketReviewFailure(verdict);
      if (!bad) return { ...base, status: 'ai', line: c.line, sources: c.cited.map(({ title, source, publishedAt }) => ({ title, source, publishedAt })) };
      let note = bad; try { note += ': ' + String(JSON.parse(verdict).reason).slice(0, 300); } catch { /* 형식이 깨진 답 */ }
      if (turn) return { ...base, status: 'none', reason: bad, note };
      raw = (await model(MARKET_SYSTEM, { ...input, rejected: raw, fix: 'An auditor rejected this: ' + note })).raw; c = checkMarket(raw, f); fix = c.ok ? '' : c.reason;
      if (!c.ok) break;
    }
    return { ...base, status: 'none', reason: c.ok ? 'review' : c.reason, note: raw.slice(0, 400) };
  };
  const doc = await run().catch((): MarketWhyDoc => ({ ...base, status: 'none', reason: 'model' }));
  // 확인된 이유는 그날 그대로 참이다 — 새 회차가 비었다고 지우지 않는다
  if (doc.status === 'none' && same) return prev!;
  await setInCache(key, doc, TTL);
  return doc;
}
