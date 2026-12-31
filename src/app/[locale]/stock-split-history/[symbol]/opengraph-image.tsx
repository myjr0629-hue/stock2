// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { afterPrice, bareName, histFacts, isPreIpo, isSplitTicker, pastDate, splitHistory, splitSymbol } from '@/lib/seo/splitHistory';
import { ratioText } from '@/lib/seo/stockSplits';
import { usd } from '@/lib/seo/yearReturns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock split history — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function SplitHistoryOg({ params }: { params: Promise<{ symbol: string }> }) {
  const t = splitSymbol((await params).symbol); if (!isSplitTicker(t)) return new Response('Not found', { status: 404 });
  const h = splitHistory(t), a = histFacts(t, 'en'), rows = h.past.slice(0, 5);
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '38px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 48, fontWeight: 700 }}>{`${bareName(t, 'en')} stock split history`}</div>
      <div style={{ display: 'flex', fontSize: 24, color: '#55606B', marginTop: 6, marginBottom: 22 }}>{isPreIpo(t) ? 'Both splits came before the 2026 IPO' : h.forward.length ? `1 original share is now ${a.shares} shares` : `Never split. Last close ${a.price}`}</div>
      {rows.map((x) => { const after = afterPrice(x); return (
        <div key={x.date} style={{ display: 'flex', alignItems: 'center', height: 78, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', width: 300, fontSize: 30 }}>{pastDate(x, 'en')}</div>
          <div style={{ display: 'flex', flex: 1, fontSize: 24, color: '#66707B' }}>{after != null ? `${usd(x.before!)} to ${usd(after)}` : ''}</div>
          <div style={{ display: 'flex', fontSize: 35, fontWeight: 700 }}>{ratioText(x.ratio, 'en')}</div>
        </div>); })}
      <div style={{ display: 'flex', justifyContent: 'flex-end', position: 'absolute', left: 48, right: 48, bottom: 24, fontSize: 19, color: '#C2410C' }}>SIGNUM HQ · signumhq.com</div>
    </div>, size);
}
