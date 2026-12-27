import ExpoModulesCore
import Foundation
import UIKit
import CoreGraphics
import zlib

struct MuseVncStreamHandle: @unchecked Sendable {
  let send: @Sendable (Data) -> Void
  let close: @Sendable () -> Void
}

@MainActor
final class MuseCloudBrowserRegistry {
  static let shared = MuseCloudBrowserRegistry()

  private final class WeakBox {
    weak var view: MuseCloudBrowserView?
    init(_ view: MuseCloudBrowserView) { self.view = view }
  }

  private var views: [String: WeakBox] = [:]

  func register(_ view: MuseCloudBrowserView, taskId: String) {
    let key = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !key.isEmpty else { return }
    views[key] = WeakBox(view)
  }

  func unregister(_ view: MuseCloudBrowserView, taskId: String) {
    let key = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !key.isEmpty else { return }
    if views[key]?.view === view || views[key]?.view == nil {
      views.removeValue(forKey: key)
    }
  }

  func view(for taskId: String) -> MuseCloudBrowserView? {
    let key = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !key.isEmpty else { return nil }
    if let resolved = views[key]?.view {
      return resolved
    }
    views.removeValue(forKey: key)
    return nil
  }
}

private final class MuseZlibInflateStream {
  private var stream = z_stream()
  private var initialized = false

  init() {
    reset()
  }

  deinit {
    if initialized {
      inflateEnd(&stream)
      initialized = false
    }
  }

  func reset() {
    if initialized {
      inflateEnd(&stream)
      initialized = false
    }
    stream = z_stream()
    let rc = inflateInit_(&stream, zlibVersion(), Int32(MemoryLayout<z_stream>.size))
    initialized = (rc == Z_OK)
  }

  func inflateData(_ input: Data, expectedLength: Int) -> Data? {
    guard expectedLength >= 0 else { return nil }
    if expectedLength == 0 { return Data() }
    if !initialized { reset() }
    guard initialized else { return nil }

    var output = Data(count: expectedLength)
    var produced = 0
    let ok = input.withUnsafeBytes { rawIn -> Bool in
      guard let baseIn = rawIn.bindMemory(to: Bytef.self).baseAddress else { return false }
      return output.withUnsafeMutableBytes { rawOut -> Bool in
        guard let baseOut = rawOut.bindMemory(to: Bytef.self).baseAddress else { return false }
        self.stream.next_in = UnsafeMutablePointer<Bytef>(mutating: baseIn)
        self.stream.avail_in = uInt(input.count)
        self.stream.next_out = baseOut
        self.stream.avail_out = uInt(expectedLength)
        while self.stream.avail_out > 0 {
          let rc = zlib.inflate(&self.stream, Z_SYNC_FLUSH)
          if rc == Z_STREAM_END || rc == Z_OK {
            if self.stream.avail_out == 0 || rc == Z_STREAM_END {
              break
            }
            if self.stream.avail_in == 0 {
              break
            }
          } else if rc == Z_BUF_ERROR && self.stream.avail_in == 0 {
            break
          } else {
            return false
          }
        }
        produced = expectedLength - Int(self.stream.avail_out)
        return produced > 0
      }
    }
    if !ok { return nil }
    if produced < expectedLength {
      output.count = produced
    }
    return output
  }
}

private final class MuseChunkBuffer: @unchecked Sendable {
  private let lock = NSLock()
  private var client: MuseRfbClient?
  private var queued: [Data] = []
  private var closed = false

  func push(_ chunk: Data) {
    guard !chunk.isEmpty else { return }
    let target: MuseRfbClient?
    lock.lock()
    if closed {
      lock.unlock()
      return
    }
    if let existing = client {
      target = existing
    } else {
      queued.append(chunk)
      target = nil
    }
    lock.unlock()
    target?.receiveChunk(chunk)
  }

  func attach(_ target: MuseRfbClient) {
    lock.lock()
    client = target
    let pending = queued
    queued.removeAll()
    let alreadyClosed = closed
    lock.unlock()
    if alreadyClosed { return }
    for chunk in pending {
      target.receiveChunk(chunk)
    }
  }

  func markClosed() {
    lock.lock()
    closed = true
    queued.removeAll()
    client = nil
    lock.unlock()
  }
}

private enum MuseRfbParseError: Error {
  case needMoreData
  case protocolViolation(String)
}

private final class MuseRfbClient: @unchecked Sendable {
  private enum Phase {
    case awaitingVersion
    case awaitingSecurityCount
    case awaitingSecurityTypes(count: Int)
    case awaitingSecurityResult
    case awaitingServerInitHeader
    case awaitingDesktopName(width: Int, height: Int, nameLen: Int)
    case streaming
  }

  private let queue = DispatchQueue(label: "hermes.muse.rfb", qos: .userInteractive)
  private var buffer = Data()
  private var phase: Phase = .awaitingVersion
  private var sendFn: (@Sendable (Data) -> Void)?
  private var closeFn: (@Sendable () -> Void)?
  private var onState: (@MainActor (String, Int, Int, String?) -> Void)?
  private var onFrame: (@MainActor (CGImage, Int, Int) -> Void)?

  private var fbWidth = 0
  private var fbHeight = 0
  private var framebuffer = Data()
  private var tightStreams = (0..<4).map { _ in MuseZlibInflateStream() }
  private var updateRequested = false
  private var lastRenderAt = CFAbsoluteTimeGetCurrent() - 1.0
  private var closed = false
  private var needsFlushFrame = false

  // Incremental Server-to-Client FramebufferUpdate decoding state
  private var pendingRectsRemaining = 0
  private var totalRectsInUpdate = 0

  init(
    send: @escaping @Sendable (Data) -> Void,
    close: @escaping @Sendable () -> Void,
    onState: @escaping @MainActor (String, Int, Int, String?) -> Void,
    onFrame: @escaping @MainActor (CGImage, Int, Int) -> Void
  ) {
    self.sendFn = send
    self.closeFn = close
    self.onState = onState
    self.onFrame = onFrame
  }

  func receiveChunk(_ chunk: Data) {
    guard !chunk.isEmpty else { return }
    queue.async { [weak self] in
      guard let self, !self.closed else { return }
      self.buffer.append(chunk)
      self.processBuffer()
    }
  }

