import AppKit
import ApplicationServices
import CoreAudio

// Who is in a Slack huddle, for "You're meeting" (server/meetings.js). Slack's microphone says that there may be one;
// then the huddle's own window has who is in it, through the Accessibility permission. Never the main window, nor the
// messages in the huddle's. Not in the App Store edition.

// The parts of a window it looks at; the checks have made-up ones.
protocol HuddleNode {
    var role: String { get }
    var title: String { get }
    var id: String { get }
    var classes: [String] { get }
    var children: [Self] { get }
}

enum Huddle {
    struct Person: Equatable {
        let id: String
        var name: String
    }

    // nil: none of the windows is a huddle; empty: nobody else is in it yet.
    static func people<Node: HuddleNode>(in windows: [Node]) -> [Person]? {
        for window in windows where window.title.range(of: #"\[[^\]]+\]$"#, options: .regularExpression) == nil {
            var tiles: [Node] = []
            var seen = 0
            func walk(_ n: Node) {
                seen += 1
                let classes = n.classes
                guard seen < 5000, !classes.contains(where: { messages.contains($0) }) else { return }
                if classes.contains("p-huddle_peer_tile") { tiles.append(n) }
                n.children.forEach(walk)
            }
            walk(window)
            if !tiles.isEmpty { return people(tiles) }
        }
        return nil
    }

    private static let messages: Set = ["c-virtual_list", "c-message_list", "p-message_pane", "p-threads_flexpane"]

    private static func people<Node: HuddleNode>(_ tiles: [Node]) -> [Person] {
        var out: [Person] = []
        for tile in tiles {
            guard let id = member(tile.id), !tile.id.contains("gridcell-self_") else { continue }
            let name = name(tile.title)
            if let i = out.firstIndex(where: { $0.id == id }) {
                if out[i].name.isEmpty { out[i].name = name }
            } else {
                out.append(Person(id: id, name: name))
            }
        }
        return out
    }

    // "huddle-grid-gridcell-U0SAMPLE1": the member's id in Slack.
    private static func member(_ id: String) -> String? {
        guard let cell = id.range(of: "gridcell-") else { return nil }
        let rest = id[cell.upperBound...]
        guard let m = rest.range(of: #"(?<![A-Za-z0-9])[UW][A-Z0-9]{5,}(?![A-Za-z0-9])"#, options: .regularExpression) else { return nil }
        return String(rest[m])
    }

    // Only as Slack says it in English; in other languages the id alone counts.
    private static func name(_ title: String) -> String {
        guard title.hasPrefix("View "), let end = title.range(of: #"['’]s profile$"#, options: .regularExpression) else { return "" }
        return String(title[title.index(title.startIndex, offsetBy: 5)..<end.lowerBound])
    }

    // From the first look at its window until the microphone was off for 10 seconds.
    struct Life {
        enum Step: Equatable { case none, people([Person]), ended }
        private var running = false
        private var off: Double?

        var isOver: Bool { !running }
        mutating func step(mic: Bool, people: [Person]?, at now: Double) -> Step {
            if mic && people != nil { running = true }
            off = mic ? nil : off ?? now
            guard running else { return .none }
            if let off, now - off >= 10 {
                running = false
                return .ended
            }
            return .people(people ?? [])
        }
    }
}

struct WindowNode: HuddleNode {
    let element: AXUIElement
    var role: String { SlackReader.role(element) }
    var title: String { SlackReader.string(element, kAXTitleAttribute) }
    var id: String { SlackReader.string(element, "AXDOMIdentifier") }
    var classes: [String] { SlackReader.classes(element) }
    var children: [WindowNode] { SlackReader.children(element).map(WindowNode.init) }
}

// Whether Slack uses the microphone, from CoreAudio's list of the programs with sound. It reads no sound and needs no permission.
final class SlackMicrophone {
    static let slack = "com.tinyspeck.slackmacgap"
    private static let system = AudioObjectID(kAudioObjectSystemObject)
    private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }

    // The first versions of macOS 14 don't have the list.
    static var available: Bool {
        var list = address(kAudioHardwarePropertyProcessObjectList)
        return AudioObjectHasProperty(system, &list)
    }

    private let queue: DispatchQueue
    private let changed: () -> Void
    private lazy var listener: AudioObjectPropertyListenerBlock = { [weak self] _, _ in self?.look() }
    private var listening: Set<AudioObjectID> = []

    init(queue: DispatchQueue, changed: @escaping () -> Void) {
        self.queue = queue
        self.changed = changed
        var list = Self.address(kAudioHardwarePropertyProcessObjectList)
        AudioObjectAddPropertyListenerBlock(Self.system, &list, queue, listener)
        queue.async { self.look() }
    }

    func stop() {
        var list = Self.address(kAudioHardwarePropertyProcessObjectList), input = Self.address(kAudioProcessPropertyIsRunningInput)
        AudioObjectRemovePropertyListenerBlock(Self.system, &list, queue, listener)
        for p in listening { AudioObjectRemovePropertyListenerBlock(p, &input, queue, listener) }
        listening = []
    }

    // Slack's programs come and go; each is listened to while it is there.
    private func look() {
        let now = Set(Self.processes())
        var input = Self.address(kAudioProcessPropertyIsRunningInput)
        for p in now.subtracting(listening) { AudioObjectAddPropertyListenerBlock(p, &input, queue, listener) }
        listening = now
        changed()
    }

    var isOn: Bool {
        Self.processes().contains { p in
            var on: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size), input = Self.address(kAudioProcessPropertyIsRunningInput)
            return AudioObjectGetPropertyData(p, &input, 0, nil, &size, &on) == noErr && on != 0
        }
    }

