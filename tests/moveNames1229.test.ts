import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVE_NAMES } from '../src/lib/news/moveNames';
import { cleanCompanyName, isAboutTicker, newsNamesFor } from '../src/lib/news/company';
import { companyNameEntries, tickerName } from '../src/lib/app/tickerNames';
import { MOVE_TICKERS } from '../src/lib/ai/moveEvidence';
import { isCompanyTitle, isMoveEtf } from '../src/lib/ai/watchlistMove';

test('이유를 찾는 종목은 모두 뉴스 검색어와 제목 이름을 갖는다', () => {
  for (const t of MOVE_TICKERS) if (!isMoveEtf(t)) assert.ok(newsNamesFor(t).query && newsNamesFor(t).titleNames.length, t);
  for (const [t, names] of MOVE_NAMES) {
    assert.match(t, /^[A-Z]{1,5}(\.B)?$/); assert.ok(names.length && names.every(n => n.trim() === n && n), t);
    assert.equal(tickerName(t, 'en'), '', t + ' 는 앱 이름표와 겹친다');
  }
});
test('회사 이름만 쓴 제목을 찾고, 일반 단어·다른 회사는 거른다', () => {
  for (const [t, title] of [['ANT', 'Anthropic Shares Fall 4.2% in First Nasdaq-100 Session'], ['CBRS', 'Cerebras Systems stock drops as OpenAI misses growth targets'],
    ['GM', 'General Motors Rises on Tariff Relief'], ['IBM', 'IBM Stock Falls'], ['SPCX', 'Why SpaceX Stock Is Down Today'],
    ['RBRK', 'Rubrik Shares Jump 10%'], ['USAR', 'USA Rare Earth Stock Falls'], ['BB', 'BlackBerry Soars 12%']]) assert.ok(isCompanyTitle(t, title), title);
  for (const [t, title] of [['SHEL', 'Shell Companies Face New Rules'], ['CRML', 'Critical Metals Stocks Rally'], ['UUUU', 'Cheap Energy Fuels Stock Rally'], ['BALL', 'Stocks Play Ball as Yields Fall'], ['PGR', 'Progressive Lawmakers Slam Banks'], ['WAT', 'Choppy Waters for Stocks'],
    ['DOW', 'Dow Falls 300 Points'], ['FOX', 'Fox News Hosts Discuss Stocks'], ['GAP', 'Gap Between Stocks and Bonds Widens'], ['NDAQ', 'Nasdaq Slides 2%'], ['SO', 'Southern California Edison Falls']]) assert.ok(!isCompanyTitle(t, title), title);
});
test('앱 이름표·AI 문장 검사와 공급사 이름 경로는 그대로다', () => {
  assert.ok(!companyNameEntries().some(c => c.ticker === 'ANT'));
  assert.deepEqual(newsNamesFor('RGTI', 'Rigetti Computing Inc'), { query: '"Rigetti Computing"', titleNames: ['Rigetti Computing', 'Rigetti'] });
  assert.equal(cleanCompanyName('Anthropic, PBC'), 'Anthropic');
  assert.deepEqual(newsNamesFor('ZZZZ'), { query: null, titleNames: [] });
  assert.ok(isAboutTicker('Anthropic Stock: Key Dates', 'ANT', newsNamesFor('ANT', 'Anthropic, PBC').titleNames));
});
