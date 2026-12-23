// Where a new Reminders list goes (reminders.swift), as a function of its own so units.test.js can check it.
import EventKit

// An account EventKit offers. One that also has calendars can be there twice under the same name, once for
// the calendars and once for the reminders, as soon as Trotzdem may read the calendar too.
struct Place {
    let id: String
    let type: EKSourceType
    let title: String
    let lists: Int       // how many Reminders lists it has
    let isDefault: Bool  // whether the list for new reminders is in it

    var isICloud: Bool { type == .calDAV && title == "iCloud" }

    // In iCloud, so the list reaches the iPhone, the likeliest first; on this Mac only without any iCloud.
    // Never in another account.
    static func order(_ places: [Place]) -> [Place] {
        let icloud = places.filter(\.isICloud)
        guard !icloud.isEmpty else { return places.filter { $0.type == .local } }
        return icloud.filter(\.isDefault) + icloud.filter { !$0.isDefault && $0.lists > 0 }
            + icloud.filter { !$0.isDefault && $0.lists == 0 }
    }

    struct Nowhere: LocalizedError {
        var errorDescription: String? { "Reminders has neither iCloud nor a place on this Mac for a new list" }
    }

    // What `make` gives for the first place that takes it, or the error of the likeliest one.
    static func first<T>(of places: [Place], make: (String) throws -> T) throws -> T {
        var refused: Error?
        for place in order(places) {
            do { return try make(place.id) } catch { refused = refused ?? error }
        }
        throw refused ?? Nowhere()
    }
}
