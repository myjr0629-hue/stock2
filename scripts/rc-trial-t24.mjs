#!/usr/bin/env node
// UTC [FROM, TO). Optional trailing arguments are stored user HMACs, never raw device IDs.
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const DAY = 86400_000;
const utc = ms => new Date(ms).toISOString().slice(0, 10);

export function dailyTrials(events, from, to, excluded = [], now = Date.now()) {
  const first = Date.parse(from), end = Date.parse(to);
  if (!Number.isFinite(first) || !Number.isFinite(end) || utc(first) !== from || utc(end) !== to ||
      first >= end || end - first > 120 * DAY) throw new Error('Invalid UTC range');
  if (excluded.some(id => !/^[a-f0-9]{64}$/i.test(id))) throw new Error('Invalid exclusion');
  const skip = new Set(excluded.map(id => id.toLowerCase()));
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
  console.table(dailyTrials(events, from, to, excluded, now));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => {
  console.error('조회 실패. 저장소 연결 및 인자 확인. node scripts/rc-trial-t24.mjs FROM TO [USER_HMAC ...]');
  process.exitCode = 1;
});
