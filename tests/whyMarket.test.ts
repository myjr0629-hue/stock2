import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { DOMParser } from '@xmldom/xmldom';
import { emptySnapshot } from '../src/lib/seo/earningsPage';
import { etWallTimeToMs } from '../src/lib/marketSession';
import { prevTradingDate, sessionCloseMinutes } from '../src/lib/marketCalendar';
import { normalizeFrom } from '../src/lib/marketing/storeRedirect';

const base = 'https://local.test';
const day = '2026-12-22';
const data = new Map<string, any>();
let now = 0, failure = '', http = 0;
const requests: string[] = [];
Date.now = () => now;
globalThis.fetch = async () => { http++; throw Error('external request'); };
function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => emptySnapshot(now) });
stub('../src/services/redisClient', {
  mgetFromCacheStrict: async (keys: string[]) => {
    assert.ok(keys.length <= 120);
    requests.push(...keys);
    if (failure && keys.some(k => k.startsWith(failure))) throw Error('offline');
    return keys.map(k => data.get(k) ?? null);
  },
  getAuthoritativeCache: async () => ({ ok: failure !== 'shock', value: 1 }),
});
stub('@upstash/redis', { Redis: { fromEnv: () => ({ lrange: async (k: string) => data.get(k) ?? [] }) } });
stub('../src/services/intrinioClient', {
  SNAP_LAST_GOOD_PREFIX: 'quote:',
  peekOfficialSessionClose: async (t: string, d: string, prev: string) => {
    assert.equal(prev, prevTradingDate(d));
    if (failure === 'close') throw Error('offline');
    return data.get('close:' + d + t) ?? null;
  },
});

const { MOVE_PUBLIC_SWITCH, moveDay, moveKey } = require('../src/services/watchlistMovePublic');
const { whySession } = require('../src/services/whyPageService');
const { readWhyMarket, closingReason } = require('../src/services/whyMarketService');
const { rankedFunds, sectorReason } = require('../src/lib/seo/whyMarket');
const page = require('../src/app/[locale]/why/market/page');
const hub = require('../src/app/[locale]/why/page');
const ticker = require('../src/app/[locale]/why/[symbol]/page');
const og = require('../src/app/[locale]/why/market/opengraph-image');
const { buildSitemap } = require('../src/lib/seo/sitemap');
const rss = require('../src/app/[locale]/why/feed.xml/route');
const smart = require('../src/app/feeds/smartnews/feed');
const props = (locale = 'en') => ({ params: Promise.resolve({ locale, symbol: 'MARKET' }) });
const html = async (l = 'en') => renderToStaticMarkup(await page.default(props(l)));
const meta = (l = 'en') => page.generateMetadata(props(l));
const map = async () => (await buildSitemap()).filter((e: any) => e.url.endsWith('/why/market'));
const locales = ['en', 'ko', 'ja'] as const;
const funds = ['SPY', 'QQQ', 'DIA', 'IWM', 'XLK', 'XLB', 'XLI', 'XLC', 'XLE', 'XLV', 'XLF', 'XLP'];
const chips = ['AMD', 'NVDA', 'MU', 'ARM', 'TSM'];
const line = { en: 'Chip stocks fell after export restrictions tightened.', ko: '수출 규제 강화로 반도체주가 내렸습니다.', ja: '輸出規制の強化で半導体株が下落しました。' };
const cause = { en: 'Oil prices rose after a supply disruption.', ko: '공급 차질로 유가가 올랐습니다.', ja: '供給の混乱で原油価格が上昇しました。' };

