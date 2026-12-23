// ============================================================================
// 인텔 섹터 응답 캐시(perf:intel-fast:v1:<섹터>) — 무거운 라우트(/api/intel/fast)와 가벼운 라우트(/api/intel/fast-all)가
// «같은 규칙»으로 읽고 쓰도록 키·세션 칸·신선도를 한곳에 둔다. 서버 전용이지만 import 는 없다(순수 함수) —
// 가벼운 라우트의 콜드스타트가 무거운 모듈(벤더·AWS·티커 라우트)을 끌어오지 않게 하려는 분리다.
// ============================================================================
import { isCurrentDailyRsiDate } from '@/lib/dailyRsi';
import { GAMMA_MODEL_VERSION } from '@/lib/gammaModel';
import { etDateOf, sessionCloseMinutes } from '@/lib/marketCalendar';

export const INTEL_FAST_SECTORS = [
    'm7', 'physical_ai', 'silicon_core', 'power_matrix', 'bio_pulse',
    'cyber_shield', 'orbit_defense', 'quantum_edge', 'fintech_pulse', 'cloud_fortress',
] as const;

export const INTEL_FAST_STORE_TTL_SEC = 12 * 3600;

/**
 * 저장 키. app=true(앱 전용 응답: GEX·P/C 를 DynamoDB 최신 행 한 곳에서 읽는다 — 아래 route 주석)는 «별도 키»다 —
 * 웹 SSR·옛 앱 경로(app 없음)의 저장본과 모양·의미가 달라 같은 키를 쓰면 서로의 값을 읽는다(프리뷰와 운영은 Redis 하나).
 */
export const intelFastKey = (sector: string, app = false): string => (app ? `perf:intel-fast:app1:g${GAMMA_MODEL_VERSION}:${sector}` : `perf:intel-fast:v1:g${GAMMA_MODEL_VERSION}:${sector}`);

/** ET «세션 칸» — 시각만으로 정한다(벤더 호출 없음). 칸이 바뀌면 저장본은 쓰지 않는다. */
export function etPhase(now = Date.now()): { key: string; open: boolean } {
    const et = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const hm = et.getHours() * 60 + et.getMinutes();
    const dow = et.getDay();
    const date = etDateOf(now);
    const closeMinutes = sessionCloseMinutes(date);
    const phase = hm >= 240 && hm < 570 ? 'pre' : hm >= 570 && hm < closeMinutes ? 'reg' : hm >= closeMinutes && hm < 1200 ? 'post' : 'night';
    // 야간 칸(20:00~다음 날 04:00)은 «저녁이 시작된 날짜»로 이름 붙인다 — 자정(ET)에 칸이 바뀌어 저장본이 통째로 못 쓰이는 일이 없게
    // (한국 13:00 = ET 00:00. 이름이 날짜로 갈리면 그 직후 첫 사용자가 10곳을 예전 경로로 받는다)
    const keyDate = hm < 240 ? etDateOf(now - 86_400_000) : date;
    // 주말·휴장일에는 칸이 «열려 있는 시각»이어도 값이 안 움직인다 → open 은 평일만(휴장 평일은 신선 기준이 빡빡할 뿐 틀리지 않는다)
    return { key: `${keyDate}:${phase}`, open: phase !== 'night' && dow >= 1 && dow <= 5 };
}

/**
 * 신선(그대로 응답) · 허용 나이(이 안이면 정상본을 먼저 주고 뒤에서 갱신) — 장중 20초/10분, 장외 5분/12시간.
 * ★ [2026-10-07 신선도 감사] 앱 전용 응답(app=true)은 장외에도 허용 나이를 30분으로 묶는다. 예전 12시간은 «옵션 수집·구조 빌드 직후(한국 06시 무렵) 값»이
 *   그 뒤 12시간 동안 «지금 값»으로 나갈 수 있는 길이었다(워머가 5~20분마다 구워 실제로는 드물었지만 상한이 없었다). 30분을 넘으면 요청 안에서 새로 계산한다.
 *   속도 이득은 그대로다 — 워머(cron/app-warm)가 5~20분마다 구워 두므로 보통은 신선·즉시 응답.
 */
