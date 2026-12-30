import assert from 'node:assert/strict';
import { freshWhyWide, pickWhyWide } from '../src/lib/ai/whyWide';
const row = (ticker: string, changePercent: number, value: number, price = 50) => ({ ticker, changePercent, value, price });
assert.deepEqual(pickWhyWide([
  row('FTNT', 5.2, 9e8), row('OKTA', -6, 12e8), row('SPY', -4, 3e10), row('DFLI', 213, 5.7e8, 6), row('CYCU', 32, 2.4e8, 2),
  row('LGHL', 30, 1e5), row('CSCO', 2.1, 3e9), row('NVDA', -3.5, 2e10),
], new Set(['NVDA'])), ['OKTA', 'FTNT']);
const now = Date.parse('2026-12-31T18:00:00Z');
assert.deepEqual(freshWhyWide({ ts: now - 60_000, tickers: ['OKTA', 3] }, now), ['OKTA']);
assert.deepEqual(freshWhyWide({ ts: now - 31 * 60_000, tickers: ['OKTA'] }, now), []);
for (const bad of [null, {}, { ts: now }, { ts: now, tickers: 'OKTA' }]) assert.deepEqual(freshWhyWide(bad, now), []);
console.log('장중 넓힌 왜 대상 통과');
