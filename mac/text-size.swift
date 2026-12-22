// The size of the text (⌘+ ⌘− ⌘0): the steps, the keys, and how the floater's frame follows.
import AppKit

enum TextSize {
    enum Change: String { case larger, smaller, normal }

    static let steps = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

    static func next(_ size: Double, _ change: Change) -> Double {
        switch change {
        case .larger: return steps.first { $0 > size } ?? steps.last!
        case .smaller: return steps.last { $0 < size } ?? steps.first!
        case .normal: return 1
        }
    }

    // What the defaults hold; 0 is nothing yet.
    static func valid(_ size: Double) -> Double { size > 0 ? min(max(size, steps.first!), steps.last!) : 1 }

    // What a key does with ⌘, by what it types and what it types without Shift. The + has a key of its own
    // on a German keyboard, sits above the = on a US one (⌘= counts too) and above the 1 on a Swiss one.
    static func change(typed: String, plain: String, shift: Bool) -> Change? {
        if typed == "+" || plain == "+" || plain == "=" { return .larger }
        if typed == "-" || plain == "-" { return .smaller }
        return typed == "0" || (plain == "0" && !shift) ? .normal : nil
    }

    // From the nearer edges of the screen, so what sits in a corner stays there.
    static func resize(_ f: NSRect, to size: NSSize, on screen: NSRect) -> NSRect {
        let w = min(size.width, screen.width), h = min(size.height, screen.height)
        let x = f.midX > screen.midX ? f.maxX - w : f.minX, y = f.midY > screen.midY ? f.maxY - h : f.minY
        return NSRect(x: min(max(x, screen.minX), screen.maxX - w), y: min(max(y, screen.minY), screen.maxY - h), width: w, height: h)
    }
}
