import CoreGraphics
import CoreVideo
import Darwin
import Foundation
import IOSurface
import ObjectiveC.runtime
import QuartzCore
import UIKit

enum NativePilotError: LocalizedError {
  case unavailable(String)
  case captureDenied(String)
  case actionFailed(String)

  var errorDescription: String? {
    switch self {
    case .unavailable(let msg): return msg
    case .captureDenied(let msg): return msg
    case .actionFailed(let msg): return msg
    }
  }
}

final class NativeTouchCaptureEngine {
  static let shared = NativeTouchCaptureEngine()

  private typealias CARenderServerRenderDisplayFn = @convention(c) (UInt32, UnsafeRawPointer, UnsafeRawPointer, Int32, Int32) -> Void
  private typealias IOHIDEventSystemClientCreateFn = @convention(c) (UnsafeRawPointer?) -> UnsafeMutableRawPointer?
  private typealias IOHIDEventCreateDigitizerEventFn = @convention(c) (
    UnsafeRawPointer?, UInt64, UInt32, UInt32, UInt32, UInt32, UInt32,
    Double, Double, Double, Double, Double, UInt8, UInt8, UInt32
  ) -> UnsafeMutableRawPointer?
  private typealias IOHIDEventCreateDigitizerFingerEventFn = @convention(c) (
    UnsafeRawPointer?, UInt64, UInt32, UInt32, UInt32,
    Double, Double, Double, Double, Double, UInt8, UInt8, UInt32
  ) -> UnsafeMutableRawPointer?
  private typealias IOHIDEventCreateKeyboardEventFn = @convention(c) (
    UnsafeRawPointer?, UInt64, UInt32, UInt32, UInt8, UInt32
  ) -> UnsafeMutableRawPointer?
  private typealias IOHIDEventAppendEventFn = @convention(c) (UnsafeMutableRawPointer, UnsafeMutableRawPointer, UInt32) -> Void
  private typealias IOHIDEventSetSenderIDFn = @convention(c) (UnsafeMutableRawPointer, UInt64) -> Void
  private typealias IOHIDEventSystemClientDispatchEventFn = @convention(c) (UnsafeMutableRawPointer, UnsafeMutableRawPointer) -> Void

  private let queue = DispatchQueue(label: "com.hermesbot.pilot.native", qos: .userInitiated)
  private let lock = NSLock()

  private var quartzHandle: UnsafeMutableRawPointer?
  private var iokitHandle: UnsafeMutableRawPointer?
  private var renderDisplayFn: CARenderServerRenderDisplayFn?
  private var hidCreateClientFn: IOHIDEventSystemClientCreateFn?
  private var hidCreateDigitizerFn: IOHIDEventCreateDigitizerEventFn?
  private var hidCreateFingerFn: IOHIDEventCreateDigitizerFingerEventFn?
  private var hidCreateKeyboardFn: IOHIDEventCreateKeyboardEventFn?
  private var hidAppendEventFn: IOHIDEventAppendEventFn?
  private var hidSetSenderIDFn: IOHIDEventSetSenderIDFn?
  private var hidDispatchEventFn: IOHIDEventSystemClientDispatchEventFn?
  private var hidClient: UnsafeMutableRawPointer?
  private var loadedSymbols = false
  private var cachedScreenPixels: (width: Int, height: Int)?
  private var cachedOrientation: UIInterfaceOrientation = .portrait

  private let defaultSenderID: UInt64 = 0x8000000817319372

