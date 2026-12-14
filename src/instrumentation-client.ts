// Next의 push·replace는 경로가 커밋되기 전에 시작한다. 대시보드에서 떠나는 동안
// day0 타이머가 끝나도 시트를 띄우지 않도록 이동 시작만 알린다.
export function onRouterTransitionStart(href: string) {
  if (!/\/app-view\/dash\/?$/.test(window.location.pathname)) return;
  try {
    if (new URL(href, window.location.href).pathname === window.location.pathname) return;
    document.dispatchEvent(new Event('app:dashboard-leave'));
  } catch { /* 이동 자체에는 영향을 주지 않는다. */ }
}
