import AVFoundation
import CoreGraphics
import Foundation
import Intents
import UIKit
import UserNotifications

public struct HermesNotificationAvatarSpec: Sendable {
  public let style: String
  public let provider: String
  public let shape: String
  public let colorHex: String
  public let imageUri: String
  public let videoUri: String

  public init(
    style: String = "bloub",
    provider: String = "",
    shape: String = "cercle",
    colorHex: String = "#8b5cf6",
    imageUri: String = "",
    videoUri: String = ""
  ) {
    self.style = style
    self.provider = provider
    self.shape = shape
    self.colorHex = colorHex
    self.imageUri = imageUri
    self.videoUri = videoUri
  }
}

public enum HermesCommunicationNotifier {
  private static let avatarPixelSize: CGFloat = 192

  public static func present(
    identifier: String,
    title: String,
    body: String,
    senderId: String,
    senderName: String,
    threadId: String,
    groupName: String?,
    routingData: [String: String],
    avatar: HermesNotificationAvatarSpec,
    fallbackMuseImage: UIImage?
  ) async throws -> Bool {
    let cleanIdentifier = identifier.trimmingCharacters(in: .whitespacesAndNewlines)
    let effectiveIdentifier = cleanIdentifier.isEmpty ? "hermes-reply-\(Int(Date().timeIntervalSince1970 * 1000))" : cleanIdentifier
    let cleanSenderName = senderName.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let effectiveSenderName = cleanSenderName.isEmpty ? (cleanTitle.isEmpty ? "Hermes Bot" : cleanTitle) : cleanSenderName
    let effectiveSenderId = senderId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? effectiveSenderName : senderId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanGroup = groupName?.trimmingCharacters(in: .whitespacesAndNewlines)
    let hasGroup = cleanGroup?.isEmpty == false

    let content = UNMutableNotificationContent()
    if let cleanGroup, !cleanGroup.isEmpty {
      content.title = cleanGroup
      content.subtitle = effectiveSenderName
    } else {
      content.title = cleanTitle.isEmpty ? effectiveSenderName : cleanTitle
    }
    content.body = body
    content.sound = .default
    if #available(iOS 15.0, *) {
      content.interruptionLevel = .active
    }
    let cleanThread = threadId.trimmingCharacters(in: .whitespacesAndNewlines)
    if !cleanThread.isEmpty {
      content.threadIdentifier = cleanThread
    }
    content.userInfo = routingData

    let pngData = renderAvatarPngData(avatar: avatar, fallbackMuseImage: fallbackMuseImage)
    let inImage = pngData.map { INImage(imageData: $0) }
    let handle = INPersonHandle(value: effectiveSenderId, type: .unknown)
    let sender = INPerson(
      personHandle: handle,
      nameComponents: nil,
      displayName: effectiveSenderName,
      image: inImage,
      contactIdentifier: nil,
      customIdentifier: effectiveSenderId,
      isMe: false,
      suggestionType: .none
    )

    let speakableGroup = (hasGroup ? cleanGroup : nil).map { INSpeakableString(spokenPhrase: $0) }
    let intent = INSendMessageIntent(
      recipients: nil,
      outgoingMessageType: .outgoingMessageText,
      content: body,
      speakableGroupName: speakableGroup,
      conversationIdentifier: cleanThread.isEmpty ? effectiveSenderId : cleanThread,
      serviceName: nil,
      sender: sender,
      attachments: nil
    )
    if let inImage {
      if hasGroup {
        intent.setImage(inImage, forParameterNamed: \.speakableGroupName)
      }
      intent.setImage(inImage, forParameterNamed: \.sender)
    }

    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    try? await interaction.donate()

