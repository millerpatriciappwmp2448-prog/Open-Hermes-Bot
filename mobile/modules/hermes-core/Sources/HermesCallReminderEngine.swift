import AVFoundation
import CallKit
import Foundation

/// Native iOS CallKit incoming call reminder engine with automatic bilingual
/// speech double-read when the user answers.
///
/// Designed for TrollStore / iOS 17+ local AI reminders and Hive job completion
/// calls without requiring a VoIP push certificate.
public final class HermesCallReminderEngine: NSObject, CXProviderDelegate, AVSpeechSynthesizerDelegate, @unchecked Sendable {
  public static let shared = HermesCallReminderEngine()

  private let lock = NSLock()
  private var _provider: CXProvider?
  private var _callController: CXCallController?
  private var _synthesizer: AVSpeechSynthesizer?

  private var activeCallUUID: UUID?
  private var activeCallId: String = ""
  private var activeMessage: String = ""
  private var activeCallerName: String = "Hermes Bot"
  private var remainingReads: Int = 0
  private var timeoutWorkItem: DispatchWorkItem?
  private var eventHandler: (([String: Any]) -> Void)?
  private var pendingSpeakOnActivate = false

  private override init() {
    super.init()
  }

  private func ensureProviderOnMain() -> CXProvider {
    if let existing = _provider { return existing }
    let config = CXProviderConfiguration()
    config.supportsVideo = false
    config.maximumCallGroups = 1
    config.maximumCallsPerCallGroup = 1
    config.includesCallsInRecents = false
    config.supportedHandleTypes = [.generic]
    let created = CXProvider(configuration: config)
    created.setDelegate(self, queue: .main)
    _provider = created
    return created
  }

  private func ensureCallControllerOnMain() -> CXCallController {
    if let existing = _callController { return existing }
    let created = CXCallController()
    _callController = created
    return created
  }

  private func ensureSynthesizerOnMain() -> AVSpeechSynthesizer {
    if let existing = _synthesizer { return existing }
    let created = AVSpeechSynthesizer()
    created.delegate = self
    _synthesizer = created
    return created
  }

  public func setEventHandler(_ handler: (([String: Any]) -> Void)?) {
    lock.lock()
    eventHandler = handler
    lock.unlock()
  }

