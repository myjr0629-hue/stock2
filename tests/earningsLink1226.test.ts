// 종목 화면 → 실적 화면 링크: 색인하는 실적 화면이 있을 때만, 날짜는 자료 그대로, 읽기가 느리거나 실패하면 화면을 붙잡지 않는다
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptySnapshot, indexableTickers } from '../src/lib/seo/earningsPage';
import { record } from './earningsScorecardFixture';

const now = Date.parse('2026-12-26T04:00:00Z');
let read: () => Promise<unknown>;
const id = require.resolve('../src/services/earningsPageService');
require.cache[id] = { id, filename: id, loaded: true, exports: { readEarningsPageSnapshot: () => read() } } as NodeModule;
const { earningsLink } = require('../src/components/seo/EarningsLink');

(async () => {
  const base = { ...emptySnapshot(now), calendarOk: true, recordsOk: true, packAt: '2026-12-25T21:00:00Z', records: { JPM: [record()] } };
  read = async () => base;
  assert.ok(indexableTickers(base as never, now).includes('JPM'));
  const show = async (t: string, l: string) => { const n = await earningsLink(t, l, now); return n ? renderToStaticMarkup(n) : null; };
  for (const [l, text] of [['en', 'JPMorgan Chase (JPM) earnings date and past reactions'], ['ko', 'JP모간체이스(JPM) 실적 발표일과 발표 뒤 주가'], ['ja', 'JPモルガン・チェース(JPM)の決算発表日と発表後の株価']]) {
    const h = await show('JPM', l);
    assert.ok(h?.includes(`href="/${l}/earnings/JPM"`), `${l} ${h}`);
    assert.ok(h!.includes(text), h!);
  }
  assert.equal(await show('SPY', 'en'), null);   // 실적 화면이 없는 ETF
  assert.equal(await show('KO', 'en'), null);    // 자료가 없어 색인하지 않는 종목
  read = async () => { throw Error('offline'); };
  assert.equal(await show('JPM', 'en'), null);
  read = () => new Promise(() => {});
  const t0 = Date.now();
  assert.equal(await show('JPM', 'en'), null);
  assert.ok(Date.now() - t0 < 2000);
  console.log('실적 링크 통과');
})().catch((e) => { console.error(e); process.exit(1); });
