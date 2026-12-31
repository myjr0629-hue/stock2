/**
 * 기존 용도는 검증된 직접 모델 순서를 유지한다. Bedrock이 주 경로였던 용도는 Anthropic → OpenAI로 대체한다.
 * 명시적인 Redis bedrock:off=0 에서만 일반 호출의 Bedrock 5.5·legacy 비상 경로가 열리며, 신선도 증가분은 계속 건너뛴다.
 */
import { bedrockFallbackAllowed } from './bedrockPolicy';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { signV4 } from '@/lib/ai/awsSigV4';
import {
    cacheAnalysisPrefix, classifyHttpFailure, normalizeJsonText, parseMessageResponse, shapeH55Body,
    type Effort, type FailKind, type ParsedMessage,
} from '@/lib/ai/llmRequest';
import { costOf, type PriceModel, type TokenUsage } from '@/lib/ai/llmPricing';
import { ALERT_FRACTIONS, currentCycle, cycleSpentUsd, describeCycle, spendTier, tierStopUsd, _resetCreditCycleForTest, type CreditCycle, type SpendTier } from '@/lib/ai/creditCycle';
import { alertOnce, creditAlertKey, inBackground, snsOpsAlert, _resetCreditAlertForTest, type AlertSender } from '@/lib/ai/creditAlert';
import { upstashStore, type LlmStore } from '@/lib/ai/llmStore';
import { financeTermsRule } from '@/lib/ai/commonTerms';
import { FreshTierSkipped, freshTierAllowsSonnet, inFreshTier } from '@/lib/ai/freshTier';
import { depthDirectiveFor } from '@/lib/ai/depthDirective';
import {
    defaultCallOpenAI, oaCost, oaMonthId, oaMonthlyCapUsd, oaPacedAllowanceUsd, openaiKeyFromEnv, OaCallError, OA_KEYS,
    type OaCall, type OaEffort, type OaParsed,
} from '@/lib/ai/openaiTier';

// ─────────────────────────────────────────────────────────────────────────────
// 1) 용도(label) 목록 · 허용 목록
// ─────────────────────────────────────────────────────────────────────────────

/**
 * callBedrock 의 label → 사다리 용도. label 은 호출 지점마다 제각각이라(`Guardian/TACTICAL_ko`, `Translate/…`) 한 곳에서 묶는다.
 * 마케팅은 종목·채널과 무관한 고정 용도로 원장에 기록한다.
 */
