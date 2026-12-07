import { couponGuide } from './couponGuide';
import { paymentSheetPending } from './paymentSheetActivity';
import { gateSheetRequestPending } from './trialAnnounce';
import { wlUI } from './watchlistUI';

// 앱 안에서 실제 화면을 가리는 시트와 그 열기 요청. 코드 복귀 후 권한 조회는 포함하지 않는다.
export function coveringSheet() {
  const ui = wlUI.getSnapshot();
  return paymentSheetPending() || gateSheetRequestPending() || !!couponGuide.getSnapshot() || !!ui.paywall || !!ui.sheet;
}