  func sendPointer(mask: UInt8, x: Int, y: Int) {
    queue.async { [weak self] in
      guard let self, !self.closed, case .streaming = self.phase, self.fbWidth > 0, self.fbHeight > 0 else { return }
      let cx = UInt16(max(0, min(self.fbWidth - 1, x)))
      let cy = UInt16(max(0, min(self.fbHeight - 1, y)))
      var pkt = Data(capacity: 6)
      pkt.append(5)
      pkt.append(mask)
      pkt.append(UInt8((cx >> 8) & 0xFF))
      pkt.append(UInt8(cx & 0xFF))
      pkt.append(UInt8((cy >> 8) & 0xFF))
      pkt.append(UInt8(cy & 0xFF))
      self.sendFn?(pkt)
    }
  }

  func sendKey(down: Bool, keysym: UInt32) {
    queue.async { [weak self] in
      guard let self, !self.closed, case .streaming = self.phase else { return }
      var pkt = Data(capacity: 8)
      pkt.append(4)
      pkt.append(down ? 1 : 0)
      pkt.append(0)
      pkt.append(0)
      pkt.append(UInt8((keysym >> 24) & 0xFF))
      pkt.append(UInt8((keysym >> 16) & 0xFF))
      pkt.append(UInt8((keysym >> 8) & 0xFF))
      pkt.append(UInt8(keysym & 0xFF))
      self.sendFn?(pkt)
    }
  }

  func sendText(_ text: String) {
    for scalar in text.unicodeScalars {
      let keysym: UInt32
      if scalar == "\n" || scalar == "\r" {
        keysym = 0xFF0D
      } else if scalar == "\t" {
        keysym = 0xFF09
      } else if scalar.value >= 0x20 && scalar.value <= 0x7E {
        keysym = scalar.value
      } else {
        keysym = 0x0100_0000 | scalar.value
      }
      sendKey(down: true, keysym: keysym)
      sendKey(down: false, keysym: keysym)
    }
  }

  func shutdown() {
    queue.async { [weak self] in
      guard let self, !self.closed else { return }
      self.closed = true
      self.closeFn?()
      self.sendFn = nil
      self.closeFn = nil
      self.onState = nil
      self.onFrame = nil
      self.buffer.removeAll()
      self.framebuffer.removeAll()
    }
  }

  private func emitState(_ state: String, message: String? = nil) {
    let width = fbWidth
    let height = fbHeight
    let cb = onState
    Task { @MainActor in
      cb?(state, width, height, message)
    }
  }

  private func fail(_ message: String) {
    closed = true
    emitState("error", message: message)
    closeFn?()
    sendFn = nil
    closeFn = nil
  }

  private func processBuffer() {
    while !closed {
      let snapshot = buffer
      do {
        var cursor = 0
        switch phase {
        case .awaitingVersion:
          let verBytes = try readBytes(from: snapshot, at: &cursor, count: 12)
          let ver = String(decoding: verBytes, as: UTF8.self)
          guard ver.hasPrefix("RFB ") else {
            throw MuseRfbParseError.protocolViolation("无效的云端浏览器 VNC 协议头")
          }
          sendFn?(Data("RFB 003.008\n".utf8))
          phase = .awaitingSecurityCount
          consume(cursor)

        case .awaitingSecurityCount:
          let count = Int(try readUInt8(from: snapshot, at: &cursor))
          if count == 0 {
            let reasonLen = Int(try readUInt32(from: snapshot, at: &cursor))
            let reasonBytes = try readBytes(from: snapshot, at: &cursor, count: min(reasonLen, 1024))
            consume(cursor)
            let reason = String(decoding: reasonBytes, as: UTF8.self)
            fail(reason.isEmpty ? "Muse 云端浏览器拒绝连接" : reason)
            return
          }
          phase = .awaitingSecurityTypes(count: count)
          consume(cursor)

        case .awaitingSecurityTypes(let count):
          let types = try readBytes(from: snapshot, at: &cursor, count: count)
          consume(cursor)
          if types.contains(1) {
            sendFn?(Data([1]))
            phase = .awaitingSecurityResult
          } else {
            fail("Muse 云端浏览器安全认证方式不受支持")
            return
          }

        case .awaitingSecurityResult:
          let status = try readUInt32(from: snapshot, at: &cursor)
          consume(cursor)
          guard status == 0 else {
            fail("Muse 云端浏览器握手鉴权失败")
            return
          }
          sendFn?(Data([1])) // ClientInit: shared = 1
          phase = .awaitingServerInitHeader

        case .awaitingServerInitHeader:
          let w = Int(try readUInt16(from: snapshot, at: &cursor))
          let h = Int(try readUInt16(from: snapshot, at: &cursor))
          _ = try readBytes(from: snapshot, at: &cursor, count: 16) // pixel format
          let nameLen = Int(try readUInt32(from: snapshot, at: &cursor))
          guard w > 0, h > 0, w <= 4096, h <= 4096, nameLen <= 4096 else {
            throw MuseRfbParseError.protocolViolation("云端浏览器分辨率异常")
          }
          consume(cursor)
          phase = .awaitingDesktopName(width: w, height: h, nameLen: nameLen)

        case .awaitingDesktopName(let w, let h, let nameLen):
          _ = try readBytes(from: snapshot, at: &cursor, count: nameLen)
          consume(cursor)
          allocateFramebuffer(width: w, height: h)
          phase = .streaming
          sendSetPixelFormat()
          sendSetEncodings()
          sendFramebufferUpdateRequest(incremental: false, x: 0, y: 0, w: w, h: h)
          emitState("streaming")

        case .streaming:
          if pendingRectsRemaining > 0 {
            try parseNextRectangle(from: snapshot, at: &cursor)
            consume(cursor)
            if pendingRectsRemaining == 0 {
              renderFramebuffer(force: true)
              sendFramebufferUpdateRequest(incremental: true, x: 0, y: 0, w: fbWidth, h: fbHeight)
            }
          } else {
            let msgType = try readUInt8(from: snapshot, at: &cursor)
            switch msgType {
            case 0: // FramebufferUpdate
              _ = try readUInt8(from: snapshot, at: &cursor) // padding
              let rectCount = Int(try readUInt16(from: snapshot, at: &cursor))
              consume(cursor)
              pendingRectsRemaining = rectCount
              totalRectsInUpdate = rectCount
              if rectCount == 0 {
                sendFramebufferUpdateRequest(incremental: true, x: 0, y: 0, w: fbWidth, h: fbHeight)
              }
            case 1: // SetColourMapEntries
              _ = try readUInt8(from: snapshot, at: &cursor)
              _ = try readUInt16(from: snapshot, at: &cursor)
              let numColors = Int(try readUInt16(from: snapshot, at: &cursor))
              _ = try readBytes(from: snapshot, at: &cursor, count: numColors * 6)
              consume(cursor)
            case 2: // Bell
              consume(cursor)
            case 3: // ServerCutText
              _ = try readBytes(from: snapshot, at: &cursor, count: 3)
              let textLen = Int(try readUInt32(from: snapshot, at: &cursor))
              guard textLen <= 8 * 1024 * 1024 else {
                throw MuseRfbParseError.protocolViolation("剪贴板响应过大")
              }
              _ = try readBytes(from: snapshot, at: &cursor, count: textLen)
              consume(cursor)
            default:
              throw MuseRfbParseError.protocolViolation("未知 VNC 帧类型: \(msgType)")
            }
          }
        }
      } catch MuseRfbParseError.needMoreData {
        break
      } catch MuseRfbParseError.protocolViolation(let msg) {
        fail(msg)
        return
      } catch {
        fail(error.localizedDescription)
        return
      }
    }
    if needsFlushFrame {
      renderFramebuffer(force: false)
    }
  }

