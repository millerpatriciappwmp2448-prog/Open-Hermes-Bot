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
  private var chatAudioPlayer: AVAudioPlayer?
  private var chatAvPlayer: AVPlayer?
  private var chatAvTimeObserver: Any?
  private var chatAvEndObserver: NSObjectProtocol?
  private var activeChatClipId = ""
  private var chatPlaybackRate: Float = 1.0
  private var chatProgressTimer: Timer?
  var onEvent: (([String: Any]) -> Void)?
  var onAudioPlaybackEvent: (([String: Any]) -> Void)?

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

  private func stopChatProgressTimer() {
    chatProgressTimer?.invalidate()
    chatProgressTimer = nil
  }

  private func emitChatAudioState(_ status: String, clipId: String? = nil, player: AVAudioPlayer? = nil) {
    let targetId = clipId ?? activeChatClipId
    guard !targetId.isEmpty else { return }
    let targetPlayer = player ?? chatAudioPlayer
    onAudioPlaybackEvent?([
      "clipId": targetId,
      "status": status,
      "positionMs": Int(max(0, (targetPlayer?.currentTime ?? 0) * 1000)),
      "durationMs": Int(max(0, (targetPlayer?.duration ?? 0) * 1000)),
      "rate": Double(chatPlaybackRate),
    ])
  }

  private func startChatProgressTimer() {
    stopChatProgressTimer()
    let timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, let player = self.chatAudioPlayer, !self.activeChatClipId.isEmpty else { return }
        if player.isPlaying {
          self.emitChatAudioState("playing", clipId: self.activeChatClipId, player: player)
        }
      }
    }
    RunLoop.main.add(timer, forMode: .common)
    chatProgressTimer = timer
  }

  func prepareAudioSession(mode: String, loudspeaker: Bool) {
    let session = AVAudioSession.sharedInstance()
    if mode == "idle" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      stopAudioFile(clipId: nil)
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      return
    }
    if mode == "record" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      stopAudioFile(clipId: nil)
      try? session.overrideOutputAudioPort(.none)
      try? session.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      )
      try? session.setPreferredSampleRate(48000)
      try? session.setPreferredIOBufferDuration(0.02)
      try? session.setActive(true)
      return
    }
    try? session.setCategory(
      .playAndRecord,
      mode: .spokenAudio,
      options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP, .mixWithOthers]
    )
    try? session.setPreferredSampleRate(48000)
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

  func togglePlayAudioFile(clipId: String, fileUri: String, loudspeaker: Bool = true) -> [String: Any] {
    let cleanClipId = clipId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanClipId.isEmpty else { return ["ok": false, "status": "error", "error": "Missing clipId"] }

    let configurePlaybackSession = {
      _ = loudspeaker
      let session = AVAudioSession.sharedInstance()
      try? session.setCategory(.playback, mode: .default, options: [])
      try? session.setActive(true)
    }

    if activeChatClipId == cleanClipId, let existing = chatAudioPlayer {
      if existing.isPlaying {
        existing.pause()
        stopChatProgressTimer()
        emitChatAudioState("paused", clipId: cleanClipId, player: existing)
        return [
          "ok": true,
          "status": "paused",
          "positionMs": Int(max(0, existing.currentTime * 1000)),
          "durationMs": Int(max(0, existing.duration * 1000)),
          "rate": Double(chatPlaybackRate),
        ]
      }
      configurePlaybackSession()
      if existing.currentTime >= max(0, existing.duration - 0.05) {
        existing.currentTime = 0
      }
      existing.enableRate = true
      existing.rate = chatPlaybackRate
      if existing.play() {
        startChatProgressTimer()
        emitChatAudioState("playing", clipId: cleanClipId, player: existing)
        return [
          "ok": true,
          "status": "playing",
          "positionMs": Int(max(0, existing.currentTime * 1000)),
          "durationMs": Int(max(0, existing.duration * 1000)),
          "rate": Double(chatPlaybackRate),
        ]
      }
    }

    if activeChatClipId == cleanClipId, let av = chatAvPlayer {
      let curMs = Int(max(0, CMTimeGetSeconds(av.currentTime()) * 1000))
      let durSec = av.currentItem.map { CMTimeGetSeconds($0.duration) } ?? 0
      let durMs = durSec.isFinite && durSec > 0 ? Int(durSec * 1000) : 0
      if av.timeControlStatus == .playing || av.rate > 0 {
        av.pause()
        onAudioPlaybackEvent?(["clipId": cleanClipId, "status": "paused", "positionMs": curMs, "durationMs": durMs, "rate": Double(chatPlaybackRate)])
        return ["ok": true, "status": "paused", "positionMs": curMs, "durationMs": durMs, "rate": Double(chatPlaybackRate)]
      }
      configurePlaybackSession()
      if durSec.isFinite && durSec > 0 && CMTimeGetSeconds(av.currentTime()) >= max(0, durSec - 0.1) {
        av.seek(to: .zero)
      }
      av.play()
      av.rate = chatPlaybackRate
      onAudioPlaybackEvent?(["clipId": cleanClipId, "status": "playing", "positionMs": curMs, "durationMs": durMs, "rate": Double(chatPlaybackRate)])
      return ["ok": true, "status": "playing", "positionMs": curMs, "durationMs": durMs, "rate": Double(chatPlaybackRate)]
    }

    stopAudioFile(clipId: nil)
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    stopAudioPlayerIfNeeded()

    let resolvedUrl: URL? = {
      if let parsed = URL(string: fileUri), parsed.isFileURL || parsed.scheme == "https" || parsed.scheme == "http" { return parsed }
      let cleanPath = fileUri.hasPrefix("file://") ? String(fileUri.dropFirst("file://".count)) : fileUri
      return cleanPath.isEmpty ? nil : URL(fileURLWithPath: cleanPath)
    }()
    guard let url = resolvedUrl, (!url.isFileURL || FileManager.default.fileExists(atPath: url.path)) else {
      emitChatAudioState("error", clipId: cleanClipId, player: nil)
      return ["ok": false, "status": "error", "error": "Audio file not found"]
    }

    configurePlaybackSession()
    if url.isFileURL, let player = try? AVAudioPlayer(contentsOf: url) {
      player.delegate = self
      player.volume = 1.0
      player.enableRate = true
      player.rate = chatPlaybackRate
      player.prepareToPlay()
      if player.play() {
        chatAudioPlayer = player
        activeChatClipId = cleanClipId
        startChatProgressTimer()
        emitChatAudioState("playing", clipId: cleanClipId, player: player)
        return [
          "ok": true,
          "status": "playing",
          "positionMs": 0,
          "durationMs": Int(max(0, player.duration * 1000)),
          "rate": Double(chatPlaybackRate),
        ]
      }
    }

    // Fallback to AVPlayer for streaming URLs or audio containers rejected by AVAudioPlayer.
    let item = AVPlayerItem(url: url)
    let av = AVPlayer(playerItem: item)
    av.volume = 1.0
    chatAvPlayer = av
    activeChatClipId = cleanClipId
    chatAvEndObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, self.chatAvPlayer === av else { return }
        let id = self.activeChatClipId
        let durSec = CMTimeGetSeconds(item.duration)
        let durMs = durSec.isFinite && durSec > 0 ? Int(durSec * 1000) : 0
        self.stopAvAudioPlayer()
        self.activeChatClipId = ""
        if !id.isEmpty {
          self.onAudioPlaybackEvent?(["clipId": id, "status": "ended", "positionMs": durMs, "durationMs": durMs])
        }
      }
    }
    chatAvTimeObserver = av.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: 0.25, preferredTimescale: 600),
      queue: .main
    ) { [weak self, weak av] time in
      Task { @MainActor [weak self, weak av] in
        guard let self, let av, self.chatAvPlayer === av, !self.activeChatClipId.isEmpty else { return }
        let posMs = Int(max(0, CMTimeGetSeconds(time) * 1000))
        let durSec = av.currentItem.map { CMTimeGetSeconds($0.duration) } ?? 0
        let durMs = durSec.isFinite && durSec > 0 ? Int(durSec * 1000) : 0
        self.onAudioPlaybackEvent?(["clipId": self.activeChatClipId, "status": av.rate > 0 ? "playing" : "paused", "positionMs": posMs, "durationMs": durMs, "rate": Double(self.chatPlaybackRate)])
      }
    }
    av.play()
    av.rate = chatPlaybackRate
    onAudioPlaybackEvent?(["clipId": cleanClipId, "status": "playing", "positionMs": 0, "durationMs": 0, "rate": Double(chatPlaybackRate)])
    return ["ok": true, "status": "playing", "positionMs": 0, "durationMs": 0, "rate": Double(chatPlaybackRate)]
  }

  private func stopAvAudioPlayer() {
    if let obs = chatAvTimeObserver, let av = chatAvPlayer {
      av.removeTimeObserver(obs)
    }
    chatAvTimeObserver = nil
    if let endObs = chatAvEndObserver {
      NotificationCenter.default.removeObserver(endObs)
      chatAvEndObserver = nil
    }
    chatAvPlayer?.pause()
    chatAvPlayer?.replaceCurrentItem(with: nil)
    chatAvPlayer = nil
  }

  func pauseAudioFile(clipId: String?) -> Bool {
    if let av = chatAvPlayer {
      if let clipId, !clipId.isEmpty, clipId != activeChatClipId { return false }
      let curMs = Int(max(0, CMTimeGetSeconds(av.currentTime()) * 1000))
      let durSec = av.currentItem.map { CMTimeGetSeconds($0.duration) } ?? 0
      let durMs = durSec.isFinite && durSec > 0 ? Int(durSec * 1000) : 0
      if av.timeControlStatus == .playing || av.rate > 0 {
        av.pause()
        onAudioPlaybackEvent?(["clipId": activeChatClipId, "status": "paused", "positionMs": curMs, "durationMs": durMs, "rate": Double(chatPlaybackRate)])
      }
      return true
    }
    guard let player = chatAudioPlayer else { return false }
    if let clipId, !clipId.isEmpty, clipId != activeChatClipId { return false }
    if player.isPlaying {
      player.pause()
      stopChatProgressTimer()
      emitChatAudioState("paused", clipId: activeChatClipId, player: player)
    }
    return true
  }

  func controlAudioFile(clipId: String?, positionMs: Double?, deltaMs: Double?, rate: Double?) -> [String: Any] {
    if let r = rate, r.isFinite {
      chatPlaybackRate = Float(min(max(r, 0.5), 2.5))
    }
    if let clipId, !clipId.isEmpty, !activeChatClipId.isEmpty, clipId != activeChatClipId {
      return ["ok": false, "status": "mismatch", "rate": Double(chatPlaybackRate)]
    }
    if let player = chatAudioPlayer {
      player.enableRate = true
      if player.isPlaying { player.rate = chatPlaybackRate }
      let durSec = max(0, player.duration)
      var nextSec = player.currentTime
      if let pos = positionMs, pos.isFinite {
        nextSec = max(0, min(durSec, pos / 1000.0))
        player.currentTime = nextSec
      } else if let delta = deltaMs, delta.isFinite {
        nextSec = max(0, min(durSec, player.currentTime + delta / 1000.0))
        player.currentTime = nextSec
      }
      let status = player.isPlaying ? "playing" : "paused"
      emitChatAudioState(status, clipId: activeChatClipId, player: player)
      return [
        "ok": true,
        "status": status,
        "positionMs": Int(max(0, nextSec * 1000)),
        "durationMs": Int(durSec * 1000),
        "rate": Double(chatPlaybackRate),
      ]
    }
    if let av = chatAvPlayer {
      let durSecRaw = av.currentItem.map { CMTimeGetSeconds($0.duration) } ?? 0
      let durSec = durSecRaw.isFinite && durSecRaw > 0 ? durSecRaw : 0
      var nextSec = max(0, CMTimeGetSeconds(av.currentTime()))
      if let pos = positionMs, pos.isFinite {
        nextSec = durSec > 0 ? max(0, min(durSec, pos / 1000.0)) : max(0, pos / 1000.0)
        av.seek(to: CMTime(seconds: nextSec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
      } else if let delta = deltaMs, delta.isFinite {
        let raw = nextSec + delta / 1000.0
        nextSec = durSec > 0 ? max(0, min(durSec, raw)) : max(0, raw)
        av.seek(to: CMTime(seconds: nextSec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
      }
      let wasPlaying = av.timeControlStatus == .playing || av.rate > 0
      if wasPlaying { av.rate = chatPlaybackRate }
      let posInt = Int(max(0, nextSec * 1000))
      let durInt = Int(max(0, durSec * 1000))
      let status = wasPlaying ? "playing" : "paused"
      onAudioPlaybackEvent?(["clipId": activeChatClipId, "status": status, "positionMs": posInt, "durationMs": durInt, "rate": Double(chatPlaybackRate)])
      return [
        "ok": true,
        "status": status,
        "positionMs": posInt,
        "durationMs": durInt,
        "rate": Double(chatPlaybackRate),
      ]
    }
    return ["ok": true, "status": "idle", "positionMs": 0, "durationMs": 0, "rate": Double(chatPlaybackRate)]
  }

  func stopAudioFile(clipId: String?) {
    if let clipId, !clipId.isEmpty, clipId != activeChatClipId { return }
    stopChatProgressTimer()
    stopAvAudioPlayer()
    if let player = chatAudioPlayer {
      player.stop()
      chatAudioPlayer = nil
    }
    if !activeChatClipId.isEmpty {
      let stoppedId = activeChatClipId
      activeChatClipId = ""
      onAudioPlaybackEvent?(["clipId": stoppedId, "status": "stopped", "positionMs": 0, "durationMs": 0])
    }
  }

  func stop() {
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    stopAudioPlayerIfNeeded()
    stopAudioFile(clipId: nil)
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor [weak self] in
      guard let self else { return }
      if self.chatAudioPlayer === player {
        let id = self.activeChatClipId
        let durationMs = Int(max(0, player.duration * 1000))
        self.stopChatProgressTimer()
        self.chatAudioPlayer = nil
        self.activeChatClipId = ""
        guard !id.isEmpty else { return }
        self.onAudioPlaybackEvent?([
          "clipId": id,
          "status": flag ? "ended" : "error",
          "positionMs": flag ? durationMs : 0,
          "durationMs": durationMs,
        ])
        return
      }
      guard self.audioPlayer === player else { return }
      let id = self.activePlayerUtteranceId
      self.audioPlayer = nil
      self.activePlayerUtteranceId = ""
      guard !id.isEmpty else { return }
      self.onEvent?(["utteranceId": id, "status": flag ? "done" : "error"])
    }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    Task { @MainActor [weak self] in
      guard let self else { return }
      if self.chatAudioPlayer === player {
        let id = self.activeChatClipId
        self.stopChatProgressTimer()
        self.chatAudioPlayer = nil
        self.activeChatClipId = ""
        guard !id.isEmpty else { return }
        self.onAudioPlaybackEvent?(["clipId": id, "status": "error", "positionMs": 0, "durationMs": 0])
        return
      }
      guard self.audioPlayer === player else { return }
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
