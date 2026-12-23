import ApplicationServices

// The text selected in the app in front, through its accessibility tree (Trotzdem needs the Accessibility permission), and
// the page or the document it is in when the app says. Never from a password field. The gateway makes the task
// (POST /api/capture/text).
enum Selection: Equatable {
    case nothing, secret
    case text(String, title: String, url: String?)

    // An element of the tree, as far as it matters here.
    protocol Node {
        var role: String { get }
        var subrole: String { get }
        var title: String { get }
        var parent: Self? { get }
        var selected: String? { get }   // the selected text of a field, else of a web page
        var url: String? { get }        // of a web page
        var document: String? { get }   // of a window
    }

    static func read<N: Node>(focused: N?, window: N?) -> Selection {
        guard let focused else { return .nothing }
        // Before anything is read from it.
        if focused.subrole == kAXSecureTextFieldSubrole { return .secret }
        var page: N?
        var at: N? = focused
        for _ in 0..<60 {
            guard let node = at else { break }
            // The outermost: a page may hold others in frames, with addresses of their own.
            if node.role == "AXWebArea" { page = node }
            at = node.parent
        }
        guard let text = [focused.selected, page?.selected].compactMap({ $0 }).first(where: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else { return .nothing }
        let web = page?.url.flatMap { $0.hasPrefix("http") ? $0 : nil }
        return .text(text, title: window?.title ?? "", url: web ?? window?.document.flatMap { $0.isEmpty ? nil : $0 })
    }

    static func read(pid: pid_t) -> Selection {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 1)
        func look() -> Selection {
            let focused: Live? = Live.get(app, kAXFocusedUIElementAttribute).map(Live.init)
            return read(focused: focused, window: (Live.get(app, kAXFocusedWindowAttribute) ?? Live.get(app, kAXMainWindowAttribute)).map(Live.init))
        }
        let first = look()
        // Electron apps build their tree only when asked; it takes a moment.
        guard first == .nothing, AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success else { return first }
        for _ in 0..<8 {
            Thread.sleep(forTimeInterval: 0.2)
            let next = look()
            if next != .nothing { return next }
        }
        return .nothing
    }

    struct Live: Node {
        let element: AXUIElement

        static func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
            var value: CFTypeRef?
            return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
        }
        static func get(_ element: AXUIElement, _ name: String) -> AXUIElement? {
            guard let v = value(element, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
            return (v as! AXUIElement)
        }
        func string(_ name: String) -> String { Live.value(element, name) as? String ?? "" }

        var role: String { string(kAXRoleAttribute) }
        var subrole: String { string(kAXSubroleAttribute) }
        var title: String { string(kAXTitleAttribute) }
        var parent: Live? { Live.get(element, kAXParentAttribute).map(Live.init) }
        var url: String? { (Live.value(element, kAXURLAttribute) as? URL)?.absoluteString }
        var document: String? { Live.value(element, kAXDocumentAttribute) as? String }
        var selected: String? {
            if let text = Live.value(element, kAXSelectedTextAttribute) as? String, !text.isEmpty { return text }
            guard let range = Live.value(element, "AXSelectedTextMarkerRange") else { return nil }
            var text: CFTypeRef?
            AXUIElementCopyParameterizedAttributeValue(element, "AXStringForTextMarkerRange" as CFString, range, &text)
            return text as? String
        }
    }
}
