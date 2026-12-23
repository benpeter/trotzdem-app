// Checks mac/window.swift: units.test.js compiles the two together and runs them. One line per failure. The panel is made
// but never shown.
import AppKit

@main struct Checks {
    static var failed = 0

    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    static func main() {
        roles()
        shrinking()
        exit(failed == 0 ? 0 : 1)
    }

    static func roles() {
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 300, height: 80), styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: true)
        func full(_ when: String) {
            check("the full view is on the level of ordinary windows \(when)", panel.level == .normal && !panel.isFloatingPanel)
            check("it is in one Space \(when)", !panel.collectionBehavior.contains(.canJoinAllSpaces) && !panel.collectionBehavior.contains(.moveToActiveSpace) && panel.collectionBehavior.contains(.managed))
            check("⌘` goes to it \(when)", panel.collectionBehavior.contains(.participatesInCycle) && !panel.collectionBehavior.contains(.ignoresCycle))
            check("it stays when another app is in front \(when)", !panel.hidesOnDeactivate)
        }
        func floater(_ when: String) {
            check("the floater is above ordinary windows \(when)", panel.level == .floating)
            check("it is in all Spaces and over full-screen apps \(when)", panel.collectionBehavior.isSuperset(of: [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]) && !panel.collectionBehavior.contains(.managed))
            check("it stays when another app is in front \(when)", !panel.hidesOnDeactivate)
        }
        WindowRole.floater.apply(to: panel)
        floater("at the start")
        for i in 1...2 {
            WindowRole.full.apply(to: panel)
            full("round \(i)")
            WindowRole.floater.apply(to: panel)
            floater("round \(i)")
        }
    }

    static func shrinking() {
        check("never", Shrink.after(Shrink.never) == .stay)
        check("at once", Shrink.after(0) == .now)
        check("later", Shrink.after(300) == .later(300))
        check("nothing kept is 30 seconds", Shrink.kept(nil) == 30)
        check("what was kept stays", Shrink.kept(300) == 300 && Shrink.kept(0) == 0 && Shrink.kept(45) == 45)
        check("never is kept", Shrink.kept(Shrink.never) == Shrink.never)
        check("the page may set these", Shrink.valid(0) && Shrink.valid(3600) && Shrink.valid(Shrink.never))
        check("but not those", !Shrink.valid(-2) && !Shrink.valid(-0.5) && !Shrink.valid(3601) && !Shrink.valid(.nan))
    }
}