  private func consume(_ count: Int) {
    guard count > 0 else { return }
    if count >= buffer.count {
      buffer.removeAll(keepingCapacity: true)
    } else {
      buffer.removeSubrange(0..<count)
    }
  }

  private func allocateFramebuffer(width: Int, height: Int) {
    fbWidth = width
    fbHeight = height
    framebuffer = Data(repeating: 0xFF, count: width * height * 4)
    tightStreams.forEach { $0.reset() }
  }

  private func sendSetPixelFormat() {
    var pkt = Data(capacity: 20)
    pkt.append(0) // SetPixelFormat
    pkt.append(contentsOf: [0, 0, 0])
    pkt.append(32) // bitsPerPixel
    pkt.append(24) // depth
    pkt.append(0)  // bigEndianFlag (little endian)
    pkt.append(1)  // trueColorFlag
    pkt.append(contentsOf: [0, 255, 0, 255, 0, 255]) // red/green/blue max = 255
    pkt.append(0)  // redShift = 0
    pkt.append(8)  // greenShift = 8
    pkt.append(16) // blueShift = 16
    pkt.append(contentsOf: [0, 0, 0])
    sendFn?(pkt)
  }

  private func sendSetEncodings() {
    let encodings: [Int32] = [
      7,     // Tight
      1,     // CopyRect
      0,     // Raw
      -26,   // JPEG Quality 6
      -255,  // Compression Level 1
      -223,  // DesktopSize
      -308,  // ExtendedDesktopSize
      -224,  // LastRect
    ]
    var pkt = Data(capacity: 4 + encodings.count * 4)
    pkt.append(2) // SetEncodings
    pkt.append(0)
    pkt.append(UInt8((encodings.count >> 8) & 0xFF))
    pkt.append(UInt8(encodings.count & 0xFF))
    for enc in encodings {
      let u = UInt32(bitPattern: enc)
      pkt.append(UInt8((u >> 24) & 0xFF))
      pkt.append(UInt8((u >> 16) & 0xFF))
      pkt.append(UInt8((u >> 8) & 0xFF))
      pkt.append(UInt8(u & 0xFF))
    }
    sendFn?(pkt)
  }

  private func sendFramebufferUpdateRequest(incremental: Bool, x: Int, y: Int, w: Int, h: Int) {
    guard !closed, w > 0, h > 0 else { return }
    updateRequested = true
    var pkt = Data(capacity: 10)
    pkt.append(3)
    pkt.append(incremental ? 1 : 0)
    pkt.append(UInt8((x >> 8) & 0xFF))
    pkt.append(UInt8(x & 0xFF))
    pkt.append(UInt8((y >> 8) & 0xFF))
    pkt.append(UInt8(y & 0xFF))
    pkt.append(UInt8((w >> 8) & 0xFF))
    pkt.append(UInt8(w & 0xFF))
    pkt.append(UInt8((h >> 8) & 0xFF))
    pkt.append(UInt8(h & 0xFF))
    sendFn?(pkt)
  }

  private func parseNextRectangle(from data: Data, at cursor: inout Int) throws {
    let rx = Int(try readUInt16(from: data, at: &cursor))
    let ry = Int(try readUInt16(from: data, at: &cursor))
    let rw = Int(try readUInt16(from: data, at: &cursor))
    let rh = Int(try readUInt16(from: data, at: &cursor))
    let encoding = Int32(bitPattern: try readUInt32(from: data, at: &cursor))

    if encoding == -224 { // LastRect
      pendingRectsRemaining = 0
      return
    }
    if encoding == -223 { // DesktopSize
      if rw > 0, rh > 0, rw <= 4096, rh <= 4096 {
        allocateFramebuffer(width: rw, height: rh)
        emitState("streaming")
      }
      pendingRectsRemaining = max(0, pendingRectsRemaining - 1)
      return
    }
    if encoding == -308 { // ExtendedDesktopSize
      let screenCount = Int(try readUInt8(from: data, at: &cursor))
      _ = try readBytes(from: data, at: &cursor, count: 3)
      _ = try readBytes(from: data, at: &cursor, count: screenCount * 16)
      if rw > 0, rh > 0, rw <= 4096, rh <= 4096, (rw != fbWidth || rh != fbHeight) {
        allocateFramebuffer(width: rw, height: rh)
        emitState("streaming")
      }
      pendingRectsRemaining = max(0, pendingRectsRemaining - 1)
      return
    }

    guard rw >= 0, rh >= 0, rw <= 4096, rh <= 4096, rw * rh <= 16_777_216 else {
      throw MuseRfbParseError.protocolViolation("VNC 矩形尺寸越界: \(rw)x\(rh)")
    }

    switch encoding {
    case 0: // Raw (32bpp RGBA/RGBX)
      let needed = rw * rh * 4
      let payload = try readBytes(from: data, at: &cursor, count: needed)
      applyRawRect(payload, rx: rx, ry: ry, rw: rw, rh: rh)

    case 1: // CopyRect
      let srcX = Int(try readUInt16(from: data, at: &cursor))
      let srcY = Int(try readUInt16(from: data, at: &cursor))
      applyCopyRect(srcX: srcX, srcY: srcY, rx: rx, ry: ry, rw: rw, rh: rh)

    case 7: // Tight
      try parseTightRect(from: data, at: &cursor, rx: rx, ry: ry, rw: rw, rh: rh)

    default:
      throw MuseRfbParseError.protocolViolation("不支持的 VNC 编码: \(encoding)")
    }

    needsFlushFrame = true
    pendingRectsRemaining = max(0, pendingRectsRemaining - 1)
  }

