/** 종목 카드의 기사는 그 회사 기사여야 한다. 네트워크 접근 없음. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isAboutCompany } from '../src/app/api/undercurrent/aboutCompany';

test('제목·요약에 그 회사가 나오는 기사만 그 종목 카드가 된다', () => {
  const about = (ticker: string, title: string, description = '') => isAboutCompany({ title, description }, ticker);
  assert.equal(about('MSTR', 'Bitmine stops adding Ethereum', 'The largest Ethereum treasury company reached its target.'), false);
  assert.equal(about('MSTR', "Bitmine's New Ethereum Strategy"), false, '«Strategy» 는 일반 낱말이기도 하다');
  assert.equal(about('MSTR', 'Strategy Buys More Bitcoin'), true);
  assert.equal(about('MSTR', 'Should you own bitcoin funds?', 'Michael Saylor of MicroStrategy says…'), true);
  assert.equal(about('MU', 'Two AI Stocks to Own', "Amazon's AWS revenue rose."), false);
  assert.equal(about('MU', 'Two AI Stocks to Own', 'Micron and Amazon lead the list.'), true);
  assert.equal(about('TGT', 'Analyst Raises Price Target on Nvidia'), false);
  assert.equal(about('TGT', 'Target Cuts Prices'), true);
  assert.equal(about('GM', 'GM recalls trucks'), true);
  assert.equal(about('SPY', 'Why the S&P 500 Slipped'), true);
  assert.equal(about('ZZZZ', 'No name known for this ticker'), true, '이름을 모르면 원천의 종목 표시를 그대로 쓴다');
});
