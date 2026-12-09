import { withTrialReminder } from '@/services/trialReminderConfig';
import { NextResponse } from 'next/server';
import { readGateKey } from '@/services/gateConfigRead';
import { hardGateDelay } from '@/lib/app/hardGateDelay';

export const dynamic = 'force-dynamic';

export function GET() { return withTrialReminder(readConfig()); }

async function readConfig() {
  const headers = { 'cache-control': 'no-store' };
  // delay 조회를 함께 시작하되, 스위치가 꺼짐으로 확인되면 delay 를 기다리지 않는다
  // (비상 끄기가 느린 delay 조회에 막혀 앱이 저장된 on 을 쓰는 경로 차단 — 12/7 g6 검토 1).
  const enabledRead = process.env.HARD_GATE_ON === '1' ? 1 : readGateKey('hard-gate:on');
  const delayRead = readGateKey('hard-gate:delay');
  const enabled = await enabledRead;
  if (enabled === undefined) return NextResponse.json({ on: false, ok: false }, { status: 503, headers });
  const on = enabled === 1 || enabled === '1';
  if (!on) {
    // 꺼짐은 delay 를 최대 300ms 만 기다린다 — 있으면 기존처럼 함께, 없으면 빼고 바로 응답.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 300); });
    const offDelay = await Promise.race([delayRead, late]);
    clearTimeout(timer);
    return NextResponse.json(offDelay === undefined ? { on: false, ok: true } : { on: false, ok: true, delay: hardGateDelay(offDelay) }, { headers });
  }
  const delay = await delayRead;
  if (delay === undefined) return NextResponse.json({ on: false, ok: false }, { status: 503, headers });
  return NextResponse.json({ on: true, ok: true, delay: hardGateDelay(delay) }, { headers });
}
