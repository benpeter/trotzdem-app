// The areas a Focus of the Mac shows, chosen in System Settings › Focus › Focus Filters. macOS runs perform() when a Focus with
// it begins, and once more with nothing set when it ends.
import AppIntents

struct FocusAreas: SetFocusFilterIntent {
    static let title: LocalizedStringResource = "Show Areas"
    static let description: IntentDescription? = IntentDescription("Chooses the areas Trotzdem shows during this Focus. Tasks without an area always show.")

    @Parameter(title: "Areas", optionsProvider: AreaOptions()) var areas: [String]?
    @Parameter(title: "All but These", default: false) var except: Bool
    @Parameter(title: "Privacy Mode", default: false) var privacy: Bool

    var displayRepresentation: DisplayRepresentation {
        let names = (areas ?? []).joined(separator: ", ")
        let shown: LocalizedStringResource = names.isEmpty ? "All areas" : except ? "All but \(names)" : "Only \(names)"
        return DisplayRepresentation(title: "Show Areas", subtitle: shown)
    }

    func perform() async throws -> some IntentResult {
        await FocusState.set(wanted)
        return .result()
    }

    var wanted: FocusState.Wanted { FocusState.Wanted(areas: areas ?? [], except: except, privacy: privacy) }

    struct AreaOptions: DynamicOptionsProvider {
        func results() async throws -> [String] { try await TaskGateway.ask("api/focus")["areas"] as? [String] ?? [] }
    }
}

// What the Focus wants, for the app, which may still be starting.
@MainActor enum FocusState {
    struct Wanted: Equatable {
        var areas: [String] = [], except = false, privacy = false
        var body: [String: Any] { ["areas": areas, "except": except] }
    }
    static var wanted: Wanted?
    static var changed: (Wanted) -> Void = { _ in }

    static func set(_ new: Wanted) {
        wanted = new
        changed(new)
    }

    // The Focus that is on as Trotzdem starts; without one, what an earlier one left is over.
    static func atStart() async {
        let now = (try? await FocusAreas.current)?.wanted
        if wanted == nil { set(now ?? Wanted()) }
    }
}

// Privacy mode by a Focus: it ends with it, unless the person set it themselves meanwhile.
struct FocusPrivacy: Equatable {
    var on: Bool
    var byFocus: Bool
    private var last: Bool?

    init(on: Bool, byFocus: Bool) { (self.on, self.byFocus) = (on, on && byFocus) }

    mutating func focus(wants: Bool) {
        guard wants != last else { return }
        last = wants
        if wants, !on { (on, byFocus) = (true, true) }
        if !wants, byFocus { (on, byFocus) = (false, false) }
    }
    mutating func person(_ on: Bool) { (self.on, byFocus) = (on, false) }
}
