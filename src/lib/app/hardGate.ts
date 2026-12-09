import { beginReminderConfigRead } from './trialReminderConfig';
import { hardGateDelay, hardGateRuns, hardGateDue } from './hardGateDelay';
import { trackFunnel } from './funnelBeacon';
import { LEGAL_SEEN_KEY } from './legalDiag';
import { FIRST_RUN_SHOWN_KEY, ONBOARDED_KEY, type MiniStore } from './trialAnnounce';
import { fetchResponseWithDeadline, withinDeadline } from './requestDeadline';

export const HARD_GATE_KEY = 'signumhq.app.hardGate.v1';
export const HARD_GATE_WAIT_MS = 8000;

// 배포 뒤 시작한 설치는 스위치와 무관하게 한 번 표시한다. 이전에 법적 고지만 본 설치도 보호한다.
export function hardGateCohort(store: MiniStore | null, starting: boolean, onMarkFailed?: () => void): 'new' | 'marked' | 'existing' {
  let writingMark = false;
  try {
    if (store?.getItem(HARD_GATE_KEY) === '1') return 'marked';
    if (!store || !starting || store.getItem(ONBOARDED_KEY) === 'accepted' ||
        store.getItem(FIRST_RUN_SHOWN_KEY) !== null || store.getItem(LEGAL_SEEN_KEY) !== null) return 'existing';
    writingMark = true;
    store.setItem(HARD_GATE_KEY, '1');
    if (store.getItem(HARD_GATE_KEY) === '1') return 'new';
  } catch { /* 기존 설치 여부가 불명확하면 보호한다. */ }
  if (writingMark) onMarkFailed?.();
  return 'existing';
}

async function readGateResponse(url: string, timeout: number) {
  const publish = beginReminderConfigRead();
  const response = await fetchResponseWithDeadline(url, timeout, { cache: 'no-store' });
  if (!response.ok) return null;
  const body = await response.json();
  if (body?.ok !== false && typeof body?.on === 'boolean') publish(response);
  return body;
}

type GateConfig = { on: boolean; oneStock: boolean; freshOneStock?: true; ask?: true; delay: number; readFailed?: true; oneStockRead?: 'on' | 'off' | 'fail' | 'none' };
type ConfigReadSrc = 'hg_cfg_fail' | 'hg_cfg_retry_ok' | 'hg_cfg_cached';
type SwitchValue = { on: boolean; freshOneStock?: true; ask?: true; delay?: number };
type Run = typeof hardGateRuns.current;
const CONFIG_BUDGET_MS = 5000;
const CONFIG_TTL_MS = 24 * 60 * 60_000;
let switchRead: { run: Run; result: Promise<GateConfig> } | undefined;
let config: GateConfig | undefined;

function cachedSwitch(key: string): SwitchValue | null {
  try {
    const entry = JSON.parse(window.localStorage.getItem(key) ?? 'null');
    if (!entry) return null;
    const age = Date.now() - entry.at;
    if (typeof entry.on === 'boolean' && Number.isSafeInteger(entry.at) && age >= 0 && age < CONFIG_TTL_MS
      && ((!entry.on && entry.delay === undefined) || entry.delay === hardGateDelay(entry.delay))) return { on: entry.on, delay: entry.delay };
  } catch { /* 비어 있거나 기기 저장소를 읽을 수 없다. */ }
  return null;
}

// on 헤더를 받은 뒤 ask 본문이 기존 2초·5초 기한에 걸려도 종목을 재시도하거나 끄지 않는다.
async function readOneStockSwitch(timeout: number) {
  const controller = new AbortController();
  let confirmed: { on: boolean } | null = null;
  try {
    return await withinDeadline(async () => {
      const response = await fetch('/api/app/one-stock-switch', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) return null;
      const header = response.headers.get('x-one-stock-on');
      if (header !== '0' && header !== '1') return response.json();
      confirmed = { on: header === '1' };
      return withinDeadline(() => response.json(), 50);
    }, timeout);
  } catch { return confirmed; }
  finally { controller.abort(); }
}

