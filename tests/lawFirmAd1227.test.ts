/** 로펌 소송 모집 광고 판정 — 12/27 실제 보도 제목. 진짜 소송·시한 뉴스는 남아야 한다 */
import assert from 'node:assert/strict';
import { isLawFirmAd, isLawFirmAdItem } from '@/services/guardian/lawFirmAd';
import { isSpam } from '@/app/api/undercurrent/shared';

const ADS = [
    'ROSEN, GLOBAL INVESTOR COUNSEL, Encourages The Boeing Company Investors to Secure Counsel Before Important Deadline in Securities Class Action Lawsuit - BA',
    'CBRS SHAREHOLDER ACTION REMINDER: Faruqi & Faruqi, LLP Reminds Cerebras Systems (CBRS) Investors of Securities Class Action Lawsuit Deadline on February 22, 2027',
    'Kaplan Fox Encourages Investors of Stryker Corporation (NYSE: SYK) Who Suffered Losses to Contact the Firm Before February 22, 2027',
    'TCOM Investors Have Opportunity to Lead Trip.com Group Limited Securities Fraud Lawsuit',
    'The Boeing Company (NYSE: BA) Investors: Class Action - GlobeNewswire',
    'Investor Notice: Robbins LLP Informs Investors of the Cerebras Systems Inc. Class Action - Business Wire',
];
ADS.push('INTC UPCOMING DEADLINE: Faruqi & Faruqi, LLP Reminds Intel (INTC) Investors of Securities Class Action Lawsuit Deadline on January 12, 2027');
const REAL = [
    'Opinion: Micron Is 2026’s Most Beaten-Down Top-Quality High-Growth Name, Investor Says. The $1,600 Math Only Needs Earnings to Hold',
    "Robinhood's Retail Investors Have Picked Their Favorite Stock for 2027: It's Historically Cheap, but Comes With an Enormous Catch",
    'Roblox Stock Falls on FTC Lawsuit. Why Growth Is at Risk.',
    'Class Action Lawsuit Could Be A Big Test For ServiceNow Stock (NOW)',
    'US, Canada Trade Negotiators Meet After Trump Sets New Tariff Deadline',
    'Walmart Stock Falls For Fifth Session As $2.9 Billion Tariff Refund Lawsuit Raises Investor Concerns',
    'U.S. Senate inches forward on govt. funding as shutdown deadline looms',
    'Elon Musk settles SEC lawsuit over Twitter disclosures, $1.5 million fine imposed',
    'Caterpillar faces investor lawsuit alleging it overstated lasting AI demand',
    'Investors sue Australian data centre developer NextDC over 42% share price crash',
    'SEC Charges Broad Street Capital Markets in $68 Million Fraud Scheme',
];
for (const t of ADS) assert.equal(isLawFirmAd({ title: t }), true, t);
for (const t of REAL) assert.equal(isLawFirmAd({ title: t }), false, t);
// 옛 목록만 쓰면 진짜 뉴스가 지워진다 — 두 단계로 나눈 이유
assert.ok(REAL.filter(t => isSpam({ title: t } as Parameters<typeof isSpam>[0])).length >= 6);
// 저장본: 원문이 없는 보관본은 AI 영어 요약으로
assert.equal(isLawFirmAdItem({ headline: '', summaryEN: 'Lennar investors are urged to secure counsel before the deadline in a securities class action.' }), true);
assert.equal(isLawFirmAdItem({ headline: "Boeing investors get reminder", original: { headline: ADS[0], body: '' }, summaryEN: 'x' }), true);
assert.equal(isLawFirmAdItem({ headline: '', summaryEN: 'Walmart fell for a fifth session as a tariff refund lawsuit raised concerns.' }), false);
// 배선 — 수집·저장본 출구·보관본
import fs from 'node:fs';
const digest = fs.readFileSync('src/app/api/guardian/news-digest/route.ts', 'utf8');
assert.match(digest, /items: existingDigest\.items\.filter\(it => !isLawFirmAdItem\(it\)\)/);
assert.match(digest, /\.filter\(a => !isLawFirmAd\(\{ title: a\.title, body: a\.description \}\)\)/);
assert.equal((fs.readFileSync('src/app/api/guardian/news-archive/route.ts', 'utf8').match(/!isLawFirmAdItem\(it\)/g) || []).length, 2);
assert.match(fs.readFileSync('src/app/api/live/ticker-news/route.ts', 'utf8'), /const usable = [^\n]*!isLawFirmAd\(\{ title \}\)/);
console.log('lawFirmAd1227: 통과');
