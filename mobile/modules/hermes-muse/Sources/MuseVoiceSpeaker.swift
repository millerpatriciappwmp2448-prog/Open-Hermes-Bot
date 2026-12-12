import AVFoundation
import Foundation
import HermesCore

final class MuseVoiceUtterance: AVSpeechUtterance {
  let utteranceId: String

  init(utteranceId: String, text: String) {
    self.utteranceId = utteranceId
    super.init(string: text)
  }

  required init?(coder: NSCoder) {
    self.utteranceId = ""
    super.init(coder: coder)
  }
}

@MainActor
final class MuseVoiceSpeaker: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
  static let shared = MuseVoiceSpeaker()
  private let synthesizer = AVSpeechSynthesizer()
  private var audioPlayer: AVAudioPlayer?
  private var activePlayerUtteranceId = ""
  var onEvent: (([String: Any]) -> Void)?

  private override init() {
    super.init()
    synthesizer.usesApplicationAudioSession = true
    synthesizer.delegate = self
  }

  private static func hasExternalOutputRoute(_ session: AVAudioSession) -> Bool {
    HermesVoiceAudioController.hasExternalOutputRoute(session)
  }

  private func stopAudioPlayerIfNeeded() {
    if let player = audioPlayer {
      player.stop()
      audioPlayer = nil
    }
    if !activePlayerUtteranceId.isEmpty {
      let stoppedId = activePlayerUtteranceId
      activePlayerUtteranceId = ""
      onEvent?(["utteranceId": stoppedId, "status": "stopped"])
    }
  }

  func prepareAudioSession(mode: String, loudspeaker: Bool) {
    let session = AVAudioSession.sharedInstance()
    if mode == "idle" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      return
    }
    if mode == "record" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      try? session.overrideOutputAudioPort(.none)
      try? session.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      )
      try? session.setActive(true)
      return
    }
    try? session.setCategory(
      .playAndRecord,
      mode: .spokenAudio,
      options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP, .mixWithOthers]
    )
    try? session.setActive(true)
    if loudspeaker && !Self.hasExternalOutputRoute(session) {
      try? session.overrideOutputAudioPort(.speaker)
    } else {
      try? session.overrideOutputAudioPort(.none)
    }
  }

  private static func qualityRank(_ voice: AVSpeechSynthesisVoice) -> Int {
    if #available(iOS 16.0, *), voice.quality == .premium {
      return 3
    }
    if voice.quality == .enhanced {
      return 2
    }
    return 1
  }

  private static func pickBestVoice(for language: String) -> AVSpeechSynthesisVoice? {
    let cleanLang = language.trimmingCharacters(in: .whitespacesAndNewlines)
    let lowerLang = cleanLang.lowercased()
    let prefix = String(lowerLang.split(separator: "-").first ?? Substring(lowerLang))
    let candidates = AVSpeechSynthesisVoice.speechVoices().filter { voice in
      let vLower = voice.language.lowercased()
      return vLower == lowerLang || (!prefix.isEmpty && (vLower.hasPrefix("\(prefix)-") || vLower == prefix))
    }
    if let best = candidates.max(by: { lhs, rhs in
      let lRank = qualityRank(lhs)
      let rRank = qualityRank(rhs)
      if lRank != rRank { return lRank < rRank }
      let lExact = lhs.language.lowercased() == lowerLang ? 1 : 0
      let rExact = rhs.language.lowercased() == lowerLang ? 1 : 0
      return lExact < rExact
    }) {
      return best
    }
    return AVSpeechSynthesisVoice(language: cleanLang.isEmpty ? "zh-CN" : cleanLang)
      ?? AVSpeechSynthesisVoice(language: "zh-CN")
      ?? AVSpeechSynthesisVoice(language: "en-US")
  }

  func speak(utteranceId: String, text: String, language: String, rate: Double, pitch: Double, loudspeaker: Bool) {
    let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanText.isEmpty else {
      onEvent?(["utteranceId": utteranceId, "status": "done"])
      return
    }
    prepareAudioSession(mode: "playback", loudspeaker: loudspeaker)
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    synthesizer.usesApplicationAudioSession = true
    synthesizer.delegate = self
    let utterance = MuseVoiceUtterance(utteranceId: utteranceId, text: cleanText)
    utterance.voice = Self.pickBestVoice(for: language)
    utterance.volume = 1.0
    utterance.rate = Float(min(max(rate, 0.5), 1.5)) * AVSpeechUtteranceDefaultSpeechRate
    utterance.pitchMultiplier = Float(min(max(pitch, 0.5), 2.0))
    utterance.preUtteranceDelay = 0
    utterance.postUtteranceDelay = 0.05
    synthesizer.speak(utterance)
  }

  func playAudioData(utteranceId: String, data: Data, loudspeaker: Bool) -> Bool {
    guard !data.isEmpty else { return false }
    prepareAudioSession(mode: "playback", loudspeaker: loudspeaker)
    stop()
    let player = (try? AVAudioPlayer(data: data, fileTypeHint: AVFileType.mp3.rawValue))
      ?? (try? AVAudioPlayer(data: data))
    guard let player else { return false }
    player.delegate = self
    player.volume = 1.0
    player.prepareToPlay()
    guard player.play() else { return false }
    self.audioPlayer = player
    self.activePlayerUtteranceId = utteranceId
    onEvent?(["utteranceId": utteranceId, "status": "started"])
    return true
  }

  func stop() {
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    stopAudioPlayerIfNeeded()
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor [weak self] in
      guard let self, self.audioPlayer === player else { return }
      let id = self.activePlayerUtteranceId
      self.audioPlayer = nil
      self.activePlayerUtteranceId = ""
      guard !id.isEmpty else { return }
      self.onEvent?(["utteranceId": id, "status": flag ? "done" : "error"])
    }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    Task { @MainActor [weak self] in
      guard let self, self.audioPlayer === player else { return }
      let id = self.activePlayerUtteranceId
      self.audioPlayer = nil
      self.activePlayerUtteranceId = ""
      guard !id.isEmpty else { return }
      self.onEvent?(["utteranceId": id, "status": "error"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "started"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "done"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "stopped"])
    }
  }
}
