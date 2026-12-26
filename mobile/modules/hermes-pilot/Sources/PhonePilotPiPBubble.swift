import AVFoundation
import AVKit
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import UIKit

/// Compact Picture-in-Picture floating status bubble for Phone Pilot (inspired by MuseDive's AgentBubble).
/// Automatically floats above other apps on iOS 17 when Hermes Bot moves to the background, displays live
/// step status, and triggers an immediate emergency stop when the user taps Pause in the PiP window.
@MainActor
final class PhonePilotPiPBubble: NSObject {
  static let shared = PhonePilotPiPBubble()

  private static let frameSize = CGSize(width: 560, height: 224)

  private final class DisplayLayerHostView: UIView {
    override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }
    var displayLayer: AVSampleBufferDisplayLayer {
      // Safe because layerClass is AVSampleBufferDisplayLayer.
      layer as? AVSampleBufferDisplayLayer ?? AVSampleBufferDisplayLayer()
    }
  }

  var onStopRequested: (() -> Void)?

  private var hostView: DisplayLayerHostView?
  private var pipController: AVPictureInPictureController?
  private var pixelBufferPool: CVPixelBufferPool?
  private var pulseTimer: Timer?
  private var pulsePhase = false

  private var isActive = false
  private var currentTitle = "Muse Pilot"
  private var currentDetail = "准备中…"
  private var currentState = "running"

  private override init() {
    super.init()
  }

  private func ensurePool() -> CVPixelBufferPool? {
    if let existing = pixelBufferPool { return existing }
    let attrs: [CFString: Any] = [
      kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey: Int(Self.frameSize.width),
      kCVPixelBufferHeightKey: Int(Self.frameSize.height),
      kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary,
      kCVPixelBufferCGBitmapContextCompatibilityKey: true,
    ]
    var pool: CVPixelBufferPool?
    if CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attrs as CFDictionary, &pool) == kCVReturnSuccess {
      pixelBufferPool = pool
    }
    return pixelBufferPool
  }

  private func activeKeyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .sorted { lhs, rhs in
        let lActive = lhs.activationState == .foregroundActive ? 1 : 0
        let rActive = rhs.activationState == .foregroundActive ? 1 : 0
        return lActive > rActive
      }
    for scene in scenes {
      if let key = scene.windows.first(where: { $0.isKeyWindow }) {
        return key
      }
      if let first = scene.windows.first {
        return first
      }
    }
    return nil
  }

  @discardableResult
  func start(title: String, detail: String, state: String) -> Bool {
    guard AVPictureInPictureController.isPictureInPictureSupported() else {
      return false
    }

    currentTitle = title.isEmpty ? "Muse Pilot" : title
    currentDetail = detail.isEmpty ? "正在接管屏幕…" : detail
    currentState = state.isEmpty ? "running" : state
    isActive = true

    // Keep audio session compatible with PiP without touching an active WebRTC voice call.
    let session = AVAudioSession.sharedInstance()
    if session.category != .playAndRecord {
      if session.category != .playback || !session.categoryOptions.contains(.mixWithOthers) {
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      }
      try? session.setActive(true, options: [])
    }

    if hostView == nil {
      let view = DisplayLayerHostView(frame: CGRect(x: 0, y: 0, width: 2, height: 1))
      view.isUserInteractionEnabled = false
      view.alpha = 0.01
      view.backgroundColor = .clear
      view.displayLayer.videoGravity = .resizeAspect
      hostView = view
    }

    if let view = hostView, view.superview == nil, let window = activeKeyWindow() {
      window.addSubview(view)
    }

    if pipController == nil, let view = hostView {
      let contentSource = AVPictureInPictureController.ContentSource(
        sampleBufferDisplayLayer: view.displayLayer,
        playbackDelegate: self
      )
      let controller = AVPictureInPictureController(contentSource: contentSource)
      controller.delegate = self
      controller.canStartPictureInPictureAutomaticallyFromInline = true
      controller.requiresLinearPlayback = true
      pipController = controller
    }

    renderAndEnqueue()
    pipController?.invalidatePlaybackState()

    pulseTimer?.invalidate()
    pulseTimer = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: true) { [weak self] _ in
      Task { @MainActor in
        guard let self, self.isActive else { return }
        self.pulsePhase.toggle()
        self.renderAndEnqueue()
      }
    }

    return true
  }

  func update(title: String, detail: String, state: String) -> Bool {
    if !title.isEmpty { currentTitle = title }
    if !detail.isEmpty { currentDetail = detail }
    if !state.isEmpty { currentState = state }
    guard isActive else { return false }
    renderAndEnqueue()
    pipController?.invalidatePlaybackState()
    return true
  }

  func stop() {
    isActive = false
    pulseTimer?.invalidate()
    pulseTimer = nil
    if let controller = pipController {
      controller.canStartPictureInPictureAutomaticallyFromInline = false
      if controller.isPictureInPictureActive {
        controller.stopPictureInPicture()
      }
      controller.delegate = nil
    }
    pipController = nil
    if let view = hostView {
      view.displayLayer.flushAndRemoveImage()
      view.removeFromSuperview()
    }
    hostView = nil
    pixelBufferPool = nil
  }

  private func lampColor(for state: String) -> UIColor {
    switch state.lowercased() {
    case "waiting_user":
      return UIColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 1.0)
    case "done":
      return UIColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 1.0)
    case "error":
      return UIColor(red: 0.94, green: 0.27, blue: 0.27, alpha: 1.0)
    default:
      return UIColor(red: 0.23, green: 0.51, blue: 0.96, alpha: 1.0)
    }
  }

  private func badgeText(for state: String) -> String {
    switch state.lowercased() {
    case "waiting_user": return "待确认"
    case "done": return "已完成"
    case "error": return "已中断"
    default: return "接管中"
    }
  }

  private func renderAndEnqueue() {
    guard let view = hostView, let sample = makeSampleBuffer() else { return }
    let layer = view.displayLayer
    if layer.status == .failed {
      layer.flush()
    }
    layer.enqueue(sample)
  }

  private func makeSampleBuffer() -> CMSampleBuffer? {
    guard let pool = ensurePool() else { return nil }
    var pixelBufferOpt: CVPixelBuffer?
    guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBufferOpt) == kCVReturnSuccess,
          let pixelBuffer = pixelBufferOpt
    else {
      return nil
    }

    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    let width = Int(Self.frameSize.width)
    let height = Int(Self.frameSize.height)
    let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
    let context = CGContext(
      data: CVPixelBufferGetBaseAddress(pixelBuffer),
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: bitmapInfo
    )
    if let ctx = context {
      ctx.translateBy(x: 0, y: Self.frameSize.height)
      ctx.scaleBy(x: 1, y: -1)
      UIGraphicsPushContext(ctx)
      drawCard(in: ctx, size: Self.frameSize)
      UIGraphicsPopContext()
    }
    CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
    guard context != nil else { return nil }

    var formatDesc: CMVideoFormatDescription?
    guard CMVideoFormatDescriptionCreateForImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: pixelBuffer,
      formatDescriptionOut: &formatDesc
    ) == noErr, let format = formatDesc else {
      return nil
    }

    var timing = CMSampleTimingInfo(
      duration: CMTime(value: 1, timescale: 30),
      presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
      decodeTimeStamp: .invalid
    )
    var sampleBuffer: CMSampleBuffer?
    guard CMSampleBufferCreateReadyWithImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: pixelBuffer,
      formatDescription: format,
      sampleTiming: &timing,
      sampleBufferOut: &sampleBuffer
    ) == noErr, let sample = sampleBuffer else {
      return nil
    }

    if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true),
       CFArrayGetCount(attachments) > 0,
       let rawDict = CFArrayGetValueAtIndex(attachments, 0),
       let trueVal = kCFBooleanTrue {
      let dict = Unmanaged<CFMutableDictionary>.fromOpaque(rawDict).takeUnretainedValue()
      CFDictionarySetValue(
        dict,
        Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
        Unmanaged.passUnretained(trueVal).toOpaque()
      )
    }

    return sample
  }

  private func drawCard(in ctx: CGContext, size: CGSize) {
    // Deep minimalist obsidian surface.
    UIColor(red: 0.075, green: 0.082, blue: 0.102, alpha: 1.0).setFill()
    ctx.fill(CGRect(origin: .zero, size: size))

    let cardRect = CGRect(x: 12, y: 12, width: size.width - 24, height: size.height - 24)
    let cardPath = UIBezierPath(roundedRect: cardRect, cornerRadius: 28)
    UIColor(red: 0.11, green: 0.12, blue: 0.15, alpha: 1.0).setFill()
    cardPath.fill()
    UIColor(white: 1.0, alpha: 0.10).setStroke()
    cardPath.lineWidth = 2
    cardPath.stroke()

    let lamp = lampColor(for: currentState)
    let haloAlpha: CGFloat = pulsePhase ? 0.34 : 0.16
    let haloRadius: CGFloat = pulsePhase ? 22 : 17
    let dotCenter = CGPoint(x: 48, y: 56)

    lamp.withAlphaComponent(haloAlpha).setFill()
    UIBezierPath(
      ovalIn: CGRect(
        x: dotCenter.x - haloRadius,
        y: dotCenter.y - haloRadius,
        width: haloRadius * 2,
        height: haloRadius * 2
      )
    ).fill()

    lamp.setFill()
    UIBezierPath(
      ovalIn: CGRect(x: dotCenter.x - 10, y: dotCenter.y - 10, width: 20, height: 20)
    ).fill()

    // Title
    let titleAttrs: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 28, weight: .bold),
      .foregroundColor: UIColor.white,
    ]
    let titleStr = NSString(string: String(currentTitle.prefix(24)))
    titleStr.draw(in: CGRect(x: 78, y: 38, width: 320, height: 36), withAttributes: titleAttrs)

    // Right status pill
    let badge = badgeText(for: currentState)
    let pillRect = CGRect(x: size.width - 142, y: 36, width: 108, height: 38)
    let pillPath = UIBezierPath(roundedRect: pillRect, cornerRadius: 19)
    lamp.withAlphaComponent(0.22).setFill()
    pillPath.fill()
    let pillStyle = NSMutableParagraphStyle()
    pillStyle.alignment = .center
    let pillAttrs: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 20, weight: .semibold),
      .foregroundColor: lamp,
      .paragraphStyle: pillStyle,
    ]
    NSString(string: badge).draw(in: CGRect(x: pillRect.minX, y: pillRect.minY + 6, width: pillRect.width, height: 28), withAttributes: pillAttrs)

    // Main live detail (2 lines)
    let detailStyle = NSMutableParagraphStyle()
    detailStyle.lineBreakMode = .byTruncatingTail
    detailStyle.lineSpacing = 4
    let detailAttrs: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 25, weight: .medium),
      .foregroundColor: UIColor(white: 0.90, alpha: 1.0),
      .paragraphStyle: detailStyle,
    ]
    let cleanDetail = currentDetail.replacingOccurrences(of: "\n", with: " ")
    NSString(string: String(cleanDetail.prefix(48))).draw(
      in: CGRect(x: 34, y: 92, width: size.width - 68, height: 70),
      withAttributes: detailAttrs
    )

    // Footer hint
    let hintAttrs: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 18, weight: .regular),
      .foregroundColor: UIColor(white: 0.56, alpha: 1.0),
    ]
    let hint = currentState.lowercased() == "waiting_user"
      ? "请切回 Hermes Bot 确认，或点 ⏸ 停止"
      : "点画中画 ⏸ 按钮可立即紧急停止"
    NSString(string: hint).draw(in: CGRect(x: 34, y: size.height - 46, width: size.width - 68, height: 26), withAttributes: hintAttrs)
  }
}

