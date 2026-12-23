import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
};
const ns = require('next/server');
let tasks = 0;
stub('next/server', { ...ns, after: () => tasks++ });
const saved = new Map<string, unknown>();
stub('../src/services/redisClient', { mgetFromCache: async (keys: string[]) => keys.map(k => saved.get(k)) });
stub('../src/services/intrinioClient', {});
stub('../src/services/watchlistAiLineService', {
  aiLineOff: () => false, entryOf: () => null,
  readLines: async () => ({ lines: {}, failed: new Set(['NVDA']), shadows: {} }),
});
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => require('../src/lib/seo/earningsPage').emptySnapshot(now) });
stub('../src/lib/marketing/coupon', { ...require('../src/lib/marketing/coupon'), androidCouponLive: () => true });
stub('../src/lib/marketing/couponClaim', { ...require('../src/lib/marketing/couponClaim'), clientIp: () => null, playCouponScreenEligible: async () => true });
globalThis.fetch = async () => { throw Error('offline'); };
const now = Date.parse('2026-12-22T16:00Z');
const move = { ticker: 'NVDA', at: now - 3600000, date: '2026-12-22', session: 'reg', change: -3,
  until: Date.parse('2026-12-22T21:00Z'), sector: null, market: null,
  text: { ko: '반도체 수출 규제가 강화되면서 엔비디아 주가가 하락했습니다.',
    ja: '半導体の輸出規制強化を受け、エヌビディアの株価は下落しました。',
    en: 'Nvidia shares fell after the announcement of tighter chip export controls.' },
  sources: [{ title: 'Example', source: 'News', publishedAt: new Date(now - 4000000).toISOString() }] };
const view = { ticker: 'NVDA', day: move.date, current: move, history: [], modified: move.at, now,
  quote: { at: now, session: 'reg', change: -2.75, price: 97.25 } };
const service = require('../src/services/whyPageService');
stub('../src/services/whyPageService', { ...service, readWhyPage: async () => view });
const locales = ['en', 'ja', 'ko'] as const;
const props = (locale: string) => ({ params: Promise.resolve({ locale, symbol: 'NVDA' }),
  searchParams: Promise.resolve({ from: 'share_why', via: 'ios' }) });

test('only dated, cited public moves carry a share deadline', async t => {
  t.mock.method(Date, 'now', () => now);
  const { MOVE_PUBLIC_SWITCH, moveKey } = require('../src/services/watchlistMovePublic');
  const { GET } = require('../src/app/api/watchlist/ai-line/route');
  saved.set(MOVE_PUBLIC_SWITCH, 1);
  const read = async (cited: unknown[]) => {
    saved.set(moveKey('NVDA', move.date), { status: 'ai', at: move.at, facts: move, line: move.text, cited });
    return (await (await GET(new Request('https://local.test/?t=NVDA&loc=ja'))).json()).why.NVDA;
  };
  assert.equal((await read(move.sources)).shareUntil, move.at + 7200000);
  assert.equal((await read([])).shareUntil, undefined);
  assert.equal((await read([{ ...move.sources[0], publishedAt: 'bad' }])).shareUntil, undefined);
});

test('click selects cached original, checks expiry, session, direction, locale and ticker', () => {
  const { tickerWhyShare, _aiLinesTest } = require('../src/components/app/watchlist/useWatchlistAiLines');
  for (const loc of locales) {
    const why = { why: move.text[loc], change: -3, session: 'reg', until: move.until, shareUntil: now + 1 };
    const slot = { at: now, why, e: null };
    _aiLinesTest.mem().set(loc + ':NVDA', slot);
    const get = (ms = now, t = 'NVDA', session = 'reg', pct = -2.75) => tickerWhyShare(t, loc, session, pct, 'ios', ms);
    assert.deepEqual(get(), { title: 'NVDA -2.75%', text: 'NVDA -2.75%\n' + why.why,
      url: 'https://www.signumhq.com/' + loc + '/why/NVDA?from=share_why&via=ios' });
    for (const invalid of [get(now + 1), get(now, 'AMD'), get(now, 'NVDA', 'closed'), get(now, 'NVDA', 'reg', 3),
      get(now, 'NVDA', 'reg', NaN), get(now, 'NVDA', 'reg', -Infinity)]) assert.equal(invalid, null);
    why.shareUntil = Infinity;
    assert.equal(get(), null);
    delete (why as any).shareUntil;
    assert.equal(get(), null);
  }
});

test('why landing keeps share source through language selection and store CTA only for share links', async () => {
  const page = require('../src/app/[locale]/why/[symbol]/page');
  for (const loc of locales) {
    const h = renderToStaticMarkup(await page.default(props(loc)));
    assert.ok(h.includes('href="/app?from=share_why&amp;l=' + loc + '"'));
    assert.equal(h.match(/class="cta"/g)?.length, 1);
    assert.equal(h.match(/why\/NVDA\?from=share_why&amp;via=ios/g)?.length, 3);
    const plain = renderToStaticMarkup(await page.default({ ...props(loc), searchParams: Promise.resolve({}) }));
    assert.equal(h.replace(/href="[^"]+"/g, ''), plain.replace(/href="[^"]+"/g, ''));
  }
});

