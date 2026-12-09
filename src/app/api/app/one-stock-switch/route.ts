import { NextResponse } from 'next/server';
import { withinDeadline } from '@/lib/app/requestDeadline';
import { readGateKey } from '@/services/gateConfigRead';

export const dynamic = 'force-dynamic';

export async function GET() {
  const primary = readGateKey('gate:onestock:on');
  const optional = readGateKey('gate:onestock:ask');
  const value = await primary;
  if (value === undefined) {
    return NextResponse.json({ on: false, ask: false, ok: false }, {
      status: 503, headers: { 'cache-control': 'no-store' },
    });
  }

  const on = value === 1 || value === '1';
  const ask = withinDeadline(() => optional, 50).then(v => v === 1 || v === '1', () => false);
  // 앱의 기존 요청 기한 직전에도 on을 먼저 전달한다. 본문은 기존 JSON 계약을 유지한다.
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`{"on":${on},"ok":true,"ask":`));
    },
    async pull(controller) {
      controller.enqueue(encoder.encode(`${await ask}}`));
      controller.close();
    },
  }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-one-stock-on': on ? '1' : '0' } });
}
