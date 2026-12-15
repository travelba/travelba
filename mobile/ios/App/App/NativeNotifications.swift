import Capacitor
import UIKit
import UserNotifications

/// Boutons des notifications. Mêmes identifiants que lib/crm/push-payload.ts (PUSH_ACTIONS).
enum NotificationCategories {
    static func register() {
        let ticket = action("OPEN_TICKET", "Voir mon billet", symbol: "ticket")
        let trip = action("OPEN_TRIP", "Mon voyage", symbol: "suitcase")
        let reply = action("REPLY_ADVISOR", "Répondre au conseiller", symbol: "bubble.left.and.bubble.right")
        let pay = action("OPEN_PAYMENT", "Voir le règlement", symbol: "creditcard")
        let categories: Set<UNNotificationCategory> = [
            UNNotificationCategory(identifier: "TBA_TRIP", actions: [ticket, trip], intentIdentifiers: [], options: []),
            UNNotificationCategory(identifier: "TBA_MESSAGE", actions: [reply], intentIdentifiers: [], options: []),
            UNNotificationCategory(identifier: "TBA_PAYMENT", actions: [pay], intentIdentifiers: [], options: []),
        ]
        UNUserNotificationCenter.current().setNotificationCategories(categories)
    }

    private static func action(_ id: String, _ title: String, symbol: String) -> UNNotificationAction {
        UNNotificationAction(
            identifier: id,
            title: title,
            options: [.foreground],
            icon: UNNotificationActionIcon(systemImageName: symbol)
        )
    }

    /// Écran ouvert par un geste. Même table que lib/crm/push-actions.ts.
    static func target(actionId: String, userInfo: [AnyHashable: Any]) -> String? {
        let url = userInfo["url"] as? String
        switch actionId {
        case "REPLY_ADVISOR": return "/mon-compte/messages"
        case "OPEN_PAYMENT": return "/mon-compte/transactions"
        case "OPEN_TICKET": return (userInfo["ticketUrl"] as? String) ?? url
        case UNNotificationDismissActionIdentifier: return nil
        default: return url
        }
    }
}

/// Rappels programmés sur l’iPhone, à partir du résumé widgets (champ reminders).
enum LocalReminders {
    static let prefix = "tba.reminder."
    static let limit = 16

    static func sync(_ reminders: [WidgetReminder]) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            let allowed = settings.authorizationStatus == .authorized
                || settings.authorizationStatus == .provisional
                || settings.authorizationStatus == .ephemeral
            center.getPendingNotificationRequests { pending in
                let ours = pending.map(\.identifier).filter { $0.hasPrefix(LocalReminders.prefix) }
                center.removePendingNotificationRequests(withIdentifiers: ours)
                guard allowed else { return }
                let now = Date()
                let rows = reminders
                    .filter { NativeRoute.isPortalPath($0.url) && !$0.title.isEmpty && !$0.id.isEmpty }
                    .map { ($0, Date(timeIntervalSince1970: $0.at / 1000)) }
                    .filter { $0.1.timeIntervalSince(now) > 60 && $0.1.timeIntervalSince(now) < 31 * 86400 }
                    .prefix(LocalReminders.limit)
                for (row, date) in rows {
                    let content = UNMutableNotificationContent()
                    content.title = String(row.title.prefix(80))
                    content.body = String(row.body.prefix(180))
                    content.sound = .default
                    content.threadIdentifier = "tba.trip"
                    content.categoryIdentifier = "TBA_TRIP"
                    content.userInfo = ["url": row.url, "local": true]
                    let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
                    let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
                    center.add(UNNotificationRequest(identifier: LocalReminders.prefix + row.id, content: content, trigger: trigger))
                }
            }
        }
    }
}

/// Notifications locales (rappels) : bannière au premier plan, écran du séjour au toucher.
/// Capacitor ne route vers JavaScript que les notifications distantes.
final class LocalNotificationHandler: NSObject, NotificationHandlerProtocol {
    static let shared = LocalNotificationHandler()

    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    func didReceive(response: UNNotificationResponse) {
        let info = response.notification.request.content.userInfo
        if let path = NotificationCategories.target(actionId: response.actionIdentifier, userInfo: info) {
            NativeRoute.open(path)
        }
    }
}
