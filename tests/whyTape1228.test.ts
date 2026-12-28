// 종목의 확인된 이유가 없는 날 시장 이유를 잇는 조건과 문구
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withMarketReason, type MarketView } from '../src/lib/seo/whyMarket';

const day = '2026-12-28', now = Date.parse(day + 'T10:30:00Z');
const text = { en: 'Futures fell after the bill', ko: '법안 소식에 선물이 내렸습니다.', ja: '法案の報道で先物が下落' };
const quote = (change: number, session = 'pre') => ({ price: 100, change, at: now - 60_000, session }) as any;
const market = (spy: number, qqq: number, extra = {}): MarketView => ({
  day, now, session: 'pre', sectors: [], stocks: [], modified: now,
  indices: [{ ticker: 'SPY', quote: quote(spy) }, { ticker: 'QQQ', quote: quote(qqq) }],
  reason: { kind: 'futures', at: now, text, sources: [] }, ...extra,
});
const view = (change: number, session = 'pre', extra = {}) => ({ ticker: 'NVDA', day, now, current: null, quote: quote(change, session), ...extra }) as any;

test('제목은 등락 사실만, 설명은 시장 이유임을 밝힌다', () => {
  const at = (l: 'en' | 'ko' | 'ja', s = 'pre') => withMarketReason(view(-2.94, s), market(-0.6, -1.1), l)!.heading;
  assert.equal(at('en').title, 'Nvidia (NVDA) Stock Is Down 2.9% in Premarket Trading Today · Dec 28');
  assert.equal(at('en').description, 'The broader U.S. market is also down today. Futures fell after the bill.');
  assert.equal(at('en', 'reg').title, 'Nvidia (NVDA) Stock Is Down 2.9% Today · Dec 28');
  assert.equal(at('en', 'closed').title, 'Nvidia (NVDA) Stock Fell 2.9% Today · Dec 28');
  assert.match(at('ko').title, /주가, 오늘 장전 거래에서 2\.9% 하락 · 12월 28일$/);
  assert.equal(at('ko').description, '오늘은 미국 증시도 함께 내렸습니다. ' + text.ko);
  assert.match(at('ja').title, /の株価、寄り付き前に2\.9%下落 · 12月28日$/);
  assert.equal(at('ja').description, '今日は米国株全体も下落しています。' + text.ja + '。');
  for (const l of ['en', 'ko', 'ja'] as const) assert.doesNotMatch(at(l).title, /why|왜|なぜ/i);
});

test('방향이 다르거나 움직임이 작거나 이유가 없으면 원래 화면', () => {
  const none = (v: any, m: any) => assert.equal(withMarketReason(v, m, 'en'), null);
  none(view(2), market(-0.6, -1.1));
  none(view(-0.99), market(-0.6, -1.1));
  none(view(-2), market(0.4, -1.1));
  none(view(-2), market(-0.6, -1.1, { reason: null }));
  none(view(-2), market(-0.6, -1.1, { day: '2026-12-24' }));
  none(view(-2, 'pre', { current: {} }), market(-0.6, -1.1));
  none(view(-2, 'pre', { quote: null }), market(-0.6, -1.1));
  none(view(-2, 'pre', { now: Date.parse('2026-12-29T10:30:00Z') }), market(-0.6, -1.1));   // 다음 날 새벽엔 «오늘»이 아니다
  none(view(-2), null);
  none(view(-2, 'pre', { ticker: 'GLD' }), market(-0.6, -1.1));   // 금·채권은 주식시장의 이유로 설명하지 않는다
});

test('오른 날도 같은 규칙', () => {
  assert.equal(withMarketReason(view(1.5, 'reg'), market(0.5, 0.9), 'en')!.heading.title, 'Nvidia (NVDA) Stock Is Up 1.5% Today · Dec 28');
});