export function purposeOfLabel(label: string): string {
    const l = String(label || '');
    if (/^FlowAI/.test(l)) return 'FlowAI';
    if (/^DeepAnalysis/.test(l)) return 'DeepAnalysis';
    if (/^Translate\//.test(l)) return 'GuardianTranslate';
    if (/^Guardian\//.test(l)) return 'Guardian';
    if (/^NewsDigest/.test(l)) return 'NewsDigest';
    if (/^SectorHeadlines/.test(l)) return 'SectorHeadlines';
    if (/^CrossSectorBrief/.test(l)) return 'CrossSector';
    if (/^IntelAI/.test(l)) return 'IntelAnalysis';
    if (/^Snapshot\/News/.test(l)) return 'IntelSnapshot';
    for (const prefix of ['ContentCenter', 'Reddit', 'ContentEngine', 'MktV2-Event', 'MktV2-Spotlight']) {
        if (l.startsWith(prefix + '-')) return prefix;
    }
    return l;
}

export interface LadderConfig {
    creditOnly?: boolean;
    /** 사고 강도 — 기본 low (지연·토큰 억제) */
    effort?: Effort;
    thinking?: 'disabled' | 'adaptive';
    /** ① 한 번의 시간 제한(ms). 기본 30초 */
    timeoutMs?: number;
    /**
     * ① 가 «JSON 깨짐·잘림·가드 실패»로 끝나면 같은 ① 을 이 횟수만큼 다시 부른다(기본 0) — 시간 초과·429·거절·키 문제는 다시 부르지 않는다.
     * 직전 시도가 걸린 시간의 1.2배가 라우트 남은 시간 안에 들어올 때만. 현행(③)이 어차피 라우트 한도 안에 못 끝나는 용도(크로스섹터: 현행 호출 하나가 50초+)에서
     * 현행으로 넘기는 것보다 크레딧으로 한 번 더 부르는 편이 낫다.
     */
    retries?: number;
    /**
     * 해석의 깊이 지시문(lib/ai/depthDirective)을 ①②의 system 끝에 덧붙인다 — ③ 현행은 예전 프롬프트 그대로(최악이 현재 상태).
     * 'sonnet-only' = Sonnet 단에만 붙이고 Haiku 5.5 단(이어받기)은 예전 프롬프트 — Haiku 단독 깊이 변형은 통계적으로 유의하지 않아(딥 분석 +7.6, CI [-0.3, 15.4]) 근거가 있는 곳에만 쓴다.
     * 재배포 없이 끄기: `POST /api/admin/ai-ladder {"action":"depth-off","purposes":["UC"]|["*"]}`. 근거: HAIKU55-AB-2026-10-10.md «14절».
     */
    depth?: boolean | 'sonnet-only';
    /** depth 를 이 문자열이 system 에 들어 있는 호출에만 붙인다(같은 용도 라벨을 쓰는 다른 프롬프트에 지시문이 새지 않게 — UC 매크로·교정 호출) */
    depthWhen?: string;
    /**
     * 첫 단을 Sonnet 5.5 로 — 실패·시간 초과·거절·가드 불통과·일일 상한이면 Haiku 5.5(같은 깊이 지시문) → ②③ 로 이어진다.
     * 신선도 «증가분»(freshTier)에는 쓰지 않는다. 끄기: `{"action":"sonnet-off","on":true}`.
     * 단가 입력 $2 · 출력 $10 /백만(Haiku 5.5 의 20배) — 그래서 일일 크레딧 상한(dailyCapUsd, UTC 날짜 기준)을 둔다.
     */
    sonnet?: { timeoutMs: number; effort?: Effort; thinking?: 'disabled' | 'adaptive'; dailyCapUsd: number; /** 예열 몫(UTC 날짜별 $) — 있으면 예열(withFreshTier sonnet)은 이 몫으로, 사용자 상한(dailyCapUsd)은 예열 지출을 빼고 센다. 스위치 llm:warmsep:off */ warmDailyCapUsd?: number };
    /**
     * [2026-11-07] OpenAI 단(lib/ai/openaiTier) — ① Haiku 5.5 가 실패·정지선·서킷·가드 불통과로 끝나면 Bedrock 으로 내려가기 전에 이 모델로.
     * 같은 프롬프트·같은 출구 가드. 증가분(withFreshTier) 문맥에서도 시도한다(AWS 가 아니라 선불 크레딧). 끄기: Redis llm:oa:off.
     * primary:true = ① 보다 먼저(크레딧 늘리기용 비필수 대량 생성) — 실패하면 ① 부터 예전 순서로.
     * primaryWhen(2026-11-10) = 이 문자열이 userPrompt 에 있을 때만 primary(같은 용도 안의 한 출력만 먼저 — 예: Guardian 중 Tactical). 없으면 primary 대로.
     *   primaryModel·primaryTimeoutMs = 그 출력(primaryWhen 일치)에만 쓰는 모델·시간 상한 — 같은 용도의 다른 출력은 model·timeoutMs 그대로(관문 11100248 ②).
     */
    // extraCreditFirst(2026-12-31) = 증가분(예열)에서는 primary 를 쓰지 않는다. 예열은 기한 있는 크레딧을 쓰려고 도는데, OpenAI 가 먼저 받으면
    //   페이싱 조절기가 «덜 썼다»고 보고 단계를 계속 올린다. 크레딧 단이 안 되면 예전처럼 OpenAI 로 간다. 사용자 호출의 순서는 그대로.
    openai?: { model: string; effort?: OaEffort; timeoutMs: number; primary?: boolean; primaryWhen?: string; primaryModel?: string; primaryTimeoutMs?: number; extraCreditFirst?: boolean };
}

const defaultOpenai = { model: 'gpt-6-luna', timeoutMs: 20_000 };

const shortGeneration: LadderConfig = { thinking: 'disabled', timeoutMs: 12_000, openai: defaultOpenai };
// These may contain portfolio data or unpublished drafts. Keep them outside prompt capture.
const adminPurposes: Record<string, LadderConfig> = {
    'ContentCenter': shortGeneration,
    'Reddit': shortGeneration,
    'trade-xray': shortGeneration,
    'SpaceX-Content-Gen': shortGeneration,
    'VideoInsights': shortGeneration,
    'mkt-generate': shortGeneration,
    'mkt-generate-repair': shortGeneration,
    'mkt-x-reply': shortGeneration,
    'MktV2-SpaceX-Translate': shortGeneration,
    'MktV2-Event': shortGeneration,
    'MktV2-Spotlight': shortGeneration,
    'ContentEngine': shortGeneration,
};

/** 용도별 시간·모델. 아래 날짜가 붙은 비교 결과는 당시의 운영 순서로 측정했다. */
export const LADDER_PURPOSES: Record<string, LadderConfig> = {
    FuturesShock: { creditOnly: true, thinking: 'disabled', timeoutMs: 25_000, openai: defaultOpenai },
    // ── 2026-10-10 품질 비교(운영 실입력 재생, HAIKU55-AB-2026-10-10.md)에서 가드 통과율이 현행 이상이었던 용도만 ──
    //   UC 카드(뉴스×자금 한 줄 읽기): 사고 끔 14/14 vs 현행 10/14 · p50 5.6s vs 12.1s · 호출당 $0.0010 vs $0.0090
    //   (적응형 사고 low 는 37/40 vs 33/40 으로 통과했지만 느리고 출력 토큰이 1.7배 — 사고를 끄면 숫자 밀도도 현행에 가깝다)
    //   ★10/11 «해석의 깊이»: 지시문 덧붙임(depth) — 피드·종목 카드의 «뉴스 대 돈» 한 줄 읽기에만(depthWhen: buildSystem 의 돈 신호 해설) · UC 매크로·교정 호출엔 안 붙는다.
    //   36호출(종목 10 × 3언어 + 피드) 짝 비교: 깊이 종합 24.7 → 30.1 (+5.0, 95% CI [1.7, 8.3], 25/36 표본에서 우세) · 가드 23/36 동률 · 칸 초과 5/666 · 길이 ×1.12 · 호출당 $0.0011 → $0.0012
    //   ★2026-11-07 OpenAI gpt-6-luna 를 «먼저»(primary — Anthropic 크레딧 아끼기, 매달 갱신되는 OpenAI 크레딧 사용). 운영 실입력 9건(3종목×ko·en·ja):
    //   가드 9/9 vs Haiku 9/9 · p50 1.9s vs 1.4s · 호출당 $0.00022 vs $0.00059. 못 넘으면 예전 순서(Haiku 5.5 → …). 근거 QUALITY.md(signum-work/2026-11-07/openai)
    UC: { effort: 'low', thinking: 'disabled', timeoutMs: 20_000, depth: true, depthWhen: 'HOW TO READ THE MONEY SIGNALS', openai: { model: 'gpt-6-luna', effort: 'none', timeoutMs: 12_000, primary: true, extraCreditFirst: true } },
    //   UC 번역 보정(enforceLanguage): 8/8 vs 8/8 · p50 1.5s vs 5.9s
    UCTranslate: { effort: 'low', timeoutMs: 12_000, openai: defaultOpenai },
    //   뉴스 다이제스트(5건×3개 언어): 운영 가드(newsDigestGate) 8/8 vs 8/8 · 사고 끔 p50 13s vs 26s.
    //   라우트 한도 60초: ① 26초 + 현행 나머지(45−26=19초). 사고를 켜면 p95 22초로 ① 시간 초과가 잦아 끈다.
    NewsDigest: { effort: 'low', thinking: 'disabled', timeoutMs: 26_000, openai: defaultOpenai },
    //   종목 뉴스 번역(커맨드 화면, 종목마다 새 헤드라인 ≤5건을 묶어 한 번): 대표 결정(10/10) «Nova Lite 는 그대로 쓰되 여유가 있으면 이쪽도 변경».
    //   정보 비교(실제 헤드라인 75건): Haiku 5.5 74/75 vs Nova Lite 70/75 · 뜻 오역(Quote→인용·법률사무소→«신뢰받는 투자자 자문»·1인칭 권유 직역)은 Nova 쪽.
    //   ① 14초(사고 끔) 안에 못 끝나거나 묶음의 40% 넘게 검사(checked)를 못 넘으면 곧바로 현행 Nova Lite(대체로 남겨 둠).
    TickerNews: { effort: 'low', thinking: 'disabled', timeoutMs: 14_000, openai: defaultOpenai },
    // ── 2026-10-10 저녁: 금요일(10/9 미국장) 실데이터로 라우트를 그대로 돌려 만든 표본(scripts/ai-sample-ab — 용도당 10건 이상, 한·일·영 칸 각각)에서
    //    가드 통과율이 현행 이상이었던 용도. 근거 표: HAIKU55-AB-2026-10-10.md «13절». 전부 사고 끔(응답 p50 6~8초) · ① 시간은 «현행이 이어받을 시간»을 남기도록 잡았다.
    //   섹터 헤드라인(10섹터×3언어 한 호출): 운영 가드 5.5 10/10 vs 현행 0/10(현행은 근거 없는 bp 환산 숫자) · p50 6.8s vs 10.2s
    SectorHeadlines: { effort: 'low', thinking: 'disabled', timeoutMs: 20_000, openai: defaultOpenai },
    //   모닝 브리핑: 10/10 vs 10/10(음차는 출구 복원) · p50 6.9s vs 10.7s · 호출당 $0.0014 vs $0.0098
    //   ★10/11 «해석의 깊이»: 지시문은 라우트가 직접 붙인다(EC2 워커도 같은 프롬프트) — 짝 비교 Haiku 5.5 +28.9 · Sonnet 4.6(EC2 경로) +8.8
    //   ★2026-10-25 v2(사실 계약 검사, TRACKER T7): 크레딧 1회 재시도 — 실모델 1회 통과율이 100% 가 아니라(3언어 숫자 일치·지표 주어) Bedrock 로 내려가기 전 한 번 더(생성 p50 5초)
    //   ★2026-11-07 OpenAI 단(① 실패 뒤): gpt-5.4-mini — 실입력 5회 가드 5/5 vs Haiku 3/5 · sol 2/5 · terra 2/5 · luna 3/5 · p50 3.0s · $0.0035. 근거 QUALITY.md(signum-work/2026-11-07/openai)
    MorningBriefing: { effort: 'low', thinking: 'disabled', timeoutMs: 25_000, depth: true, retries: 1, openai: { model: 'gpt-5.4-mini', effort: 'none', timeoutMs: 20_000 } },
    //   실적 브리핑(8종목×3언어 배치): 10/10 vs 10/10 · p50 13s 동률 · 호출당 $0.0015 vs $0.0108. 라우트 40초 중 ① 22초 + 현행 이어받기 18초
    EarningsBrief: { effort: 'low', thinking: 'disabled', timeoutMs: 22_000, openai: defaultOpenai },
    //   인텔 섹터 스냅샷(뉴스 인사이트): 규칙(회사명은 라틴 철자·한국어 칸에 가나 금지)을 넣고 30/30 vs 현행 10/10 · p50 7.5s vs 10.8s. 라우트 30초 중 ① 14초
    IntelSnapshot: { effort: 'low', thinking: 'disabled', timeoutMs: 14_000, openai: defaultOpenai },
    //   가디언 인사이트(한 호출이 ko·en·ja): 입력의 한국어 섹터명을 영어로(+출력에서 한국어/일본어 이름 복원) 12/12 vs 현행 11/12 · p50 7.2s vs 11.7s · 호출당 $0.0018 vs $0.014
    //   ★2026-11-07 OpenAI 단(① 실패 뒤): gpt-6-luna — Tactical 3개 언어·ko 단독 실입력 6회 가드 6/6 vs Haiku 4/6 · sol 5/6 · terra 4/6 · p50 2.2s · $0.0006. 근거 QUALITY.md(signum-work/2026-11-07/openai)
    //   ★2026-11-10 Tactical(3개 언어 한 호출)만 gpt-6.1-terra 먼저(primaryWhen) — 대표 «지표 설명은 있는데 왜? 스토리가 부족». 평일 장중 실입력(11/9 나스닥 +2.6%)·운영 생성 검사(gateText strict):
    //   현행 프롬프트 Haiku 9/9 · terra 9/9 · sol 9/9(p50 14s — 시간 초과 위험) · luna 5/9 / «왜» 스토리 프롬프트 terra 14/15 vs Haiku 6/15 · terra p50 8.4s · $0.004(캐시)~$0.018.
    //   급등일 «위험 회피 속 쏠림» 모순 Haiku 2/3 vs terra 0/3. 실패(시간 초과·정책 거절 400·가드)면 ① Haiku 5.5 → Bedrock 순서 그대로. 순환매·감마 글은 예전 순서(① 다음 OpenAI). 근거 RESULT.md(signum-work/2026-11-10/tactical-gpt)
    //   ★관문 11100248: 순환매·감마의 대체 단은 예전 luna·12s 그대로. Tactical terra 상한 13s(실측 p50 8.2s·최대 10.9s) — 시간 초과 뒤 Haiku(~5s)까지 TRI_RETRY_BUDGET 20s 안이라 교정 재생성 기회가 남는다.
    //   ★2026-12-23 상한 13s → 18s: 24시간 실측 성공 p50 11.8s·p95 13.0s 라 529회 중 334회(63%)가 상한에 걸려 버려지고 Haiku 를 또 불렀다(합 ~19s).
    Guardian: { effort: 'low', thinking: 'disabled', timeoutMs: 14_000, openai: { model: 'gpt-6-luna', effort: 'none', timeoutMs: 12_000, primary: true, primaryWhen: 'Write a SIGNUM Tactical Insight', primaryModel: 'gpt-6.1-terra', primaryTimeoutMs: 18_000 } },
    //   가디언 번역 대체(다른 언어의 정상 문구 → 이 언어, 18건: 3종 × 3대상언어 × 2방향): 18/18 vs 18/18 · p50 2.3s vs 3.5s · 호출당 $0.0003 vs $0.0027. ① 8초(p95 3.5초)
    GuardianTranslate: { effort: 'low', thinking: 'disabled', timeoutMs: 8_000, openai: defaultOpenai },
    //   크로스섹터 브리핑(8천 토큰 3개 언어 JSON): 5.5 9/10(언어 규칙 문장 포함) · p50 20s — 현행 Haiku 4.5 는 호출 하나가 54초(라우트 한도 60초 바로 아래)이고 두 번째 호출은 55초 시간 초과 3회로 실패했다.
    //   ① 30초: 5.5 p95 24~27초
    //   JSON 이 가끔 깨진다(구조 괄호 한 개 어긋남 — 25회 중 2회). 현행으로 넘기면 어차피 시간 초과라서 크레딧으로 한 번 더(retries 1)
    //   ★2026-10-24 장마감 리포트 v2(5단 서사×3언어, 출력 약 8천 토큰): ① 90초 — 라우트 한도 300초·모델 예산 240초 안에서 재시도 1회 + 현행 이어받기
    //   ★2026-10-24 3차 운영 실측: ① 첫 시도 탈락 사유는 매번 달랐다(ko 거절 패턴 오탐·영어 헤드라인 미번역) → 재시도 2회. 다음 시도는 «지금까지 쓴 시간 + 직전 시도×1.2 ≤ 240초»일 때만
    //   (사다리의 예산 검사) — 정상 시도는 20~50초라 세 번째도 예산 안. 현행(4.5)은 서빙 대상이 아니라 남은 시간이 모자라 실패해도 화면은 Lambda v3 로 간다.
    //   ★2026-11-06 등급 essential(lib/ai/creditCycle) — 11/5 대폭락 날 원장 상한(16:00Z)으로 리포트가 현행 생성·서빙 탈락. 이제 실제 잔액 − $0.2 까지 ① 을 쓴다.
    //   ★2026-11-07 OpenAI 단(① 재시도까지 실패·정지선 뒤 — 11/5 같은 날): gpt-6.1-sol(effort low — sol 은 none 불가) — 실입력 3회 가드 3/3 vs Haiku 3/3 ·
    //   terra 2/3 · luna 1/3(JSON) · mini 2/3(JSON) · p50 44s · $0.059. 서빙 허용 목록(crossBriefServe.V4_SERVE_PROVIDERS)에 oa 추가. 근거 QUALITY.md(signum-work/2026-11-07/openai)
    CrossSector: { effort: 'low', thinking: 'disabled', timeoutMs: 90_000, retries: 2, openai: { model: 'gpt-6.1-sol', effort: 'low', timeoutMs: 150_000 } },
    //   플로우 AI(전 종목 3개 언어 JSON): 신뢰 경로는 진짜 출구 게이트(gateFlowAnalysis, 자리표 값을 프롬프트에서 복원)로, 음차 복원 적용 후 2회 합산 23/28 vs 현행 19/28
    //   (현행 실패 = 4096 토큰 상한 잘림·JSON 깨짐·일본어 한글 혼입·종합점수 숫자 / 5.5 실패 = 종합점수 숫자 — ① 가 못 넘으면 현행이 이어받는다). 사고 끔이 낫다(적응형 18/28). p50 8.7s vs 16.3s · 호출당 $0.0015 vs $0.0164
    FlowAI: { effort: 'low', thinking: 'disabled', timeoutMs: 20_000, openai: defaultOpenai },
    //   딥 분석(종목별 3개 언어 JSON): 프롬프트 규칙(금융 공통어 원문 유지) + 파서 음차 복원 후, 진짜 출구 게이트(gateDeepAnalysis, 신뢰 경로) 2회 합산 25/28 vs 현행 22/28
    //   (공통 가드 12건: 11/12 vs 11/12) · p50 13.5s vs 32.7s · 호출당 $0.0024 vs $0.0270. 사고 끔 25/28 · 적응형 24/28 · 중간 9/12(7천 토큰까지 늘어 잘림) → 사고 끔. ① 24초(p95 17초)
    //   ★10/11 «해석의 깊이» (PRO): 첫 단 = Sonnet 5.5(적응형 사고 low) + 깊이 지시문 → 실패·시간 초과·가드 불통과·일일 상한이면 Haiku 5.5(깊이 지시문) → ②③.
    //   10종목 × 2회 짝 비교(금요일 실입력, 판정 2회): 깊이 종합 Haiku 현행 36.8 → Sonnet+깊이 60.1 (+23.0, CI [15.7, 31.2], 17/19) · Haiku+깊이 44.1 (+7.6 n.s. → Haiku 단에는 안 붙인다) · Sonnet 만 +2.1 n.s.
    //   숫자 불일치 런 1/20(현행도 1/20) · 호출당 $0.0025 → $0.054 · p50 14.2s → 23.9s. 일일 상한 $3.5(약 65건) — 넘으면 Haiku 5.5 가 예전 프롬프트로 이어받는다. Sonnet ① 32초(p95 26초) + Haiku 이어받기 23초 = 라우트 55초.
    DeepAnalysis: { effort: 'low', thinking: 'disabled', timeoutMs: 24_000, depth: 'sonnet-only', sonnet: { timeoutMs: 32_000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5, warmDailyCapUsd: 0.9 }, openai: defaultOpenai },
    //   «내 종목» AI 한 줄(2026-10-12 신설 — 예전 경로가 없는 새 용도): 종목당 3개 언어 한 호출(입력 ~1k·출력 ~0.2k 토큰). 늘 withFreshTier 로 불러
    //   ① 만 시도한다(AWS 로 넘기지 않음). 출구 가드(lib/ai/watchlistLine.checkLineOutput — 숫자 대조·금지어·자리표·언어·길이)를 못 넘으면 크레딧으로 한 번 더(retries 1).
    //   ★2026-11-07 OpenAI 단(① 재시도까지 실패 뒤 — 지금은 «건너뜀=옛 줄 유지», 7일 66%): gpt-6.1-terra — 실입력 6회 가드 6/6 vs Haiku 4/6 · luna 5/6 · mini 3/6 · p50 2.8s · $0.001. 근거 QUALITY.md(signum-work/2026-11-07/openai)
    WatchlistLine: { effort: 'low', thinking: 'disabled', timeoutMs: 12_000, retries: 1, openai: { model: 'gpt-6.1-terra', effort: 'none', timeoutMs: 8_000 } },
    //   «✦ AI 오늘 볼 것» 해설 한 줄(2026-10-13 신설): 항목 하나당 3개 언어 한 호출(입력 ~2.2k·출력 ~0.15k 토큰, 실측 p50 1.2초·$0.0003). 늘 withFreshTier 로 불러 ① 만 시도한다(AWS 로 넘기지 않음).
    //   출구 가드(lib/ai/todayPicksLine.checkPickWhy — 숫자 대조·금지어·방향·배수·길이)를 못 넘으면 크레딧으로 한 번 더(retries 1) — 그래도 못 넘으면 규칙 해설(저장 시 대체).
    //   ★2026-11-07 OpenAI 단(① 재시도까지 실패 뒤 — 오늘 볼 것·이상신호 푸시 글): gpt-6.1-terra — 실입력 6회 가드 6/6 vs Haiku 6/6 · luna 5/6 · p50 2.0s · $0.0005. 근거 QUALITY.md(signum-work/2026-11-07/openai)
    TodayPicks: { effort: 'low', thinking: 'disabled', timeoutMs: 12_000, retries: 1, openai: { model: 'gpt-6.1-terra', effort: 'none', timeoutMs: 8_000 } },
    //   «오늘 요약» 다음 주요 지표 설명 한 줄(2026-10-18): 지표당 한 번(48h 캐시), 비교 해석은 허용 ID만 선택(lib/ai/econInterpretations).
    TodaySummaryEcon: { effort: 'low', thinking: 'disabled', timeoutMs: 12_000, retries: 1, openai: defaultOpenai },
    //   인텔 종목 분석(종목 ≤3개 × 한·일·영 JSON 한 호출): 2026-10-12 aiq55 — 전환 전 24h 실측 legacy p50 25.1s(p95 56.3s)·가드 82%·호출당 $0.0189. 근거 표: IMPL-5-ai-quality.md.
    //   출구 가드 intelAnalysesGate(요청 종목 전부·언어 순도·거절·연도) · ① 28초(사고 끔) 안에 못 끝나면 현행이 남은 시간에 이어받는다.
    //   retries 1: 가끔 3종목 중 1종목만 돌려주고 끝낸다(10/12 시험 16묶음 중 2건 `guard:missing:2`) — 현행으로 넘기면 29초가 더 드는데, 크레딧으로 한 번 더 부르면 14초다(남은 시간이 모자라면 현행).
    IntelAnalysis: { effort: 'low', thinking: 'disabled', timeoutMs: 28_000, retries: 1, openai: defaultOpenai },
    'WIM': { thinking: 'disabled', timeoutMs: 25_000, openai: defaultOpenai },
    'Disclosures': { thinking: 'disabled', timeoutMs: 12_000, openai: defaultOpenai },
    'IntelAnalysisLegacy': { thinking: 'disabled', timeoutMs: 25_000, openai: defaultOpenai },
    ...adminPurposes,
};

export const TRACKED_PURPOSES: readonly string[] = Object.keys(LADDER_PURPOSES);

// ─────────────────────────────────────────────────────────────────────────────
// 2) 타입
// ─────────────────────────────────────────────────────────────────────────────

export type GateResult = boolean | string | { ok: boolean; reasons?: string[] } | null | undefined;

export interface LadderRequest {
    /** 관리자 비교 생성은 운영 상태를 읽고 모델만 호출한다. */
    dryRun?: boolean;
    /** 용도(label) */
    purpose: string;
    /** 모델이 받는 «완성된» system (날짜 앵커·금융 공통어 포함) */
    system: string;
    userPrompt: string;
    maxTokens: number;
    /** 호출 지점이 JSON 응답을 기대한다(예전 프리필 '{' 사용처) */
    jsonPrefill?: boolean;
    /** JSON 응답을 기대하지만 예전에도 프리필은 쓰지 않던 호출 — ①② 에서 JSON 으로 읽히는지 검사하고 형식 지시를 붙인다 */
    expectJson?: boolean | 'array';
    /** WatchlistLine 그림자 계약 전용. 기존 retry 대신 품질 탈락 때만 Sonnet 1회. */
    watchlistWhy?: boolean;
    /** 현행 호출의 temperature — 캡처(재생)용 기록. ①② 에는 절대 보내지 않는다 */
    temperature?: number;
    locale?: 'ko' | 'en' | 'ja' | 'multi';
    timeoutMs?: number;
    /** 출구 품질 가드 — true/undefined=통과, false 또는 사유 문자열=실패. ①② 에서 실패하면 다음 단으로. ③ 에서는 기록만 한다. */
    validate?: (text: string) => GateResult;
}

/** 현행(③) 호출이 받는 문맥 — ①② 가 이미 쓴 시간(ms). 허용 목록 밖이면 항상 0 이라 예전 시간 제한 그대로다. */
export interface LegacyCtx { elapsedMs: number }

export interface LegacyResult {
    text: string;
    model: string;
    usage?: Partial<TokenUsage> | null;
    /** 비용 환산에 쓸 단가표 */
    priceModel?: PriceModel;
    /** 응답이 max_tokens 에서 잘렸다(stop_reason) — 기록에 가드 실패(truncated)로 남긴다 */
    truncated?: boolean;
}

export type ProviderId = 'a55' | 'a55s' | 'oa' | 'b55' | 'legacy';

export interface LadderOutcome {
    text: string;
    /** 실제 응답한 모델(정직하게) */
    model: string;
    provider: ProviderId;
    usedFallback: boolean;
    elapsedMs: number;
    usage: Partial<TokenUsage> | null;
    costUsd: number;
    /** 시도 기록 — 예: ['a55:rate', 'b55:access', 'legacy:ok'] */
    trail: string[];
    /** 현행(③) 응답이 잘렸다 */
    truncated?: boolean;
}

export class LadderRungError extends Error {
    constructor(public kind: FailKind, public closeSec: number, public detail: string) { super(`${kind}: ${detail}`); }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3) 의존성(시험에서 갈아 끼운다)
// ─────────────────────────────────────────────────────────────────────────────

export interface RungCall { body: Record<string, unknown>; timeoutMs: number }
export interface RungResult { parsed: ParsedMessage; modelUsed: string }

export interface LadderDeps {
    store: LlmStore;
    now: () => number;
    /** 크레딧 키. 없으면 ① 을 건너뛴다 */
    anthropicKey: () => string | undefined;
    hasAws: () => boolean;
    callAnthropic: (c: RungCall, key: string) => Promise<RungResult>;
    /** variant: 'invoke'(InvokeModel, 추론 프로필) | 'mantle'(Messages API 엔드포인트) */
    callBedrock55: (variant: B55Variant, c: RungCall) => Promise<RungResult>;
    allowlist: () => Record<string, LadderConfig>;
    log: (level: 'info' | 'warn' | 'error', msg: string) => void;
    /** 크레딧 경보 발송(기본 SNS — 운영에서만 실제 발송, lib/ai/creditAlert) */
    alert?: AlertSender;
    /** OpenAI 키(없으면 OpenAI 단을 건너뛴다)·호출 — 시험에서 갈아 끼운다 */
    openaiKey?: () => string | undefined;
    callOpenAI?: (c: OaCall, key: string) => Promise<OaParsed>;
}

export type B55Variant = 'invoke' | 'mantle';

export const A55_MODEL = 'claude-haiku-5-5';
export const A55S_MODEL = 'claude-sonnet-5-5';
/** ★12/22 미리 만드는 딥 분석만 5.6 — 글은 더 정확하지만 사고를 끌 수 없어 5초쯤 느리다. 사용자가 기다리는 요청은 5.5 그대로 */
export const A55S_WARM_MODEL = 'claude-sonnet-5-6';
const A55S_WARM_TIMEOUT_MS = 48_000;
const sonnetWarm = (purpose: string) => purpose === 'DeepAnalysis' && freshTierAllowsSonnet();
export const B55_INVOKE_MODEL = 'global.anthropic.claude-haiku-5-5';
export const B55_MANTLE_MODEL = 'anthropic.claude-haiku-5-5';

export async function defaultCallAnthropic(c: RungCall, key: string): Promise<RungResult> {
    let res: Response;
    try {
        res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
            body: JSON.stringify(c.body),
            signal: AbortSignal.timeout(c.timeoutMs),
        });
    } catch (e: any) {
        const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        throw new LadderRungError(timedOut ? 'timeout' : 'network', timedOut ? 0 : 60, String(e?.message || e).slice(0, 160));
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
        const f = classifyHttpFailure(res.status, text, res.headers.get('retry-after'));
        throw new LadderRungError(f.kind, f.closeSec, f.detail);
    }
    let json: any;
    try { json = JSON.parse(text); } catch { throw new LadderRungError('server', 120, 'non-json body'); }
    return { parsed: parseMessageResponse(json), modelUsed: typeof c.body.model === 'string' ? c.body.model : A55_MODEL };
}