export function intelFastWindow(open: boolean, app = false): { fresh: number; maxStale: number } {
    if (app) return open ? { fresh: 20_000, maxStale: 10 * 60_000 } : { fresh: 5 * 60_000, maxStale: 30 * 60_000 };
    return open ? { fresh: 20_000, maxStale: 10 * 60_000 } : { fresh: 5 * 60_000, maxStale: 12 * 3600_000 };
}

export interface IntelFastEnvelope { at: number; phase: string; body: any; /** 종목별 RSI 가 어느 거래일까지의 일봉으로 계산됐나 */ rsiDates?: Record<string, string>; /** 직전 저장본에서 이은 가격이 «처음» 저장된 시각(종목별) */ priceAt?: Record<string, number> }

/**
 * RSI 는 완료된 거래일의 일봉으로만 바뀐다. 일봉 조회가 한 번 실패해 이번 계산이 비면, 직전 봉투의 값을 그 계산일이 아직 유효할 때만 잇는다
 * (계산일은 새로 찍지 않고 그대로 옮긴다). body 를 고치고 종목별 계산일을 돌려준다.
 */
export function carryRsi(body: any, prev: IntelFastEnvelope | null | undefined, sessionDate: string): Record<string, string> {
    const dates: Record<string, string> = {};
    const before = new Map<string, any>((Array.isArray(prev?.body?.data) ? prev!.body.data : []).map((q: any) => [q?.ticker, q?.rsi]));
    for (const q of Array.isArray(body?.data) ? body.data : []) {
        if (q?.rsi != null) { dates[q.ticker] = sessionDate; continue; }
        const date = prev?.rsiDates?.[q?.ticker], rsi = before.get(q?.ticker);
        if (typeof rsi === 'number' && isCurrentDailyRsiDate(date, sessionDate)) { q.rsi = rsi; dates[q.ticker] = date!; }
    }
    return dates;
}

/**
 * 정규장 가격을 확인하지 못한 종목(body.meta.unverified)만 «같은 세션 칸»의 직전 저장본 가격을 잇는다 — 0 대신 이전 값(2026-12-24).
 * 처음 저장된 시각을 옮겨 적어 여러 번 이어도 허용 나이(maxStale)를 넘지 않는다. body 를 고치고 이은 종목의 시각을 돌려준다(없으면 null).
 */
export function carryPrices(body: any, prev: IntelFastEnvelope | null | undefined, phaseKey: string, now: number, maxStale: number): Record<string, number> | null {
    const need: string[] = Array.isArray(body?.meta?.unverified) ? body.meta.unverified : [];
    if (!need.length || !prev || prev.phase !== phaseKey || !Array.isArray(prev.body?.data)) return null;
    const at: Record<string, number> = {};
    for (const q of body.data) {
        const old = need.includes(q?.ticker) ? prev.body.data.find((x: any) => x?.ticker === q.ticker) : null;
        const since = Number(prev.priceAt?.[q?.ticker] ?? prev.at);
        if (!(old?.price > 0) || old.missingFields?.includes('changePct') || !(now - since >= 0 && now - since <= maxStale)) continue;
        for (const k of ['price', 'changePct', 'prevClose', 'volume', 'extendedPrice', 'extendedChangePct', 'extendedLabel']) q[k] = old[k];
        const missing = (q.missingFields || []).filter((f: string) => f !== 'changePct');
        if (missing.length) q.missingFields = missing; else delete q.missingFields;
        at[q.ticker] = since;
    }
    if (!Object.keys(at).length) return null;
    body.data.sort((a: any, b: any) => b.changePct - a.changePct);
    return at;
}

/** 저장본이 «지금 쓸 수 있는가» — 같은 칸 · 성공 본문 · 종목 있음 · 나이가 허용 안 */
export function usableEnvelope(env: IntelFastEnvelope | null | undefined, phaseKey: string, now: number, maxStale: number): { age: number } | null {
    if (!env || env.phase !== phaseKey || !env.body?.success || !Array.isArray(env.body.data) || env.body.data.length === 0) return null;
    const age = now - Number(env.at);
    if (!Number.isFinite(age) || age < 0 || age > maxStale) return null;
    return { age };
}
