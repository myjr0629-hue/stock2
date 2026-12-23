import assert from 'node:assert/strict';

// 고지 변경 직전 main. 병합 뒤에도 같은 HTML에 대해 허용한 차이를 검증한다.
export const beforeGateTrialNotice = '5b57c740c';

export const gateNotices = {
  ko: {
    paid: 'SIGNUM 앱은 PRO 구독 또는 쿠폰 코드로 이용할 수 있습니다.',
    trial: 'SIGNUM 앱은 PRO 구독(무료 체험 포함) 또는 쿠폰 코드로 이용할 수 있습니다.',
  },
  en: {
    paid: 'SIGNUM requires a PRO subscription or a coupon code to use.',
    trial: 'SIGNUM requires a PRO subscription (free trial included) or a coupon code to use.',
  },
  ja: {
    paid: 'SIGNUMアプリはPRO定期購読またはクーポンコードでご利用いただけます。',
    trial: 'SIGNUMアプリはPRO定期購読（無料体験を含む）またはクーポンコードでご利用いただけます。',
  },
};

function noticeParagraph(html: string) {
  const notices = [...html.matchAll(/(<p\b[^>]*\sdata-hard-gate-notice(?:="[^"]*")?[^>]*>)([^<]*)<\/p>/g)];
  assert.equal(notices.length, 1, '하단 관문 고지는 한 곳');
  return notices[0];
}

export function assertGateNotice(html: string, expected: string) {
  assert.equal(noticeParagraph(html)[2], expected);
}

// 12/17 결제 버튼 위 신뢰 한 줄은 기준 화면(main)에 없다 — 비교 전에 뺀다.
export const stripTrustLine = (html: string) => html.replace(/<p(?: class="[^"]*")? lang="(?:ko|en|ja)" data-trust-line="">[^<]*<\/p>/, '');

// 과거 HTML에서 승인된 둘째 혜택 문구만 교체하고 나머지는 그대로 비교한다.
export const withTrialCopy = (baseline: string) => baseline
  .replace('대가 투자 기준별 종목 순위 4~10위는 PRO 전용', '종목별 AI 분석과 기관 보유 상세까지 모두 열림')
  .replace('Investor Lenses ranks 4–10: PRO only', 'Full AI analysis and institutional holdings')
  .replace('巨匠の基準別ランキング4〜10位はPRO限定', '銘柄別AI分析と機関保有の詳細まで');

export function assertGateHtml(actual: string, baseline: string, previousNotice: string, expectedNotice: string) {
  actual = stripTrustLine(actual);
  baseline = withTrialCopy(baseline);
  const [paragraph, opening, originalText] = noticeParagraph(baseline);
  assert.equal(originalText, previousNotice);
  assertGateNotice(actual, expectedNotice);
  assert.equal(actual, baseline.replace(paragraph, opening + expectedNotice + '</p>'));
}
