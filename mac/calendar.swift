// tro-calendar: the Trotzdem gateway's look at the Mac's calendar (EventKit), built into Trotzdem.app by build.sh.
// It only reads, and prints JSON:
//   tro-calendar calendars          the calendars: [{ id, title, account }]
//   tro-calendar events <from> <to> the events between two times in milliseconds, with who is invited (server/calendar.js)
//   tro-calendar watch              a line each time the calendar changes, until its input closes
// Trotzdem.app starts the gateway that runs this, so macOS asks once whether Trotzdem may read the calendar;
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

// A store that may read events, asking macOS the first time.
func store() -> EKEventStore {
    let denied = "Trotzdem may not read the calendar: allow full access in System Settings › Privacy & Security › Calendars"
    switch EKEventStore.authorizationStatus(for: .event) {
    case .fullAccess:
        break
    case .notDetermined:
        let asker = EKEventStore()
        let answered = DispatchSemaphore(value: 0)
        var granted = false
        asker.requestFullAccessToEvents { ok, _ in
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

struct CalendarInfo: Encodable {
    let id: String
    let title: String
    let account: String
}

struct Person: Encodable {
    let name: String
    let address: String?
    let me: Bool
    let room: Bool
}

struct Event: Encodable {
    let id: String
    let title: String
    let start: Int
    let end: Int
    let allDay: Bool
    let cancelled: Bool
    let declined: Bool
    let calendar: String
    let people: [Person]
}

func calendars() {
    output(store().calendars(for: .event).filter { $0.type != .birthday }.map {
        CalendarInfo(id: $0.calendarIdentifier, title: $0.title, account: $0.source?.title ?? "")
    })
}

func person(_ p: EKParticipant) -> Person {
    let url = p.url.absoluteString
    let mail = url.lowercased().hasPrefix("mailto:") ? String(url.dropFirst(7)).removingPercentEncoding : nil
    let address = mail.flatMap { $0.contains("@") ? $0 : nil }
    return Person(name: p.name ?? "", address: address, me: p.isCurrentUser, room: p.participantType == .room || p.participantType == .resource)
}

func milliseconds(_ date: Date?) -> Int { Int(((date?.timeIntervalSince1970 ?? 0) * 1000).rounded()) }

func events(from: Double, to: Double) {
    let s = store()
    let predicate = s.predicateForEvents(withStart: Date(timeIntervalSince1970: from / 1000), end: Date(timeIntervalSince1970: to / 1000), calendars: nil)
    output(s.events(matching: predicate).filter { $0.calendar?.type != .birthday }.map { e in
        let invited = e.attendees ?? []
        // The organizer is not always among them.
        let organizer = e.organizer.flatMap { o in invited.contains { $0.url == o.url } ? nil : o }
        return Event(id: e.eventIdentifier ?? e.calendarItemIdentifier, title: e.title ?? "", start: milliseconds(e.startDate), end: milliseconds(e.endDate),
                     allDay: e.isAllDay, cancelled: e.status == .canceled,
                     declined: invited.contains { $0.isCurrentUser && $0.participantStatus == .declined },
                     calendar: e.calendar?.calendarIdentifier ?? "", people: (invited + [organizer].compactMap { $0 }).map(person))
    })
}

func watch() -> Never {
    let s = store()
    NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: s, queue: .main) { _ in
        FileHandle.standardOutput.write(Data("changed\n".utf8))
    }
    FileHandle.standardInput.readabilityHandler = { if $0.availableData.isEmpty { exit(0) } }
    RunLoop.main.run()
    exit(0)
}

let args = Array(CommandLine.arguments.dropFirst())
switch (args.first, args.count) {
case ("calendars", 1): calendars()
case ("events", 3):
    guard let from = Double(args[1]), let to = Double(args[2]) else { fail("the times are milliseconds since 1970") }
    events(from: from, to: to)
case ("watch", 1): watch()
default: fail("usage: tro-calendar calendars | events <from> <to> | watch")
}
