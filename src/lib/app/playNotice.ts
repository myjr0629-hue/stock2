import type { PlayNoticeArm } from './funnelSchema';
import { HARD_GATE_MARKED_AT_KEY } from './hardGateDelay';
import { FIRST_RUN_KEY } from '@/services/interstitialFirstRun';
import { fetchResponseWithDeadline } from './requestDeadline';

export const PLAY_NOTICE_COPY = {
  ko: '무료 체험을 시작할 때 Google Play가 결제 수단을 확인합니다.',
  en: 'Google Play checks your payment method when the free trial starts.',
  ja: '無料体験の開始時にGoogle Playがお支払い方法を確認します。',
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

// 한 페이지에서 스위치는 한 번만 읽는다 — 플랜을 오가도 서버를 다시 부르지 않는다(관문 12102003 ⑤).
let switchRead: Promise<boolean> | null = null;
export function resetPlayNoticeSwitchForTest() { switchRead = null; }

async function readSwitch(): Promise<boolean> {
  try {
    const res = await fetchResponseWithDeadline('/api/app/play-notice', 2000, { cache: 'no-store' });
    return res.ok && (await res.json())?.on === true;
  } catch { return false; }
}

export async function readPlayNoticeArm(): Promise<PlayNoticeArm | undefined> {
  switchRead ??= readSwitch();
  if (await switchRead) {
    try { return assignPlayNotice(window.localStorage); } catch { return 'c'; }
  }
}

/** 하드 게이트 같은 회차에서 재마운트돼도 실험 노출은 한 번만(관문 12102003 ②). 회차가 없는 출처는 마운트마다(기존 open 과 같음). */
export const playNoticeSeenRuns = new WeakSet<object>();