let _b55Client: BedrockRuntimeClient | null = null;
function b55Client(): BedrockRuntimeClient {
    if (_b55Client) return _b55Client;
    _b55Client = new BedrockRuntimeClient({
        region: process.env.AWS_REGION || 'us-east-1',
        credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID!, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY! },
        maxAttempts: 1,   // SDK 재시도는 스로틀을 증폭한다 — 사다리가 다음 단으로 넘긴다
    });
    return _b55Client;
}

function bedrockErrorToRung(e: any): LadderRungError {
    const name = String(e?.name || '');
    const msg = String(e?.message || '').slice(0, 200);
    if (name === 'AccessDeniedException' || name === 'ResourceNotFoundException' || /not available for this account/i.test(msg)) {
        return new LadderRungError('access', 6 * 3600, `${name} ${msg}`);   // 모델 접근 신청이 필요 — 6시간 닫는다
    }
    if (name.includes('Throttling') || e?.$metadata?.httpStatusCode === 429) return new LadderRungError('rate', 60, `${name} ${msg}`);
    if (name === 'ValidationException') return new LadderRungError('bad-request', 0, `${name} ${msg}`);
    if (/timeout/i.test(name + msg)) return new LadderRungError('timeout', 0, msg);
    return new LadderRungError('server', 120, `${name} ${msg}`);
}

