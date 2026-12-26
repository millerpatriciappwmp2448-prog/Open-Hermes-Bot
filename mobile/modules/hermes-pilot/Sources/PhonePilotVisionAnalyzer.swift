import CoreGraphics
import Foundation
import UIKit
import Vision

/// On-device Vision OCR + lightweight perceptual grid diffing (inspired by MuseDive's ActionSettle).
/// Converts JPEG frames captured by TrollVNC or NativeTouchCaptureEngine into:
/// 1. Normalized 0-1000 OCR text elements for deterministic text-targeted tapping.
/// 2. Compact 12x20 luminance grids (excluding status bar and home indicator) for fast settle detection.
final class PhonePilotVisionAnalyzer {
  static let shared = PhonePilotVisionAnalyzer()

  private static let gridCols = 12
  private static let gridRows = 20
  private static let pixelDiffThreshold: Int = 18
  private static let changedRatioThreshold: Double = 0.028
  private static let quietRatioThreshold: Double = 0.012

  private init() {}

  func enrichCaptureResult(_ result: [String: Any], includeOcr: Bool) -> [String: Any] {
    var enriched = result
    guard (result["ok"] as? Bool) == true,
          let jpegBase64 = result["jpegBase64"] as? String,
          let jpegData = Data(base64Encoded: jpegBase64),
          let image = UIImage(data: jpegData),
          let cgImage = image.cgImage
    else {
      return enriched
    }

    if let gridBytes = computePerceptualGrid(cgImage: cgImage) {
      enriched["frameGrid"] = gridBytes.base64EncodedString()
    }

    if includeOcr {
      let ocrStarted = Date()
      let elements = recognizeTextElements(cgImage: cgImage)
      enriched["ocrElements"] = elements
      enriched["ocrLatencyMs"] = Int(Date().timeIntervalSince(ocrStarted) * 1000)
    }

    return enriched
  }

  /// Downsamples the content region (excluding top status bar 6% and bottom home bar 4%)
  /// into a 12x20 8-bit grayscale grid for rapid frame-change and animation-settle checks.
  func computePerceptualGrid(cgImage: CGImage) -> Data? {
    let fullW = cgImage.width
    let fullH = cgImage.height
    guard fullW >= 16, fullH >= 16 else { return nil }

    let topCrop = Int(Double(fullH) * 0.06)
    let bottomCrop = Int(Double(fullH) * 0.04)
    let cropH = max(16, fullH - topCrop - bottomCrop)
    let cropRect = CGRect(x: 0, y: topCrop, width: fullW, height: cropH)
    let source = cgImage.cropping(to: cropRect) ?? cgImage

    let cols = Self.gridCols
    let rows = Self.gridRows
    var bytes = [UInt8](repeating: 0, count: cols * rows)
    let colorSpace = CGColorSpaceCreateDeviceGray()
    let drawn = bytes.withUnsafeMutableBytes { rawBuf -> Bool in
      guard let base = rawBuf.baseAddress else { return false }
      guard let ctx = CGContext(
        data: base,
        width: cols,
        height: rows,
        bitsPerComponent: 8,
        bytesPerRow: cols,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
      ) else {
        return false
      }
      ctx.interpolationQuality = .low
      ctx.draw(source, in: CGRect(x: 0, y: 0, width: cols, height: rows))
      return true
    }
    return drawn ? Data(bytes) : nil
  }

  func computeGridFromJpegBase64(_ jpegBase64: String) -> Data? {
    guard let data = Data(base64Encoded: jpegBase64),
          let image = UIImage(data: data),
          let cgImage = image.cgImage
    else {
      return nil
    }
    return computePerceptualGrid(cgImage: cgImage)
  }

  /// Returns fraction of cells [0, 1] whose luminance changed significantly between two grids.
  func diffRatio(_ lhs: Data, _ rhs: Data) -> Double {
    let count = min(lhs.count, rhs.count)
    guard count > 0 else { return 0 }
    var changed = 0
    for i in 0..<count {
      let delta = abs(Int(lhs[i]) - Int(rhs[i]))
      if delta >= Self.pixelDiffThreshold {
        changed += 1
      }
    }
    return Double(changed) / Double(count)
  }

  /// Runs offline Apple Vision OCR (Simplified/Traditional Chinese, English, Japanese)
  /// and returns up to 60 reading-order text boxes normalized to 0-1000 top-left coordinates.
  func recognizeTextElements(cgImage: CGImage, maxElements: Int = 60) -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US", "ja-JP"]
    request.minimumTextHeight = 0.012

    let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
    do {
      try handler.perform([request])
    } catch {
      return []
    }

    guard let observations = request.results, !observations.isEmpty else {
      return []
    }

    struct RawElement {
      let text: String
      let x: Int
      let y: Int
      let w: Int
      let h: Int
      let confidence: Double
    }

    var parsed: [RawElement] = []
    parsed.reserveCapacity(observations.count)

