// notalexa-helper — minimal native companion for the notalexa Electron app.
//
// Responsibilities (and nothing else):
//   1. Push-to-talk key detection (Fn / Globe, a right-hand modifier, or a key combo),
//      including key-UP events, which Electron's globalShortcut cannot deliver.
//   2. Escape detection while an interaction is active.
//   3. Display + notch geometry (NSScreen.safeAreaInsets / auxiliaryTopLeft/RightArea).
//   4. Native trackpad haptics (NSHapticFeedbackManager).
//
// Protocol: newline-delimited JSON. Commands arrive on stdin, events leave on stdout.
// The helper never reports which keys the user types — only the configured trigger,
// Escape (while active) and an anonymous "chord" signal (another key was pressed while
// the trigger was held, e.g. Fn+Delete), so the app can abort instead of recording.
//
// The event tap is LISTEN-ONLY: it never modifies, injects or swallows events.
// It requires the "Input Monitoring" privacy permission (CGRequestListenEventAccess).

import AppKit
import CoreGraphics
import Foundation

// MARK: - Output

let outLock = NSLock()
func emit(_ obj: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(obj),
          let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
    outLock.lock()
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    outLock.unlock()
}

func log(_ message: String) {
    FileHandle.standardError.write("[notalexa-helper] \(message)\n".data(using: .utf8)!)
}

// MARK: - Trigger configuration

enum TriggerKind: String { case fn, modifier, combo }

struct Trigger {
    var kind: TriggerKind = .fn
    var keyCode: Int64 = 63
    var modifiers: CGEventFlags = []
}

// Device-dependent (left/right specific) modifier bits from IOLLEvent.h
let NX_DEVICERCMDKEYMASK: UInt64 = 0x0000_0010
let NX_DEVICERALTKEYMASK: UInt64 = 0x0000_0040
let NX_DEVICERCTLKEYMASK: UInt64 = 0x0000_2000
let NX_DEVICERSHIFTKEYMASK: UInt64 = 0x0000_0004

func rightModifierMask(forKeyCode code: Int64) -> UInt64? {
    switch code {
    case 54: return NX_DEVICERCMDKEYMASK     // right command
    case 61: return NX_DEVICERALTKEYMASK     // right option
    case 62: return NX_DEVICERCTLKEYMASK     // right control
    case 60: return NX_DEVICERSHIFTKEYMASK   // right shift
    default: return nil
    }
}

let kVK_Function: Int64 = 63
let kVK_Globe: Int64 = 179
let kVK_Escape: Int64 = 53
let relevantModifierMask: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]

// MARK: - Key monitor

final class KeyMonitor {
    var trigger = Trigger()
    var enabled = true
    var active = false            // app says an interaction is on screen → report Escape
    private var held = false
    private var chorded = false
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var permissionTimer: Timer?
    private var permissionWaitStarted: Date?

    var hasPermission: Bool { CGPreflightListenEventAccess() }