export async function defaultCallBedrock55(variant: B55Variant, c: RungCall): Promise<RungResult> {
    if (!(await bedrockFallbackAllowed())) throw new Error('Bedrock disabled');
    if (variant === 'invoke') {
        // InvokeModel 은 model 을 본문이 아니라 modelId 로 받는다
        const { model: _m, ...rest } = c.body as Record<string, unknown>;
        void _m;
        try {
            const res = await Promise.race([
                b55Client().send(new InvokeModelCommand({
                    modelId: B55_INVOKE_MODEL, contentType: 'application/json', accept: 'application/json',
                    body: JSON.stringify({ anthropic_version: 'bedrock-2023-05-31', ...rest }),
                })),
                new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), c.timeoutMs)),
            ]);
            return { parsed: parseMessageResponse(JSON.parse(new TextDecoder().decode(res.body))), modelUsed: B55_INVOKE_MODEL };
        } catch (e: any) {
            throw e instanceof LadderRungError ? e : bedrockErrorToRung(e);
        }
    }
    // mantle: https://bedrock-mantle.{region}.api.aws/anthropic/v1/messages (SigV4, 서비스명 bedrock-mantle)
    const region = process.env.AWS_REGION || 'us-east-1';
    const host = `bedrock-mantle.${region}.api.aws`;
    const body = JSON.stringify({ ...c.body, model: B55_MANTLE_MODEL });
    const headers = signV4({
        method: 'POST', host, path: '/anthropic/v1/messages', body, region, service: 'bedrock-mantle',
        accessKeyId: process.env.AWS_ACCESS_KEY_ID!, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
        sessionToken: process.env.AWS_SESSION_TOKEN,
        headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    });
    let res: Response;
    try {
        res = await fetch(`https://${host}/anthropic/v1/messages`, { method: 'POST', headers, body, signal: AbortSignal.timeout(c.timeoutMs) });
    } catch (e: any) {
        const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        throw new LadderRungError(timedOut ? 'timeout' : 'network', timedOut ? 0 : 60, String(e?.message || e).slice(0, 160));
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
        const f = classifyHttpFailure(res.status, text, res.headers.get('retry-after'));
        // Mantle 의 403(«not available for this account»)·404(«model does not exist») = 접근 신청 필요 → 6시간
        throw new LadderRungError(f.kind, f.kind === 'access' ? 6 * 3600 : f.closeSec, f.detail);
    }
    let json: any;
    try { json = JSON.parse(text); } catch { throw new LadderRungError('server', 120, 'non-json body'); }
    return { parsed: parseMessageResponse(json), modelUsed: B55_MANTLE_MODEL };
}

