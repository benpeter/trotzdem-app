// What is on the screen, for window.test.js: the app in front, and the ordinary and floating windows from front to back.
//   look | click <x> <y> | key <code> [cmd] [opt]
import AppKit

func press(_ code: CGKeyCode, _ flags: CGEventFlags) {
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
        e?.flags = flags
        e?.post(tap: .cghidEventTap)
        usleep(50_000)
    }
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "click":
    let at = CGPoint(x: Double(args[1])!, y: Double(args[2])!)
    for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(80_000)
    }
case "key":
    var flags: CGEventFlags = []
    if args.contains("cmd") { flags.insert(.maskCommand) }
    if args.contains("opt") { flags.insert(.maskAlternate) }
    press(CGKeyCode(args[1])!, flags)
default:
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let windows: [[String: Any]] = list.compactMap { w in
        guard let layer = w[kCGWindowLayer as String] as? Int, layer == 0 || layer == 3, let pid = w[kCGWindowOwnerPID as String] as? pid_t,
              let b = (w[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) }) else { return nil }
        return ["app": NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "", "layer": layer, "x": b.minX, "y": b.minY, "w": b.width, "h": b.height]
    }
    let answer: [String: Any] = ["front": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "", "windows": windows, "events": CGPreflightPostEventAccess()]
    print(String(data: try! JSONSerialization.data(withJSONObject: answer), encoding: .utf8)!)
}
