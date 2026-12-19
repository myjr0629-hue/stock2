// ============================================================================
// ★12/19 조용한 알림(Provisional Authorization) — 첫 실행 알림 단계에서 [나중에]를 고른 iOS 사용자에게
// 권한 창 없이 «조용히 배달»(알림 센터에만, 소리·배너 없음) 권한을 받는다. 사용자는 알림 센터에서 [유지]/[끄기]를 고른다.
// 권한 창을 띄우지 않는다: 상태가 notDetermined 일 때만 .provisional 을 요청하고, 그 밖의 상태는 그대로 돌려준다.
// ============================================================================

import Foundation
import Capacitor
import UserNotifications

@objc(QuietPushPlugin)
public class QuietPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "QuietPushPlugin"
    public let jsName = "QuietPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestProvisional", returnType: CAPPluginReturnPromise)
    ]

    private static func name(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: return "prompt"
        case .denied: return "denied"
        case .authorized: return "granted"
        case .provisional: return "provisional"
        case .ephemeral: return "granted"
        @unknown default: return "unknown"
        }
    }

    @objc func requestProvisional(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else {
                call.resolve(["status": QuietPushPlugin.name(settings.authorizationStatus)])
                return
            }
            center.requestAuthorization(options: [.alert, .sound, .badge, .provisional]) { ok, _ in
                center.getNotificationSettings { after in
                    call.resolve(["status": ok ? QuietPushPlugin.name(after.authorizationStatus) : "denied"])
                }
            }
        }
    }
}
