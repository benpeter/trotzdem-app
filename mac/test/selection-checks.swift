// Checks mac/selection.swift with made-up trees: units.test.js compiles the two together and runs them. One line per failure.
import ApplicationServices

final class Fake: Selection.Node {
    var role = "AXTextArea", subrole = "", title = "", url: String?, document: String?, parent: Fake?, text: String?, asked = false
    var selected: String? { asked = true; return text }
    init(_ role: String = "AXTextArea", text: String? = nil, parent: Fake? = nil) { self.role = role; self.text = text; self.parent = parent }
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
        exit(failed == 0 ? 0 : 1)
    }
}
