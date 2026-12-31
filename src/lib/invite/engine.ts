/**
 * 추천 보상 엔진 — 2026-10-14 (브랜치 feat/viral-loop). 서버 전용(레디스·node:crypto).
 *
 * 흐름(받은 쪽 «클릭» → «설치·실행» 매칭 → 초대자 «보상»):
 *   ① 터치   /app?from=gift|share_*&ref=<초대 id> 를 «폰»에서 «사람»이 연다 → 방문자 IP 해시+기기 종류 칸에 «누구 링크였나»를 72시간 적는다.
 *   ② 도착   앱을 «새로 설치해 처음 실행»하면(첫 안내를 마치기 전 실행) 앱이 /api/invite/arrive 를 한 번 부른다 → 같은 IP 해시+기기 종류의 터치가 있으면
 *           «그 초대자의 친구가 왔다»고 본다 → 초대자에게 보상 1건(크레딧)을 적립한다. 정확한 IP 터치가 없으면 «같은 /24(v6 /48)»의 가장 최근 터치로 한 번 더 찾는다(loose — 이동통신 CGNAT 는
 *           같은 사람의 연결도 요청마다 다른 공인 IP 로 나갈 수 있다: 2026-10-14 운영 실측). 느슨한 매칭은 대역 내 72시간 ref가 하나뿐이고 터치가 30분 이내일 때만 적립하며 지표에 따로 센다(share:matchloose).
 *   ③ 선물함 초대자가 앱을 열면 /api/invite/inbox 가 «쌓인 크레딧»을 번호로 바꿔 준다(애플 일회용 · Play 일회용 — 기존 오퍼만, 새 가격·새 오퍼 없음).
 *           번호는 «조회할 때» 뽑는다(그 사람의 기기 종류에 맞는 풀에서) — 적립 때 뽑으면 아이폰 초대자에게 안드 번호가 갈 수 있다.
 * 친구 쪽 보상(PRO 1개월)은 «설치 전» 쿠폰 화면이 이미 준다(/app?code=… → 아이폰 애플 코드 · 안드 개인 번호) — 이 엔진은 «초대자 보상»만 다룬다.
 *
 * 부정 방지(전부 서버가 센다 — 클라이언트 값은 믿지 않는다):
 *   · 같은 기기: 열쇠(key)→ref 한 칸당 «도착»은 평생 1회(arr:<내 ref> SET NX). 앱 데이터를 지우면 새 기기로 본다 — 그래서 아래 IP·하루 상한이 받친다.
 *   · 같은 IP: 한 IP 해시는 30일에 «보상이 적립되는 도착» 1회(ipc:<해시> SET NX).
 *   · 자기 초대: 터치의 ref 가 내 ref 와 같으면 적립하지 않는다.
 *   · 초대자별 상한: 평생 3건(cnt:<ref>) — 애플 오퍼는 신규·만료 사용자만 쓸 수 있어 그 이상은 의미가 없다.
 *   · 하루 상한: 전체 적립 하루(ET) 25건(day:<날짜>) — 풀이 한꺼번에 새지 않게.
 *   · 풀: 애플 일회용은 전용 풀(promo:inv:pool:ios), 안드 Play 번호는 친구용 풀(promo:play:pool)을 «남은 수가 60 넘을 때만» 나눠 쓴다(친구 쿠폰이 먼저).
 * 저장소는 Upstash 직접(원자 연산 SPOP·INCR·SET NX 가 필요 — 쿠폰 배정과 같은 이유). 접두사 promo: 는 redisClient 에서 Upstash 전용으로 등록돼 있다.
 *   운영은 promo:inv:*, 미리보기·로컬은 promo:pv:inv:* — 시험 풀이 진짜 번호를 건드리지 않게.
 * 개인정보: IP 원문은 저장하지 않는다 — 서버 비밀값을 열쇠로 한 HMAC 앞 24자(되돌릴 수 없음)만, 72시간(터치)·30일(IP 칸) 뒤 사라진다. 이름·연락처와 연결하지 않는다.
 */
