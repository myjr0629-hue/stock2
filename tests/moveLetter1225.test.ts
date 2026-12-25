import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMoveFacts, isLetterRecap, type MoveArticle } from '../src/lib/ai/watchlistMove';

const y = (title: string, over: Partial<MoveArticle> = {}): MoveArticle =>
    ({ title, source: 'Yahoo Finance', host: 'finance.yahoo.com', via: 'rss', publishedAt: '2026-12-24T16:13:24.000Z', ...over });

test('fund-letter write-ups on Yahoo are recognised by form', () => {
    for (const t of [
        'Meta Platforms (META) Shares Soared Following Launch of Consumer AI Agent Muse',
        'Investor Sentiment Lifted Meta Platforms (META) Shares Following Rapid Adoption of Muse AI Agent',
        'Underweight Position in Nvidia Corp. (NVDA) Detracted as Shares Surged on AI Chip Demand',
        'Profit-Taking and Elevated Expectations Weighed on KLA Corp. (KLAC)',
        'KLA Corporation (KLAC) Fell Despite Reporting Strong Results',
        'ServiceNow (NOW) Outperformed as AI Contract Value Crosses $1 Billion Threshold',
    ]) assert.equal(isLetterRecap(y(t)), true, t);
});

test('same-day coverage and other publishers stay', () => {
    for (const t of [
        'Nvidia Stock Climbs as Chipmaker Scores Crucial Court Victory',
        'Moderna (MRNA) Gets FDA Priority Review For Personalized Melanoma Vaccine',
        'Why Did NIKE (NKE) Shares Climb After Its Latest Update?',
        'Why Micron (MU) Shares Dropped Today',
        'Tesla (TSLA) Fell 4.2% After Its Delivery Report',
        'Why Boeing (BA) Stock Jumped on Thursday',
    ]) assert.equal(isLetterRecap(y(t)), false, t);
    assert.equal(isLetterRecap(y('Meta Platforms (META) Shares Soared Following Launch of Muse', { source: 'Reuters', host: 'reuters.com' })), false);
});

test('a letter write-up never reaches the candidates', () => {
    const at = Date.parse('2026-12-24T23:00:00Z');
    const f = { ticker: 'META', date: '2026-12-24', session: 'closed', change: 0.91, until: at + 9e5, causes: [] } as any;
    const kept = 'Meta Stock Rises as Judge Dismisses Lawsuit';
    const got = buildMoveFacts(f, at, [y('Meta Platforms (META) Shares Soared Following Launch of Consumer AI Agent Muse'), y(kept)]).articles.map(a => a.title);
    assert.deepEqual(got, [kept]);
});
