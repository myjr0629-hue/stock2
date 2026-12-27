'use client';
// 종목 고르기·공유 단추 — 고른 목록은 주소(t=)로만 옮긴다. 저장·전송 없음.
import { useMemo, useState } from 'react';

type C = { pick: string; ph: string; add: string; make: string; popular: string; remove: string; none: string; max: string };
export function Picker({ action, options, popular, initial, c, limit }: { action: string; options: [string, string, string][]; popular: string[]; initial: string[]; c: C; limit: number }) {
  const [picks, setPicks] = useState(initial), [text, setText] = useState(''), [msg, setMsg] = useState('');
  const names = useMemo(() => new Map(options.map(([t, n]) => [t, n])), [options]);
  const find = (raw: string) => {
    const s = raw.trim(), up = s.toUpperCase().split(/\s/)[0]!.replace('-', '.'), low = s.toLowerCase();
    if (!s) return '';
    if (names.has(up)) return up;
    const hit = (f: (n: string) => boolean) => options.find(([, a, b]) => f(a.toLowerCase()) || f(b.toLowerCase()))?.[0];
    return hit((n) => n === low) ?? (low.length > 1 ? hit((n) => n.startsWith(low)) ?? hit((n) => n.includes(low)) : undefined) ?? '';
  };
  const put = (t: string, now = picks) => {
    if (now.includes(t)) return now;
    if (now.length >= limit) { setMsg(c.max); return now; }
    setMsg(''); const next = [...now, t]; setPicks(next); return next;
  };
  const addText = () => { if (!text.trim()) return picks; const t = find(text); if (!t) { setMsg(c.none); return null; } setText(''); return put(t); };
  return (
    <form action={action} method="get" onSubmit={(e) => {
      e.preventDefault(); const next = addText(); if (next?.length) window.location.assign(`${action}?t=${next.join(',')}`);
    }}>
      <label className="my-l" htmlFor="my-in">{c.pick}</label>
      {picks.length > 0 && <div className="my-chips">{picks.map((t) => (
        <button type="button" key={t} className="on" aria-label={`${t} ${c.remove}`} onClick={() => { setMsg(''); setPicks(picks.filter((x) => x !== t)); }}>{t}<span aria-hidden> ×</span></button>
      ))}</div>}
      <div className="my-row">
        <input id="my-in" list="my-list" value={text} placeholder={c.ph} autoComplete="off" autoCapitalize="characters" enterKeyHint="done"
          onChange={(e) => { setText(e.target.value); setMsg(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { e.preventDefault(); addText(); } }} />
        <button type="button" onClick={addText}>{c.add}</button>
      </div>
      <datalist id="my-list">{options.map(([t, n]) => <option key={t} value={t}>{n}</option>)}</datalist>
      <p className="my-msg" role="status">{msg}</p>
      <div className="my-l2">{c.popular}</div>
      <div className="my-chips">{popular.filter((t) => names.has(t) && !picks.includes(t)).map((t) => <button type="button" key={t} onClick={() => put(t)}>+ {t}</button>)}</div>
      <button className="my-go" type="submit" disabled={!picks.length && !text.trim()}>{c.make}</button>
    </form>
  );
}

export function ShareButtons({ url, text, image, c }: { url: string; text: string; image: string; c: { share: string; copied: string; save: string } }) {
  const [done, setDone] = useState(false);
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`); setDone(true); setTimeout(() => setDone(false), 2500);
    } catch { /* 사용자가 공유 창을 닫음 */ }
  };
  return (
    <div className="my-share">
      <button type="button" onClick={share}>{done ? c.copied : c.share}</button>
      <a href={image} download="my-2026.png">{c.save}</a>
    </div>
  );
}
