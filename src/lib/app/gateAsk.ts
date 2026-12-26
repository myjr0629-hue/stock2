import { adPassDay } from './hardGateAdPass';
import { fetchResponseWithDeadline } from './requestDeadline';

// 기존 관문의 «왜 아직인지» 질문 — 하루 한 번, 답할 때까지 최대 3일. 기기 안에만 남긴다.
const KEY = 'signumhq.app.gateAsk.v1';
const PLAY_KEY = 'signumhq.app.playRetry.day';
export const GATE_ASK_PERSIST_KEYS = [KEY, PLAY_KEY];
const MAX_DAYS = 3;

type Asked = { days: string[]; done: boolean };

function read(): Asked {
  const raw = window.localStorage.getItem(KEY);
  const value = raw === null ? { days: [], done: false } : JSON.parse(raw);
  if (!Array.isArray(value?.days) || typeof value.done !== 'boolean') throw new Error('gate ask state');
  return value;
}

function write(value: Asked) {
  const next = JSON.stringify(value);
  window.localStorage.setItem(KEY, next);
  return window.localStorage.getItem(KEY) === next;
}

/** 지금 물어도 되나. 기록을 읽거나 남길 수 없으면 매번 묻게 되므로 묻지 않는다. */
export function gateAskDue(): boolean {
  try {
    const asked = read();
    return !asked.done && asked.days.length < MAX_DAYS && !asked.days.includes(adPassDay()) &&
      window.localStorage.getItem(PLAY_KEY) !== adPassDay() && write(asked);
  } catch { return false; }
}

/** 답을 고를 수 있게 실제로 보인 날만 하루로 센다. */
export function claimGateAsk(): boolean {
  try {
    const asked = read();
    return gateAskDue() && write({ ...asked, days: [...asked.days, adPassDay()] });
  } catch { return false; }
}

export function finishGateAsk() {
  try { write({ ...read(), done: true }); } catch { /* 저장소 막힘 */ }
}

/** 같은 날 두 번 묻지 않게 Play 취소 질문이 뜬 날을 남긴다. */
export function notePlayRetryDay() {
  try { window.localStorage.setItem(PLAY_KEY, adPassDay()); } catch { /* 저장소 막힘 */ }
}

export async function readGateAskSwitch(): Promise<boolean> {
  try {
    const res = await fetchResponseWithDeadline('/api/app/gate-ask', 2000, { cache: 'no-store' });
    return res.ok && (await res.json())?.on === true;
  } catch { return false; }
}
