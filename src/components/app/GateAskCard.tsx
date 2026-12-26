'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { claimGateAsk, finishGateAsk, gateAskDue, readGateAskSwitch } from '@/lib/app/gateAsk';
import type { GateAskReason, GateLocale } from '@/lib/app/funnelSchema';
import s from './GateAskCard.module.css';

const COPY: Record<GateLocale, { question: string; choices: [GateAskReason, string][]; renew: string; thanks: string }> = {
  ko: {
    question: '아직 시작하지 않는 이유가 있나요?',
    choices: [
      ['ga_more', '더 써 보고 결정할게요'], ['ga_renew', '자동으로 결제될까 걱정돼요'], ['ga_price', '가격이 부담돼요'],
      ['ga_value', '무엇이 열리는지 모르겠어요'], ['ga_code', '쿠폰 코드를 찾고 있어요'],
    ],
    renew: '체험이 끝나기 24시간 전까지 스토어 구독 화면에서 끄면 요금이 나가지 않아요.',
    thanks: '알려 주셔서 고맙습니다.',
  },
  en: {
    question: 'What’s holding you back?',
    choices: [
      ['ga_more', 'I want to try the app more first'], ['ga_renew', 'I’m worried about being charged'], ['ga_price', 'It costs too much'],
      ['ga_value', 'I’m not sure what I’d get'], ['ga_code', 'I’m looking for a coupon code'],
    ],
    renew: 'Cancel in your store’s subscription settings at least 24 hours before the trial ends and you won’t be charged.',
    thanks: 'Thanks for telling us.',
  },
  ja: {
    question: 'まだ始めない理由はありますか？',
    choices: [
      ['ga_more', 'もう少し使ってから決めたい'], ['ga_renew', '自動で課金されるのが心配'], ['ga_price', '料金が高い'],
      ['ga_value', '何が使えるのか分からない'], ['ga_code', 'クーポンコードを探している'],
    ],
    renew: 'トライアル終了の24時間前までにストアの定期購読画面で解約すれば、料金はかかりません。',
    thanks: 'ご回答ありがとうございます。',
  },
};

function record(stage: 'gate_ask_show' | 'gate_ask_pick', src: 'hard_gate_all' | GateAskReason) {
  void import('@/lib/app/funnel').then(m => m.trackFunnel(stage, { src })).catch(() => {});
}

/** 결제 시트의 맨 끝 자식으로만 둔다. blocked = 같은 화면에 Play 취소 질문이 떴다 → 그날은 거둔다. */
export function GateAskCard({ locale, visible, trial, blocked }: {
  locale: GateLocale; visible: boolean; trial: boolean; blocked: boolean;
}) {
  const t = COPY[locale];
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<GateAskReason | null>(null);
  const picking = useRef(false);
  const slot = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const answer = useRef<HTMLParagraphElement>(null);
  const shown = open && !blocked;
  if (open && blocked) setOpen(false); // 질문이 닫힌 뒤에도 다시 나오지 않게

  useEffect(() => {
    if (!visible || blocked || open || !gateAskDue()) return;
    let alive = true;
    void readGateAskSwitch().then(on => { if (alive && on && gateAskDue()) setOpen(true); });
    return () => { alive = false; };
  }, [visible, blocked, open]);

  // 시트는 화면 가운데에 놓이므로 높이가 늘면 결제 버튼이 위로 밀린다. 자리는 높이 0으로 두고(내용은 시트 안에서
  // 스크롤된다), 스크롤 없는 시트만 아래 여백으로 늘린 뒤 같은 만큼 음수 여백을 줘 위쪽 위치를 지킨다.
  useLayoutEffect(() => {
    const el = slot.current, sheet = el?.parentElement, overlay = sheet?.parentElement;
    if (!shown || !visible || !el || !card.current || !sheet || !overlay) return;
    const end = parseFloat(getComputedStyle(sheet).paddingBottom) || 0;
    if (el.offsetTop + end > sheet.clientHeight + 1) return;
    const room = overlay.clientHeight - sheet.offsetTop - sheet.offsetHeight - parseFloat(getComputedStyle(el).scrollMarginBottom);
    const grow = Math.floor(Math.min(room, card.current.offsetHeight));
    if (!(grow > 0)) return;
    sheet.style.maxHeight = `${sheet.offsetHeight + grow + 1}px`;
    sheet.style.marginBottom = `${-grow}px`;
    el.style.height = `${grow}px`;
    return () => {
      sheet.style.maxHeight = sheet.style.marginBottom = el.style.height = '';
    };
  }, [shown, visible]);

  // 질문만 걸쳐 보인 것은 세지 않는다. 첫 답까지 화면에 들어온 때가 한 번이다.
  useEffect(() => {
    const target = first.current;
    if (!shown || !visible || !target || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver(entries => {
      if (document.visibilityState === 'hidden' || !entries.some(e => e.isIntersecting && e.intersectionRatio >= 0.9)) return;
      seen.disconnect();
      if (claimGateAsk()) record('gate_ask_show', 'hard_gate_all');
    }, { threshold: 0.9 });
    seen.observe(target);
    return () => seen.disconnect();
  }, [shown, visible]);

  useLayoutEffect(() => { if (picked) answer.current?.focus({ preventScroll: true }); }, [picked]);

  if (!shown) return null;
  function pick(reason: GateAskReason) {
    if (picking.current) return;
    picking.current = true;
    // 답으로 바뀌어도 높이를 유지한다 — 줄어들면 맨 아래까지 내린 화면이 움직인다.
    if (card.current) card.current.style.minHeight = `${card.current.getBoundingClientRect().height}px`;
    finishGateAsk();
    record('gate_ask_pick', reason);
    setPicked(reason);
  }
  return (
    <div className={s.slot} ref={slot} data-gate-ask="" lang={locale}>
      <section className={s.card} ref={card} aria-labelledby="gate-ask-title">
        <h2 className={s.title} id="gate-ask-title">{t.question}</h2>
        {picked
          ? <p className={s.answer} ref={answer} tabIndex={-1}>{picked === 'ga_renew' && trial ? t.renew : t.thanks}</p>
          : t.choices.map(([reason, label], i) => (
            <button key={reason} type="button" className={s.choice} ref={i ? undefined : first} onClick={() => pick(reason)}>{label}</button>
          ))}
      </section>
    </div>
  );
}
