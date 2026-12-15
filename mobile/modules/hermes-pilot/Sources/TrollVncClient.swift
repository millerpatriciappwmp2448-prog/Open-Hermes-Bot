import CommonCrypto
import CoreGraphics
import Darwin
import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

enum TrollVncError: LocalizedError {
  case invalidEndpoint(String)
  case connectFailed(String)
  case socketClosed
  case protocolError(String)
  case authFailed(String)
  case frameFailed(String)

  var errorDescription: String? {
    switch self {
    case .invalidEndpoint(let msg): return msg
    case .connectFailed(let msg): return msg
    case .socketClosed: return "TrollVNC connection closed."
    case .protocolError(let msg): return msg
    case .authFailed(let msg): return msg
    case .frameFailed(let msg): return msg
    }
  }
}

struct VncServerConfig {
  let host: String
  let port: Int
  let password: String
  let timeoutMs: Int

  init(from dict: [String: Any]) {
    let rawHost = (dict["vncHost"] as? String ?? dict["host"] as? String ?? "127.0.0.1")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    self.host = rawHost.isEmpty ? "127.0.0.1" : rawHost
    let rawPort = (dict["vncPort"] as? NSNumber)?.intValue ?? (dict["port"] as? NSNumber)?.intValue ?? 5901
    self.port = max(1, min(65535, rawPort))
    self.password = dict["vncPassword"] as? String ?? dict["password"] as? String ?? ""
    let rawTimeout = (dict["timeoutMs"] as? NSNumber)?.intValue ?? 3500
    self.timeoutMs = max(800, min(15000, rawTimeout))
  }
}

final class TrollVncClient {
  static let shared = TrollVncClient()

  private let queue = DispatchQueue(label: "com.hermesbot.pilot.vnc", qos: .userInitiated)

  private init() {}

  func probe(config: VncServerConfig) -> [String: Any] {
    queue.sync {
      let started = Date()
      do {
        let session = try VncSession.connect(config: config)
        session.close()
        let latencyMs = Int(Date().timeIntervalSince(started) * 1000)
        return [
          "ok": true,
          "width": session.fbWidth,
          "height": session.fbHeight,
          "serverName": session.desktopName,
          "latencyMs": latencyMs,
        ]
      } catch {
        let latencyMs = Int(Date().timeIntervalSince(started) * 1000)
        return [
          "ok": false,
          "latencyMs": latencyMs,
          "error": error.localizedDescription,
        ]
      }
    }
  }

  func captureFrame(config: VncServerConfig, maxLongEdge: Int, quality: Double) throws -> [String: Any] {
    try queue.sync {
      let started = Date()
      let session = try VncSession.connect(config: config)
      defer { session.close() }
      let frame = try session.captureFrame(maxLongEdge: maxLongEdge, quality: quality)
      let latencyMs = Int(Date().timeIntervalSince(started) * 1000)
      var result = frame
      result["latencyMs"] = latencyMs
      result["serverName"] = session.desktopName
      result["engine"] = "trollvnc"
      return result
    }
  }

  func executeAction(config: VncServerConfig, action: [String: Any]) throws -> String {
    try queue.sync {
      let session = try VncSession.connect(config: config)
      defer { session.close() }
      return try session.executeAction(action)
    }
  }
}

private final class VncSession {
  private var fd: Int32
  private(set) var fbWidth: Int
  private(set) var fbHeight: Int
  private(set) var desktopName: String

  private init(fd: Int32, fbWidth: Int, fbHeight: Int, desktopName: String) {
    self.fd = fd
    self.fbWidth = fbWidth
    self.fbHeight = fbHeight
    self.desktopName = desktopName
  }

  deinit {
    close()
  }

  func close() {
    if fd >= 0 {
      Darwin.close(fd)
      fd = -1
    }
  }

