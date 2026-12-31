import { hardGateDelay, hardGateRuns, hardGateDue } from './hardGateDelay';
import { trackFunnel } from './funnelBeacon';
import { LEGAL_SEEN_KEY } from './legalDiag';
import { shellPlatform } from './legalOneTap';
import { FIRST_RUN_SHOWN_KEY, ONBOARDED_KEY, type MiniStore } from './trialAnnounce';
import { fetchResponseWithDeadline, withinDeadline } from './requestDeadline';

export const HARD_GATE_KEY = 'signumhq.app.hardGate.v1';
export const HARD_GATE_WAIT_MS = 8000;
// ★12/18 안드 신규 관문만 16초. ET 12/14~17 신규 31 중 13 이 8초 초과로 관문을 못 봤다 — 단계별 소요는
// 청크 2–5초 7/33·오퍼링 2–5초 8/24 로, 각각은 빠르지만 순서대로 더해지면 8초를 넘는다. iOS·다른 시트는 8초 그대로.
export const HARD_GATE_WAIT_ANDROID_MS = 16000;
export function newGateBudget(platform: string): number {
  return platform === 'android' ? HARD_GATE_WAIT_ANDROID_MS : HARD_GATE_WAIT_MS;
}
// 안드는 설정이 도착한 뒤에만 시계를 시작한다. 같은 판정의 재진입은 남은 시간만 쓴다.
export function gateJudgeRemaining(elapsed: number, budget: number = HARD_GATE_WAIT_MS): number {
  return Math.max(0, budget - (Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0));
}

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

function readSwitch(url: string): Promise<boolean> {
  return fetchResponseWithDeadline(url, 2000, { cache: 'no-store' })
    .then(async r => r.ok && (await r.json())?.on === true)
    .catch(() => false);
}

type GateConfig = { on: boolean; oneStock: boolean; freshOneStock?: true; ask?: true; delay: number; readFailed?: true; oneStockRead?: 'on' | 'off' | 'fail' | 'none' };
type Failure = 'timeout' | '503' | 'other';
type ConfigReadSrc = 'hg_cfg_fail' | 'hg_cfg_retry_ok' | 'hg_cfg_cached' | `hg_cfg_${'gate' | 'stock'}_${Failure}`;
type SwitchValue = { on: boolean; freshOneStock?: true; ask?: true; delay?: number };
type Run = typeof hardGateRuns.current;
const CONFIG_BUDGET_MS = 5000;
const CONFIG_TTL_MS = 24 * 60 * 60_000;
let switchRead: { run: Run; result: Promise<GateConfig> } | undefined;
let config: GateConfig | undefined;
// ★12/20 관문 설정 GET 이 실패했고 24시간 저장값도 없던 회차(같은 세션 1회 재시도 대상 · hardGateRetry).
const unresolvedRuns = new WeakSet<NonNullable<Run>>();

const gateKey = 'signumhq.app.hardGate.config.v1.hard-gate';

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

// 저장값은 모듈 선로딩 힌트로만 쓴다. 실제 판정은 이번 회차의 GET·재시도를 기다린다.
export function expectedHardGate(run: NonNullable<Run>) {
  const saved = cachedSwitch(gateKey);
  return saved?.on === true && saved.delay !== undefined && hardGateDue(run, saved.delay) !== 'pass';
}

// ★12/20 앱 시작 청크 선로딩 대상 — 저장값이 «꺼짐·관문 전 회차»라고 할 때만 건너뛴다.
// 저장값이 없으면(첫 실행·24시간 만료) 기본 delay 로 관문 회차인지 본다(1~2회차는 받지 않는다).
export function gatePrefetchWanted(run: NonNullable<Run>) {
  const saved = cachedSwitch(gateKey);
  if (saved) return expectedHardGate(run);
  return hardGateDue(run, hardGateDelay(null)) !== 'pass';
}

/** 이번 회차의 관문 설정 GET 이 실패했고 쓸 저장값도 없었다. */
export function gateConfigUnresolved(run: Run) {
  return !!run && unresolvedRuns.has(run);
}

// on 헤더를 받은 뒤 ask 본문이 기존 2초·5초 기한에 걸려도 종목을 재시도하거나 끄지 않는다.
async function readOneStockSwitch(timeout: number, noteStatus: (status: number) => void) {
  const controller = new AbortController();
  let confirmed: { on: boolean } | null = null;
  try {
    return await withinDeadline(async () => {
      const response = await fetch('/api/app/one-stock-switch', { cache: 'no-store', signal: controller.signal });
      noteStatus(response.status);
      if (!response.ok) return null;
      const header = response.headers.get('x-one-stock-on');
      if (header !== '0' && header !== '1') return response.json();
      confirmed = { on: header === '1' };
      return withinDeadline(() => response.json(), 50);
    }, timeout);
  } catch (error) {
    if (confirmed) return confirmed;
    throw error;
  }
  finally { controller.abort(); }
}

