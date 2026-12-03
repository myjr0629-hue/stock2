/** 12/4 장마감 문장 검사 — 한·일 영어 낱말 · «엇갈림» 부호 대조. 실행: ts-node(--transpile-only) tests/closeWording1204.test.ts */
import assert from 'node:assert/strict';
import { closingWordingProblems, closingReportProblems } from '../src/lib/ai/closingReport';

const ev = (sp: number, nq: number, dj?: number) => ({ regularClose: { spx: { changePct: sp }, nasdaq: { changePct: nq }, dow: dj == null ? undefined : { changePct: dj } } });
const brief = (verdict: Record<string, string>, extra: Record<string, any> = {}, e = ev(0.06, 0.34, -0.2)) => ({ structured: { closingNarrative: { version: 1, verdict, ...extra } }, reportEvidence: e });

// 12/3 운영본 그대로 → 세 가지 탈락
const bad = brief({
    ko: '2026-12-03 정규장 마감 기준 S&P 500은 +0.06%, NASDAQ Composite는 +0.34%로 마감해 두 지수가 엇갈렸고, 다우는 -0.20%였습니다.',
    en: 'At the 2026-12-03 regular-session cash close, the S&P 500 finished +0.06% and the NASDAQ Composite +0.34%, a split result with the Dow at -0.20%.',
    ja: '2026-12-03の通常取引終値では、S&P 500が+0.06%、NASDAQ総合が+0.34%となり、two指数は割れました。ダウは-0.20%でした。',
});
assert.deepEqual(closingWordingProblems(bad).sort(), ['narrative:verdict:ja:split-mismatch', 'narrative:verdict:ja:stray-english', 'narrative:verdict:ko:split-mismatch'].sort());

// 고친 글 → 통과(다우만 반대면 다우를 따로 말하는 «엇갈림»은 허용)
const good = brief({
    ko: '2026-12-03 정규장 마감 기준 S&P 500은 +0.06%, NASDAQ Composite는 +0.34%로 함께 올랐고, 다우는 -0.20%로 엇갈렸습니다.',
    en: 'At the 2026-12-03 regular-session cash close, the S&P 500 finished +0.06% and the NASDAQ Composite +0.34%, while the Dow slipped -0.20%.',
    ja: '2026-12-03の通常取引終値では、S&P 500が+0.06%、NASDAQ総合が+0.34%と共に上昇し、ダウは-0.20%と明暗が分かれました。',
});
assert.deepEqual(closingWordingProblems(good), []);

// 세 지수 모두 같은 방향인데 엇갈림 → 탈락(언어 무관)
assert.ok(closingWordingProblems(brief({ ko: 'S&P 500은 +0.5%, NASDAQ Composite는 +0.8%로 엇갈린 흐름', en: 'mixed close', ja: 'まちまち' }, {}, ev(0.5, 0.8, 0.3))).includes('narrative:verdict:en:split-mismatch'));
// 실제로 엇갈린 날(S&P 위·NASDAQ 아래)은 허용
assert.deepEqual(closingWordingProblems(brief({ ko: 'S&P 500은 +0.2%, NASDAQ Composite는 -0.3%로 두 지수가 엇갈렸다', en: 'a split close', ja: '両指数は割れた' }, {}, ev(0.2, -0.3, 0.1))), []);

// 영어 낱말 오탐 금지: 따옴표 안 기사 제목·괄호 출처·숫자 뒤 단위·대문자 고유명
const okWords = brief({ ko: 'x', en: 'x', ja: 'x' }, {
    why: {
        ko: "보도 'AMD and Intel stocks are rising today' (Invezz, 2026-12-03 12:43 ET)가 있었고 10년물은 +13bp, Bloomberg Markets and Finance 가 보도",
        ja: "「Why AMD stocks are rising」(Invezz)が報じられ、米10年債は+13bp、The Wall Street Journal が報道",
    },
});
assert.deepEqual(closingWordingProblems(okWords), []);
// 본문에 섞인 영어 낱말은 탈락
assert.ok(closingWordingProblems(brief({ ko: 'x', en: 'x', ja: 'x' }, { whatHappened: { ko: '반도체가 strong 했고', ja: '半導体はbothで上昇' } })).includes('narrative:whatHappened:ja:stray-english'));

// 서빙 재검사(closingReportProblems)에는 들어가지 않는다 — 저장본 소급 탈락 없음
assert.ok(!closingReportProblems({ ...bad, date: '2026-12-03' }).some(r => /stray-english|split-mismatch/.test(r)));
console.log('closeWording1204 ok');
