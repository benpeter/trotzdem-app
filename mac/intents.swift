// What Shortcuts, Siri and Spotlight can do with Trotzdem: add a task, say what you're on, finish it.
// macOS runs these in the app, which it starts in the background if need be. build.sh reads them into the
// bundle's Metadata.appintents; their German texts are in strings/de.lproj.
import AppIntents

struct AddTask: AppIntent {
    static let title: LocalizedStringResource = "Add a Task"
    static let description = IntentDescription("Adds a task to your Trotzdem inbox.")
    static let openAppWhenRun = false

    @Parameter(title: "Task", requestValueDialog: "What’s the task?") var text: String
    static var parameterSummary: some ParameterSummary { Summary("Add \(\.$text) to the inbox") }

    func perform() async throws -> some IntentResult & ReturnsValue<String?> & ProvidesDialog {
        let answer = try await Answer.add(text)
        return .result(value: answer.value, dialog: IntentDialog(answer.said))
    }
}

// These two name a task of yours, so not on a locked Mac.
struct CurrentTask: AppIntent {
    static let title: LocalizedStringResource = "What Am I On?"
    static let description = IntentDescription("Says which task you’re working on in Trotzdem.")
    static let openAppWhenRun = false
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    func perform() async throws -> some IntentResult & ReturnsValue<String?> & ProvidesDialog {
        let answer = try await Answer.current()
        return .result(value: answer.value, dialog: IntentDialog(answer.said))
    }
}

struct FinishTask: AppIntent {
    static let title: LocalizedStringResource = "Finish the Current Task"
    static let description = IntentDescription("Marks the task you’re working on in Trotzdem as done. ⌘Z in Trotzdem undoes it.")
    static let openAppWhenRun = false
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    func perform() async throws -> some IntentResult & ReturnsValue<String?> & ProvidesDialog {
        let answer = try await Answer.done()
        return .result(value: answer.value, dialog: IntentDialog(answer.said))
    }
}

// Ready in Shortcuts, Siri and Spotlight without the user making a shortcut.
struct TrotzdemShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AddTask(), phrases: [
            "Add a task in \(.applicationName)", "Add a task to \(.applicationName)", "New task in \(.applicationName)", "Add to \(.applicationName)",
        ], shortTitle: "Add a Task", systemImageName: "plus")
        AppShortcut(intent: CurrentTask(), phrases: [
            "What am I on in \(.applicationName)", "What am I working on in \(.applicationName)", "What’s my task in \(.applicationName)",
        ], shortTitle: "What Am I On?", systemImageName: "scope")
        AppShortcut(intent: FinishTask(), phrases: [
            "Done in \(.applicationName)", "I’m done in \(.applicationName)", "Finish my task in \(.applicationName)", "Complete my task in \(.applicationName)",
        ], shortTitle: "Done", systemImageName: "checkmark")
    }
}

// What an intent returns to a shortcut, and what Siri says.
struct Answer {
    let value: String?
    let said: LocalizedStringResource

    static func add(_ text: String) async throws -> Answer {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Problem.noText }
        let added = (try await TaskGateway.ask("api/capture", ["text": text])["touched"] as? [String: Any])?["text"] as? String ?? text
        return Answer(value: added, said: "Added to the inbox: \(added)")
    }

    static func current() async throws -> Answer {
        guard let text = (try await TaskGateway.ask("api/view")["active"] as? [String: Any])?["text"] as? String else {
            return Answer(value: nil, said: "You’re not working on a task right now.")
        }
        return Answer(value: text, said: "You’re on: \(text)")
    }

    static func done() async throws -> Answer {
        guard let text = try await TaskGateway.ask("api/done", [:])["done"] as? String else {
            return Answer(value: nil, said: "You’re not working on a task, so nothing changed.")
        }
        return Answer(value: text, said: "Done: \(text)")
    }
}

enum Problem: Error, CustomLocalizedStringResourceConvertible {
    case noFolder, starting, noText, refused(String)

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .noFolder: return "Choose your notes folder in Trotzdem first."
        case .starting: return "Trotzdem is still starting. Try again in a moment."
        case .noText: return "There is no text for the task."
        case .refused(let why): return "Trotzdem could not do that: \(why)"
        }
    }
}

enum TaskGateway {
    // The request for a path of the API, or nil while the gateway is starting; the app sets it (main.swift).
    @MainActor static var request: (String, [String: Any]?) throws -> URLRequest? = { _, _ in nil }
    // How long an intent waits for that, in seconds; macOS gives up on one after 30.
    static var patience = 20.0

    static func http(_ base: URL, cookie: String, _ path: String, _ body: [String: Any]?) -> URLRequest {
        var req = URLRequest(url: base.appendingPathComponent(path))
        req.httpShouldHandleCookies = false
        req.setValue(cookie, forHTTPHeaderField: "cookie")
        guard let body else { return req }
        req.httpMethod = "POST"
        req.setValue("1", forHTTPHeaderField: "x-tro")   // marks the write as ours
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        return req
    }

    static func ask(_ path: String, _ body: [String: Any]? = nil) async throws -> [String: Any] {
        let end = Date().addingTimeInterval(patience)
        while Date() < end {
            if var req = try await MainActor.run(body: { try request(path, body) }) {
                req.timeoutInterval = 8
                do {
                    let (data, res) = try await URLSession.shared.data(for: req)
                    let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                    guard (res as? HTTPURLResponse)?.statusCode == 200, let answer else { throw Problem.refused(answer?["error"] as? String ?? "no answer") }
                    return answer
                } catch let e as URLError where e.code == .cannotConnectToHost {
                    // It went away and is starting again; nothing has reached it.
                } catch let e as URLError { throw Problem.refused(e.localizedDescription) }
            }
            try await Task.sleep(for: .milliseconds(200))
        }
        throw Problem.starting
    }
}
