// 오프라인. 두 실제 GET과 실적 페이지 변환을 실행하고 저장본 읽기만 대체한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DOMParser, type Element } from '@xmldom/xmldom';
import { emptySnapshot, type EarningsPageSnapshot } from '../src/lib/seo/earningsPage';
import { record } from './earningsScorecardFixture';

let base = 'https://local.test';
// UTC 월요일이지만 미국 동부는 아직 10월 18일 일요일.
const now = Date.parse('2026-10-19T03:30:00Z');
const packAt = Date.parse('2026-10-16T20:30:00Z');
const snapshot = (): EarningsPageSnapshot => ({
  ...emptySnapshot(now), calendarOk: true, recordsOk: true, packAt,
  records: {
    JPM: [record(), record(), record('JPM', 3, 7, 'fmp', '2026-10-06')],
    MSFT: [record('MSFT', 3, 3.0001)],
    AAPL: [{ ...record('AAPL'), actual: null }],
  },
  next: {
    T: [{ ticker: 'T', date: '2026-10-19', hour: 'amc', dateStatus: 'est' }],
    AAPL: [{ ticker: 'AAPL', date: '2026-10-20', hour: 'bmo', dateStatus: 'confirmed' }],
    AMD: [{ ticker: 'AMD', date: '2026-10-21', hour: 'amc' }],
    NVDA: [{ ticker: 'NVDA', date: '2026-10-26', hour: 'amc' }],
  },
  cells: {
    'T|2026-10-19': { p: 5.1, e: '2026-10-23', f: '2026-10-23', s: '2026-10-16', b: 'eod', r: null },
    'AAPL|2026-10-20': { p: 6, eventMovePct: 4.7, e: '2026-10-23', f: '2026-10-23', s: '2026-10-16', b: 'eod', r: null },
    'AMD|2026-10-21': { p: 9, e: '2026-10-23', s: '2026-10-16', b: 'eod', r: null },
    'NVDA|2026-10-26': { p: 7, e: '2026-10-30', f: '2026-10-30', s: '2026-10-16', b: 'eod', r: null },
  },
});

let data = snapshot();
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
stub('../src/lib/net/publicBase', { publicBase: () => base });
stub('../src/services/intrinioClient', {});
stub('../src/services/whyPageService', { readWhyFeed: async () => [] });
stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => data });
const routes = {
  en: require('../src/app/feeds/smartnews/en.xml/route'),
  ja: require('../src/app/feeds/smartnews/ja.xml/route'),
};
function parse(xml: string) {
  return new DOMParser({ onError: (_, msg) => assert.fail(msg) }).parseFromString(xml, 'application/xml').documentElement!;
}
function first(node: Element, tag: string) {
  const el = node.getElementsByTagName(tag).item(0);
  assert.ok(el, tag);
  return el;
}
async function feed(l: keyof typeof routes, snap: EarningsPageSnapshot, at = now) {
  const saved = Date.now;
  Date.now = () => at;
  data = snap;
  try {
    const response: Response = await routes[l].GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
    assert.match(response.headers.get('cache-control')!, /\bs-maxage=600\b/);
    const xml = await response.text();
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(Buffer.byteLength(xml) < 1_000_000);
    const rss = parse(xml);
    assert.equal(rss.tagName, 'rss');
    assert.equal(rss.getAttribute('version'), '2.0');
    assert.equal(rss.lookupNamespaceURI('content'), 'http://purl.org/rss/1.0/modules/content/');
    assert.equal(rss.lookupNamespaceURI('dc'), 'http://purl.org/dc/elements/1.1/');
    assert.equal(rss.lookupNamespaceURI('media'), 'http://search.yahoo.com/mrss/');
    assert.equal(rss.lookupNamespaceURI('snf'), 'http://www.smartnews.be/snf');
    const channel = first(rss, 'channel');
    assert.equal(first(channel, 'language').textContent, l);
    assert.equal(first(channel, 'title').textContent, 'SIGNUM HQ');
    assert.equal(first(channel, 'link').textContent, `${base}/${l}`);
    assert.ok(first(channel, 'description').textContent);
    assert.equal(first(channel, 'pubDate').textContent, new Date(at).toUTCString());
    assert.equal(first(channel, 'ttl').textContent, '10');
    assert.equal(first(first(channel, 'snf:logo'), 'url').textContent, base + '/feeds/smartnews/logo.png');
    return channel;
  } finally { Date.now = saved; }
}

