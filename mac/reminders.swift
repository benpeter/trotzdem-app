// tro-reminders: the Trotzdem gateway's bridge to Reminders (EventKit), built into Trotzdem.app by build.sh.
// It prints JSON:
//   tro-reminders lists               the lists: [{ id, title, default, icloud }]
//   tro-reminders items <list id>     the list's open reminders, oldest first
//   tro-reminders complete <id>...    marks reminders completed
//   tro-reminders delete <id>...      deletes reminders
// and for the top 3, which Trotzdem keeps in a list of its own (server/top3.js):
//   tro-reminders create-list <title>          a new list, in iCloud, or on this Mac without one: { id }
//   tro-reminders delete-list <list id>        deletes a list that is empty
//   tro-reminders all <list id>                the list's reminders, completed ones too
//   tro-reminders add <list id> <title> <url>  a new reminder: { id }
//   tro-reminders rename <id> <title>          a reminder's new title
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
    let icloud: Bool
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
    let completed: Bool
}

// The accounts, as places.swift chooses among them.
func places(in s: EKEventStore) -> [Place] {
    let lists = s.calendars(for: .reminder)
    let usual = s.defaultCalendarForNewReminders()?.source?.sourceIdentifier
    return s.sources.map { source in
        Place(id: source.sourceIdentifier, type: source.sourceType, title: source.title,
              lists: lists.filter { $0.source?.sourceIdentifier == source.sourceIdentifier }.count,
              isDefault: source.sourceIdentifier == usual)
    }
}

func lists() {
    let s = store()
    let fallback = s.defaultCalendarForNewReminders()?.calendarIdentifier
    let icloud = Set(places(in: s).filter(\.isICloud).map(\.id))
    output(s.calendars(for: .reminder).map {
        List(id: $0.calendarIdentifier, title: $0.title, default: $0.calendarIdentifier == fallback,
             icloud: $0.source.map { icloud.contains($0.sourceIdentifier) } ?? false)
    })
}

func calendar(_ id: String, in s: EKEventStore) -> EKCalendar {
    guard let calendar = s.calendar(withIdentifier: id) else { fail("there is no Reminders list \(id)") }
    return calendar
}

func reminders(_ predicate: NSPredicate, in s: EKEventStore) -> [EKReminder] {
    let fetched = DispatchSemaphore(value: 0)
    var found: [EKReminder] = []
    s.fetchReminders(matching: predicate) { reminders in
        found = reminders ?? []
        fetched.signal()
    }
    fetched.wait()
    return found
}

func items(list id: String, completed: Bool = false) {
    let s = store()
    let lists = [calendar(id, in: s)]
    let predicate = completed ? s.predicateForReminders(in: lists)
        : s.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: lists)
    let found = reminders(predicate, in: s)
    let oldest = found.sorted { ($0.creationDate ?? .distantPast) < ($1.creationDate ?? .distantPast) }
    output(oldest.map {
        Item(id: $0.calendarItemIdentifier, title: $0.title ?? "", notes: $0.notes, url: $0.url?.absoluteString,
             priority: $0.priority, due: day($0.dueDateComponents), created: day($0.creationDate),
             recurring: $0.hasRecurrenceRules, completed: $0.isCompleted)
    })
}

// All or none: the tasks they became go from the notes only when every one is open again.
func reopen(_ ids: [String]) {
    let s = store()
    do {
        for id in ids {
            guard let r = s.calendarItem(withIdentifier: id) as? EKReminder else { fail("one of them is gone from Reminders") }
            r.isCompleted = false
            try s.save(r, commit: false)
        }
        try s.commit()
    } catch {
        fail(error.localizedDescription)
    }
    output(["done": ids.count])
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

func createList(_ title: String) {
    let id: String
    do {
        id = try Place.first(of: places(in: store())) { place in
            let s = store() // a new one each time, so nothing of a refused list is left in it
            let list = EKCalendar(for: .reminder, eventStore: s)
            list.title = title
            list.source = s.source(withIdentifier: place)
            try s.saveCalendar(list, commit: true)
            return list.calendarIdentifier
        }
    } catch {
        fail(error.localizedDescription)
    }
    output(["id": id])
}

func deleteList(_ id: String) {
    let s = store()
    let list = calendar(id, in: s)
    guard reminders(s.predicateForReminders(in: [list]), in: s).isEmpty else { fail("the list \(list.title) is not empty") }
    do { try s.removeCalendar(list, commit: true) } catch { fail(error.localizedDescription) }
    output(["done": 1])
}

func add(list id: String, title: String, url: String) {
    let s = store()
    let r = EKReminder(eventStore: s)
    r.calendar = calendar(id, in: s)
    r.title = title
    r.url = URL(string: url)
    do { try s.save(r, commit: true) } catch { fail(error.localizedDescription) }
    output(["id": r.calendarItemIdentifier])
}

func rename(_ id: String, title: String) {
    let s = store()
    guard let r = s.calendarItem(withIdentifier: id) as? EKReminder else { return output(["done": 0]) }
    r.title = title
    do { try s.save(r, commit: true) } catch { fail(error.localizedDescription) }
    output(["done": 1])
}

@main struct Helper {
    static func main() {
        let args = Array(CommandLine.arguments.dropFirst())
        switch (args.first, args.count) {
        case ("lists", 1): lists()
        case ("items", 2): items(list: args[1])
        case ("complete", 2...): finish(Array(args.dropFirst()), delete: false)
        case ("delete", 2...): finish(Array(args.dropFirst()), delete: true)
        case ("reopen", 2...): reopen(Array(args.dropFirst()))
        case ("create-list", 2): createList(args[1])
        case ("delete-list", 2): deleteList(args[1])
        case ("all", 2): items(list: args[1], completed: true)
        case ("add", 4): add(list: args[1], title: args[2], url: args[3])
        case ("rename", 3): rename(args[1], title: args[2])
        default:
            fail("usage: tro-reminders lists | items <list id> | complete <id>... | delete <id>... | reopen <id>... | create-list <title>"
                + " | delete-list <list id> | all <list id> | add <list id> <title> <url> | rename <id> <title>")
        }
    }
}
