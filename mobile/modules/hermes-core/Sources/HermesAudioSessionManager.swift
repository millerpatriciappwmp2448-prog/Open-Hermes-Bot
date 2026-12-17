import AVFoundation
import Foundation
import UIKit

@MainActor
public final class HermesVoiceAudioController {
  public var loudspeaker: Bool = true
  private var routeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var mediaResetObserver: NSObjectProtocol?
  private var backgroundObserver: NSObjectProtocol?
  private var foregroundObserver: NSObjectProtocol?
  private var backgroundKeepAlivePlayer: AVAudioPlayer?
  private var backgroundTaskId: UIBackgroundTaskIdentifier = .invalid
  private var sessionActivated = false
  private var onRouteChangedCallback: (@MainActor () -> Void)?
  private var onEnterForegroundCallback: (@MainActor () -> Void)?

  public init() {}

  private static func makeSilentWavData() -> Data {
    // 1.0s 48kHz 16-bit mono PCM silence (matches iOS hardware & WebRTC Opus rate without resampling)
    let sampleRate: UInt32 = 48000
    let dataSize: UInt32 = sampleRate * 2
    let chunkSize: UInt32 = 36 + dataSize
    let byteRate: UInt32 = sampleRate * 2
    func le32(_ v: UInt32) -> [UInt8] {
      [UInt8(v & 0xff), UInt8((v >> 8) & 0xff), UInt8((v >> 16) & 0xff), UInt8((v >> 24) & 0xff)]
    }
    var bytes: [UInt8] = []
    bytes.append(contentsOf: Array("RIFF".utf8))
    bytes.append(contentsOf: le32(chunkSize))
    bytes.append(contentsOf: Array("WAVE".utf8))
    bytes.append(contentsOf: Array("fmt ".utf8))
    bytes.append(contentsOf: le32(16))
    bytes.append(contentsOf: [1, 0, 1, 0]) // PCM, mono
    bytes.append(contentsOf: le32(sampleRate))
    bytes.append(contentsOf: le32(byteRate))
    bytes.append(contentsOf: [2, 0, 16, 0]) // block align 2, 16-bit
    bytes.append(contentsOf: Array("data".utf8))
    bytes.append(contentsOf: le32(dataSize))
    bytes.append(contentsOf: [UInt8](repeating: 0, count: Int(dataSize)))
    return Data(bytes)
  }

  private func startBackgroundKeepAlive() {
    if backgroundKeepAlivePlayer == nil {
      if let player = try? AVAudioPlayer(data: Self.makeSilentWavData()) {
        player.numberOfLoops = -1
        player.volume = 0.0
        player.prepareToPlay()
        backgroundKeepAlivePlayer = player
      }
    }
    if backgroundKeepAlivePlayer?.isPlaying == false {
      backgroundKeepAlivePlayer?.play()
    }
  }

  private func stopBackgroundKeepAlive() {
    backgroundKeepAlivePlayer?.stop()
    backgroundKeepAlivePlayer = nil
    if backgroundTaskId != .invalid {
      UIApplication.shared.endBackgroundTask(backgroundTaskId)
      backgroundTaskId = .invalid
    }
  }