extension PhonePilotPiPBubble: AVPictureInPictureSampleBufferPlaybackDelegate {
  nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController, setPlaying playing: Bool) {
    if !playing {
      Task { @MainActor in
        guard self.isActive else { return }
        self.onStopRequested?()
      }
    }
  }

  nonisolated func pictureInPictureControllerTimeRangeForPlayback(_ controller: AVPictureInPictureController) -> CMTimeRange {
    CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity)
  }

  nonisolated func pictureInPictureControllerIsPlaybackPaused(_ controller: AVPictureInPictureController) -> Bool {
    false
  }

  nonisolated func pictureInPictureController(
    _ controller: AVPictureInPictureController,
    didTransitionToRenderSize newRenderSize: CMVideoDimensions
  ) {}

  nonisolated func pictureInPictureController(
    _ controller: AVPictureInPictureController,
    skipByInterval skipInterval: CMTime,
    completion completionHandler: @escaping @Sendable () -> Void
  ) {
    completionHandler()
  }
}

extension PhonePilotPiPBubble: AVPictureInPictureControllerDelegate {
  nonisolated func pictureInPictureControllerDidStopPictureInPicture(_ controller: AVPictureInPictureController) {
    // Allow user to dismiss PiP visually without killing background task unless they hit Pause,
    // while pausing the hidden frame pump timer to stop allocating CVPixelBuffers.
    Task { @MainActor [weak self] in
      self?.pulseTimer?.invalidate()
      self?.pulseTimer = nil
    }
  }
}
