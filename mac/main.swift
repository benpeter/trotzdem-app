// Trotzdem for macOS: a floating panel around the web UI that the local gateway serves.
// Unfocused it is a translucent floater (active task, optionally the top 3); focused it expands
// to the full view. Floater frame and screen and the full-view size are remembered.
import AppKit
import Carbon.HIToolbox
import ScriptingBridge
import UniformTypeIdentifiers
import UserNotifications
import WebKit

// MARK: - Config (written into the bundle by build.sh)

struct Config {
    // The folder with server, core and web: the one in the bundle, or a checkout to work on.
    let gateway: String
    let port: Int
    // The folder in ~/Library/Application Support, Caches and Logs.
    let data: String

    static func load() -> Config {
        let url = Bundle.main.url(forResource: "config", withExtension: "json")
        let json = url.flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        return Config(
            gateway: json["gateway"] as? String ?? "\(Bundle.main.resourcePath ?? "")/gateway",
            port: json["port"] as? Int ?? 47821,
            data: json["data"] as? String ?? "TRO"
        )
    }
}

// MARK: - The vault the user picked

// Kept as a bookmark, so it is found again after a restart. The store edition is sandboxed: it may open
// the vault only through a security-scoped one, and so may the gateway, if access starts before the gateway does.
enum VaultFolder {
    private static let key = "vaultBookmark"
    private static var open: URL?
    #if STORE
    private static let creation: URL.BookmarkCreationOptions = .withSecurityScope
    private static let resolution: URL.BookmarkResolutionOptions = .withSecurityScope
    #else
    private static let creation: URL.BookmarkCreationOptions = []
    private static let resolution: URL.BookmarkResolutionOptions = []
    #endif

    static func save(_ url: URL) -> Bool {
        guard let data = try? url.bookmarkData(options: creation, includingResourceValuesForKeys: nil, relativeTo: nil) else { return false }
        UserDefaults.standard.set(data, forKey: key)
        return true
    }

    // The vault, with access to it from here on; nil when there is none yet or it is gone.
    static func enter() -> URL? {
        var stale = false
        guard let data = UserDefaults.standard.data(forKey: key),
              let url = try? URL(resolvingBookmarkData: data, options: resolution, relativeTo: nil, bookmarkDataIsStale: &stale)
        else { return nil }
        #if STORE
        guard url.startAccessingSecurityScopedResource() else { return nil }
        #endif
        guard (try? FileManager.default.contentsOfDirectory(atPath: url.path)) != nil else {
            url.stopAccessingSecurityScopedResource()
            return nil
        }
        open?.stopAccessingSecurityScopedResource()
        open = url
        if stale { _ = save(url) }
        return url
    }
}

// MARK: - Gateway process

final class Gateway {
    private let config: Config
    private var process: Process?
    private var log: FileHandle?
    private var vault: URL?
    private var stopping = false
    private var restarting = false
    // What every request has to bring (server/http.js), new at each launch: only this app gets to the vault.
    private let secret = (0..<4).map { _ in String(UInt64.random(in: .min ... .max), radix: 16) }.joined()
    // Where it listens, once it does; onStart then runs, after a restart too.
    private(set) var base: URL?
    var onStart: (() -> Void)?

    init(config: Config) { self.config = config }

    var cookie: HTTPCookie? {
        HTTPCookie(properties: [.name: "tro", .value: secret, .domain: "127.0.0.1", .path: "/"])
    }

    // On a new vault, once the old gateway is gone and has freed the port.
    func start(vault: URL) {
        self.vault = vault
        guard let process, process.isRunning else { return spawn() }
        restarting = true
        process.terminate()
    }

    func note(_ line: String) { log?.write(Data((line + "\n").utf8)) }

    private func openLog() -> FileHandle? {
        let dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/\(config.data)")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("gateway.log")
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        let handle = try? FileHandle(forWritingTo: url)
        handle?.seekToEndOfFile()
        return handle
    }

    private func spawn() {
        guard let vault, let node = Bundle.main.path(forAuxiliaryExecutable: "node") else { return }
        base = nil
        log = log ?? openLog()
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        var args = ["\(config.gateway)/server/main.js", "--vault", vault.path, "--port", String(config.port), "--data", config.data, "--with-parent"]
        if let models = Bundle.main.path(forResource: "models", ofType: nil) { args += ["--models", models] }
        // The helper that harvests Reminders (reminders.swift); macOS asks Trotzdem, which started it.
        if let helper = Bundle.main.path(forAuxiliaryExecutable: "tro-reminders") { args += ["--reminders", helper] }
        // The helper that reads the calendar (calendar.swift), for the people in a meeting.
        if let helper = Bundle.main.path(forAuxiliaryExecutable: "tro-calendar") { args += ["--calendar", helper] }
        // The helper that keeps GitHub tokens in the keychain (keychain.swift).
        if let helper = Bundle.main.path(forAuxiliaryExecutable: "tro-keychain") { args += ["--keychain", helper] }
        #if STORE
        args.append("--store")
        #else
        args += ["--app", Bundle.main.bundlePath]
        #endif
        p.arguments = args
        var env = ProcessInfo.processInfo.environment.filter { !$0.key.hasPrefix("NODE_") }
        env["TRO_SECRET"] = secret
        p.environment = env
        // Held open: the gateway ends when it closes, also when Trotzdem crashes.
        p.standardInput = Pipe()
        p.standardError = log
        let out = Pipe()
        p.standardOutput = out
        var said = ""
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { return handle.readabilityHandler = nil }
            DispatchQueue.main.async {
                guard let self else { return }
                self.log?.write(data)
                guard self.base == nil, self.process === p else { return }
                said += String(decoding: data, as: UTF8.self)
                guard let m = said.range(of: #"http://127\.0\.0\.1:\d+ "#, options: .regularExpression) else { return }
                self.base = URL(string: said[m].trimmingCharacters(in: .whitespaces) + "/")
                self.onStart?()
            }
        }
        p.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, !self.stopping else { return }
                let wait = self.restarting ? 0.0 : 1.0
                self.restarting = false
                DispatchQueue.main.asyncAfter(deadline: .now() + wait) { if !self.stopping { self.spawn() } }
            }
        }
        process = p
        do { try p.run() } catch { note("the gateway did not start: \(error.localizedDescription)") }
    }

    func stop() {
        stopping = true
        process?.terminate()
    }
}

// MARK: - Frames, remembered per screen

enum FrameStore {
    static func screenID(_ screen: NSScreen) -> String {
        guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
              let uuid = CGDisplayCreateUUIDFromDisplayID(number.uint32Value)?.takeRetainedValue()
        else { return screen.localizedName }
        return CFUUIDCreateString(nil, uuid) as String
    }

    static func screen(for frame: NSRect) -> NSScreen {
        let center = NSPoint(x: frame.midX, y: frame.midY)
        return NSScreen.screens.first { $0.frame.contains(center) }
            ?? NSScreen.screens.max { area($0.frame.intersection(frame)) < area($1.frame.intersection(frame)) }
            ?? NSScreen.main!
    }

    private static func area(_ r: NSRect) -> CGFloat { r.isNull ? 0 : r.width * r.height }

    static func clamp(_ frame: NSRect, to v: NSRect) -> NSRect {
        var f = frame
        f.size.width = min(f.width, v.width)
        f.size.height = min(f.height, v.height)
        f.origin.x = min(max(f.minX, v.minX), v.maxX - f.width)
        f.origin.y = min(max(f.minY, v.minY), v.maxY - f.height)
        return f
    }

    // The same place on another screen, as far from the nearest edges.
    static func carry(_ f: NSRect, from a: NSRect, to b: NSRect) -> NSRect {
        let x = f.midX > a.midX ? b.maxX - (a.maxX - f.maxX) - f.width : b.minX + (f.minX - a.minX)
        let y = f.midY > a.midY ? b.maxY - (a.maxY - f.maxY) - f.height : b.minY + (f.minY - a.minY)
        return clamp(NSRect(x: x, y: y, width: f.width, height: f.height), to: b)
    }

    // The same share of another screen.
    static func scale(_ f: NSRect, from a: NSRect, to b: NSRect) -> NSRect {
        let sx = b.width / a.width, sy = b.height / a.height
        return NSRect(x: b.minX + (f.minX - a.minX) * sx, y: b.minY + (f.minY - a.minY) * sy,
                      width: f.width * sx, height: f.height * sy)
    }

