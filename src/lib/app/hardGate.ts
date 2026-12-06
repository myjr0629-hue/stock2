import { hardGateDelay, hardGateRuns, hardGateDue } from './hardGateDelay';
import { LEGAL_SEEN_KEY } from './legalDiag';
import { FIRST_RUN_SHOWN_KEY, ONBOARDED_KEY, type MiniStore } from './trialAnnounce';
import { fetchResponseWithDeadline } from './requestDeadline';

export const HARD_GATE_KEY = 'signumhq.app.hardGate.v1';
export const HARD_GATE_WAIT_MS = 8000;

// 배포 뒤 시작한 설치는 스위치와 무관하게 한 번 표시한다. 이전에 법적 고지만 본 설치도 보호한다.
export function hardGateCohort(store: MiniStore | null, starting: boolean): 'new' | 'marked' | 'existing' {
  try {
    if (store?.getItem(HARD_GATE_KEY) === '1') return 'marked';
    if (!store || !starting || store.getItem(ONBOARDED_KEY) === 'accepted' ||
        store.getItem(FIRST_RUN_SHOWN_KEY) !== null || store.getItem(LEGAL_SEEN_KEY) !== null) return 'existing';
    store.setItem(HARD_GATE_KEY, '1');
    return store.getItem(HARD_GATE_KEY) === '1' ? 'new' : 'existing';
  } catch { return 'existing'; }
}

function readSwitch(url: string): Promise<boolean> {
  return fetchResponseWithDeadline(url, 2000, { cache: 'no-store' })
    .then(async r => r.ok && (await r.json())?.on === true)
    .catch(() => false);
}

// oneStockRead: 무료 종목 스위치 GET 결과(진단용 — 판정에는 쓰지 않는다). none = 이번 실행은 읽지 않음.
type GateConfig = { on: boolean; oneStock: boolean; delay: number; oneStockRead?: 'on' | 'off' | 'fail' | 'none' };
let switchRead: { run: typeof hardGateRuns.current; result: Promise<GateConfig> } | undefined;
let config: GateConfig | undefined;
export function hardGateConfig(): Promise<GateConfig> {
  const run = hardGateRuns.current;
  if (switchRead && switchRead.run === run) return switchRead.result;
  config = undefined;
  const firstRun = run?.count === 1;
  // 기존 관문 설정 GET 은 origin/main 과 같다. 무료 종목 스위치는 그 결과가 «이번 실행은 관문 없음(유예)»일 때만
  // 별도 GET 으로 읽는다 — 관문이 떠야 하는 실행의 응답 시각·값에는 영향 0.
  const result = fetchResponseWithDeadline('/api/app/hard-gate', 2000, { cache: 'no-store' })
    .then(async response => response.ok ? await response.json() : null)
    .catch(() => null)
    .then(async data => {
      const on = data?.on === true;
      const delay = hardGateDelay(data?.delay);
      // 스위치 GET 을 기다리는 동안에도 회차 계측(activeHardGateRun)은 main 과 같게 — 기본 설정을 먼저 적어 둔다.
      if (run === hardGateRuns.current) config = { on, delay, oneStock: false };
      const oneStockRead: 'on' | 'off' | 'fail' | 'none' = firstRun && on && !!run && hardGateDue(run, delay) === 'pass'
        ? await fetchResponseWithDeadline('/api/app/one-stock-switch', 2000, { cache: 'no-store' })
          .then(async response => {
            if (!response.ok) return 'fail' as const;
            const body = await response.json();
            return body?.on === true ? 'on' as const : body?.on === false ? 'off' as const : 'fail' as const;
          })
          .catch(() => 'fail' as const)
        : 'none';
      const settings = { on, delay, oneStock: oneStockRead === 'on', oneStockRead };
      if (run === hardGateRuns.current) config = settings;
      return settings;
    });
  switchRead = { run, result };
  return result;
}

export function hardGateSwitch(): Promise<boolean> {
  return hardGateConfig().then(settings => settings.on);
}

// 열림 및 구매 시점의 신규 설치 회차. 다른 설치·꺼진 스위치는 계측하지 않는다.
export function activeHardGateRun() {
  const run = hardGateRuns.current;
  return config?.on && run && switchRead?.run === run ? { count: run.count, due: hardGateDue(run, config.delay) } : null;
}

// 같은 복귀에서 visibilitychange·app:resume이 연달아 와도 스위치 GET은 공유한다.
let allRead: { at: number; result: Promise<boolean> } | undefined;
export function hardGateAllSwitch(): Promise<boolean> {
  const now = performance.now();
  if (!allRead || now - allRead.at >= 10_000) {
    allRead = { at: now, result: readSwitch('/api/app/hard-gate-all') };
  }
  return allRead.result;
}

export type HardGateFacts = {
  marked: boolean; on: boolean; platform: string; iapAvailable: boolean;
  pro: boolean | null; sharedPro: boolean; pending: boolean; offers: number; elapsed: number;
};

export function hardGateDecision(f: HardGateFacts) {
  if (!f.marked || !f.on || (f.platform !== 'ios' && f.platform !== 'android')) return 'off';
  if (f.pro || f.sharedPro || f.pending) return 'entitled';
  if (f.elapsed >= HARD_GATE_WAIT_MS) return 'hg_timeout';
  if (!f.iapAvailable) return 'hg_noiap';
  if (f.pro !== false) return 'hg_status';
  if (f.offers === 0) return 'hg_nooffer';
  return 'gate';
}