for (const l of ['en', 'ja'] as const) {
  test(`${l} 필수 요소, 채점 경계, 다음 주 예상폭과 HTML 이스케이프`, async () => {
    const channel = await feed(l, snapshot());
    assert.equal(channel.getElementsByTagName('item').length, 1);
    const item = first(channel, 'item');
    assert.match(first(item, 'title').textContent!, l === 'ja' ? /決算後の値動きと来週/ : /Earnings scorecard and next week/);
    assert.equal(first(item, 'guid').textContent, `signumhq:earnings:${l}:2026-10-12`);
    assert.equal(first(item, 'link').textContent, `${base}/${l}/earnings?from=smartnews_${l}`);
    assert.equal(first(item, 'pubDate').textContent, new Date(packAt).toUTCString());
    assert.equal(first(item, 'dc:creator').textContent, 'SIGNUM HQ');
    const image = `${base}/${l}/earnings-week/opengraph-image`;
    assert.equal(first(item, 'media:thumbnail').getAttribute('url'), image);
    const html = first(item, 'content:encoded').textContent!;
    assert.match(html, /AT&amp;T/);
    const body = parse(`<article>${html}</article>`);
    assert.equal(first(body, 'img').getAttribute('src'), image);
    assert.equal(body.getElementsByTagName('p').length, 6);
    assert.match(body.textContent!, /AT&T.*±5\.1%/);
    assert.match(body.textContent!, /AAPL.*±4\.7%/);
    assert.match(body.textContent!, /JPM.*−2\.0%/);
    assert.match(body.textContent!, /MSFT.*\+3\.0001%/);
    assert.match(body.textContent!, l === 'ja' ? /2銘柄のうち、1銘柄/ : /1 of 2 stocks/);
    assert.match(body.textContent!, l === 'ja' ? /（推定）/ : /estimated date/);
    assert.doesNotMatch(html, /NVDA|AMD|<a\b|<script|<table|±6\.0%/);
  });
  test(`${l} 빈 저장본도 HTTP 200, ET 월요일에는 이전 주와 이번 주 일정 제외`, async () => {
    assert.equal((await feed(l, emptySnapshot(now))).getElementsByTagName('item').length, 0);
    const item = first(await feed(l, snapshot(), now + 3600_000), 'item');
    assert.match(first(item, 'guid').textContent!, /2026-10-19$/);
    assert.match(item.textContent!, /NVDA/);
    assert.doesNotMatch(item.textContent!, /AAPL|MSFT|JPM/);
  });
}

test('채점만 있으면 실제 0% 보존, 미래 시각·예상폭 섹션 제외', async () => {
  const snap = snapshot();
  snap.calendarOk = false;
  snap.records = { JPM: [record('JPM', 3, 0)] };
  const item = first(await feed('en', snap), 'item');
  assert.match(item.textContent!, /moved 0\.0%/);
  assert.doesNotMatch(item.textContent!, /next week/i);
  assert.equal(first(item, 'pubDate').textContent, new Date(record().actual!.at).toUTCString());
});

test('XML 링크, 속성, CDATA 속 HTML의 앰퍼샌드는 각각 한 번만 디코딩된다', async () => {
  const saved = base;
  base += '/A&B';
  try {
    const item = first(await feed('en', snapshot()), 'item');
    assert.equal(first(item, 'link').textContent, base + '/en/earnings?from=smartnews_en');
    const image = base + '/en/earnings-week/opengraph-image';
    assert.equal(first(item, 'media:thumbnail').getAttribute('url'), image);
    const body = parse(`<article>${first(item, 'content:encoded').textContent}</article>`);
    assert.equal(first(body, 'img').getAttribute('src'), image);
  } finally { base = saved; }
});

test('헤더용 PNG는 700×100, 알파 채널 포함', () => {
  const png = readFileSync('public/feeds/smartnews/logo.png');
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [700, 100, 6]);
});
