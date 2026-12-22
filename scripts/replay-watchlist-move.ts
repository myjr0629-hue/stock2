// Offline only. Original citation numbers refer to the prototype's order,
// not to the filtered and re-ranked production input.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { buildMoveFacts, inWindow, type MoveArticle, type MoveFacts } from '../src/lib/ai/watchlistMove';
import { checkMove } from '../src/lib/ai/watchlistMoveGuard';
import { buildWhyFacts } from '../src/lib/ai/watchlistWhy';
import { etWallTimeToMs } from '../src/lib/marketSession';
import { sessionCloseMinutes } from '../src/lib/marketCalendar';

const read = (name: string) => readFileSync('out/v2/' + name, 'utf8');
const samples: MoveFacts[] = readFileSync('tests/fixtures/my-why-1222.jsonl','utf8').trim().split('\n').map(s => JSON.parse(s));
const label: Record<string, string> = {
    small: '0.7% 미만', 'no-title': '회사 제목 없음', 'writer-none': '시제품 없음', time: '발행 시각', number: '첫 제목에 숫자 없음',
    publisher: '매체 근거 부족', 'mixed-parties': '당사자 혼합', 'unrelated-citation': '인용 간 사건 단서 불일치', 'subject-direction': '주어·방향', earnings: '실적 시각 미확인', magnitude: '5% 미만 과장',
    'language-policy': '금지 표현', style: '길이·문체', evidence: '근거 번호', excluded: '입력 제외', pass: '결정 검사 통과',
};
console.log('| 세션 | 종목 | 등락률 | 원본 근거 | 결정 검사 |');
console.log('|---|---|---:|---|---|');
for (const date of ['2026-12-18','2026-12-21']) {
    const day = date.slice(5).replace('-', '');
    const news = JSON.parse(read('news-' + day + '.json'));
    const writers = JSON.parse(read('r2-' + day + '.json'));
    const source = read('IN2-' + day + '.md');
    const at = etWallTimeToMs(date, sessionCloseMinutes(date) + 1);
    const row = (changePct: number) => ({ price: 100, changePct, session: 'closed' });
    const counts: Record<string, number> = {};
    let eligible = 0;
    for (const { ticker, change, market, sector } of samples.filter(s => s.date === date)) {
        const f = buildWhyFacts(ticker, row(change), null, [], null, sector?.symbol ?? null, {
            SPY: row(market!), ...(sector ? { [sector.symbol]: row(sector.change) } : {}),
        }, at)!;
        assert(f && f.date === date);
        const articles: MoveArticle[] = news[ticker].map((h: { title: string; at: string; source: string }) =>
            ({ title: h.title, publishedAt: h.at, source: h.source, via: 'rss' }));
        const facts = buildMoveFacts(f, at, articles);
        const output = writers.find((w: { t: string }) => w.t === ticker);
        assert.equal(!!output, Math.abs(change) >= 0.7);
        let reason = 'small';
        if (output) {
            const { t, evidence, ...line } = output;
            const block = source.split('## ' + t + ' ')[1].split('\n## ')[0];
            const cited = evidence.map((i: number) => {
                const a = articles[i - 1];
                assert(a && block.includes(i + '. [' + a.source + '] ' + a.title), t + ' #' + i);
                return a;
            });
            if (facts.articles.length) eligible++;
            const ids = cited.map((a: MoveArticle) => facts.articles.indexOf(a) + 1);
            const check = checkMove(JSON.stringify({ ...line, evidence: ids }), facts);
            reason = cited.some((a: MoveArticle) => !inWindow(a, facts)) ? 'time' :
                !facts.articles.length ? 'no-title' : ids.includes(0) ? 'excluded' : check.ok ? 'pass' : check.reason;
        }
        counts[reason] = (counts[reason] || 0) + 1;
        console.log('| ' + [day, ticker, change + '%', output?.evidence.join(', ') || '–', label[reason] ?? reason].join(' | ') + ' |');
    }
    assert.equal(Object.values(counts).reduce((s,n) => s+n, 0), 40);
    console.error(day, { eligible, counts });
}
