// Checks mac/selection.swift with made-up trees: units.test.js compiles the two together and runs them. One line per failure.
import ApplicationServices

final class Fake: Selection.Node {
    var role = "AXTextArea", subrole = "", title = "", url: String?, document: String?, parent: Fake?, text: String?, asked = false, children: [Fake] = [], focused = false
    var selected: String? { asked = true; return text }
    init(_ role: String = "AXTextArea", text: String? = nil, parent: Fake? = nil) { self.role = role; self.text = text; self.parent = parent }
    func with(_ children: Fake...) -> Fake { self.children = children; return self }
}

@main struct Checks {
    static func main() {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("not ok: \(what)") } }
        let none: Fake? = nil

        check("no focus", Selection.read(focused: none, window: none) == .nothing)
        let window = Fake("AXWindow")
        window.title = "Lease"
        check("nothing selected", Selection.read(focused: Fake(text: " \n"), window: window) == .nothing)
        check("a text field", Selection.read(focused: Fake(text: "Call Leo"), window: window) == .text("Call Leo", title: "Lease", url: nil))
        window.document = "file:///Users/priya/Lease.txt"
        check("with its document", Selection.read(focused: Fake(text: "Call Leo"), window: window) == .text("Call Leo", title: "Lease", url: "file:///Users/priya/Lease.txt"))

        let page = Fake("AXWebArea", text: "New prices")
        page.url = "https://acme.example/prices"
        let frame = Fake("AXWebArea", parent: Fake("AXGroup", parent: page))
        frame.url = "https://ads.example/1"
        check("a web page, by its own address", Selection.read(focused: Fake("AXGroup", parent: frame), window: window) == .text("New prices", title: "Lease", url: "https://acme.example/prices"))
        page.url = "app://local/index.html"
        window.document = nil
        check("an app made of a page has none", Selection.read(focused: page, window: window) == .text("New prices", title: "Lease", url: nil))

        let password = Fake("AXTextField", text: "hunter2", parent: page)
        password.subrole = "AXSecureTextField"
        page.asked = false
        check("never a password field", Selection.read(focused: password, window: window) == .secret)
        check("which is not even read", !password.asked && !page.asked)

        // The focus is on a button beside the page, as in Outlook, or nowhere, as in Teams.
        let mail = Fake("AXWebArea", text: "Can you send the plan?")
        mail.url = "render://message"
        let button = Fake("AXButton")
        let outlook = Fake("AXWindow").with(Fake("AXSplitGroup").with(button, Fake("AXWebArea"), Fake("AXGroup").with(mail)))
        check("a page beside the focus", Selection.read(focused: button, window: outlook) == .text("Can you send the plan?", title: "", url: nil))
        check("a page with the focus nowhere", Selection.read(focused: none, window: outlook) == .text("Can you send the plan?", title: "", url: nil))
        mail.url = "https://teams.microsoft.com/v2/"
        check("an address that is always the same is none", Selection.read(focused: none, window: outlook) == .text("Can you send the plan?", title: "", url: nil))
        mail.url = "https://acme.example/m/1"
        check("else it is the page's", Selection.read(focused: button, window: outlook) == .text("Can you send the plan?", title: "", url: "https://acme.example/m/1"))
        let pdf = Fake("AXWindow").with(Fake("AXSplitGroup").with(Fake("AXScrollArea").with(Fake("AXOutline")), Fake("AXScrollArea").with(Fake("AXGroup", text: "Clause 4"))))
        check("a PDF with the focus in the sidebar", Selection.read(focused: Fake("AXOutline"), window: pdf) == .text("Clause 4", title: "", url: nil))
        let field = Fake("AXTextField", text: "search words")
        check("a field without the focus is not meant", Selection.read(focused: button, window: Fake("AXWindow").with(field, Fake("AXTextArea", text: "a draft"))) == .nothing)

        mail.asked = false
        check("a password field, with a page beside it", Selection.read(focused: password, window: outlook) == .secret && !mail.asked)
        let hidden = Fake("AXTextField", text: "hunter2")
        hidden.subrole = "AXSecureTextField"
        hidden.focused = true
        mail.children = [Fake("AXGroup").with(hidden)]
        check("a password field inside, when the app doesn't name the focus", Selection.read(focused: none, window: outlook) == .secret && !mail.asked && !hidden.asked)
        hidden.focused = false
        check("one without the focus is no reason", Selection.read(focused: none, window: outlook) != .secret)

        let wide = Fake("AXWindow")
        wide.children = (0..<20_000).map { _ in Fake("AXGroup") } + [Fake("AXWebArea", text: "far away")]
        check("it stops after a while", Selection.read(focused: button, window: wide) == .nothing)
        let loop = Fake("AXGroup")
        loop.children = [loop]
        check("and in a tree that goes in circles", Selection.read(focused: button, window: loop) == .nothing)
        mail.children = (0..<20_000).map { _ in Fake("AXGroup") }
        mail.asked = false
        check("not sure that there is no password field: nothing", Selection.read(focused: none, window: outlook) == .nothing && !mail.asked)
        exit(failed == 0 ? 0 : 1)
    }
}