    func start() {
        if tap != nil { return }
        guard hasPermission else {
            emit(["type": "permission", "inputMonitoring": "denied"])
            return
        }
        let mask: CGEventMask =
            (1 << CGEventType.flagsChanged.rawValue) |
            (1 << CGEventType.keyDown.rawValue) |
            (1 << CGEventType.keyUp.rawValue)
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: mask,
            callback: { _, type, event, refcon in
                guard let refcon = refcon else { return Unmanaged.passUnretained(event) }
                let monitor = Unmanaged<KeyMonitor>.fromOpaque(refcon).takeUnretainedValue()
                monitor.handle(type: type, event: event)
                return Unmanaged.passUnretained(event)
            },
            userInfo: refcon
        ) else {
            emit(["type": "permission", "inputMonitoring": "denied"])
            return
        }
        self.tap = tap
        source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        stopPermissionPolling()
        emit(["type": "permission", "inputMonitoring": "granted"])
    }

    /// Ask macOS to show the Input Monitoring prompt, then wait (bounded) for the grant.
    func requestPermission() {
        if hasPermission { start(); return }
        _ = CGRequestListenEventAccess()
        startPermissionPolling()
    }

    private func startPermissionPolling() {
        stopPermissionPolling()
        permissionWaitStarted = Date()
        // Polling only happens while the user is actively granting permission, max 5 minutes.
        permissionTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if self.hasPermission {
                self.start()
            } else if let t0 = self.permissionWaitStarted, Date().timeIntervalSince(t0) > 300 {
                self.stopPermissionPolling()
            }
        }
    }

    private func stopPermissionPolling() {
        permissionTimer?.invalidate()
        permissionTimer = nil
    }

    private func setHeld(_ down: Bool) {
        if down == held { return }
        held = down
        if down {
            chorded = false
            // Attach where the user is working, so the island opens on that screen instantly.
            emit(["type": "key", "event": "pttDown", "focus": focusPoint()])
        } else {
            emit(["type": "key", "event": chorded ? "pttCancel" : "pttUp"])
            chorded = false
        }
    }

    func handle(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap = tap { CGEvent.tapEnable(tap: tap, enable: true) }
            return
        }
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        let flags = event.flags

        if type == .keyDown && keyCode == kVK_Escape && active {
            emit(["type": "key", "event": "escape"])
        }
        guard enabled else { return }

        switch trigger.kind {
        case .fn:
            if type == .flagsChanged && (keyCode == kVK_Function || keyCode == kVK_Globe) {
                setHeld(flags.contains(.maskSecondaryFn))
            } else if type == .keyDown && held && !chorded {
                // Fn+<key> (Fn+Delete, Fn+F1, Fn+arrows, Globe shortcuts…) is a normal
                // keyboard chord, not push-to-talk. Abort rather than record.
                chorded = true
                emit(["type": "key", "event": "chord"])
            }

        case .modifier:
            if type == .flagsChanged && keyCode == trigger.keyCode,
               let bit = rightModifierMask(forKeyCode: keyCode) {
                setHeld((flags.rawValue & bit) != 0)
            } else if type == .keyDown && held && !chorded {
                chorded = true
                emit(["type": "key", "event": "chord"])
            }

        case .combo:
            let mods = flags.intersection(relevantModifierMask)
            if type == .keyDown && keyCode == trigger.keyCode {
                let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
                if !isRepeat && mods == trigger.modifiers { setHeld(true) }
            } else if type == .keyUp && keyCode == trigger.keyCode {
                setHeld(false)
            } else if type == .flagsChanged && held && !mods.isSuperset(of: trigger.modifiers) {
                // Modifiers released before the key — treat as release.
                setHeld(false)
            }
        }
    }

    func configure(_ dict: [String: Any]) {
        let wasHeld = held
        if let kind = dict["kind"] as? String, let k = TriggerKind(rawValue: kind) { trigger.kind = k }
        if let code = dict["keyCode"] as? Int { trigger.keyCode = Int64(code) }
        var mods: CGEventFlags = []
        for m in (dict["modifiers"] as? [String]) ?? [] {
            switch m {
            case "cmd": mods.insert(.maskCommand)
            case "opt", "alt": mods.insert(.maskAlternate)
            case "ctrl": mods.insert(.maskControl)
            case "shift": mods.insert(.maskShift)
            default: break
            }
        }
        trigger.modifiers = mods
        if trigger.kind == .fn { trigger.keyCode = kVK_Function }
        if wasHeld { setHeld(false) }
    }
}

// MARK: - Screens / notch geometry

func screenInfo() -> [[String: Any]] {
    let screens = NSScreen.screens
    guard let primary = screens.first else { return [] }
    let primaryHeight = primary.frame.height

    func flip(_ r: NSRect) -> [String: Double] {
        // AppKit uses a bottom-left origin; Electron uses top-left. Convert.
        return [
            "x": Double(r.origin.x),
            "y": Double(primaryHeight - (r.origin.y + r.height)),
            "width": Double(r.width),
            "height": Double(r.height),
        ]
    }

    return screens.map { screen in
        let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
        var info: [String: Any] = [
            "id": Int(id),
            "name": screen.localizedName,
            "frame": flip(screen.frame),
            "visibleFrame": flip(screen.visibleFrame),
            "scale": Double(screen.backingScaleFactor),
            "builtin": CGDisplayIsBuiltin(id) != 0,
            "safeAreaTop": Double(screen.safeAreaInsets.top),
            // Menu bar thickness for this screen (frame top − visibleFrame top).
            "menuBarHeight": Double(screen.frame.maxY - screen.visibleFrame.maxY),
        ]
        if screen.safeAreaInsets.top > 0,
           let left = screen.auxiliaryTopLeftArea,
           let right = screen.auxiliaryTopRightArea {
            let notchX = left.maxX - screen.frame.minX
            let notchWidth = right.minX - left.maxX
            if notchWidth > 0 {
                info["notch"] = [
                    "x": Double(notchX),   // relative to the screen's left edge
                    "width": Double(notchWidth),
                    "height": Double(screen.safeAreaInsets.top),
                ]
            }
        }
        return info
    }
}