function price(t: string, pct: number, at = now - 60000) {
  const d = moveDay(now);
  if (whySession(d, now) === 'closed') data.set('close:' + d + t, { close: 100 + pct, prevClose: 100 });
  else data.set('quote:' + t, { rt: {
    eod_close_price: 100, eod_close_date: prevTradingDate(d),
    normal_market_hours_last_price: 100 + pct, normal_market_hours_last_time: new Date(at).toISOString(),
    last_price: 100 + pct, last_time: new Date(at).toISOString(),
  } });
}
function reset(date: string, minutes: number, a = -0.6, b = -1) {
  now = etWallTimeToMs(date, minutes);
  failure = '';
  data.clear();
  requests.length = 0;
  data.set(MOVE_PUBLIC_SWITCH, 1);
  [a, b, -1, 1, -5, 3, -2, 1, 5, 2, -1, -3].forEach((p, i) => price(funds[i], p));
}
function shock(direction = 'down') {
  const d = moveDay(now), at = etWallTimeToMs(d, 480);
  const event = { at, session: d, direction, evidenceIds: ['report'],
    sources: [{ id: 'report', headline: 'Oil report', source: 'A&B Wire', publishedAt: new Date(at - 60000).toISOString() }],
    copy: Object.fromEntries(locales.map(l => [l, { cause: cause[l], read: 'PRIVATE' }])) };
  data.set('futures:shock:' + d, [event]);
  return event;
}
function stock(t: string, change: number) {
  const date = moveDay(now), session = whySession(date, now);
  const at = session === 'closed' ? etWallTimeToMs(date, sessionCloseMinutes(date) + 1) : now - 80000;
  const doc = { status: 'ai', at, line: { ...line, cause: 'sector' },
    facts: { ticker: t, session, date, change, sector: { symbol: 'SMH', change: -2 } },
    cited: [{ title: 'Chip shares fall after export restrictions tighten', source: 'Test Wire', publishedAt: new Date(at - 120000).toISOString() }] };
  data.set(moveKey(t, date), doc);
  price(t, change);
  return doc;
}
async function feed(l: string, smartNews = false) {
  const response = smartNews ? await smart.smartNewsResponse(l) : await rss.GET(null, props(l));
  const xml = await response.text();
  const doc = new DOMParser({ onError: (_: unknown, s: string) => assert.fail(s) }).parseFromString(xml, 'application/xml');
  return Array.from(doc.getElementsByTagName('item')).filter(i => i.textContent?.includes('/why/market?'));
}

