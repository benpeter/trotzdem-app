// Checks mac/notice.swift: units.test.js compiles the two together and runs them. One line per failure.
import Foundation
import UserNotifications

@main struct Checks {
    static var failed = 0
    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    static func main() {
        let body: [String: Any] = ["type": "meeting", "title": "Weekly with Mira: 3 things", "text": "In 10 min · Mira", "unnamed": "3 things for your next meeting"]
        let open = MeetingNotice.content(body, privacy: false)
        check("with names", open.title == "Weekly with Mira: 3 things" && open.body == "In 10 min · Mira")
        let quiet = MeetingNotice.content(body, privacy: true)
        check("without names", quiet.title == "3 things for your next meeting")
        for (what, text) in [("body", quiet.body), ("subtitle", quiet.subtitle), ("thread", quiet.threadIdentifier), ("target", quiet.targetContentIdentifier ?? "")] {
            check("nothing in its \(what)", text.isEmpty)
        }
        check("nothing is carried along", quiet.userInfo.isEmpty && quiet.attachments.isEmpty)
        let ask: [String: Any] = ["title": "Weekly in 10 min", "text": "Do you have tasks for these people?", "unnamed": "Your next meeting", "unnamedText": "Do you have tasks for the people in it?"]
        let asked = MeetingNotice.content(ask, privacy: true)
        check("a question without the title", asked.title == "Your next meeting" && asked.body == "Do you have tasks for the people in it?" && asked.userInfo.isEmpty)
        // An older page says no text without names.
        let old = MeetingNotice.content(["title": "Weekly with Mira: 3 things", "text": "Now · Mira"], privacy: true)
        check("no names without such a text either", !"\(old.title) \(old.body)".contains("Mira") && !old.title.isEmpty)
        for c in [open, quiet] {
            check("a click opens the meeting", c.categoryIdentifier == MeetingNotice.category)
            check("no sound", c.sound == nil)
        }
        let other = UNMutableNotificationContent()
        other.title = "No Slack message to add"
        let delivered = [("a", open), ("b", other as UNNotificationContent), ("c", quiet)].map { UNNotificationRequest(identifier: $0.0, content: $0.1, trigger: nil) }
        check("those of meetings go, the others stay", MeetingNotice.ids(of: delivered) == ["a", "c"])
        check("none there", MeetingNotice.ids(of: []).isEmpty)
        exit(failed == 0 ? 0 : 1)
    }
}