  static func connect(config: VncServerConfig) throws -> VncSession {
    let cleanHost = config.host.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanHost.isEmpty else {
      throw TrollVncError.invalidEndpoint("Empty TrollVNC host.")
    }

    var hints = addrinfo(
      ai_flags: 0,
      ai_family: AF_UNSPEC,
      ai_socktype: SOCK_STREAM,
      ai_protocol: IPPROTO_TCP,
      ai_addrlen: 0,
      ai_canonname: nil,
      ai_addr: nil,
      ai_next: nil
    )
    var infoList: UnsafeMutablePointer<addrinfo>?
    let portStr = String(config.port)
    let gaiStatus = getaddrinfo(cleanHost, portStr, &hints, &infoList)
    guard gaiStatus == 0, let firstInfo = infoList else {
      let reason = String(cString: gai_strerror(gaiStatus))
      throw TrollVncError.connectFailed("Cannot resolve \(cleanHost):\(config.port) (\(reason))")
    }
    defer { freeaddrinfo(infoList) }

    var connectedFd: Int32 = -1
    var lastErrno: Int32 = ECONNREFUSED
    var cursor: UnsafeMutablePointer<addrinfo>? = firstInfo
    while let entry = cursor {
      let sock = Darwin.socket(entry.pointee.ai_family, entry.pointee.ai_socktype, entry.pointee.ai_protocol)
      if sock < 0 {
        lastErrno = errno
        cursor = entry.pointee.ai_next
        continue
      }

      var one: Int32 = 1
      setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
      setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &one, socklen_t(MemoryLayout<Int32>.size))

      let flags = fcntl(sock, F_GETFL, 0)
      _ = fcntl(sock, F_SETFL, flags | O_NONBLOCK)

      let connRes = Darwin.connect(sock, entry.pointee.ai_addr, entry.pointee.ai_addrlen)
      if connRes == 0 {
        _ = fcntl(sock, F_SETFL, flags)
        connectedFd = sock
        break
      }
      if errno == EINPROGRESS {
        var pfd = pollfd(fd: sock, events: Int16(POLLOUT), revents: 0)
        let pollRes = Darwin.poll(&pfd, 1, Int32(config.timeoutMs))
        if pollRes > 0 {
          var sockErr: Int32 = 0
          var sockErrLen = socklen_t(MemoryLayout<Int32>.size)
          if getsockopt(sock, SOL_SOCKET, SO_ERROR, &sockErr, &sockErrLen) == 0, sockErr == 0 {
            _ = fcntl(sock, F_SETFL, flags)
            connectedFd = sock
            break
          } else {
            lastErrno = sockErr != 0 ? sockErr : ECONNREFUSED
          }
        } else if pollRes == 0 {
          lastErrno = ETIMEDOUT
        } else {
          lastErrno = errno
        }
      } else {
        lastErrno = errno
      }

      Darwin.close(sock)
      cursor = entry.pointee.ai_next
    }

    guard connectedFd >= 0 else {
      let msg = String(cString: strerror(lastErrno))
      throw TrollVncError.connectFailed("TrollVNC unavailable on \(cleanHost):\(config.port) (\(msg))")
    }

    var timeoutVal = timeval(tv_sec: config.timeoutMs / 1000, tv_usec: Int32((config.timeoutMs % 1000) * 1000))
    setsockopt(connectedFd, SOL_SOCKET, SO_RCVTIMEO, &timeoutVal, socklen_t(MemoryLayout<timeval>.size))
    setsockopt(connectedFd, SOL_SOCKET, SO_SNDTIMEO, &timeoutVal, socklen_t(MemoryLayout<timeval>.size))