test('OG includes localized name, quote and unchanged sentence, bounded cache', async t => {
  t.mock.method(Date, 'now', () => now);
  stub('next/og', { ImageResponse: class { constructor(public node: any, public options: any) {} } });
  const og = require('../src/app/[locale]/why/[symbol]/opengraph-image').default;
  for (const loc of locales) {
    const { node, options } = await og(props(loc));
    const html = renderToStaticMarkup(node);
    assert.ok(html.includes(move.text[loc]));
    assert.ok(html.includes({ en: 'Nvidia', ko: '엔비디아', ja: 'エヌビディア' }[loc]));
    assert.ok(html.includes('NVDA') && html.includes('-2.75%'));
    assert.deepEqual([options.width, options.height], [1200, 630]);
    assert.match(options.headers['Cache-Control'], /s-maxage=300/);
  }
  const old = move.until;
  try {
    move.until = now + 9000;
    assert.match((await og(props('en'))).options.headers['Cache-Control'], /s-maxage=9$/);
  } finally { move.until = old; }
});

test('app handler sends share_why straight to stores without a coupon screen; Android in-app browsers keep the intent page', async () => {
  const { GET } = require('../src/app/app/route');
  const request = (ua: string) => GET(new ns.NextRequest('https://local.test/app?from=share_why&l=ja', {
    headers: { 'user-agent': 'Mozilla/5.0 ' + ua, 'accept-language': 'ja' },
  }));
  for (const ua of ['Android; wv) KAKAOTALK 10', 'Android Line/13']) {
    const r = await request(ua);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /intent:/, '앱 안 브라우저에서는 스토어 앱을 여는 단추 화면');
  }
  for (const ua of ['Android Chrome']) {
    const r = await request(ua);
    assert.equal(r.status, 302);
    const target = new URL(r.headers.get('location'));
    assert.equal(target.hostname, 'play.google.com');
    assert.equal(new URLSearchParams(target.searchParams.get('referrer')).get('utm_source'), 'share_why');
  }
  const store = require('../src/lib/marketing/storeRedirect');
  const build = store.appleStoreUrl;
  // 공급자 설정이 있는 경우의 태그 전달만 확인한다.
  store.appleStoreUrl = (base: string, from: string, app: string) => build(base, from, app, 'test');
  const ios = await request('iPhone KAKAOTALK 10');
  store.appleStoreUrl = build;
  assert.equal(new URL(ios.headers.get('location')).searchParams.get('ct'), 'share_why');
  assert.equal(ios.status, 302);
  assert.equal(new URL(ios.headers.get('location')).hostname, 'apps.apple.com');
  const pc = await request('Macintosh');
  assert.equal(pc.status, 200);
  assert.ok((await pc.text()).includes('utm_source%3Dshare_why'));
});

test('ticker funnel accepts Kakao human opens and clicks, ignores scrapers', async () => {
  const { POST } = require('../src/app/api/share-hit/route');
  for (const e of ['open', 'click']) {
    for (const [ua, count] of [['Mozilla/5.0 KAKAOTALK 10', 1], ['kakaotalk-scrap/1.0', 0], ['Line-poker', 0]] as const) {
      tasks = 0;
      await POST(new ns.NextRequest('https://local.test/api/share-hit?s=ticker&v=web&e=' + e, { method: 'POST', headers: { 'user-agent': ua } }));
      assert.equal(tasks, count);
    }
  }
});

test('actual button dispatch, fallback and CTA use existing anonymous ticker events once', async t => {
  const react = require('react');
  t.mock.method(react, 'useState', () => [false, () => {}]);
  t.mock.method(react, 'useRef', (current: unknown) => ({ current }));
  t.mock.method(react, 'useEffect', () => {});
  stub('../src/lib/giftShare/usePreparedGift', { usePreparedGift: () => ({
    payload: (p: unknown) => p, gateReason: () => 'off', complete: () => {},
  }) });
  const { ShareButton } = require('../src/components/share/ShareButton');
  const { WhyShareCta } = require('../src/components/share/WhyShareCta');
  const sent: ShareData[] = [], events: string[] = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    share: async (p: ShareData) => sent.push(p),
    sendBeacon: (s: string) => { if (s.startsWith('/api/share-hit?')) events.push(s); return true; },
  } });
  try {
    const content = { title: 'NVDA -2.75%', text: 'NVDA -2.75%\n' + move.text.en,
      url: 'https://www.signumhq.com/en/why/NVDA?from=share_why&via=web' };
    let active = true;
    const click = (surface: string) => ShareButton({ surface, locale: 'en', path: '/en/flow/NVDA',
      title: 'flow', text: 'snapshot', tickerShare: () => active ? content : null }).props.children[0].props.onClick;
    const event = { preventDefault() {}, stopPropagation() {} };
    const tap = click('ticker');
    assert.equal(sent.length, 0);
    await tap(event);
    assert.deepEqual(sent[0], { title: content.title, text: content.text + '\n' + content.url });
    t.mock.method(react, 'useEffect', (effect: () => void) => { effect(); effect(); });
    WhyShareCta({ locale: 'en', via: 'web' }).props.onClick();
    assert.deepEqual(events, ['tap', 'sent', 'open', 'click'].map(e => '/api/share-hit?e=' + e + '&s=ticker&v=web'));
    active = false;
    await tap(event);
    active = true;
    for (const surface of ['rank', 'wim']) await click(surface)(event);
    for (const p of sent.slice(1)) assert.deepEqual(p, { title: 'flow',
      text: 'snapshot\nhttps://www.signumhq.com/en/flow/NVDA?from=share&via=web' });
  } finally {
    if (old) Object.defineProperty(globalThis, 'navigator', old);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
