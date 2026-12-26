// 빅테크 한국어·일본어 실적 제목의 현지 날짜 — 공지 전엔 직전 발표(회사 공지)의 장전·장후로 «예정», 회사가 공지하면 저절로 확정. 영어 제목은 그대로.
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';

const stub = (path: string, exports: unknown) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports } as any; };
const NOW = Date.parse('2026-12-27T00:00:00Z');
Date.now = () => NOW;
globalThis.fetch = (async () => { throw new Error('외부 호출 금지'); }) as any;

const EST: Record<string, string> = { MSFT: '2027-01-27', TSLA: '2027-01-27', META: '2027-01-27', AAPL: '2027-02-04', GOOGL: '2027-02-03', AMZN: '2027-02-04', NVDA: '2027-02-24', AMD: '2027-02-02', INTC: '2027-01-28', ARM: '2027-02-03', AVGO: '2027-03-03', NFLX: '2027-01-21', PEP: '2027-02-04' };
const calendar = { ok: true, generatedAt: new Date(NOW).toISOString(), rows: Object.entries(EST).map(([ticker, date]) => ({ ticker, date, hour: '', epsEstimate: 1, revenueEstimate: 1, quarter: 4, year: 2026 })) };

/** 모듈을 새로 읽어 화면을 만든다 — notices 는 «회사가 새로 공지한 줄» */
function load(notices: any[] = []) {
  for (const k of Object.keys(require.cache)) if (/\/src\/(lib|services|app|components)\//.test(k)) delete require.cache[k];
  stub('../src/services/redisClient', {
    getFromCache: async (k: string) => (k === 'market:earnings-calendar:v4' ? calendar : null),
    mgetFromCacheStrict: async (keys: string[]) => keys.map(() => null), setInCache: async () => { throw new Error('쓰기 금지'); },
  });
  stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
  stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
  stub('../src/components/seo/WhyLink', { whyLink: async () => null });
  require('../src/lib/earningsConfirmed').CONFIRMED_EARNINGS.push(...notices);
  const page = require('../src/app/[locale]/earnings/[symbol]/page');
  const p = (locale: string, symbol: string) => ({ params: Promise.resolve({ locale, symbol }) });
  return {
    EP: require('../src/lib/seo/earningsPage'),
    meta: (l: string, t: string) => page.generateMetadata(p(l, t)),
    html: async (l: string, t: string) => renderToStaticMarkup(await page.default(p(l, t))),
  };
}

(async () => {
  const a = load();
  // 제목 — 공지 전 현지 날짜는 언제나 «예정»
  const T: Record<string, [string, string]> = {
    MSFT: ['1월 28일(목)', '1月28日(木)'], TSLA: ['1월 28일(목)', '1月28日(木)'], AAPL: ['2월 5일(금)', '2月5日(金)'], AMZN: ['2월 5일(금)', '2月5日(金)'],
    GOOGL: ['2월 4일(목)', '2月4日(木)'], NVDA: ['2월 25일(목)', '2月25日(木)'], AMD: ['2월 3일(수)', '2月3日(水)'], INTC: ['1월 29일(금)', '1月29日(金)'], ARM: ['2월 4일(목)', '2月4日(木)'], AVGO: ['3월 4일(목)', '3月4日(木)'],
  };
  for (const [t, [k, j]] of Object.entries(T)) {
    const ko = await a.meta('ko', t), ja = await a.meta('ja', t), en = await a.meta('en', t);
    assert.ok(ko.title.includes(`한국시간 ${k} 미국 장 마감 후(예정)`), ko.title);
    assert.ok(ja.title.includes(`日本時間いつ？${j} 米国引け後(予定)`), ja.title);
    assert.match(en.title, /Next Earnings Date: \w+ \d+, 2027 \(est\.\)/); assert.doesNotMatch(en.title, /After the Close/);
  }
  assert.equal((await a.meta('ko', 'MSFT')).title, '마이크로소프트(MSFT) 실적 발표일·시간 — 한국시간 1월 28일(목) 미국 장 마감 후(예정) | SIGNUM HQ');
  assert.equal((await a.meta('ja', 'MSFT')).title, 'マイクロソフト(MSFT)決算発表は日本時間いつ？1月28日(木) 米国引け後(予定) | SIGNUM HQ');
  // 본문 설명 — 한국어·일본어만
  assert.ok((await a.html('ko', 'MSFT')).includes('한국시간 1월 28일(목)은 지난번처럼 장 마감 후 발표한다고 본 날짜입니다. 회사가 공지하면 바꿉니다.'));
  assert.ok((await a.html('ja', 'MSFT')).includes('日本時間1月28日(木)は、前回と同じ引け後の発表と仮定した日付です。会社が発表したら更新します。'));
  assert.doesNotMatch(await a.html('en', 'MSFT'), /after the close \(/);
  // 직전 공지가 없는 META · 대상 밖 PEP 는 기존 틀
  for (const t of ['META', 'PEP']) { assert.match((await a.meta('ja', t)).title, /決算発表はいつ？米国/); assert.doesNotMatch(await a.html('ko', t), /지난번처럼/); }
  // 회사 공지가 있는 NFLX 는 예정 표시도 가정 안내도 없다
  assert.match((await a.meta('ko', 'NFLX')).title, /1월 22일\(금\) 미국 장 마감 후 \|/); assert.doesNotMatch(await a.html('ko', 'NFLX'), /지난번처럼/);

  // 현지 날짜 계산 — 서머타임 시작(3/14)·종료(11/7), 월말·연말 넘김, 장전은 같은 날
  const { EP } = a;
  const at = (date: string, hour: string) => { const s = EP.slotOf({ date, hour }); return `${s.localDate} ${s.localWeekday}`; };
  assert.equal(at('2027-03-12', 'amc'), '2027-03-13 6'); assert.equal(at('2027-03-15', 'amc'), '2027-03-16 2');
  assert.equal(at('2027-11-05', 'amc'), '2027-11-06 6'); assert.equal(at('2027-11-08', 'amc'), '2027-11-09 2');
  assert.equal(at('2027-03-15', 'bmo'), '2027-03-15 1'); assert.equal(at('2027-11-08', 'bmo'), '2027-11-08 1');
  assert.equal(at('2026-12-31', 'amc'), '2027-01-01 5'); assert.equal(at('2027-02-28', 'amc'), '2027-03-01 1'); assert.equal(at('2026-11-27', 'amc'), '2026-11-28 6');
  // 같은 규칙이 가정 경로에도 — 발표일 정규장 마감이 지나면 가정한 날짜를 더 쓰지 않는다(이미 발표했을 수 있다)
  const row = { ticker: 'MSFT', date: '2027-01-27', hour: '' };
  assert.equal(EP.assumedSlot(row, Date.parse('2027-01-27T20:59:00Z')).localDate, '2027-01-28'); assert.equal(EP.assumedSlot(row, Date.parse('2027-01-27T21:00:00Z')), null);
  assert.equal(EP.assumedSlot(row, NOW).confirmed, false);
  assert.equal(EP.assumedHour({ ...row, dateStatus: 'confirmed' }), null, '확정 날짜에는 시간대를 가정하지 않는다');
  assert.equal(EP.assumedHour({ ...row, hour: 'bmo' }), null); assert.equal(EP.assumedHour({ ...row, date: '2027-04-28' }), null, '직전 분기 공지가 아니면 쓰지 않는다');

  // 회사가 공지하면 — 날짜·장전/장후 모두 공지대로, «예정»과 가정 안내가 저절로 사라진다
  const notice = { ticker: 'MSFT', date: '2027-01-28', hour: 'bmo', sourceKind: 'company-pr', sourceUrl: 'https://example.com', announcedOn: '2027-01-06', verifiedAt: '2027-01-06T00:00:00Z', quote: '' };
  const b = load([notice]);
  assert.equal((await b.meta('ko', 'MSFT')).title, '마이크로소프트(MSFT) 실적 발표일·시간 — 한국시간 1월 28일(목) 미국 장 시작 전 | SIGNUM HQ');
  assert.equal((await b.meta('ja', 'MSFT')).title, 'マイクロソフト(MSFT)決算発表は日本時間いつ？1月28日(木) 米国寄り付き前 | SIGNUM HQ');
  const h = await b.html('ko', 'MSFT');
  assert.ok(h.includes('회사 공지 일정')); assert.doesNotMatch(h, /지난번처럼|예정일\(회사 공지 전\)/);
  // 날짜만 공지하고 시간대가 없으면 현지 날짜를 지어내지 않는다
  const d = load([{ ...notice, hour: '' }]);
  assert.match((await d.meta('ja', 'MSFT')).title, /決算発表はいつ？米国1月28日・/);
  console.log('빅테크 현지 날짜 통과');
})().catch((e) => { console.error(e); process.exitCode = 1; });
