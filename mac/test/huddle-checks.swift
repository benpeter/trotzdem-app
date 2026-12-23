// Checks mac/huddle.swift against made-up windows: units.test.js compiles the two together and runs them. One line per failure.
import Foundation

final class Fake: HuddleNode {
    let role: String, title: String, id: String, classes: [String]
    let inside: [Fake]
    var opened = false
    init(_ role: String = "AXGroup", title: String = "", id: String = "", classes: [String] = [], inside: [Fake] = []) {
        (self.role, self.title, self.id, self.classes, self.inside) = (role, title, id, classes, inside)
    }
    var children: [Fake] { opened = true; return inside }
}

@main struct Checks {
    static var failed = 0
    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    static func tile(_ id: String, _ title: String, _ inside: [Fake] = []) -> Fake {
        Fake("AXCell", title: title, id: "huddle-grid-gridcell-\(id)", classes: ["p-huddle_peer_tile", "x"], inside: inside)
    }
    static func window(_ tiles: [Fake], title: String = "Huddle: #kitchen - Acme - Slack") -> Fake {
        Fake("AXWindow", title: title, inside: [Fake(inside: [Fake(classes: ["p-huddle_people_grid_view__container"], inside: tiles)])])
    }
    static func names(_ windows: [Fake]) -> [String]? { Huddle.people(in: windows)?.map { "\($0.id) \($0.name)" } }

    static func main() {
        let messages = Fake("AXList", classes: ["c-virtual_list"], inside: [tile("U0SAMPLE9", "View Not Here’s profile")])
        let chat = Fake("AXWindow", title: "kitchen (Channel) - Acme - Slack [Main]", inside: [messages])
        let me = tile("self_U0SAMPLE0", "View Priya Example's profile")
        let mira = tile("U0SAMPLE1", "View Mira Example's profile", [tile("U0SAMPLE1", "")])
        check("others, oneself not", names([chat, window([me, mira])]) == ["U0SAMPLE1 Mira Example"])
        check("the main window is not read", !chat.opened)
        check("alone", names([chat, window([me])]) == [])
        check("no huddle window", names([chat]) == nil)
        check("another window without tiles", names([chat, Fake("AXWindow", title: "Preferences")]) == nil)
        check("a curly apostrophe, W ids, more before the id", names([window([tile("peer_W0SAMPLE2", "View Leo Example’s profile")])]) == ["W0SAMPLE2 Leo Example"])
        check("the name of a name with an s", names([window([tile("U0SAMPLE3", "View Jonas Ess's profile")])]) == ["U0SAMPLE3 Jonas Ess"])
        check("another language: the id alone", names([window([tile("U0SAMPLE1", "Profil von Mira Example anzeigen")])]) == ["U0SAMPLE1 "])
        check("the inner tile has the name", names([window([tile("U0SAMPLE1", "", [tile("U0SAMPLE1", "View Mira Example's profile")])])]) == ["U0SAMPLE1 Mira Example"])
        check("ids of another form", names([window([tile("guest-12", "View Oskar Example's profile"), tile("u0sample1", "x"), mira])]) == ["U0SAMPLE1 Mira Example"])
        let thread = Fake(classes: ["p-threads_flexpane"], inside: [Fake("AXStaticText")])
        check("with a thread open in it", names([Fake("AXWindow", title: "Huddle", inside: [thread, Fake(inside: [me, mira])])]) == ["U0SAMPLE1 Mira Example"])
        check("the thread is not read", !thread.opened)
        check("messages in it are not read", { _ = names([Fake("AXWindow", title: "Huddle", inside: [messages, me])]); return !messages.opened }())

        // It ends when the microphone has been off for 10 seconds.
        var life = Huddle.Life()
        check("nothing yet", life.step(mic: false, people: nil, at: 0) == .none)
        check("a voice clip", life.step(mic: true, people: nil, at: 1) == .none)
        check("starts", life.step(mic: true, people: [], at: 2) == .people([]))
        let p = [Huddle.Person(id: "U0SAMPLE1", name: "Mira Example")]
        check("someone joins", life.step(mic: true, people: p, at: 7) == .people(p))
        check("its window can't be read for a moment", life.step(mic: true, people: nil, at: 12) == .people([]))
        check("a reconnect", life.step(mic: false, people: p, at: 13) == .people(p))
        check("still within 10 s", life.step(mic: false, people: nil, at: 22) == .people([]))
        check("back", life.step(mic: true, people: p, at: 22.5) == .people(p))
        check("off again", life.step(mic: false, people: p, at: 30) == .people(p))
        check("over", life.step(mic: false, people: nil, at: 40) == .ended)
        check("said once", life.step(mic: false, people: nil, at: 45) == .none)
        exit(failed == 0 ? 0 : 1)
    }
}
