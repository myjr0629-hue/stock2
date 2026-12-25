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
// 2026-12-26 영어 제목·설명은 무슨 종목인지 말하고, 화면에 맥스페인이 있으면 제목에도 적는다(가격 먼저)
{
  const news = { ...empty, price: 448.65, hasNews: true };
  const level = { ...news, hasMaxPain: true };
  assert.equal(stockMetadata('en', 'SMH', news).title, 'SMH ETF Price Today (Semiconductor ETF) & Why It Moved | SIGNUM');
  const smh = stockMetadata('en', 'SMH', level);
  assert.equal(smh.title, 'SMH (Semiconductor ETF) Price, Max Pain & Why It Moved | SIGNUM');
  assert.equal(smh.description, 'SMH (Semiconductor ETF) price: $448.65. See why it moved, with the news behind it. Current max pain, options walls and institutional flow.');
  assert.equal(stockMetadata('en', 'NVDA', level).title, 'NVDA (NVIDIA) Stock Price, Max Pain & Why It Moved | SIGNUM');
  assert.equal(stockMetadata('en', 'ABCDEF', level).title, 'ABCDEF Stock Price, Max Pain & Why It Moved | SIGNUM');
  assert.equal(stockMetadata('en', 'ABCDEF', news).title, 'ABCDEF Stock Price Today & Why It Moved — News | SIGNUM');
  assert.doesNotMatch(JSON.stringify(stockMetadata('en', 'SMH', news)), /max pain/i);
  for (const l of ['ko', 'ja'] as const) assert.deepEqual(stockMetadata(l, 'NVDA', level), stockMetadata(l, 'NVDA', news));
  const { companyNameEntries } = require('../src/lib/app/tickerNames');
  for (const { ticker } of companyNameEntries()) for (const hasMaxPain of [true, false]) {
    const meta = stockMetadata('en', ticker, { price: 1234.56, hasAi: true, hasNews: true, earningsDate: 'Jan 30', hasExpectedMove: true, hasMaxPain });
    assert.ok(meta.title.length <= 70, meta.title);
    assert.ok(meta.description.length <= 165, meta.description);
  }
}
console.log('종목 메타 3개 언어 · 데이터 조합 · 길이 · ETF · 주간 일정 통과');