    let finalContent = (try? content.updating(from: intent)) ?? content
    do {
      let request = UNNotificationRequest(identifier: effectiveIdentifier, content: finalContent, trigger: nil)
      try await UNUserNotificationCenter.current().add(request)
      return true
    } catch {
      let fallbackRequest = UNNotificationRequest(identifier: effectiveIdentifier, content: content, trigger: nil)
      try await UNUserNotificationCenter.current().add(fallbackRequest)
      return true
    }
  }

  @MainActor
  private static var replyBackgroundTaskId: UIBackgroundTaskIdentifier = .invalid
  @MainActor
  private static var silentKeepAlivePlayer: AVAudioPlayer?

  private static func makeSilentKeepAliveWavData() -> Data {
    let sampleRate: UInt32 = 48000
    let dataSize: UInt32 = sampleRate * 2
    let chunkSize: UInt32 = 36 + dataSize
    let byteRate: UInt32 = sampleRate * 2
    func le32(_ v: UInt32) -> [UInt8] {
      [UInt8(v & 0xFF), UInt8((v >> 8) & 0xFF), UInt8((v >> 16) & 0xFF), UInt8((v >> 24) & 0xFF)]
    }
    var bytes: [UInt8] = []
    bytes.append(contentsOf: Array("RIFF".utf8))
    bytes.append(contentsOf: le32(chunkSize))
    bytes.append(contentsOf: Array("WAVE".utf8))
    bytes.append(contentsOf: Array("fmt ".utf8))
    bytes.append(contentsOf: le32(16))
    bytes.append(contentsOf: [1, 0, 1, 0])
    bytes.append(contentsOf: le32(sampleRate))
    bytes.append(contentsOf: le32(byteRate))
    bytes.append(contentsOf: [2, 0, 16, 0])
    bytes.append(contentsOf: Array("data".utf8))
    bytes.append(contentsOf: le32(dataSize))
    bytes.append(contentsOf: [UInt8](repeating: 0, count: Int(dataSize)))
    return Data(bytes)
  }

  @MainActor
  public static func beginBackgroundReplyTask() -> Bool {
    if replyBackgroundTaskId == .invalid {
      var taskId: UIBackgroundTaskIdentifier = .invalid
      taskId = UIApplication.shared.beginBackgroundTask(withName: "HermesPendingReply") {
        Task { @MainActor in
          if taskId != .invalid {
            UIApplication.shared.endBackgroundTask(taskId)
          }
          if replyBackgroundTaskId == taskId {
            replyBackgroundTaskId = .invalid
          }
        }
      }
      replyBackgroundTaskId = taskId
    }

    let session = AVAudioSession.sharedInstance()
    // Never disturb an active Muse / Cue WebRTC voice call (.playAndRecord).
    if session.category != .playAndRecord {
      if session.category != .playback || !session.categoryOptions.contains(.mixWithOthers) {
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      }
      try? session.setActive(true, options: [])
      if silentKeepAlivePlayer == nil, let player = try? AVAudioPlayer(data: makeSilentKeepAliveWavData()) {
        player.numberOfLoops = -1
        // Non-zero volume with zero-sample PCM keeps iOS 17 background execution alive without any audible output.
        player.volume = 0.01
        player.prepareToPlay()
        silentKeepAlivePlayer = player
      }
      if silentKeepAlivePlayer?.isPlaying == false {
        silentKeepAlivePlayer?.play()
      }
    }

    return replyBackgroundTaskId != .invalid || silentKeepAlivePlayer?.isPlaying == true
  }

  @MainActor
  public static func endBackgroundReplyTask() {
    silentKeepAlivePlayer?.stop()
    silentKeepAlivePlayer = nil
    let taskId = replyBackgroundTaskId
    replyBackgroundTaskId = .invalid
    if taskId != .invalid {
      UIApplication.shared.endBackgroundTask(taskId)
    }
  }

  private static func renderAvatarPngData(
    avatar: HermesNotificationAvatarSpec,
    fallbackMuseImage: UIImage?
  ) -> Data? {
    let style = avatar.style.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let provider = avatar.provider.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

    if style == "muse-live" || (provider == "muse" && (!avatar.imageUri.isEmpty || !avatar.videoUri.isEmpty)) {
      let resolved = loadLocalOrDataImage(avatar.imageUri)
        ?? extractVideoFirstFrame(avatar.videoUri)
        ?? fallbackMuseImage
      if let resolved {
        return renderSquareImage(resolved, backgroundColor: UIColor(red: 0.945, green: 0.922, blue: 0.878, alpha: 1))
      }
      return renderMuseBrandGlyph()
    }

    if style == "brand" {
      if provider == "cue" {
        return renderCueBrandGlyph()
      }
      if provider == "muse" {
        if let resolved = loadLocalOrDataImage(avatar.imageUri) ?? fallbackMuseImage {
          return renderSquareImage(resolved, backgroundColor: UIColor(red: 0.945, green: 0.922, blue: 0.878, alpha: 1))
        }
        return renderMuseBrandGlyph()
      }
    }

    return renderBloubAvatar(shape: avatar.shape, colorHex: avatar.colorHex)
  }

  private static func loadLocalOrDataImage(_ rawUri: String) -> UIImage? {
    let clean = rawUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return nil }
    if clean.hasPrefix("data:image/") {
      guard let commaIndex = clean.firstIndex(of: ",") else { return nil }
      let header = clean[..<commaIndex].lowercased()
      guard header.contains(";base64") else { return nil }
      let payload = String(clean[clean.index(after: commaIndex)...])
      guard let data = Data(base64Encoded: payload, options: .ignoreUnknownCharacters) else { return nil }
      return UIImage(data: data)
    }
    if let url = URL(string: clean), url.isFileURL {
      return UIImage(contentsOfFile: url.path)
    }
    if clean.hasPrefix("/") {
      return UIImage(contentsOfFile: clean)
    }
    return nil
  }

  private static func extractVideoFirstFrame(_ rawUri: String) -> UIImage? {
    let clean = rawUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return nil }
    let fileUrl: URL?
    if let url = URL(string: clean), url.isFileURL {
      fileUrl = url
    } else if clean.hasPrefix("/") {
      fileUrl = URL(fileURLWithPath: clean)
    } else {
      fileUrl = nil
    }
    guard let url = fileUrl else { return nil }
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 256, height: 256)
    guard let cgImage = try? generator.copyCGImage(at: .zero, actualTime: nil) else { return nil }
    return UIImage(cgImage: cgImage)
  }

  private static func renderSquareImage(_ image: UIImage, backgroundColor: UIColor) -> Data? {
    let size = CGSize(width: avatarPixelSize, height: avatarPixelSize)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    let output = renderer.image { ctx in
      backgroundColor.setFill()
      ctx.fill(CGRect(origin: .zero, size: size))
      let imgSize = image.size
      guard imgSize.width > 0, imgSize.height > 0 else { return }
      let scale = max(size.width / imgSize.width, size.height / imgSize.height)
      let drawWidth = imgSize.width * scale
      let drawHeight = imgSize.height * scale
      let drawRect = CGRect(
        x: (size.width - drawWidth) / 2,
        y: (size.height - drawHeight) / 2,
        width: drawWidth,
        height: drawHeight
      )
      image.draw(in: drawRect)
    }
    return output.pngData()
  }

  private static func renderCueBrandGlyph() -> Data? {
    let size = CGSize(width: avatarPixelSize, height: avatarPixelSize)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    let output = renderer.image { ctx in
      let cg = ctx.cgContext
      UIColor(red: 0.910, green: 0.945, blue: 1.0, alpha: 1).setFill()
      cg.fill(CGRect(origin: .zero, size: size))

      let scale = avatarPixelSize / 32.0
      cg.saveGState()
      cg.scaleBy(x: scale, y: scale)

      // Top chat pill crest matching CueGlyph
      let pillPath = UIBezierPath(roundedRect: CGRect(x: 10, y: 3.4, width: 12, height: 5.0), cornerRadius: 2.5)
      UIColor(red: 0.859, green: 0.918, blue: 0.996, alpha: 1).setFill()
      pillPath.fill()
      UIColor(red: 0.145, green: 0.388, blue: 0.922, alpha: 1).setFill()
      for dotX in [13.5, 16.0, 18.5] {
        UIBezierPath(ovalIn: CGRect(x: dotX - 1.0, y: 4.9, width: 2.0, height: 2.0)).fill()
      }

      // Main Cue mascot body clipped with blue gradient
      let body = UIBezierPath()
      body.move(to: CGPoint(x: 7.5, y: 13.5))
      body.addCurve(to: CGPoint(x: 11.7, y: 9.5), controlPoint1: CGPoint(x: 7.5, y: 11.2), controlPoint2: CGPoint(x: 9.4, y: 9.5))
      body.addLine(to: CGPoint(x: 20.3, y: 9.5))
      body.addCurve(to: CGPoint(x: 24.5, y: 13.5), controlPoint1: CGPoint(x: 22.6, y: 9.5), controlPoint2: CGPoint(x: 24.5, y: 11.2))
      body.addLine(to: CGPoint(x: 24.5, y: 22.5))
      body.addCurve(to: CGPoint(x: 20.3, y: 26.5), controlPoint1: CGPoint(x: 24.5, y: 24.8), controlPoint2: CGPoint(x: 22.6, y: 26.5))
      body.addLine(to: CGPoint(x: 11.7, y: 26.5))
      body.addCurve(to: CGPoint(x: 7.5, y: 22.5), controlPoint1: CGPoint(x: 9.4, y: 26.5), controlPoint2: CGPoint(x: 7.5, y: 24.8))
      body.close()

      // Left & right side tabs + legs for Cue silhouette
      let leftEar = UIBezierPath(roundedRect: CGRect(x: 5.7, y: 15.1, width: 3.0, height: 5.0), cornerRadius: 1.5)
      let rightEar = UIBezierPath(roundedRect: CGRect(x: 23.3, y: 15.1, width: 3.0, height: 5.0), cornerRadius: 1.5)
      let leftLeg = UIBezierPath(roundedRect: CGRect(x: 11.8, y: 25.0, width: 2.5, height: 4.1), cornerRadius: 1.25)
      let rightLeg = UIBezierPath(roundedRect: CGRect(x: 17.7, y: 25.0, width: 2.5, height: 4.1), cornerRadius: 1.25)
      body.append(leftEar)
      body.append(rightEar)
      body.append(leftLeg)
      body.append(rightLeg)

      cg.saveGState()
      body.addClip()
      let colorSpace = CGColorSpaceCreateDeviceRGB()
      let colors: [CGColor] = [
        UIColor(red: 0.231, green: 0.510, blue: 0.965, alpha: 1).cgColor,
        UIColor(red: 0.114, green: 0.306, blue: 0.847, alpha: 1).cgColor,
      ]
      if let gradient = CGGradient(colorsSpace: colorSpace, colors: colors as CFArray, locations: [0, 1]) {
        cg.drawLinearGradient(gradient, start: CGPoint(x: 5, y: 7), end: CGPoint(x: 27, y: 29), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
      } else {
        UIColor(red: 0.145, green: 0.388, blue: 0.922, alpha: 1).setFill()
        body.fill()
      }
      cg.restoreGState()

      // Left eye + pupil
      UIColor.white.setFill()
      UIBezierPath(ovalIn: CGRect(x: 10.4, y: 15.6, width: 4.4, height: 4.4)).fill()
      UIColor(red: 0.118, green: 0.161, blue: 0.231, alpha: 1).setFill()
      UIBezierPath(ovalIn: CGRect(x: 12.05, y: 16.75, width: 2.1, height: 2.1)).fill()

      // Right "<" wink eye
      let wink = UIBezierPath()
      wink.move(to: CGPoint(x: 20.6, y: 16.1))
      wink.addLine(to: CGPoint(x: 17.8, y: 17.8))
      wink.addLine(to: CGPoint(x: 20.6, y: 19.5))
      wink.lineWidth = 2.1
      wink.lineCapStyle = .round
      wink.lineJoinStyle = .round
      UIColor.white.setStroke()
      wink.stroke()

      cg.restoreGState()
    }
    return output.pngData()
  }

  private static func renderMuseBrandGlyph() -> Data? {
    let size = CGSize(width: avatarPixelSize, height: avatarPixelSize)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    let output = renderer.image { ctx in
      let cg = ctx.cgContext
      UIColor(red: 0.933, green: 0.949, blue: 1.0, alpha: 1).setFill()
      cg.fill(CGRect(origin: .zero, size: size))

      let scale = avatarPixelSize / 32.0
      cg.saveGState()
      cg.scaleBy(x: scale, y: scale)

      let wave = UIBezierPath()
      wave.move(to: CGPoint(x: 6.2, y: 21.8))
      wave.addCurve(to: CGPoint(x: 11.4, y: 10.4), controlPoint1: CGPoint(x: 7.4, y: 14.2), controlPoint2: CGPoint(x: 9.2, y: 10.4))
      wave.addCurve(to: CGPoint(x: 16.0, y: 20.2), controlPoint1: CGPoint(x: 13.4, y: 10.4), controlPoint2: CGPoint(x: 14.5, y: 17.6))
      wave.addCurve(to: CGPoint(x: 20.6, y: 10.4), controlPoint1: CGPoint(x: 17.5, y: 17.6), controlPoint2: CGPoint(x: 18.6, y: 10.4))
      wave.addCurve(to: CGPoint(x: 25.8, y: 21.8), controlPoint1: CGPoint(x: 22.8, y: 10.4), controlPoint2: CGPoint(x: 24.6, y: 14.2))
      wave.lineWidth = 3.6
      wave.lineCapStyle = .round
      wave.lineJoinStyle = .round
      UIColor(red: 0.145, green: 0.388, blue: 0.922, alpha: 1).setStroke()
      wave.stroke()

      cg.restoreGState()
    }
    return output.pngData()
  }

  private static func renderBloubAvatar(shape: String, colorHex: String) -> Data? {
    let bodyColor = parseColor(hex: colorHex) ?? UIColor(red: 0.545, green: 0.361, blue: 0.965, alpha: 1)
    let size = CGSize(width: avatarPixelSize, height: avatarPixelSize)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)

    var r: CGFloat = 0.545
    var g: CGFloat = 0.361
    var b: CGFloat = 0.965
    var a: CGFloat = 1.0
    bodyColor.getRed(&r, green: &g, blue: &b, alpha: &a)
    let backdrop = UIColor(
      red: 0.90 + r * 0.10,
      green: 0.90 + g * 0.10,
      blue: 0.90 + b * 0.10,
      alpha: 1
    )

    let output = renderer.image { ctx in
      let cg = ctx.cgContext
      backdrop.setFill()
      cg.fill(CGRect(origin: .zero, size: size))

      let bodyPath = bloubSilhouettePath(shape: shape, in: CGRect(x: 24, y: 24, width: 144, height: 144))
      bodyColor.setFill()
      bodyPath.fill()

      // Slight soft highlight on top-left to give native depth
      cg.saveGState()
      bodyPath.addClip()
      UIColor.white.withAlphaComponent(0.10).setFill()
      UIBezierPath(ovalIn: CGRect(x: 20, y: 12, width: 112, height: 84)).fill()
      cg.restoreGState()

      // Signature tilted Bloub capsule eyes matching Bloub.tsx resting gaze
      let eyeColor = UIColor(red: 0.965, green: 0.953, blue: 0.914, alpha: 1)
      drawTiltedCapsuleEye(cg: cg, center: CGPoint(x: 112, y: 74), width: 16, height: 26, angleRadians: -0.20, color: eyeColor)
      drawTiltedCapsuleEye(cg: cg, center: CGPoint(x: 139, y: 69), width: 14, height: 24, angleRadians: -0.14, color: eyeColor)
    }
    return output.pngData()
  }

  private static func drawTiltedCapsuleEye(
    cg: CGContext,
    center: CGPoint,
    width: CGFloat,
    height: CGFloat,
    angleRadians: CGFloat,
    color: UIColor
  ) {
    cg.saveGState()
    cg.translateBy(x: center.x, y: center.y)
    cg.rotate(by: angleRadians)
    let rect = CGRect(x: -width / 2, y: -height / 2, width: width, height: height)
    color.setFill()
    UIBezierPath(roundedRect: rect, cornerRadius: width / 2).fill()
    cg.restoreGState()
  }

  private static func bloubSilhouettePath(shape: String, in rect: CGRect) -> UIBezierPath {
    let clean = shape.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let cx = rect.midX
    let cy = rect.midY
    switch clean {
    case "galet":
      return UIBezierPath(ovalIn: CGRect(x: rect.minX - 6, y: rect.minY + 12, width: rect.width + 12, height: rect.height - 22))
    case "squircle":
      return UIBezierPath(roundedRect: rect, cornerRadius: rect.width * 0.34)
    case "capsule":
      return UIBezierPath(roundedRect: CGRect(x: rect.minX + 12, y: rect.minY, width: rect.width - 24, height: rect.height), cornerRadius: (rect.width - 24) / 2)
    case "triangle":
      let p = UIBezierPath()
      p.move(to: CGPoint(x: cx, y: rect.minY + 4))
      p.addQuadCurve(to: CGPoint(x: rect.maxX - 4, y: rect.maxY - 14), controlPoint: CGPoint(x: rect.maxX - 8, y: rect.midY - 6))
      p.addQuadCurve(to: CGPoint(x: rect.minX + 4, y: rect.maxY - 14), controlPoint: CGPoint(x: cx, y: rect.maxY + 6))
      p.addQuadCurve(to: CGPoint(x: cx, y: rect.minY + 4), controlPoint: CGPoint(x: rect.minX + 8, y: rect.midY - 6))
      p.close()
      return p
    case "hexagone":
      let p = UIBezierPath()
      let r = rect.width * 0.48
      for idx in 0..<6 {
        let angle = CGFloat(idx) * (.pi / 3.0) - (.pi / 2.0)
        let pt = CGPoint(x: cx + cos(angle) * r, y: cy + sin(angle) * r)
        if idx == 0 {
          p.move(to: pt)
        } else {
          p.addLine(to: pt)
        }
      }
      p.close()
      p.lineJoinStyle = .round
      return p
    case "nuage":
      let p = UIBezierPath(ovalIn: CGRect(x: cx - 44, y: cy - 48, width: 88, height: 82))
      p.append(UIBezierPath(ovalIn: CGRect(x: rect.minX, y: cy - 16, width: 76, height: 70)))
      p.append(UIBezierPath(ovalIn: CGRect(x: rect.maxX - 76, y: cy - 16, width: 76, height: 70)))
      p.append(UIBezierPath(roundedRect: CGRect(x: rect.minX + 14, y: cy + 8, width: rect.width - 28, height: 48), cornerRadius: 24))
      return p
    case "goutte":
      let p = UIBezierPath()
      p.move(to: CGPoint(x: cx, y: rect.minY + 2))
      p.addCurve(to: CGPoint(x: rect.maxX - 6, y: cy + 16), controlPoint1: CGPoint(x: cx + 22, y: rect.minY + 24), controlPoint2: CGPoint(x: rect.maxX - 6, y: cy - 14))
      p.addArc(withCenter: CGPoint(x: cx, y: cy + 16), radius: rect.width * 0.46, startAngle: 0, endAngle: .pi, clockwise: true)
      p.addCurve(to: CGPoint(x: cx, y: rect.minY + 2), controlPoint1: CGPoint(x: rect.minX + 6, y: cy - 14), controlPoint2: CGPoint(x: cx - 22, y: rect.minY + 24))
      p.close()
      return p
    default:
      return UIBezierPath(ovalIn: rect)
    }
  }

  private static func parseColor(hex: String) -> UIColor? {
    var clean = hex.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.hasPrefix("#") {
      clean.removeFirst()
    }
    guard clean.count == 6, let value = UInt64(clean, radix: 16) else { return nil }
    let r = CGFloat((value >> 16) & 0xff) / 255.0
    let g = CGFloat((value >> 8) & 0xff) / 255.0
    let b = CGFloat(value & 0xff) / 255.0
    return UIColor(red: r, green: g, blue: b, alpha: 1.0)
  }
}