  private static let bundleUrlSchemes: [String: String] = [
    "com.tencent.xin": "weixin://",
    "com.taobao.taobao4iphone": "taobao://",
    "com.alipay.iphoneclient": "alipays://",
    "com.xingin.discover": "xhsdiscover://",
    "com.ss.iphone.ugc.Aweme": "snssdk1128://",
    "com.meituan.imeituan": "imeituan://",
    "com.360buy.jdmobile": "openapp.jdmobile://",
    "com.xunmeng.pinduoduo": "pinduoduo://",
    "tv.danmaku.bilianime": "bilibili://",
    "com.autonavi.minimap": "iosamap://",
    "com.baidu.map": "baidumap://",
    "com.zhihu.ios": "zhihu://",
    "com.sina.weibo": "sinaweibo://",
    "com.apple.Preferences": "App-prefs://",
    "com.apple.mobileslideshow": "photos-redirect://",
    "com.apple.mobilenotes": "mobilenotes://",
    "com.apple.mobilecal": "calshow://",
    "com.apple.Maps": "maps://",
    "com.apple.MobileSMS": "message://",
    "com.apple.shortcuts": "shortcuts://",
    "com.apple.mobilephone": "tel://",
    "com.google.ios.youtube": "youtube://",
    "com.hermesbot.mobile": "hermesbot://",
    "com.netflix.Netflix": "nflx://",
    "com.spotify.client": "spotify://",
    "com.apple.Music": "music://",
  ]

  private init() {}