  public func triggerIncomingCall(
    callId: String,
    callerName: String,
    message: String,
    repeatCount: Int = 2,
    timeoutSeconds: Double = 28.0
  ) -> [String: Any] {
    let safeCallId = callId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? UUID().uuidString
      : callId.trimmingCharacters(in: .whitespacesAndNewlines)
    let safeCaller = callerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? "Hermes Bot"
      : callerName.trimmingCharacters(in: .whitespacesAndNewlines)
    let safeMessage = message.trimmingCharacters(in: .whitespacesAndNewlines)
    let safeRepeats = max(1, min(4, repeatCount))
    let safeTimeout = max(10.0, min(60.0, timeoutSeconds))

    let uuid = UUID()
    let previousUUID: UUID?
    lock.lock()
    previousUUID = activeCallUUID
    activeCallUUID = uuid
    activeCallId = safeCallId
    activeCallerName = safeCaller
    activeMessage = safeMessage
    remainingReads = safeRepeats
    pendingSpeakOnActivate = false
    lock.unlock()

    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: safeCaller)
    update.localizedCallerName = safeCaller
    update.hasVideo = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsHolding = false
    update.supportsDTMF = false

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.cancelTimeoutLocked()
      let provider = self.ensureProviderOnMain()
      if let old = previousUUID {
        provider.reportCall(with: old, endedAt: Date(), reason: .remoteEnded)
      }
      provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
        guard let self else { return }
        if let error {
          self.clearIfMatching(uuid: uuid)
          self.emit(event: "ended", callId: safeCallId, callerName: safeCaller, reason: "failed:\(error.localizedDescription)")
          return
        }
        self.emit(event: "ringing", callId: safeCallId, callerName: safeCaller, reason: "reported")
        let work = DispatchWorkItem { [weak self] in
          guard let self else { return }
          let speaking = self._synthesizer?.isSpeaking ?? false
          var shouldTimeout = false
          self.lock.lock()
          if self.activeCallUUID == uuid && !speaking && !self.pendingSpeakOnActivate {
            shouldTimeout = true
          }
          self.lock.unlock()
          if shouldTimeout {
            self.ensureProviderOnMain().reportCall(with: uuid, endedAt: Date(), reason: .unanswered)
            self.clearIfMatching(uuid: uuid)
            self.emit(event: "ended", callId: safeCallId, callerName: safeCaller, reason: "unanswered_timeout")
          }
        }
        self.lock.lock()
        self.timeoutWorkItem = work
        self.lock.unlock()
        DispatchQueue.main.asyncAfter(deadline: .now() + safeTimeout, execute: work)
      }
    }

    return [
      "ok": true,
      "callId": safeCallId,
      "uuid": uuid.uuidString,
    ]
  }

  public func endActiveCall(reason: String = "manual") -> Bool {
    let targetUUID: UUID?
    let callId: String
    let caller: String
    lock.lock()
    targetUUID = activeCallUUID
    callId = activeCallId
    caller = activeCallerName
    lock.unlock()

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.cancelTimeoutLocked()
      self.stopSpeaking()
      if let uuid = targetUUID {
        let endAction = CXEndCallAction(call: uuid)
        let transaction = CXTransaction(action: endAction)
        let controller = self.ensureCallControllerOnMain()
        controller.request(transaction) { [weak self] error in
          if error != nil {
            DispatchQueue.main.async { [weak self] in
              self?.ensureProviderOnMain().reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
            }
          }
        }
        self.clearIfMatching(uuid: uuid)
        self.emit(event: "ended", callId: callId, callerName: caller, reason: reason)
      }
    }
    return targetUUID != nil
  }

  // MARK: - CXProviderDelegate

  public func providerDidReset(_ provider: CXProvider) {
    let prevCallId: String
    let prevCaller: String
    lock.lock()
    prevCallId = activeCallId
    prevCaller = activeCallerName
    activeCallUUID = nil
    activeCallId = ""
    activeMessage = ""
    remainingReads = 0
    pendingSpeakOnActivate = false
    let work = timeoutWorkItem
    timeoutWorkItem = nil
    lock.unlock()

    work?.cancel()
    stopSpeaking()
    if !prevCallId.isEmpty {
      emit(event: "ended", callId: prevCallId, callerName: prevCaller, reason: "provider_reset")
    }
  }

  public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    let callId: String
    let caller: String
    lock.lock()
    guard activeCallUUID == action.callUUID else {
      lock.unlock()
      action.fail()
      return
    }
    callId = activeCallId
    caller = activeCallerName
    pendingSpeakOnActivate = true
    let work = timeoutWorkItem
    timeoutWorkItem = nil
    lock.unlock()

    work?.cancel()
    emit(event: "answered", callId: callId, callerName: caller, reason: "answered")
    action.fulfill()

    // Fallback in case the audio session is already active or activation callback is delayed.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
      guard let self else { return }
      var shouldSpeak = false
      self.lock.lock()
      if self.activeCallUUID == action.callUUID && self.pendingSpeakOnActivate {
        self.pendingSpeakOnActivate = false
        shouldSpeak = true
      }
      self.lock.unlock()
      if shouldSpeak {
        self.configurePlaybackAudioSession()
        self.speakNextReminderUtterance()
      }
    }
  }

  public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    let callId: String
    let caller: String
    lock.lock()
    let matches = (activeCallUUID == action.callUUID)
    callId = matches ? activeCallId : ""
    caller = matches ? activeCallerName : "Hermes Bot"
    if matches {
      activeCallUUID = nil
      activeCallId = ""
      activeMessage = ""
      remainingReads = 0
      pendingSpeakOnActivate = false
    }
    let work = timeoutWorkItem
    timeoutWorkItem = nil
    lock.unlock()

    work?.cancel()
    stopSpeaking()
    if !callId.isEmpty {
      emit(event: "ended", callId: callId, callerName: caller, reason: "user_ended")
    }
    action.fulfill()
  }

  public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    var shouldSpeak = false
    lock.lock()
    if activeCallUUID != nil && pendingSpeakOnActivate {
      pendingSpeakOnActivate = false
      shouldSpeak = true
    }
    lock.unlock()
    if shouldSpeak {
      configurePlaybackAudioSession(audioSession)
      speakNextReminderUtterance()
    }
  }

  public func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    stopSpeaking()
  }

  // MARK: - AVSpeechSynthesizerDelegate

  public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let left: Int
    let uuid: UUID?
    let callId: String
    let caller: String
    lock.lock()
    left = remainingReads
    uuid = activeCallUUID
    callId = activeCallId
    caller = activeCallerName
    lock.unlock()

    guard uuid != nil else { return }
    if left > 0 {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) { [weak self] in
        self?.speakNextReminderUtterance()
      }
    } else if let activeUUID = uuid {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.1) { [weak self] in
        guard let self else { return }
        var stillActive = false
        self.lock.lock()
        stillActive = (self.activeCallUUID == activeUUID)
        self.lock.unlock()
        if stillActive {
          self.ensureProviderOnMain().reportCall(with: activeUUID, endedAt: Date(), reason: .remoteEnded)
          self.clearIfMatching(uuid: activeUUID)
          self.emit(event: "ended", callId: callId, callerName: caller, reason: "completed")
        }
      }
    }
  }

  // MARK: - Helpers

  private func configurePlaybackAudioSession(_ session: AVAudioSession = AVAudioSession.sharedInstance()) {
    try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
    try? session.overrideOutputAudioPort(.speaker)
    try? session.setActive(true)
  }

  private func speakNextReminderUtterance() {
    if !Thread.isMainThread {
      DispatchQueue.main.async { [weak self] in
        self?.speakNextReminderUtterance()
      }
      return
    }
    let text: String
    let isRepeat: Bool
    lock.lock()
    guard activeCallUUID != nil, remainingReads > 0 else {
      lock.unlock()
      return
    }
    isRepeat = (remainingReads == 1 && !activeMessage.isEmpty)
    remainingReads -= 1
    let rawMessage = activeMessage
    lock.unlock()

    let baseText = rawMessage.isEmpty ? "你有一条 Hermes 提醒。" : rawMessage
    text = isRepeat && containsCJK(baseText) ? "再重复一遍：\(baseText)" : baseText

    let utterance = AVSpeechUtterance(string: text)
    let languageCode = containsCJK(text) ? "zh-CN" : "en-US"
    utterance.voice = AVSpeechSynthesisVoice(language: languageCode)
    utterance.rate = containsCJK(text) ? 0.49 : 0.48
    utterance.volume = 1.0
    ensureSynthesizerOnMain().speak(utterance)
  }

  private func containsCJK(_ text: String) -> Bool {
    return text.unicodeScalars.contains { scalar in
      (0x4E00...0x9FFF).contains(scalar.value)
        || (0x3400...0x4DBF).contains(scalar.value)
        || (0x3000...0x303F).contains(scalar.value)
    }
  }

  private func stopSpeaking() {
    if !Thread.isMainThread {
      DispatchQueue.main.async { [weak self] in
        self?.stopSpeaking()
      }
      return
    }
    guard let synth = _synthesizer else { return }
    if synth.isSpeaking || synth.isPaused {
      synth.stopSpeaking(at: .immediate)
    }
  }

  private func cancelTimeoutLocked() {
    lock.lock()
    let work = timeoutWorkItem
    timeoutWorkItem = nil
    lock.unlock()
    work?.cancel()
  }

  private func clearIfMatching(uuid: UUID) {
    lock.lock()
    let work = timeoutWorkItem
    if activeCallUUID == uuid {
      activeCallUUID = nil
      activeCallId = ""
      activeMessage = ""
      remainingReads = 0
      pendingSpeakOnActivate = false
      timeoutWorkItem = nil
    }
    lock.unlock()
    work?.cancel()
  }

  private func emit(event: String, callId: String, callerName: String, reason: String) {
    lock.lock()
    let handler = eventHandler
    lock.unlock()
    handler?([
      "event": event,
      "callId": callId,
      "callerName": callerName,
      "reason": reason,
      "timestampMs": Int(Date().timeIntervalSince1970 * 1000),
    ])
  }
}
