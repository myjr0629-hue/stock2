// 다른 판정끼리는 영향을 주지 않는다. 대기·표시 중인 시트가 하나라도 있으면 재제안만 양보한다.
const holds = new Set<symbol>();
const listeners = new Set<() => void>();
export const reofferBlocked = () => holds.size > 0;
export function subscribeReofferPriority(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function holdReoffer() {
  const id = Symbol();
  holds.add(id);
  if (holds.size === 1) listeners.forEach(fn => fn());
  return () => {
    if (holds.delete(id) && !holds.size) listeners.forEach(fn => fn());
  };
}