    for obs in observations {
      guard let candidate = obs.topCandidates(1).first else { continue }
      let cleaned = candidate.string
        .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
      if cleaned.isEmpty { continue }
      if candidate.confidence < 0.25 { continue }

      let box = obs.boundingBox
      guard box.origin.x.isFinite, box.origin.y.isFinite, box.size.width.isFinite, box.size.height.isFinite else { continue }
      let cx = Int(round((box.origin.x + box.size.width * 0.5) * 1000.0))
      // Vision origin is bottom-left; HermesPilot uses top-left (0, 0) to (1000, 1000).
      let cy = Int(round((1.0 - (box.origin.y + box.size.height * 0.5)) * 1000.0))
      let w = max(1, Int(round(box.size.width * 1000.0)))
      let h = max(1, Int(round(box.size.height * 1000.0)))

      parsed.append(
        RawElement(
          text: String(cleaned.prefix(64)),
          x: max(0, min(1000, cx)),
          y: max(0, min(1000, cy)),
          w: min(1000, w),
          h: min(1000, h),
          confidence: Double(candidate.confidence)
        )
      )
    }

    // Sort top-to-bottom (row bands of 18/1000), then left-to-right.
    parsed.sort { a, b in
      let rowA = a.y / 18
      let rowB = b.y / 18
      if rowA != rowB { return rowA < rowB }
      return a.x < b.x
    }

    var deduped: [[String: Any]] = []
    deduped.reserveCapacity(min(maxElements, parsed.count))
    for item in parsed {
      if deduped.count >= maxElements { break }
      deduped.append([
        "text": item.text,
        "x": item.x,
        "y": item.y,
        "w": item.w,
        "h": item.h,
        "confidence": round(item.confidence * 100.0) / 100.0,
      ])
    }
    return deduped
  }

  /// Polls frames until the screen either settles after a visible change or reaches the budget.
  /// Returns the final OCR-enriched frame so the caller can reuse it directly for the next step.
  func waitForSettle(
    captureRawFrame: () -> [String: Any],
    baselineGridBase64: String,
    timeoutMs: Int,
    quietMs: Int,
    includeOcr: Bool
  ) -> [String: Any] {
    let clampedTimeoutMs = max(400, min(6000, timeoutMs))
    let clampedQuietMs = max(150, min(1500, quietMs))
    let started = Date()
    let baseline = Data(base64Encoded: baselineGridBase64)

    var probes = 0
    var sawChange = false
    var quietSince: Date? = nil
    var prevGrid: Data? = baseline
    var lastRawFrame: [String: Any]? = nil
    var lastGrid: Data? = nil

    // Brief initial pause lets UIKit/SpringBoard start its transition before the first probe.
    Thread.sleep(forTimeInterval: 0.24)

    while true {
      let elapsedMs = Int(Date().timeIntervalSince(started) * 1000)
      let raw = captureRawFrame()
      probes += 1

      if (raw["ok"] as? Bool) == true, let b64 = raw["jpegBase64"] as? String {
        lastRawFrame = raw
        if let grid = computeGridFromJpegBase64(b64) {
          lastGrid = grid
          if let base = baseline, diffRatio(base, grid) >= Self.changedRatioThreshold {
            sawChange = true
          }
          if let prev = prevGrid {
            let stepDelta = diffRatio(prev, grid)
            if stepDelta < Self.quietRatioThreshold {
              if quietSince == nil {
                quietSince = Date()
              }
            } else {
              sawChange = true
              quietSince = nil
            }
          }
          prevGrid = grid
        }
      }

      let now = Date()
      let totalElapsedMs = Int(now.timeIntervalSince(started) * 1000)

      if let qs = quietSince {
        let quietElapsedMs = Int(now.timeIntervalSince(qs) * 1000)
        // If we already observed a change and it went quiet, return immediately.
        // If no change occurred after ~950ms and the screen stayed quiet, stop waiting early.
        if (sawChange && quietElapsedMs >= clampedQuietMs) || (!sawChange && totalElapsedMs >= 950 && quietElapsedMs >= clampedQuietMs) {
          var finalFrame = lastRawFrame ?? ["ok": false]
          if (finalFrame["ok"] as? Bool) == true {
            finalFrame = enrichCaptureResult(finalFrame, includeOcr: includeOcr)
            if let lastGrid { finalFrame["frameGrid"] = lastGrid.base64EncodedString() }
          }
          return [
            "ok": true,
            "settled": true,
            "changed": sawChange,
            "elapsedMs": totalElapsedMs,
            "probes": probes,
            "frame": finalFrame,
          ]
        }
      }

      if totalElapsedMs >= clampedTimeoutMs || elapsedMs >= clampedTimeoutMs {
        var finalFrame = lastRawFrame ?? ["ok": false]
        if (finalFrame["ok"] as? Bool) == true {
          finalFrame = enrichCaptureResult(finalFrame, includeOcr: includeOcr)
          if let lastGrid { finalFrame["frameGrid"] = lastGrid.base64EncodedString() }
        }
        return [
          "ok": true,
          "settled": false,
          "changed": sawChange,
          "elapsedMs": totalElapsedMs,
          "probes": probes,
          "frame": finalFrame,
        ]
      }

      Thread.sleep(forTimeInterval: 0.22)
    }
  }
}
