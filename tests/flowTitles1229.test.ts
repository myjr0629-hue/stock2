import assert from 'node:assert/strict';
import { stockMetadata } from '../src/lib/seo/stockMetadata';
import { FLOW_TICKERS } from '../src/lib/seo/flowTickers';
const f = { price: null, hasAi: false, hasNews: true, earningsDate: null, hasExpectedMove: false, hasMaxPain: true };
const t = (l: string, s: string) => stockMetadata(l, s, f).title;
assert.equal(t('en', 'ANT'), 'ANT (Anthropic) Stock Price, Max Pain & Why It Moved | SIGNUM');
assert.equal(t('ko', 'ANT'), '앤트로픽(ANT) 주가 오늘 · 뉴스 | SIGNUM 미국 주식 앱');
assert.equal(t('ja', 'FDX'), 'フェデックス(FDX) 株価 今日・ニュース | SIGNUM');
assert.equal(t('ko', 'GM'), '제너럴모터스(GM) 주가 오늘 · 뉴스 | SIGNUM 미국 주식 앱');
assert.match(t('en', 'IBM'), /^IBM Stock Price/);
let named = 0;
for (const s of FLOW_TICKERS) for (const l of ['en', 'ko', 'ja']) {
  const { title, description } = stockMetadata(l, s, f);
  if (l === 'en') assert.ok(title.length <= 65, title);
  assert.ok(!/undefined|null|\(\)/.test(title + description), title);
  if (title.includes(`(${s})`) || title.startsWith(`${s} (`) || title.startsWith(`${s}(`)) named++;
}
console.log('이름 있는 제목', named);
assert.ok(named > 1400);