    private static func processes() -> [AudioObjectID] {
        var list = address(kAudioHardwarePropertyProcessObjectList), size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size) == noErr, size > 0 else { return [] }
        var all = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &list, 0, nil, &size, &all) == noErr else { return [] }
        return all.filter { p in
            var bundle = address(kAudioProcessPropertyBundleID), id: Unmanaged<CFString>?, size = UInt32(MemoryLayout<CFString?>.size)
            guard AudioObjectGetPropertyData(p, &bundle, 0, nil, &size, &id) == noErr, let id = id?.takeRetainedValue() as String? else { return false }
            return id == slack || id.hasPrefix(slack + ".")
        }
    }
}

// Listens while the setting is on; during a huddle it looks every 5 seconds who is in it.
final class HuddleWatch {
    private let queue = DispatchQueue(label: "huddle", qos: .utility)
    private let tell: ([Huddle.Person]?) -> Void
    private var microphone: SlackMicrophone?
    private var life = Huddle.Life()
    private var timer: DispatchSourceTimer?

    // tell: who is in it, again and again; nil when it is over.
    init(tell: @escaping ([Huddle.Person]?) -> Void) {
        self.tell = tell
        queue.async { [weak self] in
            guard let self else { return }
            self.microphone = SlackMicrophone(queue: self.queue) { [weak self] in self?.look() }
        }
    }

    func stop() {
        queue.async { [self] in
            microphone?.stop()
            microphone = nil
            timer = nil
            if !life.isOver { tell(nil) }
        }
    }

    private func look() {
        guard let microphone else { return }
        let mic = microphone.isOn
        switch life.step(mic: mic, people: mic || !life.isOver ? Self.people() : nil, at: ProcessInfo.processInfo.systemUptime) {
        case .none: break
        case .people(let people): tell(people)
        case .ended: tell(nil)
        }
        if !mic && life.isOver {
            timer = nil
        } else if timer == nil {
            let t = DispatchSource.makeTimerSource(queue: queue)
            t.schedule(deadline: .now() + 2, repeating: 5)
            t.setEventHandler { [weak self] in self?.look() }
            t.resume()
            timer = t
        }
    }

    private static func people() -> [Huddle.Person]? {
        guard AXIsProcessTrusted(), let slack = NSRunningApplication.runningApplications(withBundleIdentifier: SlackMicrophone.slack).first else { return nil }
        let app = AXUIElementCreateApplication(slack.processIdentifier)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        return Huddle.people(in: (SlackReader.value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []).map(WindowNode.init))
    }
}