export function defaultDeps(): LadderDeps {
    return {
        store: upstashStore,
        now: () => Date.now(),
        // 크레딧 키 — 대표가 Vercel 운영 환경변수(Secret)로 등록. 값은 어디에도 출력하지 않는다.
        anthropicKey: () => (process.env.ANTHROPIC_API_KEY_CREDITS || '').trim() || undefined,
        hasAws: () => !!process.env.AWS_ACCESS_KEY_ID && !!process.env.AWS_SECRET_ACCESS_KEY,
        callAnthropic: defaultCallAnthropic,
        callBedrock55: defaultCallBedrock55,
        allowlist: () => LADDER_PURPOSES,
        log: (level, msg) => { (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(msg); },
        alert: snsOpsAlert,
        openaiKey: openaiKeyFromEnv,
        callOpenAI: defaultCallOpenAI,
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4) 상태 캐시(인스턴스 안) — 저장소 읽기를 30초에 한 번으로 묶는다
// ─────────────────────────────────────────────────────────────────────────────

const STATE_TTL_MS = 30_000;
interface Cached<T> { v: T; at: number }
const _cache = new Map<string, Cached<any>>();

async function cached<T>(key: string, now: number, load: () => Promise<T>): Promise<T> {
    const hit = _cache.get(key);
    if (hit && now - hit.at < STATE_TTL_MS) return hit.v as T;
    const v = await load();
    _cache.set(key, { v, at: now });
    return v;
}
export function _resetLadderStateForTest(): void { _cache.clear(); _localBreaker.clear(); _captureAt.clear(); _resetCreditCycleForTest(); _resetCreditAlertForTest(); }

const K = {
    cost: (period: string) => `llm:cost:${period}`,
    breaker: (id: string) => `llm:cb:${id}`,
    /** 관리자가 차단기를 푼 시각 — 인스턴스 안 기억(최대 10분)도 이 시각 이전 것은 버린다 */
    breakerClearedAt: 'llm:cb:clearedAt',
    off: 'llm:ladder:off',
    capOn: 'llm:cap:on',
    depthOff: 'llm:depth:off',
    sonnetOff: 'llm:sonnet:off',
    sonnetDay: (day: string) => `llm:sonnet:day:${day}`,
    sonnetWarmDay: (day: string) => `llm:sonnet:warm:${day}`,
    warmSepOff: 'llm:warmsep:off',
    capList: (purpose: string) => `llm:cap:${purpose}`,
    calls: (hour: string) => `llm:calls:${hour}`,
};
export const LLM_KEYS = K;

export const hourId = (ms: number): string => new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');

const _localBreaker = new Map<string, { until: number; setAt: number }>();   // id → 닫힘 해제 시각·닫은 시각(ms)

async function breakerOpenUntil(id: string, d: LadderDeps): Promise<number> {
    const now = d.now();
    const loc = _localBreaker.get(id);
    if (loc && loc.until > now) {
        // 관리자 해제(breaker-reset·credit-reset)가 이 인스턴스가 닫은 뒤에 있었으면 인스턴스 안 기억도 버린다(30초 안 반영)
        const clearedAt = await cached('cbClearedAt', now, async () => Number(await d.store.get(K.breakerClearedAt)) || 0);
        if (clearedAt > loc.setAt) _localBreaker.delete(id); else return loc.until;
    }
    const remote = await cached(`cb:${id}`, now, async () => {
        const v = await d.store.get(K.breaker(id));
        const until = Number(v);
        return Number.isFinite(until) ? until : 0;
    });
    return remote > now ? remote : 0;
}

async function openBreaker(id: string, sec: number, reason: string, d: LadderDeps): Promise<void> {
    if (sec <= 0) return;
    const until = d.now() + sec * 1000;
    _localBreaker.set(id, { until: Math.min(until, d.now() + 600_000), setAt: d.now() });   // 인스턴스 안 기억은 최대 10분 — 그 뒤엔 저장소의 «진짜 해제 시각»을 다시 읽는다(관리자 해제 반영)
    _cache.delete(`cb:${id}`);
    await d.store.setEx(K.breaker(id), String(until), sec);
    d.log('warn', `[Ladder] ${id} 문을 ${sec}초 닫는다 — ${reason.slice(0, 160)}`);
}

/**
 * 지금 크레딧 주기(실제 잔액 기준점 — lib/ai/creditCycle)와 그 주기 지출 합(원장 + 원장 밖 opening + 다른 키 증가분 carry).
 * 30초 캐시 — fresh 면 캐시를 거치지 않는다(정지선 $1 안쪽에서는 다른 인스턴스 지출을 바로 본다).
 */
async function cycleSpend(d: LadderDeps, fresh = false): Promise<{ cycle: CreditCycle; spent: number; base: number }> {
    const now = d.now();
    const cycle = await currentCycle(d.store, now);
    const ck = `cost:${cycle.id}:${cycle.sig}`;
    if (fresh || now < cycle.carryLiveUntilMs) _cache.delete(ck);   // carry 키가 아직 늘 수 있는 동안은 늘 지금 값
    const v = await cached(ck, now, () => cycleSpentUsd(d.store, cycle));
    return { cycle, spent: v.total, base: v.base };
}

const usd = (x: number) => `$${x.toFixed(2)}`;
const pct = (spent: number, amount: number) => `${amount > 0 ? Math.round((spent / amount) * 1000) / 10 : 0}%`;
const RESET_HOWTO = '실제 잔액이 새로 찼으면: POST /api/admin/ai-ladder {"action":"credit-reset","at":"<ISO>","balanceUsd":<콘솔 잔액>} (Bearer CRON_SECRET) — 그 시각부터 새 원장.';

function cycleLines(cycle: CreditCycle, spent: number): string {
    const c = describeCycle(cycle);
    return [
        `주기 ${c.id} (${c.source}) ${c.startAt} ~ ${c.endsAt}`,
        `추정 지출 ${usd(spent)} / 실제 크레딧 ${usd(cycle.amountUsd)} (${pct(spent, cycle.amountUsd)})`,
        `정지선: 증가분·예열 ${usd(c.stopsUsd.extra)} · 일반 ${usd(c.stopsUsd.standard)} · 필수(장마감·모닝·Tactical·알림·내 종목 줄) ${usd(c.stopsUsd.essential)}`,
        RESET_HOWTO,
    ].join('\n');
}

const TIER_KO: Record<SpendTier, string> = { extra: '증가분·예열·재생성', standard: '일반(사용자 요청 생성 — AWS 로 넘어감)', essential: '필수(장마감 리포트·모닝 브리핑·Tactical·알림·내 종목 줄)' };

/** 등급이 처음 정지선에 닿았다 — 주기마다 등급별 한 번 */
function alertShed(tier: SpendTier, purpose: string, cycle: CreditCycle, spent: number, d: LadderDeps): void {
    if (!d.alert) return;
    const send = d.alert;
    inBackground(() => alertOnce(d.store, creditAlertKey(cycle.id, `shed-${tier}`), send,
        `[SIGNUM] AI 크레딧 정지선 — ${tier} 정지 (${pct(spent, cycle.amountUsd)})`,
        `${TIER_KO[tier]} 용도의 Anthropic 크레딧 호출을 멈췄다(첫 용도: ${purpose}).\n${cycleLines(cycle, spent)}`,
        (m) => d.log('warn', m), d.now()));
}

/** 지출이 경보 비율 이상이면 — 주기마다 비율별 한 번(못 보냈으면 다음 호출이 다시 시도). 인스턴스 안 기억이 있어 저장소는 키마다 한 번만 건드린다 */
function alertThresholds(after: number, cycle: CreditCycle, d: LadderDeps): void {
    if (!d.alert) return;
    const send = d.alert;
    for (const f of ALERT_FRACTIONS) {
        if (after < f * cycle.amountUsd) continue;
        inBackground(() => alertOnce(d.store, creditAlertKey(cycle.id, `p${Math.round(f * 100)}`), send,
            `[SIGNUM] AI 크레딧 추정 ${Math.round(f * 100)}% — ${usd(after)} / ${usd(cycle.amountUsd)}`,
            `조용히 끊기기 전에 알린다. 끊기는 순서: 증가분 → 일반 → 필수(마지막).\n${cycleLines(cycle, after)}`,
            (m) => d.log('warn', m), d.now()));
    }
}

async function killSwitch(purpose: string, d: LadderDeps): Promise<boolean> {
    if (process.env.AI_LADDER_OFF === '1') return true;
    const raw = await cached('off', d.now(), () => d.store.get(K.off));
    if (!raw) return false;
    if (raw === '*') return true;
    try { const arr = JSON.parse(raw); return Array.isArray(arr) && (arr.includes('*') || arr.includes(purpose)); } catch { return false; }
}


/** 깊이 지시문 끄기 스위치 — 값이 '*' 이거나 용도 이름 배열. 킬 스위치(llm:ladder:off)가 켜져 있으면 지시문도 붙지 않는다(③ 만 부르므로). */
async function depthOffFor(purpose: string, d: LadderDeps): Promise<boolean> {
    if (process.env.AI_DEPTH_OFF === '1') return true;
    const raw = await cached('depthOff', d.now(), () => d.store.get(K.depthOff));
    if (!raw) return false;
    if (raw === '*') return true;
    try { const arr = JSON.parse(raw); return Array.isArray(arr) && (arr.includes('*') || arr.includes(purpose)); } catch { return false; }
}

/** Sonnet 단 끄기 스위치 — '1' 이면 모든 용도에서 Sonnet 을 건너뛰고 Haiku 5.5 부터 시작한다 */
async function sonnetOffNow(d: LadderDeps): Promise<boolean> {
    if (process.env.AI_SONNET_OFF === '1') return true;
    const raw = await cached('sonnetOff', d.now(), () => d.store.get(K.sonnetOff));
    return !!raw && raw !== '0';
}

const dayId = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

async function sonnetSpentToday(d: LadderDeps): Promise<number> {
    const now = d.now();
    return cached('sonnetDay', now, async () => {
        const n = Number(await d.store.get(K.sonnetDay(dayId(now))));
        return Number.isFinite(n) ? n : 0;
    });
}

/** 오늘(UTC) Sonnet 중 «예열»이 쓴 몫($) — 저장소를 바로 읽는다(예열은 하루 몇 번뿐) */
async function sonnetWarmSpentToday(d: LadderDeps): Promise<number> {
    const n = Number(await d.store.get(K.sonnetWarmDay(dayId(d.now()))));
    return Number.isFinite(n) ? n : 0;
}

/**
 * 예열 몫 분리가 켜져 있는가 — 설정에 warmDailyCapUsd 가 있고, 끄기 스위치(llm:warmsep:off · 환경변수 AI_WARMSEP_OFF=1)가 없을 때.
 * 꺼지면 예전처럼 예열 지출도 사용자 일일 상한에 함께 센다(예열은 deepWarmPlan 의 «상한 50%» 규칙으로 돈다).
 */
async function warmSepActive(sonnet: { warmDailyCapUsd?: number } | undefined, d: LadderDeps): Promise<boolean> {
    if (!(sonnet?.warmDailyCapUsd && sonnet.warmDailyCapUsd > 0)) return false;
    if (process.env.AI_WARMSEP_OFF === '1') return false;
    const raw = await cached('warmSepOff', d.now(), () => d.store.get(K.warmSepOff));
    return !raw || raw === '0';
}

/**
 * 이 호출의 system 에 깊이 지시문을 붙일 것인가 → 붙일 지시문(없으면 '').
 * 호출 지점이 라우트 안에서 직접 붙일 때(모닝 브리핑: EC2 워커가 라우트의 프롬프트를 그대로 쓴다)도 이 함수를 써서 같은 스위치를 따른다.
 */
export async function depthSuffixFor(purpose: string, system: string, deps?: Partial<LadderDeps>): Promise<string> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    const cfg = d.allowlist()[purpose];
    if (!cfg?.depth) return '';
    if (cfg.depthWhen && !system.includes(cfg.depthWhen)) return '';
    if (system.includes('<depth_standard>')) return '';   // 이미 붙었다(라우트가 직접 붙인 경우) — 두 번 붙이지 않는다
    if (await killSwitch(purpose, d)) return '';
    if (await depthOffFor(purpose, d)) return '';
    return depthDirectiveFor(purpose);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5) 가드 결과 해석
// ─────────────────────────────────────────────────────────────────────────────

export function interpretGate(r: GateResult): { ok: boolean; reason: string } {
    if (r === undefined || r === null || r === true) return { ok: true, reason: '' };
    if (r === false) return { ok: false, reason: 'guard' };
    if (typeof r === 'string') return r ? { ok: false, reason: r.slice(0, 80) } : { ok: true, reason: '' };
    if (typeof r === 'object') return r.ok ? { ok: true, reason: '' } : { ok: false, reason: (r.reasons || []).slice(0, 2).join(',').slice(0, 80) || 'guard' };
    return { ok: true, reason: '' };
}

function runGate(req: LadderRequest, text: string, d: LadderDeps): { ok: boolean; reason: string } {
    if (!req.validate) return { ok: true, reason: '' };
    try { return interpretGate(req.validate(text)); } catch (e: any) {
        d.log('warn', `[Ladder] ${req.purpose} validate 예외 — 통과로 본다: ${String(e?.message || e).slice(0, 100)}`);
        return { ok: true, reason: '' };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6) 호출 기록 · 캡처
// ─────────────────────────────────────────────────────────────────────────────

export interface CallRecord {
    t: number;            // epoch ms
    p: string;            // 용도
    v: ProviderId | 'none';        // 최종 응답 제공자
    m: string;            // 모델
    ms: number;           // 사용자가 기다린 총 시간
    tr: string;           // 시도 기록 'a55:rate,legacy:ok'
    i: number | null;     // 입력 토큰(최종 단)
    o: number | null;     // 출력 토큰
    c: number;            // 이 호출이 낸 비용 합(USD, 단가표 환산)
    ca: number;           // 그중 크레딧(Anthropic 직접) 몫
    ch: number;           // 출력 글자 수
    g: 1 | 0 | -1;        // 가드 통과(1)/실패(0)/가드 없음(-1) — 최종 응답 기준
    gr?: string;          // 가드 실패 사유
    ok: 1 | 0;            // 사용자에게 답이 갔나(예외 없이)
    fr?: 1;               // 신선도 «증가분» 호출(freshTier) — 크레딧으로만 돌고 AWS 로 넘기지 않는다
    dp?: 1;               // 깊이 지시문이 붙은 요청(①②) — «깊이 전·후» 비교용
    rj?: 1;               // 빠진 구조 괄호를 채워 쓴 응답(JSON 복구) — 비율이 높으면 프롬프트·모델 점검
}

async function recordCall(rec: CallRecord, d: LadderDeps): Promise<void> {
    try {
        await d.store.rpush(K.calls(hourId(rec.t)), JSON.stringify(rec), 9 * 24 * 3600);
    } catch { /* 기록 실패는 호출에 영향 없음 */ }
}

const _captureAt = new Map<string, number>();
const CAPTURE_GAP_MS = 6_000;      // 같은 인스턴스·같은 용도 최소 간격(캡처 스위치가 켜진 동안만 — 스위치는 기본 꺼짐·최대 48시간)
const CAPTURE_KEEP = 40;
async function maybeCapture(req: LadderRequest, d: LadderDeps): Promise<void> {
    try {
        const now = d.now();
        const on = await cached('capOn', now, () => d.store.get(K.capOn));
        if (!on) return;
        if (now - (_captureAt.get(req.purpose) || 0) < CAPTURE_GAP_MS) return;
        _captureAt.set(req.purpose, now);
        await d.store.lpushTrim(K.capList(req.purpose), JSON.stringify({
            t: now, purpose: req.purpose, system: req.system, userPrompt: req.userPrompt, maxTokens: req.maxTokens,
            temperature: req.temperature ?? null, jsonPrefill: !!req.jsonPrefill, expectJson: req.expectJson ?? null, locale: req.locale ?? null,
        }), CAPTURE_KEEP, 4 * 24 * 3600);
    } catch { /* 캡처 실패는 무시 */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// 7) 사다리 본체
// ─────────────────────────────────────────────────────────────────────────────

const A55_DEFAULT_TIMEOUT = 30_000;
const B55_DEFAULT_TIMEOUT = 25_000;

interface RungTry { ok: true; text: string; model: string; usage: TokenUsage; cost: number; /** 빠진 구조 괄호를 채워 JSON 으로 읽은 응답(llmRequest.repairDroppedClosers) */ repaired?: boolean }
interface RungFail { ok: false; why: string; skip?: boolean; /** 응답이 왔다면 그 비용(거절·가드 실패도 과금된다) */ cost?: number }

type RungId = 'a55' | 'a55s' | 'oa' | 'b55i' | 'b55m';

/**
 * 이 호출의 크레딧 등급 — 증가분(freshTier) 문맥이면 extra(크레딧 전용 필수 용도 제외), 필수 용도면 essential, 그 밖 standard.
 * 정지선 = 실제 잔액 − 등급 여유(lib/ai/creditCycle.TIER_HEADROOM_USD). 한 주기 원장 하나를 모든 등급이 함께 센다.
 */
export function tierOfCall(purpose: string): SpendTier { return spendTier(purpose, inFreshTier()); }

async function tryRung(
    id: RungId, req: LadderRequest, cfg: LadderConfig, d: LadderDeps, started: number,
): Promise<RungTry | RungFail> {
    const now = d.now();
    const sonnet = id === 'a55s' ? cfg.sonnet : undefined;
    if (id === 'a55' || id === 'a55s') {
        if (id === 'a55s' && !sonnet) return { ok: false, why: 'nosonnet', skip: true };
        if (!d.anthropicKey()) return { ok: false, why: 'nokey', skip: true };
        const tier = tierOfCall(req.purpose);
        let { cycle, spent } = await cycleSpend(d);
        const stop = tierStopUsd(tier, cycle.amountUsd);
        if (spent >= stop - 1) ({ cycle, spent } = await cycleSpend(d, true));   // 정지선 $1 안쪽 — 캐시 말고 지금 값으로(다른 인스턴스 지출 반영)
        if (spent >= tierStopUsd(tier, cycle.amountUsd)) {
            alertShed(tier, req.purpose, cycle, spent, d);
            return { ok: false, why: 'cap', skip: true };
        }
        if (sonnet) {
            if (await sonnetOffNow(d)) return { ok: false, why: 'sonnet-off', skip: true };
            // ★2026-10-12 예열 몫 분리 — 예열은 자기 몫(warmDailyCapUsd)으로, 사용자는 «예열을 뺀» 지출로 일일 상한을 센다(개장 전에 사용자 지출이 80% 를 넘어 예열이 0건으로 멈춘 10/12 실측)
            const sep = await warmSepActive(sonnet, d);
            if (sep && freshTierAllowsSonnet()) {
                if ((await sonnetWarmSpentToday(d)) >= sonnet.warmDailyCapUsd!) return { ok: false, why: 'sonnet-warmcap', skip: true };
            } else {
                const total = await sonnetSpentToday(d);
                const userSpent = sep ? Math.max(0, total - (await sonnetWarmSpentToday(d))) : total;
                if (userSpent >= sonnet.dailyCapUsd) return { ok: false, why: 'sonnet-daycap', skip: true };
            }
        }
    } else if (!d.hasAws()) return { ok: false, why: 'noaws', skip: true };
    if (await breakerOpenUntil(id, d) > now) return { ok: false, why: 'breaker', skip: true };

    const remaining = Math.max(5_000, (req.timeoutMs ?? 55_000) - (now - started));
    const warmBest = !!sonnet && sonnetWarm(req.purpose);
    const timeoutMs = Math.min((warmBest ? A55S_WARM_TIMEOUT_MS : sonnet?.timeoutMs) ?? cfg.timeoutMs ?? (id === 'a55' ? A55_DEFAULT_TIMEOUT : B55_DEFAULT_TIMEOUT), remaining);
    const body = shapeH55Body(sonnet ? (warmBest ? A55S_WARM_MODEL : A55S_MODEL) : A55_MODEL, {
        system: req.system, userPrompt: req.userPrompt, maxTokens: req.maxTokens, jsonPrefill: !!(req.jsonPrefill || req.expectJson), jsonArray: req.expectJson === 'array',
        effort: sonnet ? (sonnet.effort ?? 'low') : cfg.effort, thinking: sonnet ? sonnet.thinking : cfg.thinking,
    });

    if (id === 'a55' && !req.dryRun && process.env.AI_PREFIX_CACHE_OFF !== '1') {
        cacheAnalysisPrefix(body, req.purpose, req.userPrompt);
    }
    let r: RungResult;
    try {
        r = (id === 'a55' || id === 'a55s')
            ? await d.callAnthropic({ body, timeoutMs }, d.anthropicKey()!)
            : await d.callBedrock55(id === 'b55i' ? 'invoke' : 'mantle', { body, timeoutMs });
    } catch (e: any) {
        const re = e instanceof LadderRungError ? e : new LadderRungError('network', 60, String(e?.message || e).slice(0, 160));
        if (re.kind === 'bad-request') d.log('error', `[Ladder] ${req.purpose} ${id} 400 — 요청 모양 점검 필요: ${re.detail.slice(0, 200)}`);
        else if (re.kind === 'auth' || re.kind === 'access' || re.kind === 'credit') d.log('error', `[Ladder] ${req.purpose} ${id} ${re.kind}: ${re.detail.slice(0, 200)}`);
        if (!req.dryRun) await openBreaker(id, re.closeSec, `${re.kind} ${re.detail}`, d);
        if (re.kind === 'credit' && (id === 'a55' || id === 'a55s') && d.alert) {
            // 실제 크레딧(콘솔)이 거절했다 — 추정 원장과 실제가 어긋났다는 뜻. 주기마다 한 번 알린다(사다리는 AWS 로 넘어간다)
            const { cycle, spent } = await cycleSpend(d);
            const send = d.alert;
            inBackground(() => alertOnce(d.store, creditAlertKey(cycle.id, 'real-credit'), send,
                `[SIGNUM] Anthropic 실제 크레딧 거절 — 추정 ${usd(spent)} / ${usd(cycle.amountUsd)}`,
                `Anthropic API 가 크레딧 부족·지출 한도로 거절했다(${re.detail.slice(0, 160)}). ${id} 단을 ${re.closeSec}초 닫고 AWS 로 넘긴다.\n콘솔 잔액·지출 한도를 확인하고, 새로 찼으면 기준점을 넣는다.\n${cycleLines(cycle, spent)}`,
                (m) => d.log('warn', m), d.now()));
        }
        return { ok: false, why: re.kind };
    }

    const p = r.parsed;
    const cost = costOf(p.usage, sonnet ? 'sonnet-5.5' : 'haiku-5.5');
    if (!req.dryRun && (id === 'a55' || id === 'a55s') && cost > 0) {
        // 원장 — 응답이 왔으면(거절·가드 실패 포함) 과금된 것으로 센다. 주기 = 실제 잔액 기준점(lib/ai/creditCycle)
        const cycle = await currentCycle(d.store, d.now());
        const ck = `cost:${cycle.id}:${cycle.sig}`;
        const prevC = _cache.get(ck);
        const prevV = prevC?.v as { total: number; ledger: number; base: number } | undefined;
        const ledger = await d.store.incrByFloat(K.cost(cycle.id), cost, 45 * 24 * 3600);
        // carry 키가 아직 늘 수 있는 동안(기준점 교체·배포 직후)은 캐시된 base 를 이어 쓰지 않고 다시 읽는다
        const live = d.now() < cycle.carryLiveUntilMs;
        if (ledger != null && prevV && !live) {
            const v = { total: ledger + prevV.base, ledger, base: prevV.base };
            _cache.set(ck, { v, at: prevC!.at });   // 캐시 시각은 «base 를 마지막으로 읽은 때» 그대로 — 호출이 이어져도 30초마다 원장 밖 지출(carry)을 다시 읽는다
            alertThresholds(v.total, cycle, d);
        } else if (ledger == null && prevV && !live) {
            _cache.set(ck, { v: { ...prevV, total: prevV.total + cost, ledger: prevV.ledger + cost }, at: prevC!.at });
        } else if (ledger == null) {
            _cache.delete(ck);
        } else {
            _cache.delete(ck);
            const v = await cached(ck, d.now(), () => cycleSpentUsd(d.store, cycle));
            alertThresholds(v.total, cycle, d);
        }
        if (sonnet) {
            const day = await d.store.incrByFloat(K.sonnetDay(dayId(d.now())), cost, 3 * 24 * 3600);
            _cache.set('sonnetDay', { v: day ?? ((_cache.get('sonnetDay')?.v as number | undefined) ?? 0) + cost, at: d.now() });
            if (freshTierAllowsSonnet()) await d.store.incrByFloat(K.sonnetWarmDay(dayId(d.now())), cost, 3 * 24 * 3600);   // 예열 몫 — 분리가 꺼져 있어도 숫자는 남긴다
        }
    }
    const usage: TokenUsage = p.usage;
    if (p.stopReason === 'refusal') return { ok: false, why: `refusal${p.refusalCategory ? ':' + p.refusalCategory : ''}`, cost };
    if (!p.text) return { ok: false, why: p.stopReason === 'max_tokens' ? 'truncated' : 'empty', cost };
    if (p.stopReason === 'max_tokens') return { ok: false, why: 'truncated', cost };
    let text = p.text;
    let repaired = false;
    if (req.jsonPrefill || req.expectJson) {
        const j = normalizeJsonText(text, req.expectJson === 'array' ? 'array' : 'object');
        if (!j.ok) return { ok: false, why: 'json', cost };
        text = j.text; repaired = !!j.repaired;
    }
    const gate = runGate(req, text, d);
    if (!gate.ok) return { ok: false, why: `guard:${gate.reason}`, cost };
    const model = sonnet ? (sonnetWarm(req.purpose) ? 'claude-sonnet-5.6' : 'claude-sonnet-5.5') : r.modelUsed === A55_MODEL ? 'claude-haiku-5.5' : `claude-haiku-5.5@${id === 'b55i' ? 'bedrock' : 'mantle'}`;
    return { ok: true, text, model, usage, cost, ...(repaired ? { repaired: true } : {}) };
}

// ─────────────────────────────────────────────────────────────────────────────
// 7-b) OpenAI 단 (2026-11-07) — 자기 원장(llm:oa:cost:{달})·연성 상한·서킷(oa)·끄기 스위치(llm:oa:off)
// ─────────────────────────────────────────────────────────────────────────────

async function oaOffFor(purpose: string, d: LadderDeps): Promise<boolean> {
    if (process.env.AI_OPENAI_OFF === '1') return true;
    const raw = await cached('oaOff', d.now(), () => d.store.get(OA_KEYS.off));
    if (!raw || raw === '0') return false;
    if (raw === '1' || raw === '*') return true;
    try { const arr = JSON.parse(raw); return Array.isArray(arr) && (arr.includes('*') || arr.includes(purpose)); } catch { return false; }
}

/**
 * 이번 달 OpenAI 원장. 저장소 장애면 0(사다리의 다른 원장과 같은 «호출은 그대로» 원칙) — 그래도 돈이 새지 않는다:
 * 이 키는 결제 수단 없는 선불 크레딧이라 실제 상한은 OpenAI 쪽에 있고, 넘으면 429 insufficient_quota → 6시간 닫힘·경보 → Bedrock.
 * 연성 상한은 «크레딧을 한 달에 고르게» 쓰는 장치이지 과금 차단선이 아니다.
 */
async function oaMonthSpent(d: LadderDeps): Promise<number> {
    const month = oaMonthId(d.now());
    return cached(`oaCost:${month}`, d.now(), async () => {
        const n = Number(await d.store.get(OA_KEYS.cost(month)));
        return Number.isFinite(n) ? n : 0;
    });
}

function oaAlert(tag: string, subject: string, body: string, d: LadderDeps): void {
    if (!d.alert) return;
    const send = d.alert;
    inBackground(() => alertOnce(d.store, OA_KEYS.alert(oaMonthId(d.now()), tag), send, subject, body, (m) => d.log('warn', m), d.now()));
}

const OA_MIN_LEFT_MS = 3_000;

async function tryOaRung(req: LadderRequest, cfg: LadderConfig, d: LadderDeps, started: number): Promise<RungTry | RungFail> {
    const oc = cfg.openai;
    if (!oc) return { ok: false, why: 'nooa', skip: true };
    const key = d.openaiKey?.();
    if (!key || !d.callOpenAI) return { ok: false, why: 'nokey', skip: true };
    if (await oaOffFor(req.purpose, d)) return { ok: false, why: 'oa-off', skip: true };
    const cap = oaMonthlyCapUsd();
    const spentNow = await oaMonthSpent(d);
    if (spentNow >= cap) {
        oaAlert('cap', `[SIGNUM] OpenAI 단 월 상한 도달 — ${usd(spentNow)} / ${usd(cap)}`,
            `OpenAI 원장(${OA_KEYS.cost(oaMonthId(d.now()))})이 연성 상한에 닿았다. 이번 달 남은 기간 OpenAI 단을 건너뛴다.\n상한 조정: Vercel OPENAI_MONTHLY_CAP_USD.`, d);
        return { ok: false, why: 'cap', skip: true };
    }
    // ★12/3 고르게 쓰기(openaiTier.oaPacedAllowanceUsd) — 월 진도보다 앞서 있으면 증가분 호출만 다음 단으로
    if (tierOfCall(req.purpose) === 'extra' && spentNow > oaPacedAllowanceUsd(cap, d.now())) return { ok: false, why: 'oa-pace', skip: true };
    if (await breakerOpenUntil('oa', d) > d.now()) return { ok: false, why: 'breaker', skip: true };
    // 호출 지점의 시간 예산을 넘기지 않는다(①② 의 «최소 5초» 규칙을 쓰지 않는다) — 3초도 안 남았으면 건너뛴다(예전처럼 다음 단·건너뜀)
    const left = (req.timeoutMs ?? 55_000) - (d.now() - started);
    if (left < OA_MIN_LEFT_MS) return { ok: false, why: 'notime', skip: true };
    const prim = !!oc.primaryWhen && req.userPrompt.includes(oc.primaryWhen);
    const model = prim && oc.primaryModel ? oc.primaryModel : oc.model;
    const timeoutMs = Math.min(prim && oc.primaryTimeoutMs ? oc.primaryTimeoutMs : oc.timeoutMs, left);
    const json = req.expectJson === 'array' ? 'array' as const : !!(req.jsonPrefill || req.expectJson);
    let p: OaParsed;
    try {
        p = await d.callOpenAI({ model, system: req.system, userPrompt: req.userPrompt, maxTokens: req.maxTokens, json, effort: oc.effort ?? 'none', timeoutMs }, key);
    } catch (e: any) {
        const re = e instanceof OaCallError || e instanceof LadderRungError ? e : new OaCallError('network', 60, String(e?.message || e).slice(0, 160));
        if (re.kind === 'bad-request') d.log('error', `[Ladder] ${req.purpose} oa 400 — ${/flagged|usage policy|invalid prompt/i.test(re.detail) ? '정책 거절(다음 단으로)' : '요청 모양 점검 필요'}: ${re.detail.slice(0, 200)}`);
        else if (re.kind === 'auth' || re.kind === 'access' || re.kind === 'credit') d.log('error', `[Ladder] ${req.purpose} oa ${re.kind}: ${re.detail.slice(0, 200)}`);
        if (!req.dryRun) await openBreaker('oa', re.closeSec, `${re.kind} ${re.detail}`, d);
        if (re.kind === 'credit' || re.kind === 'auth' || re.kind === 'access') {
            oaAlert(re.kind, `[SIGNUM] OpenAI 단 ${re.kind === 'credit' ? '크레딧 소진·만료' : re.kind === 'auth' ? '키 거절' : '모델 접근 거절'} — ${re.closeSec / 3600}시간 닫음`,
                `OpenAI API 가 거절했다(${re.detail.slice(0, 200)}). OpenAI 단을 ${re.closeSec}초 닫는다.\n이번 달 원장 ${usd(spentNow)} / 연성 상한 ${usd(cap)}. 크레딧·키를 확인한다.`, d);
        }
        return { ok: false, why: re.kind };
    }
    const cost = oaCost(p.usage, model);
    if (!req.dryRun && cost > 0) {
        const month = oaMonthId(d.now());
        const v = await d.store.incrByFloat(OA_KEYS.cost(month), cost, 70 * 24 * 3600);
        _cache.set(`oaCost:${month}`, { v: v ?? spentNow + cost, at: _cache.get(`oaCost:${month}`)?.at ?? d.now() });
    }
    if (p.stop === 'refusal' || p.stop === 'filtered') return { ok: false, why: `refusal:${p.stop}`, cost };
    if (p.stop === 'max_tokens') return { ok: false, why: 'truncated', cost };
    if (!p.text) return { ok: false, why: 'empty', cost };
    let text = p.text;
    let repaired = false;
    if (json) {
        const j = normalizeJsonText(text, json === 'array' ? 'array' : 'object');
        if (!j.ok) return { ok: false, why: 'json', cost };
        text = j.text; repaired = !!j.repaired;
    }
    const gate = runGate(req, text, d);
    if (!gate.ok) return { ok: false, why: `guard:${gate.reason}`, cost };
    return { ok: true, text, model, usage: p.usage, cost, ...(repaired ? { repaired: true } : {}) };
}

/**
 * 일반 호출은 용도별 직접 모델을 소진하고 비상 스위치가 열렸을 때만 AWS로 진행한다.
 */
export async function runLadder(
    req: LadderRequest, legacy: (ctx: LegacyCtx) => Promise<LegacyResult>, deps?: Partial<LadderDeps>,
): Promise<LadderOutcome> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    if (req.dryRun) d.alert = undefined;
    const started = d.now();
    // 금융 공통어 규칙(번역·음차 금지)은 ①②③ 모두 받는다 — 호출 지점이 빠뜨려도 여기서 한 번 더 보장한다(이미 있으면 그대로).
    if (!req.system.includes('<finance_terms>')) req = { ...req, system: financeTermsRule() + req.system };
    const tracked = TRACKED_PURPOSES.includes(req.purpose);
    // ★2026-10-10 신선도 «증가분» 등급(lib/ai/freshTier) — 크레딧(①)만 시도하고, 안 되면 AWS(②③)로 넘기지 않고 건너뛴다.
    const fresh = inFreshTier();
    if (fresh && !tracked) throw new FreshTierSkipped(['untracked']);
    if (!tracked) {
        if (!(await bedrockFallbackAllowed(d.store))) throw new Error('AI providers unavailable');
        const r = await legacy({ elapsedMs: 0 });
        return { text: r.text, model: r.model, provider: 'legacy', usedFallback: false, elapsedMs: d.now() - started, usage: r.usage ?? null, costUsd: 0, trail: ['legacy:ok'] };
    }

    if (!req.dryRun && !Object.hasOwn(adminPurposes, req.purpose)) await maybeCapture(req, d);

    const trail: string[] = [];
    let spent = 0, spentCredit = 0;
    const base = d.allowlist()[req.purpose];
    const whyRetry = req.purpose === 'WatchlistLine' && req.watchlistWhy === true && fresh && freshTierAllowsSonnet();
    const cfg = base && whyRetry ? { ...base, retries: 0, sonnet: {
        ...LADDER_PURPOSES.DeepAnalysis.sonnet!, timeoutMs: 12_000, thinking: 'disabled' as const,
    } } : base;
    const laddered = !!cfg && !(await killSwitch(req.purpose, d));
    if (fresh && !laddered) throw new FreshTierSkipped([cfg ? 'kill' : 'noallow']);   // 허용 목록 밖·킬 스위치 = 증가분 정지(③ 으로 가지 않는다)

    let bedrockBlocked = false;
    if (laddered) {
        let skipB55 = false;
        // 깊이 지시문은 ①②(Anthropic·Bedrock 5.5)에만 — ③ 현행은 호출 지점의 예전 프롬프트 그대로
        const suffix = await depthSuffixFor(req.purpose, req.system, deps);
        const reqDepth: LadderRequest = suffix ? { ...req, system: req.system + suffix } : req;
        const depthHere = (id: RungId) => cfg!.depth !== 'sonnet-only' || id === 'a55s';
        // 증가분(fresh)은 Sonnet 을 쓰지 않는다 — 단, 딥 분석 예열은 withFreshTier(fn, { sonnet: true }) 로 크레딧 안의 Sonnet 을 허락받는다(2026-10-12)
        const useSonnet = !!cfg!.sonnet && (!fresh || freshTierAllowsSonnet());
        // OpenAI 단(2026-11-07): 설정이 있으면 ① 다음(primary 면 맨 앞). 증가분에서도 시도한다 — AWS 가 아니라 선불 크레딧이다.
        const oa: RungId[] = cfg!.openai ? ['oa'] : [];
        const oaFirst = !!cfg!.openai?.primary && !(fresh && cfg!.openai.extraCreditFirst) && (!cfg!.openai.primaryWhen || req.userPrompt.includes(cfg!.openai.primaryWhen));
        const head: RungId[] = oaFirst ? oa : [];
        const mid: RungId[] = oaFirst ? [] : oa;
        const rungs: RungId[] = [...head, ...(useSonnet && !whyRetry ? ['a55s' as const] : []), 'a55', ...(whyRetry ? ['a55s' as const] : []), ...mid, ...(fresh || cfg.creditOnly ? [] : ['b55i' as const, 'b55m' as const])];
        let haikuQualityFailed = false;
        for (const id of rungs) {
            if (id === 'a55s' && whyRetry && !haikuQualityFailed) continue;
            if (id === 'b55i' || id === 'b55m') {
                if (skipB55) break;
                bedrockBlocked = !(await bedrockFallbackAllowed(d.store));
                if (bedrockBlocked) break;
            }
            const rungStart = d.now();
            let attemptStart = rungStart;
            const reqHere = depthHere(id) ? reqDepth : req;
            const depthMark = depthHere(id) && (suffix || req.system.includes('<depth_standard>')) ? { dp: 1 as const } : {};
            // OpenAI 단도 ① 과 같은 프롬프트(깊이 지시문 규칙 포함 — depth:'sonnet-only' 면 붙지 않는다). 품질 비교도 그 모양으로 했다(QUALITY.md 2026-11-07)
            let r = id === 'oa' ? await tryOaRung(reqHere, cfg!, d, started) : await tryRung(id, reqHere, cfg!, d, started);
            if (id === 'a55') {
                let again = Math.max(0, cfg!.retries ?? 0);
                while (!r.ok && !r.skip && again > 0 && /^(json|truncated|guard)/.test(r.why)) {
                    const took = d.now() - attemptStart;
                    if ((d.now() - started) + took * 1.2 > (req.timeoutMs ?? 55_000)) break;   // 시간이 모자라면 현행으로
                    trail.push(`${id}:${r.why}`);
                    if (r.cost) { spent += r.cost; spentCredit += r.cost; }
                    again--;
                    attemptStart = d.now();
                    r = await tryRung(id, reqHere, cfg!, d, started);
                }
            }
            if (r.ok) {
                trail.push(`${id}:ok`);
                spent += r.cost; if (id === 'a55' || id === 'a55s') spentCredit += r.cost;
                const g = req.validate ? 1 : -1;
                const out: LadderOutcome = {
                    text: r.text, model: r.model, provider: id === 'a55' ? 'a55' : id === 'a55s' ? 'a55s' : id === 'oa' ? 'oa' : 'b55', usedFallback: false,
                    elapsedMs: d.now() - started, usage: r.usage, costUsd: r.cost, trail,
                };
                if (!req.dryRun) await recordCall({
                    t: d.now(), p: req.purpose, v: out.provider, m: r.model, ms: out.elapsedMs, tr: trail.join(','),
                    i: r.usage.input + r.usage.cacheRead + r.usage.cacheWrite, o: r.usage.output, c: spent, ca: spentCredit,
                    ch: r.text.length, g, ok: 1, ...(fresh ? { fr: 1 as const } : {}), ...depthMark, ...(r.repaired ? { rj: 1 as const } : {}),
                }, d);
                return out;
            }
            if (whyRetry && id === 'a55') haikuQualityFailed = !r.skip && /^(json|truncated|empty|guard)/.test(r.why);
            trail.push(`${id}:${r.why}`);
            if (r.cost) { spent += r.cost; if (id === 'a55' || id === 'a55s') spentCredit += r.cost; }
            // 같은 5.5 분류기 — 거절이면 Bedrock 5.5 도 같은 결과다. 시간 초과도 같은 모델이라 건너뛴다. (Sonnet 단의 실패는 Haiku 단을 막지 않는다)
            if (id === 'a55' && (/^refusal/.test(r.why) || r.why === 'timeout' || d.now() - rungStart > 20_000)) skipB55 = true;
        }
    }

    if (fresh) {
        // 증가분은 AWS 로 넘기지 않는다 — 기록만 남기고(실패한 시도 비용 포함) 건너뛴다. 호출 지점은 옛 사본을 그대로 쓴다.
        trail.push('fresh:skip');
        if (!req.dryRun) await recordCall({ t: d.now(), p: req.purpose, v: 'none', m: 'fresh-skip', ms: d.now() - started, tr: trail.join(','), i: null, o: null, c: spent, ca: spentCredit, ch: 0, g: -1, ok: 0, fr: 1 }, d);
        throw new FreshTierSkipped(trail);
    }

    if (cfg?.creditOnly || bedrockBlocked || !(await bedrockFallbackAllowed(d.store))) {
        trail.push('bedrock:off');
        if (!req.dryRun) await recordCall({ t: d.now(), p: req.purpose, v: 'none', m: 'unavailable', ms: d.now() - started, tr: trail.join(','), i: null, o: null, c: spent, ca: spentCredit, ch: 0, g: -1, ok: 0 }, d);
        throw new Error('AI providers unavailable');
    }

    // ③ 현행 — 예외는 그대로 던진다(호출 지점이 기대하던 실패 모양)
    let lr: LegacyResult;
    try {
        lr = await legacy({ elapsedMs: d.now() - started });   // ①② 가 쓴 시간을 알려 준다 — 현행(③)이 남은 시간 안에서 끝나게(라우트 60초 한도)
    } catch (e) {
        trail.push('legacy:throw');
        if (!req.dryRun) await recordCall({ t: d.now(), p: req.purpose, v: 'legacy', m: 'error', ms: d.now() - started, tr: trail.join(','), i: null, o: null, c: spent, ca: spentCredit, ch: 0, g: -1, ok: 0 }, d);
        throw e;
    }
    trail.push('legacy:ok');
    const lcost = costOf(lr.usage, lr.priceModel ?? 'haiku-4.5');
    spent += lcost;
    const gate = req.validate ? runGate(req, lr.text, d) : null;
    // 잘린 응답은 가드가 없어도(또는 가드가 우연히 통과해도) «실패»로 센다 — 기록(g/gr)만 바꾼다. 호출 지점에 돌려주는 글은 그대로.
    const cut = !!lr.truncated;
    if (!req.dryRun) await recordCall({
        t: d.now(), p: req.purpose, v: 'legacy', m: lr.model, ms: d.now() - started, tr: trail.join(','),
        i: lr.usage ? (lr.usage.input ?? 0) + (lr.usage.cacheRead ?? 0) + (lr.usage.cacheWrite ?? 0) : null, o: lr.usage?.output ?? null,
        c: spent, ca: spentCredit, ch: lr.text.length,
        g: cut ? 0 : gate ? (gate.ok ? 1 : 0) : -1,
        gr: cut ? (gate && !gate.ok ? `truncated,${gate.reason}` : 'truncated') : gate && !gate.ok ? gate.reason : undefined, ok: 1,
    }, d);
    return { text: lr.text, model: lr.model, provider: 'legacy', usedFallback: trail.length > 1, elapsedMs: d.now() - started, usage: lr.usage ?? null, costUsd: lcost, trail, truncated: cut };
}

// ─────────────────────────────────────────────────────────────────────────────
// 8) 운영 상태 (관리자 엔드포인트용)
// ─────────────────────────────────────────────────────────────────────────────

export interface LadderStatus {
    period: string;
    renewsAt: string;
    spentUsd: number;
    capUsd: number;
    remainingUsd: number;
    overCap: boolean;
    /** 실제 잔액 기준점 주기·등급별 정지선·경보 금액(lib/ai/creditCycle) — capUsd 는 일반(standard) 정지선 */
    cycle: ReturnType<typeof describeCycle>;
    allowlist: string[];
    killSwitch: string | null;
    /** 깊이 지시문 끄기 스위치(용도 배열 JSON 또는 '*') · Sonnet 단 끄기 · 오늘(UTC) Sonnet 크레딧 지출 */
    depthOff: string | null;
    sonnetOff: string | null;
    sonnetTodayUsd: number;
    depth: Record<string, boolean>;
    sonnet: Record<string, { dailyCapUsd: number; warmDailyCapUsd?: number }>;
    /** 오늘(UTC) Sonnet 중 예열 몫 · 예열 몫 분리가 켜져 있는가 */
    sonnetWarmTodayUsd: number;
    warmSeparation: boolean;
    captureOn: boolean;
    keyConfigured: boolean;
    breakers: Record<string, string | null>;
    /** [2026-11-07] OpenAI 단 — 용도별 모델·이번 달(UTC) 원장·연성 상한·끄기 스위치·키 유무 */
    openai: { purposes: Record<string, string>; month: string; spentUsd: number; capUsd: number; off: string | null; keyConfigured: boolean };
}

/**
 * [2026-10-12] 오늘(UTC 날짜) Sonnet 에 쓴 크레딧($) — 저장소 값을 «지금» 읽는다(상태 캐시 30초를 거치지 않는다).
 * 딥 분석 예열(/api/cron/ai-warm)이 «일일 상한의 50% 안에서만» 돌고 나머지를 사용자 몫으로 남기는 데 쓴다.
 */
export async function sonnetSpentTodayUsd(deps?: Partial<LadderDeps>): Promise<number> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    const n = Number(await d.store.get(K.sonnetDay(dayId(d.now()))));
    return Number.isFinite(n) ? n : 0;
}

/** [2026-10-12] 오늘(UTC) Sonnet 중 예열이 쓴 크레딧($) — 예열 크론이 자기 몫(warmDailyCapUsd) 안에서만 도는 데 쓴다. 저장소 값을 바로 읽는다. */
export async function sonnetWarmSpentTodayUsd(deps?: Partial<LadderDeps>): Promise<number> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    return sonnetWarmSpentToday(d);
}

/** [2026-10-12] 예열 몫 분리가 지금 켜져 있나(DeepAnalysis 설정 기준) — 예열 크론이 어느 상한 규칙으로 돌지 정한다 */
export async function warmSeparationOn(deps?: Partial<LadderDeps>): Promise<{ on: boolean; warmCapUsd: number }> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    const sonnet = d.allowlist().DeepAnalysis?.sonnet;
    return { on: await warmSepActive(sonnet, d), warmCapUsd: sonnet?.warmDailyCapUsd ?? 0 };
}

