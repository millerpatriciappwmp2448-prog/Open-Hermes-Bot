import AVFoundation
import Foundation
import UIKit
import UserNotifications

@MainActor
final class PhonePilotBackgroundKeeper {
  static let shared = PhonePilotBackgroundKeeper()

  private var silentPlayer: AVAudioPlayer?
  private var backgroundTaskId: UIBackgroundTaskIdentifier = .invalid
  private(set) var isActive = false

  private init() {}

  private static func makeSilentWavData() -> Data {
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

  func start() {
    isActive = true
    if backgroundTaskId == .invalid {
      backgroundTaskId = UIApplication.shared.beginBackgroundTask(withName: "hermes.phone.pilot") { [weak self] in
        Task { @MainActor in
          guard let self else { return }
          if self.backgroundTaskId != .invalid {
            UIApplication.shared.endBackgroundTask(self.backgroundTaskId)
            self.backgroundTaskId = .invalid
          }
        }
      }
    }

    let session = AVAudioSession.sharedInstance()
    // Never disturb an active Muse / Cue WebRTC voice call (.playAndRecord).
    if session.category != .playAndRecord {
      if session.category != .playback || !session.categoryOptions.contains(.mixWithOthers) {
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      }
      try? session.setActive(true, options: [])
    }

    if silentPlayer == nil, let player = try? AVAudioPlayer(data: Self.makeSilentWavData()) {
      player.numberOfLoops = -1
      // Keep volume > 0 with zero-sample PCM so iOS 17 runningboardd does not drop background audio keepalive.
      player.volume = 0.01
      player.prepareToPlay()
      silentPlayer = player
    }
    if silentPlayer?.isPlaying == false {
      silentPlayer?.play()
    }
  }

  func stop() {
    isActive = false
    silentPlayer?.stop()
    silentPlayer = nil
    if backgroundTaskId != .invalid {
      UIApplication.shared.endBackgroundTask(backgroundTaskId)
      backgroundTaskId = .invalid
    }
    let session = AVAudioSession.sharedInstance()
    if session.category != .playAndRecord {
      try? session.setActive(false, options: [.notifyOthersOnDeactivation])
    }
  }

  func notifyEvent(title: String, body: String, requiresUserAction: Bool) {
    let center = UNUserNotificationCenter.current()
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = requiresUserAction ? .default : nil
    content.categoryIdentifier = "HERMES_PILOT_ACTION"
    content.interruptionLevel = requiresUserAction ? .timeSensitive : .active
    let req = UNNotificationRequest(
      identifier: "hermes-pilot-\(UUID().uuidString)",
      content: content,
      trigger: nil
    )
    center.add(req) { _ in }
  }
}
