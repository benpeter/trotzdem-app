import UserNotifications

// The notification of a meeting, from what the page says of it (web/meetings.js): who and how much, and for privacy mode a
// text that names nobody. Nothing else goes into it, since macOS keeps it.
enum MeetingNotice {
    static let category = "meeting"

    static func content(_ said: [String: Any], privacy: Bool) -> UNNotificationContent {
        let content = UNMutableNotificationContent()
        content.categoryIdentifier = category
        if privacy {
            content.title = said["unnamed"] as? String ?? "Tasks for a meeting"
            content.body = said["unnamedText"] as? String ?? ""
        } else {
            content.title = said["title"] as? String ?? ""
            content.body = said["text"] as? String ?? ""
        }
        return content
    }

    static func ids(of requests: [UNNotificationRequest]) -> [String] {
        requests.filter { $0.content.categoryIdentifier == category }.map(\.identifier)
    }

    // Out of Notification Centre, where they would go on naming people.
    static func takeBack() {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { center.removeDeliveredNotifications(withIdentifiers: ids(of: $0.map(\.request))) }
    }
}
