// Checks mac/presence.swift with a clock of its own: units.test.js compiles the two together and runs them. One line per failure.
import Foundation

@main struct Checks {
    static var failed = 0
    static func check(_ what: String, _ ok: Bool) {
        if !ok { failed += 1; print("not ok: \(what)") }
    }

    // A Mac: when the last input was, whether macOS says it is locked or dark, and what the gateway heard.
    final class Mac {
        var now = 0.0, lastInput = 0.0, shut = false, looks = 0
        var heard: [Bool] = [], answers = true, open: [(Bool) -> Void] = [], slow = false
        var timers: [(at: Double, run: () -> Void)] = []
        lazy var presence = Presence(
            idle: { self.looks += 1; return self.now - self.lastInput }, shut: { self.shut },
            after: { wait, run in self.timers = [(self.now + wait, run)] },
            tell: { away, done in
                self.heard.append(away)
                if self.slow { self.open.append(done) } else { done(self.answers) }
            })
        func input() { lastInput = now }
        func pass(_ seconds: Double, typing: Bool = false) {
            let end = now + seconds
            while let t = timers.first, t.at <= end {
                now = t.at
                if typing { input() }
                timers = []
                t.run()
            }
            now = end
            if typing { input() }
        }
    }

    static func main() {
        var m = Mac()
        m.presence.start()
        check("it says at once how it is", m.heard == [false])
        m.pass(299)
        check("active for five minutes without input", m.heard == [false])
        m.pass(1)
        check("away after five", m.heard == [false, true])
        m.pass(3600)
        m.input()
        m.pass(4)
        check("back within a few seconds", m.heard == [false, true, false])

        m = Mac()
        m.presence.start()
        m.pass(8 * 3600, typing: true)
        check("a day of typing is one word to the gateway", m.heard == [false])
        check("and few looks: \(m.looks)", m.looks < 110)

        for why in [Presence.Shut.locked, .display, .asleep, .user] {
            m = Mac()
            m.presence.start()
            m.pass(10)
            m.shut = true
            m.presence.shut(why, true)
            check("\(why): away at once", m.heard == [false, true])
            let before = m.looks
            m.pass(3600)
            check("\(why): no look every few seconds: \(m.looks - before)", m.looks - before <= 60)
            // Typing the password is not being back yet.
            m.input()
            m.pass(1)
            check("\(why): still away", m.heard == [false, true])
            m.shut = false
            m.presence.shut(why, false)
            check("\(why): back at once", m.heard == [false, true, false])
        }

        // Asleep, dark and locked, and only the last of them ends it.
        m = Mac()
        m.presence.start()
        m.presence.shut(.locked, true); m.presence.shut(.display, true); m.presence.shut(.asleep, true)
        m.input()
        m.presence.shut(.asleep, false); m.presence.shut(.display, false)
        check("awake but locked is away", m.heard == [false, true])
        m.presence.shut(.locked, false)
        check("unlocked is back, said once", m.heard == [false, true, false])

        // The display comes on by itself, for a charger say: nobody is there.
        m = Mac()
        m.presence.start()
        m.presence.shut(.display, true)
        m.pass(3600)
        m.presence.shut(.display, false)
        check("a light without a person is not back", m.heard == [false, true])
        m.input()
        m.pass(4)
        check("the first input is", m.heard == [false, true, false])

        // macOS never said that it was unlocked: someone types and nothing is locked.
        m = Mac()
        m.presence.start()
        m.shut = true
        m.presence.shut(.locked, true)
        m.pass(600, typing: true)
        check("locked for real stays so", m.heard == [false, true])
        m.shut = false
        m.pass(61, typing: true)
        check("a missed word does not keep it away", m.heard == [false, true, false])

        // One word at a time, so an old one never arrives last.
        m = Mac()
        m.slow = true
        m.presence.start()
        m.presence.shut(.asleep, true)
        m.presence.shut(.asleep, false)
        check("nothing while one is on its way", m.heard == [false])
        m.open.removeFirst()(true)
        check("and nothing new to say", m.heard == [false])
        m.presence.shut(.asleep, true)
        m.presence.shut(.asleep, false)
        m.open.removeFirst()(true)
        check("then what is true now", m.heard == [false, true, false])

        // The gateway did not hear it, or is a new one.
        m = Mac()
        m.answers = false
        m.presence.start()
        m.pass(1)
        check("not every second", m.heard == [false])
        m.answers = true
        m.pass(300)
        check("said again", m.heard.count >= 2 && m.heard[1] == false)
        let said = m.heard.count
        m.presence.repeat()
        check("a new gateway hears it", m.heard.count == said + 1)

        // Turned off it looks at nothing; on again it says how it is.
        m = Mac()
        m.presence.start()
        m.presence.stop()
        let looks = m.looks
        m.pass(3600)
        m.presence.shut(.locked, true)
        m.presence.repeat()
        check("off: no look, no word", m.looks == looks && m.heard == [false])
        m.presence.shut(.locked, false)
        m.presence.start()
        check("on again", m.heard == [false, true])
        exit(failed == 0 ? 0 : 1)
    }
}
