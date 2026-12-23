import type { Metadata } from 'next';
import { cache, type ReactNode } from 'react';
import EarningsAppBar from '@/components/seo/EarningsAppBar';
import { COPY as WEEK, hourText, type Loc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import {
  EP_COPY, EP_LOCALES, actualText, earningsPath, expectedText, impliedAsOf, localWhenText, md, toLoc,
} from '@/lib/seo/earningsPage';
import { buildScorecardPage } from '@/lib/seo/earningsScorecardPage';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import { COPY } from './copy';
import { CSS } from './styles';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };
const path = (l: Loc) => `${earningsPath(l)}/scorecard`;

const load = cache(async () => {
  const now = Date.now();
  const snap = await readEarningsPageSnapshot(now);
  return { snap, ...buildScorecardPage(snap, now) };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale);
  const { indexable } = await load();
  const { title, description } = COPY[l];
  const base = publicBase();
  const url = `${base}${path(l)}`;
  return {
    title, description, robots: indexable ? INDEX_ROBOTS : { index: false, follow: true },
    alternates: {
      canonical: url,
      languages: { ...Object.fromEntries(EP_LOCALES.map(x => [x, base + path(x)])), 'x-default': base + path('en') },
    },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary', title, description },
  };
}

// 같은 셀을 좁은 화면에서는 종목 페이지처럼 두 열로 배치한다.
function Table({ heading, columns, rows }: {
  heading: string; columns: string[]; rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <table aria-labelledby={heading}>
      <thead><tr>{columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(({ key, cells }) => (
        <tr key={key}>{cells.map((cell, i) => <td key={columns[i]} data-label={columns[i]}>{cell}</td>)}</tr>
      ))}</tbody>
    </table>
  );
}

export default async function EarningsScorecardPage({ params }: Props) {
  const l = toLoc((await params).locale);
  const c = COPY[l], ep = EP_COPY[l];
  const { snap, grades, within, week, preview } = await load();
  const month = grades.length ? new Intl.DateTimeFormat(l, { year: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(grades[0].date)) : '';
  const date = (d: string | null) => d ? <time dateTime={d}>{md(d, l)}</time> : '—';
  const stock = (t: string) => <a href={earningsPath(l, t)}>{t}</a>;
  const split = preview.some(r => r.implied.basis === 'event-split');
  return (
    <main className="esc" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="eh-kicker">{ep.kicker}</div>
      <h1>{c.title}</h1>
      {month && <p className="eh-lead">{c.summary(month, grades.length, within)}</p>}
      <nav className="eh-langs" aria-label="language">
        {EP_LOCALES.map(x => <a key={x} href={path(x)} hrefLang={x} aria-current={x === l ? 'page' : undefined}>
          {{ ko: '한국어', en: 'English', ja: '日本語' }[x]}
        </a>)}
      </nav>
      <section aria-labelledby="graded">
        <h2 id="graded">{c.graded}</h2>
        {grades.length ? <>
          <p className="eh-note">{c.zone}</p>
          <Table heading="graded" columns={[c.report, c.ticker, c.expected, c.expiry, c.closes, c.actual, c.grade]}
            rows={grades.map(r => ({
              key: `${r.ticker}-${r.date}`,
              cells: [
                date(r.date), stock(r.ticker), expectedText(r.expectedPct), date(r.basis.expectedExpiry),
                <>{date(r.basis.baseDate)} → {date(r.basis.reactDate)}</>, actualText(r.actualPct, r.expectedPct),
                <span className="ep-badge" data-range={r.beyond ? 'outside' : 'within'}>{r.beyond ? ep.outside : ep.within}</span>,
              ],
            }))} />
        </> : <p className="eh-empty">{snap.recordsOk ? ep.histNone : ep.histUnknown}</p>}
      </section>
      <section aria-labelledby="preview">
        <h2 id="preview">{c.preview}</h2>
        {preview.length ? <>
          <p className="eh-note">{week[0]} – {week[1]} (ET) · {c.change}</p>
          <Table heading="preview" columns={[c.report, c.ticker, c.status, c.release, ...(c.local ? [c.local] : []), c.expiry, c.expected]}
            rows={preview.map(r => ({
              key: r.ticker,
              cells: [
                date(r.date), stock(r.ticker), r.dateStatus === 'confirmed' ? c.confirmed : c.estimated,
                r.etTime ? `${r.etTime} ET` : hourText(r.hour, WEEK[l]),
                ...(c.local ? [localWhenText(r, l)?.replace(c.local, '').trim() || WEEK[l].hourNone] : []),
                date(r.implied.expiry),
                <>{expectedText(r.implied.pct)}{r.implied.basis === 'event-split' && <small>{c.split}</small>}
                  <small>{impliedAsOf(r.implied, l)}</small></>,
              ],
            }))} />
          {split && <p className="eh-note">{c.split} · {ep.moveMethod['event-split']}</p>}
        </> : <p className="eh-empty">{!snap.calendarOk ? ep.nextUnknown : snap.packAt == null ? ep.moveUnknown : ep.moveUnavailable}</p>}
      </section>
      <h2>{c.method}</h2>
      <dl className="ep-read">
        <dt>{ep.read[0][0]}</dt><dd>{c.expectedDef}</dd>
        <dt>{ep.read[1][0]}</dt><dd>{ep.read[1][1]}</dd>
        <dt>{c.grade}</dt><dd>{c.gradeDef}</dd>
      </dl>
      <p><a href={earningsPath(l)}>{ep.hubH1}</a></p>
      <EarningsAppBar href={`/app?from=scorecard_${l}&l=${l}`} line={ep.stickyHubLine} sub={ep.stickySub}
        button={ep.stickyBtn} closeLabel={ep.stickyClose} />
      <footer className="eh-foot">{ep.disc}</footer>
    </main>
  );
}