async function readGateSettings(run: Run): Promise<GateConfig> {
  let gateReadFailed = false;
  const deadline = performance.now() + CONFIG_BUDGET_MS;
  const reported = new Set<ConfigReadSrc>();
  function report(src: ConfigReadSrc) {
    if (run && run === hardGateRuns.current && !reported.has(src)) {
      reported.add(src);
      trackFunnel('fr_judge', { src });
    }
  }

  // 두 스위치의 성공 시각은 독립적이다. 한쪽의 성공이나 저장값 사용으로 다른 값의 수명을 늘리지 않는다.
  async function read(name: 'hard-gate' | 'one-stock-switch'): Promise<SwitchValue | null> {
    const key = 'signumhq.app.hardGate.config.v1.' + name;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        report('hg_cfg_fail');
        break;
      }
      const timeout = attempt === 0 ? Math.min(2000, remaining) : remaining;
      try {
        const body = name === 'one-stock-switch' ? await readOneStockSwitch(timeout)
          : await readGateResponse('/api/app/hard-gate', timeout);
        if (body?.ok !== false && typeof body?.on === 'boolean' &&
            !(name === 'hard-gate' && body.ok === true && body.on && body.delay !== hardGateDelay(body.delay))) {
          const value = { on: body.on, delay: !body.on && body.delay === undefined ? undefined : hardGateDelay(body.delay) };
          if (run === hardGateRuns.current) {
            try { window.localStorage.setItem(key, JSON.stringify({ ...value, at: Date.now() })); }
            catch {
              // 교체에 실패한 예전 on이 뒤의 오프라인 실행에서 되살아나지 않게 한다.
              try { window.localStorage.removeItem(key); } catch { /* 저장소 차단 */ }
            }
          }
          if (attempt === 1) report('hg_cfg_retry_ok');
          // 두 옵션은 이번 실행의 성공 응답에만 붙인다. 기기 캐시에는 on·delay만 저장한다.
          if (name === 'one-stock-switch' && value.on) {
            return { ...value, freshOneStock: true, ask: body.ask === true ? true : undefined };
          }
          return value;
        }
      } catch { /* 통신 오류·기한 초과·잘못된 본문도 같은 예산에서 재시도한다. */ }
      report('hg_cfg_fail');
    }
    if (name === 'hard-gate') gateReadFailed = true;
    const cached = cachedSwitch(key);
    if (cached) report('hg_cfg_cached');
    return cached;
  }

  const gate = await read('hard-gate');
  const settings: GateConfig = {
    on: gate?.on ?? false, delay: gate?.delay ?? hardGateDelay(null), oneStock: false, oneStockRead: 'none',
  };
  if (gateReadFailed && !settings.on) settings.readFailed = true;
  if (run === hardGateRuns.current) config = settings;
  if (run?.count === 1 && settings.on && hardGateDue(run, settings.delay) === 'pass') {
    const stock = await read('one-stock-switch');
    return {
      ...settings, oneStock: stock?.on === true,
      ...(stock?.freshOneStock && { freshOneStock: true }), ...(stock?.on && stock.ask && { ask: true }),
      oneStockRead: stock === null ? 'fail' : stock.on ? 'on' : 'off',
    };
  }
  return settings;
}

export function hardGateConfig(): Promise<GateConfig> {
  const run = hardGateRuns.current;
  if (switchRead && switchRead.run === run) return switchRead.result;
  config = undefined;
  const result = readGateSettings(run);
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
    allRead = { at: now, result: readGateResponse('/api/app/hard-gate-all', 2000).then(body => body?.on === true).catch(() => false) };
  }
  return allRead.result;
}

export type HardGateFacts = {
  marked: boolean; on: boolean; platform: string; iapAvailable: boolean;
  pro: boolean | null; sharedPro: boolean; pending: boolean; offers: number; elapsed: number;
};

export function hardGateDecisionWithReason(f: HardGateFacts) {
  if (!f.marked) return { decision: 'off', reason: 'hg_off_mark' } as const;
  if (!f.on) return { decision: 'off', reason: 'hg_off_switch' } as const;
  if (f.platform !== 'ios' && f.platform !== 'android') return { decision: 'off', reason: 'hg_off_plat' } as const;
  if (f.pro) return { decision: 'entitled', reason: 'hg_ent_pro' } as const;
  if (f.sharedPro) return { decision: 'entitled', reason: 'hg_ent_shared' } as const;
  if (f.pending) return { decision: 'entitled', reason: 'hg_ent_pending' } as const;
  const decision = f.elapsed >= HARD_GATE_WAIT_MS ? 'hg_timeout'
    : !f.iapAvailable ? 'hg_noiap'
    : f.pro !== false ? 'hg_status'
    : f.offers === 0 ? 'hg_nooffer' : 'gate';
  return { decision, reason: null } as const;
}

export function hardGateDecision(f: HardGateFacts) {
  return hardGateDecisionWithReason(f).decision;
}

export type HardGateSkipReason = NonNullable<ReturnType<typeof hardGateDecisionWithReason>['reason']>;
