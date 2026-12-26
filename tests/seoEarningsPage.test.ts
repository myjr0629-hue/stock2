/** 종목별 실적 페이지(/[locale]/earnings/[symbol])·허브·사이트맵 — 오프라인 시험. .env·HTTP·공급사·AI 없음(Redis 는 모의).
 * node node_modules/ts-node/dist/bin.js -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/seoEarningsPage.test.ts
 */
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';

const BASE = 'https://local.test';
let checks = 0;
const test = async (name: string, fn: () => unknown) => { await fn(); checks++; console.log(`✓ ${name}`); };
const stub = (path: string, exports: unknown) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
};

const { etDateOf } = require('../src/lib/marketCalendar');
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const today = etDateOf(Date.now());
const D = addDays(today, 7);           // 다가오는 발표(장후)
const EXP = addDays(D, 2);
// 회사 공지 덮기(withConfirmedDates)가 날짜를 바꾸지 않는 종목 — 공지·대기 목록 밖, 회사 신원표·flow 목록 안
const { CONFIRMED_EARNINGS, PENDING_EARNINGS } = require('../src/lib/earningsConfirmed');
const { EARNINGS_COMPANIES } = require('../src/lib/earnings/earningsCompanies');
const { FLOW_TICKERS } = require('../src/lib/seo/flowTickers');
const listed = new Set([...CONFIRMED_EARNINGS, ...PENDING_EARNINGS].map((c: any) => c.ticker));
const T = Object.keys(EARNINGS_COMPANIES).find((t) => !listed.has(t) && FLOW_TICKERS.includes(t) && /^[A-Z]{2,5}$/.test(t))!;
const N = Object.keys(EARNINGS_COMPANIES).find((t) => !listed.has(t) && t !== T && /^[A-Z]{2,5}$/.test(t))!;
const tl = T.toLowerCase();

// 공급사·외부 호출은 전부 실패로 — 한 번이라도 부르면 시험이 깨진다
let fetchCalls = 0;
globalThis.fetch = (async () => { fetchCalls++; throw new Error('Unexpected external request'); }) as any;

let calendar: any = {
  ok: true, generatedAt: new Date().toISOString(), universe: 3, source: 'test', from: today, to: addDays(today, 120), probe: {}, truncated: [], windows: 1, vendorFields: [], hourFilled: 0, hourSource: '',
  rows: [
    { ticker: T, date: D, hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 3, year: 2026 },
    { ticker: T, date: addDays(D, 90), hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 4, year: 2026 },
    { ticker: N, date: addDays(today, 70), hour: '', epsEstimate: null, revenueEstimate: null, quarter: 1, year: 2027 },
    { ticker: 'ZZZZ', date: D, hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 1, year: 2027 },
  ],
};
const pack = { v: 1, at: Date.now(), day: today, cells: { [`${T}|${D}`]: { p: 8.4, e: EXP, b: 'eod', s: today, r: null, f: EXP, method: 'weekly' } } };
// 채점표 API 운영 값과 같은 모양(LRCX 10/21 장후 · 예상 7.1 → 실제 −11.7557)
const lrcx = {
  v: 1, ticker: 'LRCX', date: '2026-10-21', hour: 'amc', at: Date.parse('2026-11-05T10:48:56Z'),
  expected: { pct: 7.1, method: 'weekly', straddlePct: 7.1, expiry: '2026-10-23', session: '2026-10-21', basis: 'eod', strike: 150, straddle: 10.65, spot: 150, capturedAt: Date.parse('2026-11-05T10:48:56Z'), src: 'eod-chain' },
  actual: { pct: -11.7557, baseDate: '2026-10-21', baseClose: 150, reactDate: '2026-10-22', reactClose: 132.37, src: 'intrinio-daily', check: 'fmp', at: Date.parse('2026-11-05T10:48:56Z') },
};
let storeDown = false;
let recordsDown = false;
let packDown = false;
let calendarDown = false;
const reads: string[] = [];
stub('../src/services/redisClient', {
  getFromCache: async (key: string) => {
    reads.push(key);
    if (storeDown) throw new Error('down');
    if (key.startsWith('market:earnings-calendar:v4') && calendarDown) throw new Error('down');
    if (key === 'market:earnings-calendar:v4') return calendar;
    if (key === 'earnings:implied:v1') { if (packDown) throw new Error('down'); return pack; }
    return null;
  },
  mgetFromCacheStrict: async (keys: string[]) => {
    // 실적 스냅샷과 별도로 등락 이유의 공개 여부만 확인한다. 꺼져 있으면 본문 조회가 없어야 한다.
    if (keys.length === 1 && keys[0] === 'wl-ai:move-public:v1') return [0];
    reads.push(...keys);
    if (storeDown || recordsDown) throw new Error('down');
    // IONQ 11/5 는 회사 공지가 장후(amc) — 장전(bmo)으로 남은 옛 기록은 채점표처럼 빠져야 한다
    return keys.map((k) => (k === 'earnings:actuals:v1:LRCX:2026-10-21' ? lrcx
      : k === 'earnings:actuals:v1:IONQ:2026-11-05' ? { ...lrcx, ticker: 'IONQ', date: '2026-11-05', hour: 'bmo', expected: { ...lrcx.expected, session: '2026-11-04' }, actual: { ...lrcx.actual, baseDate: '2026-11-04', reactDate: '2026-11-05' } } : null));
  },
  setInCache: async () => { throw new Error('Unexpected Redis write'); },
});
stub('../src/lib/net/publicBase', { publicBase: () => BASE });
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
stub('../src/services/todayPicksService', { readPicks: async () => ({ doc: null, off: false }) });

const EP = require('../src/lib/seo/earningsPage');
const svc = require('../src/services/earningsPageService');
const page = require('../src/app/[locale]/earnings/[symbol]/page');
const hub = require('../src/app/[locale]/earnings/page');
const sitemap = require('../src/app/sitemap').default;
const { BANNED_WORDS } = require('../src/lib/earningsWeek');
const { normalizeFrom } = require('../src/lib/marketing/storeRedirect');
const props = (locale: string, symbol: string) => ({ params: Promise.resolve({ locale, symbol }) });
const html = async (locale: string, symbol: string) => renderToStaticMarkup(await page.default(props(locale, symbol)));