// quiet: 같은 세션 재시도 — 설정 읽기 비콘(회차당 1회)은 다시 남기지 않는다(결과는 hg_rt_* 로 센다).
async function readGateSettings(run: Run, quiet = false): Promise<GateConfig> {
  let gateReadFailed = false;
  const deadline = performance.now() + CONFIG_BUDGET_MS;
  const reported = new Set<ConfigReadSrc>();
  function report(src: ConfigReadSrc) {
    if (!quiet && run && run === hardGateRuns.current && !reported.has(src)) {
      reported.add(src);
      trackFunnel('fr_judge', { src });
    }
  }

  // 두 스위치의 성공 시각은 독립적이다. 한쪽의 성공이나 저장값 사용으로 다른 값의 수명을 늘리지 않는다.
  async function read(name: 'hard-gate' | 'one-stock-switch'): Promise<SwitchValue | null> {
    const gate = name === 'hard-gate';
    const key = gate ? gateKey : 'signumhq.app.hardGate.config.v1.one-stock-switch';
    // 안드 시작 시 본문까지 도착 중인 GET을 너무 일찍 끊지 않는다. 전체 기한과 종목 스위치는 그대로다.
    const androidGate = gate && shellPlatform() === 'android';
    const firstLimit = androidGate ? 3000 : 2000;
    function fail(reason: Failure) {
      report('hg_cfg_fail');
      report(`hg_cfg_${gate ? 'gate' : 'stock'}_${reason}`);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break; // GET을 시작하지 않은 경우 실패 원인을 기록하지 않는다.
      const timeout = attempt === 0 ? Math.min(firstLimit, remaining) : remaining;
      let reason: Failure = 'other';
      const noteStatus = (status: number) => { if (status === 503) reason = '503'; };
      try {
        const body = !gate ? await readOneStockSwitch(timeout, noteStatus)
          : await fetchResponseWithDeadline('/api/app/hard-gate', timeout, {
              cache: 'no-store', ...(androidGate && { priority: 'high' as const }),
            })
            .then(response => {
              noteStatus(response.status);
              return response.ok ? response.json() : null;
            });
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
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') reason = 'timeout';
      }
      if (attempt === 0) fail(reason);
    }
    if (gate) gateReadFailed = true;
    const cached = cachedSwitch(key);
    if (cached) report('hg_cfg_cached');
    else if (gate && run) unresolvedRuns.add(run);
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

/**
 * ★12/20 같은 세션 1회 재시도 — 이번 회차 설정이 «실패·저장값 없음»이었을 때만 다시 읽는다.
 * 새 값을 받았으면 이번 회차의 설정으로 바꿔 끼우고 돌려준다. 다시 실패하면 null(이번 회차 설정은 그대로).
 */
export async function retryHardGateConfig(): Promise<GateConfig | null> {
  const run = hardGateRuns.current;
  if (!run || switchRead?.run !== run || !unresolvedRuns.has(run)) return null;
  const result = readGateSettings(run, true);
  const settings = await result;
  if (run !== hardGateRuns.current || switchRead?.run !== run || settings.readFailed) return null;
  unresolvedRuns.delete(run);
  switchRead = { run, result };
  return settings;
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

/** 관문이 덮지 않는 화면 — 약관·개인정보와, 새해 알림이 «확인해 보세요»라고 부른 2026 성적표. 다른 화면으로 가면 관문이 뜬다. */
export const gateFreePath = (path: string | null | undefined) => /\/app-view\/(terms|privacy|year)\/?$/.test(path ?? '');

export type HardGateFacts = {
  marked: boolean; on: boolean; platform: string; iapAvailable: boolean;
  pro: boolean | null; sharedPro: boolean; pending: boolean; offers: number; elapsed: number;
  /** 시간 초과 기준(밀리초). 없으면 HARD_GATE_WAIT_MS. */
  budget?: number;
};

export function hardGateDecisionWithReason(f: HardGateFacts) {
  if (!f.marked) return { decision: 'off', reason: 'hg_off_mark' } as const;
  if (!f.on) return { decision: 'off', reason: 'hg_off_switch' } as const;
  if (f.platform !== 'ios' && f.platform !== 'android') return { decision: 'off', reason: 'hg_off_plat' } as const;
  if (f.pro) return { decision: 'entitled', reason: 'hg_ent_pro' } as const;
  if (f.sharedPro) return { decision: 'entitled', reason: 'hg_ent_shared' } as const;
  if (f.pending) return { decision: 'entitled', reason: 'hg_ent_pending' } as const;
  const decision = f.elapsed >= (f.budget ?? HARD_GATE_WAIT_MS) ? 'hg_timeout'
    : !f.iapAvailable ? 'hg_noiap'
    : f.pro !== false ? 'hg_status'
    : f.offers === 0 ? 'hg_nooffer' : 'gate';
  return { decision, reason: null } as const;
}

export function hardGateDecision(f: HardGateFacts) {
  return hardGateDecisionWithReason(f).decision;
}

export type HardGateSkipReason = NonNullable<ReturnType<typeof hardGateDecisionWithReason>['reason']>;