  private func parseTightRect(from data: Data, at cursor: inout Int, rx: Int, ry: Int, rw: Int, rh: Int) throws {
    let cc = try readUInt8(from: data, at: &cursor)
    // Snapshot stream reset flags only after full rectangle bytes succeed
    let pendingResetMask = cc & 0x0F
    let compType = cc & 0xF0

    if compType == 0x80 {
      let rgb = try readBytes(from: data, at: &cursor, count: 3)
      applyTightReset(mask: pendingResetMask)
      fillRect(rx: rx, ry: ry, rw: rw, rh: rh, r: rgb[0], g: rgb[1], b: rgb[2])
      return
    }

    if compType == 0x90 {
      let jpegLen = try readCompactLength(from: data, at: &cursor)
      guard jpegLen >= 0, jpegLen <= 16 * 1024 * 1024 else {
        throw MuseRfbParseError.protocolViolation("Tight JPEG 长度越界: \(jpegLen)")
      }
      let jpegData = try readBytes(from: data, at: &cursor, count: jpegLen)
      applyTightReset(mask: pendingResetMask)
      applyJpegRect(jpegData, rx: rx, ry: ry, rw: rw, rh: rh)
      return
    }

    guard (cc & 0x80) == 0 else {
      throw MuseRfbParseError.protocolViolation("无效的 Tight 压缩标志: \(cc)")
    }

    let streamId = Int((cc >> 4) & 0x03)
    let readFilter = (cc & 0x40) != 0
    let filterId = readFilter ? try readUInt8(from: data, at: &cursor) : 0

    switch filterId {
    case 0: // CopyFilter
      let expected = rw * rh * 3
      let decoded = try readTightPayload(from: data, at: &cursor, streamId: streamId, resetMask: pendingResetMask, expectedLength: expected)
      applyRgb24Rect(decoded, rx: rx, ry: ry, rw: rw, rh: rh)

    case 1: // PaletteFilter
      let numColors = Int(try readUInt8(from: data, at: &cursor)) + 1
      let palette = try readBytes(from: data, at: &cursor, count: numColors * 3)
      let rowBytes = numColors <= 2 ? ((rw + 7) / 8) : rw
      let expected = rowBytes * rh
      let indices = try readTightPayload(from: data, at: &cursor, streamId: streamId, resetMask: pendingResetMask, expectedLength: expected)
      applyPaletteRect(indices, palette: palette, numColors: numColors, rx: rx, ry: ry, rw: rw, rh: rh)

    case 2: // GradientFilter
      let expected = rw * rh * 3
      let deltas = try readTightPayload(from: data, at: &cursor, streamId: streamId, resetMask: pendingResetMask, expectedLength: expected)
      applyGradientRect(deltas, rx: rx, ry: ry, rw: rw, rh: rh)

    default:
      throw MuseRfbParseError.protocolViolation("未知 Tight 滤镜: \(filterId)")
    }
  }

  private func applyTightReset(mask: UInt8) {
    guard mask != 0 else { return }
    for idx in 0..<4 where (mask & (1 << idx)) != 0 {
      tightStreams[idx].reset()
    }
  }

  private func readTightPayload(from data: Data, at cursor: inout Int, streamId: Int, resetMask: UInt8, expectedLength: Int) throws -> Data {
    if expectedLength < 12 {
      let raw = try readBytes(from: data, at: &cursor, count: expectedLength)
      applyTightReset(mask: resetMask)
      return raw
    }
    let compLen = try readCompactLength(from: data, at: &cursor)
    guard compLen >= 0, compLen <= 16 * 1024 * 1024 else {
      throw MuseRfbParseError.protocolViolation("Tight 压缩块长度越界: \(compLen)")
    }
    let compressed = try readBytes(from: data, at: &cursor, count: compLen)
    applyTightReset(mask: resetMask)
    guard let inflated = tightStreams[streamId].inflateData(compressed, expectedLength: expectedLength) else {
      throw MuseRfbParseError.protocolViolation("Tight zlib 解压失败")
    }
    return inflated
  }

  private func applyRawRect(_ payload: Data, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4,
          payload.count >= rw * rh * 4 else { return }
    framebuffer.withUnsafeMutableBytes { dstRaw in
      payload.withUnsafeBytes { srcRaw in
        guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
              let src = srcRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        let maxW = min(rw, fbWidth - rx)
        let maxH = min(rh, fbHeight - ry)
        guard maxW > 0, maxH > 0 else { return }
        for y in 0..<maxH {
          let dy = ry + y
          for x in 0..<maxW {
            let srcOff = (y * rw + x) * 4
            let dstOff = (dy * fbWidth + (rx + x)) * 4
            dst[dstOff] = src[srcOff]
            dst[dstOff + 1] = src[srcOff + 1]
            dst[dstOff + 2] = src[srcOff + 2]
            dst[dstOff + 3] = 255
          }
        }
      }
    }
  }

