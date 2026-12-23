/**
 * 느린 응답 하나가 화면 전체를 붙잡지 않게 하는 두 도구. [2026-12-24]
 * 여러 회차가 겹칠 때(30초 주기 · 응답 18~40초) 늦게 끝난 «옛» 회차가 새 값을 덮지 않게 칸마다 회차 번호를 비교한다.
 */
export function createRunOrder() {
  let last = 0;
  const shown = new Map<string, number>();
  const isCurrent = (part: string, run: number) => run >= (shown.get(part) ?? 0);
  return {
    start: () => ++last,
    /** 이 칸에 더 새 회차가 이미 그려졌으면 false */
    isCurrent,
    /** 그려도 되면 «이 회차가 그렸다»고 적고 true */
    take(part: string, run: number) {
      if (!isCurrent(part, run)) return false;
      shown.set(part, run);
      return true;
    },
  };
}

export const LATE = Symbol('late');

/** ms 안에 안 끝나면 LATE — 원래 요청은 끊지 않는다(늦은 답을 따로 받는다). 실패는 그대로 던진다. */
export function orLate<T>(work: Promise<T>, ms: number): Promise<T | typeof LATE> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(LATE), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}