export async function ladderStatus(deps?: Partial<LadderDeps>): Promise<LadderStatus> {
    const d: LadderDeps = { ...defaultDeps(), ...(deps || {}) };
    const now = d.now();
    const cycle = await currentCycle(d.store, now);
    const period = cycle.id;
    const spent = (await cycleSpentUsd(d.store, cycle)).total;
    const cap = tierStopUsd('standard', cycle.amountUsd);
    const breakers: Record<string, string | null> = {};
    for (const id of ['a55', 'a55s', 'oa', 'b55i', 'b55m']) {
        const until = Number(await d.store.get(K.breaker(id)));
        breakers[id] = Number.isFinite(until) && until > now ? new Date(until).toISOString() : null;
    }
    return {
        period, renewsAt: new Date(cycle.endsMs).toISOString(),
        spentUsd: Math.round(spent * 10000) / 10000, capUsd: cap, remainingUsd: Math.round((cap - spent) * 10000) / 10000,
        overCap: spent >= cap, cycle: describeCycle(cycle), allowlist: Object.keys(d.allowlist()), killSwitch: await d.store.get(K.off),
        depthOff: await d.store.get(K.depthOff), sonnetOff: await d.store.get(K.sonnetOff),
        sonnetTodayUsd: Math.round((Number(await d.store.get(K.sonnetDay(dayId(now)))) || 0) * 10000) / 10000,
        sonnetWarmTodayUsd: Math.round((await sonnetWarmSpentToday(d)) * 10000) / 10000,
        warmSeparation: await warmSepActive(d.allowlist().DeepAnalysis?.sonnet, d),
        depth: Object.fromEntries(Object.entries(d.allowlist()).filter(([, c]) => c.depth).map(([k]) => [k, true])),
        sonnet: Object.fromEntries(Object.entries(d.allowlist()).filter(([, c]) => c.sonnet).map(([k, c]) => [k, { dailyCapUsd: c.sonnet!.dailyCapUsd, ...(c.sonnet!.warmDailyCapUsd ? { warmDailyCapUsd: c.sonnet!.warmDailyCapUsd } : {}) }])),
        captureOn: !!(await d.store.get(K.capOn)), keyConfigured: !!d.anthropicKey(), breakers,
        openai: {
            purposes: Object.fromEntries(Object.entries(d.allowlist()).filter(([, c]) => c.openai).map(([k, c]) => [k, c.openai!.primaryWhen ? `${c.openai!.model} (after a55) · ${c.openai!.primaryModel ?? c.openai!.model} (primary when prompt has «${c.openai!.primaryWhen}»)` : `${c.openai!.model}${c.openai!.primary ? ' (primary)' : ''}`])),
            month: oaMonthId(now), spentUsd: Math.round((Number(await d.store.get(OA_KEYS.cost(oaMonthId(now)))) || 0) * 10000) / 10000,
            capUsd: oaMonthlyCapUsd(), off: await d.store.get(OA_KEYS.off), keyConfigured: !!d.openaiKey?.(),
        },
    };
}
