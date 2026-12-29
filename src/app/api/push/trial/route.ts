// ============================================================================
// POST /api/push/trial — 앱이 «체험 상태»를 보고한다(D-2 푸시용, 2026-11-11 · lib/app/trialPushReport)
//   본문: { token, rcUid, platform, locale, expiresAt, willRenew, periodType, store } — rcUid = RC 앱 사용자 ID(원문 저장 안 함 · 해시로 묶음만).
//         { token, clear: true } — 체험이 아니게 됐다(유료·평생 전환·만료) → 대상·기록 삭제.
//   이미 등록된 푸시 토큰(push:tokens:<token>)만 받는다 · 토큰당 5초에 한 번.
//   갱신 꺼진 체험이면 발송 대상 목록(만료 시각 정렬)에 넣고, 다시 켰으면 뺀다. 발송은 /api/cron/trial-push.
//   ★11/12 야간 검토 ②: 대상에 «넣는» 보고는 RevenueCat 에서 직접 확인한다(lib/push/trialVerify — 공개 키 GET /v1/subscribers ·
//     IP·고객·전체 예산). RC 가 «체험 중 · 갱신 꺼짐»이라고 답할 때만, 만료 시각도 RC 값으로 넣는다. RC 고객 하나 = 토큰 하나.
//     RC 를 못 읽으면(장애·예산 초과) 넣지 않는다(stored:false → 기기가 다음 진입에 다시 보낸다). 빼는 보고(갱신 켬·해제)는 확인 없이 받는다.
//   ★11/19 갱신 켠 체험도 rcUid 가 오면 RC 로 확인해 «확인된 기록»(RC 시작·만료 시각)으로 쓰고 가치 알림 목록(push:trial:value)에 넣는다
//     (lib/push/trialValuePush — 3일째·6일째). D-2 대상에서 빼는 일은 RC 를 부르기 «전에» 먼저 한다(RC 장애·잠금이어도 빠짐 · stored:false 로 기기가 다음 진입에 다시).
//   남용 상한: 발송은 토큰당 25일에 한 통(push:trial:sent:<token>) — 만료일을 바꿔 보고해도 다시 가지 않는다.
//   응답 stored:true 일 때만 기기가 «보냈음»을 기록한다(토큰 등록보다 먼저 와 건너뛰면 다음 실행에 다시 보낸다).
// ============================================================================
import { NextRequest, NextResponse } from 'next/server';
import { Redis } from '@upstash/redis';
import { devKey } from '@/lib/signals/plan';
import { NEWBIE_D2_MAX_AGE_H, NEWBIE_D2_SKIP_KEY } from '@/lib/push/newbieD2';
import { TRIAL_PUSH_DUE_ZSET, TRIAL_PUSH_KEY, TRIAL_PUSH_RL_KEY, sanitizeTrialReport, trialPushWanted, validPushToken, type TrialPushRecord } from '@/lib/push/trialPush';
import { enqueueBilling } from '@/lib/push/billingPush';
import { TRIAL_VALUE_ZSET } from '@/lib/push/trialValuePush';
import { RC_UID_RE, TRIAL_PUSH_OWNER_KEY, TRIAL_PUSH_UID_KEY, trialUidHash, verifyTrialWithRc, type TrialVerifyStore } from '@/lib/push/trialVerify';
import { clientIpFrom } from '@/lib/guruLens/proAccess';
import { bindValue, boundToken, DROP_IF_OWNER_LUA, DROP_LUA, TRIAL_PUSH_SEQ_KEY, TRIAL_PUSH_SEQ_TTL_S, TRIAL_PUSH_UIDSEQ_KEY, UNLOCK_LUA, WRITE_UNVERIFIED_LUA, WRITE_VERIFIED_LUA } from '@/lib/push/trialPushLua';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const redis = Redis.fromEnv();
const KEEP_AFTER_EXPIRY_S = 7 * 86400;
const verifyStore: TrialVerifyStore = {
  incr: async (keys, ttl) => {
    const p = redis.pipeline();
    for (const k of keys) { p.incr(k); p.expire(k, ttl); }
    const out = (await p.exec()) as unknown[];
    return keys.map((_, i) => Number(out[i * 2]));
  },
};
const SEQ_TTL = String(TRIAL_PUSH_SEQ_TTL_S);
/** 토큰의 대상·기록·주인을 한 번에 지운다(해제 · RC 에 체험 없음) — 더 늦게 시작한 요청이 이미 썼으면 아무것도 안 한다 */
const dropToken = (token: string, now: number, skipNewbieD2 = false) => redis.eval(DROP_LUA,
  [TRIAL_PUSH_DUE_ZSET, TRIAL_PUSH_KEY(token), TRIAL_PUSH_OWNER_KEY(token), TRIAL_PUSH_SEQ_KEY(token),
    ...(skipNewbieD2 ? [NEWBIE_D2_SKIP_KEY(devKey(token))] : [])],
  [token, String(now), SEQ_TTL, String(NEWBIE_D2_MAX_AGE_H * 3600)]);
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest) {
  try {
    if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'too large' }, 413);
    const body = await req.json().catch(() => null);
    const now = Date.now();
    const token = body && typeof body.token === 'string' ? body.token.trim() : '';
    if (!validPushToken(token)) return json({ error: 'bad request' }, 400);
    const tokenRaw = await redis.get(`push:tokens:${token}`);
    if (!tokenRaw) return json({ ok: true, stored: false, skipped: 'unknown-token' }, 202);
    // 토큰당 5초에 한 번(정상 앱은 하루 몇 번 — 반복 호출 폭주만 막는다. 발송 자체는 토큰당 25일 한 통으로 묶여 있다)
    const first = await redis.set(TRIAL_PUSH_RL_KEY(token), '1', { nx: true, ex: 5 });
    if (first !== 'OK') return json({ ok: true, stored: false, skipped: 'rate-limited' }, 429);
    if (body && body.clear === true) {
      await dropToken(token, now, body.skipNewbieD2 === true);
      return json({ ok: true, stored: true, due: false });
    }
    const rec = sanitizeTrialReport(body, now);
    if (!rec) return json({ error: 'bad request' }, 400);
    const uid = typeof body.rcUid === 'string' ? body.rcUid.trim() : '';
    const adds = trialPushWanted(rec);
    // ★11/19 갱신 켠 체험도 RC 고객 ID 를 보내 오면 RC 로 확인해 «확인된 체험»으로 쓴다(가치 알림 대상 — lib/push/trialValuePush).
    //   D-2 대상에서 빼는 일은 RC 결과와 무관하게 늘 한다(기기의 «갱신 켬»은 믿는다 — 아래 removeUnverified).
    if (adds || (rec.periodType === 'TRIAL' && uid)) {
      // 대상에 넣는 보고 — RC 확인(기기가 보낸 값은 믿지 않는다)
      if (!RC_UID_RE.test(uid)) {
        if (adds) return json({ error: 'bad request' }, 400);
        return await removeUnverified(token, rec, now, true);
      }
      // 빼는 보고(갱신 켬)는 RC 를 부르기 «전에» 먼저 뺀다 — RC 응답을 기다리는 사이 D-2 크론이 옛 대상에 보내지 않게(관문 11192141 ①).
      //   RC 가 체험이라고 하면 아래에서 같은 요청 시각(now)으로 확인된 기록을 덮어쓴다(순서표 now ≤ now 통과)
      if (!adds) await writeUnverified(token, rec, now);
      // RC 고객당 한 번에 하나(확인 → 옛 토큰 빼기 → 묶기 → 넣기를 고객 단위로 줄 세운다 — 관문 11121015 ②). 못 잡으면 429(기기가 6초 뒤 다시)
      //   빼는 보고(갱신 켬)는 이미 뺐으니 stored:false 로 끝낸다(기기가 다음 진입에 다시 보내 확인된 기록으로 바꾼다)
      const lockKey = `push:trial:uidlock:${trialUidHash(uid)}`;
      const lockId = `${token.slice(0, 16)}:${now}`;
      if ((await redis.set(lockKey, lockId, { nx: true, ex: 15 })) !== 'OK') {
        if (!adds) return json({ ok: true, stored: false, due: false, skipped: 'busy' });
        return json({ ok: true, stored: false, skipped: 'busy' }, 429);
      }
      try {
        return await addVerified(req, token, uid, rec, now);
      } finally {
        await redis.eval(UNLOCK_LUA, [lockKey], [lockId]).catch(() => {});
      }
    }
    // 빼는 보고(갱신 켬 · 체험 아님) — 확인 없이 받는다(발송을 줄이기만 한다)
    return await removeUnverified(token, rec, now, true);
  } catch (e) {
    console.error('[Push Trial]', e);
    return json({ error: 'Internal error' }, 500);
  }
}

