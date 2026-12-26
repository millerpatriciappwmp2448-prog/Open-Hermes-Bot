import Accelerate
import Foundation

/// Adaptive DSP Voice Activity Detector (VAD) built on Apple Accelerate (vDSP).
/// Tracks ambient noise floor with asymmetric attack/release, enforces multi-frame
/// onset confirmation, applies elevated barge-in thresholds while the bot is speaking
/// (to reject speaker echo), and uses natural speech hangover to prevent mid-sentence cutoffs.
public final class HermesAdaptiveVad {
  public static let shared = HermesAdaptiveVad()

  private let lock = NSLock()
  private var noiseFloor: Double = 0.04
  private var isSpeaking: Bool = false
  private var consecutiveAbove: Int = 0
  private var speechStartedAtMs: Double = 0
  private var lastSpeechAtMs: Double = 0
  private var lastEvalAtMs: Double = 0

  public init() {}

  public func reset() {
    lock.lock()
    defer { lock.unlock() }
    noiseFloor = 0.04
    isSpeaking = false
    consecutiveAbove = 0
    speechStartedAtMs = 0
    lastSpeechAtMs = 0
    lastEvalAtMs = 0
  }

  /// Evaluates a raw Float32 PCM frame using Accelerate vDSP RMS + zero-crossing rate.
  public func evaluatePcmFrame(
    _ samples: [Float],
    sampleRate: Double = 16000,
    timestampMs: Double,
    isBotSpeaking: Bool
  ) -> [String: Any] {
    guard !samples.isEmpty else {
      return evaluateLevel(0, timestampMs: timestampMs, isBotSpeaking: isBotSpeaking, spectralSpeechLikely: false)
    }

    var rms: Float = 0
    vDSP_rmsqv(samples, 1, &rms, vDSP_Length(samples.count))

    // Zero-crossing rate helps distinguish voiced speech (moderate ZCR) from broadband hiss/fan noise (high ZCR).
    var crossings = 0
    for i in 1..<samples.count {
      if (samples[i - 1] >= 0 && samples[i] < 0) || (samples[i - 1] < 0 && samples[i] >= 0) {
        crossings += 1
      }
    }
    let durationSec = max(0.001, Double(samples.count) / max(8000, sampleRate))
    let zcrPerSec = Double(crossings) / durationSec
    let spectralSpeechLikely = zcrPerSec >= 90 && zcrPerSec <= 3800

    let normalized = min(1.0, max(0.0, Double(rms) * 3.8))
    return evaluateLevel(
      normalized,
      timestampMs: timestampMs,
      isBotSpeaking: isBotSpeaking,
      spectralSpeechLikely: spectralSpeechLikely
    )
  }

  /// Evaluates a normalized microphone envelope level in [0, 1].
  public func evaluateLevel(
    _ rawLevel: Double,
    timestampMs: Double,
    isBotSpeaking: Bool,
    spectralSpeechLikely: Bool = true
  ) -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }

    let safeRaw = rawLevel.isFinite ? rawLevel : 0.0
    let level = max(0.0, min(1.0, safeRaw))
    let now = (timestampMs.isFinite && timestampMs > 0) ? timestampMs : (Date().timeIntervalSince1970 * 1000.0)

    // Reset stale session if idle for > 8 seconds.
    if lastEvalAtMs > 0 && (now - lastEvalAtMs) > 8000 {
      noiseFloor = min(0.08, max(0.02, level))
      isSpeaking = false
      consecutiveAbove = 0
      speechStartedAtMs = 0
      lastSpeechAtMs = 0
    }
    lastEvalAtMs = now

    // Adaptive noise floor: slowly rise during quiet ambience, drop faster when room quiets down.
    if !isSpeaking {
      let alpha = level < noiseFloor ? 0.18 : 0.04
      noiseFloor = max(0.015, min(0.32, noiseFloor + (level - noiseFloor) * alpha))
    }

    let baseMargin = isBotSpeaking ? 0.16 : 0.075
    let ratioFactor = isBotSpeaking ? 2.4 : 1.75
    let onsetThreshold = min(0.75, max(noiseFloor * ratioFactor, noiseFloor + baseMargin))
    let sustainThreshold = max(noiseFloor * 1.35, noiseFloor + 0.045)
    let requiredOnsetFrames = isBotSpeaking ? 3 : 2
    let hangoverMs: Double = 680

    var event = "none"
    var bargeIn = false

    if !isSpeaking {
      if level >= onsetThreshold && spectralSpeechLikely {
        consecutiveAbove += 1
        if consecutiveAbove >= requiredOnsetFrames {
          isSpeaking = true
          speechStartedAtMs = now
          lastSpeechAtMs = now
          event = "speech_start"
          if isBotSpeaking {
            bargeIn = true
          }
        }
      } else {
        consecutiveAbove = 0
      }
    } else {
      if level >= sustainThreshold {
        lastSpeechAtMs = now
      } else if (now - lastSpeechAtMs) >= hangoverMs {
        isSpeaking = false
        consecutiveAbove = 0
        event = "speech_end"
      }
    }

    let silenceMs = isSpeaking ? max(0, now - lastSpeechAtMs) : 0
    let speechMs = isSpeaking ? max(0, now - speechStartedAtMs) : 0
    let snr = level / max(0.01, noiseFloor)

    return [
      "speaking": isSpeaking,
      "event": event,
      "bargeIn": bargeIn,
      "level": round(level * 1000.0) / 1000.0,
      "noiseFloor": round(noiseFloor * 1000.0) / 1000.0,
      "threshold": round(onsetThreshold * 1000.0) / 1000.0,
      "snr": round(snr * 100.0) / 100.0,
      "speechMs": speechMs.isFinite ? Int(min(speechMs, Double(Int32.max))) : 0,
      "silenceMs": silenceMs.isFinite ? Int(min(silenceMs, Double(Int32.max))) : 0,
    ]
  }
}
