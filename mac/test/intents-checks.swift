// Runs one intent of mac/intents.swift and prints what comes back as JSON; units.test.js calls it:
//   checks <state> <port> add|current|done [text]
import AppIntents

@main struct Checks {
    static func main() async {
        let args = CommandLine.arguments
        let (state, port, intent) = (args[1], args[2], args[3])
        let start = Date()
        TaskGateway.patience = 2
        await MainActor.run {
            TaskGateway.request = { path, body in
                switch state {
                case "no-folder": throw Problem.noFolder
                case "never-ready": return nil
                case "ready-soon" where Date().timeIntervalSince(start) < 0.7: return nil
                default: return TaskGateway.request(URL(string: "http://127.0.0.1:\(state == "nothing-listens" ? "9" : port)/")!, cookie: "tro=x", path, body)
                }
            }
        }
        var out: [String: Any] = [:]
        do {
            let answer: Answer
            switch intent {
            case "add": answer = try await Answer.add(args[4])
            case "current": answer = try await Answer.current()
            default: answer = try await Answer.done()
            }
            out = ["value": answer.value ?? NSNull(), "said": String(localized: answer.said)]
        } catch let problem as Problem {
            out = ["problem": String(localized: problem.localizedStringResource)]
        } catch { out = ["error": "\(error)"] }
        print(String(decoding: try! JSONSerialization.data(withJSONObject: out), as: UTF8.self))
    }
}
