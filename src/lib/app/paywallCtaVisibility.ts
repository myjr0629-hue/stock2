// 시트가 실제로 표시된 프레임부터 관찰한다. 가려지거나 일찍 닫힌 표본은 아래로 추정하지 않는다.
type VisibilityStage = 'cta_seen' | 'cta_below' | 'cta_scrolled';
export type CtaObservation = { stage: VisibilityStage | null; scrolledAt: number | null; deadline?: number };

export function observePaywallCta(sheet: HTMLElement, button: HTMLElement, state: CtaObservation, emit: (stage: VisibilityStage) => void) {
  if (!window.IntersectionObserver || state.stage === 'cta_seen' || state.stage === 'cta_scrolled') return;
  let observer: IntersectionObserver | undefined;
  let frame = 0;
  let timer = 0;


  function stop() {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    observer?.disconnect();
    observer = undefined;
    sheet.removeEventListener('scroll', scroll);
  }
  function record(stage: VisibilityStage) {
    state.stage = stage;
    emit(stage);
    if (stage !== 'cta_below') stop();
  }
  function scroll() {
    // 맨 위로 돌아오면 스크롤 기록을 지운다 — 이후 레이아웃 변화로 보인 것은 스크롤 노출이 아니다(관문 12/8 16:1x)
    if (sheet.scrollTop > 0) state.scrolledAt ??= performance.now();
    else state.scrolledAt = null;
  }
  function samples(entries: IntersectionObserverEntry[]) {
    if (!observer || document.visibilityState === 'hidden') return;
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRatio < 1 || !entry.boundingClientRect.height || !entry.boundingClientRect.width) continue;
      const afterScroll = state.scrolledAt !== null && entry.time >= state.scrolledAt;
      if (state.stage === null) {
        record(entry.time <= (state.deadline ?? 0) && !afterScroll ? 'cta_seen' : 'cta_below');
      }
      if (state.stage === 'cta_below' && afterScroll) record('cta_scrolled');
      if (!observer) break;
    }
  }
  function visibility() {
    stop();
    // 숨겨진 동안은 1.5초 기한을 세지 않는다 — 판정 전에 숨으면 복귀 첫 프레임부터 다시(관문 12/8 15:5x)
    if (document.visibilityState === 'hidden') { if (state.stage === null) state.deadline = undefined; return; }
    if (state.stage === 'cta_seen' || state.stage === 'cta_scrolled') return;
    sheet.addEventListener('scroll', scroll, { passive: true });
    frame = window.requestAnimationFrame(start => {
      scroll();
      const deadline = state.deadline ??= start + 1500;
      observer = new window.IntersectionObserver((entries, source) => {
        if (source === observer) samples(entries);
      }, { root: sheet, threshold: 1 });
      observer.observe(button);
      if (!state.stage) timer = window.setTimeout(() => {
        if (!observer || document.visibilityState === 'hidden') return;
        samples(observer.takeRecords());
        if (!state.stage) record('cta_below');
      }, Math.max(0, deadline - performance.now()));
    });
  }
  visibility();
  document.addEventListener('visibilitychange', visibility);
  return () => {
    stop();
    if (state.stage === null) state.deadline = undefined; // 판정 전에 가려지면(약관 열기 등) 다시 보일 때 기한을 새로 준다
    document.removeEventListener('visibilitychange', visibility);
  };
}

// 안드 기존 관문에서 레이아웃이 바뀐 뒤의 상태를 별도로 잰다. 네이티브 뷰는 DOM 적중 검사 밖이다.
export function existingGateCtaState(sheet: HTMLElement, button: HTMLButtonElement) {
  if (button.disabled || button.closest('[inert]')) return 'hg_cta_disabled';
  const box = button.getBoundingClientRect();
  const root = sheet.getBoundingClientRect();
  if (!box.width || !box.height || box.top < Math.max(0, root.top + sheet.clientTop) ||
      box.bottom > Math.min(window.innerHeight, root.top + sheet.clientTop + sheet.clientHeight) ||
      box.left < 0 || box.right > window.innerWidth) return 'hg_cta_clipped';
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return button.contains(hit) ? 'hg_cta_ready' : 'hg_cta_covered';
}