test('지수 하락 · 3언어 렌더, 메타, OG, FAQ, 허브, 사이트맵, 일반 RSS와 SmartNews', async () => {
  reset(day, 630);
  shock();
  const titles = { en: 'Why Is the Stock Market Down Today? Dec 22', ko: '미국 증시, 오늘 왜 떨어졌나 · 12월 22일', ja: '米国株は今日なぜ下がった？ 12月22日' };
  const entries = await map();
  assert.equal(entries.length, 3);
  for (const l of locales) {
    const h = await html(l), m = await meta(l);
    const url = base + '/' + l + '/why/market';
    assert.equal(m.title, titles[l]);
    assert.equal(m.description, cause[l]);
    assert.equal(m.robots.index, true);
    assert.equal(m.alternates.canonical, url);
    for (const x of [...locales, 'x-default']) assert.equal(m.alternates.languages[x], base + '/' + (x === 'x-default' ? 'en' : x) + '/why/market');
    assert.deepEqual(entries.find((e: any) => e.url === url).alternates.languages, m.alternates.languages);
    assert.ok(h.includes('href="/app?from=' + normalizeFrom('why_market_' + l) + '"'));
    assert.match(h, /A&amp;B Wire/);
    assert.match(h, /07:59 ET/);
    assert.doesNotMatch(h, /PRIVATE|real.time|실시간|リアルタイム/i);
    const graph = JSON.parse(h.match(/application\/ld\+json">(.+?)<\/script>/)![1])['@graph'];
    assert.equal(graph[1]['@type'], 'Article');
    assert.equal(graph[1].headline, titles[l]);
    assert.equal(graph[1].image[0], url + '/opengraph-image');
    assert.equal(graph[2]['@type'], 'FAQPage');
    assert.equal(graph[2].mainEntity.length, 2);
    assert.ok(renderToStaticMarkup(await hub.default(props(l))).includes('/' + l + '/why/market'));
    for (const sn of l === 'ko' ? [false] : [false, true]) {
      const items = await feed(l, sn);
      assert.equal(items.length, 1);
      const body = items[0].textContent!;
      assert.ok(body.includes(titles[l]) && body.includes(cause[l]));
      assert.ok(body.includes(url + '?from=' + (sn ? 'smartnews_' : 'rss_') + l));
      assert.match(body, /signumhq:why:market:2026-12-22:reg/);
      assert.match(body, /A&amp;B Wire/);
    }
  }
  const image = await og.default();
  assert.match(image.headers.get('Cache-Control'), /s-maxage=300/);
  assert.ok((await image.arrayBuffer()).byteLength > 1000);
  assert.equal(requests.filter(k => k === 'quote:SPY').length, 1);
  const view = await readWhyMarket();
  assert.deepEqual(rankedFunds(view, 1).map((f: any) => f.ticker), ['XLE', 'XLB', 'XLV']);
  assert.deepEqual(rankedFunds(view, -1).map((f: any) => f.ticker), ['XLK', 'XLP', 'XLI']);
});

test('상승, 엇갈림, 소폭 등락, 경계값, 선물 역방향과 원인 없음', async () => {
  reset(day, 640, 0.3, 0.1);
  shock('up');
  assert.match((await meta()).title, /Up Today/);
  assert.match((await meta('ko')).title, /올랐나/);
  assert.match((await meta('ja')).title, /上がった/);
  reset(day, 650, 1, -1);
  shock();
  assert.match((await meta()).title, /Mixed/);
  assert.equal((await meta()).robots.index, false);
  reset(day, 660, -0.299, -0.1);
  assert.match((await meta()).title, /Mixed/);
  reset(day, 670);
  shock('up');
  assert.equal((await meta()).robots.index, false);
  assert.equal((await feed('en')).length, 0);
  assert.equal((await feed('ja', true)).length, 0);
  assert.deepEqual(await map(), []);
  assert.doesNotMatch(await html(), /"Article"|FAQPage/);
  assert.match(await html('ko'), /단일 원인은 확인되지/);
  shock().evidenceIds = [];
  assert.equal((await meta()).robots.index, false);
  reset(day, 680);
  shock();
  price('QQQ', -3, now - 310000);
  assert.equal((await meta()).robots.index, false);
  assert.doesNotMatch((await meta()).title, /Down/);
});

test('같은 기사 5종목, 절대 등락순과 종목 링크, 다른 사건·중복 제외, 선물 우선', async () => {
  reset(day, 690);
  chips.forEach((t, i) => stock(t, -2 - i));
  const view = await readWhyMarket();
  assert.equal(view.reason.text.en, line.en);
  const h = await html();
  assert.ok(h.indexOf('/why/TSM') < h.indexOf('/why/AMD'));
  for (const t of chips) assert.ok(h.includes('href="/en/why/' + t + '"'));
  const rows = structuredClone(view.stocks);
  assert.equal(sectorReason([...rows.slice(1), rows[1]], 'down'), null);
  rows[0].move.sources[0].title = 'Different semiconductor news';
  assert.equal(sectorReason(rows, 'down'), null);
  reset(day, 700);
  chips.forEach(t => stock(t, -3));
  shock();
  assert.equal((await meta()).description, cause.en);
});

test('공휴일·주말·조기 폐장 직전과 직후, 장전 기준', async () => {
  reset(day, 510);
  shock();
  assert.match(await html(), /Premarket/);
  reset('2026-12-24', 779);
  shock();
  assert.match(await html(), /Regular trading/);
  for (const [date, minutes] of [['2026-12-24', 782], ['2026-12-25', 630], ['2026-12-27', 720], ['2026-12-28', 235]] as const) {
    reset(date, minutes);
    chips.forEach(t => stock(t, -2));
    const h = await html();
    assert.match(h, /Regular close/);
    assert.match(h, /Dec 24 13:00 ET/);
    if (date !== '2026-12-24') {
      assert.equal((await meta()).title, 'Why Did the Stock Market Fall on Dec 24?');
      for (const l of locales) assert.doesNotMatch((await meta(l)).title, /today|오늘|今日/i);
    }
    assert.equal((await meta()).robots.index, true);
  }
});

test('스위치 차단, 읽기 실패, 예약 경로, 외부 요청 없음', async () => {
  reset(day, 720);
  shock();
  assert.ok((await meta()).robots.index);
  data.set(MOVE_PUBLIC_SWITCH, 0);
  assert.equal((await meta()).robots.index, false);
  assert.deepEqual(await map(), []);
  assert.equal((await feed('ko')).length, 0);
  for (const key of [MOVE_PUBLIC_SWITCH, 'quote:', 'wl-ai:move:v2:', 'shock', 'close']) {
    reset(day, key === 'close' ? 1000 : 730 + key.length * 5);
    shock();
    failure = key;
    assert.equal((await meta()).robots.index, false, key);
  }
  await assert.rejects(ticker.default(props()), /404/);
  await assert.rejects(page.default(props('fr')), /404/);
  assert.equal(http, 0);
});

test('마감 검사를 통과한 서사의 첫 보도 문장만 채택하고 마감 뒤 기사·검사 탈락은 제외', async () => {
  const { buildGenerationGuard, crossBriefKey } = require('../src/lib/ai/crossBriefServe');
  const { newsEvidence, regularClose } = require('../scripts/lambda-cross-sector/closingReport');
  const fixture = require('./fixtures/crossBriefServe.v4.json');
  const d = '2026-10-22', generated = new Date('2026-10-22T21:50:00Z');
  reset(d, 1080);
  const close = (symbol: string, changePct: number) => regularClose({ symbol, changePct, price: 100, prevClose: 101,
    marketTime: '2026-10-22T20:00:00Z', source: 'YAHOO', isStale: false }, symbol, d, generated);
  const news = newsEvidence([{ title: 'Morning release', published_utc: '2026-10-22T12:30:00Z', source: 'Source' }], d, generated);
  const tri = (ko: string, en: string, ja: string) => ({ ko, en, ja });
  const n = {
    version: 1, causeRefs: [{ newsId: 'market-1', kind: 'reported_context' }],
    verdict: tri('S&P 500 -1.21%, NASDAQ 종합 -2.60%로 성장주 중심 하락.', 'S&P 500 -1.21% and NASDAQ Composite -2.60% closed lower, led by growth stocks.', 'S&P 500 -1.21%、NASDAQ総合 -2.60%で成長株中心に下落。'),
    whatHappened: tri('반도체가 약세를 주도했으며 주도주 낙폭이 시장보다 컸다.', 'Semiconductors led the decline, with leaders falling more than the market.', '半導体が下落を主導し、主力株の下落幅が市場を上回った。'),
    why: tri('2026-10-22 08:30 ET Source 보도는 장중 재료다. 성장주 부담으로 연결된다는 해석이며 인과는 미확인이다.', 'The Source report at 2026-10-22 08:30 ET provided session context. A link to growth-stock pressure is interpretation, not a confirmed cause.', '2026-10-22 08:30 ETのSource報道は取引中の背景材料。成長株への圧力との関連は解釈で、因果は未確認。'),
    indicators: tri('당장의 불안이 석 달 뒤보다 낮다(VIX/VIX3M). 금리·달러·옵션 포지션 수치는 제공되지 않았다.', 'Near-term fear is below three-month fear (VIX/VIX3M). Yield, dollar and options positioning readings are not provided.', '当面の不安は三か月先より低い(VIX/VIX3M)。金利・ドル・オプションの数値は提供されていない。'),
    watchNext: tri('일정은 제공되지 않았다. 단기 불안이 커지면 부담 증가, 줄면 긴장 완화로 해석한다.', 'No schedule is provided. Higher near-term fear indicates more strain, lower fear indicates easing strain.', '予定は提供されていない。当面の不安拡大は負担増、縮小は緊張緩和を示す。'),
  };
  const b = structuredClone(fixture.brief);
  b.date = d;
  b.generatedAt = generated.toISOString();
  b.reportEvidence = { news, regularClose: { spx: close('^GSPC', -1.21), nasdaq: close('^IXIC', -2.60) }, events: [] };
  b.structured.closingNarrative = n;
  b.structured.marketOverview.summary = n.verdict;
  b.guard = buildGenerationGuard({ brief: b, source: fixture.prompt + JSON.stringify(b.reportEvidence), provider: 'a55', model: 'fixture' });
  assert.ok(b.guard.ok, JSON.stringify(b.guard.reasons));
  data.set(crossBriefKey('v4', d), b);
  chips.forEach(t => stock(t, -3));
  shock('up');
  assert.equal((await meta()).description, 'The Source report at 2026-10-22 08:30 ET provided session context.');
  assert.equal((await meta('ja')).description, '2026-10-22 08:30 ETのSource報道は取引中の背景材料。');
  assert.equal((await meta('ko')).description, '2026-10-22 08:30 ET Source 보도는 장중 재료다.');
  assert.equal(closingReason(n, [{ ...news[0], timing: 'after_cash_close' }], now, now), null);
  now += 600000;
  b.guard.ok = false;
  assert.equal((await meta()).description, line.en);
  now += 600000;
  failure = 'postmarket:';
  assert.equal((await meta()).robots.index, false);
});

test('검색 통보는 종목이 없어도 세션별 한 번, 실패 후에만 재시도', async () => {
  // 인증·생성 경로는 실행하지 않고 실제 통보 함수의 입출력만 메모리로 대체한다.
  const ts = require('typescript');
  const route = require('node:fs').readFileSync('src/app/api/cron/move-why/route.ts', 'utf8');
  const fn = route.slice(route.indexOf('async function tellSearchEngines'), route.indexOf('export async function GET'));
  const calls: string[][] = [];
  let ok = true;
  const tell = require('node:vm').runInNewContext(ts.transpile(fn, { target: ts.ScriptTarget.ES2020 }) + '\ntellSearchEngines', {
    readWhyMarket, moveDay, readWhyFeed: async () => [], INDEXNOW_HOST: 'local.test',
    submitIndexNow: async (urls: string[]) => { calls.push([...urls]); return { ok, status: 500 }; },
    getFromCache: async (key: string) => data.get(key),
    setInCache: async (key: string, value: unknown) => data.set(key, value),
  });
  reset(day, 500);
  assert.equal(await tell(now), 0);
  shock();
  assert.equal(await tell(now), 1);
  assert.equal(await tell(now), 0);
  assert.deepEqual(calls[0].filter(p => p.endsWith('/market')).sort(), locales.map(l => base + '/' + l + '/why/market').sort());
  now = etWallTimeToMs(day, 600);
  price('SPY', -1);
  price('QQQ', -1);
  ok = false;
  await assert.rejects(tell(now), /indexnow/);
  ok = true;
  assert.equal(await tell(now), 1);
  assert.equal(await tell(now), 0);
  assert.equal(calls.length, 3);
  assert.equal(http, 0);
});

test('다른 매체에서도 원인 절 전체가 같아야 합산하고 업종·방향·사건이 다르면 분리', async () => {
  reset(day, 805);
  chips.forEach((t, i) => {
    const doc = stock(t, -2);
    doc.cited[0].title = 'Chip shares slide on new export rules, report ' + i;
    doc.line.en = 'Chip stocks fell after parliament approved new export rules for processors, dragging ' + t + ' lower.';
  });
  const { stocks, reason } = await readWhyMarket();
  assert.equal(reason.kind, 'sector');
  assert.equal(reason.sources.length, 5);
  for (const change of [
    (s: any) => { s.move.text.en = s.move.text.en.replace('approved', 'rejected'); },
    (s: any) => { s.move.sector.symbol = 'XLK'; },
    (s: any) => { s.change = 1; },
    (s: any) => { s.move.cause = 'company'; },
  ]) {
    const rows = structuredClone(stocks);
    change(rows[0]);
    assert.equal(sectorReason(rows, 'down'), null);
  }
  assert.equal(http, 0);
});

test('3종목만 같은 사건이면 그 업종이 지수를 같은 방향으로 이끈 날에만 채택', async () => {
  reset(day, 690);
  chips.forEach(t => stock(t, -3));
  const rows = structuredClone((await readWhyMarket()).stocks).slice(0, 3);
  const funds = (tech: number) => ['XLK', 'XLC', 'XLY', 'XLE', 'XLF', 'XLV', 'XLI', 'XLB', 'XLP', 'XLRE', 'XLU']
    .map((ticker, i) => ({ ticker, quote: { price: 1, at: now, session: 'reg', change: i ? 0.5 - i * 0.1 : tech } }));
  assert.equal(sectorReason(rows, 'down', funds(-2.5)).kind, 'sector');
  assert.equal(sectorReason(rows, 'down', funds(-0.1)), null);      // 다른 업종이 더 내림
  assert.equal(sectorReason(rows, 'mixed', funds(-2.5)), null);
  assert.equal(sectorReason(rows, 'down', funds(-2.5).slice(0, 5)), null); // 업종 자료 부족
  assert.equal(sectorReason(rows.slice(0, 2), 'down', funds(-2.5)), null);
});

test('마감 직후 공식 종가가 없으면 마감 2분 안의 마지막 정규장 체결로 지수·원인을 보인다', async () => {
  reset(day, 1000);
  chips.forEach(t => stock(t, -3));
  for (const k of [...data.keys()]) if (k.startsWith('close:')) data.delete(k);
  const close = etWallTimeToMs(day, 960);
  const last = (t: string, pct: number, at: number) => data.set('quote:' + t, { rt: { eod_close_price: 100, eod_close_date: prevTradingDate(day),
    normal_market_hours_last_price: 100 + pct, normal_market_hours_last_time: new Date(at).toISOString() } });
  [['SPY', -0.4], ['QQQ', -1.3], ['XLK', -2.2], ...chips.map(t => [t, -3])].forEach(([t, p]) => last(t as string, p as number, close - 1000));
  assert.equal((await meta()).title, 'Why Is the Stock Market Down Today? Dec 22');
  assert.equal((await meta()).description, line.en);
  now += 300000;
  last('QQQ', -1.3, close - 200000);   // 마감 전 값은 종가로 쓰지 않는다
  assert.equal((await meta()).robots.index, false);
});
