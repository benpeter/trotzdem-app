// Draws the app icon, the floater in miniature: a slate tile, a warm dot with the active task's
// line, and two quieter lines below. Usage: swift icon.swift <out.png> (1024 x 1024).
import AppKit

let size: CGFloat = 1024
let out = CommandLine.arguments[1]
let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { _ in
    let rgb = { (r: CGFloat, g: CGFloat, b: CGFloat) in NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: 1) }
    let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
    let path = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
    NSGradient(starting: rgb(55, 63, 75), ending: rgb(36, 42, 51))!.draw(in: path, angle: -90)

    rgb(235, 165, 107).setFill()
    NSBezierPath(ovalIn: NSRect(x: 236, y: 548, width: 96, height: 96)).fill()
    let bar = { (x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, color: NSColor) in
        color.setFill()
        NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: h / 2, yRadius: h / 2).fill()
    }
    bar(376, 560, 412, 72, rgb(246, 236, 218))
    bar(376, 440, 300, 40, rgb(246, 236, 218).withAlphaComponent(0.45))
    bar(376, 364, 236, 40, rgb(246, 236, 218).withAlphaComponent(0.3))
    return true
}
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