    static func save(_ frame: NSRect, key: String) {
        let s = screen(for: frame)
        let rel = frame.offsetBy(dx: -s.frame.minX, dy: -s.frame.minY)
        UserDefaults.standard.set(["screen": screenID(s), "rect": NSStringFromRect(rel)], forKey: key)
    }

    static func load(key: String) -> NSRect? {
        guard let d = UserDefaults.standard.dictionary(forKey: key),
              let id = d["screen"] as? String, let rect = d["rect"] as? String else { return nil }
        let s = NSScreen.screens.first { screenID($0) == id } ?? NSScreen.main!
        return clamp(NSRectFromString(rect).offsetBy(dx: s.frame.minX, dy: s.frame.minY), to: s.visibleFrame)
    }
}

// MARK: - Views

// A non-activating panel, for the floater: a click on it leaves the app the user is in active. macOS keeps that for the
// life of a window, so the full view activates Trotzdem itself (Controller.bringForward). The shortcuts live here, since
// the menu bar is the other app's until then.
final class Panel: NSPanel {
    var onReload: (() -> Void)?
    var onPlace: ((String) -> Void)?
    var onTextSize: ((TextSize.Change) -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    // ⌃🌐 with F, C, R or an arrow, as in the Window menu of macOS. 🌐 makes the arrows of Apple
    // keyboards Home, End, Page Up and Page Down, so those count as the arrows.
    static let placeLetters = ["f": "fill", "c": "center", "r": "return"]
    static let placeArrows: [NSEvent.SpecialKey: String] = [
        .leftArrow: "left", .home: "left", .rightArrow: "right", .end: "right",
        .upArrow: "top", .pageUp: "top", .downArrow: "bottom", .pageDown: "bottom",
    ]

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
        if mods == .control, event.modifierFlags.contains(.function),
           let how = event.specialKey.flatMap({ Panel.placeArrows[$0] })
               ?? Panel.placeLetters[event.charactersIgnoringModifiers?.lowercased() ?? ""] {
            onPlace?(how)
            return true
        }
        // Before the check for ⌘ alone: ⌘+ may need Shift, and the number pad adds a flag of its own.
        if mods.subtracting(.shift) == .command,
           let change = TextSize.change(typed: event.charactersIgnoringModifiers ?? "", plain: event.characters(byApplyingModifiers: []) ?? "",
                                        shift: mods.contains(.shift)) {
            onTextSize?(change)
            return true
        }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        guard flags == .command, let key = event.charactersIgnoringModifiers?.lowercased() else {
            return super.performKeyEquivalent(with: event)
        }
        // While Trotzdem isn't the active app the menu never sees these keys: they are sent from here.
        // ⌘C goes to the menu's own action, which copies the selected task (Controller.copyCommand).
        let actions: [String: Selector] = [
            "x": #selector(NSText.cut(_:)), "c": #selector(Controller.copyCommand(_:)),
            "v": #selector(NSText.paste(_:)), "a": #selector(NSText.selectAll(_:)),
            "m": #selector(Controller.shrink(_:)), "w": #selector(Controller.shrink(_:)),
            "h": #selector(NSApplication.hide(_:)), "k": #selector(Controller.openCommands),
        ]
        switch key {
        case "q": NSApp.terminate(nil)
        case "r": onReload?()
        default:
            guard let action = actions[key] else { return super.performKeyEquivalent(with: event) }
            NSApp.sendAction(action, to: nil, from: self)
        }
        return true
    }
}

// Transparent layer over the web view: drags the window, and in the floater a click expands it.
final class DragView: NSView {
    var onClick: (() -> Void)?
    var onHover: ((Bool) -> Void)?
    private var startMouse = NSPoint.zero
    private var startOrigin = NSPoint.zero
    private var moved = false

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        startMouse = NSEvent.mouseLocation
        startOrigin = window?.frame.origin ?? .zero
        moved = false
    }

    override func mouseDragged(with event: NSEvent) {
        let p = NSEvent.mouseLocation
        let dx = p.x - startMouse.x, dy = p.y - startMouse.y
        if !moved && abs(dx) + abs(dy) < 3 { return }
        moved = true
        window?.setFrameOrigin(NSPoint(x: startOrigin.x + dx, y: startOrigin.y + dy))
    }

    override func mouseUp(with event: NSEvent) {
        if !moved { onClick?() }
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }

    override func mouseEntered(with event: NSEvent) { onHover?(true) }
    override func mouseExited(with event: NSEvent) { onHover?(false) }
}

// MARK: - Controller

final class ScriptFailure: NSObject, SBApplicationDelegate {
    var error: Error?
    func eventDidFail(_ event: UnsafePointer<AppleEvent>, withError error: Error) -> Any? { self.error = error; return nil }
}

