'use client';

// ============================================================================
// MetricInfo — a reusable, noticeable info affordance for app metric labels.
// Cyan glowing "i" button (GEX-style) that opens a centered popup explaining the
// metric in the user's language. Drop next to any label:
//
//   <MetricInfo term="gex" locale={locale} />
//
// Centered popup is portaled to <body> so no ancestor transform can trap it.
// ★2026-09-29: «가운데라 네이티브 배너와 안 겹친다»는 가정은 긴 설명에서 틀린다(계산) —
//   darkPool 설명(en 909자·ko 512자)은 카드가 500px 을 넘어, 가운데 두어도 아래 끝(닫기 버튼)이
//   배너 띠(iOS 기준 화면 바닥 위 약 114~177pt = 세이프 34 + 마진 80 + 배너 63)에 걸린다.
//   그래서 열린 동안 배너를 내린다(useBannerSuppression — 겹쳐 열린 팝업 수를 센다).
// App-only component — web product pages never import it.
// ============================================================================

import { useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { METRIC_GLOSSARY, DASH_METRICS, CLOSE_LABEL, type GlossaryEntry, type Lang, type MetricTerm } from './metricGlossary';

function pick<T>(rec: Record<Lang, T>, locale: string): T {
  return rec[(locale as Lang)] ?? rec.en;
}

type MetricProps = {
  term: MetricTerm;
  locale?: string;
  size?: number;
  /** 이 화면의 «그 값»이 무엇을 기준으로 계산됐는지(예: 만기·자료 날짜). 뜻풀이 아래 한 줄로 보인다.
   *  라벨은 업계어 그대로 두고, 기준은 팝업에서 밝힌다(카드 크기를 키우지 않는다). */
  note?: string | null;
  /** 부모가 «<button>»(눌러 열리는 카드)일 때 true — button 안의 button 은 서버 렌더 HTML 을 파서가 깨뜨려(하이드레이션 불일치)
   *  같은 모양의 span[role=button] 으로 그린다. 기본 false = 기존 동작 그대로. */
  asSpan?: boolean;
};

export function MetricInfo(props: MetricProps) {
  return <InfoButton {...props} entry={METRIC_GLOSSARY[props.term]} />;
}

export function DashMetricInfo(props: MetricProps & { term: keyof typeof DASH_METRICS }) {
  return <InfoButton {...props} entry={DASH_METRICS[props.term]} />;
}

function InfoButton({
  entry,
  locale = 'en',
  size = 16,
  note,
  asSpan = false,
}: MetricProps & { entry: GlossaryEntry }) {
  const [open, setOpen] = useState(false);
  useBannerSuppression(open);
  if (!entry) return null;

  const title = pick(entry.title, locale);
  const body = pick(entry.body, locale);
  const close = pick(CLOSE_LABEL, locale);

  const triggerStyle: CSSProperties = {
    // Hard-pin the box so it stays a perfect circle everywhere. iOS WebKit
    // gives <button> a native appearance that enforces min sizing and would
    // otherwise squash this tiny circle into an oval — appearance:none kills it.
    appearance: 'none', WebkitAppearance: 'none', boxSizing: 'border-box',
    width: size, height: size, minWidth: size, minHeight: size, maxWidth: size, maxHeight: size,
    aspectRatio: '1 / 1', borderRadius: '50%', flex: '0 0 auto', flexShrink: 0, alignSelf: 'center', padding: 0, margin: 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    fontSize: Math.round(size * 0.62), fontWeight: 800, fontStyle: 'italic', lineHeight: 1,
    cursor: 'pointer', verticalAlign: 'middle',
    color: open ? '#06121a' : 'var(--cyan)',
    background: open ? 'var(--cyan)' : 'var(--cyan-dim)',
    border: '1px solid var(--cyan)',
    boxShadow: 'var(--glow-cyan)',
  };

  return (
    <>
      {asSpan ? (
        <span
          role="button"
          tabIndex={-1}
          aria-label={title}
          onClick={(e) => { e.stopPropagation(); setOpen(true); }}
          style={triggerStyle}
        >
          i
        </span>
      ) : (
        <button
          type="button"
          aria-label={title}
          onClick={(e) => { e.stopPropagation(); setOpen(true); }}
          style={triggerStyle}
        >
          i
        </button>
      )}

      {open && typeof document !== 'undefined' && createPortal(
        <div style={overlay} onClick={() => setOpen(false)} role="dialog" aria-modal="true">
          <style>{`@keyframes miPop{from{opacity:0;transform:scale(0.92)}to{opacity:1;transform:scale(1)}}@keyframes miFade{from{opacity:0}to{opacity:1}}`}</style>
          <div style={cardStyle} onClick={(e) => e.stopPropagation()}>
            <div style={titleStyle}>{title}</div>
            <div style={bodyStyle}>{body}</div>
            {note ? <div style={noteStyle}>{note}</div> : null}
            <button type="button" style={closeStyle} onClick={() => setOpen(false)}>{close}</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const overlay: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 9999,
  background: 'rgba(2,6,16,0.6)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 22,
  animation: 'miFade 0.18s ease',
};
const cardStyle: CSSProperties = {
  width: '100%', maxWidth: 380, background: 'var(--bg-elev)', borderRadius: 20,
  border: '1px solid var(--border-strong)', padding: '18px 20px',
  boxShadow: '0 20px 60px rgba(0,0,0,0.6)', animation: 'miPop 0.22s cubic-bezier(0.34,1.4,0.5,1)',
};
const titleStyle: CSSProperties = { fontSize: 15, fontWeight: 700, color: 'var(--text)', marginBottom: 8 };
const bodyStyle: CSSProperties = { fontSize: 13, lineHeight: 1.65, color: 'var(--text-dim)' };
const noteStyle: CSSProperties = {
  marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-strong)',
  fontSize: 12, lineHeight: 1.55, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'pre-line',   // note 가 여러 줄(기준 날짜 + «범위 밖» 이유)일 때 줄마다 — levelInfoNote
};
const closeStyle: CSSProperties = {
  marginTop: 18, width: '100%', padding: 12, borderRadius: 12,
  background: 'var(--cyan-dim)', color: 'var(--cyan)', border: '1px solid var(--cyan)',
  fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

export default MetricInfo;
