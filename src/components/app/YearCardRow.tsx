'use client';

// 대시보드 «내 종목» 아래 한 줄 — 앱 2026년 성적표(app-view/year) 입구. 한 번 열어 본 기기에는 다시 그리지 않는다. (2026-12-30)
import { useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { YEAR_COPY, YEAR_SEEN_KEY, yearCardOpen, yearCardPath } from '@/lib/app/yearCard';
import { toWlLocale } from '@/lib/app/watchlistInsights';
import s from './YearCardRow.module.css';

const never = () => () => {};
const show = () => { try { return yearCardOpen(Date.now()) && !localStorage.getItem(YEAR_SEEN_KEY); } catch { return false; } };

export function YearCardRow({ locale, classes }: { locale: string; classes: { sect: string; surf: string } }) {
  const loc = toWlLocale(locale), c = YEAR_COPY[loc], router = useRouter();
  const on = useSyncExternalStore(never, show, () => false);
  if (!on) return null;
  return (
    <div className={classes.sect}>
      <button type="button" className={`${classes.surf} ${s.row}`} onClick={() => router.push(yearCardPath(loc))}>
        <span className={s.txt}><b>{c.title}</b><small>{c.rowNote}</small></span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
      </button>
    </div>
  );
}
