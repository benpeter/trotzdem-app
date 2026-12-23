// Checks mac/places.swift: units.test.js compiles the two together and runs them. One line per failure.
import EventKit

@main struct Checks {
    static var failed = 0
    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    struct Refused: LocalizedError { let errorDescription: String? }
    static func place(_ id: String, _ type: EKSourceType = .calDAV, _ title: String = "iCloud", lists: Int = 0, isDefault: Bool = false) -> Place {
        Place(id: id, type: type, title: title, lists: lists, isDefault: isDefault)
    }
    // Where a list ends up when some places refuse, which were asked, and the error.
    static func made(_ places: [Place], refuse: [String: String] = [:]) -> (at: String?, asked: [String], error: String?) {
        var asked: [String] = []
        do {
            let at = try Place.first(of: places) { id -> String in
                asked.append(id)
                if let why = refuse[id] { throw Refused(errorDescription: why) }
                return id
            }
            return (at, asked, nil)
        } catch { return (nil, asked, error.localizedDescription) }
    }

    static func main() {
        let mac = place("mac", .local, "On My Mac"), work = place("work", .exchange, "Work", lists: 3, isDefault: true)
        // With access to the calendar too, iCloud is there twice: once for calendars, once for reminders.
        let calendars = place("calendars"), reminders = place("reminders", lists: 31)
        var m = made([mac, work, calendars, reminders], refuse: ["calendars": "That account does not support reminders."])
        check("the iCloud with reminder lists, though the calendars' comes first", m.at == "reminders" && m.asked == ["reminders"])
        m = made([calendars, reminders, place("new", lists: 1, isDefault: true)])
        check("the one of the default list before the others", m.at == "new")
        m = made([calendars, place("empty")], refuse: ["calendars": "no"])
        check("one refuses: the next", m.at == "empty" && m.asked == ["calendars", "empty"])
        m = made([mac, calendars, reminders], refuse: ["calendars": "That account does not support reminders.", "reminders": "Full."])
        check("all of iCloud refuse: no list on the Mac", m.at == nil && m.asked == ["reminders", "calendars"])
        check("the reason is that of the best place", m.error == "Full.")
        check("no iCloud: on this Mac", made([work, mac]).at == "mac")
        m = made([work, place("other", .calDAV, "Example"), place("named", .exchange, "iCloud", lists: 2)])
        check("never in another account", m.at == nil && m.asked.isEmpty && m.error != nil)
        check("a list says iCloud by its own account", reminders.isICloud && !work.isICloud && !mac.isICloud && !place("x", .exchange, "iCloud").isICloud)
        exit(failed == 0 ? 0 : 1)
    }
}
