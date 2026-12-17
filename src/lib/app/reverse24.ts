import { useSyncExternalStore } from 'react';
import { HARD_GATE_MARKED_AT_KEY, type HardGateRun } from './hardGateDelay';
import { fetchResponseWithDeadline } from './requestDeadline';
import { ONBOARDED_KEY, PAYWALL_OPEN_KEY, type MiniStore } from './trialAnnounce';

export const REVERSE24_MS = 24 * 3600_000;
const KEY = 'signumhq.app.reverse24.v1';
const DEVICE = 'signumhq.app.reverse24.device.v1';
export const REVERSE24_PERSIST_KEYS = [KEY, DEVICE] as const;
export type ReverseArm = 'r' | 'c';
export type ReverseMoment = 'detail' | 'save' | 'expiry';
type Phase = 'off' | 'control' | 'active' | 'expired' | 'done';
type Record24 = {
  arm: ReverseArm; markedAt: number; startAt: number; enabled: boolean;
  first?: string; moment?: 'detail' | 'save';
  started?: true; earlyDone?: true; expired?: true; expiryDone?: true;
};

// WebView 설치별 익명 ID. 기기 밖에는 배정값만 보낸다.
export function reverseArm(id: string): ReverseArm {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash & 1 ? 'r' : 'c';
}

async function readSwitch(onS1?: () => void) {
  const res = await fetchResponseWithDeadline('/api/app/reverse24', 2000, { cache: 'no-store' });
  const body = res.ok ? await res.json() : null;
  const on = body?.on;
  if (typeof on !== 'boolean') throw new Error('reverse24 switch unavailable');
  if (onS1 && body.s1 === true) { onS1(); return false; }
  return on;
}

export function reversePhase(record: Record24 | null, now: number): Phase {
  if (!record || now < record.startAt) return 'off';
  if (record.arm === 'c') return 'control';
  if (record.expiryDone) return 'done';
  return record.expired || now - record.startAt >= REVERSE24_MS ? 'expired' : 'active';
}