/** 빼는 보고(갱신 켬 · 체험 아님)를 확인 없이 쓴다 — 기록(미확인)을 쓰고 D-2 대상·주인 표식을 뺀다. stored=false 면 기기가 다음 진입에 다시 보낸다 */
async function removeUnverified(token: string, rec: TrialPushRecord, now: number, stored: boolean) {
  await writeUnverified(token, rec, now);
  return json({ ok: true, stored, due: false, ...(stored ? {} : { skipped: 'unverified' }) });
}
function writeUnverified(token: string, rec: TrialPushRecord, now: number) {
  const ttl = Math.ceil((rec.expiresAt - now) / 1000) + KEEP_AFTER_EXPIRY_S;
  return redis.eval(WRITE_UNVERIFIED_LUA, [TRIAL_PUSH_KEY(token), TRIAL_PUSH_DUE_ZSET, TRIAL_PUSH_OWNER_KEY(token), TRIAL_PUSH_SEQ_KEY(token)], [JSON.stringify(rec), String(ttl), token, String(now), SEQ_TTL]);
}

/** 대상에 넣는 보고 — RC 확인 뒤 RC 값으로 쓴다(고객 잠금 안에서만 부른다).
 *  ★11/19 기기가 «갱신 켬»을 보고한 체험(빼는 보고)도 여기로 온다: RC 를 못 읽으면 예전처럼 확인 없이 빼고(stored:false),
 *  RC 가 체험이라고 하면 확인된 기록으로 쓰되 갱신 여부는 기기 값(켬)을 따른다(D-2 대상에 넣지 않는다 — 예전과 같은 결과). */
