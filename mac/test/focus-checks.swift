// Checks mac/focus.swift without a Focus: units.test.js compiles it with intents.swift and runs it. One line per failure.
import AppIntents

@main struct Checks {
    @MainActor static func main() async {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("not ok: \(what)") } }

        var heard: [FocusState.Wanted] = []
        FocusState.changed = { heard.append($0) }
        let work = FocusAreas()
        work.areas = ["work"]
        work.except = true
        work.privacy = true
        _ = try? await work.perform()
        check("a Focus begins", heard == [FocusState.Wanted(areas: ["work"], except: true, privacy: true)])
        let over = FocusAreas()
        over.areas = nil
        over.except = false
        over.privacy = false
        _ = try? await over.perform()
        check("and ends", heard.last == FocusState.Wanted())
        check("in words", String(localized: work.displayRepresentation.subtitle ?? "") == "All but work")

        TaskGateway.patience = 0.1
        TaskGateway.request = { path, _ in
            check("the areas come from the gateway", path == "api/focus")
            throw Problem.noFolder
        }
        check("no folder yet: no areas", (try? await FocusAreas.AreaOptions().results()) == nil)

        var p = FocusPrivacy(on: false, byFocus: false)
        p.focus(wants: true)
        check("on with the Focus", p.on && p.byFocus)
        p.focus(wants: false)
        check("off with its end", !p.on && !p.byFocus)
        p.focus(wants: true)
        p.person(false)
        p.focus(wants: true)
        check("turned off by hand it stays off", !p.on)
        p.person(true)
        p.focus(wants: false)
        check("turned on by hand it stays on", p.on)
        p = FocusPrivacy(on: true, byFocus: false)
        p.focus(wants: true)
        p.focus(wants: false)
        check("on before the Focus, on after it", p.on)
        p = FocusPrivacy(on: true, byFocus: true)
        p.focus(wants: false)
        check("the Focus ended while Trotzdem was closed", !p.on)
        exit(failed == 0 ? 0 : 1)
    }
}