  private func ensureSymbolsLoaded() {
    lock.lock()
    defer { lock.unlock() }
    if loadedSymbols { return }
    loadedSymbols = true

    quartzHandle = dlopen("/System/Library/Frameworks/QuartzCore.framework/QuartzCore", RTLD_LAZY)
    if let qh = quartzHandle, let ptr = dlsym(qh, "CARenderServerRenderDisplay") {
      renderDisplayFn = unsafeBitCast(ptr, to: CARenderServerRenderDisplayFn.self)
    }

    iokitHandle = dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", RTLD_LAZY)
    if let ik = iokitHandle {
      if let p = dlsym(ik, "IOHIDEventSystemClientCreate") {
        hidCreateClientFn = unsafeBitCast(p, to: IOHIDEventSystemClientCreateFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventCreateDigitizerEvent") {
        hidCreateDigitizerFn = unsafeBitCast(p, to: IOHIDEventCreateDigitizerEventFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventCreateDigitizerFingerEvent") {
        hidCreateFingerFn = unsafeBitCast(p, to: IOHIDEventCreateDigitizerFingerEventFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventCreateKeyboardEvent") {
        hidCreateKeyboardFn = unsafeBitCast(p, to: IOHIDEventCreateKeyboardEventFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventAppendEvent") {
        hidAppendEventFn = unsafeBitCast(p, to: IOHIDEventAppendEventFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventSetSenderID") {
        hidSetSenderIDFn = unsafeBitCast(p, to: IOHIDEventSetSenderIDFn.self)
      }
      if let p = dlsym(ik, "IOHIDEventSystemClientDispatchEvent") {
        hidDispatchEventFn = unsafeBitCast(p, to: IOHIDEventSystemClientDispatchEventFn.self)
      }
    }
  }

  private func ensureHidClient() -> UnsafeMutableRawPointer? {
    ensureSymbolsLoaded()
    lock.lock()
    defer { lock.unlock() }
    if let existing = hidClient { return existing }
    guard let createFn = hidCreateClientFn else { return nil }
    hidClient = createFn(nil)
    return hidClient
  }

  private func screenPixelDimensions() -> (width: Int, height: Int) {
    if Thread.isMainThread {
      let screen = UIScreen.main
      let nativeSize = screen.nativeBounds.size
      let scale = max(1.0, screen.scale)
      let w = max(1, Int(round(nativeSize.width > 0 ? nativeSize.width : screen.bounds.width * scale)))
      let h = max(1, Int(round(nativeSize.height > 0 ? nativeSize.height : screen.bounds.height * scale)))
      lock.lock()
      cachedScreenPixels = (w, h)
      lock.unlock()
      return (w, h)
    }
    lock.lock()
    if let cached = cachedScreenPixels {
      lock.unlock()
      return cached
    }
    lock.unlock()
    var resolved: (width: Int, height: Int)?
    let sem = DispatchSemaphore(value: 0)
    DispatchQueue.main.async { [weak self] in
      let screen = UIScreen.main
      let nativeSize = screen.nativeBounds.size
      let scale = max(1.0, screen.scale)
      let w = max(1, Int(round(nativeSize.width > 0 ? nativeSize.width : screen.bounds.width * scale)))
      let h = max(1, Int(round(nativeSize.height > 0 ? nativeSize.height : screen.bounds.height * scale)))
      resolved = (w, h)
      self?.lock.lock()
      self?.cachedScreenPixels = (w, h)
      self?.lock.unlock()
      sem.signal()
    }
    if sem.wait(timeout: .now() + 0.25) == .success, let resolved {
      return resolved
    }
    return (1179, 2556)
  }

  static func parseOrientationHint(_ raw: Any?) -> UIInterfaceOrientation? {
    guard let s = (raw as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !s.isEmpty else {
      return nil
    }
    switch s {
    case "portrait": return .portrait
    case "portraitupsidedown", "portrait_upside_down", "upsidedown": return .portraitUpsideDown
    case "landscapeleft", "landscape_left": return .landscapeLeft
    case "landscaperight", "landscape_right", "landscape": return .landscapeRight
    default: return nil
    }
  }

  static func orientationLabel(_ orientation: UIInterfaceOrientation) -> String {
    switch orientation {
    case .portraitUpsideDown: return "portraitUpsideDown"
    case .landscapeLeft: return "landscapeLeft"
    case .landscapeRight: return "landscapeRight"
    default: return "portrait"
    }
  }

  static func mapNormalizedTouchPoint(
    x: Double,
    y: Double,
    orientation: UIInterfaceOrientation
  ) -> (x: Double, y: Double) {
    let vx = max(0.0, min(1.0, x))
    let vy = max(0.0, min(1.0, y))
    switch orientation {
    case .portraitUpsideDown:
      return (1.0 - vx, 1.0 - vy)
    case .landscapeRight:
      return (1.0 - vy, vx)
    case .landscapeLeft:
      return (vy, 1.0 - vx)
    default:
      return (vx, vy)
    }
  }

  private func currentInterfaceOrientation() -> UIInterfaceOrientation {
    let readMain: @MainActor () -> UIInterfaceOrientation = {
      let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      let active = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
      return active?.interfaceOrientation ?? .portrait
    }
    if Thread.isMainThread {
      let resolved = MainActor.assumeIsolated { readMain() }
      lock.lock()
      cachedOrientation = resolved
      lock.unlock()
      return resolved
    }
    var resolved: UIInterfaceOrientation?
    let sem = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
      resolved = MainActor.assumeIsolated { readMain() }
      sem.signal()
    }
    if sem.wait(timeout: .now() + 0.2) == .success, let resolved {
      lock.lock()
      cachedOrientation = resolved
      lock.unlock()
      return resolved
    }
    lock.lock()
    let fallback = cachedOrientation
    lock.unlock()
    return fallback
  }

  private func rotateBgraBuffer(
    _ pixels: [UInt8],
    width: Int,
    height: Int,
    orientation: UIInterfaceOrientation
  ) -> (pixels: [UInt8], width: Int, height: Int) {
    guard width > 0, height > 0, pixels.count >= width * height * 4 else {
      return (pixels, width, height)
    }
    guard orientation == .portraitUpsideDown || orientation == .landscapeRight || orientation == .landscapeLeft else {
      return (pixels, width, height)
    }
    let outW = orientation == .portraitUpsideDown ? width : height
    let outH = orientation == .portraitUpsideDown ? height : width
    var out = [UInt8](repeating: 0, count: outW * outH * 4)
    pixels.withUnsafeBytes { rawSrc in
      out.withUnsafeMutableBytes { rawDst in
        guard let srcBase = rawSrc.baseAddress, let dstBase = rawDst.baseAddress else { return }
        switch orientation {
        case .portraitUpsideDown:
          for y in 0..<height {
            let srcRow = y * width
            let dstRow = (height - 1 - y) * width
            for x in 0..<width {
              let srcByte = (srcRow + x) * 4
              let dstByte = (dstRow + (width - 1 - x)) * 4
              memcpy(dstBase.advanced(by: dstByte), srcBase.advanced(by: srcByte), 4)
            }
          }
        case .landscapeRight:
          for vy in 0..<outH {
            let px = width - 1 - vy
            let dstRow = vy * outW
            for vx in 0..<outW {
              let srcByte = (vx * width + px) * 4
              let dstByte = (dstRow + vx) * 4
              memcpy(dstBase.advanced(by: dstByte), srcBase.advanced(by: srcByte), 4)
            }
          }
        case .landscapeLeft:
          for vy in 0..<outH {
            let dstRow = vy * outW
            for vx in 0..<outW {
              let py = height - 1 - vx
              let srcByte = (py * width + vy) * 4
              let dstByte = (dstRow + vx) * 4
              memcpy(dstBase.advanced(by: dstByte), srcBase.advanced(by: srcByte), 4)
            }
          }
        default:
          break
        }
      }
    }
    return (out, outW, outH)
  }

  private func createPixelBuffer(width: Int, height: Int) -> CVPixelBuffer? {
    var pb: CVPixelBuffer?
    let attrs: [CFString: Any] = [
      kCVPixelBufferIOSurfacePropertiesKey: [:] as [String: Any],
    ]
    let status = CVPixelBufferCreate(
      kCFAllocatorDefault,
      width,
      height,
      kCVPixelFormatType_32BGRA,
      attrs as CFDictionary,
      &pb
    )
    guard status == kCVReturnSuccess else { return nil }
    return pb
  }

  func probeCapabilities() -> [String: Any] {
    queue.sync {
      ensureSymbolsLoaded()
      let dims = screenPixelDimensions()

      var captureReady = false
      var captureDetail = "CARenderServerRenderDisplay symbol unavailable."
      if let renderFn = renderDisplayFn {
        if let pixelBuffer = createPixelBuffer(width: 64, height: 64),
           let surfacePtr = CVPixelBufferGetIOSurface(pixelBuffer)?.toOpaque() {
          _ = CVPixelBufferLockBaseAddress(pixelBuffer, [])
          let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
          let height = CVPixelBufferGetHeight(pixelBuffer)
          let totalBytes = bytesPerRow * height
          if let base = CVPixelBufferGetBaseAddress(pixelBuffer) {
            memset(base, 0, totalBytes)
          }
          _ = CVPixelBufferUnlockBaseAddress(pixelBuffer, [])

          let lcd = "LCD" as CFString
          renderFn(0, Unmanaged.passUnretained(lcd).toOpaque(), surfacePtr, 0, 0)

          _ = CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
          var nonZero = false
          if let readRaw = CVPixelBufferGetBaseAddress(pixelBuffer) {
            let readBase = readRaw.assumingMemoryBound(to: UInt8.self)
            let sampleCount = min(totalBytes, 4096)
            var idx = 0
            while idx < sampleCount {
              if readBase[idx] != 0 {
                nonZero = true
                break
              }
              idx += 4
            }
          }
          _ = CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly)

          if nonZero {
            captureReady = true
            captureDetail = "CARenderServerRenderDisplay rendered live pixels (\(dims.width)x\(dims.height))."
          } else {
            captureReady = false
            captureDetail = "CARenderServerRenderDisplay returned blank pixels on iOS 17.0 without platform-application; use TrollVNC for capture."
          }
        } else {
          captureDetail = "CVPixelBuffer IOSurface allocation failed."
        }
      }

      let hasHidFns = hidCreateClientFn != nil &&
        hidCreateDigitizerFn != nil &&
        hidCreateFingerFn != nil &&
        hidAppendEventFn != nil &&
        hidDispatchEventFn != nil
      let client = ensureHidClient()
      let hidReady = hasHidFns && client != nil
      let hidDetail: String
      if hidReady {
        hidDetail = "IOHIDEvent client created; note backboardd may ignore non-platform injection unless confirmed by Touch Self-Test."
      } else {
        hidDetail = "IOHIDEvent symbols or client creation unavailable; use TrollVNC."
      }

      let workspaceReady = NSClassFromString("LSApplicationWorkspace") != nil
      let launchDetail = workspaceReady
        ? "LSApplicationWorkspace + URL scheme fallback ready."
        : "URL scheme app launcher ready."

      return [
        "captureReady": captureReady,
        "hidReady": hidReady,
        "launchReady": true,
        "screenWidth": dims.width,
        "screenHeight": dims.height,
        "captureDetail": captureDetail,
        "hidDetail": hidDetail,
        "launchDetail": launchDetail,
      ]
    }
  }

  func captureFrame(maxLongEdge: Int, quality: Double) throws -> [String: Any] {
    try queue.sync {
      let started = Date()
      ensureSymbolsLoaded()
      guard let renderFn = renderDisplayFn else {
        throw NativePilotError.unavailable("Native CARenderServerRenderDisplay symbol unavailable.")
      }
      let dims = screenPixelDimensions()
      guard let pixelBuffer = createPixelBuffer(width: dims.width, height: dims.height),
            let surfacePtr = CVPixelBufferGetIOSurface(pixelBuffer)?.toOpaque() else {
        throw NativePilotError.unavailable("Failed to create CVPixelBuffer for screen capture.")
      }

      _ = CVPixelBufferLockBaseAddress(pixelBuffer, [])
      let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
      let bufferHeight = CVPixelBufferGetHeight(pixelBuffer)
      let allocSize = bytesPerRow * bufferHeight
      if let clearBase = CVPixelBufferGetBaseAddress(pixelBuffer) {
        memset(clearBase, 0, allocSize)
      }
      _ = CVPixelBufferUnlockBaseAddress(pixelBuffer, [])

      let lcd = "LCD" as CFString
      renderFn(0, Unmanaged.passUnretained(lcd).toOpaque(), surfacePtr, 0, 0)

      _ = CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
      var hasPixels = false
      var packed = [UInt8](repeating: 0, count: dims.width * dims.height * 4)
      if let readBase = CVPixelBufferGetBaseAddress(pixelBuffer) {
        let ptr = readBase.assumingMemoryBound(to: UInt8.self)
        packed.withUnsafeMutableBytes { dstRaw in
          guard let dstBase = dstRaw.baseAddress else { return }
          for row in 0..<min(dims.height, bufferHeight) {
            let srcOffset = row * bytesPerRow
            let dstOffset = row * dims.width * 4
            if srcOffset + dims.width * 4 <= allocSize {
              memcpy(dstBase.advanced(by: dstOffset), ptr.advanced(by: srcOffset), dims.width * 4)
            }
          }
        }
      }
      var checkIdx = 0
      let strideCheck = max(16, (packed.count / 128) & ~3)
      while checkIdx + 3 < packed.count {
        if packed[checkIdx] != 0 || packed[checkIdx + 3] != 0 {
          hasPixels = true
          break
        }
        checkIdx += strideCheck
      }
      _ = CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly)

      guard hasPixels else {
        throw NativePilotError.captureDenied("Native screen capture returned a blank frame; switch to TrollVNC engine on iOS 17.0.")
      }

      let orientation = currentInterfaceOrientation()
      let rotated = rotateBgraBuffer(packed, width: dims.width, height: dims.height, orientation: orientation)
      let encoded = try TrollVncClient.encodeBgraJpeg(
        pixels: rotated.pixels,
        width: rotated.width,
        height: rotated.height,
        maxLongEdge: maxLongEdge,
        quality: quality
      )
      let latencyMs = Int(Date().timeIntervalSince(started) * 1000)
      return [
        "ok": true,
        "width": rotated.width,
        "height": rotated.height,
        "imageWidth": encoded.imageWidth,
        "imageHeight": encoded.imageHeight,
        "jpegBase64": encoded.base64,
        "orientation": Self.orientationLabel(orientation),
        "latencyMs": latencyMs,
        "engine": "native",
      ]
    }
  }

  func executeAction(_ action: [String: Any]) throws -> String {
    let type = (action["type"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if type == "open_app" {
      let target = (action["app"] as? String ?? action["bundleId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      return try openApp(target: target)
    }

    let orientation = Self.parseOrientationHint(action["orientation"]) ?? currentInterfaceOrientation()
    return try queue.sync {
      ensureSymbolsLoaded()
      guard let client = ensureHidClient(),
            let createDigitizer = hidCreateDigitizerFn,
            let createFinger = hidCreateFingerFn,
            let appendEvent = hidAppendEventFn,
            let dispatchEvent = hidDispatchEventFn else {
        throw NativePilotError.unavailable("Native IOHIDEvent injection unavailable; enable TrollVNC.")
      }

      switch type {
      case "tap":
        let nx = normalizedRatio(action["x"], fallback: 500)
        let ny = normalizedRatio(action["y"], fallback: 500)
        try dispatchTouch(client: client, x: nx, y: ny, touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        Thread.sleep(forTimeInterval: 0.055)
        try dispatchTouch(client: client, x: nx, y: ny, touch: false, inRange: false, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        return "native tapped (\(Int(round(nx * 1000))), \(Int(round(ny * 1000))))"

      case "double_tap":
        let nx = normalizedRatio(action["x"], fallback: 500)
        let ny = normalizedRatio(action["y"], fallback: 500)
        for idx in 0..<2 {
          if idx > 0 { Thread.sleep(forTimeInterval: 0.085) }
          try dispatchTouch(client: client, x: nx, y: ny, touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
          Thread.sleep(forTimeInterval: 0.045)
          try dispatchTouch(client: client, x: nx, y: ny, touch: false, inRange: false, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        }
        return "native double-tapped (\(Int(round(nx * 1000))), \(Int(round(ny * 1000))))"

      case "long_press":
        let nx = normalizedRatio(action["x"], fallback: 500)
        let ny = normalizedRatio(action["y"], fallback: 500)
        let dur = max(0.3, min(3.0, numberValue(action["durationMs"], fallback: 750) / 1000.0))
        try dispatchTouch(client: client, x: nx, y: ny, touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        Thread.sleep(forTimeInterval: dur)
        try dispatchTouch(client: client, x: nx, y: ny, touch: false, inRange: false, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        return "native long-pressed (\(Int(round(nx * 1000))), \(Int(round(ny * 1000))))"

      case "swipe":
        let x1 = normalizedRatio(action["x1"], fallback: 500)
        let y1 = normalizedRatio(action["y1"], fallback: 720)
        let x2 = normalizedRatio(action["x2"], fallback: 500)
        let y2 = normalizedRatio(action["y2"], fallback: 280)
        let durMs = max(160.0, min(2000.0, numberValue(action["durationMs"], fallback: 360)))
        let steps = 16
        let stepPause = (durMs / 1000.0) / Double(steps)
        try dispatchTouch(client: client, x: x1, y: y1, touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        for i in 1...steps {
          let t = Double(i) / Double(steps)
          let eased = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
          Thread.sleep(forTimeInterval: stepPause)
          try dispatchTouch(
            client: client,
            x: x1 + (x2 - x1) * eased,
            y: y1 + (y2 - y1) * eased,
            touch: true,
            inRange: true,
            orientation: orientation,
            createDigitizer: createDigitizer,
            createFinger: createFinger,
            appendEvent: appendEvent,
            dispatchEvent: dispatchEvent
          )
        }
        Thread.sleep(forTimeInterval: 0.04)
        try dispatchTouch(client: client, x: x2, y: y2, touch: false, inRange: false, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
        return "native swiped"

      case "type_text":
        let text = action["text"] as? String ?? ""
        let submit = (action["submit"] as? Bool) ?? false
        if Thread.isMainThread {
          UIPasteboard.general.string = text
        } else {
          let sem = DispatchSemaphore(value: 0)
          DispatchQueue.main.async {
            UIPasteboard.general.string = text
            sem.signal()
          }
          _ = sem.wait(timeout: .now() + 0.35)
        }
        guard let createKbd = hidCreateKeyboardFn else {
          throw NativePilotError.unavailable("Native keyboard HID symbol unavailable.")
        }
        Thread.sleep(forTimeInterval: 0.06)
        // USB HID: Left GUI (0xE3) + 'v' (0x19) on page 0x07
        dispatchHidKey(client: client, page: 0x07, usage: 0xE3, down: true, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
        Thread.sleep(forTimeInterval: 0.025)
        dispatchHidKey(client: client, page: 0x07, usage: 0x19, down: true, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
        Thread.sleep(forTimeInterval: 0.03)
        dispatchHidKey(client: client, page: 0x07, usage: 0x19, down: false, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
        dispatchHidKey(client: client, page: 0x07, usage: 0xE3, down: false, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
        if submit {
          Thread.sleep(forTimeInterval: 0.14)
          dispatchHidKeyTap(client: client, page: 0x07, usage: 0x28, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
        }
        return "native pasted \(text.count) chars"

      case "press_key":
        let key = (action["key"] as? String ?? "home").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if key == "app_switcher" {
          try dispatchTouch(client: client, x: 0.5, y: 0.985, touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
          for i in 1...12 {
            Thread.sleep(forTimeInterval: 0.025)
            try dispatchTouch(client: client, x: 0.5, y: 0.985 - 0.365 * (Double(i) / 12.0), touch: true, inRange: true, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
          }
          Thread.sleep(forTimeInterval: 0.22)
          try dispatchTouch(client: client, x: 0.5, y: 0.62, touch: false, inRange: false, orientation: orientation, createDigitizer: createDigitizer, createFinger: createFinger, appendEvent: appendEvent, dispatchEvent: dispatchEvent)
          return "native app switcher"
        }
        guard let createKbd = hidCreateKeyboardFn else {
          throw NativePilotError.unavailable("Native keyboard HID symbol unavailable.")
        }
        switch key {
        case "home":
          dispatchHidKeyTap(client: client, page: 0x0C, usage: 0x40, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
          return "native home"
        case "lock", "power":
          dispatchHidKeyTap(client: client, page: 0x0C, usage: 0x30, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
          return "native lock"
        case "enter", "return":
          dispatchHidKeyTap(client: client, page: 0x07, usage: 0x28, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
          return "native enter"
        case "backspace":
          dispatchHidKeyTap(client: client, page: 0x07, usage: 0x2A, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
          return "native backspace"
        case "escape", "esc":
          dispatchHidKeyTap(client: client, page: 0x07, usage: 0x29, createKeyboard: createKbd, dispatchEvent: dispatchEvent)
          return "native escape"
        default:
          throw NativePilotError.actionFailed("Unsupported native key: \(key)")
        }

      default:
        throw NativePilotError.actionFailed("Unsupported native action: \(type)")
      }
    }
  }

  private func openSystemUrl(_ url: URL) -> Bool {
    if Thread.isMainThread {
      UIApplication.shared.open(url, options: [:], completionHandler: nil)
      return true
    }
    var didOpen = false
    let sema = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { ok in
        didOpen = ok
        sema.signal()
      }
    }
    _ = sema.wait(timeout: .now() + 2.0)
    return didOpen
  }

  func openApp(target: String) throws -> String {
    let clean = target.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else {
      throw NativePilotError.actionFailed("Target app bundle ID or URL is empty.")
    }

    if clean.contains("://"), let url = URL(string: clean), openSystemUrl(url) {
      return "opened URL \(clean)"
    }

    if let workspaceCls: AnyClass = NSClassFromString("LSApplicationWorkspace") {
      let defaultSel = NSSelectorFromString("defaultWorkspace")
      if let metaCls = object_getClass(workspaceCls),
         class_respondsToSelector(metaCls, defaultSel),
         let defaultImp = class_getMethodImplementation(metaCls, defaultSel) {
        let getDefault = unsafeBitCast(
          defaultImp,
          to: (@convention(c) (UnsafeRawPointer, Selector) -> UnsafeMutableRawPointer?).self
        )
        let clsPtr = Unmanaged.passUnretained(workspaceCls as AnyObject).toOpaque()
        if let wsPtr = getDefault(clsPtr, defaultSel) {
          let workspace = Unmanaged<AnyObject>.fromOpaque(wsPtr).takeUnretainedValue()
          let openSel = NSSelectorFromString("openApplicationWithBundleID:")
          if let wsCls = object_getClass(workspace),
             class_respondsToSelector(wsCls, openSel),
             let openImp = class_getMethodImplementation(wsCls, openSel) {
            let callOpen = unsafeBitCast(
              openImp,
              to: (@convention(c) (UnsafeRawPointer, Selector, UnsafeRawPointer) -> UInt8).self
            )
            let nsBundle = clean as NSString
            let ok = callOpen(wsPtr, openSel, Unmanaged.passUnretained(nsBundle).toOpaque()) != 0
            if ok {
              return "launched \(clean) via LSApplicationWorkspace"
            }
          }
        }
      }
    }

    if let fallbackScheme = Self.bundleUrlSchemes[clean], let url = URL(string: fallbackScheme), openSystemUrl(url) {
      return "launched \(clean) via URL scheme"
    }

    throw NativePilotError.actionFailed("Unable to launch app '\(clean)'. Try returning Home and tapping its icon.")
  }

  private func dispatchTouch(
    client: UnsafeMutableRawPointer,
    x: Double,
    y: Double,
    touch: Bool,
    inRange: Bool,
    orientation: UIInterfaceOrientation = .portrait,
    createDigitizer: IOHIDEventCreateDigitizerEventFn,
    createFinger: IOHIDEventCreateDigitizerFingerEventFn,
    appendEvent: IOHIDEventAppendEventFn,
    dispatchEvent: IOHIDEventSystemClientDispatchEventFn
  ) throws {
    let mapped = Self.mapNormalizedTouchPoint(x: x, y: y, orientation: orientation)
    let tx = mapped.x
    let ty = mapped.y
    let ts = mach_absolute_time()
    // Digitizer eventMask: range(1) | touch(2) | position(4)
    let eventMask: UInt32 = touch ? 7 : 6
    let touchFlag: UInt8 = touch ? 1 : 0
    let rangeFlag: UInt8 = inRange ? 1 : 0
    guard let parent = createDigitizer(
      nil,
      ts,
      2, // kIOHIDDigitizerTransducerTypeHand
      0,
      0,
      eventMask,
      0,
      tx,
      ty,
      0.0,
      touch ? 1.0 : 0.0,
      0.0,
      rangeFlag,
      touchFlag,
      0
    ) else {
      throw NativePilotError.actionFailed("Failed to construct IOHID digitizer event.")
    }
    defer { Unmanaged<AnyObject>.fromOpaque(parent).release() }
    guard let child = createFinger(
      nil,
      ts,
      2,
      1,
      eventMask,
      tx,
      ty,
      0.0,
      touch ? 1.0 : 0.0,
      0.0,
      rangeFlag,
      touchFlag,
      0
    ) else {
      throw NativePilotError.actionFailed("Failed to construct IOHID finger event.")
    }
    defer { Unmanaged<AnyObject>.fromOpaque(child).release() }
    appendEvent(parent, child, 0)
    hidSetSenderIDFn?(parent, defaultSenderID)
    dispatchEvent(client, parent)
  }

  private func dispatchHidKey(
    client: UnsafeMutableRawPointer,
    page: UInt32,
    usage: UInt32,
    down: Bool,
    createKeyboard: IOHIDEventCreateKeyboardEventFn,
    dispatchEvent: IOHIDEventSystemClientDispatchEventFn
  ) {
    let ts = mach_absolute_time()
    guard let ev = createKeyboard(nil, ts, page, usage, down ? 1 : 0, 0) else { return }
    defer { Unmanaged<AnyObject>.fromOpaque(ev).release() }
    hidSetSenderIDFn?(ev, defaultSenderID)
    dispatchEvent(client, ev)
  }

  private func dispatchHidKeyTap(
    client: UnsafeMutableRawPointer,
    page: UInt32,
    usage: UInt32,
    createKeyboard: IOHIDEventCreateKeyboardEventFn,
    dispatchEvent: IOHIDEventSystemClientDispatchEventFn
  ) {
    dispatchHidKey(client: client, page: page, usage: usage, down: true, createKeyboard: createKeyboard, dispatchEvent: dispatchEvent)
    Thread.sleep(forTimeInterval: 0.035)
    dispatchHidKey(client: client, page: page, usage: usage, down: false, createKeyboard: createKeyboard, dispatchEvent: dispatchEvent)
  }

  private func normalizedRatio(_ raw: Any?, fallback: Double) -> Double {
    let n = max(0.0, min(1000.0, numberValue(raw, fallback: fallback)))
    return n / 1000.0
  }

  private func numberValue(_ raw: Any?, fallback: Double) -> Double {
    if let n = raw as? NSNumber { return n.doubleValue }
    if let s = raw as? String, let d = Double(s) { return d }
    return fallback
  }
}