final class Controller: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate,
    UNUserNotificationCenterDelegate, NSMenuDelegate {
    let config = Config.load()
    lazy var gateway = Gateway(config: config)
    var panel: Panel!
    var web: WKWebView!
    var voiceOver: NSKeyValueObservation?
    var drag: DragView!
    var mode = "floater"
    var floaterFrame = NSRect.zero
    var lastFullFrame = NSRect.zero
    var programmatic = false
    var hotKeys: [EventHotKeyRef?] = []
    var statusItem: NSStatusItem!
    var statusText = ""
    // Privacy (⌥⌘P): no floater, and only "Trotzdem" in the menu bar. Opening Trotzdem on purpose still works.
    var privacy = UserDefaults.standard.bool(forKey: "privacy")
    static let privacyHotKeyID: UInt32 = 100
    // ⌥⌘[ opens the new-task prompt, filled with the clipboard text.
    static let captureHotKeyID: UInt32 = 101
    // ⌥⌘] makes a task of the message selected in Mail, linking to it.
    static let mailHotKeyID: UInt32 = 102
    static let showHotKeyID: UInt32 = 1
    // The shortcuts: what the settings call each, its defaults key, its default (comma-separated
    // keys), the id its presses come with. A key macOS refuses is marked taken.
    static let hotKeySpecs: [(name: String, key: String, fallback: String, id: UInt32)] = [
        ("show", "hotkey", "ctrl+opt+t, cmd+opt+t", showHotKeyID),
        ("privacy", "privacyHotkey", "cmd+opt+p", privacyHotKeyID),
        ("capture", "captureHotkey", "cmd+opt+[", captureHotKeyID),
        ("mail", "mailHotkey", "cmd+opt+]", mailHotKeyID),
    ]
    var hotKeyTaken: [String: Bool] = [:]
    // How long the full view stays when Trotzdem loses focus before it shrinks to the floater (window.swift).
    // Coming back meanwhile keeps it; the settings change it.
    var collapseDelay: Double {
        get { Shrink.kept(UserDefaults.standard.object(forKey: "collapseDelay") as? Double) }
        set { UserDefaults.standard.set(newValue, forKey: "collapseDelay") }
    }
    var collapseTimer: Timer?
    // Where Fill, Center, a half or a quarter put the full view: it opens there again while the
    // floater is on that screen, instead of beside the floater. Return to Previous Size undoes one.
    var placed: NSRect?
    var beforePlace: (frame: NSRect, placed: NSRect?)?
    static let screenItemTag = 7
    // The app that was active before us, to hand the keyboard back to when Trotzdem collapses.
    var previousApp: NSRunningApplication?
    var activating = false
    // When macOS last made Trotzdem the active app, and when Trotzdem last asked it for that by opening itself.
    var arrived = Date.distantPast
    var asked = Date.distantPast
    let launchedAt = Date()
    // A tro:// link that came before the page could take it (opening Trotzdem with a link).
    var pendingLink: String?
    // Whether privacy mode came with a Focus of the Mac (focus.swift), kept for a Focus that ends while Trotzdem is closed.
    lazy var focusPrivacy = FocusPrivacy(on: privacy, byFocus: UserDefaults.standard.bool(forKey: "privacyByFocus"))
    // Whether someone is at the computer (presence.swift); looks while something needs it: GitHub, or the line for who is back.
    lazy var presence = Presence.ofThisMac { [weak self] away, done in self?.tellPresence(away, done) }
    #if !STORE
    // The Slack link whose workspace is being learned (learnSlackWorkspace); a newer one ends the watch.
    var slackWatch = 0
    var huddle: HuddleWatch?
    #endif
    var pageReady = false
    var vault: URL?

    // How large the text is (⌘+ ⌘− ⌘0), 1 being normal: the page is zoomed by it, and the floater's window and
    // the smallest sizes grow with it.
    var textSize: Double {
        get { TextSize.valid(UserDefaults.standard.double(forKey: "textSize")) }
        set { UserDefaults.standard.set(newValue, forKey: "textSize") }
    }
    // The floater's size at normal text, as the user made it.
    var floaterSize = NSSize.zero
    var floaterMin: NSSize { scaled(NSSize(width: 160, height: 34)) }
    var fullMin: NSSize { scaled(NSSize(width: 360, height: 300)) }
    var headerHeight: CGFloat { 40 * textSize }

    func scaled(_ size: NSSize) -> NSSize { NSSize(width: (size.width * textSize).rounded(), height: (size.height * textSize).rounded()) }

    // The last other app to lose activation is the one Trotzdem took it from.
    func applicationWillFinishLaunching(_ note: Notification) {
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let self else { return }
            if note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication == .current { self.arrived = Date() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didDeactivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            if let app, app != NSRunningApplication.current { self?.previousApp = app }
        }
    }

    func applicationDidFinishLaunching(_ note: Notification) {
        setupMenu()
        setupPanel()
        setupStatusItem()
        installHotKeyHandler()
        voiceOver = NSWorkspace.shared.observe(\.isVoiceOverEnabled) { [weak self] _, _ in
            DispatchQueue.main.async { self?.tellVoiceOver() }
        }
        registerHotKeys()
        UNUserNotificationCenter.current().delegate = self
        gateway.onStart = { [weak self] in
            self?.loadPage()
            self?.presence.repeat()
            if let focus = FocusState.wanted { self?.tellFocus(focus) }
        }
        if let vault = VaultFolder.enter() {
            self.vault = vault
            gateway.start(vault: vault)
        } else {
            loadPage()
            // Not when macOS started it in the background, say for a shortcut: then the floater asks for the folder.
            if NSApp.isActive { expand() }
        }
        // For Siri and Shortcuts, which may have started Trotzdem (intents.swift): from here on it is known
        // whether there is a folder.
        TaskGateway.request = { [weak self] path, body in
            guard let self, self.vault != nil else { throw Problem.noFolder }
            guard let base = self.gateway.base, let cookie = self.gateway.cookie else { return nil }
            self.gateway.note("intent: \(path)")
            return TaskGateway.http(base, cookie: "\(cookie.name)=\(cookie.value)", path, body)
        }
        NSApp.servicesProvider = self
        readServicesAgain()
        FocusState.changed = { [weak self] in self?.follow($0) }
        Task { await FocusState.atStart() }
    }

    // macOS keeps what it read of an app's Services entry when another version takes its place, so the first start of a version has
    // it read again. Not in a build for tests (mac/build.sh gives it another scheme): its entry would stand next to the real one.
    func readServicesAgain() {
        let info = Bundle.main.infoDictionary ?? [:]
        let schemes = (info["CFBundleURLTypes"] as? [[String: Any]])?.first?["CFBundleURLSchemes"] as? [String]
        let version = [info["CFBundleShortVersionString"], info["CFBundleVersion"]].compactMap { $0 as? String }.joined(separator: " ")
        guard schemes == ["tro"], UserDefaults.standard.string(forKey: "servicesRead") != version else { return }
        NSUpdateDynamicServices()
        UserDefaults.standard.set(version, forKey: "servicesRead")
    }

    // A Focus of the Mac began or ended.
    func follow(_ focus: FocusState.Wanted) {
        tellFocus(focus)
        focusPrivacy.focus(wants: focus.privacy)
        let now = focusPrivacy
        if now.on != privacy { togglePrivacy() }
        focusPrivacy = now
        UserDefaults.standard.set(now.byFocus, forKey: "privacyByFocus")
    }

    // Before the gateway is there it hears it as it starts.
    func tellFocus(_ focus: FocusState.Wanted) {
        if gateway.base != nil { post("api/focus", focus.body) { _, _, _ in } }
    }

    // ⌘-Tab (or the Dock) to Trotzdem opens the full view; right after launch it stays a floater.
    func applicationDidBecomeActive(_ note: Notification) {
        guard vault == nil || Date().timeIntervalSince(launchedAt) > 2 else { return }
        if ownRequest { takeKeyboard() } else { expand() }
    }

    func applicationWillTerminate(_ note: Notification) {
        FrameStore.save(floaterFrame, key: "floaterFrame")
        gateway.stop()
    }


    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if ownRequest {
            takeKeyboard()
            asked = .distantPast
        } else {
            expand()
        }
        return false
    }

    // MARK: Setup

    // The active task in the menu bar; a click opens or closes Trotzdem.
    func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.target = self
        statusItem.button?.action = #selector(statusClicked)
        setStatus("")
    }

    @objc func statusClicked() { toggle() }

    func setStatus(_ text: String) {
        statusText = text
        guard let button = statusItem?.button else { return }
        let font = NSFont.menuBarFont(ofSize: 0)
        button.toolTip = nil
        guard !text.isEmpty, !privacy else {
            button.attributedTitle = NSAttributedString(string: "Trotzdem", attributes: [.font: font])
            return
        }
        let short = text.count > 40 ? text.prefix(39).trimmingCharacters(in: .whitespaces) + "…" : text
        let title = NSMutableAttributedString(string: "● ", attributes: [
            .font: font, .foregroundColor: NSColor(srgbRed: 0.92, green: 0.65, blue: 0.42, alpha: 1),
        ])
        title.append(NSAttributedString(string: short, attributes: [.font: font]))
        button.attributedTitle = title
        button.toolTip = text
    }

    func setupMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Trotzdem", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(withTitle: "Privacy Policy", action: #selector(openPrivacyPolicy), keyEquivalent: "")
        appMenu.addItem(withTitle: "Licences", action: #selector(openLicences), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Choose Notes Folder…", action: #selector(chooseVault), keyEquivalent: "")
        appMenu.addItem(withTitle: "Settings…", action: #selector(openSettings), keyEquivalent: ",")
        appMenu.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Trotzdem", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Trotzdem", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(copyCommand(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)
        let viewItem = NSMenuItem()
        let view = NSMenu(title: "View")
        view.addItem(withTitle: "Commands…", action: #selector(openCommands), keyEquivalent: "k")
        view.addItem(.separator())
        for (title, change, key) in [("Larger Text", TextSize.Change.larger, "+"), ("Smaller Text", .smaller, "-"), ("Normal Text Size", .normal, "0")] {
            view.addItem(withTitle: title, action: #selector(textSizeCommand(_:)), keyEquivalent: key).representedObject = change.rawValue
        }
        viewItem.submenu = view
        main.addItem(viewItem)
        let windowItem = NSMenuItem()
        windowItem.submenu = windowMenu()
        main.addItem(windowItem)
        NSApp.mainMenu = main
    }

    // Not NSApp.windowsMenu: AppKit would add its own Fill, Center and Move items, which neither work
    // while the panel has the keyboard without Trotzdem being active nor know about the floater.
    func windowMenu() -> NSMenu {
        let menu = NSMenu(title: "Window")
        menu.delegate = self
        // The floater is Trotzdem's minimized window; ⌘W does the same from the panel.
        menu.addItem(withTitle: "Minimize to Floater", action: #selector(shrink(_:)), keyEquivalent: "m")
        menu.addItem(withTitle: "Zoom", action: #selector(zoom(_:)), keyEquivalent: "")
        menu.addItem(.separator())
        func place(_ title: String, _ how: String, _ key: Int? = nil, letter: String = "") -> NSMenuItem {
            let item = NSMenuItem(title: title, action: #selector(placeCommand(_:)),
                                  keyEquivalent: key.map { String(Character(UnicodeScalar($0)!)) } ?? letter)
            item.keyEquivalentModifierMask = [.control, .function]
            item.representedObject = how
            return item
        }
        menu.addItem(place("Fill", "fill", letter: "f"))
        menu.addItem(place("Center", "center", letter: "c"))
        let move = NSMenu(title: "Move & Resize")
        move.addItem(place("Left", "left", NSLeftArrowFunctionKey))
        move.addItem(place("Right", "right", NSRightArrowFunctionKey))
        move.addItem(place("Top", "top", NSUpArrowFunctionKey))
        move.addItem(place("Bottom", "bottom", NSDownArrowFunctionKey))
        move.addItem(.separator())
        ["Top Left", "Top Right", "Bottom Left", "Bottom Right"].forEach {
            move.addItem(place($0, $0.replacingOccurrences(of: " ", with: "").lowercased()))
        }
        move.addItem(.separator())
        move.addItem(place("Return to Previous Size", "return", letter: "r"))
        let moveItem = NSMenuItem(title: "Move & Resize", action: nil, keyEquivalent: "")
        moveItem.submenu = move
        menu.addItem(moveItem)
        return menu
    }

    // One "Move to …" item per other display, made when the menu opens.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.items.filter { $0.tag == Controller.screenItemTag }.forEach(menu.removeItem)
        let here = FrameStore.screen(for: panel.frame)
        let others = NSScreen.screens.filter { $0 != here }
        guard !others.isEmpty else { return }
        let separator = NSMenuItem.separator()
        separator.tag = Controller.screenItemTag
        menu.addItem(separator)
        for screen in others {
            let item = NSMenuItem(title: "Move to \(screen.localizedName)", action: #selector(moveToScreen(_:)), keyEquivalent: "")
            item.representedObject = FrameStore.screenID(screen)
            item.tag = Controller.screenItemTag
            menu.addItem(item)
        }
    }

    func defaultFloaterFrame() -> NSRect {
        let v = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        return NSRect(x: v.maxX - 356, y: v.maxY - 92, width: 340, height: 76)
    }

    func setupPanel() {
        floaterFrame = FrameStore.load(key: "floaterFrame") ?? defaultFloaterFrame()
        let size = UserDefaults.standard.string(forKey: "floaterSize").map(NSSizeFromString)
        floaterSize = size ?? NSSize(width: floaterFrame.width / textSize, height: floaterFrame.height / textSize)
        placed = FrameStore.load(key: "fullPlaced")
        panel = Panel(contentRect: floaterFrame,
                      styleMask: [.titled, .fullSizeContentView, .resizable, .nonactivatingPanel],
                      backing: .buffered, defer: false)
        panel.setFrame(floaterFrame, display: false)
        panel.titlebarAppearsTransparent = true
        panel.titleVisibility = .hidden
        panel.titlebarSeparatorStyle = .none
        [.closeButton, .miniaturizeButton, .zoomButton].forEach { panel.standardWindowButton($0)?.isHidden = true }
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        WindowRole.floater.apply(to: panel)
        panel.isMovable = false
        panel.minSize = floaterMin
        panel.delegate = self
        panel.onReload = { [weak self] in self?.loadPage() }
        panel.onPlace = { [weak self] in self?.place($0) }
        panel.onTextSize = { [weak self] in self?.changeTextSize($0) }

        // A clear window: the page paints the opaque full view and the see-through floater.
        let root = NSView()
        panel.contentView = root

        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(self, name: "tro")
        web = WKWebView(frame: root.bounds, configuration: cfg)
        web.pageZoom = textSize
        web.autoresizingMask = [.width, .height]
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self
        root.addSubview(web)

        drag = DragView(frame: root.bounds)
        drag.onClick = { [weak self] in self?.expand() }
        drag.onHover = { [weak self] on in
            self?.js("document.documentElement.toggleAttribute('data-hover', \(on))")
        }
        root.addSubview(drag)
        layoutDrag()

        if !privacy { panel.orderFrontRegardless() }
    }

    // Floater: the whole window drags and clicks. Full view: only the header strip drags.
    func layoutDrag() {
        guard let bounds = panel.contentView?.bounds else { return }
        if mode == "full" {
            drag.frame = NSRect(x: 0, y: bounds.height - headerHeight, width: bounds.width, height: headerHeight)
            drag.autoresizingMask = [.width, .minYMargin]
        } else {
            drag.frame = bounds
            drag.autoresizingMask = [.width, .height]
        }
    }

    func loadPage() {
        pageReady = false
        guard vault != nil else {
            if let welcome = Bundle.main.url(forResource: "welcome", withExtension: "html") {
                web.loadFileURL(welcome, allowingReadAccessTo: welcome)
            }
            return
        }
        guard let base = gateway.base, let cookie = gateway.cookie else { return }
        web.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { self.web.load(URLRequest(url: base)) }
    }

    @objc func openPrivacyPolicy() { NSWorkspace.shared.open(URL(string: "https://trotzdem.dev/privacy")!) }

    @objc func openLicences() {
        if let url = Bundle.main.url(forResource: "NOTICES", withExtension: "txt") { NSWorkspace.shared.open(url) }
    }

    @objc func chooseVault() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.message = "Choose the folder with your Markdown notes (an Obsidian vault is one), or make a new one."
        panel.prompt = "Use This Folder"
        panel.level = .modalPanel
        NSApp.activate()
        panel.begin { [weak self] answer in
            if answer == .OK, let url = panel.url { self?.useVault(url) }
        }
    }

    func useVault(_ url: URL) {
        guard VaultFolder.save(url), let vault = VaultFolder.enter() else {
            notify("Trotzdem can't open \(url.lastPathComponent)", "Choose another folder in the settings.")
            return
        }
        self.vault = vault
        gateway.start(vault: vault)
    }

    @objc func reload() { loadPage() }

    @objc func openSettings() {
        expand()
        js("tro.settings()")
    }

    // ⌘K: opens the page's menu of commands, or closes it.
    @objc func openCommands() {
        expand()
        js("tro.commands()")
    }

    // What the page's menu of commands leaves to the app (web/commands.js, native).
    func command(_ name: String) {
        switch name {
        case "commands": openCommands()
        case "larger": changeTextSize(.larger)
        case "smaller": changeTextSize(.smaller)
        case "normal": changeTextSize(.normal)
        case "privacy": togglePrivacy()
        case "folder": chooseVault()
        case "reload": loadPage()
        case "quit": NSApp.terminate(nil)
        case "minimize": shrink(nil)
        case "hide": NSApp.hide(nil)
        case "fill", "center", "left", "right", "top", "bottom", "return": place(name)
        default: break
        }
    }

    // ⌘C (from the panel, or Edit > Copy) never reaches the page as a key: the page copies the
    // selected task's text (tro.copy), and in a text field the selection is copied as usual.
    @objc func copyCommand(_ sender: Any?) {
        web?.evaluateJavaScript("tro.copy()") { result, _ in
            if (result as? Bool) != true { NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: sender) }
        }
    }

    func quoted(_ text: String) -> String? {
        (try? JSONEncoder().encode(text)).flatMap { String(data: $0, encoding: .utf8) }
    }

    func js(_ code: String) {
        web?.evaluateJavaScript(code, completionHandler: nil)
    }

    // MARK: Modes

    func fullFrame() -> NSRect {
        let v = FrameStore.screen(for: floaterFrame).visibleFrame
        if let p = placedHere() { return roomy(FrameStore.clamp(p, to: v), on: v) }
        let saved = UserDefaults.standard.string(forKey: "fullSize").map(NSSizeFromString)
        let size = NSSize(width: max(saved?.width ?? 520, fullMin.width), height: max(saved?.height ?? 640, fullMin.height))
        let f = floaterFrame
        let right = f.midX > v.midX, top = f.midY > v.midY
        let origin = NSPoint(x: right ? f.maxX - size.width : f.minX, y: top ? f.maxY - size.height : f.minY)
        return FrameStore.clamp(NSRect(origin: origin, size: size), to: v)
    }

    // At least the smallest full view, which large text makes larger than a quarter of a small screen.
    func roomy(_ f: NSRect, on screen: NSRect) -> NSRect {
        TextSize.resize(f, to: NSSize(width: max(f.width, fullMin.width), height: max(f.height, fullMin.height)), on: screen)
    }

    @objc func textSizeCommand(_ sender: NSMenuItem) {
        if let change = (sender.representedObject as? String).flatMap(TextSize.Change.init) { changeTextSize(change) }
    }

    func changeTextSize(_ change: TextSize.Change) {
        let size = TextSize.next(textSize, change)
        if size != textSize {
            textSize = size
            web.pageZoom = size
            floaterFrame = TextSize.resize(floaterFrame, to: scaled(floaterSize), on: FrameStore.screen(for: floaterFrame).visibleFrame)
            FrameStore.save(floaterFrame, key: "floaterFrame")
            panel.minSize = mode == "full" ? fullMin : floaterMin
            layoutDrag()
            let frame = mode == "full" ? fullFrame() : floaterFrame
            if frame.size != panel.frame.size { animate(to: frame) }
        }
        js("tro.textSize(\(Int((size * 100).rounded())))")
    }

    func animate(to frame: NSRect, then: (() -> Void)? = nil) {
        programmatic = true
        let reduce = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = reduce ? 0 : 0.16
            ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
            panel.animator().setFrame(frame, display: true)
        }, completionHandler: { [weak self] in
            guard let self else { return }
            self.programmatic = false
            if self.mode == "full" { self.lastFullFrame = self.panel.frame }
            self.panel.invalidateShadow()
            then?()
        })
    }

    func expand() {
        if NSApp.isHidden { NSApp.unhideWithoutActivation() }
        if mode == "full" {
            bringForward()
            return
        }
        mode = "full"
        WindowRole.full.apply(to: panel)
        panel.minSize = fullMin
        bringForward()
        layoutDrag()
        js("tro.setMode('full')")
        animate(to: fullFrame())
        panel.makeFirstResponder(web)
    }

    // What macOS says now may be the answer to bringForward's own request. It can come late, when the full view has been
    // left again, so it must not make Trotzdem active once more.
    var ownRequest: Bool { mode == "full" && Date().timeIntervalSince(asked) < 3 }

    func takeKeyboard() {
        for wait in [0, 0.2] {
            DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
                guard let self, self.mode == "full", NSWorkspace.shared.frontmostApplication == .current else { return }
                self.panel.makeKeyAndOrderFront(nil)
            }
        }
    }

    // The full view in front of all windows, with the keyboard, and Trotzdem the active app.
    // What macOS says is in front decides: NSApp.isActive can be true while another app still has the menu bar.
    func bringForward() {
        let before = NSWorkspace.shared.frontmostApplication
        let elsewhere = before != .current
        if elsewhere { previousApp = before ?? previousApp }
        if elsewhere || !NSApp.isActive { NSApp.activate(ignoringOtherApps: true) }
        panel.orderFrontRegardless()
        panel.makeKey()
        guard elsewhere, !activating else { return }
        // macOS may leave an app inactive that asks for itself, as after a shortcut: then it is opened as from the Dock.
        activating = true
        let start = Date()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            // Not when it shrank meanwhile, or a third app was chosen, or it was active already and has been left again.
            guard self.mode == "full", self.arrived < start, NSWorkspace.shared.frontmostApplication == before else { self.activating = false; return }
            // Being opened comes back here, so once: another try has to wait.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.activating = false }
            self.gateway.note("window: opened to be active (active \(NSApp.isActive), key \(self.panel.isKeyWindow))")
            let how = NSWorkspace.OpenConfiguration()
            how.activates = true
            how.addsToRecentItems = false
            self.asked = Date()
            NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: how) { _, error in
                if let error { DispatchQueue.main.async { self.gateway.note("window: not opened: \(error.localizedDescription)") } }
            }
        }
    }

    func collapse(returnFocus: Bool) {
        collapseTimer?.invalidate()
        collapseTimer = nil
        guard mode == "full" else { return }
        mode = "floater"
        js("tro.setMode('floater')")
        panel.minSize = floaterMin
        layoutDrag()
        if privacy {
            programmatic = true
            panel.setFrame(floaterFrame, display: false)
            programmatic = false
            panel.orderOut(nil)
            WindowRole.floater.apply(to: panel)
        } else if returnFocus {
            WindowRole.floater.apply(to: panel)
            animate(to: floaterFrame)
        } else {
            // Behind the app that is in use it gets small first, and only then floats.
            animate(to: floaterFrame) { [weak self] in
                guard let self, self.mode == "floater", !self.privacy else { return }
                WindowRole.floater.apply(to: self.panel)
                self.panel.orderFrontRegardless()
            }
        }
        guard returnFocus else { return }
        if NSApp.isActive {
            // Trotzdem is the active app: give that back to the one before.
            if let previous = (previousApp.flatMap { $0.isTerminated ? nil : $0 }) ?? appBehind() {
                NSApp.yieldActivation(to: previous)
                previous.activate()
            } else {
                NSApp.deactivate()
            }
        } else if panel.isKeyWindow {
            // Ordering the key panel out hands the keyboard back to the active app's window.
            panel.orderOut(nil)
            panel.orderFrontRegardless()
        }
    }

    // MARK: Window menu

    @objc func shrink(_ sender: Any?) { collapse(returnFocus: true) }

    // Between filling the screen and the place before.
    @objc func zoom(_ sender: Any?) {
        place(panel.frame == FrameStore.screen(for: panel.frame).visibleFrame ? "return" : "fill")
    }

    @objc func placeCommand(_ sender: NSMenuItem) { place(sender.representedObject as? String ?? "") }

    func placedHere() -> NSRect? {
        guard let p = placed, FrameStore.screen(for: p) == FrameStore.screen(for: floaterFrame) else { return nil }
        return p
    }

    func setPlaced(_ frame: NSRect?) {
        placed = frame
        if let frame { FrameStore.save(frame, key: "fullPlaced") } else { UserDefaults.standard.removeObject(forKey: "fullPlaced") }
    }

    func place(_ how: String) {
        guard mode == "full" else { return }
        if how == "return" {
            // Without one to undo (say after a restart), the full view goes back beside the floater.
            let before = beforePlace ?? (frame: NSRect.zero, placed: nil)
            beforePlace = nil
            setPlaced(before.placed)
            animate(to: before.frame == .zero ? fullFrame() : before.frame)
            return
        }
        let v = FrameStore.screen(for: panel.frame).visibleFrame
        let size = panel.frame.size, w = v.width / 2, h = v.height / 2
        let frames: [String: NSRect] = [
            "fill": v,
            "center": NSRect(x: v.midX - size.width / 2, y: v.midY - size.height / 2, width: size.width, height: size.height),
            "left": NSRect(x: v.minX, y: v.minY, width: w, height: v.height),
            "right": NSRect(x: v.midX, y: v.minY, width: w, height: v.height),
            "top": NSRect(x: v.minX, y: v.midY, width: v.width, height: h),
            "bottom": NSRect(x: v.minX, y: v.minY, width: v.width, height: h),
            "topleft": NSRect(x: v.minX, y: v.midY, width: w, height: h),
            "topright": NSRect(x: v.midX, y: v.midY, width: w, height: h),
            "bottomleft": NSRect(x: v.minX, y: v.minY, width: w, height: h),
            "bottomright": NSRect(x: v.midX, y: v.minY, width: w, height: h),
        ]
        guard let frame = frames[how].map({ roomy(FrameStore.clamp($0, to: v), on: v) }) else { return }
        beforePlace = (panel.frame, placedHere())
        setPlaced(frame)
        animate(to: frame)
    }

    // The floater keeps its distance to the nearest edges; a placed full view keeps its share of the
    // screen (a left half stays the left half).
    @objc func moveToScreen(_ sender: NSMenuItem) {
        guard let target = NSScreen.screens.first(where: { FrameStore.screenID($0) == sender.representedObject as? String })
        else { return }
        let from = FrameStore.screen(for: floaterFrame).visibleFrame, to = target.visibleFrame
        if let p = placedHere() { setPlaced(FrameStore.scale(p, from: from, to: to)) }
        beforePlace = nil
        floaterFrame = FrameStore.carry(floaterFrame, from: from, to: to)
        FrameStore.save(floaterFrame, key: "floaterFrame")
        animate(to: mode == "full" ? fullFrame() : floaterFrame)
    }

    // Right after launch Trotzdem has not seen another app step back yet: take the owner of the topmost
    // ordinary window instead.
    func appBehind() -> NSRunningApplication? {
        let me = ProcessInfo.processInfo.processIdentifier
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return windows.lazy.compactMap { w -> NSRunningApplication? in
            guard (w[kCGWindowLayer as String] as? Int) == 0, let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != me else { return nil }
            return NSRunningApplication(processIdentifier: pid)
        }.first { $0.activationPolicy == .regular }
    }

    func togglePrivacy() {
        privacy.toggle()
        focusPrivacy.person(privacy)
        UserDefaults.standard.set(false, forKey: "privacyByFocus")
        UserDefaults.standard.set(privacy, forKey: "privacy")
        setStatus(statusText)
        if privacy {
            MeetingNotice.takeBack()
            if mode == "full" { collapse(returnFocus: panel.isKeyWindow) } else { panel.orderOut(nil) }
        } else {
            panel.orderFrontRegardless()
        }
    }

    #if !STORE
    // A Slack link without its workspace's id opens in the browser, whose Slack page hands it to the app.
    // Once Slack shows the link's conversation, its workspace's id is noted for the link's domain, so
    // the next links there open in the app (POST /api/slack/workspace). It waits up to 5 minutes, since the
    // browser may ask first or want a sign-in. A newer link ends the watch.
    func learnSlackWorkspace(after url: URL) {
        let parts = url.pathComponents
        guard url.scheme == "https", url.host?.hasSuffix(".slack.com") == true, parts.count > 2, parts[1] == "archives",
              AXIsProcessTrusted() else { return }
        slackWatch += 1
        let watch = slackWatch, link = url.absoluteString, channel = parts[2]
        DispatchQueue.global(qos: .utility).async {
            for _ in 0..<300 {
                guard DispatchQueue.main.sync(execute: { watch == self.slackWatch }) else { return }
                Thread.sleep(forTimeInterval: 1)
                guard let slack = NSRunningApplication.runningApplications(withBundleIdentifier: Controller.slackID).first,
                      let shown = SlackReader.shown(pid: slack.processIdentifier), shown.channel == channel else { continue }
                DispatchQueue.main.async {
                    guard watch == self.slackWatch else { return }
                    self.post("api/slack/workspace", ["link": link, "team": shown.team]) { _, _, _ in }
                }
                return
            }
        }
    }

    #endif

    // The full view that has lost focus and waits to shrink comes back instead.
    func toggle() {
        if mode == "full" && panel.isKeyWindow { collapse(returnFocus: true) } else { expand() }
    }

    // tro://task/… from anywhere (a note, a browser, `open`): the full view with that task selected.
    func application(_ application: NSApplication, open urls: [URL]) {
        // A folder dropped on Trotzdem becomes the vault: the folder of notes the tasks are in.
        if let folder = urls.last(where: { $0.isFileURL }) {
            if panel == nil { _ = VaultFolder.save(folder) } else { useVault(folder) }
            return
        }
        guard let url = urls.last(where: { $0.scheme == "tro" }) else { return }
        pendingLink = url.absoluteString
        // When Trotzdem starts for the link, the window and the page come later; "ready" opens it then.
        if pageReady { openPendingLink() }
    }

    #if !STORE
    func reopenAfterUpdate() {
        guard UserDefaults.standard.bool(forKey: "reopenFull") else { return }
        UserDefaults.standard.removeObject(forKey: "reopenFull")
        expand()
    }
    #endif

    func openPendingLink() {
        guard pendingLink != nil else { return }
        expand()
        guard let link = pendingLink,
              let json = quoted(link) else { return }
        pendingLink = nil
        js("tro.open(\(json))")
    }

    func capture() {
        // A task is one line: the clipboard's lines are joined and cut to a sane length.
        let clip = NSPasteboard.general.string(forType: .string) ?? ""
        let text = String(clip.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }.joined(separator: " ").prefix(300))
        expand()
        js("tro.capture(\(quoted(text) ?? "''"))")
    }

    // MARK: A task from the mail selected in Mail, the Slack message you're on or the page open in Chrome
    // or Safari (⌥⌘]), confirmed by a notification

    #if !STORE
    static let slackID = "com.tinyspeck.slackmacgap"
    #endif
    var reading = false
    // The browsers, and what their scripting calls the front tab and its title.
    static let browsers: [String: (name: String, tab: String, title: String)] = [
        "com.google.Chrome": ("Google Chrome", "activeTab", "title"),
        "com.apple.Safari": ("Safari", "currentTab", "name"),
    ]

    // The app the task is in: the one in front, or with the full view in front the one before it.
    func appInUse() -> NSRunningApplication? {
        let front = NSWorkspace.shared.frontmostApplication
        guard front == nil || front == .current else { return front }
        return previousApp.flatMap { $0.isTerminated ? nil : $0 } ?? appBehind()
    }

    func captureFromApp() {
        let front = appInUse()
        let id = front?.bundleIdentifier ?? ""
        gateway.note("add from app: \(id)")
        if let front, let browser = Controller.browsers[id] { return capturePage(front, browser) }
        switch id {
        case "com.apple.mail": if let front { captureMail(front) }
        #if STORE
        default: notify("Nothing to add", "Select a message in Mail or open a page in Chrome or Safari, then press the shortcut. In other apps, select text and choose Services › Add to Trotzdem.")
        #else
        case Controller.slackID: if let front { captureSlack(front) }
        default: if let front { captureSelection(front) } else { notify("Nothing to add", "Select text in any app, then press the shortcut.") }
        #endif
        }
    }

    // Services › Add to Trotzdem in any app, with the text selected there (Info.plist). It may have started Trotzdem.
    @objc func addToTrotzdem(_ board: NSPasteboard, userData: String, error: AutoreleasingUnsafeMutablePointer<NSString>) {
        guard let text = board.string(forType: .string) else { return }
        gateway.note("add from Services")
        Task { @MainActor in
            do {
                let answer = try await TaskGateway.ask("api/capture/text", ["text": text])
                notify("Added to the Trotzdem inbox", (answer["touched"] as? [String: Any])?["text"] as? String ?? "")
            } catch {
                let why = (error as? Problem).map { String(localized: $0.localizedStringResource) } ?? error.localizedDescription
                notify("Trotzdem could not add the text", why)
            }
        }
    }

    // The front tab's title, linking to the page.
    func capturePage(_ app: NSRunningApplication, _ browser: (name: String, tab: String, title: String)) {
        read(app, browser.name, what: "page", { scripted in
            let window = (scripted.value(forKey: "windows") as? SBElementArray)?.firstObject as? SBObject
            let tab = window?.value(forKey: browser.tab) as? SBObject
            return ["URL", browser.title].compactMap { tab?.value(forKey: $0) as? String }
        }) { found in
            guard found.count == 2, !found[0].isEmpty else {
                self.notify("No page to add", "Open a page in \(browser.name), then press the shortcut.")
                return
            }
            self.post("api/capture/page", ["url": found[0], "title": found[1]]) { ok, message, answer in
                let text = (answer?["touched"] as? [String: Any])?["text"] as? String ?? found[1]
                self.notify(ok ? "Added to the Trotzdem inbox" : "Trotzdem could not add the page", ok ? text : message)
            }
        }
    }

    // Asks an app Trotzdem controls (Mail, a browser): `done` gets what `look` found, else a notification says
    // why not. It asks the process in front, since a second Chrome has the same id, and off the main thread,
    // since macOS may have to ask the user first.
    func read(_ app: NSRunningApplication, _ name: String, what: String, _ look: @escaping (SBApplication) -> [String],
              done: @escaping ([String]) -> Void) {
        guard !reading else { return }
        reading = true
        DispatchQueue.global(qos: .userInitiated).async {
            let target = NSAppleEventDescriptor(processIdentifier: app.processIdentifier)
            let any = typeWildCard
            let status = AEDeterminePermissionToAutomateTarget(target.aeDesc, AEEventClass(any), AEEventID(any), true)
            let failure = ScriptFailure()
            var found: [String] = []
            if status == noErr, let scripted = SBApplication(processIdentifier: app.processIdentifier) {
                scripted.delegate = failure
                scripted.timeout = 30 * 60   // in ticks: 30 s
                found = look(scripted)
            }
            DispatchQueue.main.async {
                self.reading = false
                let error = failure.error as NSError?
                self.gateway.note("read \(name): permission \(status), \(found.count) values, error \(error?.code ?? 0)")
                if status == noErr && error == nil { return done(found) }
                let refused = [errAEEventNotPermitted, errAEEventWouldRequireUserConsent].contains(Int(status))
                self.notify("Trotzdem could not read the \(what)", refused
                    ? "Allow Trotzdem to control \(name) in System Settings › Privacy & Security › Automation."
                    : error?.localizedDescription ?? "\(name) did not answer.")
            }
        }
    }

    // Not in the log: when someone was here is nobody's business.
    func tellPresence(_ away: Bool, _ done: @escaping (Bool) -> Void) {
        guard let base = gateway.base, let cookie = gateway.cookie else { return done(false) }
        var req = TaskGateway.http(base, cookie: "\(cookie.name)=\(cookie.value)", "api/presence", ["away": away, "idle": max(0, Presence.sinceInput())])
        req.timeoutInterval = 5
        URLSession.shared.dataTask(with: req) { data, res, _ in
            // After a longer break: where they stopped, for the floater.
            let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let back = (answer?["back"] as? [String: Any]).flatMap { try? JSONSerialization.data(withJSONObject: $0) }.flatMap { String(data: $0, encoding: .utf8) }
            DispatchQueue.main.async {
                if let back, !self.privacy, self.mode == "floater" { self.js("tro.back(\(back))") }
                done((res as? HTTPURLResponse)?.statusCode == 200)
            }
        }.resume()
    }

    #if !STORE
    // The text selected in any other app (selection.swift).
    func captureSelection(_ app: NSRunningApplication) {
        let name = app.localizedName ?? "the app"
        guard AXIsProcessTrusted() else {
            AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            notify("Trotzdem can't read \(name) yet", "Allow Trotzdem in System Settings › Privacy & Security › Accessibility, then press the shortcut again. Services › Add to Trotzdem works without it.")
            return
        }
        guard !reading else { return }
        reading = true
        DispatchQueue.global(qos: .userInitiated).async {
            let found = Selection.read(pid: app.processIdentifier)
            DispatchQueue.main.async {
                self.reading = false
                switch found {
                case .secret: self.notify("Nothing to add", "Trotzdem doesn't read password fields.")
                case .nothing: self.notify("No selected text", "Select text in \(name), then press the shortcut. If it is selected, \(name) doesn't show it to Trotzdem: choose Services › Add to Trotzdem.")
                case .text(let text, let title, let url):
                    self.post("api/capture/text", ["text": text, "title": title, "url": url ?? ""]) { ok, message, answer in
                        let added = (answer?["touched"] as? [String: Any])?["text"] as? String ?? ""
                        self.notify(ok ? "Added to the Trotzdem inbox" : "Trotzdem could not add the text", ok ? added : message)
                    }
                }
            }
        }
    }

    // Listens for huddles while the settings say so (huddle.swift), and tells the settings page what macOS allows. Only
    // turning it on asks for the permission.
    func huddles(on: Bool?, ask: Bool) {
        guard SlackMicrophone.available else { return }
        if let on {
            if !on { huddle?.stop() }
            huddle = !on ? nil : huddle ?? HuddleWatch { [weak self] people in
                DispatchQueue.main.async { self?.tellHuddle(people) }
            }
            return
        }
        let allowed = ask ? AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) : AXIsProcessTrusted()
        js("tro.huddles({allowed: \(allowed)})")
    }

    // Every few seconds, so not in the log.
    func tellHuddle(_ people: [Huddle.Person]?) {
        guard let base = gateway.base, let cookie = gateway.cookie else { return }
        let list: Any = people.map { $0.map { ["name": $0.name, "slack": $0.id] } } ?? NSNull()
        URLSession.shared.dataTask(with: TaskGateway.http(base, cookie: "\(cookie.name)=\(cookie.value)", "api/meetings/huddle", ["people": list])).resume()
    }

    // The message comes from Slack's accessibility tree (mac/slack.swift); the gateway titles it.
    func captureSlack(_ slack: NSRunningApplication) {
        guard AXIsProcessTrusted() else {
            // macOS lists Trotzdem under Accessibility and offers to open the settings.
            AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            notify("Trotzdem can't read Slack yet", "Allow Trotzdem in System Settings › Privacy & Security › Accessibility, then press the shortcut again.")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let read = SlackReader.read(pid: slack.processIdentifier)
            DispatchQueue.main.async {
                guard case .success(let c) = read else {
                    self.notify("No Slack message to add", "Point at a message, or open its thread, then press the shortcut.")
                    return
                }
                if let team = c.team { self.post("api/slack/workspace", ["link": c.permalink, "team": team]) { _, _, _ in } }
                let body: [String: Any] = ["permalink": c.permalink, "conversation": c.conversation, "messages": c.messages, "user": NSFullUserName()]
                self.post("api/capture/slack", body) { ok, message, answer in
                    let text = (answer?["touched"] as? [String: Any])?["text"] as? String ?? ""
                    self.notify(ok ? "Added to the Trotzdem inbox" : "Trotzdem could not add the message", ok ? text : message)
                }
            }
        }
    }

    #endif

    func captureMail(_ mail: NSRunningApplication) {
        read(mail, "Mail", what: "mail", { scripted in
            let message = (scripted.value(forKey: "selection") as? [SBObject])?.first
            return ["messageId", "subject"].compactMap { message?.value(forKey: $0) as? String }
        }) { found in
            guard found.count == 2, !found[0].isEmpty else {
                self.notify("No mail to add", "Select a message in Mail, then press the shortcut.")
                return
            }
            self.post("api/capture/mail", ["subject": found[1], "messageId": found[0]]) { ok, message, _ in
                self.notify(ok ? "Added to the Trotzdem inbox" : "Trotzdem could not add the mail", ok ? found[1] : message)
            }
        }
    }

    // A write to the gateway, as the page makes it.
    func post(_ path: String, _ body: [String: Any], done: @escaping (Bool, String, [String: Any]?) -> Void) {
        guard let base = gateway.base, let cookie = gateway.cookie else {
            return done(false, vault == nil ? "Choose your notes folder in Trotzdem first." : "Trotzdem is still starting.", nil)
        }
        let req = TaskGateway.http(base, cookie: "\(cookie.name)=\(cookie.value)", path, body)
        URLSession.shared.dataTask(with: req) { data, res, err in
            let status = (res as? HTTPURLResponse)?.statusCode ?? 0
            let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let message = answer?["error"] as? String ?? err?.localizedDescription ?? "The Trotzdem gateway did not answer."
            DispatchQueue.main.async {
                self.gateway.note("\(path): \(status)")
                done(status == 200, message, answer)
            }
        }.resume()
    }

    func notify(_ title: String, _ body: String) {
        gateway.note("notification: \(title)")
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        send(content)
    }

    // One about a meeting names people, so what it says stays out of the log.
    func send(_ content: UNNotificationContent) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert]) { granted, _ in
            DispatchQueue.main.async { self.gateway.note("notifications allowed: \(granted)") }
            guard granted else { return }
            center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }

    // A click on the one about a meeting opens Trotzdem at its tasks.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        if response.notification.request.content.categoryIdentifier == MeetingNotice.category, response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            expand()
            js("tro.meeting()")
        }
        done()
    }

    // Banners show while Trotzdem is the active app too.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner])
    }

    // MARK: Window delegate: remember what the user does, ignore our own animations

    func windowDidResignKey(_ note: Notification) {
        guard mode == "full" else { return }
        collapseTimer?.invalidate()
        collapseTimer = nil
        switch Shrink.after(collapseDelay) {
        case .stay: break
        case .now: collapse(returnFocus: false)
        case .later(let seconds):
            collapseTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
                guard let self, !self.panel.isKeyWindow else { return }
                self.collapse(returnFocus: false)
            }
        }
    }

    func windowDidBecomeKey(_ note: Notification) {
        collapseTimer?.invalidate()
        collapseTimer = nil
        // Clicked while another app is active.
        if mode == "full", !ownRequest, !NSApp.isActive || NSWorkspace.shared.frontmostApplication != .current { bringForward() }
    }

    func windowDidMove(_ note: Notification) {
        guard !programmatic else { return }
        if mode == "floater" {
            floaterFrame = panel.frame
            FrameStore.save(floaterFrame, key: "floaterFrame")
        } else if placedHere() != nil {
            keepPlaced()
        } else if panel.frame.size == lastFullFrame.size {
            let dx = panel.frame.minX - lastFullFrame.minX, dy = panel.frame.minY - lastFullFrame.minY
            floaterFrame = floaterFrame.offsetBy(dx: dx, dy: dy)
            FrameStore.save(floaterFrame, key: "floaterFrame")
            lastFullFrame = panel.frame
        }
    }

    // A placed full view moved or resized by hand stays placed there. Taken to another screen, the
    // floater goes along, so it opens there again.
    func keepPlaced() {
        let screen = FrameStore.screen(for: panel.frame)
        if screen != FrameStore.screen(for: floaterFrame) {
            floaterFrame = FrameStore.carry(floaterFrame, from: FrameStore.screen(for: floaterFrame).visibleFrame,
                                            to: screen.visibleFrame)
            FrameStore.save(floaterFrame, key: "floaterFrame")
        }
        setPlaced(panel.frame)
        lastFullFrame = panel.frame
    }

    func windowDidResize(_ note: Notification) {
        panel.invalidateShadow()
        guard !programmatic else { return }
        if mode == "floater" {
            floaterFrame = panel.frame
            floaterSize = NSSize(width: floaterFrame.width / textSize, height: floaterFrame.height / textSize)
            UserDefaults.standard.set(NSStringFromSize(floaterSize), forKey: "floaterSize")
            FrameStore.save(floaterFrame, key: "floaterFrame")
        } else if placedHere() != nil {
            keepPlaced()
        } else {
            UserDefaults.standard.set(NSStringFromSize(panel.frame.size), forKey: "fullSize")
            lastFullFrame = panel.frame
        }
    }

    // A link in a note to a file: a document opens, anything that could run only shows in Finder.
    func openFile(_ url: URL) {
        let type = try? url.resourceValues(forKeys: [.contentTypeKey]).contentType
        let isDocument = type.map { $0.conforms(to: .content) && !$0.conforms(to: .script) && !$0.conforms(to: .executable) } ?? false
        if isDocument { NSWorkspace.shared.open(url) } else { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }

    // MARK: Web view

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "collapse": collapse(returnFocus: true)
        case "open":
            if let s = body["url"] as? String, let url = URL(string: s) {
                if url.isFileURL { openFile(url) } else { NSWorkspace.shared.open(url) }
                #if !STORE
                learnSlackWorkspace(after: url)
                #endif
            }
        case "openNote":
            guard let path = body["path"] as? String, let vault else { break }
            let link = (body["url"] as? String).flatMap(URL.init(string:))
            let obsidian = link.flatMap { NSWorkspace.shared.urlForApplication(toOpen: $0) } != nil
            NSWorkspace.shared.open(obsidian ? link! : vault.appendingPathComponent(path))
        case "ready":
            js("tro.setMode('\(mode)')")
            pageReady = true
            gateway.note("page: ready")
            openPendingLink()
            #if !STORE
            reopenAfterUpdate()
            #endif
        #if !STORE
        // A new version takes over once this one is gone (server/swap.js), in the window that was open.
        case "restart":
            UserDefaults.standard.set(mode == "full", forKey: "reopenFull")
            NSApp.terminate(nil)
        #endif
        case "copy":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(body["text"] as? String ?? "", forType: .string)
        // A GitHub token goes from the clipboard to the gateway and into the keychain; the page never has it.
        case "githubToken":
            post("api/github/accounts", ["token": NSPasteboard.general.string(forType: .string) ?? ""]) { ok, message, answer in
                self.js("tro.githubAdded(\(self.quoted(ok ? answer?["added"] as? String ?? "" : message) ?? "''"), \(ok))")
            }
        #if !STORE
        // The same for a plugin that needs a token.
        case "pluginToken":
            post("api/plugins", ["step": "token", "id": body["id"] as? String ?? "", "token": NSPasteboard.general.string(forType: .string) ?? ""]) { ok, message, _ in
                self.js("tro.pluginToken(\(self.quoted(ok ? "" : message) ?? "''"), \(ok))")
            }
        #endif
        // Whom you are about to meet and how much there is for them; with privacy on, only how much.
        case "meeting":
            send(MeetingNotice.content(body, privacy: privacy))
        // Only while GitHub is on, or the line for who is back, it matters whether someone is here.
        case "presence": body["on"] as? Bool ?? false ? presence.start() : presence.stop()
        case "status": setStatus(body["text"] as? String ?? "")
        #if !STORE
        case "huddles": huddles(on: body["on"] as? Bool, ask: body["ask"] as? Bool ?? false)
        #endif
        case "hotkeys": sendHotKeys()
        case "vault":
            if let name = vault?.lastPathComponent, let json = quoted(name) { js("tro.vault(\(json))") }
        case "chooseVault": chooseVault()
        case "command": command(body["name"] as? String ?? "")
        case "licences": openLicences()
        case "collapseDelay": js("tro.collapseDelay(\(collapseDelay))")
        case "setCollapseDelay":
            if let seconds = body["seconds"] as? Double, Shrink.valid(seconds) { collapseDelay = seconds }
            js("tro.collapseDelay(\(collapseDelay))")
        // While the settings record a shortcut, the app lets go of its own, so pressing one reaches the page.
        case "recordHotkey":
            if body["on"] as? Bool == true { unregisterHotKeys() } else { registerHotKeys() }
        // A new shortcut, or none for the default.
        case "setHotkey":
            guard let name = body["name"] as? String,
                  let h = Controller.hotKeySpecs.first(where: { $0.name == name }) else { break }
            if let spec = body["spec"] as? String, Controller.parseHotKey(spec) != nil {
                UserDefaults.standard.set(spec, forKey: h.key)
            } else {
                UserDefaults.standard.removeObject(forKey: h.key)
            }
            registerHotKeys()
            sendHotKeys()
        default: break
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, !["http", "about", "file"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.loadPage() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        js("tro.setMode('\(mode)')")
        tellVoiceOver()
    }

    // With VoiceOver on, the page closes no question by itself: it may still be reading it out.
    func tellVoiceOver() { js("tro.voiceOver(\(NSWorkspace.shared.isVoiceOverEnabled))") }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }

    // MARK: Global hot keys (Carbon; they need no accessibility permission)

    func installHotKeyHandler() {
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, ctx in
            guard let ctx, let event else { return noErr }
            var key = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                              nil, MemoryLayout<EventHotKeyID>.size, nil, &key)
            let me = Unmanaged<Controller>.fromOpaque(ctx).takeUnretainedValue()
            DispatchQueue.main.async {
                switch key.id {
                case Controller.privacyHotKeyID: me.togglePrivacy()
                case Controller.captureHotKeyID: me.capture()
                case Controller.mailHotKeyID: me.captureFromApp()
                default: me.toggle()
                }
            }
            return noErr
        }, 1, &type, Unmanaged.passUnretained(self).toOpaque(), nil)
    }

    // Each shortcut's defaults key holds one or more comma-separated keys, e.g. "ctrl+opt+t, cmd+opt+t".
    func registerHotKeys() {
        unregisterHotKeys()
        for h in Controller.hotKeySpecs {
            var taken = false
            for spec in hotKeyValue(h).split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces) }) {
                guard let (code, mods) = Controller.parseHotKey(spec) else { NSLog("Trotzdem: bad hotkey \(spec)"); continue }
                var ref: EventHotKeyRef?
                let id = EventHotKeyID(signature: OSType(0x5452_4F31), id: h.id)
                let status = RegisterEventHotKey(code, mods, id, GetApplicationEventTarget(), 0, &ref)
                if status == noErr { hotKeys.append(ref) } else { taken = true; NSLog("Trotzdem: hotkey \(spec) is taken (\(status))") }
            }
            hotKeyTaken[h.name] = taken
        }
    }

    func unregisterHotKeys() {
        for ref in hotKeys { if let ref { UnregisterEventHotKey(ref) } }
        hotKeys = []
    }

    func hotKeyValue(_ h: (name: String, key: String, fallback: String, id: UInt32)) -> String {
        UserDefaults.standard.string(forKey: h.key) ?? h.fallback
    }

    // For the settings: { name: { spec, default, taken } }.
    func sendHotKeys() {
        var info: [String: Any] = [:]
        for h in Controller.hotKeySpecs {
            info[h.name] = ["spec": hotKeyValue(h), "default": h.fallback, "taken": hotKeyTaken[h.name] ?? false]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: info), let json = String(data: data, encoding: .utf8) else { return }
        js("tro.hotkeys(\(json))")
    }

    static func parseHotKey(_ spec: String) -> (UInt32, UInt32)? {
        let keys: [String: Int] = [
            "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D, "e": kVK_ANSI_E, "f": kVK_ANSI_F,
            "g": kVK_ANSI_G, "h": kVK_ANSI_H, "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L,
            "m": kVK_ANSI_M, "n": kVK_ANSI_N, "o": kVK_ANSI_O, "p": kVK_ANSI_P, "q": kVK_ANSI_Q, "r": kVK_ANSI_R,
            "s": kVK_ANSI_S, "t": kVK_ANSI_T, "u": kVK_ANSI_U, "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X,
            "y": kVK_ANSI_Y, "z": kVK_ANSI_Z, "space": kVK_Space, "return": kVK_Return, ".": kVK_ANSI_Period, ",": kVK_ANSI_Comma,
            "[": kVK_ANSI_LeftBracket, "]": kVK_ANSI_RightBracket, "/": kVK_ANSI_Slash, ";": kVK_ANSI_Semicolon,
            "'": kVK_ANSI_Quote, "-": kVK_ANSI_Minus, "=": kVK_ANSI_Equal, "`": kVK_ANSI_Grave, "\\": kVK_ANSI_Backslash,
            "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3, "4": kVK_ANSI_4,
            "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7, "8": kVK_ANSI_8, "9": kVK_ANSI_9,
        ]
        let mods: [String: Int] = ["cmd": cmdKey, "opt": optionKey, "alt": optionKey, "ctrl": controlKey, "shift": shiftKey]
        var code: Int?
        var flags = 0
        for part in spec.lowercased().split(separator: "+").map(String.init) {
            if let m = mods[part] { flags |= m } else if let k = keys[part] { code = k } else { return nil }
        }
        guard let code else { return nil }
        return (UInt32(code), UInt32(flags))
    }
}

let app = NSApplication.shared
let controller = Controller()
app.delegate = controller
app.setActivationPolicy(.regular)
app.run()
