import { smartNewsResponse } from '../feed';

export const dynamic = 'force-dynamic';

export function GET() {
  return smartNewsResponse('en');
}
