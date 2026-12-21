import AppKit
import ApplicationServices

// A message or thread in the Slack app, read through its accessibility tree (Trotzdem needs the
// Accessibility permission): the message's link (its timestamp links to it), the labels Slack gives
// its messages ("Author: text 10:02."), and the label of the list they are in ("new-kitchen
// (private channel)", "Thread in #shop-dev (channel)"), which names the conversation. The gateway makes the task (POST /api/capture/slack).
// The workspace's id comes along, so its links can open in the app (POST /api/slack/workspace).
struct SlackCapture {
    let permalink: String
    let conversation: String
    let messages: [String]
    let team: String?
}

enum SlackReader {
    enum Failure: Error { case noAccess, noWindow, noMessage }

    // Which message: the one with the keyboard focus, else the one the pointer moved onto in the last
    // 10 seconds, else the thread open beside the channel, else the one under the pointer.
    static func read(pid: pid_t) -> Result<SlackCapture, Failure> {
        guard AXIsProcessTrusted() else { return .failure(.noAccess) }
        let app = AXUIElementCreateApplication(pid)
        // Slack, an Electron app, builds its tree only when asked; the first time takes a moment.
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        var window: AXUIElement?
        var lists: [(list: AXUIElement, thread: Bool)] = []
        for _ in 0..<12 {
            window = element(app, kAXFocusedWindowAttribute) ?? element(app, kAXMainWindowAttribute)
            if let window { lists = messageLists(window) }
            if !lists.isEmpty { break }
            Thread.sleep(forTimeInterval: 0.2)
        }
        guard let window else { return .failure(.noWindow) }
        let windowTitle = string(window, kAXTitleAttribute)
        let thread = lists.first { $0.thread }?.list
        let team = shown(window)?.team

        func capture(_ item: AXUIElement) -> SlackCapture? {
            guard let link = permalink(item) else { return nil }
            guard let list = ancestor(of: item, where: { role($0) == kAXListRole }) else { return nil }
            if let thread, CFEqual(list, thread) {
                return SlackCapture(permalink: link, conversation: string(thread, kAXDescriptionAttribute),
                                    messages: items(thread).compactMap(label), team: team)
            }
            // The list's label names the conversation even in Activity or Threads; the window title may not.
            let name = string(list, kAXDescriptionAttribute)
            return SlackCapture(permalink: link, conversation: name.isEmpty ? windowTitle : name, messages: [label(item)].compactMap { $0 },
                                team: team)
        }

        if let focused = element(app, kAXFocusedUIElementAttribute), let item = messageItem(focused), let c = capture(item) {
            return .success(c)
        }
        let pointed = pointedItem(app)
        let moved = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .mouseMoved) < 10
        if moved, let item = pointed, let c = capture(item) { return .success(c) }
        if let thread, let first = items(thread).first(where: { permalink($0) != nil }), let c = capture(first) {
            return .success(c)
        }
        if let item = pointed, let c = capture(item) { return .success(c) }
        return .failure(.noMessage)
    }

    // What Slack shows: the workspace's id and the conversation, from the address of its web view
    // (https://app.slack.com/client/<id>/<conversation>…).
    static func shown(pid: pid_t) -> (team: String, channel: String?)? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        guard let window = element(app, kAXFocusedWindowAttribute) ?? element(app, kAXMainWindowAttribute) else { return nil }
        return shown(window)
    }

    static func shown(_ window: AXUIElement) -> (team: String, channel: String?)? {
        var url: URL?
        func walk(_ e: AXUIElement, _ depth: Int) {
            guard url == nil, depth < 12 else { return }
            if role(e) == "AXWebArea" { url = value(e, "AXURL") as? URL; return }
            children(e).forEach { walk($0, depth + 1) }
        }
        walk(window, 0)
        guard let url, url.host == "app.slack.com" else { return nil }
        let parts = url.pathComponents
        guard parts.count > 2, parts[1] == "client" else { return nil }
        return (parts[2], parts.count > 3 ? parts[3] : nil)
    }

    // MARK: The tree

    static func value(_ e: AXUIElement, _ name: String) -> AnyObject? {
        var v: AnyObject?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }

    static func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
        guard let v = value(e, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
        return (v as! AXUIElement)
    }

    static func string(_ e: AXUIElement, _ name: String) -> String { value(e, name) as? String ?? "" }
    static func role(_ e: AXUIElement) -> String { string(e, kAXRoleAttribute) }
    static func classes(_ e: AXUIElement) -> [String] { value(e, "AXDOMClassList") as? [String] ?? [] }
    static func children(_ e: AXUIElement) -> [AXUIElement] { value(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] }

    static func ancestor(of e: AXUIElement, where test: (AXUIElement) -> Bool) -> AXUIElement? {
        var at: AXUIElement? = e
        for _ in 0..<60 {
            guard let x = at else { return nil }
            if test(x) { return x }
            at = element(x, kAXParentAttribute)
        }
        return nil
    }

    // The lists of messages (the channel's, and the thread's in the pane beside it); the lists in a
    // message's text have no message items.
    static func messageLists(_ window: AXUIElement) -> [(list: AXUIElement, thread: Bool)] {
        var found: [(AXUIElement, Bool)] = []
        var seen = 0
        func walk(_ e: AXUIElement, _ inThread: Bool) {
            seen += 1
            guard seen < 20000 else { return }
            let thread = inThread || classes(e).contains("p-threads_flexpane")
            if role(e) == kAXListRole, items(e).contains(where: { permalink($0) != nil }) {
                found.append((e, thread))
                return
            }
            children(e).forEach { walk($0, thread) }
        }
        walk(window, false)
        return found
    }

    static func items(_ list: AXUIElement) -> [AXUIElement] {
        children(list).filter { classes($0).contains("c-virtual_list__item") }
    }

    static func messageItem(_ e: AXUIElement) -> AXUIElement? {
        guard let item = ancestor(of: e, where: { classes($0).contains("c-virtual_list__item") }) else { return nil }
        return permalink(item) == nil ? nil : item
    }

    // A message's timestamp links to it.
    static func permalink(_ item: AXUIElement) -> String? {
        var seen = 0
        func find(_ e: AXUIElement) -> String? {
            seen += 1
            guard seen < 400 else { return nil }
            if classes(e).contains("c-timestamp"), let url = value(e, "AXURL") as? URL { return url.absoluteString }
            for c in children(e) { if let s = find(c) { return s } }
            return nil
        }
        return find(item)
    }

    static func label(_ item: AXUIElement) -> String? {
        let s = string(item, kAXTitleAttribute).trimmingCharacters(in: .whitespacesAndNewlines)
        return s.isEmpty ? nil : s
    }

    static func pointedItem(_ app: AXUIElement) -> AXUIElement? {
        let mouse = NSEvent.mouseLocation
        let top = NSScreen.screens.first?.frame.maxY ?? 0
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(app, Float(mouse.x), Float(top - mouse.y), &hit) == .success, let hit else { return nil }
        return messageItem(hit)
    }
}