import { PLAY_REWARD_END, couponKeys } from '@/lib/marketing/coupon';
import { normalizeGiftRef } from '@/lib/gift/gift';
import { inviteRefOf, normalizeInviteKey } from './identity';
import { isInviteFrom } from './kinds';
import type { ArriveCreditInput, ArriveCreditResult, ArriveDecision, MintOneInput, MintOneResult } from './atomic';
import type { ArriveClaimDecision, ArriveClaimInput, ArriveClaimResult, VerifyCreditInput, VerifyCreditResult } from './referralAtomic';
import { verifyInviteToken } from './token';

export type Os = 'ios' | 'android';
export const isOs = (x: unknown): x is Os => x === 'ios' || x === 'android';

// ── 상수 ────────────────────────────────────────────────────────────────────
export const TOUCH_TTL_SEC = 72 * 3600;
export const LOOSE_CREDIT_MAX_AGE_MS = 30 * 60_000;
export const IP_CREDIT_TTL_SEC = 30 * 24 * 3600;
export const ARRIVE_TTL_SEC = 400 * 24 * 3600;
export const INVITER_LIFETIME_CAP = 3;
/** 2026-11-13 토큰 귀속 — 확인 대기 기록 수명(친구가 1개월을 시작할 때까지 기다리는 기한) · 초대자 월(ET 달력월) 상한 */
export const CLAIM_TTL_SEC = 7 * 86400;
export const INVITER_MONTHLY_CAP = 3;
export const DAILY_CREDIT_CAP = 25;
/** 안드 초대자 보상은 친구용 Play 풀이 이 수 «이하»로 줄면 멈춘다(친구 쿠폰이 먼저) */
export const ANDROID_REWARD_POOL_RESERVE = 60;

const DAY_TTL = 3 * 24 * 3600;
const LONG_TTL = 400 * 24 * 3600;

/** 키 — 운영 promo:inv:* · 그 밖 promo:pv:inv:* */
export function inviteKeys(vercelEnv: string | undefined = process.env.VERCEL_ENV) {
  const p = vercelEnv === 'production' ? 'promo:inv' : 'promo:pv:inv';
  return {
    touch: (os: Os, ipHash: string) => `${p}:t:${os}:${ipHash}`,
    touchLoose: (os: Os, looseHash: string) => `${p}:tl:${os}:${looseHash}`,   // 같은 /24(v6 /48)에서 «가장 최근 터치» — 정확한 IP 가 안 맞을 때(이동통신 CGNAT)의 보조 칸
    looseRefs: (looseHash: string) => `${p}:tlrefs:${looseHash}`,
    arrived: (selfRef: string) => `${p}:arr:${selfRef}`,
    ipCredit: (ipHash: string) => `${p}:ipc:${ipHash}`,
    day: (day: string) => `${p}:day:${day}`,
    cnt: (ref: string) => `${p}:cnt:${ref}`,        // 평생 적립 수(상한)
    credit: (ref: string) => `${p}:cr:${ref}`,      // 아직 번호로 안 바꾼 크레딧
    friends: (ref: string) => `${p}:fr:${ref}`,     // 매칭된 친구 수(표시용)
    box: (ref: string) => `${p}:box:${ref}`,        // HASH 번호 → {os, at}
    poolIos: `${p}:pool:ios`,                       // SET 애플 일회용(보상 전용)
    poolIosBad: `${p}:pool:ios:bad`,
    // 2026-11-13 토큰 귀속 — 확인 대기 기록(친구 ref 당 1) · 결론 표식 · 같은 RC 고객/거래 1회 · 초대자 월 적립 수(ET 달력월)
    claim: (selfRef: string) => `${p}:clm:${selfRef}`,
    claimDone: (selfRef: string) => `${p}:clmd:${selfRef}`,
    rcUser: (uidHash: string) => `${p}:rcu:${uidHash}`,
    rcTxn: (txHash: string) => `${p}:rctx:${txHash}`,
    month: (ref: string, month: string) => `${p}:mon:${ref}:${month}`,
    tokenIps: (ref: string) => `${p}:tkip:${ref}`,
    claimUid: (selfRef: string) => `${p}:clmu:${selfRef}`,      // 대기 확인용 친구 RC ID 암호문(7일)
    claimProbe: (selfRef: string) => `${p}:clmp:${selfRef}`,     // 이 확인 대기의 «첫 RC 조회» 시각(ms, 7일) — 우리 조회가 만든 RC 고객 판정(referral.PROBE_FRESH_MS)
    pending: (inviterRef: string) => `${p}:pend:${inviterRef}`,  // 초대자별 대기 확인 목록(최대 10, 7일)
    verifyBudget: (kind: string, id: string, w: number) => `${p}:vb:${kind}:${id}:${w}`,
  };
}