  public static func requestMicrophonePermission() async -> Bool {
    await withCheckedContinuation { continuation in
      let finish: @Sendable (Bool) -> Void = { granted in
        continuation.resume(returning: granted)
      }
      if #available(iOS 17.0, *) {
        AVAudioApplication.requestRecordPermission(completionHandler: finish)
      } else {
        AVAudioSession.sharedInstance().requestRecordPermission(finish)
      }
    }
  }

  public static func hasExternalOutputRoute(_ session: AVAudioSession = AVAudioSession.sharedInstance()) -> Bool {
    let externalTypes: Set<AVAudioSession.Port> = [
      .bluetoothA2DP,
      .bluetoothHFP,
      .bluetoothLE,
      .headphones,
      .airPlay,
      .carAudio,
      .usbAudio,
    ]
    return session.currentRoute.outputs.contains { externalTypes.contains($0.portType) }
  }

  public func applyCategoryAndRoute(_ session: AVAudioSession = AVAudioSession.sharedInstance()) {
    let options: AVAudioSession.CategoryOptions = loudspeaker
      ? [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      : [.allowBluetooth, .mixWithOthers]
    if session.category != .playAndRecord || session.mode != .voiceChat || session.categoryOptions != options {
      try? session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
    }
    try? session.setPreferredSampleRate(48000)
    try? session.setPreferredIOBufferDuration(0.02)
    if !sessionActivated {
      try? session.setActive(true)
      sessionActivated = true
    }
    let onSpeaker = session.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
    if loudspeaker && !Self.hasExternalOutputRoute(session) {
      if !onSpeaker {
        try? session.overrideOutputAudioPort(.speaker)
      }
    } else if onSpeaker {
      try? session.overrideOutputAudioPort(.none)
    }
  }

  public func reassertOutputRouteOnly(_ session: AVAudioSession = AVAudioSession.sharedInstance()) {
    guard loudspeaker && !Self.hasExternalOutputRoute(session) else { return }
    let alreadySpeaker = session.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
    if !alreadySpeaker {
      try? session.overrideOutputAudioPort(.speaker)
    }
  }

  public func activate(
    loudspeaker: Bool = true,
    isActive: @escaping @MainActor () -> Bool,
    onInterruptionEnded: (@MainActor () -> Void)? = nil,
    onMediaServicesReset: (@MainActor () -> Void)? = nil,
    onEnterBackground: (@MainActor () -> Void)? = nil,
    onRouteChanged: (@MainActor () -> Void)? = nil,
    onEnterForeground: (@MainActor () -> Void)? = nil
  ) {
    self.loudspeaker = loudspeaker
    self.onRouteChangedCallback = onRouteChanged
    self.onEnterForegroundCallback = onEnterForeground
    applyCategoryAndRoute()
    if UIApplication.shared.applicationState == .background {
      startBackgroundKeepAlive()
    } else {
      stopBackgroundKeepAlive()
    }

    if routeObserver == nil {
      routeObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          let activeSession = AVAudioSession.sharedInstance()
          let alreadySpeaker = activeSession.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
          if self.loudspeaker && !Self.hasExternalOutputRoute(activeSession) && !alreadySpeaker {
            try? activeSession.overrideOutputAudioPort(.speaker)
          }
          self.onRouteChangedCallback?()
        }
      }
    }

    if interruptionObserver == nil {
      interruptionObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.interruptionNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        let rawType = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue
        let rawOpts = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          guard rawType == AVAudioSession.InterruptionType.ended.rawValue else { return }
          let _ = rawOpts
          self.sessionActivated = false
          self.applyCategoryAndRoute()
          onInterruptionEnded?()
        }
      }
    }

    if mediaResetObserver == nil {
      mediaResetObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.mediaServicesWereResetNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          self.sessionActivated = false
          self.applyCategoryAndRoute()
          onMediaServicesReset?()
        }
      }
    }

    if backgroundObserver == nil {
      backgroundObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          if self.backgroundTaskId != .invalid {
            UIApplication.shared.endBackgroundTask(self.backgroundTaskId)
            self.backgroundTaskId = .invalid
          }
          self.backgroundTaskId = UIApplication.shared.beginBackgroundTask(withName: "HermesVoiceCallBackground") {
            Task { @MainActor [weak self] in
              guard let self, self.backgroundTaskId != .invalid else { return }
              UIApplication.shared.endBackgroundTask(self.backgroundTaskId)
              self.backgroundTaskId = .invalid
            }
          }
          try? AVAudioSession.sharedInstance().setActive(true)
          self.startBackgroundKeepAlive()
          onEnterBackground?()
          let activeTaskId = self.backgroundTaskId
          Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard let self, activeTaskId != .invalid, self.backgroundTaskId == activeTaskId else { return }
            UIApplication.shared.endBackgroundTask(activeTaskId)
            self.backgroundTaskId = .invalid
          }
        }
      }
    }

    if foregroundObserver == nil {
      foregroundObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          // Stop silent keepalive player in foreground so WebRTC audio unit runs without CoreAudio contention.
          self.stopBackgroundKeepAlive()
          self.reassertOutputRouteOnly()
          self.onEnterForegroundCallback?()
        }
      }
    }
  }

  public func setSpeaker(_ enabled: Bool) {
    self.loudspeaker = enabled
    applyCategoryAndRoute()
    Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 300_000_000)
      self?.onRouteChangedCallback?()
    }
  }

  public func schedulePostConnectRouteReassert(
    isStillActive: @escaping @MainActor () -> Bool,
    onReassert: (@MainActor (Bool) -> Void)? = nil
  ) {
    Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 250_000_000)
      guard let self, isStillActive() else { return }
      self.reassertOutputRouteOnly()
      onReassert?(self.loudspeaker)
      try? await Task.sleep(nanoseconds: 750_000_000)
      guard isStillActive() else { return }
      self.reassertOutputRouteOnly()
      onReassert?(self.loudspeaker)
    }
  }

  public func playConnectedChime() {
    // Call connect system beep disabled to keep in-call audio distraction-free.
  }

  public func deactivate(deactivateAudioSession: Bool = true) {
    if let observer = routeObserver {
      NotificationCenter.default.removeObserver(observer)
      routeObserver = nil
    }
    if let observer = interruptionObserver {
      NotificationCenter.default.removeObserver(observer)
      interruptionObserver = nil
    }
    if let observer = mediaResetObserver {
      NotificationCenter.default.removeObserver(observer)
      mediaResetObserver = nil
    }
    if let observer = backgroundObserver {
      NotificationCenter.default.removeObserver(observer)
      backgroundObserver = nil
    }
    if let observer = foregroundObserver {
      NotificationCenter.default.removeObserver(observer)
      foregroundObserver = nil
    }
    if deactivateAudioSession {
      sessionActivated = false
      onRouteChangedCallback = nil
      onEnterForegroundCallback = nil
      stopBackgroundKeepAlive()
      let session = AVAudioSession.sharedInstance()
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