  private func applyCopyRect(srcX: Int, srcY: Int, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4 else { return }
    let copyW = min(rw, min(fbWidth - rx, fbWidth - srcX))
    let copyH = min(rh, min(fbHeight - ry, fbHeight - srcY))
    guard copyW > 0, copyH > 0, rx >= 0, ry >= 0, srcX >= 0, srcY >= 0 else { return }
    framebuffer.withUnsafeMutableBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      let rowBytes = copyW * 4
      let ySequence: AnySequence<Int> = (ry > srcY) ? AnySequence((0..<copyH).reversed()) : AnySequence(0..<copyH)
      for y in ySequence {
        let srcPtr = ptr + ((srcY + y) * fbWidth + srcX) * 4
        let dstPtr = ptr + ((ry + y) * fbWidth + rx) * 4
        memmove(dstPtr, srcPtr, rowBytes)
      }
    }
  }

  private func fillRect(rx: Int, ry: Int, rw: Int, rh: Int, r: UInt8, g: UInt8, b: UInt8) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4 else { return }
    framebuffer.withUnsafeMutableBytes { dstRaw in
      guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      let maxW = min(rw, fbWidth - rx)
      let maxH = min(rh, fbHeight - ry)
      guard maxW > 0, maxH > 0 else { return }
      for y in 0..<maxH {
        let rowBase = ((ry + y) * fbWidth + rx) * 4
        for x in 0..<maxW {
          let off = rowBase + x * 4
          dst[off] = r
          dst[off + 1] = g
          dst[off + 2] = b
          dst[off + 3] = 255
        }
      }
    }
  }

  private func applyRgb24Rect(_ rgb: Data, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4,
          rgb.count >= rw * rh * 3 else { return }
    framebuffer.withUnsafeMutableBytes { dstRaw in
      rgb.withUnsafeBytes { srcRaw in
        guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
              let src = srcRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        let maxW = min(rw, fbWidth - rx)
        let maxH = min(rh, fbHeight - ry)
        guard maxW > 0, maxH > 0 else { return }
        for y in 0..<maxH {
          let dstRow = ((ry + y) * fbWidth + rx) * 4
          let srcRow = y * rw * 3
          for x in 0..<maxW {
            let sOff = srcRow + x * 3
            let dOff = dstRow + x * 4
            dst[dOff] = src[sOff]
            dst[dOff + 1] = src[sOff + 1]
            dst[dOff + 2] = src[sOff + 2]
            dst[dOff + 3] = 255
          }
        }
      }
    }
  }

  private func applyPaletteRect(_ indices: Data, palette: Data, numColors: Int, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4,
          palette.count >= numColors * 3 else { return }
    let twoColor = numColors <= 2
    let strideBytes = twoColor ? ((rw + 7) / 8) : rw
    guard indices.count >= strideBytes * rh else { return }
    framebuffer.withUnsafeMutableBytes { dstRaw in
      indices.withUnsafeBytes { idxRaw in
        palette.withUnsafeBytes { palRaw in
          guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
                let idxPtr = idxRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
                let palPtr = palRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
          let maxW = min(rw, fbWidth - rx)
          let maxH = min(rh, fbHeight - ry)
          guard maxW > 0, maxH > 0 else { return }
          for y in 0..<maxH {
            let dstRow = ((ry + y) * fbWidth + rx) * 4
            let idxRow = y * strideBytes
            for x in 0..<maxW {
              let colorIdx: Int
              if twoColor {
                let b = idxPtr[idxRow + (x >> 3)]
                colorIdx = Int((b >> (7 - (x & 7))) & 1)
              } else {
                colorIdx = Int(idxPtr[idxRow + x])
              }
              let safeIdx = min(max(0, colorIdx), numColors - 1) * 3
              let dOff = dstRow + x * 4
              dst[dOff] = palPtr[safeIdx]
              dst[dOff + 1] = palPtr[safeIdx + 1]
              dst[dOff + 2] = palPtr[safeIdx + 2]
              dst[dOff + 3] = 255
            }
          }
        }
      }
    }
  }

  private func applyGradientRect(_ deltas: Data, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4,
          deltas.count >= rw * rh * 3 else { return }
    var prevRow = [Int](repeating: 0, count: rw * 3)
    var currRow = [Int](repeating: 0, count: rw * 3)
    framebuffer.withUnsafeMutableBytes { dstRaw in
      deltas.withUnsafeBytes { srcRaw in
        guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
              let src = srcRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        for y in 0..<rh {
          let dstY = ry + y
          for x in 0..<rw {
            for c in 0..<3 {
              let left = x > 0 ? currRow[(x - 1) * 3 + c] : 0
              let above = y > 0 ? prevRow[x * 3 + c] : 0
              let topLeft = (x > 0 && y > 0) ? prevRow[(x - 1) * 3 + c] : 0
              let est = max(0, min(255, left + above - topLeft))
              let val = (est + Int(src[(y * rw + x) * 3 + c])) & 0xFF
              currRow[x * 3 + c] = val
            }
            let dstX = rx + x
            if dstY >= 0, dstY < fbHeight, dstX >= 0, dstX < fbWidth {
              let dOff = (dstY * fbWidth + dstX) * 4
              dst[dOff] = UInt8(currRow[x * 3])
              dst[dOff + 1] = UInt8(currRow[x * 3 + 1])
              dst[dOff + 2] = UInt8(currRow[x * 3 + 2])
              dst[dOff + 3] = 255
            }
          }
          prevRow = currRow
        }
      }
    }
  }

  private func applyJpegRect(_ jpegData: Data, rx: Int, ry: Int, rw: Int, rh: Int) {
    guard rx >= 0, ry >= 0, rw > 0, rh > 0, fbWidth > 0, fbHeight > 0,
          framebuffer.count >= fbWidth * fbHeight * 4,
          let cgImage = UIImage(data: jpegData)?.cgImage else { return }
    var tile = Data(count: rw * rh * 4)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let drew = tile.withUnsafeMutableBytes { raw -> Bool in
      guard let ctx = CGContext(
        data: raw.baseAddress,
        width: rw,
        height: rh,
        bitsPerComponent: 8,
        bytesPerRow: rw * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
      ) else { return false }
      ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: rw, height: rh))
      return true
    }
    guard drew else { return }
    framebuffer.withUnsafeMutableBytes { dstRaw in
      tile.withUnsafeBytes { srcRaw in
        guard let dst = dstRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
              let src = srcRaw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
        let maxW = min(rw, fbWidth - rx)
        let maxH = min(rh, fbHeight - ry)
        guard maxW > 0, maxH > 0 else { return }
        for y in 0..<maxH {
          let dstRow = ((ry + y) * fbWidth + rx) * 4
          let srcRow = y * rw * 4
          for x in 0..<maxW {
            let sOff = srcRow + x * 4
            let dOff = dstRow + x * 4
            dst[dOff] = src[sOff]
            dst[dOff + 1] = src[sOff + 1]
            dst[dOff + 2] = src[sOff + 2]
            dst[dOff + 3] = 255
          }
        }
      }
    }
  }

  private func renderFramebuffer(force: Bool) {
    guard fbWidth > 0, fbHeight > 0 else { return }
    let now = CFAbsoluteTimeGetCurrent()
    if !force && (now - lastRenderAt) < (1.0 / 30.0) { return }
    lastRenderAt = now
    needsFlushFrame = false
    let snapshot = framebuffer
    let w = fbWidth
    let h = fbHeight
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let provider = CGDataProvider(data: snapshot as CFData),
          let cgImage = CGImage(
            width: w,
            height: h,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: w * 4,
            space: colorSpace,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
          ) else { return }
    let cb = onFrame
    Task { @MainActor in
      cb?(cgImage, w, h)
    }
  }

  private func readUInt8(from data: Data, at cursor: inout Int) throws -> UInt8 {
    guard cursor + 1 <= data.count else { throw MuseRfbParseError.needMoreData }
    let value = data[cursor]
    cursor += 1
    return value
  }

  private func readUInt16(from data: Data, at cursor: inout Int) throws -> UInt16 {
    guard cursor + 2 <= data.count else { throw MuseRfbParseError.needMoreData }
    let value = (UInt16(data[cursor]) << 8) | UInt16(data[cursor + 1])
    cursor += 2
    return value
  }

  private func readUInt32(from data: Data, at cursor: inout Int) throws -> UInt32 {
    guard cursor + 4 <= data.count else { throw MuseRfbParseError.needMoreData }
    let value = (UInt32(data[cursor]) << 24)
      | (UInt32(data[cursor + 1]) << 16)
      | (UInt32(data[cursor + 2]) << 8)
      | UInt32(data[cursor + 3])
    cursor += 4
    return value
  }

  private func readBytes(from data: Data, at cursor: inout Int, count: Int) throws -> Data {
    guard count >= 0 else { throw MuseRfbParseError.protocolViolation("无效字节长度") }
    guard cursor + count <= data.count else { throw MuseRfbParseError.needMoreData }
    let slice = data.subdata(in: cursor..<(cursor + count))
    cursor += count
    return slice
  }

  private func readCompactLength(from data: Data, at cursor: inout Int) throws -> Int {
    let b0 = Int(try readUInt8(from: data, at: &cursor))
    var len = b0 & 0x7F
    if (b0 & 0x80) != 0 {
      let b1 = Int(try readUInt8(from: data, at: &cursor))
      len |= (b1 & 0x7F) << 7
      if (b1 & 0x80) != 0 {
        let b2 = Int(try readUInt8(from: data, at: &cursor))
        len |= b2 << 14
      }
    }
    return len
  }
}

