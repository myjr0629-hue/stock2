#!/usr/bin/env node
// UTC [FROM, TO). Optional trailing arguments are stored user HMACs, never raw device IDs.
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const DAY = 86400_000;
const utc = ms => new Date(ms).toISOString().slice(0, 10);

function checkArgs(from, to, excluded) {
  const first = Date.parse(from), end = Date.parse(to);
  if (!Number.isFinite(first) || !Number.isFinite(end) || utc(first) !== from || utc(end) !== to ||
      first >= end || end - first > 120 * DAY) throw new Error('Invalid UTC range');
  if (excluded.some(id => !/^[a-f0-9]{64}$/i.test(id))) throw new Error('Invalid exclusion');
  return { first, end, skip: new Set(excluded.map(id => id.toLowerCase())) };
}

// 보고 첫 숫자 = 운영 환경 + TRIAL + 7일. offerType·store 는 조건이 아니라 참고 칸이다(store 는 2026-12-20 부터만 저장).
// 30일·1년은 코드로 받은 무료 기간이라 같은 숫자에 섞지 않는다.
export function trialStarts(events, from, to, excluded = [], now = Date.now()) {
  const { first, end, skip } = checkArgs(from, to, excluded);
  const days = new Map(), seen = new Set();
  for (let d = first; d < end; d += DAY) {
    days.set(utc(d), { utc: utc(d), trial7: 0, ios: 0, android: 0, storeUnknown: 0, code: 0, no_code: 0, offerUnknown: 0, days30: 0, year1: 0, otherLength: 0 });
  }
  for (const e of events) {
    if (e?.environment !== 'PRODUCTION' || e.type !== 'INITIAL_PURCHASE' || e.period !== 'TRIAL' || skip.has(e.user) ||
        !(e.at <= now) || !(e.purchased >= first && e.purchased < end && e.purchased <= now)) continue;
    const id = e.transaction && `${e.transaction}|${e.purchased}`;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const row = days.get(utc(e.purchased));
    const length = Math.round((e.expires - e.purchased) / DAY);
    if (length !== 7) { row[length >= 28 && length <= 31 ? 'days30' : length === 365 || length === 366 ? 'year1' : 'otherLength']++; continue; }
    row.trial7++;
    row[e.store === 'APP_STORE' ? 'ios' : e.store === 'PLAY_STORE' ? 'android' : 'storeUnknown']++;
    row[e.offerType === 'code' || e.offerType === 'no_code' ? e.offerType : 'offerUnknown']++;
  }
  return [...days.values()];
}

export function dailyTrials(events, from, to, excluded = [], now = Date.now()) {
  const { first, end, skip } = checkArgs(from, to, excluded);
  const days = new Map();
  for (let d = first; d < end; d += DAY) {
    days.set(utc(d), { utc: utc(d), code: 0, unknown: 0, T0: 0, pending: 0, unlinked: 0, unsubscribe24: 0, T24: 0 });
  }

  const trials = [], byTransaction = new Map();
  for (const e of events) {
    if (e?.environment !== 'PRODUCTION' || skip.has(e.user) || !(e.at <= now)) continue;
    if (e.type === 'INITIAL_PURCHASE' && e.period === 'TRIAL' && e.purchased > 0 && e.purchased <= now) trials.push(e);
    if (e.transaction && e.type === 'CANCELLATION' && e.reason === 'UNSUBSCRIBE') {
      if (!byTransaction.has(e.transaction)) byTransaction.set(e.transaction, []);
      byTransaction.get(e.transaction).push(e);
    }
  }

  // original_transaction_id는 재체험 때 재사용될 수 있다. 다음 시작(조회 범위 밖 포함)에서 끊는다.
  const next = new Map();
  for (const t of trials.sort((a, b) => b.purchased - a.purchased)) {
    const boundary = next.get(t.transaction) ?? Infinity;
    if (t.transaction) next.set(t.transaction, t.purchased);
    if (t.purchased < first || t.purchased >= end) continue;
    const row = days.get(utc(t.purchased));
    if (t.offerType === 'code') { row.code++; continue; }
    if (t.offerType !== 'no_code') { row.unknown++; continue; }
    row.T0++;
    const cutoff = t.purchased + DAY;
    if (cutoff > now) { row.pending++; continue; }
    if (!t.transaction || boundary <= cutoff) { row.unlinked++; continue; }
    const off = byTransaction.get(t.transaction)?.some(c =>
      c.at >= t.purchased && c.at <= cutoff && (c.purchased == null || c.purchased === t.purchased));
    if (off) row.unsubscribe24++;
    else row.T24++;
  }
  return [...days.values()];
}

