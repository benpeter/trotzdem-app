// Whether someone is at the computer, for how often GitHub is asked (server/github.js). It asks macOS only how long ago
// the last input was, which needs no permission: not what it was, and it listens to nothing.
import AppKit

final class Presence {
    // What makes it away at once.
    enum Shut { case locked, display, asleep, user }
    // Seconds without input until it is away; between two looks for a return; between two while it is locked or dark;
    // until a word that was not heard is said again.
    static let limit = 300.0, glance = 3.0, slow = 60.0, retry = 5.0

    private let idle: () -> Double
    private let shut: () -> Bool
    private let after: (Double, @escaping () -> Void) -> Void
    private let tell: (Bool, @escaping (Bool) -> Void) -> Void
    private var on = false
    private var away = false
    private var reasons: Set<Shut> = []
    // What the gateway heard last, nil for nothing yet; a word on its way, and whether it has to be said again after it.
    private var told: Bool?
    private var telling = false
    private var again = false

    // idle: seconds since the last input; shut: whether macOS says it is locked, dark or another user's; after: runs once in
    // so many seconds, in place of what was waiting; tell: says it to the gateway, answers whether that heard it.
    init(idle: @escaping () -> Double, shut: @escaping () -> Bool, after: @escaping (Double, @escaping () -> Void) -> Void,
         tell: @escaping (Bool, @escaping (Bool) -> Void) -> Void) {
        (self.idle, self.shut, self.after, self.tell) = (idle, shut, after, tell)
    }

    func start() {
        guard !on else { return }
        on = true
        look()
    }

    func stop() {
        on = false
        told = nil
    }

    // A new gateway knows nothing.
    func `repeat`() {
        told = nil
        again = telling
        say()
    }

    func shut(_ why: Shut, _ isShut: Bool) {
        if isShut { reasons.insert(why) } else { reasons.remove(why) }
        look()
    }

    private func look() {
        guard on else { return }
        if reasons.isEmpty {
            let quiet = idle()
            away = quiet >= Self.limit
            after(away ? Self.glance : max(Self.limit - quiet, 1)) { [weak self] in self?.look() }
        } else {
            away = true
            after(Self.slow) { [weak self] in
                guard let self else { return }
                // Someone types and nothing is shut: macOS did not say that it ended.
                if self.on, self.idle() < Self.slow / 2, !self.shut() { self.reasons = [] }
                self.look()
            }
        }
        say()
    }

    // One word at a time, so an old one never arrives after a new one.
    private func say() {
        guard on, !telling, told != away else { return }
        telling = true
        let word = away
        tell(word) { [weak self] heard in
            guard let self else { return }
            self.telling = false
            if self.again { self.again = false } else if heard { self.told = word } else {
                return self.after(Self.retry) { [weak self] in self?.look() }
            }
            self.say()
        }
    }
}

extension Presence {
    // Seconds since the last input of any kind.
    static func sinceInput() -> Double { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!) }

    // This Mac's, on the main thread.
    static func ofThisMac(tell: @escaping (Bool, @escaping (Bool) -> Void) -> Void) -> Presence {
        var timer: DispatchSourceTimer?
        let presence = Presence(
            idle: sinceInput,
            shut: {
                let session = CGSessionCopyCurrentDictionary() as? [String: Any]
                return session?["CGSSessionScreenIsLocked"] as? Bool ?? false || !(session?[kCGSessionOnConsoleKey as String] as? Bool ?? true)
                    || CGDisplayIsAsleep(CGMainDisplayID()) != 0
            },
            after: { wait, run in
                timer?.cancel()
                let t = DispatchSource.makeTimerSource(queue: .main)
                t.schedule(deadline: .now() + wait, leeway: .milliseconds(Int(min(wait * 100, 1000))))
                t.setEventHandler(handler: run)
                t.resume()
                timer = t
            }, tell: tell)
        let workspace = NSWorkspace.shared.notificationCenter, system = DistributedNotificationCenter.default()
        let words: [(NotificationCenter, Notification.Name, Shut, Bool)] = [
            (system, Notification.Name("com.apple.screenIsLocked"), .locked, true), (system, Notification.Name("com.apple.screenIsUnlocked"), .locked, false),
            (workspace, NSWorkspace.screensDidSleepNotification, .display, true), (workspace, NSWorkspace.screensDidWakeNotification, .display, false),
            (workspace, NSWorkspace.willSleepNotification, .asleep, true), (workspace, NSWorkspace.didWakeNotification, .asleep, false),
            (workspace, NSWorkspace.sessionDidResignActiveNotification, .user, true), (workspace, NSWorkspace.sessionDidBecomeActiveNotification, .user, false),
        ]
        for (center, name, why, isShut) in words {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak presence] _ in presence?.shut(why, isShut) }
        }
        return presence
    }
}
