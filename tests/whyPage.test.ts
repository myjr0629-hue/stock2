// 오프라인 렌더. WHY_HTML_DIR 지정 시 375px 검사용 가상 사례를 저장한다.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeFrom } from '../src/lib/marketing/storeRedirect';
import { emptySnapshot } from '../src/lib/seo/earningsPage';

const base = 'https://local.test';
const stub = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
};
const day = '2026-12-22';
const clock = (date: string, hour: string) => Date.parse(date + 'T' + hour + ':00Z');
let now = clock(day, '16:00');
Date.now = () => now;
const values = new Map<string, any>();
const calls: string[][] = [], pv: string[] = [];
let down = false, http = 0, writes = 0, seenTtl = 0;
globalThis.fetch = async () => { http++; throw Error('unexpected HTTP'); };
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/lib/marketing/pageViewMark', { markPageView: async (g: string, l: string) => pv.push(g + '/' + l) });
stub('../src/services/redisClient', {
  mgetFromCache: async (keys: string[]) => keys.map(k => values.get(k) ?? null),
  mgetFromCacheStrict: async (keys: string[]) => {
    if (down) throw Error('offline');
    calls.push(keys);
    return keys.map(k => values.get(k) ?? null);
  },
  getFromCache: async (k: string) => { if (down) throw Error('offline'); return values.get(k) ?? null; },
  setInCache: async (k: string, v: unknown, ttl: number) => {
    if (k === 'why-page:seen:v1') { values.set(k, v); seenTtl = ttl; return true; }
    writes++; throw Error('unexpected write');
  },
});
stub('../src/services/intrinioClient', {
  SNAP_LAST_GOOD_PREFIX: 'quote:',
  peekOfficialSessionClose: async (t: string, d: string) => values.get('close:' + d + t) ?? null,
  peekEodCloseRow: async () => null,
});
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => ({
  ...emptySnapshot(now), calendarOk: true,
  next: { NVDA: [{ ticker: 'NVDA', date: '2027-02-24', hour: 'amc', dateStatus: 'confirmed' }] },
}) });
stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });
stub('../src/components/share/ShareLanding', { ShareLanding: () => null });
stub('next/headers', { headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) });
stub('../src/services/darkPool', { getDarkPoolCurrent: async (ticker: string) => ({
  session: day, row: { ticker, date: day, pct: 45, volume: 100000, marketAvg: 50 },
}) });
stub('../src/services/structureService', { peekStructureLevelsDetailed: async () => ({ levels: new Map(), noSnapshot: [] }) });
stub('../src/lib/seo/tickerEarningsIntent', { readIntent: async () => null });

const { moveKey, MOVE_PUBLIC_SWITCH } = require('../src/services/watchlistMovePublic');
const detail = require('../src/app/[locale]/why/[symbol]/page');
const hub = require('../src/app/[locale]/why/page');
const og = require('../src/app/[locale]/why/[symbol]/opengraph-image').default;
const earnings = require('../src/app/[locale]/earnings/[symbol]/page');
const flow = require('../src/app/[locale]/flow/[ticker]/page');
const { buildSitemap } = require('../src/lib/seo/sitemap');
const props = (locale = 'en', symbol = 'NVDA') => ({ params: Promise.resolve({ locale, symbol, ticker: symbol }), searchParams: Promise.resolve({}) });
const html = async (l = 'en', t = 'NVDA', page = detail) => renderToStaticMarkup(await page.default(props(l, t)));
const meta = async (t = 'NVDA', l = 'en') => detail.generateMetadata(props(l, t));
const urls = async (ls?: string[]) => (await buildSitemap(ls)).filter((e: any) => e.url.includes('/why') && !e.url.endsWith('/why/business'));
const ld = (h: string) => JSON.parse(h.match(/<script type="application\/ld\+json">(.+?)<\/script>/)![1])['@graph'];
const line = {
  ko: '반도체 수출 규제가 강화되면서 엔비디아 주가가 하락했습니다.',
  ja: '半導体の輸出規制強化を受け、エヌビディアの株価は下落しました。',
  en: 'Nvidia shares fell after the announcement of tighter chip export controls.',
};
const up = { ko: '신규 공급 계약 소식에 주가가 올랐습니다.', en: 'Shares rose on news of a new supply agreement.', ja: '新たな供給契約の発表を受けて株価が上がりました。' };
function put(t: string, d: string, session = 'reg', change = -3, time = '15:56') {
  const at = clock(d, time);
  const doc = { status: 'ai', at, facts: { ticker: t, date: d, change, session, market: 0, sector: { symbol: 'SMH', change: -1.4 } },
    line: { cause: 'company', ...(change > 0 ? up : line) },
    cited: [{ title: change > 0 ? 'Shares rise on supply deal' : 'Nvidia shares fall as chip export controls tighten',
      source: 'Example Markets', publishedAt: new Date(at - 600000).toISOString(), url: 'https://example.org/markets', body: 'BODY_HIDDEN' },
      { title: 'Market update', source: 'Example Wire', publishedAt: new Date(at - 500000).toISOString(), url: 'javascript:alert(1)' }],
    writer: { raw: 'RAW_HIDDEN' } };
  values.set(moveKey(t, d), doc);
  return doc;
}
function quote(t: string, price: number, at = now - 60000) {
  values.set('quote:' + t, { rt: { eod_close_date: '2026-12-21', eod_close_price: 100,
    normal_market_hours_last_time: new Date(at).toISOString(), normal_market_hours_last_price: price,
    last_price: 101, last_time: new Date(at).toISOString() } });
}
const titles = { ko: '엔비디아(NVDA) 주가, 오늘 왜 떨어졌나 · 12월 22일',
  en: 'Why Is Nvidia (NVDA) Stock Down Today? Dec 22', ja: 'エヌビディア(NVDA)の株価はなぜ下がった？ 12月22日' };