    let session = VncSession(fd: connectedFd, fbWidth: 0, fbHeight: 0, desktopName: "")
    do {
      try session.performHandshake(password: config.password)
      return session
    } catch {
      session.close()
      throw error
    }
  }

  private func readExact(_ count: Int) throws -> [UInt8] {
    if count <= 0 { return [] }
    var buf = [UInt8](repeating: 0, count: count)
    var offset = 0
    while offset < count {
      let n = buf.withUnsafeMutableBytes { raw -> Int in
        guard let base = raw.baseAddress else { return -1 }
        return Darwin.recv(fd, base.advanced(by: offset), count - offset, 0)
      }
      if n > 0 {
        offset += n
      } else if n == 0 {
        throw TrollVncError.socketClosed
      } else {
        if errno == EINTR { continue }
        let msg = String(cString: strerror(errno))
        throw TrollVncError.protocolError("VNC read failed: \(msg)")
      }
    }
    return buf
  }

  private func sendAll(_ bytes: [UInt8]) throws {
    if bytes.isEmpty { return }
    var offset = 0
    while offset < bytes.count {
      let n = bytes.withUnsafeBytes { raw -> Int in
        guard let base = raw.baseAddress else { return -1 }
        return Darwin.send(fd, base.advanced(by: offset), bytes.count - offset, 0)
      }
      if n > 0 {
        offset += n
      } else if n == 0 {
        throw TrollVncError.socketClosed
      } else {
        if errno == EINTR { continue }
        let msg = String(cString: strerror(errno))
        throw TrollVncError.protocolError("VNC write failed: \(msg)")
      }
    }
  }

  private func readUInt8() throws -> UInt8 {
    return try readExact(1)[0]
  }

  private func readUInt16BE() throws -> UInt16 {
    let b = try readExact(2)
    return (UInt16(b[0]) << 8) | UInt16(b[1])
  }

  private func readUInt32BE() throws -> UInt32 {
    let b = try readExact(4)
    return (UInt32(b[0]) << 24) | (UInt32(b[1]) << 16) | (UInt32(b[2]) << 8) | UInt32(b[3])
  }

  private func readInt32BE() throws -> Int32 {
    return Int32(bitPattern: try readUInt32BE())
  }

  private func readReasonString() -> String {
    guard let len = try? readUInt32BE(), len > 0, len <= 4096,
          let bytes = try? readExact(Int(len)) else {
      return ""
    }
    return String(bytes: bytes, encoding: .utf8) ?? ""
  }

  private func performHandshake(password: String) throws {
    let bannerBytes = try readExact(12)
    let banner = String(bytes: bannerBytes, encoding: .ascii) ?? ""
    guard banner.hasPrefix("RFB "), banner.count == 12 else {
      throw TrollVncError.protocolError("Invalid RFB banner: \(banner)")
    }
    let parts = banner.dropFirst(4).trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ".")
    let major = Int(parts.first ?? "3") ?? 3
    let minor = Int(parts.dropFirst().first ?? "8") ?? 8

    let useRfb38 = major > 3 || (major == 3 && minor >= 8)
    let reply = useRfb38 ? Array("RFB 003.008\n".utf8) : (minor == 7 ? Array("RFB 003.007\n".utf8) : Array("RFB 003.003\n".utf8))
    try sendAll(reply)

    if major == 3 && minor < 7 {
      let secType = try readUInt32BE()
      if secType == 0 {
        let reason = readReasonString()
        throw TrollVncError.authFailed(reason.isEmpty ? "VNC connection rejected." : reason)
      } else if secType == 2 {
        try performVncDesAuth(password: password)
        try verifySecurityResult()
      } else if secType != 1 {
        throw TrollVncError.authFailed("Unsupported VNC security type \(secType).")
      }
    } else {
      let count = Int(try readUInt8())
      if count == 0 {
        let reason = readReasonString()
        throw TrollVncError.authFailed(reason.isEmpty ? "VNC server offered no security types." : reason)
      }
      let types = try readExact(count)
      if types.contains(1) {
        try sendAll([1])
        if useRfb38 {
          try verifySecurityResult()
        }
      } else if types.contains(2) {
        try sendAll([2])
        try performVncDesAuth(password: password)
        try verifySecurityResult()
      } else {
        throw TrollVncError.authFailed("Server requires unsupported VNC security type (\(types)).")
      }
    }

    // ClientInit: shared = 1 so existing viewers aren't kicked.
    try sendAll([1])

    // ServerInit: width(2), height(2), pixelFormat(16), nameLen(4), name(n)
    fbWidth = Int(try readUInt16BE())
    fbHeight = Int(try readUInt16BE())
    _ = try readExact(16)
    let nameLen = Int(min(4096, try readUInt32BE()))
    let nameBytes = nameLen > 0 ? try readExact(nameLen) : []
    desktopName = String(bytes: nameBytes, encoding: .utf8) ?? "TrollVNC"

    guard fbWidth > 0, fbHeight > 0 else {
      throw TrollVncError.protocolError("Invalid TrollVNC framebuffer size \(fbWidth)x\(fbHeight).")
    }

    // SetPixelFormat -> canonical 32-bit little-endian BGRA
    let setPixelFormat: [UInt8] = [
      0, 0, 0, 0,          // message-type = 0, padding(3)
      32,                  // bits-per-pixel = 32
      24,                  // depth = 24
      0,                   // big-endian-flag = 0 (little-endian)
      1,                   // true-colour-flag = 1
      0, 255,              // red-max = 255
      0, 255,              // green-max = 255
      0, 255,              // blue-max = 255
      16,                  // red-shift = 16
      8,                   // green-shift = 8
      0,                   // blue-shift = 0
      0, 0, 0,             // padding(3)
    ]
    try sendAll(setPixelFormat)

    // SetEncodings: Raw(0), CopyRect(1), DesktopSize(-223)
    var setEnc: [UInt8] = [2, 0, 0, 3]
    setEnc.append(contentsOf: Self.beInt32(0))
    setEnc.append(contentsOf: Self.beInt32(1))
    setEnc.append(contentsOf: Self.beInt32(-223))
    try sendAll(setEnc)
  }

  private func verifySecurityResult() throws {
    let res = try readUInt32BE()
    if res != 0 {
      let reason = readReasonString()
      throw TrollVncError.authFailed(reason.isEmpty ? "VNC authentication failed (incorrect password)." : reason)
    }
  }

  private func performVncDesAuth(password: String) throws {
    let challenge = try readExact(16)
    if password.isEmpty {
      throw TrollVncError.authFailed("TrollVNC requires a password; configure it in Phone Pilot settings.")
    }
    let pwBytes = Array(password.utf8)
    var key = [UInt8](repeating: 0, count: 8)
    for i in 0..<min(8, pwBytes.count) {
      key[i] = Self.reverseBits(pwBytes[i])
    }
    var out = [UInt8](repeating: 0, count: 16)
    var moved: size_t = 0
    let status = CCCrypt(
      CCOperation(kCCEncrypt),
      CCAlgorithm(kCCAlgorithmDES),
      CCOptions(kCCOptionECBMode),
      key,
      key.count,
      nil,
      challenge,
      challenge.count,
      &out,
      out.count,
      &moved
    )
    guard status == kCCSuccess, moved == 16 else {
      throw TrollVncError.authFailed("VNC DES encryption failed (\(status)).")
    }
    try sendAll(out)
  }

  func captureFrame(maxLongEdge: Int, quality: Double) throws -> [String: Any] {
    var pixelBuffer = [UInt8](repeating: 0, count: fbWidth * fbHeight * 4)
    var gotPixels = false
    var attempts = 0

    while !gotPixels && attempts < 3 {
      attempts += 1
      try sendFramebufferUpdateRequest(incremental: false, x: 0, y: 0, width: fbWidth, height: fbHeight)

      var resizeRequested = false
      while !gotPixels && !resizeRequested {
        let msgType = try readUInt8()
        switch msgType {
        case 0: // FramebufferUpdate
          _ = try readUInt8()
          let rectCount = Int(try readUInt16BE())
          for _ in 0..<rectCount {
            let rx = Int(try readUInt16BE())
            let ry = Int(try readUInt16BE())
            let rw = Int(try readUInt16BE())
            let rh = Int(try readUInt16BE())
            let encoding = try readInt32BE()

            if encoding == -223 { // DesktopSize pseudo-encoding
              if rw > 0, rh > 0 {
                fbWidth = rw
                fbHeight = rh
                pixelBuffer = [UInt8](repeating: 0, count: fbWidth * fbHeight * 4)
                resizeRequested = true
              }
              continue
            }

            if encoding == 0 { // Raw
              let byteLen = rw * rh * 4
              let rectBytes = try readExact(byteLen)
              Self.blitRect(
                src: rectBytes,
                srcWidth: rw,
                srcHeight: rh,
                dst: &pixelBuffer,
                dstWidth: fbWidth,
                dstHeight: fbHeight,
                dstX: rx,
                dstY: ry
              )
              if rw > 0 && rh > 0 { gotPixels = true }
            } else if encoding == 1 { // CopyRect
              let sx = Int(try readUInt16BE())
              let sy = Int(try readUInt16BE())
              Self.copyRect(
                buf: &pixelBuffer,
                bufWidth: fbWidth,
                bufHeight: fbHeight,
                srcX: sx,
                srcY: sy,
                dstX: rx,
                dstY: ry,
                width: rw,
                height: rh
              )
              if rw > 0 && rh > 0 { gotPixels = true }
            } else {
              throw TrollVncError.frameFailed("Unsupported VNC encoding \(encoding).")
            }
          }
        case 1: // SetColourMapEntries
          _ = try readUInt8()
          _ = try readUInt16BE()
          let count = Int(try readUInt16BE())
          _ = try readExact(count * 6)
        case 2: // Bell
          break
        case 3: // ServerCutText
          _ = try readExact(3)
          let len = Int(min(65536, try readUInt32BE()))
          _ = try readExact(len)
        default:
          throw TrollVncError.frameFailed("Unexpected RFB server message \(msgType).")
        }
      }
    }

    guard gotPixels else {
      throw TrollVncError.frameFailed("TrollVNC returned no screen rectangles.")
    }

    let encoded = try Self.encodeBgraJpeg(
      pixels: pixelBuffer,
      width: fbWidth,
      height: fbHeight,
      maxLongEdge: maxLongEdge,
      quality: quality
    )
    return [
      "ok": true,
      "width": fbWidth,
      "height": fbHeight,
      "imageWidth": encoded.imageWidth,
      "imageHeight": encoded.imageHeight,
      "jpegBase64": encoded.base64,
    ]
  }

  func executeAction(_ action: [String: Any]) throws -> String {
    let type = (action["type"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    switch type {
    case "tap":
      let pt = pointFromNormalized(x: numberValue(action["x"], fallback: 500), y: numberValue(action["y"], fallback: 500))
      try sendPointer(mask: 1, x: pt.x, y: pt.y)
      Thread.sleep(forTimeInterval: 0.055)
      try sendPointer(mask: 0, x: pt.x, y: pt.y)
      return "tapped (\(pt.x), \(pt.y))"

    case "double_tap":
      let pt = pointFromNormalized(x: numberValue(action["x"], fallback: 500), y: numberValue(action["y"], fallback: 500))
      try sendPointer(mask: 1, x: pt.x, y: pt.y)
      Thread.sleep(forTimeInterval: 0.045)
      try sendPointer(mask: 0, x: pt.x, y: pt.y)
      Thread.sleep(forTimeInterval: 0.085)
      try sendPointer(mask: 1, x: pt.x, y: pt.y)
      Thread.sleep(forTimeInterval: 0.045)
      try sendPointer(mask: 0, x: pt.x, y: pt.y)
      return "double-tapped (\(pt.x), \(pt.y))"

    case "long_press":
      let pt = pointFromNormalized(x: numberValue(action["x"], fallback: 500), y: numberValue(action["y"], fallback: 500))
      let dur = max(0.3, min(3.0, numberValue(action["durationMs"], fallback: 750) / 1000.0))
      try sendPointer(mask: 1, x: pt.x, y: pt.y)
      Thread.sleep(forTimeInterval: dur)
      try sendPointer(mask: 0, x: pt.x, y: pt.y)
      return "long-pressed (\(pt.x), \(pt.y))"

    case "swipe":
      let start = pointFromNormalized(x: numberValue(action["x1"], fallback: 500), y: numberValue(action["y1"], fallback: 720))
      let end = pointFromNormalized(x: numberValue(action["x2"], fallback: 500), y: numberValue(action["y2"], fallback: 280))
      let durMs = max(160.0, min(2000.0, numberValue(action["durationMs"], fallback: 360)))
      let steps = 16
      let stepPause = (durMs / 1000.0) / Double(steps)
      try sendPointer(mask: 1, x: start.x, y: start.y)
      for i in 1...steps {
        let t = Double(i) / Double(steps)
        let eased = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
        let curX = UInt16(max(0, min(fbWidth - 1, Int(round(Double(start.x) + Double(Int(end.x) - Int(start.x)) * eased)))))
        let curY = UInt16(max(0, min(fbHeight - 1, Int(round(Double(start.y) + Double(Int(end.y) - Int(start.y)) * eased)))))
        Thread.sleep(forTimeInterval: stepPause)
        try sendPointer(mask: 1, x: curX, y: curY)
      }
      Thread.sleep(forTimeInterval: 0.04)
      try sendPointer(mask: 0, x: end.x, y: end.y)
      return "swiped (\(start.x),\(start.y))->(\(end.x),\(end.y))"

    case "type_text":
      let text = action["text"] as? String ?? ""
      let submit = (action["submit"] as? Bool) ?? false
      if Thread.isMainThread {
        UIPasteboard.general.string = text
      } else {
        DispatchQueue.main.sync {
          UIPasteboard.general.string = text
        }
      }
      if !text.isEmpty {
        try sendClientCutText(text)
      }
      Thread.sleep(forTimeInterval: 0.08)
      // Meta_L (0xFFE7) + 'v' (0x0076) triggers UIPasteboard paste on iOS via TrollVNC
      try sendKey(keysym: 0xFFE7, down: true)
      Thread.sleep(forTimeInterval: 0.025)
      try sendKey(keysym: 0x0076, down: true)
      Thread.sleep(forTimeInterval: 0.03)
      try sendKey(keysym: 0x0076, down: false)
      try sendKey(keysym: 0xFFE7, down: false)
      if submit {
        Thread.sleep(forTimeInterval: 0.14)
        try sendKeyTap(keysym: 0xFF0D)
      }
      return "typed \(text.count) chars"

    case "press_key":
      let key = (action["key"] as? String ?? "home").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      return try executeKey(key)

    default:
      throw TrollVncError.protocolError("Unsupported TrollVNC action: \(type)")
    }
  }

  private func executeKey(_ key: String) throws -> String {
    let center = pointFromNormalized(x: 500, y: 500)
    switch key {
    case "home":
      // TrollVNC right-click maps to Home/Menu button.
      try sendPointer(mask: 4, x: center.x, y: center.y)
      Thread.sleep(forTimeInterval: 0.07)
      try sendPointer(mask: 0, x: center.x, y: center.y)
      return "pressed home"
    case "lock", "power":
      // TrollVNC middle-click maps to Lock/Power button.
      try sendPointer(mask: 2, x: center.x, y: center.y)
      Thread.sleep(forTimeInterval: 0.07)
      try sendPointer(mask: 0, x: center.x, y: center.y)
      return "pressed lock"
    case "app_switcher":
      let start = pointFromNormalized(x: 500, y: 985)
      let end = pointFromNormalized(x: 500, y: 620)
      try sendPointer(mask: 1, x: start.x, y: start.y)
      for i in 1...12 {
        let t = Double(i) / 12.0
        let cy = UInt16(round(Double(start.y) + Double(Int(end.y) - Int(start.y)) * t))
        Thread.sleep(forTimeInterval: 0.025)
        try sendPointer(mask: 1, x: start.x, y: cy)
      }
      Thread.sleep(forTimeInterval: 0.22)
      try sendPointer(mask: 0, x: end.x, y: end.y)
      return "opened app switcher"
    case "enter", "return":
      try sendKeyTap(keysym: 0xFF0D)
      return "pressed enter"
    case "backspace":
      try sendKeyTap(keysym: 0xFF08)
      return "pressed backspace"
    case "escape", "esc":
      try sendKeyTap(keysym: 0xFF1B)
      return "pressed escape"
    case "tab":
      try sendKeyTap(keysym: 0xFF09)
      return "pressed tab"
    case "up":
      try sendKeyTap(keysym: 0xFF52)
      return "pressed up"
    case "down":
      try sendKeyTap(keysym: 0xFF54)
      return "pressed down"
    case "left":
      try sendKeyTap(keysym: 0xFF51)
      return "pressed left"
    case "right":
      try sendKeyTap(keysym: 0xFF53)
      return "pressed right"
    case "select_all":
      try sendCommandCombo(keysym: 0x0061)
      return "pressed select_all"
    case "copy":
      try sendCommandCombo(keysym: 0x0063)
      return "pressed copy"
    case "paste":
      try sendCommandCombo(keysym: 0x0076)
      return "pressed paste"
    default:
      throw TrollVncError.protocolError("Unknown key: \(key)")
    }
  }

  private func sendFramebufferUpdateRequest(incremental: Bool, x: Int, y: Int, width: Int, height: Int) throws {
    var msg: [UInt8] = [3, incremental ? 1 : 0]
    msg.append(contentsOf: Self.beUInt16(UInt16(max(0, x))))
    msg.append(contentsOf: Self.beUInt16(UInt16(max(0, y))))
    msg.append(contentsOf: Self.beUInt16(UInt16(max(1, width))))
    msg.append(contentsOf: Self.beUInt16(UInt16(max(1, height))))
    try sendAll(msg)
  }

  private func sendPointer(mask: UInt8, x: UInt16, y: UInt16) throws {
    var msg: [UInt8] = [5, mask]
    msg.append(contentsOf: Self.beUInt16(x))
    msg.append(contentsOf: Self.beUInt16(y))
    try sendAll(msg)
  }

  private func sendKey(keysym: UInt32, down: Bool) throws {
    var msg: [UInt8] = [4, down ? 1 : 0, 0, 0]
    msg.append(contentsOf: Self.beUInt32(keysym))
    try sendAll(msg)
  }

  private func sendKeyTap(keysym: UInt32) throws {
    try sendKey(keysym: keysym, down: true)
    Thread.sleep(forTimeInterval: 0.03)
    try sendKey(keysym: keysym, down: false)
  }

  private func sendCommandCombo(keysym: UInt32) throws {
    try sendKey(keysym: 0xFFE7, down: true)
    Thread.sleep(forTimeInterval: 0.02)
    try sendKey(keysym: keysym, down: true)
    Thread.sleep(forTimeInterval: 0.03)
    try sendKey(keysym: keysym, down: false)
    try sendKey(keysym: 0xFFE7, down: false)
  }

  private func sendClientCutText(_ text: String) throws {
    let latin1 = text.data(using: .isoLatin1) ?? Data()
    guard !latin1.isEmpty else { return }
    var msg: [UInt8] = [6, 0, 0, 0]
    msg.append(contentsOf: Self.beUInt32(UInt32(latin1.count)))
    msg.append(contentsOf: latin1)
    try sendAll(msg)
  }

  private func pointFromNormalized(x: Double, y: Double) -> (x: UInt16, y: UInt16) {
    let nx = max(0.0, min(1000.0, x))
    let ny = max(0.0, min(1000.0, y))
    let px = UInt16(max(0, min(fbWidth - 1, Int(round((nx / 1000.0) * Double(max(1, fbWidth - 1)))))))
    let py = UInt16(max(0, min(fbHeight - 1, Int(round((ny / 1000.0) * Double(max(1, fbHeight - 1)))))))
    return (px, py)
  }

  private func numberValue(_ raw: Any?, fallback: Double) -> Double {
    if let n = raw as? NSNumber { return n.doubleValue }
    if let s = raw as? String, let d = Double(s) { return d }
    return fallback
  }

  private static func reverseBits(_ b: UInt8) -> UInt8 {
    var v = b
    var r: UInt8 = 0
    for _ in 0..<8 {
      r = (r << 1) | (v & 1)
      v >>= 1
    }
    return r
  }

  private static func beUInt16(_ v: UInt16) -> [UInt8] {
    [UInt8((v >> 8) & 0xFF), UInt8(v & 0xFF)]
  }

  private static func beUInt32(_ v: UInt32) -> [UInt8] {
    [UInt8((v >> 24) & 0xFF), UInt8((v >> 16) & 0xFF), UInt8((v >> 8) & 0xFF), UInt8(v & 0xFF)]
  }

  private static func beInt32(_ v: Int32) -> [UInt8] {
    beUInt32(UInt32(bitPattern: v))
  }

  private static func blitRect(
    src: [UInt8],
    srcWidth: Int,
    srcHeight: Int,
    dst: inout [UInt8],
    dstWidth: Int,
    dstHeight: Int,
    dstX: Int,
    dstY: Int
  ) {
    if srcWidth <= 0 || srcHeight <= 0 { return }
    let copyW = min(srcWidth, max(0, dstWidth - dstX))
    let copyH = min(srcHeight, max(0, dstHeight - dstY))
    if copyW <= 0 || copyH <= 0 { return }
    for row in 0..<copyH {
      let srcStart = row * srcWidth * 4
      let dstStart = ((dstY + row) * dstWidth + dstX) * 4
      let rowBytes = copyW * 4
      if srcStart + rowBytes <= src.count && dstStart + rowBytes <= dst.count {
        dst[dstStart..<(dstStart + rowBytes)] = src[srcStart..<(srcStart + rowBytes)]
      }
    }
  }

  private static func copyRect(
    buf: inout [UInt8],
    bufWidth: Int,
    bufHeight: Int,
    srcX: Int,
    srcY: Int,
    dstX: Int,
    dstY: Int,
    width: Int,
    height: Int
  ) {
    if width <= 0 || height <= 0 { return }
    let copyW = min(width, min(max(0, bufWidth - srcX), max(0, bufWidth - dstX)))
    let copyH = min(height, min(max(0, bufHeight - srcY), max(0, bufHeight - dstY)))
    if copyW <= 0 || copyH <= 0 { return }
    let snapshot = buf
    for row in 0..<copyH {
      let sStart = ((srcY + row) * bufWidth + srcX) * 4
      let dStart = ((dstY + row) * bufWidth + dstX) * 4
      let rowBytes = copyW * 4
      if sStart + rowBytes <= snapshot.count && dStart + rowBytes <= buf.count {
        buf[dStart..<(dStart + rowBytes)] = snapshot[sStart..<(sStart + rowBytes)]
      }
    }
  }

  static func encodeBgraJpeg(
    pixels: [UInt8],
    width: Int,
    height: Int,
    maxLongEdge: Int,
    quality: Double
  ) throws -> (base64: String, imageWidth: Int, imageHeight: Int) {
    let clampedEdge = max(480, min(1440, maxLongEdge))
    let clampedQuality = max(0.4, min(0.92, quality))
    let bytesPerRow = width * 4
    guard let provider = CGDataProvider(data: Data(pixels) as CFData) else {
      throw TrollVncError.frameFailed("Failed to allocate pixel provider.")
    }
    let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    guard let cgImage = CGImage(
      width: width,
      height: height,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: bytesPerRow,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: bitmapInfo,
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    ) else {
      throw TrollVncError.frameFailed("Failed to construct screen CGImage.")
    }

    let longEdge = max(width, height)
    let scale = longEdge > clampedEdge ? Double(clampedEdge) / Double(longEdge) : 1.0
    let targetW = max(1, Int(round(Double(width) * scale)))
    let targetH = max(1, Int(round(Double(height) * scale)))

    let outputImage: CGImage
    if targetW != width || targetH != height,
       let ctx = CGContext(
         data: nil,
         width: targetW,
         height: targetH,
         bitsPerComponent: 8,
         bytesPerRow: targetW * 4,
         space: CGColorSpaceCreateDeviceRGB(),
         bitmapInfo: bitmapInfo.rawValue
       ) {
      ctx.interpolationQuality = .high
      ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
      outputImage = ctx.makeImage() ?? cgImage
    } else {
      outputImage = cgImage
    }

    let outData = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(outData, UTType.jpeg.identifier as CFString, 1, nil) else {
      throw TrollVncError.frameFailed("Failed to create JPEG encoder.")
    }
    let props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: clampedQuality]
    CGImageDestinationAddImage(dest, outputImage, props as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
      throw TrollVncError.frameFailed("JPEG encoding failed.")
    }

    return ((outData as Data).base64EncodedString(), outputImage.width, outputImage.height)
  }
}
