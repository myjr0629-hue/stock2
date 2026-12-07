import { NextResponse } from 'next/server';
import { readGateKey } from '@/services/gateConfigRead';

export const dynamic = 'force-dynamic';

export async function GET() {
  const value = await readGateKey('gate:onestock:on');
  const ok = value !== undefined;
  return NextResponse.json({ on: value === 1 || value === '1', ok }, {
    status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' },
  });
}
