import { NextResponse } from 'next/server';
import { readGateKey } from '@/services/gateConfigRead';
import { hardGateDelay } from '@/lib/app/hardGateDelay';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [enabled, delay] = await Promise.all([
    process.env.HARD_GATE_ON === '1' ? 1 : readGateKey('hard-gate:on'),
    readGateKey('hard-gate:delay'),
  ]);
  const on = enabled === 1 || enabled === '1';
  const headers = { 'cache-control': 'no-store' };
  if (enabled === undefined || (on && delay === undefined)) {
    return NextResponse.json({ on: false, ok: false }, { status: 503, headers });
  }
  return NextResponse.json({ on, ok: true, delay: delay === undefined ? undefined : hardGateDelay(delay) }, { headers });
}
