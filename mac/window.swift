import AppKit

// Trotzdem's one window is two kinds. The full view is a window like any other app's: on the level of all of them, in the
// Space it was opened in. The floater is above everything, in all Spaces and over full-screen apps.
enum WindowRole {
    case floater, full

    func apply(to panel: NSPanel) {
        // Changes the level too, so it comes first.
        panel.isFloatingPanel = self == .floater
        panel.level = self == .floater ? .floating : .normal
        // The full view opens over a full-screen app as well, instead of leaving it for the desktop.
        panel.collectionBehavior = self == .floater ? [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            : [.managed, .participatesInCycle, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
    }
}

// When the full view shrinks by itself after another app came to the front: seconds, 0 at once, or never.
enum Shrink: Equatable {
    case now, later(Double), stay

    static let never = -1.0

    static func kept(_ value: Double?) -> Double { value ?? 30 }
    static func valid(_ value: Double) -> Bool { value == never || (0...3600).contains(value) }
    static func after(_ value: Double) -> Shrink { value < 0 ? .stay : value == 0 ? .now : .later(value) }
}