(async () => {
  await test('유니버스: 회사 신원표 ∪ 회사 공지 · 점·소문자·가짜 티커 제외', () => {
    assert.ok(EP.EARNINGS_PAGE_TICKERS.length >= 150, String(EP.EARNINGS_PAGE_TICKERS.length));
    for (const t of ['NVDA', 'AAPL', 'LRCX', 'TSLA', T, N]) assert.ok(EP.isEarningsPageTicker(t), t);
    for (const t of ['ZZZZ', 'nvda', 'BRK.B', 'NULL', '', 'ABCDEF']) assert.ok(!EP.isEarningsPageTicker(t), t);
  });
  await test('예상 변동폭 있는 종목(T) — 3언어 서버 렌더 숫자·index·canonical·hreflang·FAQ JSON-LD', async () => {
    for (const l of ['ko', 'en', 'ja']) {
      const h = await html(l, T);
      assert.ok(h.includes('±8.4%'), `${l} expected move rendered`);
      assert.ok(h.includes(`data-next="${D}"`));
      assert.ok(h.includes(`href="/app?from=seo_${tl}&amp;l=${l}"`), 'smart link');
      assert.ok(h.includes('"@type":"FAQPage"'));
      assert.ok(h.includes(`href="/${l}/flow/${T}"`), 'flow cross-link');
      for (const re of BANNED_WORDS) assert.ok(!re.test(h), `${l} banned ${re}`);
      const m = await page.generateMetadata(props(l, T));
      assert.notEqual(m.robots.index, false);
      assert.equal(m.alternates.canonical, `${BASE}/${l}/earnings/${T}`);
      assert.equal(m.alternates.languages['x-default'], `${BASE}/en/earnings/${T}`);
      assert.equal(m.alternates.languages.ja, `${BASE}/ja/earnings/${T}`);
      assert.match(m.description, /±8\.4%/); // 11/16: 예상 변동폭은 설명 첫 줄(제목은 현지 시각 틀)
    }
    // 한국어·일본어 검색어(«엔비디아 실적 발표일»·«エヌビディア 決算発表日»·«예상 변동폭»)가 제목 앞쪽에
    const kD = `${Number(D.slice(5, 7))}월 ${Number(D.slice(8, 10))}일`, jD = `${Number(D.slice(5, 7))}月${Number(D.slice(8, 10))}日`;
    // 11/16 틀 — 장후·예정일: 현지 날짜(ET 다음 날)·«미국 장 마감 후(예정)» · 경계 시각(06:00 이후)을 제목·설명에 숫자로 쓰지 않는다
    const nd = addDays(D, 1), wdK = ['일', '월', '화', '수', '목', '금', '토'][new Date(`${nd}T12:00:00Z`).getUTCDay()], wdJ = ['日', '月', '火', '水', '木', '金', '土'][new Date(`${nd}T12:00:00Z`).getUTCDay()];
    const kN = `${Number(nd.slice(5, 7))}월 ${Number(nd.slice(8, 10))}일(${wdK})`, jN = `${Number(nd.slice(5, 7))}月${Number(nd.slice(8, 10))}日(${wdJ})`;
    const mko = await page.generateMetadata(props('ko', T));
    assert.equal(mko.title, `${EARNINGS_COMPANIES[T].ko}(${T}) 실적 발표일·시간 — 한국시간 ${kN} 미국 장 마감 후(예정) | SIGNUM HQ`);
    assert.ok(mko.description.startsWith(`${EARNINGS_COMPANIES[T].ko}(${T}) 실적 발표는 한국시간 ${kN}, 미국 장 마감 후(뉴욕 ${kD} 기준, 예정일·회사 공지 전)입니다. 옵션 가격 기준 예상 변동폭은 ±8.4%(${Number(today.slice(5, 7))}/${Number(today.slice(8, 10))} 마감 호가 기준)입니다.`), mko.description);
    assert.doesNotMatch(mko.description, /\d{2}:\d{2}/);
    const mja = await page.generateMetadata(props('ja', T));
    assert.equal(mja.title, `${EARNINGS_COMPANIES[T].ja}(${T})決算発表は日本時間いつ？${jN} 米国引け後(予定) | SIGNUM HQ`);
    assert.ok(mja.description.startsWith(`${EARNINGS_COMPANIES[T].ja}(${T})の決算発表は日本時間${jN}、米国の引け後(NY ${jD}基準・予定日・企業発表前)。オプション価格基準の予想変動幅は±8.4%`), mja.description);
    const men = await page.generateMetadata(props('en', T));
    assert.equal(men.title, `${EARNINGS_COMPANIES[T].en} (${T}) Next Earnings Date & Time: ${EP.md(D, 'en')}, ${D.slice(0, 4)}, After the Close (est.) | SIGNUM HQ`);
    assert.match(men.description, /^.+ reports earnings on .+ after the close \(estimated date\)\. Implied move from options: ±8\.4%/);
    assert.equal(men.openGraph.title, men.title);
    // 첫 단락(같은 <p> 안) 끝에 같은 한 줄 — 배치는 그대로
    const lead = (await html('ko', T)).match(/<p class="ep-lead">(.*?)<\/p>/)![1];
    assert.ok(lead.startsWith(EP.EP_COPY.ko.lead(`${EARNINGS_COMPANIES[T].ko}(${T})`)) && lead.includes(`실적 발표는 한국시간 ${kN}, 미국 장 마감 후`), lead);
    // h1·FAQ(JSON-LD 와 화면 같은 배열) — 발표일·한국 시간·방향 아님
    const hk = await html('ko', T);
    assert.ok(hk.includes(`${EARNINGS_COMPANIES[T].ko}(${T}) 실적 발표일·예상 변동폭 vs 실제</h1>`), 'ko h1');
    assert.ok(hk.includes('실적 발표 시간은 한국 시간으로 몇 시인가요?') && hk.includes('뉴욕 기준 장 마감 후, 한국 시간'), 'ko time FAQ');
    assert.ok(hk.includes('주가가 오른다는 뜻인가요, 내린다는 뜻인가요?') && hk.includes('방향은 담겨 있지 않습니다'), 'ko direction FAQ');
    const ld = JSON.parse(hk.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    const faqLd = ld['@graph'].find((x: any) => x['@type'] === 'FAQPage');
    assert.equal(faqLd.mainEntity.filter((q: any) => !/실적 발표 뒤 보통 얼마나/.test(q.name)).length, 5);
    assert.ok(faqLd.mainEntity.some((q: any) => /한국 시간으로 몇 시/.test(q.name)));
    const hj = await html('ja', T);
    assert.ok(hj.includes('決算発表日・予想変動幅と実際</h1>') && hj.includes('日本時間で何時ですか') && hj.includes('class="ep-local">日本時間 '));
  });
  await test('현지 시각 — 장후 16:00/장전 09:30 ET 경계 · 공지 시각 · 서머타임 · 시각 미정 null', () => {
    assert.equal(EP.localWhenText({ date: '2026-11-17', hour: 'amc' }, 'ko'), '한국 시간 11월 18일(수) 06:00 이후');
    assert.equal(EP.localWhenText({ date: '2026-11-17', hour: 'bmo' }, 'ko'), '한국 시간 11월 17일(화) 23:30 이전');
    assert.equal(EP.localWhenText({ date: '2026-11-17', hour: 'amc', etTime: '16:20' }, 'ja'), '日本時間 11月18日(水) 6:20');
    assert.equal(EP.localWhenText({ date: '2026-08-26', hour: 'amc' }, 'ko'), '한국 시간 8월 27일(목) 05:00 이후', 'EDT');
    assert.equal(EP.localWhenText({ date: '2026-11-27', hour: 'amc' }, 'ko'), '한국 시간 11월 28일(토) 03:00 이후', 'early close 13:00 ET');
    assert.equal(EP.EP_COPY.en.timeLine({ date: '2026-11-27', hour: 'amc' }), 'The report is scheduled after the close (after 1:00 p.m. ET).');
    assert.equal(EP.EP_COPY.en.timeLine({ date: '2026-11-17', hour: 'amc' }), 'The report is scheduled after the close (after 4:00 p.m. ET).');
    assert.equal(EP.releasedByExactTime({ date: '2026-11-17', etTime: '16:20' }, Date.parse('2026-11-17T21:19:00Z')), false);
    assert.equal(EP.releasedByExactTime({ date: '2026-11-17', etTime: '16:20' }, Date.parse('2026-11-17T21:20:00Z')), true);
    assert.equal(EP.releasedByExactTime({ date: '2026-11-17' }, Date.parse('2026-11-18T21:20:00Z')), false);
    assert.equal(EP.localWhenText({ date: '2026-11-17', hour: '' }, 'ko'), null);
    assert.equal(EP.localWhenText({ date: '2026-11-17', hour: 'amc' }, 'en'), null);
    const w = EP.weekWindows(Date.parse('2026-11-13T20:00:00Z')); // 금 15:00 ET
    assert.deepEqual(w, { thisWeek: ['2026-11-09', '2026-11-15'], nextWeek: ['2026-11-16', '2026-11-22'] });
    const s = EP.weekWindows(Date.parse('2026-11-15T20:00:00Z')); // 일
    assert.deepEqual(s, { thisWeek: ['2026-11-09', '2026-11-15'], nextWeek: ['2026-11-16', '2026-11-22'] });
    // 이번 주 지난 날 = 회사 공지 목록에서(11/13 금 기준 11/9~11/12) — 공지 시각도 그대로
    const rec = EP.recentConfirmedThisWeek(Date.parse('2026-11-13T20:00:00Z'));
    const want = CONFIRMED_EARNINGS.filter((c: any) => c.date >= '2026-11-09' && c.date < '2026-11-13' && EP.isEarningsPageTicker(c.ticker.toUpperCase()));
    assert.equal(rec.length, new Set(want.map((c: any) => `${c.ticker}|${c.date}`)).size);
    assert.ok(rec.every((r: any) => r.date >= '2026-11-09' && r.date < '2026-11-13' && r.dateStatus === 'confirmed'));
    // 발표 시각은 회사 공지 시각만 — 캘린더(공급사) etTime 은 버린다
    const nb = EP.nextByTicker([{ ticker: 'NVDA', date: '2026-11-17', hour: 'amc', etTime: '16:30', dateStatus: 'confirmed' }, { ticker: 'AAPL', date: '2027-01-28', hour: 'amc', etTime: '16:30' }], Date.parse('2026-11-13T20:00:00Z'));
    assert.equal(nb.NVDA[0].etTime, '16:20', 'company notice time');
    assert.equal(nb.AAPL[0].etTime, undefined, 'vendor time dropped');
  });
  await test('채점만 있는 종목(LRCX) — 예상 ±7.1% → 실제 −11.8% 범위 밖 · index', async () => {
    const h = await html('ko', 'LRCX');
    assert.ok(h.includes('±7.1%') && h.includes('−11.8%') && h.includes('범위 밖'), 'scorecard row');
    assert.ok(h.includes('10/21 종가 → 10/22 종가'));
    assert.notEqual((await page.generateMetadata(props('ko', 'LRCX'))).robots.index, false);
    assert.ok((await html('en', 'LRCX')).includes('Outside range'));
    assert.equal((await page.generateMetadata(props('ko', 'IONQ'))).robots.index, false, 'hour mismatch with the company notice is not graded');
    assert.ok(!(await html('ko', 'IONQ')).includes('−11.8%'));
  });
  await test('데이터 없는 종목(N: 예정일만) — noindex,follow · 사이트맵 제외', async () => {
    const m = await page.generateMetadata(props('ko', N));
    assert.equal(m.robots.index, false); assert.equal(m.robots.follow, true);
    const h = await html('ko', N);
    assert.ok(h.includes('예정일(회사 공지 전)') && h.includes('data-indexable="0"'));
  });
  await test('잘못된 주소 — 모르는 티커 404 · 소문자는 대문자로 영구 이동', async () => {
    await assert.rejects(page.default(props('ko', 'ZZZZ')), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await assert.rejects(page.default(props('ko', 'BRK.B')), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await assert.rejects(page.default(props('ko', 'nvda')), (e: any) => /NEXT_REDIRECT/.test(e.digest || e.message) && /\/ko\/earnings\/NVDA/.test(e.digest || ''));
  });
  await test('사이트맵 — 허브·주간 채점표 + index 종목만 ×3(hreflang) · noindex 종목 없음', async () => {
    const all = await sitemap();
    const ep = all.filter((e: any) => /^\/(ko|en|ja)\/earnings(\/|$)/.test(new URL(e.url).pathname));
    const urls = ep.map((e: any) => new URL(e.url).pathname).sort();
    const want = ['ko', 'en', 'ja'].flatMap((l) => [`/${l}/earnings`, `/${l}/earnings/scorecard`, `/${l}/earnings/LRCX`, `/${l}/earnings/${T}`]).sort();
    assert.deepEqual(urls, want);
    const nv = ep.find((e: any) => e.url === `${BASE}/ko/earnings/${T}`);
    assert.equal(nv.alternates.languages.en, `${BASE}/en/earnings/${T}`);
  });
  await test('허브 — 다가오는 T ±8.4% · 최근 채점 LRCX · 전체 종목 링크', async () => {
    const h = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ja' }) }));
    assert.ok(h.includes(`href="/ja/earnings/${T}"`) && h.includes('±8.4%'));
    assert.ok(h.includes('href="/ja/earnings/LRCX"') && h.includes('範囲外'));
    assert.ok(h.includes('href="/ja/earnings/TSLA"') && h.includes('テスラ(TSLA)</a>'), 'named chip');
    const m = await hub.generateMetadata({ params: Promise.resolve({ locale: 'ja' }) });
    assert.equal(m.alternates.canonical, `${BASE}/ja/earnings`);
    // 이번 주·다음 주 — T(오늘+7)는 다음 주 또는 그다음(주 경계)에, N(오늘+70)은 없음
    const hk = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
    assert.ok(hk.includes('이번 주 실적 발표 종목') && hk.includes('다음 주 실적 발표 종목'));
    const w = EP.weekWindows(Date.now());
    const inNext = D >= w.nextWeek[0] && D <= w.nextWeek[1];
    assert.equal(hk.includes(`data-week-ticker="${T}"`), inNext);
    assert.ok(!hk.includes(`data-week-ticker="${N}"`));
    const mk = await hub.generateMetadata({ params: Promise.resolve({ locale: 'ko' }) });
    assert.match(mk.title, /실적 발표 일정 2027년 1월 — 발표일·예상 변동폭/);
    // 12/27: 회사 공지가 있으면 달·현지 시간·대표 종목 설명문, 없을 때만 이번 주·다음 주 문구
    const nd = EP.hubNoticeDesc('ko', Date.now());
    if (nd) assert.equal(mk.description, nd);
    else if (inNext) assert.ok(mk.description.startsWith(`이번 주·다음 주 실적 발표: ${EARNINGS_COMPANIES[T].ko} ${Number(D.slice(5, 7))}/${Number(D.slice(8, 10))}(예정)`), mk.description);
  });
  await test('저장소 장애 — 던지지 않고 «지금 읽지 못함» + noindex(얇은 페이지·거짓 0 금지)', async () => {
    svc._resetEarningsPageMemo(); storeDown = true;
    const h = await html('ko', T);
    assert.ok(h.includes('실적 캘린더를 지금 읽지 못했습니다'));
    assert.ok(!h.includes('아직 다음 발표 일정이 없습니다'), 'FAQ/JSON-LD does not claim «no date» when unread');
    assert.equal((await page.generateMetadata(props('ko', T))).robots.index, false);
    const all = await sitemap();
    assert.equal(all.filter((e: any) => /^\/(ko|en|ja)\/earnings(\/|$)/.test(new URL(e.url).pathname)).length, 0, 'no noindex hub/pages in sitemap');
    assert.equal((await hub.generateMetadata({ params: Promise.resolve({ locale: 'ko' }) })).robots.index, false);
    storeDown = false; svc._resetEarningsPageMemo();
  });
  await test('부작용 — 공급사 HTTP 0 · 쓰기 0 · 읽기 키는 캘린더·묶음·채점 기록뿐 · 메모로 반복 읽기 없음', async () => {
    assert.equal(fetchCalls, 0);
    assert.ok(reads.every((k) => k.startsWith('market:earnings-calendar:v4') || k === 'earnings:implied:v1' || k.startsWith('earnings:actuals:v1:')), reads.find((k) => !(k.startsWith('market:') || k.startsWith('earnings:'))));
    svc._resetEarningsPageMemo(); reads.length = 0;
    for (let i = 0; i < 5; i++) await html('en', T);
    const n = reads.length;
    await html('en', 'LRCX'); await sitemap();
    assert.equal(reads.length, n, 'one snapshot serves every page and the sitemap');
  });
  await test('앱 CTA(11/17) — 미국 주식 전반 문구·옵션 흐름 문구 없음·7일 체험은 «처음 구독»·폰 하단 띠 링크·PC 마크업 0', async () => {
    const BAR = require('../src/components/seo/EarningsAppBar');
    for (const l of ['ko', 'en', 'ja'] as const) {
      const c = EP.EP_COPY[l];
      const h = await html(l, T);
      // 본문 CTA: 배치 그대로(한 단추) · 문구만 교체 · 기존 스마트링크 그대로
      assert.ok(h.includes(`<a href="/app?from=seo_${tl}&amp;l=${l}" rel="nofollow">${c.cta(EP.nameWithTicker(T, l))} →</a>`), `${l} cta button`);
      for (const txt of [c.cta('X'), c.hubCta, c.ctaSub, c.stickyLine(T), c.stickyHubLine, c.stickySub]) {
        assert.doesNotMatch(txt, /옵션 흐름|オプションフロー|options flow|다크풀|ダークプール|dark pool/i, txt);
        for (const re of BANNED_WORDS) assert.doesNotMatch(txt, re, txt);
      }
      // 7일 체험은 «처음 구독 + 스토어 자격» 단서와 함께만
      for (const txt of [c.ctaSub, c.stickySub]) assert.match(txt, /스토어 자격 기준|ストアの条件による|may be eligible/, txt);
      assert.doesNotMatch(c.cta('X') + c.hubCta, /직후|直後|right after/);
      assert.match(c.cta('X'), /SIGNUM HQ/);
      // 하단 띠는 서버 렌더에서 아무것도 그리지 않는다(PC·첫 그리기 배치 무변경)
      assert.ok(!h.includes('data-app-bar'), `${l} no SSR bar`);
      const hh = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: l }) }));
      assert.ok(hh.includes(`<a href="/app?from=seo_earnings&amp;l=${l}" rel="nofollow">${c.hubCta} →</a>`), `${l} hub cta`);
      assert.ok(!hh.includes('data-app-bar'), `${l} hub no SSR bar`);
    }
    // 띠 링크 — /app 의 from 형식(normalizeFrom)을 통과해야 클릭이 센다
    assert.equal(EP.earningsStickyHref('NVDA', 'ja'), '/app?from=seo_nvda_sticky&l=ja');
    assert.equal(EP.earningsStickyHref(null, 'ko'), '/app?from=seo_earnings_sticky&l=ko');
    assert.equal(EP.earningsStickyHref('BRK.B', 'en'), '/app?from=seo_brk_b_sticky&l=en');
    for (const t of EP.EARNINGS_PAGE_TICKERS) {
      const from = new URLSearchParams(EP.earningsStickyHref(t, 'en').split('?')[1]).get('from');
      assert.equal(normalizeFrom(from), from, `from tag ${t}`);
    }
    // 폰·앱 판정·닫기 7일
    assert.equal(BAR.isPhoneUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 GSA/300.0'), true);
    assert.equal(BAR.isPhoneUa('Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 KAKAOTALK 10.0'), true);
    assert.equal(BAR.isPhoneUa('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'), false);
    assert.equal(BAR.isNativeMarker('a=1; sig_native=1', []), true);
    assert.equal(BAR.isNativeMarker('sig_native=10', []), false);
    assert.equal(BAR.isNativeMarker('', ['native-ios']), true);
    assert.equal(BAR.isNativeMarker('', []), false);
    const now = Date.parse('2026-11-18T00:00:00Z');
    assert.equal(BAR.isSnoozed(null, now), false);
    assert.equal(BAR.isSnoozed('garbage', now), false);
    assert.equal(BAR.isSnoozed(String(now - 60_000), now), true);
    assert.equal(BAR.isSnoozed(String(now - BAR.APP_BAR_SNOOZE_MS), now), false);
    // 서버 렌더(하이드레이션 첫 그리기)는 null
    const React = require('react');
    assert.equal(renderToStaticMarkup(React.createElement(BAR.default, { href: '/app?from=seo_nvda_sticky&l=ko', line: 'x', sub: 'y', button: 'z', closeLabel: 'c' })), '');
  });
  await test('허브 이번 주 — 오늘 장전 발표가 끝나 화면 모델이 다음 분기로 넘어가도 오늘 발표 종목은 이번 주 목록에 남는다', async () => {
    const realNow = Date.now;
    const at = Date.parse('2026-11-17T17:00:00Z'); // 화 12:00 ET
    const rows = calendar.rows;
    svc._resetEarningsPageMemo();
    try {
      Date.now = () => at;
      calendar.rows = [{ ticker: T, date: '2026-11-17', hour: 'bmo', epsEstimate: 1, revenueEstimate: 1, quarter: 3, year: 2026 },
        { ticker: T, date: '2027-02-16', hour: 'bmo', epsEstimate: 1, revenueEstimate: 1, quarter: 4, year: 2026 }] as any;
      const hk = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
      const sec = hk.split('id="eh-this-week"')[1].split('id="eh-next-week"')[0];
      assert.ok(sec.includes(`data-week-ticker="${T}"`) && sec.includes('2026년 11월 17일(화) · 장 시작 전'), 'today bmo stays in this week');
    } finally { Date.now = realNow; calendar.rows = rows; svc._resetEarningsPageMemo(); }
  });
  await test('오늘 발표가 나오면 그 발표를 «발표됨»(그다음 일정은 following) · ET 날짜가 바뀌면 다음 일정 · 당일 채점됐으면 바로 다음 일정', () => {
    const snap = { ...EP.emptySnapshot(), calendarOk: true, recordsOk: true,
      next: { [T]: [{ ticker: T, date: '2026-11-12', hour: 'bmo', dateStatus: 'confirmed' }, { ticker: T, date: '2027-02-10', hour: 'amc' }], [N]: [{ ticker: N, date: '2026-11-12', hour: 'bmo', dateStatus: 'confirmed' }] } };
    const at = Date.parse('2026-11-12T16:00:00Z'); // 11:00 ET — 장전 발표는 끝났다
    const vt = EP.buildEarningsPageView(T, snap, at);
    assert.equal(vt.next.date, '2026-11-12'); assert.equal(vt.next.phase, 'done'); assert.equal(vt.following.date, '2027-02-10');
    const v = EP.buildEarningsPageView(N, snap, at);
    assert.equal(v.next.date, '2026-11-12'); assert.equal(v.next.phase, 'done'); assert.equal(v.following, null);
    const bt = EP.buildEarningsPageView(T, snap, Date.parse('2026-11-12T12:00:00Z'));
    assert.equal(bt.next.date, '2026-11-12', 'before the open it is still today'); assert.equal(bt.next.phase, 'today'); assert.equal(bt.following, null);
    assert.equal(EP.buildEarningsPageView(T, snap, Date.parse('2026-11-13T05:01:00Z')).next.date, '2027-02-10', 'next ET day');
    // 장전 발표일 장중 호가(발표 뒤)로 잡힌 칸은 «발표 전 예상»으로 보이지 않는다 · 전 거래일 호가는 보인다
    const cell = (s: string) => ({ ...snap, packAt: at, packDay: '2026-11-12', cells: { [`${T}|2026-11-12`]: { p: 5, e: '2026-11-13', b: 'live', s, r: null, f: '2026-11-13' } } });
    assert.equal(EP.buildEarningsPageView(T, cell('2026-11-12'), at).implied, null);
    assert.equal(EP.buildEarningsPageView(T, cell('2026-11-11'), at).implied.pct, 5);
    // 장후 발표일 당일 호가 [관문 11140831] — 16:00 공지(BKNG 형) 16:05 장중 호가는 «발표 전»이 아니다 · 마감 호가·발표 전 묶음은 된다 · 16:20 공지(NVDA)는 당일 호가 전부 발표 전
    const amcAt = Date.parse('2026-11-17T21:30:00Z'); // 16:30 ET
    const amc = (etTime: string, b: string, packAt: number) => ({ ...snap, packAt, packDay: '2026-11-17', next: { [T]: [{ ticker: T, date: '2026-11-17', hour: 'amc', etTime, dateStatus: 'confirmed' }] },
      cells: { [`${T}|2026-11-17`]: { p: 7, e: '2026-11-20', b, s: '2026-11-17', r: null, f: '2026-11-20' } } });
    const v1605 = EP.buildEarningsPageView(T, amc('16:00', 'live', Date.parse('2026-11-17T21:05:00Z')), amcAt);
    assert.equal(v1605.next.phase, 'done'); assert.equal(v1605.implied, null, 'post-release live quote rejected');
    // 장 밖 호가를 eod 로 적는 경로·묶음 시각(만들기 시작)으로는 발표 전을 보장 못 한다 → 16:00 공지 당일 호가는 쓰지 않는다 [관문 11140837]
    assert.equal(EP.buildEarningsPageView(T, amc('16:00', 'eod', Date.parse('2026-11-17T21:05:00Z')), amcAt).implied, null);
    assert.equal(EP.buildEarningsPageView(T, amc('16:00', 'live', Date.parse('2026-11-17T20:55:00Z')), amcAt).implied, null);
    assert.equal(EP.buildEarningsPageView(T, amc('16:14', 'eod', Date.parse('2026-11-17T20:55:00Z')), amcAt).implied, null, 'before options close+15');
    assert.equal(EP.buildEarningsPageView(T, amc('16:15', 'eod', Date.parse('2026-11-17T21:20:00Z')), amcAt).implied.pct, 7);
    assert.equal(EP.buildEarningsPageView(T, amc('16:20', 'live', Date.parse('2026-11-17T21:25:00Z')), amcAt).implied.pct, 7, 'options closed before 16:20');
    // 회사 공지 전 예정일은 경계가 지나도 «발표됨»이라 단정하지 않는다 — 그다음 일정으로(없으면 없음) [관문 11140830 ②]
    const est = { ...snap, next: { [T]: [{ ticker: T, date: '2026-11-12', hour: 'bmo', dateStatus: 'est' }, { ticker: T, date: '2027-02-10', hour: 'amc' }], [N]: [{ ticker: N, date: '2026-11-12', hour: 'bmo' }] } };
    const ve = EP.buildEarningsPageView(T, est, at);
    assert.equal(ve.next.date, '2027-02-10'); assert.equal(ve.next.phase, 'upcoming'); assert.equal(ve.following, null);
    assert.equal(EP.buildEarningsPageView(N, est, at).next, null);
    assert.equal(EP.buildEarningsPageView(T, est, Date.parse('2026-11-12T12:00:00Z')).next.date, '2026-11-12', 'est row before the boundary is still upcoming today');
  });
  await test('채점 기록만 못 읽음 — «기록 없음»이라 하지 않고 일부 집계 없음 · 예상 변동폭 종목은 그대로 index', async () => {
    svc._resetEarningsPageMemo(); recordsDown = true;
    const h = await html('ko', 'LRCX');
    assert.ok(h.includes('채점 기록을 지금 읽지 못했습니다') && !h.includes('아직 완성된 채점 기록이 없습니다'));
    assert.equal((await page.generateMetadata(props('ko', 'LRCX'))).robots.index, false);
    assert.notEqual((await page.generateMetadata(props('ko', T))).robots.index, false);
    const hh = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
    assert.ok(hh.includes('채점 기록을 지금 읽지 못했습니다'), 'hub separates outage from «nothing to show»');
    recordsDown = false; svc._resetEarningsPageMemo();
  });
  await test('예상 변동폭 묶음만 못 읽음 — 종목·FAQ·허브 모두 «읽지 못함»(«아직 없음» 아님)', async () => {
    svc._resetEarningsPageMemo(); packDown = true;
    const h = await html('ko', T);
    assert.ok(h.includes('옵션 예상 변동폭 자료를 지금 읽지 못했습니다') && !h.includes('아직 표시할 옵션 예상 변동폭이 없습니다'));
    const hh = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
    assert.ok(hh.includes('옵션 예상 변동폭 자료를 지금 읽지 못했습니다'));
    packDown = false; svc._resetEarningsPageMemo();
  });
  await test('캘린더만 못 읽음 — 묶음이 있어도 발표 행을 몰라 예상 변동폭도 «읽지 못함»', async () => {
    svc._resetEarningsPageMemo(); calendarDown = true;
    const h = await html('en', T);
    assert.ok(h.includes('could not be read right now') && !h.includes('No options-implied move to show yet'));
    const hh = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
    const wk = hh.split('id="eh-this-week"')[1].split('id="eh-next-week"')[0];
    assert.ok(wk.includes('실적 캘린더를 지금 읽지 못했습니다') && !wk.includes('data-week-ticker'), 'partial week list hidden when calendar unread');
    assert.ok(!(await hub.generateMetadata({ params: Promise.resolve({ locale: 'ko' }) })).description.startsWith('이번 주'));
    calendarDown = false; svc._resetEarningsPageMemo();
  });
  await test('시간 초과 — 15분 안의 직전 묶음만 대신 주고, 더 오래되면 빈 묶음(«읽지 못함»)', async () => {
    svc._resetEarningsPageMemo();
    const t0 = Date.now();
    const good = await svc.readEarningsPageSnapshot(t0);
    assert.ok(good.calendarOk);
    storeDown = true; // build 는 실패 칸을 비운 채 끝난다 → 부분 묶음은 30초 메모. 시간 초과 경로는 build 를 막아 재현
    const realRace = Promise.race;
    (Promise as any).race = (ps: any[]) => realRace.call(Promise, [ps[1]]); // 상한 타이머만 이기게
    try {
      const old = svc.EARNINGS_PAGE_STALE_MAX_MS;
      const realNow = Date.now;
      try {
        Date.now = () => t0 + 6 * 60_000;
        assert.equal((await svc.readEarningsPageSnapshot(t0 + 6 * 60_000)).calendarOk, true, '6 min old snapshot served on timeout');
        Date.now = () => t0 + old + 1; // 요청 시작은 15분 안이어도 응답 시점에 넘으면 빈 묶음
        assert.equal((await svc.readEarningsPageSnapshot(t0 + old - 1000)).calendarOk, false, 'too old at response time → empty');
      } finally { Date.now = realNow; }
    } finally { (Promise as any).race = realRace; storeDown = false; svc._resetEarningsPageMemo(); }
  });
  await test('스마트링크 from 태그 — normalizeFrom 통과(24자 이내) 전 종목', () => {
    for (const t of EP.EARNINGS_PAGE_TICKERS) {
      const from = new URL(`https://x${EP.earningsAppHref(t, 'ko')}`).searchParams.get('from');
      assert.equal(normalizeFrom(from), from, t);
    }
  });
  // ── 야간 교차 검토 2026-11-14 ①② 재현 ─────────────────────────────────────
  await test('[11/14 ①] 장후 공지 시각(NVDA 16:20 ET)이 지나면 18:00 전이라도 «발표됨 · 결과 집계 중» — 제목·설명·FAQ·JSON-LD 가 같은 날짜를 «다음 발표»로 부르지 않는다', async () => {
    const realNow = Date.now;
    const saved = calendar;
    const cells = pack.cells;
    const realAt = pack.at, realDay = pack.day;
    svc._resetEarningsPageMemo();
    const NV = { ko: '엔비디아(NVDA)', ja: 'エヌビディア(NVDA)', en: 'Nvidia (NVDA)' } as const;
    const render = async (atIso: string) => {
      Date.now = () => Date.parse(atIso);
      svc._resetEarningsPageMemo();
      const out: Record<string, { h: string; m: any; faq: any[] }> = {};
      for (const l of ['ko', 'ja', 'en'] as const) {
        const h = await html(l, 'NVDA');
        const m = await page.generateMetadata(props(l, 'NVDA'));
        const ld = JSON.parse(h.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
        out[l] = { h, m, faq: ld['@graph'].find((x: any) => x['@type'] === 'FAQPage').mainEntity };
      }
      return out;
    };
    try {
      calendar = { ...calendar, rows: [
        { ticker: 'NVDA', date: '2026-11-17', hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 3, year: 2027 },
        { ticker: 'NVDA', date: '2027-02-24', hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 4, year: 2027 },
      ] };
      (pack as any).at = Date.parse('2026-11-17T20:00:00Z'); (pack as any).day = '2026-11-17';
      (pack as any).cells = { 'NVDA|2026-11-17': { p: 6.9, e: '2026-11-20', b: 'live', s: '2026-11-17', r: null, f: '2026-11-20', method: 'weekly' } };
      // 16:10 ET — 공지 시각 전: 다음 발표 11/17 · 예상 ±6.9%
      const pre = await render('2026-11-17T21:10:00Z');
      assert.equal(pre.ko.m.title, `${NV.ko} 실적 발표일·시간 — 한국시간 11월 18일(수) 오전 6시 20분 | SIGNUM HQ`);
      assert.equal(pre.ja.m.title, `${NV.ja}決算発表は日本時間いつ？11月18日(水) 午前6時20分 | SIGNUM HQ`);
      assert.equal(pre.en.m.title, `${NV.en} Next Earnings Date & Time: Nov 17, 2026, 4:20 PM ET | SIGNUM HQ`);
      assert.ok(pre.ko.m.description.startsWith(`${NV.ko} 실적 발표 시간은 한국시간 11월 18일(수) 오전 6시 20분(뉴욕 11월 17일 16:20, 회사 공지)입니다. 옵션 가격 기준 예상 변동폭은 ±6.9%(11/17 장중 호가 기준)입니다.`), pre.ko.m.description);
      assert.ok(pre.ja.m.description.startsWith(`${NV.ja}の決算発表は日本時間11月18日(水)午前6時20分(NY 11月17日 16:20・企業発表済み)。`), pre.ja.m.description);
      assert.ok(pre.en.m.description.startsWith(`${NV.en} reports earnings on Tue, Nov 17, 2026 at 4:20 PM ET (company-confirmed). Implied move from options: ±6.9% (Nov 17 live quotes).`), pre.en.m.description);
      assert.ok(pre.ja.h.includes('の決算発表は日本時間11月18日(水)午前6時20分'), 'ja lead line');
      assert.ok(pre.ko.h.includes('data-next="2026-11-17"') && pre.ko.h.includes('>다음 실적 발표</h2>'));
      // 12/22 시각 미정 예정일 — ja 는 «いつ？» + 미국 날짜, 일본 시간은 단정하지 않는다(12/27: 빅테크는 직전 발표의 회사 공지로 현지 날짜를 «예정»으로 낸다)
      const saved = calendar;
      calendar = { ...calendar, rows: [{ ticker: 'NVDA', date: '2027-02-24', hour: '', epsEstimate: 1, revenueEstimate: 1, quarter: 4, year: 2027 }] };
      const est = (await render('2026-12-22T07:00:00Z')).ja.m;
      assert.equal(est.title, `${NV.ja}決算発表は日本時間いつ？2月25日(木) 米国引け後(予定) | SIGNUM HQ`);
      assert.ok(est.description.startsWith(`${NV.ja}の決算発表は日本時間2月25日(木)、米国の引け後(NY 2月24日基準・予定日・企業発表前)。`), est.description);
      calendar = saved;
      // 16:30 ET — 공지 시각(16:20) 뒤 · 18:00 전
      const post = await render('2026-11-17T21:30:00Z');
      const nextNames = { ko: /다음 실적 발표일은 2026년 11월 17일/, ja: /次回の決算発表日は2026年11月17日/, en: /next report on Tue, Nov 17, 2026/ };
      for (const l of ['ko', 'ja', 'en'] as const) {
        const { h, m, faq } = post[l];
        assert.doesNotMatch(m.title, /실적 발표일 11월 17일|決算発表はいつ？米国11月17日|Earnings Date:? Nov 17|발표일·시간|日本時間いつ|Date & Time/, `${l} title`);
        assert.doesNotMatch(m.description, /실적 발표 시간은 한국시간|の決算発表は日本時間|reports earnings on/, `${l} desc (no upcoming slot)`);
        assert.doesNotMatch(m.description, /실적 발표일은 11월 17일|決算発表日は米国11月17日|reports earnings next on Nov 17/, `${l} desc`);
        assert.ok(faq.every((q: any) => !nextNames[l].test(q.acceptedAnswer.text)), `${l} FAQ JSON-LD`);
        assert.ok(!nextNames[l].test(h), `${l} FAQ body`);
        assert.ok(!/발표 시간은 한국 시간으로|日本時間で何時/.test(h), `${l} time FAQ removed`);
        for (const re of BANNED_WORDS) assert.ok(!re.test(h), `${l} banned ${re}`);
        assert.notEqual(m.robots.index, false, `${l} stays indexable (pre-report expected move)`);
      }
      assert.equal(post.ko.m.title, `${NV.ko} 11월 17일 실적 발표됨 · 결과 집계 중 · 발표 전 예상 ±6.9% | SIGNUM HQ`);
      assert.equal(post.ja.m.title, `${NV.ja} 11月17日決算発表済み・結果集計中・発表前の予想変動幅±6.9% | SIGNUM HQ`);
      assert.equal(post.en.m.title, `${NV.en} Earnings Reported Nov 17 · Results Being Tallied · Pre-Report Expected Move ±6.9% | SIGNUM HQ`);
      assert.match(post.ko.m.description, /^엔비디아\(NVDA\) 실적은 11월 17일\(한국 시간 11월 18일\(수\) 06:20\) 발표됐고 결과 집계 중입니다\. 발표 전 옵션 가격에 반영된 실적 예상 변동폭 ±6\.9%\./);
      assert.ok(post.ko.h.includes('>최근 실적 발표</h2>') && post.ko.h.includes('발표됨 · 결과 집계 중') && post.ko.h.includes('data-next="2026-11-17"'));
      assert.ok(post.ko.h.includes('다음 발표: 2027년 2월 24일(수) · 장 마감 후(예정)'), 'following report shown as the next one');
      assert.ok(post.ko.faq.some((q: any) => /가장 최근 실적은 2026년 11월 17일\(화\)에 발표됐습니다\(결과 집계 중\)\. 실적 캘린더 기준 다음 실적 발표일은 2027년 2월 24일\(수\)\(예정\)입니다\./.test(q.acceptedAnswer.text)));
      assert.ok(post.ko.faq.some((q: any) => /발표 전 옵션 가격에 반영된 예상 변동폭은 ±6\.9%였습니다/.test(q.acceptedAnswer.text)));
      assert.ok(post.en.h.includes('>Latest earnings report</h2>') && post.ja.h.includes('>直近の決算発表</h2>'));
      // 허브 — 발표가 나온 종목은 «다가오는 발표»에서 빠진다
      const hk = renderToStaticMarkup(await hub.default({ params: Promise.resolve({ locale: 'ko' }) }));
      const upc = hk.split(`<h2>${EP.EP_COPY.ko.hubUpcomingT}</h2>`)[1].split(`<h2>${EP.EP_COPY.ko.hubGradedT}</h2>`)[0];
      assert.ok(!upc.includes('href="/ko/earnings/NVDA"'), 'hub upcoming excludes the released report');
      // 시각 미공지 장후(T) — 기존 규칙(18:00 ET 까지 오늘)
      const snap = { ...EP.emptySnapshot(), calendarOk: true, recordsOk: true, next: { [T]: [{ ticker: T, date: '2026-11-17', hour: 'amc', dateStatus: 'confirmed' }] } };
      assert.equal(EP.buildEarningsPageView(T, snap, Date.parse('2026-11-17T21:30:00Z')).next.phase, 'today');
      assert.equal(EP.buildEarningsPageView(T, snap, Date.parse('2026-11-17T23:00:00Z')).next.phase, 'done');
    } finally {
      Date.now = realNow; calendar = saved; (pack as any).cells = cells; (pack as any).at = realAt; (pack as any).day = realDay; svc._resetEarningsPageMemo();
    }
  });
  await test('[11/14 ②] ET 자정 직후 재사용된 메모 묶음의 어제 행은 «다음 실적 발표» 카드에 나오지 않는다(허브와 같은 규칙)', async () => {
    const snap = { ...EP.emptySnapshot(), calendarOk: true, recordsOk: true, next: { [N]: [{ ticker: N, date: '2026-11-17', hour: 'amc' }], [T]: [{ ticker: T, date: '2026-11-17', hour: 'amc' }, { ticker: T, date: '2027-02-24', hour: 'amc' }] } };
    const at = Date.parse('2026-11-18T05:03:00Z'); // 11/18 00:03 ET
    assert.equal(EP.buildEarningsPageView(N, snap, at).next, null, 'yesterday row dropped');
    assert.equal(EP.buildEarningsPageView(T, snap, at).next.date, '2027-02-24');
    // 서비스 메모 경로 끝까지 — 23:58 ET 에 만든 묶음을 00:03 ET 에 재사용
    const realNow = Date.now;
    const saved = calendar;
    try {
      // 회사 공지 일정(NVDA 11/17 장후 16:20) — 23:58 ET 엔 «발표됨 · 결과 집계 중», 00:03 ET 재사용 묶음에선 사라져야 한다
      calendar = { ...calendar, rows: [{ ticker: 'NVDA', date: '2026-11-17', hour: 'amc', epsEstimate: 1, revenueEstimate: 1, quarter: 3, year: 2027 }] };
      svc._resetEarningsPageMemo();
      Date.now = () => Date.parse('2026-11-18T04:58:00Z');
      const before = await html('ko', 'NVDA');
      assert.ok(before.includes('data-next="2026-11-17"') && before.includes('>최근 실적 발표</h2>'), 'before midnight: today row (reported)');
      Date.now = () => at;
      const h = await html('ko', 'NVDA');
      assert.ok(!h.includes('data-next="2026-11-17"') && !h.includes('2026년 11월 17일'), 'after midnight: no yesterday row');
      assert.ok(h.includes('실적 캘린더에 앞으로 120일 안의 발표 일정이 아직 없습니다'));
    } finally { Date.now = realNow; calendar = saved; svc._resetEarningsPageMemo(); }
  });
  await test('[11/16] 현지 시각 제목 — 공지 시각(분까지)·장전/장후만(숫자 없음)·시각 미정(기존 틀)·서머타임 경계·ET 장후 → 현지 다음 날', async () => {
    const mf = EP.EP_COPY.en.moveFirstTitle!;
    assert.equal(mf({ name: 'Citigroup (C)', pct: '±6.0%', slot: EP.slotOf({ date: '2027-01-14', hour: 'bmo', dateStatus: 'confirmed' } as any)! }), 'Citigroup (C) Earnings Expected Move: ±6.0% · Jan 14, 2027 | SIGNUM HQ');
    assert.match(mf({ name: 'X', pct: '±6.0%', slot: EP.slotOf({ date: '2027-01-14', hour: 'bmo', dateStatus: 'est' } as any)! }), / \(est\.\) \| SIGNUM HQ$/);
    assert.equal(EP.EP_COPY.ko.moveFirstTitle, undefined); assert.equal(EP.EP_COPY.ja.moveFirstTitle, undefined);
    assert.deepEqual([...EP.EN_MOVE_FIRST_TICKERS], ['C', 'WFC', 'BAC', 'GS']);
    const t = (r: any, l: 'ko' | 'ja' | 'en') => { const s = EP.slotOf(r); return s ? EP.EP_COPY[l].slotTitle({ name: 'X', slot: s }) : null; };
    // 공지 시각 · 표준시(EST): 16:20 ET = 다음 날 06:20
    assert.equal(t({ date: '2026-11-17', hour: 'amc', etTime: '16:20', dateStatus: 'confirmed' }, 'ko'), 'X 실적 발표일·시간 — 한국시간 11월 18일(수) 오전 6시 20분 | SIGNUM HQ');
    // 서머타임(EDT) 첫 평일 — 16:05 ET = 다음 날 05:05 · 직전 금요일 장후(EST)는 다음 날(토)
    assert.equal(t({ date: '2027-03-15', hour: 'amc', etTime: '16:05', dateStatus: 'confirmed' }, 'ja'), 'X決算発表は日本時間いつ？3月16日(火) 午前5時5分 | SIGNUM HQ');
    assert.equal(t({ date: '2027-03-12', hour: 'amc', dateStatus: 'confirmed' }, 'ko'), 'X 실적 발표일·시간 — 한국시간 3월 13일(토) 미국 장 마감 후 | SIGNUM HQ');
    // 서머타임 끝(11/1) 직전 금요일 장후 공지 16:30 EDT = 토 05:30 · 다음 월요일 장전 07:00 EST = 같은 날 21:00
    assert.equal(t({ date: '2026-10-30', hour: 'amc', etTime: '16:30', dateStatus: 'confirmed' }, 'ko'), 'X 실적 발표일·시간 — 한국시간 10월 31일(토) 오전 5시 30분 | SIGNUM HQ');
    assert.equal(t({ date: '2026-11-02', hour: 'bmo', etTime: '07:00', dateStatus: 'confirmed' }, 'ko'), 'X 실적 발표일·시간 — 한국시간 11월 2일(월) 오후 9시 | SIGNUM HQ');
    // 장전 · 예정 — 같은 날, 숫자 없음
    assert.equal(t({ date: '2026-11-19', hour: 'bmo', dateStatus: 'est' }, 'ko'), 'X 실적 발표일·시간 — 한국시간 11월 19일(목) 미국 장 시작 전(예정) | SIGNUM HQ');
    assert.equal(t({ date: '2026-11-19', hour: 'bmo', dateStatus: 'est' }, 'en'), 'X Next Earnings Date & Time: Nov 19, 2026, Before the Open (est.) | SIGNUM HQ');
    assert.equal(t({ date: '2026-11-19', hour: 'amc', etTime: '16:20', dateStatus: 'confirmed' }, 'en'), 'X Next Earnings Date & Time: Nov 19, 2026, 4:20 PM ET | SIGNUM HQ');
    // 장전/장후도 모름 → null(기존 틀) · 잘못된 날짜 → null
    assert.equal(EP.slotOf({ date: '2026-11-19', hour: '', dateStatus: 'est' }), null);
    assert.equal(EP.slotOf({ date: 'x', hour: 'amc' }), null);
    // 발표 «앞»일 때만 새 틀 — 시각 미공지 장후는 정규장 마감(16:00 ET)부터, 장전은 09:30 ET 부터, 공지 시각은 그 시각부터 기존 틀(관문 11162258)
    const amc = EP.slotOf({ date: '2026-11-19', hour: 'amc', dateStatus: 'confirmed' });
    assert.equal(EP.slotUpcoming(amc, Date.parse('2026-11-19T20:59:00Z')), true);   // 15:59 ET
    assert.equal(EP.slotUpcoming(amc, Date.parse('2026-11-19T21:00:00Z')), false);  // 16:00 ET
    assert.equal(EP.slotUpcoming(EP.slotOf({ date: '2026-11-27', hour: 'amc', dateStatus: 'confirmed' }), Date.parse('2026-11-27T18:00:00Z')), false); // 조기 폐장 13:00 ET 뒤
    const bmo = EP.slotOf({ date: '2026-11-19', hour: 'bmo', dateStatus: 'est' });
    assert.equal(EP.slotUpcoming(bmo, Date.parse('2026-11-19T04:59:00Z')), true);   // 전날 23:59 ET
    assert.equal(EP.slotUpcoming(bmo, Date.parse('2026-11-19T05:00:00Z')), false);  // 발표일 00:00 ET — 01:00 발표 뒤 03:00 접속에도 새 틀 없음
    assert.equal(EP.slotUpcoming(bmo, Date.parse('2026-11-19T13:00:00Z')), false);
    // 회사 공지 일정인데 공지에 시간대가 없으면(공급사 hour) 새 틀 없음 · 공지 시간대와 같으면 새 틀 · 예정일은 공급사 hour 를 (예정)으로
    const hd = CONFIRMED_EARNINGS.find((c: any) => !c.etTime && c.hour === '');
    if (hd) assert.equal(EP.pageSlot({ ticker: hd.ticker, date: hd.date, hour: 'bmo', dateStatus: 'confirmed' }, Date.parse(`${hd.date}T00:00:00Z`) - 2 * 86_400_000), null, hd.ticker);
    const ok = CONFIRMED_EARNINGS.find((c: any) => !c.etTime && c.hour === 'amc');
    assert.ok(EP.pageSlot({ ticker: ok.ticker, date: ok.date, hour: 'amc', dateStatus: 'confirmed' }, Date.parse(`${ok.date}T00:00:00Z`) - 86_400_000), ok.ticker);
    assert.equal(EP.pageSlot({ ticker: ok.ticker, date: ok.date, hour: 'bmo', dateStatus: 'confirmed' }, Date.parse(`${ok.date}T00:00:00Z`) - 86_400_000), null, 'supplier hour differs from company hour');
    assert.ok(EP.pageSlot({ ticker: 'ZZZZ', date: '2026-11-19', hour: 'bmo', dateStatus: 'est' }, Date.parse('2026-11-18T12:00:00Z')));
    assert.equal(EP.pageSlot({ ticker: 'ZZZZ', date: '2026-11-19', hour: 'bmo', dateStatus: 'est' }, Date.parse('2026-11-19T06:00:00Z')), null); // 01:00 ET
    const nv = EP.slotOf({ date: '2026-11-17', hour: 'amc', etTime: '16:20', dateStatus: 'confirmed' });
    assert.equal(EP.slotUpcoming(nv, Date.parse('2026-11-17T21:19:00Z')), true);
    assert.equal(EP.slotUpcoming(nv, Date.parse('2026-11-17T21:20:00Z')), false);
    // 페이지 끝까지 — 시각 미공지 장후(T, 확정) 16:30 ET: 단계는 아직 today 지만 제목은 기존 틀
    {
      const realNow = Date.now, saved = calendar;
      try {
        calendar = { ...calendar, rows: [{ ticker: T, date: '2026-11-19', hour: 'amc', dateStatus: 'est', epsEstimate: 1, revenueEstimate: 1, quarter: 3, year: 2026 }] };
        Date.now = () => Date.parse('2026-11-19T21:30:00Z'); svc._resetEarningsPageMemo();
        const m = await page.generateMetadata(props('ko', T));
        assert.doesNotMatch(m.title, /발표일·시간|한국시간/, m.title);
        assert.doesNotMatch((await html('ko', T)).match(/<p class="ep-lead">(.*?)<\/p>/)![1], /한국시간/);
        Date.now = () => Date.parse('2026-11-19T20:30:00Z'); svc._resetEarningsPageMemo();
        assert.match((await page.generateMetadata(props('ko', T))).title, /발표일·시간 — 한국시간 11월 20일\(금\) 미국 장 마감 후\(예정\) \| SIGNUM HQ$/);
        // 같은 행을 «회사 공지»로 — T 는 회사 공지 목록 밖이라 시간대 미확인 → 기존 틀
        calendar = { ...calendar, rows: [{ ...calendar.rows[0], dateStatus: 'confirmed' }] }; svc._resetEarningsPageMemo();
        assert.doesNotMatch((await page.generateMetadata(props('ko', T))).title, /발표일·시간|한국시간/);
      } finally { Date.now = realNow; calendar = saved; svc._resetEarningsPageMemo(); }
    }
    // 시계 표기
    assert.equal(EP.clock12('00:05', 'ko'), '오전 0시 5분');
    assert.equal(EP.clock12('12:00', 'ko'), '오후 12시');
    assert.equal(EP.clock12('12:30', 'ja'), '午後0時30分');
    assert.equal(EP.clock12('00:00', 'en'), '12:00 AM');
    // 시각 미정 종목 페이지 — 기존 제목 유지(N: 장전/장후 '' · 예상 변동폭·채점 없음)
    const mN = await page.generateMetadata(props('ko', N));
    assert.doesNotMatch(mN.title, /발표일·시간|한국시간/);
  });
  console.log(`총 ${checks}개 묶음 통과 (오프라인)`);
})().catch((e) => { console.error(e); process.exit(1); });
