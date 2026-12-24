// 구독 캘린더 추가 버튼 두 개 — 아이폰·맥은 webcal 주소, 구글은 PC 화면에서만 주소 구독이 된다
import { publicBase } from '@/lib/net/publicBase';

const COPY = {
  en: { apple: 'iPhone or Mac', google: 'Google Calendar (on a computer)' },
  ko: { apple: '아이폰·맥', google: '구글 캘린더 (PC에서)' },
  ja: { apple: 'iPhone・Mac', google: 'Googleカレンダー（PCから）' },
};
const A = { fontSize: 14.5, fontWeight: 700, color: '#17191E', textDecoration: 'none', border: '1px solid #D9D4C8', borderRadius: 10, padding: '10px 14px', background: '#fff' } as const;

export function CalendarAdd({ locale, title, path }: { locale: 'en' | 'ko' | 'ja'; title: string; path: string }) {
  const c = COPY[locale], feed = publicBase().replace(/^https?:/, 'webcal:') + path;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '18px 0 0' }}>
      <b style={{ flexBasis: '100%', fontSize: 15.5 }}>{title}</b>
      <a href={feed} style={A}>{c.apple}</a>
      <a href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed)}`} target="_blank" rel="noopener" style={A}>{c.google}</a>
    </div>
  );
}
