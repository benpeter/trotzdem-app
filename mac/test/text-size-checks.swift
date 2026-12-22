// Checks mac/text-size.swift: units.test.js compiles the two together and runs them. One line per failure.
import AppKit

@main struct Checks {
    static var failed = 0

    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    static func main() {
        keys()
        steps()
        frames()
        exit(failed == 0 ? 0 : 1)
    }

    // What a key types with its modifiers, and what it types without them.
    static func keys() {
        let cases: [(String, String, String, Bool, TextSize.Change?)] = [
            ("US ⌘=", "=", "=", false, .larger), ("US ⌘⇧=", "+", "=", true, .larger), ("US ⌘-", "-", "-", false, .smaller),
            ("US ⌘⇧-", "_", "-", true, .smaller), ("US ⌘0", "0", "0", false, .normal), ("US ⌘⇧0", ")", "0", true, nil),
            ("German ⌘+", "+", "+", false, .larger), ("German ⌘⇧+", "*", "+", true, .larger), ("German ⌘-", "-", "-", false, .smaller),
            ("German ⌘0", "0", "0", false, .normal), ("German ⌘⇧0, which types =", "=", "0", true, nil),
            ("Swiss ⌘⇧1, which types +", "+", "1", true, .larger), ("French ⌘⇧à, which types 0", "0", "à", true, .normal),
            ("⌘1", "1", "1", false, nil), ("⌘,", ",", ",", false, nil), ("no character", "", "", false, nil),
        ]
        for (name, typed, plain, shift, expected) in cases {
            check(name, TextSize.change(typed: typed, plain: plain, shift: shift) == expected)
        }
    }

    static func steps() {
        check("larger goes one step up", TextSize.next(1, .larger) == 1.1)
        check("smaller goes one step down", TextSize.next(1, .smaller) == 0.9)
        check("it ends at the largest", TextSize.next(TextSize.steps.last!, .larger) == TextSize.steps.last!)
        check("it ends at the smallest", TextSize.next(TextSize.steps.first!, .smaller) == TextSize.steps.first!)
        check("normal is 100%", TextSize.next(1.75, .normal) == 1)
        check("a value between two steps goes to the next one", TextSize.next(1.3, .larger) == 1.5 && TextSize.next(1.3, .smaller) == 1.25)
        check("what was saved is kept within the limits", TextSize.valid(9) == TextSize.steps.last! && TextSize.valid(0) == 1 && TextSize.valid(1.25) == 1.25)
    }

    static func frames() {
        let screen = NSRect(x: 0, y: 0, width: 1440, height: 860)
        let topRight = NSRect(x: 1084, y: 768, width: 340, height: 76)
        let grown = TextSize.resize(topRight, to: NSSize(width: 680, height: 152), on: screen)
        check("top right, it grows left and down", grown == NSRect(x: 744, y: 692, width: 680, height: 152))
        check("and comes back to where it was", TextSize.resize(grown, to: topRight.size, on: screen) == topRight)
        let bottomLeft = NSRect(x: 10, y: 10, width: 340, height: 76)
        check("bottom left, it grows right and up",
              TextSize.resize(bottomLeft, to: NSSize(width: 680, height: 152), on: screen) == NSRect(x: 10, y: 10, width: 680, height: 152))
        let wide = NSRect(x: 100, y: 700, width: 900, height: 100)
        check("never larger than the screen or off it", screen.contains(TextSize.resize(wide, to: NSSize(width: 1800, height: 200), on: screen)))
        let second = NSRect(x: -1200, y: 200, width: 1200, height: 700)
        check("on a screen left of the main one too", second.contains(TextSize.resize(NSRect(x: -330, y: 800, width: 320, height: 90), to: NSSize(width: 640, height: 180), on: second)))
    }
}
