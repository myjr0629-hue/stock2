// 피드 GET과 공개 판정을 함께 실행한다. 모든 기사·시세는 가상 저장본이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMParser, type Element } from '@xmldom/xmldom';
import { emptySnapshot } from '../src/lib/seo/earningsPage';
import { record } from './earningsScorecardFixture';

const base = 'https://www.signumhq.com';
const day = '2026-12-22';
const at = (date: string, time: string) => Date.parse(date + 'T' + time + ':00Z');
let now = at(day, '16:00');
Date.now = () => now;
const values = new Map<string, unknown>();
let failure = '', earnings = false;
const reads: string[] = [];
let http = 0;
globalThis.fetch = async () => { http++; throw Error('unexpected request'); };

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/services/redisClient', {
  mgetFromCacheStrict: async (keys: string[]) => {
    reads.push(...keys);
    if (failure && keys.some(k => k.startsWith(failure))) throw Error('offline');
    return keys.map(k => values.get(k) ?? null);
  },
});
stub('../src/services/intrinioClient', {
  SNAP_LAST_GOOD_PREFIX: 'quote:',
  peekOfficialSessionClose: async () => {
    if (failure === 'close') throw Error('offline');
    return null;
  },
});
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => ({
  ...emptySnapshot(now), recordsOk: earnings, records: earnings ? { JPM: [record()] } : {},
}) });
const { MOVE_PUBLIC_SWITCH, moveKey } = require('../src/services/watchlistMovePublic');
const routes = {
  en: require('../src/app/feeds/smartnews/en.xml/route'),
  ja: require('../src/app/feeds/smartnews/ja.xml/route'),
};
const rss = require('../src/app/[locale]/why/feed.xml/route');
const sector = {
  cause: 'sector',
  en: 'Chip stocks fell after the government tightened export controls on advanced chips.',
  ja: '政府が先端半導体の輸出規制を強化したことを受け、半導体株が下落しました。',
  ko: '정부가 첨단 반도체 수출 규제를 강화하면서 반도체주가 하락했습니다.',
};
const company = {
  cause: 'company',
  en: 'Apple shares rose after the company announced a new supply agreement.',
  ja: 'アップルが新たな供給契約を発表し、同社の株価は上昇しました。',
  ko: '애플이 새 공급 계약을 발표하면서 주가가 올랐습니다.',
};
function put(ticker: string, change: number, date = day, session = 'reg', time = '15:55') {
  const ms = at(date, time);
  const doc = { status: 'ai', at: ms, line: { ...(change < 0 ? sector : company) },
    facts: { ticker, date, session, change, market: 0.19, sector: { symbol: change < 0 ? 'SMH' : 'XLK', change: change < 0 ? -1.4 : 0.72 } },
    cited: [{ title: change < 0 ? 'Chip stocks fall on new export controls' : 'Apple shares rise on supply deal',
      publishedAt: new Date(ms - 600000).toISOString(), source: change < 0 ? 'Example Markets' : 'Example Wire' }],
  };
  values.set(moveKey(ticker, date), doc);
  if (session !== 'closed') values.set('quote:' + ticker, { rt: {
    eod_close_date: '2026-12-21', eod_close_price: 100,
    normal_market_hours_last_time: new Date(now).toISOString(), normal_market_hours_last_price: change < 0 ? 98 : 104,
    last_time: new Date(now).toISOString(), last_price: 102,
  } });
  return doc;
}
function reset(ms: number) {
  now = ms;
  values.clear();
  values.set(MOVE_PUBLIC_SWITCH, '1');
  reads.length = 0;
  earnings = false;
  failure = '';
}
function parse(xml: string) {
  return new DOMParser({ onError: (_, msg) => assert.fail(msg) }).parseFromString(xml, 'application/xml').documentElement!;
}
function first(node: Element, tag: string) {
  const el = node.getElementsByTagName(tag).item(0);
  assert.ok(el, tag);
  return el;
}
const value = (item: Element, tag: string) => first(item, tag).textContent!;
const body = (item: Element) => parse('<article>' + value(item, 'content:encoded') + '</article>');
const general = (locale: string) => rss.GET(new Request(base + '/' + locale + '/why/feed.xml'), { params: Promise.resolve({ locale }) });
async function feed(l: 'en' | 'ja' | 'ko' = 'en', smart = true) {
  const response: Response = smart && l !== 'ko' ? await routes[l].GET() : await general(l);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control')!, /s-maxage=600\b/);
  assert.equal(response.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
  const xml = await response.text();
  const root = parse(xml);
  assert.equal(root.getAttribute('version'), '2.0');
  assert.equal(value(root, 'language'), l);
  assert.equal(value(root, 'ttl'), '10');
  if (!smart || l === 'ko') {
    assert.equal(root.lookupNamespaceURI('atom'), 'http://www.w3.org/2005/Atom');
    const link = first(root, 'atom:link');
    assert.equal(link.getAttribute('href'), base + '/' + l + '/why/feed.xml');
    assert.equal(link.getAttribute('rel'), 'self');
    assert.equal(link.getAttribute('type'), 'application/rss+xml');
    assert.equal(value(root, 'link'), base + '/' + l + '/why');
  }
  assert.equal(http, 0);
  return Array.from(root.getElementsByTagName('item'));
}

test('두 SmartFormat과 세 RSS에 같은 이유·저장 수치·출처·시각·고지, 업종은 절대 등락률 1위로 통합', async () => {
  reset(at(day, '16:00'));
  const nv = put('NVDA', -4.25);
  put('AMD', -1.98, day, 'reg', '15:54').cited[0].title = '  CHIP stocks   fall on new export controls ';
  put('AAPL', 2.33, day, 'reg', '15:57');
  const titles = { en: 'Why Is Nvidia (NVDA) Stock Down Today? Dec 22', ja: 'エヌビディア(NVDA)の株価はなぜ下がった？ 12月22日',
    ko: '엔비디아(NVDA) 주가, 오늘 왜 떨어졌나 · 12월 22일' };
  for (const l of ['en', 'ja', 'ko'] as const) {
    const items = await feed(l, false);
    assert.equal(items.length, 2);
    const [lead, next] = items;
    assert.equal(value(lead, 'title'), titles[l]);
    assert.equal(value(lead, 'guid'), 'signumhq:why:NVDA:2026-12-22:reg');
    assert.equal(value(lead, 'link'), base + '/' + l + '/why/NVDA?from=rss_' + l);
    assert.equal(value(lead, 'pubDate'), new Date(nv.at).toUTCString());
    const image = base + '/' + l + '/why/NVDA/opengraph-image';
    assert.equal(first(lead, 'media:thumbnail').getAttribute('url'), image);
    const article = body(lead);
    assert.equal(first(article, 'img').getAttribute('src'), image);
    assert.equal(article.getElementsByTagName('p').length, 5);
    assert.equal(body(next).getElementsByTagName('p').length, 4);
    assert.equal(value(body(next), 'p'), company[l]);
    assert.equal(value(article, 'p'), sector[l]);
    for (const s of ['4.25%', 'SMH', '-1.40%', 'S&P 500', '+0.19%', '10:55 ET', 'AMD -1.98%', '10:54 ET',
      'Example Markets', '10:45 ET', 'AI', { en: 'investment advice', ko: '투자 조언', ja: '投資助言' }[l]]) {
      assert.ok(article.textContent!.includes(s), s);
    }
    assert.doesNotMatch(article.textContent!, /Chip stocks fall on new export controls|2\.00%/);
    if (l !== 'ko') {
      const smart = await feed(l);
      assert.equal(smart.length, 2);
      for (const [i, item] of smart.entries()) {
        assert.equal(value(item, 'link'), value(items[i], 'link').replace('rss_', 'smartnews_'));
        assert.equal(value(item, 'content:encoded'), value(items[i], 'content:encoded'));
        assert.equal(value(item, 'guid'), value(items[i], 'guid'));
      }
    }
  }
  assert.equal((await general('fr')).status, 404);
});

test('글 수정 후 GUID 유지, 장전·정규장 구분, XML과 본문 특수문자 한 번만 복원', async () => {
  reset(at(day, '13:00'));
  put('AAPL', 3, day, 'pre', '12:50');
  const [pre] = await feed();
  assert.match(value(pre, 'title'), /Premarket/);
  assert.match(value(pre, 'guid'), /:pre$/);
  now = at(day, '16:10');
  put('AAPL', 3);
  const [before] = await feed();
  now += 600000;
  const edited = put('AAPL', 3.5, day, 'reg', '16:18');
  edited.cited[0].source = 'A&B "Wire" <desk> ]]> \u0001';
  edited.line.en = "Apple's A&B <deal> was announced.";
  edited.facts.market = 0;
  const [after] = await feed();
  assert.equal(value(after, 'guid'), value(before, 'guid'));
  assert.notEqual(value(after, 'guid'), value(pre, 'guid'));
  assert.equal(value(after, 'pubDate'), new Date(edited.at).toUTCString());
  assert.equal(value(body(after), 'p'), edited.line.en);
  assert.ok(body(after).textContent!.includes('A&B "Wire" <desk> ]]>'));
  assert.match(body(after).textContent!, /0\.00%/);
  assert.equal(body(after).getElementsByTagName('desk').length, 0);
});

test('휴장과 주말에는 직전 조기 마감부터 3거래일만, 같은 근거도 날짜별 구분', async () => {
  reset(at('2026-12-27', '16:00'));
  put('NVDA', -4, '2026-12-24', 'closed', '18:10');
  put('AMD', -2, '2026-12-23', 'closed', '21:10');
  put('AAPL', 3, day, 'closed', '21:10');
  put('TSLA', 7, '2026-12-21', 'closed', '21:10');
  const items = await feed();
  assert.equal(items.length, 3);
  assert.equal(value(items[0], 'title'), 'Why Did Nvidia (NVDA) Stock Fall on Dec 24?');
  assert.match(value(items[1], 'guid'), /AAPL:2026-12-22/);
  assert.match(value(items[2], 'guid'), /AMD:2026-12-23/);
  assert.ok(reads.every(k => !k.includes('2026-12-21')));
  for (const item of [...items, ...await feed('ko')]) assert.doesNotMatch(value(item, 'title'), /today|오늘/i);
  failure = 'close';
  assert.equal((await feed()).length, 0);
});

test('빈 피드·실적 공존·스위치 꺼짐·읽기 실패에도 주간 글은 보존', async () => {
  const date = '2026-10-16';
  reset(at(date, '21:00'));
  assert.equal((await feed()).length, 0);
  earnings = true;
  now += 600000;
  put('NVDA', -4, date, 'closed', '20:10');
  const both = await feed();
  assert.equal(both.length, 2);
  assert.match(value(both[0], 'guid'), /earnings/);
  assert.equal((await feed('en', false)).length, 1);
  for (const mode of ['off', 'switch', 'docs']) {
    values.set(MOVE_PUBLIC_SWITCH, mode === 'off' ? 0 : 1);
    failure = mode === 'switch' ? MOVE_PUBLIC_SWITCH : mode === 'docs' ? moveKey('NVDA', date) : '';
    if (mode === 'docs') now += 600000;
    const remaining = await feed();
    assert.equal(remaining.length, 1);
    assert.equal(value(remaining[0], 'guid'), value(both[0], 'guid'));
    assert.equal((await feed('ja', false)).length, 0);
  }
});

test('검증 안 된 글·기사 누락·방향 반전·전문 용어·권유 제외, 비교값 누락 시 지어내지 않음', async () => {
  reset(at(day, '16:40'));
  put('NVDA', -4).status = 'none';
  put('AMD', -3).cited = [];
  put('TSLA', 4).line.en = 'Investors should buy shares.';
  put('META', 2).line.en = 'Shares rose on dark pool trades.';
  put('MSFT', 3).facts.change = -3;
  const apple = put('AAPL', 2);
  Object.assign(apple.facts, { sector: null, market: null });
  const items = await feed();
  assert.equal(items.length, 1);
  assert.match(value(items[0], 'guid'), /AAPL/);
  assert.doesNotMatch(body(items[0]).textContent!, /SPY|XLK|ETF/);
  failure = 'quote:';
  assert.equal((await feed()).length, 0);
});

test('대표 글 15건 제한 뒤의 같은 업종 종목도 대표 본문에 포함', async () => {
  reset(at(day, '17:00'));
  put('NVDA', -8);
  put('AMD', -1);
  const tickers = 'AAPL MSFT AMZN META GOOGL TSLA JPM BAC XOM NFLX WMT ORCL DIS NKE HD V'.split(' ');
  tickers.forEach((ticker, i) => put(ticker, 7 - i / 4));
  const items = await feed();
  assert.equal(items.length, 15);
  assert.match(body(items[0]).textContent!, /AMD -1\.00%/);
  assert.match(value(items[14], 'guid'), /:NKE:/);
});

test('등록된 언더커런트 피드: «왜 움직였나»가 앞, 카드가 뒤 · 어느 한쪽이 비거나 실패해도 200과 나머지 글', async () => {
  const undercurrent = require('../src/app/[locale]/feed.xml/route');
  const saved = globalThis.fetch;
  const cards = [{ ticker: 'MU', plainTitle: '마이크론 <신제품> & 전망', whyItMatters: '설명', publishedAt: '2026-12-22T10:00:00Z' }];
  let up = true;
  globalThis.fetch = async () => { if (!up) throw Error('offline'); return Response.json({ cards }); };
  const load = async (locale = 'ko') => {
    const response: Response = await undercurrent.GET(new Request(base + '/' + locale + '/feed.xml'), { params: Promise.resolve({ locale }) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control')!, /s-maxage=900\b/);
    return Array.from(parse(await response.text()).getElementsByTagName('item'), i => value(i, 'link'));
  };
  try {
    reset(at(day, '16:00'));
    put('NVDA', -4.25);
    const why = base + '/ko/why/NVDA?from=rss_ko', card = base + '/ko/flow/MU?from=rss';
    assert.deepEqual(await load(), [why, card]);
    up = false; assert.deepEqual(await load(), [why]);
    up = true; reset(at(day, '16:00')); assert.deepEqual(await load(), [card]);
    failure = 'watchlist'; put('NVDA', -4.25); assert.ok((await load()).includes(card));
    up = false; reset(at(day, '16:00')); assert.deepEqual(await load(), []);
  } finally { globalThis.fetch = saved; }
});

test('뉴스 사이트맵: 48시간 안의 이유만 종목마다 하나, 화면 제목·확인 시각 그대로 · 읽기 실패로 빈 답은 저장 안 함', async () => {
  const news = require('../src/app/news-sitemap.xml/route');
  reset(at(day, '16:00'));
  const nv = put('NVDA', -4.25);
  put('NVDA', -2, '2026-12-21', 'closed', '21:00');       // 같은 종목의 전날 이유 → 최신 하나만
  put('AAPL', 2.33, '2026-12-18', 'closed', '21:00');     // 48시간 지남
  const res: Response = await news.GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/xml; charset=utf-8');
  const root = parse(await res.text());
  assert.equal(root.lookupNamespaceURI('news'), 'http://www.google.com/schemas/sitemap-news/0.9');
  const urls = Array.from(root.getElementsByTagName('url'));
  assert.deepEqual(urls.map(u => value(u, 'loc')), ['en', 'ja', 'ko'].map(l => `${base}/${l}/why/NVDA`));
  assert.deepEqual(urls.map(u => value(u, 'news:language')), ['en', 'ja', 'ko']);
  assert.equal(value(urls[0], 'news:title'), 'Why Is Nvidia (NVDA) Stock Down Today? Dec 22');
  assert.equal(value(urls[0], 'news:publication_date'), new Date(nv.at).toISOString());
  assert.match(res.headers.get('cache-control')!, /s-maxage=600\b/);
  reset(at(day, '16:10'));
  failure = 'watchlist';
  const empty: Response = await news.GET();
  assert.equal(empty.headers.get('cache-control'), 'no-store');
  assert.equal(parse(await empty.text()).getElementsByTagName('url').length, 0);
});
