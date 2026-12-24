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
        var children: [Self] { get }
        var focused: Bool { get }
        var selected: String? { get }   // the selected text of a field, else of a web page
        var url: String? { get }        // of a web page
        var document: String? { get }   // of a window
    }

    static func read<N: Node>(focused: N?, window: N?) -> Selection {
        // Before anything is read from it.
        if focused?.subrole == kAXSecureTextFieldSubrole { return .secret }
        var page: N?
        var at = focused
        for _ in 0..<60 {
            guard let node = at else { break }
            // The outermost: a page may hold others in frames, with addresses of their own.
            if node.role == "AXWebArea" { page = node }
            at = node.parent
        }
        func some(_ node: N?) -> String? { node?.selected.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 } }
        var text = some(focused) ?? some(page)
        if text == nil, let window {
            // The focus can be beside the text, on a button or in a sidebar.
            let found = pages(in: window, secrets: focused == nil)
            if found.secret { return .secret }
            // An app that doesn't name the focus: only when none of its password fields can have it.
            guard focused != nil || found.whole else { return .nothing }
            for node in found.pages {
                text = some(node)
                page = node.role == "AXWebArea" ? node : nil
                if text != nil { break }
            }
        }
        guard let text else { return .nothing }
        let web = page?.url.flatMap { url in url.hasPrefix("http") && !shells.contains(where: url.hasPrefix) ? url : nil }
        return .text(text, title: window?.title ?? "", url: web ?? window?.document.flatMap { $0.isEmpty ? nil : $0 })
    }

    // Pages whose address is the same whatever they show.
    static let shells = ["https://teams.microsoft.com/v2"]

    // The web pages of a window, and what PDFs are shown in: the group right in a scroll area. Text fields are left out, since what
    // is selected in one without the focus is not meant. secrets: also whether a password field has the focus. whole: it saw all.
    static func pages<N: Node>(in window: N, secrets: Bool) -> (pages: [N], secret: Bool, whole: Bool) {
        let end = Date().addingTimeInterval(1.5)
        var pages: [N] = []
        var queue = [(node: window, scrolls: false, inside: false)]
        var next = 0
        while next < queue.count {
            guard next < 8000, Date() < end else { return (pages, false, false) }
            let (node, scrolls, inside) = queue[next]
            next += 1
            let role = node.role
            if secrets, role == kAXTextFieldRole, node.subrole == kAXSecureTextFieldSubrole, node.focused { return ([], true, false) }
            let page = role == "AXWebArea"
            if !inside, page || (scrolls && role == kAXGroupRole) { pages.append(node) }
            if page && !secrets { continue }
            queue += node.children.map { ($0, role == kAXScrollAreaRole, inside || page) }
        }
        return (pages, false, true)
    }

    static func read(pid: pid_t) -> Selection {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 1)
        func focus() -> Live? { Live.get(app, kAXFocusedUIElementAttribute).map(Live.init) }
        func window() -> Live? { (Live.get(app, kAXFocusedWindowAttribute) ?? Live.get(app, kAXMainWindowAttribute)).map(Live.init) }
        let first = read(focused: focus(), window: window())
        guard first == .nothing else { return first }
        // Apps made of web pages build their tree only when asked, and that takes a moment; a long PDF may as well.
        var patience = 0.6
        let enhanced = "AXEnhancedUserInterface" as CFString
        var before: CFTypeRef?
        if AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success {
            patience = 1.6
        } else if focus() == nil, let window = window(), pages(in: window, secrets: false).pages.isEmpty {
            // Teams knows only the switch of VoiceOver. It says that it failed and does it all the same. Left on, it disturbs apps
            // that move windows, so it goes back to what it was.
            before = Live.value(app, enhanced as String) ?? kCFBooleanFalse
            AXUIElementSetAttributeValue(app, enhanced, kCFBooleanTrue)
            patience = 3
        }
        defer { if let before { AXUIElementSetAttributeValue(app, enhanced, before) } }
        let end = Date().addingTimeInterval(patience)
        while Date() < end {
            Thread.sleep(forTimeInterval: 0.2)
            let next = read(focused: focus(), window: window())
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
        var children: [Live] { (Live.value(element, kAXChildrenAttribute) as? [AXUIElement] ?? []).map(Live.init) }
        var focused: Bool { Live.value(element, kAXFocusedAttribute) as? Bool ?? false }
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
