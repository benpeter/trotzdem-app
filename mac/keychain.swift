// tro-keychain: keeps the tokens of GitHub accounts, and other sign-ins, in the Mac's keychain for the gateway (server/keychain.js), built
// into Trotzdem.app by build.sh.
//   tro-keychain set <id>      keeps what it reads on its input
//   tro-keychain get <id>      prints it; exits with 44 when there is none
//   tro-keychain remove <id>   deletes it
// Its items belong to the app it is in, by bundle id. It never makes macOS ask: the gateway reads tokens every few
// minutes, so a locked keychain is an error the settings show.
import Foundation
import Security

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

func check(_ status: OSStatus) {
    switch status {
    case errSecSuccess: return
    case errSecItemNotFound: exit(44)
    case errSecInteractionNotAllowed, errSecAuthFailed: fail("the keychain is locked or does not let Trotzdem in")
    default: fail(SecCopyErrorMessageString(status, nil) as String? ?? "the keychain said \(status)")
    }
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 2, let app = Bundle.main.bundleIdentifier else { fail("usage: tro-keychain set | get | remove <id>, inside Trotzdem.app") }
let item: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "\(app).github", kSecAttrAccount: args[1]]
SecKeychainSetUserInteractionAllowed(false)

switch args[0] {
case "set":
    let token = FileHandle.standardInput.readDataToEndOfFile()
    let status = SecItemUpdate(item as CFDictionary, [kSecValueData: token] as CFDictionary)
    if status == errSecItemNotFound {
        let new: [CFString: Any] = [kSecValueData: token, kSecAttrLabel: args[1].contains(":") ? "Trotzdem: sign-in" : "Trotzdem: GitHub token"]
        check(SecItemAdd(item.merging(new) { $1 } as CFDictionary, nil))
    } else { check(status) }
case "get":
    var found: CFTypeRef?
    check(SecItemCopyMatching(item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found))
    FileHandle.standardOutput.write(found as? Data ?? Data())
case "remove":
    let status = SecItemDelete(item as CFDictionary)
    if status != errSecItemNotFound { check(status) }
default:
    fail("usage: tro-keychain set | get | remove <id>")
}