let checks = 0;
async function check(label: string, run: () => Promise<void>) { await run(); console.log('✓ ' + label); checks++; }

(async () => {
  assert.equal(moveKey('NVDA', day), 'wl-ai:move:v2:' + day + ':NVDA');
  assert.equal(require.cache[require.resolve('../src/services/watchlistMoveShadow')], undefined);
  values.set(MOVE_PUBLIC_SWITCH, 1);
  const nv = put('NVDA', day);
  quote('NVDA', 97);
  put('NVDA', '2026-12-21', 'closed', 1.8, '21:06');
  put('TSLA', day, 'reg', 6, '15:58');
  quote('TSLA', 106);
  put('AAPL', '2026-12-16', 'closed', 3, '21:10');
  put('MSFT', '2026-11-23', 'closed', 2, '21:05');
  put('AMD', day).status = 'none';
  quote('AMD', 97);
  put('MU', day).cited = [];
  quote('MU', 97);
  put('ORCL', day, 'reg', -3, '15:15');
  quote('ORCL', 95, now - 310000);
  await check('기존 알림·앱·오늘 볼 것과 공개 키 호환', async () => {
    const { readMoves, readClosedMoves } = require('../src/services/watchlistMovePublic');
    const stored = (await readMoves(['NVDA'], now)).NVDA;
    assert.deepEqual(stored.text, line);
    assert.deepEqual(Object.keys(stored.sources[0]).sort(), ['publishedAt', 'source', 'title']);
    const prior = [{ ticker: 'NVDA', session: '2026-12-21', changePct: 1.8 }];
    assert.deepEqual((await readClosedMoves(prior, now)).NVDA, up);
    values.set(MOVE_PUBLIC_SWITCH, 0);
    assert.deepEqual(await readClosedMoves(prior, now), {});
    assert.deepEqual(await readMoves(['NVDA'], now), {});
    values.set(MOVE_PUBLIC_SWITCH, 1);
  });
  await check('세 언어 제목·첫 문장·근거·가격·비교·실적·PV·앱 링크·구조화 데이터', async () => {
    for (const l of ['en', 'ko', 'ja'] as const) {
      const h = await html(l), m = await meta('NVDA', l);
      assert.equal(m.title, titles[l]); assert.equal(m.description, line[l]);
      assert.ok(h.replace(/<h1>.*?<\/h1>/s, x => '<h1>' + x.replace(/<[^>]*>/g, '') + '</h1>').includes('<h1>' + titles[l] + '</h1><p class="lead">' + line[l] + '</p>'));
      assert.equal(m.robots.index, true);
      assert.equal(m.alternates.canonical, base + '/' + l + '/why/NVDA');
      for (const x of ['ko', 'en', 'ja', 'x-default']) assert.equal(m.alternates.languages[x], base + '/' + (x === 'x-default' ? 'en' : x) + '/why/NVDA');
      for (const word of ['$97.00', '-3.00%', '10:59 ET', 'SMH -1.40%', 'SPY) 0.00%', 'Example Wire', '10:46 ET',
        'href="https://example.org/markets"', '/' + l + '/earnings/NVDA', '2027', up[l], '/app?from=why_nvda_' + l]) assert.ok(h.includes(word), word);
      assert.equal(normalizeFrom('why_nvda_' + l), 'why_nvda_' + l);
      assert.doesNotMatch(h, /javascript:|RAW_HIDDEN|BODY_HIDDEN|NewsArticle/);
      assert.ok(pv.includes('why_ticker/' + l));
      const [page, article, faq] = ld(h);
      assert.equal(page['@type'], 'WebPage'); assert.equal(page.url, m.alternates.canonical);
      assert.equal(page.dateModified, new Date(nv.at).toISOString());
      assert.equal(article['@type'], 'Article'); assert.ok(article.datePublished <= article.dateModified);
      assert.equal(faq['@type'], 'FAQPage'); assert.equal(faq.mainEntity.length, 3);
      for (const q of faq.mainEntity) assert.ok(h.includes('<dt>' + q.name + '</dt>'));
      if (process.env.WHY_HTML_DIR) writeFileSync(process.env.WHY_HTML_DIR + '/why-' + l + '.html',
        '<!doctype html><html lang="' + l + '"><head><meta charset="utf-8"><meta name="viewport" content="width=375"><style>body{margin:0;width:375px}</style></head><body>' + h + '</body></html>');
    }
  });
  await check('두 페이지 RSS 자동 발견과 피드별 앱 버튼 유입', async () => {
    for (const l of ['en', 'ja', 'ko']) {
      for (const page of [hub, detail]) {
        const { alternates } = await page.generateMetadata(props(l));
        assert.equal(alternates.types['application/rss+xml'], base + '/' + l + '/why/feed.xml');
      }
      for (const from of ['rss_' + l, 'smartnews_' + l, 'smartnews_fr', 'other', ['rss_' + l]]) {
        const result = renderToStaticMarkup(await detail.default({ ...props(l), searchParams: Promise.resolve({ from }) }));
        const expected = from === 'rss_' + l || (l !== 'ko' && from === 'smartnews_' + l) ? from : 'why_nvda_' + l;
        assert.ok(result.includes('href="/app?from=' + expected + '"'));
        assert.equal(normalizeFrom(expected), expected);
      }
    }
  });
  await check('이유 없음·미검증·기사 없음·낡은 시세·20거래일 경계', async () => {
    for (const t of ['MSFT', 'AMD', 'MU', 'ORCL']) {
      const m = await meta(t);
      assert.equal(m.robots.index, false, t);
      assert.doesNotMatch(m.title, /Up|Down|Rise|Fall/);
      assert.equal(ld(await html('en', t)).length, 1);
    }
    assert.ok((await meta('AAPL')).robots.index);
    assert.match(await html('ko', 'AAPL'), /오늘은.*확인된 기사를 찾지 못했습니다/);
    assert.doesNotMatch((await meta('AAPL')).title, /Down|Up/);
  });
  await check('오늘 이유가 없으면 최근 5거래일의 마감 이유를 날짜와 함께 제목에·오늘 등락은 제목 바로 아래', async () => {
    const want = { en: 'Why Did Apple (AAPL) Stock Rise on Dec 16?', ko: '애플(AAPL) 주가, 왜 올랐나 · 12월 16일', ja: 'アップル(AAPL)の株価はなぜ上がった？ 12月16日' };
    quote('AAPL', 99);
    for (const l of ['en', 'ko', 'ja'] as const) {
      const m = await meta('AAPL', l), h = await html(l, 'AAPL');
      assert.equal(m.title, want[l]); assert.equal(m.description, up[l]); assert.equal(m.robots.index, true);
      assert.deepEqual(Object.keys(ld(h)[0]).includes('dateModified'), true);
      const order = ['</h1>', '-1.00%', { en: 'no verified news reports', ko: '오늘은 이 종목', ja: '本日は、' }[l], '<p class="lead">' + up[l]].map(x => h.indexOf(x));
      assert.ok(order.every((n, i) => n > 0 && (!i || n > order[i - 1])), l + order);
      assert.ok(h.slice(order[0], order[3]).includes({ en: 'Dec 22 10:59 ET', ko: '12월 22일 10:59 ET', ja: '12月22日 10:59 ET' }[l]));
      assert.equal(h.split('class="quote"').length, 2, '오늘 등락 칸은 한 번만');
      if (process.env.WHY_HTML_DIR) writeFileSync(process.env.WHY_HTML_DIR + '/why-past-' + l + '.html',
        '<!doctype html><html lang="' + l + '"><head><meta charset="utf-8"><meta name="viewport" content="width=375"><style>body{margin:0;width:375px}</style></head><body>' + h + '</body></html>');
      // 실적·flow 쪽 링크 글에 날짜가 두 번 붙지 않는다
      const { whyLink } = require('../src/components/seo/WhyLink');
      assert.ok(renderToStaticMarkup(await whyLink('AAPL', l)).includes('>' + want[l] + ' →</a>'));
    }
    values.delete('quote:AAPL');
    assert.doesNotMatch(await html('en', 'AAPL'), /class="quote"/); // 오늘 시세를 모르면 숫자를 만들지 않는다
    // 6거래일 전, 장중에만 쓰고 종가로 확정되지 않은 이유는 제목에 쓰지 않는다
    const { recentMove } = require('../src/lib/seo/whyPage');
    const pick = (date: string, session = 'closed') => recentMove({ ticker: 'INTC', current: null, day, now, history: [{ date, session }] });
    assert.ok(pick('2026-12-16')); assert.equal(pick('2026-12-15'), null); assert.equal(pick('2026-12-18', 'reg'), null);
  });
  await check('모음 절대 등락률·사이트맵 두 경로·시각·hreflang', async () => {
    const h = await html('en', '', hub);
    assert.ok(h.indexOf('/why/TSLA') >= 0 && h.indexOf('/why/TSLA') < h.indexOf('/why/NVDA'));
    assert.doesNotMatch(h, /why\/AAPL/); assert.ok(pv.includes('why/en'));
    assert.equal((await hub.generateMetadata(props())).alternates.canonical, base + '/en/why');
    const all = await urls();
    assert.equal(all.length, 12);
    assert.equal((await urls(['ko'])).length, 4);
    const xml = await (await require('../src/app/sitemap-ko.xml/route').GET()).text();
    assert.ok(xml.includes('/ko/why/NVDA</loc><lastmod>' + new Date(nv.at).toISOString()));
    assert.doesNotMatch(xml, /\/(en|ja)\/why/);
    for (const e of all) {
      const t = e.url.split('/').pop();
      assert.ok(['why', 'NVDA', 'TSLA', 'AAPL'].includes(t));
      assert.equal(+e.lastModified, t === 'NVDA' ? nv.at : t === 'AAPL' ? clock('2026-12-16', '21:10') : clock(day, '15:58'));
      assert.ok(e.alternates.languages['x-default'].startsWith(base + '/en/why'));
    }
    assert.ok(calls.every(c => c.length <= 120));
    assert.equal(calls.flat().filter(k => k === moveKey('NVDA', day)).length, 1);
  });
  await check('연휴를 넘겨도 확인된 이유가 있는 페이지는 20거래일 검색에 남는다', async () => {
    const SEEN = 'why-page:seen:v1', { rememberWhyPages } = require('../src/services/whyPageService');
    put('INTC', '2026-11-24', 'closed', 3, '21:10'); put('QCOM', '2026-11-23', 'closed', 3, '21:10');
    assert.equal((await meta('INTC')).robots.index, true);
    assert.doesNotMatch((await meta('INTC')).title, /Up|Down|Rise|Fall/);
    assert.equal((await meta('QCOM')).robots.index, false);
    const inAt = clock('2026-11-24', '21:10');
    values.set(SEEN, { INTC: inAt, QCOM: clock('2026-11-23', '21:10'), FAKE: now, NVDA: 1 });
    const en = (await urls(['en'])).map((e: any) => e.url.split('/').pop()).sort();
    assert.deepEqual(en, ['AAPL', 'INTC', 'NVDA', 'TSLA', 'why']);
    assert.equal(+(await urls(['en'])).find((e: any) => e.url.endsWith('INTC')).lastModified, inAt);
    await rememberWhyPages([{ ticker: 'TSLA', at: now - 1000 }, { ticker: 'INTC', at: inAt - 5 }], now);
    assert.deepEqual(values.get(SEEN), { INTC: inAt, TSLA: now - 1000 });
    assert.ok(seenTtl >= 30 * 86400);
    down = true; await assert.rejects(rememberWhyPages([{ ticker: 'TSLA', at: now }], now)); down = false;
    assert.equal(values.get(SEEN).TSLA, now - 1000);
    values.set(MOVE_PUBLIC_SWITCH, 0); assert.equal((await urls()).length, 0); values.set(MOVE_PUBLIC_SWITCH, '1');
    values.delete(SEEN); values.delete(moveKey('INTC', '2026-11-24')); values.delete(moveKey('QCOM', '2026-11-23'));
  });
  await check('시세 반전 즉시 차단·과거 글 보존·공개 스위치와 장애 우선', async () => {
    quote('TSLA', 93); quote('NVDA', 103);
    assert.equal((await meta('TSLA')).robots.index, false);
    assert.equal((await meta()).robots.index, true);
    assert.doesNotMatch(await html(), /Nvidia shares fell/);
    // 오늘 맞는 이유가 없으면 모음은 직전 거래일 종가로 확정된 이유를 그 날짜로 보여 준다
    const m = await hub.generateMetadata(props()), h = await html('en', '', hub);
    assert.equal(m.robots.index, true); assert.match(m.title, /Dec 21$/); assert.match(m.openGraph.images[0].url, /\/en\/why\/market\/opengraph-image$/);
    assert.match(h, /why\/NVDA/); assert.match(h, /1\.80%/); assert.match(h, /Dec 21 16:00 ET/); assert.doesNotMatch(h, /why\/TSLA|Nvidia shares fell/);
    assert.equal((await urls()).length, 9);
    values.set(MOVE_PUBLIC_SWITCH, 0);
    assert.equal((await meta()).robots.index, false);
    assert.equal((await urls()).length, 0);
    assert.doesNotMatch(await html(), /supply agreement/);
    assert.equal((await hub.generateMetadata(props())).robots.index, false);
    assert.doesNotMatch(await html('ko', 'NVDA', earnings), /href="\/ko\/why\//);
    values.set(MOVE_PUBLIC_SWITCH, '1');
    down = true; assert.equal((await meta()).robots.index, false); down = false;
    quote('TSLA', 106); quote('NVDA', 97);
    assert.equal((await meta('TSLA')).title, 'Why Is Tesla (TSLA) Stock Up Today? Dec 22');
  });
  await check('잘못된 티커 404·소문자와 클래스 주식 308', async () => {
    for (const t of ['FAKE', 'ZZZZ', 'A/B', 'NULL', '%', 'N VDA', 'BRK..B', '']) await assert.rejects(meta(t), /FALLBACK;404/);
    for (const t of ['nvda', 'brk-b']) await assert.rejects(meta(t), (e: any) => e.digest.includes('308') && e.digest.includes(t === 'nvda' ? '/en/why/NVDA' : '/en/why/BRK.B'));
  });
  await check('OG 이미지 오프라인 PNG 렌더', async () => {
    const response = await og(props());
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.toString('ascii', 1, 4), 'PNG'); assert.equal(png.readUInt32BE(16), 1200);
  });
  await check('실적·flow 실제 렌더에서 조건부 링크', async () => {
    assert.equal(http, 0); assert.equal(writes, 0);
    globalThis.fetch = async input => {
      if (String(input).startsWith(base + '/api/undercurrent/ticker?')) return Response.json({ success: true, cards: [] });
      http++; throw Error('unexpected HTTP');
    };
    for (const page of [earnings, flow]) {
      assert.ok((await html('ko', 'NVDA', page)).includes('href="/ko/why/NVDA"'));
      assert.doesNotMatch(await html('ko', 'AMD', page), /href="\/ko\/why\//);
    }
    assert.equal(http, 0); assert.equal(writes, 0);
  });
  await check('장전 시세와 세션 경계·2시간 만료', async () => {
    now = clock(day, '13:55');
    put('AMD', day, 'pre', 1, '13:45'); quote('AMD', 94);
    assert.match((await meta('AMD')).title, /Up in Premarket/);
    now = clock(day, '14:30'); quote('AMD', 101);
    assert.equal((await meta('AMD')).robots.index, false);
    now = clock(day, '18:00'); quote('TSLA', 106);
    assert.equal((await meta('TSLA')).robots.index, false);
  });
  await check('주말·휴장·조기 마감·월요일 장전 전후·공식 종가 대조', async () => {
    const d = '2026-12-24';
    put('NVDA', d, 'closed', -3, '18:10');
    values.set('close:' + d + 'NVDA', { close: 97, prevClose: 100 });
    for (const date of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) {
      now = clock(date, '08:59');
      assert.equal((await meta()).title, 'Why Did Nvidia (NVDA) Stock Fall on Dec 24?');
      assert.match(await html(), /13:00 ET/);
      assert.match(await html('en', '', hub), /Dec 24/);
      assert.doesNotMatch((await meta('NVDA', 'ko')).title, /오늘/);
    }
    values.set('close:' + d + 'NVDA', { close: 102, prevClose: 100 });
    assert.doesNotMatch((await meta()).title, /Fall/);
    now = clock('2026-12-28', '09:00');
    assert.equal((await hub.generateMetadata(props())).robots.index, false);
    assert.equal(http, 0); assert.equal(writes, 0);
  });
  console.log(checks + ' checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