async function addVerified(req: NextRequest, token: string, uid: string, rec: TrialPushRecord, now: number) {
  const adds = trialPushWanted(rec);
  const v = await verifyTrialWithRc(uid, rec.platform, clientIpFrom(req.headers), {
    store: verifyStore, keys: { ios: process.env.NEXT_PUBLIC_RC_IOS_KEY, android: process.env.NEXT_PUBLIC_RC_ANDROID_KEY },
  });
  // 빼는 보고는 RC 호출 «전에» 이미 뺐다(writeUnverified) — RC 를 못 읽으면 stored:false 로 끝낸다(다음 진입에 다시)
  if (!adds && (v.kind === 'limited' || v.kind === 'unavailable')) return json({ ok: true, stored: false, due: false, skipped: 'unverified' });
  if (v.kind === 'limited') return json({ ok: true, stored: false, skipped: 'rate-limited' }, 429);
  if (v.kind === 'unavailable') return json({ ok: true, stored: false, skipped: 'unverified' }, 503);
  const storeOk = v.kind === 'trial' && (v.trial.store === 'APP_STORE' ? rec.platform === 'ios' : rec.platform === 'android');
  if (v.kind === 'not_trial' || !storeOk) {
    // RC 에 체험이 없다(유료·만료·없는 고객·다른 스토어) → 대상·기록에서 뺀다
    await dropToken(token, now);
    return json({ ok: true, stored: true, due: false, verified: false });
  }
  const trial = (v as Extract<typeof v, { kind: 'trial' }>).trial;
  const uh = trialUidHash(uid);
  const out: TrialPushRecord = {
    ...rec, expiresAt: trial.expiresAt, willRenew: adds ? trial.willRenew : true, periodType: trial.periodType, store: trial.store, verified: true,
    ...(typeof trial.startedAt === 'number' ? { startedAt: trial.startedAt } : {}),
    ...(trial.billingIssue ? { billingIssue: true as const } : {}),
  };
  const ttl = Math.max(60, Math.ceil((out.expiresAt - now) / 1000) + KEEP_AFTER_EXPIRY_S);
  const uidKey = TRIAL_PUSH_UID_KEY(uh);
  const prevTok = boundToken(await redis.get(uidKey));
  // 주인 표식 · 기록 · 고객→토큰 묶음 · 대상 목록을 «한 번에» 쓴다 — 늦게 끝난 다른 고객 요청이 주인과 기록을 서로 다른 고객으로 엇갈리게 하지 못한다(관문 11121033)
  //   늦게 시작한 다른 요청(같은 토큰의 해제·갱신 켬, 같은 고객의 다른 토큰)이 이미 썼으면 쓰지 않는다(순서표 — 관문 11121052 ①③)
  const due = trialPushWanted(out);
  const wrote = await redis.eval(WRITE_VERIFIED_LUA, [TRIAL_PUSH_OWNER_KEY(token), TRIAL_PUSH_KEY(token), TRIAL_PUSH_DUE_ZSET, uidKey, TRIAL_PUSH_SEQ_KEY(token), TRIAL_PUSH_UIDSEQ_KEY(uh)],
    [uh, JSON.stringify(out), String(ttl), String(out.expiresAt), due ? '1' : '0', token, String(now), SEQ_TTL, bindValue(token)]);
  if (Number(wrote) !== 1) return json({ ok: true, stored: false, skipped: 'stale' }, 409);
  // ★11/19 가치 알림 대상 목록(점수 = 만료) — 시작 시각이 있는 확인된 체험만. 크론이 보내기 전에 기록·주인·묶음을 다시 확인하므로
  //   늦게 들어간 항목(그 사이 해제)은 건너뛰고 만료 뒤 걷힌다. 실패해도 보고 자체는 성공(다음 날 보고에 다시 넣는다)
  if (typeof out.startedAt === 'number') await redis.zadd(TRIAL_VALUE_ZSET, { score: out.expiresAt, member: token }).catch(() => {});
  // ★12/29 체험 뒤 결제 실패 — D-2 «보냄» 표식과 따로 한 번 알린다(lib/push/billingPush). 실패해도 보고는 성공
  if (trial.billingIssue) await enqueueBilling(redis, uid, out.expiresAt, rec.platform, process.env.RC_COHORT_HMAC_SECRET || '', now).catch(() => {});
  // 옛 토큰 정리(가벼운 청소 — 실패·경합으로 남아도 발송 크론이 «고객의 지금 토큰»에만, 고객당 한 번만 보낸다 · 관문 11121124).
  //   새 토큰을 «쓴 뒤에만» 옛 토큰을 대상에서 뺀다(거절된 옛 요청이 남의 대상을 지우지 않게 — 관문 11121105).
  //   옛 토큰의 주인이 지금도 이 고객이고 그 토큰에 더 새 쓰기가 없을 때만, 확인과 삭제를 한 번에(Lua — 관문 11121018 ②·11121021 ①)
  if (typeof prevTok === 'string' && prevTok && prevTok !== token) {
    await redis.eval(DROP_IF_OWNER_LUA, [TRIAL_PUSH_OWNER_KEY(prevTok), TRIAL_PUSH_DUE_ZSET, TRIAL_PUSH_KEY(prevTok), TRIAL_PUSH_SEQ_KEY(prevTok)], [uh, prevTok, String(now), SEQ_TTL]);
  }
  return json({ ok: true, stored: true, due, verified: true });
}
