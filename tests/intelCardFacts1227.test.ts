import assert from 'node:assert/strict';
import { pickLeadStock } from '../src/components/intel/sectorCardFacts';

// ① 주도 종목 — 오른 섹터에서 내린 종목이 뽑히지 않는다
const row = (ticker: string, changePct: number | null, alphaScore: number | null = null) => ({ ticker, changePct, alphaScore });
const physical = [row('SERV', 6.13), row('SYM', 1.34), row('RKLB', -1.66), row('TER', -2.67)];
assert.equal(pickLeadStock(physical, 0.27)?.ticker, 'SERV');
assert.equal(pickLeadStock([row('SERV', 6.13, 25), row('SYM', 1.34, 35), row('TER', -2.67, 44)], 1.6)?.ticker, 'SYM');   // 점수가 있어도 하락 종목은 제외
assert.equal(pickLeadStock([row('LUNR', -0.3), row('ASTS', -2.56), row('AXON', 3.92)], -0.4)?.ticker, 'ASTS');         // 내린 섹터는 가장 많이 내린 종목
assert.equal(pickLeadStock([], 1), null);
assert.equal(pickLeadStock([row('A', null), row('B', null)], null)?.ticker, 'A');

// ② 정규장 형태: 점수 1위가 섹터와 같은 방향이면 예전 기준과 결과가 같다
const legacy = (q: ReturnType<typeof row>[]) => [...q].sort((a, b) => ((b.alphaScore || 0) - (a.alphaScore || 0)) || (Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0)))[0];
const live = [row('NVDA', 1.2, 71), row('MSFT', 0.4, 66), row('TSLA', -2.1, 48), row('AAPL', 0.8, 71)];
assert.equal(pickLeadStock(live, 0.6), legacy(live));
assert.equal(pickLeadStock(live, null), legacy(live));
console.log('intelCardFacts1227 ok');
