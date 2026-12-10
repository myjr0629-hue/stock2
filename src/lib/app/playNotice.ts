import type { PlayNoticeArm } from './funnelSchema';
import { HARD_GATE_MARKED_AT_KEY } from './hardGateDelay';
import { FIRST_RUN_KEY } from '@/services/interstitialFirstRun';
import { fetchResponseWithDeadline } from './requestDeadline';

export const PLAY_NOTICE_COPY = {
  ko: '무료 체험을 시작할 때 Google Play가 결제 수단을 확인합니다. 7일 안에 해지하면 청구되지 않습니다.',
  en: "Google Play checks your payment method when the free trial starts. Cancel within 7 days and you won't be charged.",
  ja: '無料体験の開始時にGoogle Playがお支払い方法を確認します。7日以内に解約すれば請求されません。',
};

const armKey = 'signumhq.playNotice.arm.v1';

export function assignPlayNotice(store: Pick<Storage, 'getItem' | 'setItem'>): PlayNoticeArm {
  try {
    const saved = store.getItem(armKey);
    if (saved === 'c' || saved === 't') return saved;
    const stamp = store.getItem(HARD_GATE_MARKED_AT_KEY) ?? store.getItem(FIRST_RUN_KEY);
    let hash = 2166136261;
    if (stamp) {
      for (let i = 0; i < stamp.length; i++) hash = Math.imul(hash ^ stamp.charCodeAt(i), 16777619);
    } else {
      // 설치 시각 표식 도입 전 기기도 배정값만 보존한다.
      hash = crypto.getRandomValues(new Uint32Array(1))[0];
    }
    const arm = hash & 1 ? 't' : 'c';
    store.setItem(armKey, arm);
    return store.getItem(armKey) === arm ? arm : 'c';
  } catch { return 'c'; }
}

export async function readPlayNoticeArm(): Promise<PlayNoticeArm | undefined> {
  try {
    const res = await fetchResponseWithDeadline('/api/app/play-notice', 2000, { cache: 'no-store' });
    if (res.ok && (await res.json())?.on === true) {
      try { return assignPlayNotice(window.localStorage); } catch { return 'c'; }
    }
  } catch { /* 조회 실패는 꺼짐 */ }
}
