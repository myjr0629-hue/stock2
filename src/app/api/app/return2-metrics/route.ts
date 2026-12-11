import { readGateKey } from '@/services/gateConfigRead';

export const dynamic = 'force-dynamic';

export async function GET() {
  const value = await readGateKey('return-2nd-launch-metrics:on');
  return Response.json({ on: value === 1 || value === '1' }, { headers: { 'Cache-Control': 'no-store' } });
}
