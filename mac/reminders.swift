// tro-reminders: the Trotzdem gateway's bridge to Reminders (EventKit), built into Trotzdem.app by build.sh.
// It prints JSON:
//   tro-reminders lists               the lists: [{ id, title, default }]
//   tro-reminders items <list id>     the list's open reminders, oldest first
//   tro-reminders complete <id>...    marks reminders completed
//   tro-reminders delete <id>...      deletes reminders
// Trotzdem.app starts the gateway that runs this, so macOS asks once whether Trotzdem may use Reminders;
// without access it exits with 2 and says so on stderr.
import EventKit
import Foundation

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

func output<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    guard let data = try? encoder.encode(value) else { fail("could not write the answer") }
    FileHandle.standardOutput.write(data)
}

// A store that may read and write reminders, asking macOS the first time.
func store() -> EKEventStore {
    let denied = "Trotzdem may not use Reminders: allow it in System Settings › Privacy & Security › Reminders"
    switch EKEventStore.authorizationStatus(for: .reminder) {
    case .fullAccess:
        break
    case .notDetermined:
        let asker = EKEventStore()
        let answered = DispatchSemaphore(value: 0)
        var granted = false
        asker.requestFullAccessToReminders { ok, _ in
            granted = ok
            answered.signal()
        }
        answered.wait()
        if !granted { fail(denied, code: 2) }
    default:
        fail(denied, code: 2)
    }
    return EKEventStore()
}

func day(_ c: DateComponents?) -> String? {
    guard let c, let y = c.year, let m = c.month, let d = c.day else { return nil }
    return String(format: "%04d-%02d-%02d", y, m, d)
}

func day(_ date: Date?) -> String? {
    date.flatMap { day(Calendar.current.dateComponents([.year, .month, .day], from: $0)) }
}

struct List: Encodable {
    let id: String
    let title: String
    let `default`: Bool
}

struct Item: Encodable {
    let id: String
    let title: String
    let notes: String?
    let url: String?
    let priority: Int
    let due: String?
    let created: String?
    let recurring: Bool
}

func lists() {
    let s = store()
    let fallback = s.defaultCalendarForNewReminders()?.calendarIdentifier
    output(s.calendars(for: .reminder).map {
        List(id: $0.calendarIdentifier, title: $0.title, default: $0.calendarIdentifier == fallback)
    })
}

func items(list id: String) {
    let s = store()
    guard let calendar = s.calendar(withIdentifier: id) else { fail("there is no Reminders list \(id)") }
    let predicate = s.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [calendar])
    let fetched = DispatchSemaphore(value: 0)
    var found: [EKReminder] = []
    s.fetchReminders(matching: predicate) { reminders in
        found = reminders ?? []
        fetched.signal()
    }
    fetched.wait()
    let oldest = found.sorted { ($0.creationDate ?? .distantPast) < ($1.creationDate ?? .distantPast) }
    output(oldest.map {
        Item(id: $0.calendarItemIdentifier, title: $0.title ?? "", notes: $0.notes, url: $0.url?.absoluteString,
             priority: $0.priority, due: day($0.dueDateComponents), created: day($0.creationDate),
             recurring: $0.hasRecurrenceRules)
    })
}

// Reminders that are gone already count as done.
func finish(_ ids: [String], delete: Bool) {
    let s = store()
    var done = 0
    do {
        for id in ids {
            guard let r = s.calendarItem(withIdentifier: id) as? EKReminder else { continue }
            if delete {
                try s.remove(r, commit: false)
            } else {
                r.isCompleted = true
                try s.save(r, commit: false)
            }
            done += 1
        }
        try s.commit()
    } catch {
        fail(error.localizedDescription)
    }
    output(["done": done])
}

let args = Array(CommandLine.arguments.dropFirst())
switch (args.first, args.count) {
case ("lists", 1): lists()
case ("items", 2): items(list: args[1])
case ("complete", 2...): finish(Array(args.dropFirst()), delete: false)
case ("delete", 2...): finish(Array(args.dropFirst()), delete: true)
default: fail("usage: tro-reminders lists | items <list id> | complete <id>... | delete <id>...")
}