func emitScreens() { emit(["type": "screens", "screens": screenInfo()]) }

// MARK: - Active screen

/// Centre of the frontmost app's front window, in Electron's top-left coordinates.
/// Window *bounds* are readable without Screen Recording permission (only titles need it).
/// Falls back to the mouse position (desktop, menu-bar apps, full-screen video…).
func focusPoint() -> [String: Double] {
    if let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier,
       let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
        for w in list {   // front-to-back order
            guard (w[kCGWindowOwnerPID as String] as? Int32) == pid,
                  (w[kCGWindowLayer as String] as? Int) == 0,
                  let b = w[kCGWindowBounds as String] as? [String: Double],
                  let width = b["Width"], let height = b["Height"], width > 80, height > 80 else { continue }
            return ["x": (b["X"] ?? 0) + width / 2, "y": (b["Y"] ?? 0) + height / 2, "source": 1]
        }
    }
    let m = NSEvent.mouseLocation   // bottom-left origin → flip against the primary screen
    let primaryHeight = NSScreen.screens.first?.frame.height ?? 0
    return ["x": Double(m.x), "y": Double(primaryHeight - m.y), "source": 0]
}

// MARK: - Haptics

func performHaptic(_ name: String) {
    let pattern: NSHapticFeedbackManager.FeedbackPattern
    switch name {
    case "alignment": pattern = .alignment
    case "levelChange": pattern = .levelChange
    default: pattern = .generic
    }
    // Only produces feedback on Force Touch trackpads while a finger rests on them.
    // There is no API to query support, so this is fire-and-forget by design.
    NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
}

// MARK: - Command loop

let monitor = KeyMonitor()

func handleCommand(_ line: String) {
    guard let data = line.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let cmd = obj["cmd"] as? String else {
        emit(["type": "error", "message": "invalid command"])
        return
    }
    switch cmd {
    case "configure":
        if let enabled = obj["enabled"] as? Bool { monitor.enabled = enabled }
        if let trigger = obj["trigger"] as? [String: Any] { monitor.configure(trigger) }
        emit(["type": "configured"])
    case "start":
        monitor.start()
    case "requestInputMonitoring":
        monitor.requestPermission()
    case "permissionStatus":
        emit(["type": "permission", "inputMonitoring": monitor.hasPermission ? "granted" : "denied"])
    case "setActive":
        monitor.active = (obj["active"] as? Bool) ?? false
    case "screens":
        emitScreens()
    case "focus":
        emit(["type": "focus", "focus": focusPoint()])
    case "haptic":
        performHaptic((obj["pattern"] as? String) ?? "generic")
    case "ping":
        emit(["type": "pong"])
    case "quit":
        exit(0)
    default:
        emit(["type": "error", "message": "unknown command: \(cmd)"])
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)   // no Dock icon, no menu bar, never activates

NotificationCenter.default.addObserver(
    forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
) { _ in emitScreens() }

// Read stdin on a background thread; dispatch commands to the main thread.
Thread.detachNewThread {
    while let line = readLine(strippingNewline: true) {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { continue }
        DispatchQueue.main.async { handleCommand(trimmed) }
    }
    // Parent closed the pipe (app quit or crashed) → exit so we never linger.
    DispatchQueue.main.async { exit(0) }
}

if CommandLine.arguments.contains("--screens") {
    // Diagnostic mode: print geometry and exit.
    emitScreens()
    exit(0)
}

emit(["type": "ready", "version": 1, "inputMonitoring": monitor.hasPermission ? "granted" : "denied"])
emitScreens()
app.run()
