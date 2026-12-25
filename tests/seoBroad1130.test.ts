import assert from 'node:assert/strict';
import { stockMetadata } from '../src/lib/seo/stockMetadata';
import { COPY } from '../src/lib/earningsWeek';

const empty = { price: null, hasNews: false, hasAi: false, earningsDate: null, hasExpectedMove: false };
const advanced = /options|institutional|옵션|기관|オプション|機関/i;
const prefix = { en: 'Stock Price Today', ko: '주가 오늘', ja: '株価 今日' };
for (const locale of ['en', 'ko', 'ja'] as const) {
  const date = locale === 'en' ? 'Nov 30' : '11/30';
  for (const ticker of ['NVDA', 'AAPL', 'TSLA', 'BRK.B', 'ABCDEF']) {
    for (const facts of [empty, { ...empty, price: 123.45 }, { ...empty, hasNews: true },
      { ...empty, hasAi: true }, { ...empty, earningsDate: date },
      { price: 123.45, hasAi: true, hasNews: true, earningsDate: date, hasExpectedMove: true }]) {
      const { title, description } = stockMetadata(locale, ticker, facts);
      assert.ok(title.startsWith(ticker + ' ' + prefix[locale]));
      assert.ok(title.length <= 70 && description.length <= 160);
      assert.doesNotMatch(title, advanced);
      assert.ok(description.search(advanced) > description.indexOf(ticker));
      assert.equal(description.includes('$123.45'), facts.price !== null);
      assert.equal(description.includes(date), !!facts.earningsDate);
      assert.equal(/AI/i.test(description), facts.hasAi);
      assert.equal(/news|뉴스|ニュース/i.test(description), facts.hasNews);
      if (facts === empty) assert.doesNotMatch(description, /\d|NaN|undefined/);
    }
  }
  for (const price of [NaN, Infinity, -1, 0]) {
    const meta = stockMetadata(locale, 'NVDA', { ...empty, price });
    assert.equal(meta.description, stockMetadata(locale, 'NVDA', empty).description);
  }
  const etf = stockMetadata(locale, 'SPY', { ...empty, earningsDate: date, hasExpectedMove: true });
  assert.ok(etf.title.includes('ETF'));
  assert.doesNotMatch(etf.title + etf.description, /earnings|실적|決算/i);
  const calendar = COPY[locale];
  assert.ok(calendar.metaTitle('').includes({
    en: 'US Earnings Calendar This Week', ko: '이번 주 미국 실적 발표 일정', ja: '今週の米国決算スケジュール',
  }[locale]));
  assert.ok(calendar.metaTitle('11/30–12/4', true).includes({ en: 'Next Week', ko: '다음 주', ja: '来週' }[locale]));
  assert.doesNotMatch(calendar.metaDesc({ range: '', n: null }), /\d|undefined/);
  assert.ok(calendar.metaDesc({ range: '11/30–12/4', n: 14 }).includes('14'));
}
// 2026-12-26 영어 제목·설명은 무슨 종목인지 말한다(이름을 모르면 예전처럼 티커만)
{
  const news = { ...empty, price: 448.65, hasNews: true, maxPain: 440 };
  const smh = stockMetadata('en', 'SMH', news);
  assert.equal(smh.title, 'SMH ETF Price Today (Semiconductor ETF) & Why It Moved | SIGNUM');
  assert.equal(smh.description, 'SMH (Semiconductor ETF) price: $448.65. See why it moved, with the news behind it. Max pain $440, options walls and institutional flow.');
  assert.match(stockMetadata('en', 'BAC', { ...news, maxPain: 45.5 }).description, /Max pain \$45\.50,/);
  const none = stockMetadata('en', 'ABCDEF', news);
  assert.equal(none.title, 'ABCDEF Stock Price Today & Why It Moved — News | SIGNUM');
  assert.doesNotMatch(none.title + none.description, /\(\)|undefined|null/);
  assert.doesNotMatch(stockMetadata('en', 'SMH', { ...news, maxPain: null }).description, /Max pain/);
  const { companyNameEntries } = require('../src/lib/app/tickerNames');
  for (const { ticker } of companyNameEntries()) {
    const meta = stockMetadata('en', ticker, { price: 1234.56, hasAi: true, hasNews: true, earningsDate: 'Jan 30', hasExpectedMove: true, maxPain: 1234.5 });
    assert.ok(meta.title.length <= 70, meta.title);
    assert.ok(meta.description.length <= 165, meta.description.length + meta.description);
  }
}
console.log('종목 메타 3개 언어 · 데이터 조합 · 길이 · ETF · 주간 일정 통과');
