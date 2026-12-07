// DOM에 시트가 생기기 전의 요청도 첫 실행 자동 제안이 관찰할 수 있게 한다.
const listeners = new Set<() => void>();
const requests = new Set<symbol>();

export function notifyPaymentSheetActivity() {
  listeners.forEach(listener => listener());
}

export function subscribePaymentSheetActivity(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const paymentSheetPending = () => requests.size > 0;

export function beginPaymentSheetRequest() {
  const request = Symbol();
  requests.add(request);
  notifyPaymentSheetActivity();
  return () => {
    if (requests.delete(request)) notifyPaymentSheetActivity();
  };
}