// ── 저장소 틈 — 시험은 메모리 가짜로, 운영은 Upstash REST ─────────────────────────
export interface InviteStore {
  /** Entire credit gate, including the arrival marker. No client compensation. */
  arriveCredit(input: ArriveCreditInput): Promise<ArriveCreditResult>;
  /** One pool member + box + credit, committed in one server operation. */
  mintOne(input: MintOneInput): Promise<MintOneResult>;
  /** 2026-11-13 토큰 귀속 도착 — 도착 표식 + (토큰 터치면) 확인 대기 기록을 한 번에. 적립은 하지 않는다. */
  arriveClaim(input: ArriveClaimInput): Promise<ArriveClaimResult>;
  /** 2026-11-13 RC 확인을 통과한 대기 기록 → 초대자 크레딧(월·하루 상한·같은 RC 고객·같은 IP) 한 번에. */
  verifyCredit(input: VerifyCreditInput): Promise<VerifyCreditResult>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<void>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** SET NX EX — 새로 썼으면 true */
  setNx(key: string, value: string, ttlSec: number): Promise<boolean>;
  /** INCR + EXPIRE */
  incr(key: string, ttlSec: number): Promise<number>;
  decr(key: string): Promise<number>;
  spop(key: string): Promise<string | null>;
  sadd(key: string, member: string): Promise<unknown>;
  scard(key: string): Promise<number>;
  /** keepTtl이면 첫 기록의 만료를 유지한다(선물함). */
  hset(key: string, field: string, value: string, ttlSec: number, keepTtl?: boolean): Promise<void>;
  /** 필드 기록·필드 만료·키 만료를 한 트랜잭션으로 적용한다(대역별 ref). */
  hsetExpiring(key: string, field: string, value: string, ttlSec: number): Promise<void>;
  hexists(key: string, field: string): Promise<boolean>;
  hdel(key: string, field: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
}

// ── 사람·출처 판정은 쿠폰 배정과 같은 함수를 쓴다(lib/marketing/couponClaim) — 여기는 «터치 기록 대상»만 정한다 ──

export interface TouchInput { ref: unknown; from: string | null; os: 'ios' | 'android' | 'desktop'; ipHash: string | null; /** 앞 3칸 해시(있으면 보조 칸에도 적는다) */ looseHash?: string | null; human: boolean; now?: number; vercelEnv?: string;
  /** 2026-11-13 링크의 inv(서명된 초대 토큰) — 서명·만료·ref 가 맞을 때만 터치에 초대자 RC 태그(u)를 적는다 */
  inv?: unknown; tokenSecret?: string }

/** 터치를 적을지 — 초대 태그 + 형식 통과 ref + 폰(아이폰·안드) + 사람 + IP 가 있을 때만. 순수 판정(쓰기 없음). */
export function touchPlan(i: TouchInput): { ref: string; os: Os; ipHash: string; from: string } | null {
  if (!i.human || !i.ipHash || !isOs(i.os) || !isInviteFrom(i.from)) return null;
  const ref = normalizeGiftRef(i.ref);
  if (!ref) return null;
  return { ref, os: i.os, ipHash: i.ipHash, from: String(i.from) };
}

/** 필드 만료는 저장소가 맡는다. 읽은 뒤 HDEL하면 동시에 갱신된 ref까지 지울 수 있다. */
async function recentLooseRefs(store: InviteStore, key: string, now: number): Promise<Set<string>> {
  const refs = new Set<string>();
  for (const [field, timestamp] of Object.entries(await store.hgetall(key))) {
    const ref = normalizeGiftRef(field);
    const age = now - Number(timestamp);
    if (ref && Number.isFinite(age) && age >= 0 && age < TOUCH_TTL_SEC * 1000) refs.add(ref);
  }
  return refs;
}

/** ① 터치 기록 — 같은 IP·기기 종류의 이전 터치는 덮어쓴다(가장 최근 링크가 이긴다). 실패는 호출자가 삼킨다. */
export async function recordTouch(store: InviteStore, i: TouchInput): Promise<boolean> {
  const plan = touchPlan(i);
  if (!plan) return false;
  const k = inviteKeys(i.vercelEnv);
  const at = i.now ?? Date.now();
  const claims = i.inv && i.tokenSecret ? verifyInviteToken(i.inv, i.tokenSecret, at) : null;
  const u = claims && claims.ref === plan.ref ? claims.u : null;
  const val = JSON.stringify(u ? { r: plan.ref, f: plan.from, at, u } : { r: plan.ref, f: plan.from, at });
  await store.set(k.touch(plan.os, plan.ipHash), val, TOUCH_TTL_SEC);
  if (i.looseHash) {
    // ref당 한 필드만 갱신한다. 다른 ref의 72시간 만료는 연장하지 않는다.
    await store.hsetExpiring(k.looseRefs(i.looseHash), plan.ref, String(at), TOUCH_TTL_SEC);
    await store.set(k.touchLoose(plan.os, i.looseHash), val, TOUCH_TTL_SEC);
  }
  return true;
}

// ── ② 도착 ──────────────────────────────────────────────────────────────────
export type ArriveOutcome =
  | { matched: false; reason: 'bad' | 'again' | 'none' | 'self'; /** requireToken 재시도: 이미 확인 대기가 있다 */ claim?: true }
  | { matched: true; credited: false; reason: 'ip' | 'inviter_cap' | 'day_cap' | 'loose_ambiguous'; from: string; inviterRef: string; loose?: boolean }
  /** 2026-11-13 requireToken: 'claimed' = 토큰 귀속 확인 대기 기록을 남겼다(적립은 RC 확인 뒤 /api/invite/verify) · 'legacy' = 토큰 없는 옛 링크(보상 없음) */
  | { matched: true; credited: false; reason: 'claimed' | 'legacy'; from: string; inviterRef: string; loose?: boolean }
  | { matched: true; credited: true; from: string; inviterRef: string; loose?: boolean };

/** ET 날짜(YYYY-MM-DD) — 하루 상한·지표 칸의 기준(다른 집계와 같은 시계) */
export function etDay(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

export async function arrive(store: InviteStore, i: { key: unknown; os: unknown; ipHash: string | null; /** 앞 3칸 해시 — 정확한 IP 터치가 없을 때만 보조로 찾는다(loose 매칭으로 따로 센다) */ looseHash?: string | null; now?: number; vercelEnv?: string;
  /** 2026-11-13 true(운영 라우트) = IP 매칭만으로는 적립하지 않는다 — 토큰 터치면 «확인 대기»만 남기고, RC 신규 고객 확인(verifyClaim)이 적립한다 */
  requireToken?: boolean;
  /** 앱이 첫 실행 때 도착을 «처음 보내려던» 시각(ms) — 재시도로 늦게 닿아도 첫 실행 시각을 남기려고. 서버가 [클릭, 지금]으로 자른다 */
  firstRunAt?: unknown }): Promise<ArriveOutcome> {
  const key = normalizeInviteKey(i.key);
  if (!key || !isOs(i.os) || !i.ipHash) return { matched: false, reason: 'bad' };
  const now = i.now ?? Date.now();
  const k = inviteKeys(i.vercelEnv);
  const selfRef = inviteRefOf(key);

  // Touch reads happen before the atomic gate: failed reads must not consume arrival.
  let raw = await store.get(k.touch(i.os, i.ipHash));
  let loose = false;
  if (!raw && i.looseHash) { raw = await store.get(k.touchLoose(i.os, i.looseHash)); loose = !!raw; }
  let touch: { r?: unknown; f?: unknown; at?: unknown; u?: unknown } | null = null;
  try { touch = raw ? JSON.parse(raw) : null; } catch { touch = null; }
  const inviterRef = normalizeGiftRef(touch?.r);
  const from = typeof touch?.f === 'string' && isInviteFrom(touch.f) ? touch.f : null;
  const at = typeof touch?.at === 'number' ? touch.at : 0;
  let decision: ArriveDecision = 'eligible';
  if (!inviterRef || !from || !Number.isFinite(at) || now < at || now - at >= TOUCH_TTL_SEC * 1000) decision = 'none';
  else if (loose) {
    const recent = await recentLooseRefs(store, k.looseRefs(i.looseHash!), now);
    if (recent.size !== 1 || !recent.has(inviterRef) || now - at > LOOSE_CREDIT_MAX_AGE_MS) decision = 'loose_ambiguous';
  }
  if (decision === 'eligible' && inviterRef === selfRef) decision = 'self';
  const ref = inviterRef || selfRef;
  if (i.requireToken) {
    const u = typeof touch?.u === 'string' && /^[0-9a-f]{16}$/.test(touch.u) ? touch.u : null;
    const d: ArriveClaimDecision = decision === 'eligible' ? (u ? 'claim' : 'legacy') : decision;
    // arr = 실제 첫 실행 시각 — 앱이 보낸 «처음 보내려던 시각»을 [클릭, 지금] 안으로 자른 값(재시도가 늦게 성공해도 60분 창이 늦게 시작하지 않게 — 관문 11131233 ①).
    //   앱 값을 못 믿어도 창은 «클릭 시각 + 60분»보다 짧아질 뿐 넓어지지 않는다(referral.rcNewness 가 max(arr, 클릭)을 쓴다).
    const fr = typeof i.firstRunAt === 'number' && Number.isFinite(i.firstRunAt) ? Math.min(now, Math.max(at, i.firstRunAt)) : now;
    const claim = d === 'claim' ? JSON.stringify({ r: inviterRef, u, at, arr: fr, os: i.os, f: from, ip: i.ipHash, ...(loose ? { l: 1 } : {}) }) : '';
    const res = await store.arriveClaim({ keys: [k.arrived(selfRef), k.claim(selfRef)], now, decision: d, claim, arriveTtl: ARRIVE_TTL_SEC, claimTtl: CLAIM_TTL_SEC });
    // 응답을 잃고 다시 온 첫 실행 — 대기 기록이 남아 있으면 claim 을 다시 알려 준다(관문 11131202 ③: 앱이 확인을 시작하지 못하는 것 방지)
    if (res === 'again') return (await store.get(k.claim(selfRef))) ? { matched: false, reason: 'again', claim: true } : { matched: false, reason: 'again' };
    if (res === 'none' || res === 'self') return { matched: false, reason: res };
    const m = { from: from!, inviterRef: inviterRef!, ...(loose ? { loose } : {}) };
    return { matched: true, credited: false, reason: res === 'claimed' ? 'claimed' : res, ...m };
  }
  const result = await store.arriveCredit({
    keys: [k.arrived(selfRef), k.ipCredit(i.ipHash), k.cnt(ref), k.day(etDay(now)), k.credit(ref), k.friends(ref)],
    now, decision, inviterRef: ref,
    arriveTtl: ARRIVE_TTL_SEC, ipTtl: IP_CREDIT_TTL_SEC, longTtl: LONG_TTL, dayTtl: DAY_TTL,
    lifetimeCap: INVITER_LIFETIME_CAP, dailyCap: DAILY_CREDIT_CAP,
  });
  if (result === 'again' || result === 'none' || result === 'self') return { matched: false, reason: result };
  const match = { from: from!, inviterRef: inviterRef!, ...(loose ? { loose } : {}) };
  return result === 'credited'
    ? { matched: true, credited: true, ...match }
    : { matched: true, credited: false, reason: result, ...match };
}

// ── ③ 선물함 ────────────────────────────────────────────────────────────────
export interface BoxItem { code: string; os: Os; at: number }
export interface InboxResult {
  /** 지금까지 받은 번호(오래된 순) */
  items: BoxItem[];
  /** 이번 조회에서 새로 뽑힌 번호 수 */
  minted: number;
  /** 아직 번호가 안 된 크레딧(풀이 비었거나 안드 예비분을 지키는 중) */
  waiting: number;
  /** 매칭된 친구 수 */
  friends: number;
}

export const APPLE_ONE_TIME_RE = /^[A-Z0-9]{8,24}$/;
export const PLAY_ONE_TIME_RE = /^[A-Z0-9]{23}$/;

export async function inbox(store: InviteStore, i: { key: unknown; os: unknown; /** false 면 번호를 새로 뽑지 않는다(INVITE_REWARD≠1) — 이미 받은 번호만 */ mint?: boolean; now?: number; vercelEnv?: string }): Promise<InboxResult | null> {
  const key = normalizeInviteKey(i.key);
  if (!key || !isOs(i.os)) return null;
  const now = i.now ?? Date.now();
  const k = inviteKeys(i.vercelEnv);
  const ref = inviteRefOf(key);
  const play = couponKeys(i.vercelEnv).pool;

  // 이전 배포에서 TTL이 연장된 기록도 읽기·추가 전에 항목 시각 기준으로 정리한다.
  const existing = await store.hgetall(k.box(ref));
  for (const [code, value] of Object.entries(existing)) {
    let at: unknown;
    try { at = JSON.parse(value)?.at; } catch { continue; }
    if (typeof at === 'number' && now - at >= LONG_TTL * 1000) await store.hdel(k.box(ref), code);
  }

  let minted = 0;
  if (i.mint !== false) {
    const pool = i.os === 'ios' ? k.poolIos : play;
    for (let n = 0; n < INVITER_LIFETIME_CAP; n++) {
      const result = await store.mintOne({
        keys: [k.credit(ref), pool, `${pool}:bad`, k.box(ref)],
        os: i.os, now, playEnd: PLAY_REWARD_END, reserve: ANDROID_REWARD_POOL_RESERVE, boxTtl: LONG_TTL,
      });
      if (result !== 'minted') break;
      minted++;
    }
  }

  const rawBox = await store.hgetall(k.box(ref));
  const items: BoxItem[] = [];
  for (const [code, v] of Object.entries(rawBox || {})) {
    try {
      const j = JSON.parse(v) as { os?: unknown; at?: unknown };
      if (isOs(j.os) && typeof j.at === 'number') items.push({ code, os: j.os, at: j.at });
    } catch { /* 깨진 칸은 건너뛴다 */ }
  }
  items.sort((a, b) => a.at - b.at);
  const waiting = Math.max(0, Number(await store.get(k.credit(ref))) || 0);
  const friends = Math.max(0, Number(await store.get(k.friends(ref))) || 0);
  return { items, minted, waiting, friends };
}

// ── 설정(켜기·끄기) ──────────────────────────────────────────────────────────
export interface InviteServerConfig {
  /** 공유 단추(앱 안 세 곳)를 그릴지 — 끄기 스위치 INVITE_SHARE_OFF=1 */
  share: boolean;
  /** 초대자 보상(선물함)을 켤지 — INVITE_REWARD=1 */
  rewards: boolean;
}
export function inviteConfig(env: Record<string, string | undefined> = process.env): InviteServerConfig {
  return {
    share: (env.INVITE_SHARE_OFF || '').trim() !== '1',
    rewards: (env.INVITE_REWARD || '').trim() === '1',
  };
}