export function createReverse24(enabled = readSwitch, uuid: () => string = () => crypto.randomUUID()) {
  // WebView 한 번에 한 번만 진입한다. 30분 복귀로 바뀌는 관문 회차와 독립적이다.
  let reading: Promise<void> | null = null;
  let closed = false;
  let s1 = false;
  let gateDecided = false;
  let launchEnabled = true;
  let offer: { moment: ReverseMoment; until: number; interrupted: boolean } | null = null;
  let store: MiniStore | null = null;
  let record: Record24 | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const phase = (): Phase | 's1' => s1 ? 's1' : reversePhase(launchEnabled ? record : null, Date.now());
  const save = (next: Record24) => {
    try {
      const raw = JSON.stringify(next);
      store?.setItem(KEY, raw);
      if (store?.getItem(KEY) !== raw) return false;
      record = next;
      return true;
    } catch { return false; }
  };
  // 같은 제안은 경로 전환·재마운트에도 조회와 만료 시한을 공유한다.
  function offerWindow(moment: ReverseMoment) {
    if (offer?.moment !== moment) {
      offer = { moment, until: moment === 'expiry' ? Date.now() + 3000 : Infinity, interrupted: false };
    }
    return offer;
  }
  function refresh() {
    clearTimeout(timer);
    if (record && phase() === 'active') {
      timer = setTimeout(refresh, Math.max(0, record.startAt + REVERSE24_MS - Date.now()));
    } else if (record && phase() === 'expired') {
      offerWindow('expiry');
      if (!record.expired) save({ ...record, expired: true });
    }
    listeners.forEach(listener => listener());
  }

  async function boot(run: HardGateRun, storage: MiniStore, fresh: boolean, report: (arm: ReverseArm) => void) {
    const { markedAt } = run;
    const matches = () => storage.getItem(HARD_GATE_MARKED_AT_KEY) === String(markedAt);
    if (!matches()) return;
    const raw = storage.getItem(KEY);
    if (raw !== null) {
      const saved: Record24 = JSON.parse(raw);
      if (saved?.markedAt !== markedAt || (saved.arm !== 'r' && saved.arm !== 'c')) return;
      // 이전 r은 원래 시작 시각을 유지한다. startAt 없는 옛 c는 미배정과 구별할 수 없다.
      const startAt = saved.arm === 'r' ? saved.startAt ?? markedAt : saved.startAt;
      if (!Number.isSafeInteger(startAt) || startAt < markedAt) return;
      launchEnabled = saved.enabled !== false;
      record = { ...saved, startAt, enabled: launchEnabled };
      refresh();
      if (saved.arm !== 'r') return;
      const on = await enabled();
      // 관문 판정 뒤의 응답은 다음 콜드 스타트용으로만 저장한다.
      if (matches() && on !== record.enabled && save({ ...record, enabled: on }) && !gateDecided) {
        launchEnabled = on;
        refresh();
      }
      return;
    }
    if (!fresh || run.count !== 1 || run.at !== markedAt) return;
    // 먼저 미배정을 확정한다. 완료·오류·종료 어느 경우에도 다음 실행에서 소급 발급하지 않는다.
    const none = JSON.stringify({ arm: 'none', markedAt });
    storage.setItem(KEY, none);
    if (closed || storage.getItem(KEY) !== none || storage.getItem(ONBOARDED_KEY) === 'accepted') return;
    // 새 표식만 S1 우선. 안내보다 응답이 늦어도 이미 열린 페이월을 교체하지 않는다.
    // 기존 r의 비상 스위치 재조회에는 이 콜백을 넘기지 않는다.
    const on = await enabled(() => {
      if (matches() && storage.getItem(KEY) === none && Number(storage.getItem(PAYWALL_OPEN_KEY)) < markedAt) {
        s1 = true;
        refresh();
      }
    });
    if (!on || closed || !matches() || storage.getItem(KEY) !== none ||
        storage.getItem(ONBOARDED_KEY) === 'accepted') return;
    const id = storage.getItem(DEVICE) || uuid();
    if (!id || Date.now() < markedAt) return;
    storage.setItem(DEVICE, id);
    if (storage.getItem(DEVICE) !== id) return;
    const arm = reverseArm(id);
    if (save({ arm, markedAt, startAt: Date.now(), enabled: true })) {
      refresh();
      report(arm);
    }
  }

  function enter(run: HardGateRun, storage: MiniStore | null, fresh: boolean, platform: string,
    report: (arm: ReverseArm) => void) {
    if (reading) { refresh(); return reading; }
    if (!storage || (platform !== 'ios' && platform !== 'android')) return Promise.resolve();
    store = storage;
    reading = boot(run, storage, fresh, report).catch(() => { /* 미배정 또는 직전 저장 상태 유지 */ });
    return reading;
  }

  function note(ticker?: string) {
    if (!record || phase() !== 'active' || record.earlyDone || record.moment) return;
    if (ticker && ticker === record.first) return;
    const next = ticker && !record.first ? { ...record, first: ticker }
      : { ...record, moment: ticker ? 'detail' as const : 'save' as const };
    if (save(next)) refresh();
  }
  function pending(): ReverseMoment | null {
    if (phase() === 'expired') return 'expiry';
    if (phase() !== 'active' || record?.earlyDone) return null;
    return record?.moment ?? null;
  }
  // 권한 재확인 뒤 표시 직전에만 소비한다. 저장에 실패하면 반복 표시하지 않는다.
  function consume(moment: ReverseMoment) {
    if (!record || pending() !== moment) return false;
    const next: Record24 = moment === 'expiry' ? { ...record, expiryDone: true } : { ...record, earlyDone: true };
    const stored = save(next);
    if (!stored) record = next;
    refresh();
    return stored;
  }
  return {
    enter, phase, refresh, pending, consume,
    arm: () => launchEnabled ? record?.arm : undefined,
    active: () => phase() === 'active',
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    detail(ticker: string) { if (ticker) note(ticker); },
    saved() { note(); },
    finishOnboarding() { closed = true; },
    decideGate() { gateDecided = true; },
    claimStart() {
      return !!record && !record.started && phase() === 'active' && save({ ...record, started: true });
    },
    offerWindow,
  };
}

export const reverse24 = createReverse24();
export function useReverse24() {
  return useSyncExternalStore(reverse24.subscribe, reverse24.active, () => false);
}