final class MuseCloudBrowserView: ExpoView {
  typealias StreamOpener = @Sendable (
    _ accountId: String,
    _ taskId: String,
    _ onChunk: @escaping @Sendable (Data) -> Void,
    _ onClosed: @escaping @Sendable (Error?) -> Void
  ) async throws -> MuseVncStreamHandle

  var accountId = ""
  var taskId = ""
  var viewOnly = true
  var interactionMode = "scroll"
  var reloadSignal = 0
  var streamOpener: StreamOpener?
  let onBrowserState = EventDispatcher()

  private let imageView = UIImageView()
  private var connectTask: Task<Void, Never>?
  private var reconnectTask: Task<Void, Never>?
  private var reconnectAttempt = 0
  private let maxReconnectAttempts = 6
  private var rfbClient: MuseRfbClient?
  private var chunkBuffer: MuseChunkBuffer?
  private var loadedKey = ""
  private var fbWidth = 0
  private var fbHeight = 0
  private var registeredTaskId = ""
  private var zoomScale: CGFloat = 1.0
  private var zoomOffset: CGPoint = .zero
  private var pinchStartScale: CGFloat = 1.0
  private var pinchStartOffset: CGPoint = .zero
  private var pinchAnchorInView: CGPoint = .zero

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = UIColor(red: 0.043, green: 0.059, blue: 0.090, alpha: 1.0)

    imageView.frame = bounds
    imageView.contentMode = .scaleAspectFit
    imageView.isUserInteractionEnabled = false
    imageView.backgroundColor = .clear
    addSubview(imageView)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    addGestureRecognizer(tap)

