// 공유 그림 — 기본 글꼴이 라틴 전용이라 글자는 영어만. (2026-12-27)
import { ImageResponse } from 'next/og';
import { longDate, ratioText, splitName, stockSplits } from '@/lib/seo/stockSplits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Stock splits 2027 — SIGNUM HQ';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function StockSplitsOg() {
  const h = stockSplits(), rows = [...h.up.map((s) => ({ s, next: true })), ...h.done.map((s) => ({ s, next: false }))].slice(0, 10);
  const col = (from: number) => (
    <div style={{ display: 'flex', flexDirection: 'column', width: 540 }}>
      {rows.slice(from, from + 5).map(({ s, next }) => (
        <div key={s.t} style={{ display: 'flex', alignItems: 'center', height: 80, borderTop: '1px solid #E7E3DA' }}>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: 28, fontWeight: 700 }}>{splitName(s, 'en')}</div>
            <div style={{ display: 'flex', fontSize: 19, color: next ? '#C2410C' : '#66707B' }}>{`${next ? 'Upcoming · ' : ''}${longDate(s.date, 'en')}`}</div>
          </div>
          <div style={{ display: 'flex', fontSize: 31, fontWeight: 700 }}>{ratioText(s.ratio, 'en')}</div>
        </div>
      ))}
    </div>
  );
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '38px 48px', backgroundColor: '#FAF8F3', color: '#17191E' }}>
      <div style={{ display: 'flex', fontSize: 48, fontWeight: 700 }}>Stock splits 2027</div>
      <div style={{ display: 'flex', fontSize: 23, color: '#55606B', marginTop: 6, marginBottom: 20 }}>{h.up.length ? 'Upcoming US splits and the large ones completed in 2026' : 'No large US split has a date set. These were completed in 2026'}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{col(0)}{col(5)}</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', position: 'absolute', left: 48, right: 48, bottom: 24, fontSize: 19, color: '#C2410C' }}>SIGNUM HQ · signumhq.com</div>
    </div>, size);
}
