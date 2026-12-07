// NativeAppProvider의 기존 appStateChange 신호를 WebView 가시성과 함께 확인한다.
let appActive = true;

export function publishAppActivity(isActive: boolean) {
  appActive = isActive;
  document.dispatchEvent(new CustomEvent(isActive ? 'app:resume' : 'app:pause'));
}

export function isAppInForeground() {
  return appActive && document.visibilityState === 'visible';
}