    let resetTap = UITapGestureRecognizer(target: self, action: #selector(handleTwoFingerTap(_:)))
    resetTap.numberOfTouchesRequired = 2
    addGestureRecognizer(resetTap)

    let pinch = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))
    addGestureRecognizer(pinch)

    let drag = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    drag.minimumNumberOfTouches = 1
    drag.maximumNumberOfTouches = 1
    addGestureRecognizer(drag)

    let scroll = UIPanGestureRecognizer(target: self, action: #selector(handleScrollPan(_:)))
    scroll.minimumNumberOfTouches = 2
    scroll.maximumNumberOfTouches = 2
    addGestureRecognizer(scroll)

    let longPress = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
    longPress.minimumPressDuration = 0.45
    addGestureRecognizer(longPress)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    imageView.bounds = CGRect(origin: .zero, size: bounds.size)
    imageView.center = CGPoint(x: bounds.midX, y: bounds.midY)
    applyZoomTransform()
  }

  deinit {
    connectTask?.cancel()
    reconnectTask?.cancel()
    chunkBuffer?.markClosed()
    rfbClient?.shutdown()
  }

  override func removeFromSuperview() {
    tearDownStream()
    if !registeredTaskId.isEmpty {
      MuseCloudBrowserRegistry.shared.unregister(self, taskId: registeredTaskId)
      registeredTaskId = ""
    }
    super.removeFromSuperview()
  }

  func update() {
    let cleanAccount = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanTask = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleanTask != registeredTaskId {
      if !registeredTaskId.isEmpty {
        MuseCloudBrowserRegistry.shared.unregister(self, taskId: registeredTaskId)
      }
      registeredTaskId = cleanTask
      if !cleanTask.isEmpty {
        MuseCloudBrowserRegistry.shared.register(self, taskId: cleanTask)
      }
    }
    guard !cleanAccount.isEmpty, !cleanTask.isEmpty, let opener = streamOpener else {
      tearDownStream()
      loadedKey = ""
      return
    }
    let nextKey = "\(cleanAccount)::\(cleanTask)::\(reloadSignal)"
    guard nextKey != loadedKey else { return }
    loadedKey = nextKey
    reconnectAttempt = 0
    startStream(accountId: cleanAccount, taskId: cleanTask, opener: opener)
  }

  func sendTextInput(_ text: String) {
    guard !text.isEmpty, !viewOnly else { return }
    rfbClient?.sendText(text)
  }

  func sendKeysym(_ keysym: UInt32) {
    guard !viewOnly else { return }
    rfbClient?.sendKey(down: true, keysym: keysym)
    rfbClient?.sendKey(down: false, keysym: keysym)
  }

  private func tearDownStream(cancelReconnect: Bool = true) {
    if cancelReconnect {
      reconnectTask?.cancel()
      reconnectTask = nil
      imageView.image = nil
    }
    connectTask?.cancel()
    connectTask = nil
    chunkBuffer?.markClosed()
    chunkBuffer = nil
    rfbClient?.shutdown()
    rfbClient = nil
  }

  private func scheduleReconnectOrError(
    currentKey: String,
    accountId: String,
    taskId: String,
    opener: @escaping StreamOpener,
    errorMessage: String?
  ) {
    guard loadedKey == currentKey else { return }
    if reconnectAttempt < maxReconnectAttempts {
      reconnectAttempt += 1
      let delayNs: UInt64
      switch reconnectAttempt {
      case 1: delayNs = 1_000_000_000
      case 2: delayNs = 2_000_000_000
      case 3: delayNs = 3_000_000_000
      case 4: delayNs = 4_000_000_000
      default: delayNs = 5_000_000_000
      }
      onBrowserState(["state": "connecting", "hasVideo": imageView.image != nil, "title": ""])
      reconnectTask?.cancel()
      reconnectTask = Task { @MainActor [weak self] in
        try? await Task.sleep(nanoseconds: delayNs)
        guard let self, !Task.isCancelled, self.loadedKey == currentKey else { return }
        self.startStream(accountId: accountId, taskId: taskId, opener: opener, preserveFrame: true)
      }
      return
    }
    onBrowserState([
      "state": "error",
      "hasVideo": false,
      "message": errorMessage ?? "云端浏览器连接已断开，请点击刷新重试。",
    ])
  }

  private func startStream(accountId: String, taskId: String, opener: @escaping StreamOpener, preserveFrame: Bool = false) {
    tearDownStream(cancelReconnect: !preserveFrame)
    onBrowserState(["state": "connecting", "hasVideo": preserveFrame && imageView.image != nil, "title": ""])
    let currentKey = loadedKey
    let buffer = MuseChunkBuffer()
    chunkBuffer = buffer

    connectTask = Task { @MainActor [weak self] in
      guard let self else { return }
      do {
        let handle = try await opener(
          accountId,
          taskId,
          { chunk in
            buffer.push(chunk)
          },
          { [weak self] err in
            buffer.markClosed()
            Task { @MainActor [weak self] in
              guard let self, self.loadedKey == currentKey else { return }
              if let err {
                self.scheduleReconnectOrError(
                  currentKey: currentKey,
                  accountId: accountId,
                  taskId: taskId,
                  opener: opener,
                  errorMessage: err.localizedDescription
                )
              } else {
                // Gateway/proxy WebSockets often close cleanly on idle; silently reconnect instead of dropping the view.
                self.scheduleReconnectOrError(
                  currentKey: currentKey,
                  accountId: accountId,
                  taskId: taskId,
                  opener: opener,
                  errorMessage: nil
                )
              }
            }
          }
        )
        if Task.isCancelled || self.loadedKey != currentKey {
          buffer.markClosed()
          handle.close()
          return
        }
        let client = MuseRfbClient(
          send: handle.send,
          close: handle.close,
          onState: { [weak self] state, w, h, message in
            guard let self, self.loadedKey == currentKey else { return }
            self.fbWidth = w
            self.fbHeight = h
            var payload: [String: Any] = [
              "state": state,
              "hasVideo": state == "streaming",
              "width": w,
              "height": h,
            ]
            if let message, !message.isEmpty {
              payload["message"] = message
            }
            self.onBrowserState(payload)
          },
          onFrame: { [weak self] cgImage, w, h in
            guard let self, self.loadedKey == currentKey else { return }
            self.reconnectAttempt = 0
            self.fbWidth = w
            self.fbHeight = h
            self.imageView.image = UIImage(cgImage: cgImage)
          }
        )
        self.rfbClient = client
        buffer.attach(client)
      } catch {
        buffer.markClosed()
        if Task.isCancelled || self.loadedKey != currentKey { return }
        self.scheduleReconnectOrError(
          currentKey: currentKey,
          accountId: accountId,
          taskId: taskId,
          opener: opener,
          errorMessage: error.localizedDescription
        )
      }
    }
  }

  private func applyZoomTransform() {
    let clampedScale = max(1.0, min(4.0, zoomScale))
    zoomScale = clampedScale
    if clampedScale <= 1.01 {
      zoomScale = 1.0
      zoomOffset = .zero
      imageView.transform = .identity
      return
    }
    let maxOffsetX = max(0, bounds.width * (clampedScale - 1.0) * 0.5)
    let maxOffsetY = max(0, bounds.height * (clampedScale - 1.0) * 0.5)
    zoomOffset = CGPoint(
      x: max(-maxOffsetX, min(maxOffsetX, zoomOffset.x)),
      y: max(-maxOffsetY, min(maxOffsetY, zoomOffset.y))
    )
    imageView.transform = CGAffineTransform(translationX: zoomOffset.x, y: zoomOffset.y)
      .scaledBy(x: clampedScale, y: clampedScale)
  }

  private func framebufferPoint(for viewPoint: CGPoint) -> (x: Int, y: Int)? {
    guard fbWidth > 0, fbHeight > 0, bounds.width > 0, bounds.height > 0 else { return nil }
    let viewW = bounds.width
    let viewH = bounds.height
    let centerX = viewW * 0.5
    let centerY = viewH * 0.5
    let localPoint = CGPoint(
      x: centerX + (viewPoint.x - centerX - zoomOffset.x) / max(1.0, zoomScale),
      y: centerY + (viewPoint.y - centerY - zoomOffset.y) / max(1.0, zoomScale)
    )
    let fbW = CGFloat(fbWidth)
    let fbH = CGFloat(fbHeight)
    let scale = min(viewW / fbW, viewH / fbH)
    let drawW = fbW * scale
    let drawH = fbH * scale
    let originX = (viewW - drawW) * 0.5
    let originY = (viewH - drawH) * 0.5
    let relX = (localPoint.x - originX) / max(1, drawW)
    let relY = (localPoint.y - originY) / max(1, drawH)
    guard relX.isFinite, relY.isFinite, relX >= 0, relX <= 1, relY >= 0, relY <= 1 else { return nil }
    let fx = max(0, min(fbWidth - 1, Int(round(relX * CGFloat(fbWidth - 1)))))
    let fy = max(0, min(fbHeight - 1, Int(round(relY * CGFloat(fbHeight - 1)))))
    return (fx, fy)
  }

  @objc private func handlePinch(_ recognizer: UIPinchGestureRecognizer) {
    switch recognizer.state {
    case .began:
      pinchStartScale = zoomScale
      pinchStartOffset = zoomOffset
      pinchAnchorInView = recognizer.location(in: self)
    case .changed:
      let targetScale = max(1.0, min(4.0, pinchStartScale * recognizer.scale))
      let scaleRatio = targetScale / max(1.0, pinchStartScale)
      let center = CGPoint(x: bounds.midX, y: bounds.midY)
      let anchorDx = pinchAnchorInView.x - center.x
      let anchorDy = pinchAnchorInView.y - center.y
      zoomScale = targetScale
      zoomOffset = CGPoint(
        x: anchorDx * (1.0 - scaleRatio) + pinchStartOffset.x * scaleRatio,
        y: anchorDy * (1.0 - scaleRatio) + pinchStartOffset.y * scaleRatio
      )
      applyZoomTransform()
    case .ended, .cancelled, .failed:
      if zoomScale < 1.05 {
        zoomScale = 1.0
        zoomOffset = .zero
      }
      applyZoomTransform()
    default:
      break
    }
  }

  @objc private func handleTwoFingerTap(_ recognizer: UITapGestureRecognizer) {
    guard recognizer.state == .ended else { return }
    zoomScale = 1.0
    zoomOffset = .zero
    UIView.animate(withDuration: 0.18) {
      self.applyZoomTransform()
    }
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    guard !viewOnly, recognizer.state == .ended else { return }
    let pt = recognizer.location(in: self)
    guard let mapped = framebufferPoint(for: pt) else { return }
    rfbClient?.sendPointer(mask: 1, x: mapped.x, y: mapped.y)
    rfbClient?.sendPointer(mask: 0, x: mapped.x, y: mapped.y)
  }

  @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard !viewOnly, recognizer.state == .began else { return }
    let pt = recognizer.location(in: self)
    guard let mapped = framebufferPoint(for: pt) else { return }
    let impact = UIImpactFeedbackGenerator(style: .medium)
    impact.impactOccurred()
    rfbClient?.sendPointer(mask: 4, x: mapped.x, y: mapped.y)
    rfbClient?.sendPointer(mask: 0, x: mapped.x, y: mapped.y)
  }

  private func sendWheelDelta(delta: CGPoint, at mapped: (x: Int, y: Int)) {
    if abs(delta.y) >= 3 {
      let wheelMask: UInt8 = delta.y > 0 ? 8 : 16
      let steps = min(3, max(1, Int(abs(delta.y) / 14)))
      for _ in 0..<steps {
        rfbClient?.sendPointer(mask: wheelMask, x: mapped.x, y: mapped.y)
        rfbClient?.sendPointer(mask: 0, x: mapped.x, y: mapped.y)
      }
    }
    if abs(delta.x) >= 6 {
      let horizMask: UInt8 = delta.x > 0 ? 32 : 64
      rfbClient?.sendPointer(mask: horizMask, x: mapped.x, y: mapped.y)
      rfbClient?.sendPointer(mask: 0, x: mapped.x, y: mapped.y)
    }
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    if viewOnly {
      guard zoomScale > 1.01, recognizer.state == .changed else { return }
      let delta = recognizer.translation(in: self)
      recognizer.setTranslation(.zero, in: self)
      zoomOffset = CGPoint(x: zoomOffset.x + delta.x, y: zoomOffset.y + delta.y)
      applyZoomTransform()
      return
    }
    let pt = recognizer.location(in: self)
    guard let mapped = framebufferPoint(for: pt) else { return }
    if interactionMode != "drag" {
      guard recognizer.state == .changed else { return }
      let delta = recognizer.translation(in: self)
      guard abs(delta.x) >= 3 || abs(delta.y) >= 3 else { return }
      recognizer.setTranslation(.zero, in: self)
      sendWheelDelta(delta: delta, at: mapped)
      return
    }
    switch recognizer.state {
    case .began, .changed:
      rfbClient?.sendPointer(mask: 1, x: mapped.x, y: mapped.y)
    case .ended, .cancelled, .failed:
      rfbClient?.sendPointer(mask: 0, x: mapped.x, y: mapped.y)
    default:
      break
    }
  }

  @objc private func handleScrollPan(_ recognizer: UIPanGestureRecognizer) {
    guard recognizer.state == .changed else { return }
    let delta = recognizer.translation(in: self)
    recognizer.setTranslation(.zero, in: self)
    if zoomScale > 1.01 {
      zoomOffset = CGPoint(x: zoomOffset.x + delta.x, y: zoomOffset.y + delta.y)
      applyZoomTransform()
      return
    }
    guard !viewOnly else { return }
    let pt = recognizer.location(in: self)
    guard let mapped = framebufferPoint(for: pt) else { return }
    sendWheelDelta(delta: delta, at: mapped)
  }
}
