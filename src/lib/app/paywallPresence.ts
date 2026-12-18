/**
 * ★12/18 지금 화면에 붙어 있는 ProPaywall 수(출처 무관). 안드 신규 관문 예산을 16초로 늘리면서,
 * 늦게 도착한 판정이 이미 열린 다른 결제 화면 위에 두 번째 결제 화면을 띄우지 않게 막는 데만 쓴다.
 */
let mounted = 0;

export function paywallMounted(): () => void {
  mounted += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    mounted = Math.max(0, mounted - 1);
  };
}

export function anyPaywallMounted(): boolean {
  return mounted > 0;
}

export function resetPaywallPresenceForTest() { mounted = 0; }
