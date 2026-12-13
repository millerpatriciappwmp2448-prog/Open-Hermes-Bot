import AVFoundation
import Foundation

@MainActor
public final class HermesVoiceAudioController {
  public var loudspeaker: Bool = true
  private var routeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var mediaResetObserver: NSObjectProtocol?

  public init() {}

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
    try? session.setActive(true)
    if loudspeaker && !Self.hasExternalOutputRoute(session) {
      try? session.overrideOutputAudioPort(.speaker)
    } else {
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
    onMediaServicesReset: (@MainActor () -> Void)? = nil
  ) {
    self.loudspeaker = loudspeaker
    applyCategoryAndRoute()

    if routeObserver == nil {
      routeObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, isActive() else { return }
          let activeSession = AVAudioSession.sharedInstance()
          if self.loudspeaker && !Self.hasExternalOutputRoute(activeSession) {
            try? activeSession.overrideOutputAudioPort(.speaker)
          }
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
          self.applyCategoryAndRoute()
          onMediaServicesReset?()
        }
      }
    }
  }

  public func setSpeaker(_ enabled: Bool) {
    self.loudspeaker = enabled
    applyCategoryAndRoute()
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
    if deactivateAudioSession {
      let session = AVAudioSession.sharedInstance()
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
