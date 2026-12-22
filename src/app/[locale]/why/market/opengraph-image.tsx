import { ImageResponse } from 'next/og';
import { percent } from '@/lib/seo/whyPage';
import { readWhyMarket } from '@/services/whyMarketService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function MarketOg() {
  const { indices, day, session } = await readWhyMarket();
  const change = indices.slice(0, 2).flatMap(({ ticker, quote }) => quote ? [ticker + ' ' + percent(quote.change)] : []).join(' · ');
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: 72,
      justifyContent: 'space-between', backgroundColor: '#0B0E14', color: '#F4F1E8' }}>
      <div style={{ display: 'flex', fontSize: 32, color: '#F59E4B' }}>SIGNUM HQ</div>
      <div style={{ display: 'flex', fontSize: 106 }}>US MARKET</div>
      {change && <div style={{ display: 'flex', fontSize: 58, color: '#F59E4B' }}>{change}</div>}
      <div style={{ display: 'flex', fontSize: 32, color: '#D2D8E4' }}>
        {change ? day + ' ET · ' + { pre: 'Premarket', reg: 'Regular session', closed: 'Close' }[session] : 'signumhq.com'}
      </div>
    </div>, { ...size, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
}
