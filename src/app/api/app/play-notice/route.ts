import { readGateKey } from '@/services/gateConfigRead';

export const dynamic = 'force-dynamic';

export async function GET() {
  const value = await readGateKey('gate:playnotice:on');
  return Response.json({ on: value === 1 || value === '1' }, { headers: { 'cache-control': 'no-store' } });
}