// Upstash SDK는 읽기도 POST로 전송한다. 여기서는 GET과 SCAN/MGET만 사용한다.
function upstashReader() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_READ_ONLY_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error('Missing configuration');
  let last = 0;
  return async parts => {
    const wait = 6100 - (Date.now() - last);
    if (wait > 0) await delay(wait);
    last = Date.now();
    const path = parts.map(encodeURIComponent).join('/');
    const res = await fetch(new URL('/' + path, url), { method: 'GET', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('Read failed');
    const { result } = await res.json();
    if (!Array.isArray(result)) throw new Error('Invalid response');
    return result;
  };
}

export async function readTrials(read = upstashReader()) {
  const keys = new Set();
  let cursor = '0';
  do {
    const [next, page] = await read(['scan', cursor, 'match', 'rc:cohort:v1:event:*', 'count', '1000']);
    if (!/^\d+$/.test(next) || !Array.isArray(page)) throw new Error('Invalid scan');
    for (const key of page) {
      if (!/^rc:cohort:v1:event:[a-f0-9]{64}$/.test(key)) throw new Error('Invalid key');
      keys.add(key);
    }
    cursor = String(next);
  } while (cursor !== '0');
  const list = [...keys], events = [];
  // GET URL을 6KB 이내로 제한한다. 읽기 중 누락되면 해지 0으로 오판하지 않게 중단한다.
  for (let i = 0; i < list.length; i += 60) {
    const batch = list.slice(i, i + 60);
    const values = await read(['mget', ...batch]);
    if (values.length !== batch.length) throw new Error('Incomplete read');
    for (const value of values) {
      const event = JSON.parse(value);
      if (!event?.type || !event.user || !Number.isSafeInteger(event.at)) throw new Error('Invalid event');
      events.push(event);
    }
  }
  return events;
}

async function main() {
  const [from, to, ...excluded] = process.argv.slice(2);
  dailyTrials([], from, to, excluded);
  const now = Date.now();
  const events = await readTrials();
  console.log('UTC 시작일 기준 · 관측 기준', new Date(now).toISOString());
  const starts = trialStarts(events, from, to, excluded, now);
  const sum = key => starts.reduce((n, row) => n + row[key], 0);
  console.log(`체험 시작(운영 · 7일) ${sum('trial7')} — 참고: iOS ${sum('ios')} · 안드 ${sum('android')} · 스토어 미기록 ${sum('storeUnknown')} | 코드 ${sum('code')} · 코드 아님 ${sum('no_code')} · 미상 ${sum('offerUnknown')}`);
  console.log(`별도 줄(위 숫자에 없음): 30일 ${sum('days30')} · 1년 ${sum('year1')} · 그 밖의 길이 ${sum('otherLength')}`);
  console.table(starts);
  console.log('24시간 안 해지(코드 없는 체험만 — 위 첫 숫자와 모집단이 다르다)');
  console.table(dailyTrials(events, from, to, excluded, now));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => {
  console.error('조회 실패. 저장소 연결 및 인자 확인. node scripts/rc-trial-t24.mjs FROM TO [USER_HMAC ...]');
  process.exitCode = 1;
});
