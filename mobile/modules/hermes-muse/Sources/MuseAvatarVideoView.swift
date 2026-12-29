import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import ExpoModulesCore
import Foundation
import QuartzCore
import UIKit

enum MuseAvatarResourceLoader {
  private static func resourceBundle() -> Bundle? {
    let moduleBundle = Bundle(for: HermesMuseModule.self)
    if let url = moduleBundle.url(forResource: "HermesMuseResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    if let url = Bundle.main.url(forResource: "HermesMuseResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    for bundle in Bundle.allBundles {
      if bundle.bundleURL.lastPathComponent == "HermesMuseResources.bundle" {
        return bundle
      }
      if let url = bundle.url(forResource: "HermesMuseResources", withExtension: "bundle"),
         let nested = Bundle(url: url) {
        return nested
      }
    }
    return nil
  }

  static func defaultVideoURL() -> URL? {
    if let url = resourceBundle()?.url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    if let url = Bundle(for: HermesMuseModule.self).url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    if let url = Bundle.main.url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    for bundle in Bundle.allBundles {
      if let url = bundle.url(forResource: "default-avatar", withExtension: "mp4") {
        return url
      }
    }
    return nil
  }

  static func defaultPosterImage() -> UIImage? {
    if let bundle = resourceBundle(),
       let path = bundle.path(forResource: "default-avatar", ofType: "jpg"),
       let img = UIImage(contentsOfFile: path) {
      return img
    }
    if let path = Bundle(for: HermesMuseModule.self).path(forResource: "default-avatar", ofType: "jpg"),
       let img = UIImage(contentsOfFile: path) {
      return img
    }
    if let path = Bundle.main.path(forResource: "default-avatar", ofType: "jpg"),
       let img = UIImage(contentsOfFile: path) {
      return img
    }
    return UIImage(named: "default-avatar.jpg")
  }
}

@MainActor
final class MuseSharedAvatarPlayerPool {
  static let shared = MuseSharedAvatarPlayerPool()

  private final class Entry {
    let key: String
    let url: URL
    var frameHandlers: [ObjectIdentifier: (CGImage) -> Void] = [:]
    var errorHandlers: [ObjectIdentifier: @MainActor @Sendable () -> Void] = [:]
    var lastFrame: CGImage?
    var cachedFrames: [(image: CGImage, delay: Double)] = []
    var cacheBytes: Int = 0
    var cachedPlaybackIndex: Int = 0
    var nextFrameAt: CFTimeInterval = 0
    var failedUnrecoverable: Bool = false
    var pumpTask: Task<Void, Never>?
    var pumpGeneration: UInt64 = 0
    var pumpStartedAt: CFTimeInterval = 0
    var cleanupTask: Task<Void, Never>?
    var lastUsedAt: Date = Date()

    init(key: String, url: URL) {
      self.key = key
      self.url = url
    }
  }

  private enum FrameStep {
    case end
    case skip(Double)
    case frame(CGImage, Double)
  }

  private var entries: [String: Entry] = [:]
  private let maxConcurrentPumps = 2
  private let maxCachedEntries = 6
  private let maxCachedFramesPerEntry = 96
  private let maxSingleEntryCacheBytes = 7 * 1024 * 1024
  private let maxCacheBytesTotal = 28 * 1024 * 1024
  private var totalCacheBytes = 0
  private var cachePlaybackTask: Task<Void, Never>?
  private var memoryWarningUntil: Date = .distantPast
  private var memoryRecoveryTask: Task<Void, Never>?
  private var appObservers: [NSObjectProtocol] = []

  private init() {
    let fg = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.resumeAllActive()
      }
    }
    let active = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.resumeAllActive()
      }
    }
    let resign = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.pauseAll()
      }
    }
    let bg = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.pauseAll()
      }
    }
    let mem = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.handleMemoryWarning()
      }
    }
    appObservers = [fg, active, resign, bg, mem]
  }

  private var isMemoryWarningActive: Bool {
    Date() < memoryWarningUntil
  }

  func acquire(
    url: URL,
    ownerId: ObjectIdentifier,
    onFrame: @escaping (CGImage) -> Void,
    onError: (@MainActor @Sendable () -> Void)? = nil
  ) {
    let key = url.absoluteString
    let entry: Entry
    if let existing = entries[key] {
      entry = existing
      entry.cleanupTask?.cancel()
      entry.cleanupTask = nil
    } else {
      entry = Entry(key: key, url: url)
      entries[key] = entry
    }
    entry.lastUsedAt = Date()
    entry.frameHandlers[ownerId] = onFrame
    if let onError {
      entry.errorHandlers[ownerId] = onError
    } else {
      entry.errorHandlers.removeValue(forKey: ownerId)
    }
    if let cachedFrame = entry.lastFrame {
      onFrame(cachedFrame)
    }
    if entry.failedUnrecoverable {
      if let onError {
        Task { @MainActor in onError() }
      }
      return
    }
    guard UIApplication.shared.applicationState != .background else { return }
    if !entry.cachedFrames.isEmpty {
      startCachePlaybackIfNeeded()
      return
    }
    let runningPumps = entries.values.filter { $0.pumpTask != nil }
    if runningPumps.count < maxConcurrentPumps {
      startPumpIfNeeded(entry)
    } else {
      let nowMono = CACurrentMediaTime()
      let allRecentlyStarted = runningPumps.allSatisfy { (nowMono - $0.pumpStartedAt) < 1.5 }
      if !allRecentlyStarted {
        startPumpIfNeeded(entry)
      }
    }
  }

  func ensureRunning(url: URL) {
    guard UIApplication.shared.applicationState != .background else { return }
    guard let entry = entries[url.absoluteString],
          !entry.frameHandlers.isEmpty,
          !entry.failedUnrecoverable else { return }
    if !entry.cachedFrames.isEmpty {
      startCachePlaybackIfNeeded()
      return
    }
    guard entry.pumpTask == nil else { return }
    let runningCount = entries.values.reduce(0) { $0 + ($1.pumpTask != nil ? 1 : 0) }
    guard runningCount < maxConcurrentPumps else { return }
    startPumpIfNeeded(entry)
  }

  private func cancelPump(_ entry: Entry) {
    entry.pumpGeneration &+= 1
    entry.pumpTask?.cancel()
    entry.pumpTask = nil
  }

  private func clearCacheForEntry(_ entry: Entry) {
    if entry.cacheBytes > 0 {
      totalCacheBytes = max(0, totalCacheBytes - entry.cacheBytes)
    }
    entry.cacheBytes = 0
    entry.cachedFrames.removeAll(keepingCapacity: false)
    entry.cachedPlaybackIndex = 0
    entry.nextFrameAt = 0
  }

  private func canStoreCache(bytesNeeded: Int, forKey keepKey: String) -> Bool {
    guard !isMemoryWarningActive, bytesNeeded > 0 else { return false }
    while true {
      let cachedOthers = entries.values.filter { $0.key != keepKey && !$0.cachedFrames.isEmpty }
      let overEntries = cachedOthers.count >= maxCachedEntries
      let overBytes = (totalCacheBytes + bytesNeeded) > maxCacheBytesTotal
      if !overEntries && !overBytes {
        return true
      }
      if let unused = cachedOthers
        .filter({ $0.frameHandlers.isEmpty })
        .sorted(by: { $0.lastUsedAt < $1.lastUsedAt })
        .first {
        clearCacheForEntry(unused)
        continue
      }
      return false
    }
  }

  private func waitingUncachedEntries(excluding excludedKey: String? = nil) -> [Entry] {
    entries.values
      .filter {
        $0.key != excludedKey
          && !$0.frameHandlers.isEmpty
          && $0.cachedFrames.isEmpty
          && !$0.failedUnrecoverable
          && $0.pumpTask == nil
      }
      .sorted { $0.lastUsedAt < $1.lastUsedAt }
  }

  private func hasWaitingUncachedEntry(excluding excludedKey: String? = nil) -> Bool {
    entries.values.contains {
      $0.key != excludedKey
        && !$0.frameHandlers.isEmpty
        && $0.cachedFrames.isEmpty
        && !$0.failedUnrecoverable
        && $0.pumpTask == nil
    }
  }

  private func scheduleNextWaitingPump(excluding excludedKey: String? = nil) {
    guard UIApplication.shared.applicationState != .background else { return }
    let runningCount = entries.values.reduce(0) { $0 + ($1.pumpTask != nil ? 1 : 0) }
    var available = maxConcurrentPumps - runningCount
    guard available > 0 else { return }
    for candidate in waitingUncachedEntries(excluding: excludedKey) {
      guard available > 0 else { break }
      startPumpIfNeeded(candidate)
      available -= 1
    }
  }

  private func startCachePlaybackIfNeeded() {
    guard UIApplication.shared.applicationState != .background else { return }
    let hasPlayableCache = entries.values.contains { !$0.frameHandlers.isEmpty && !$0.cachedFrames.isEmpty }
    guard hasPlayableCache else {
      cachePlaybackTask?.cancel()
      cachePlaybackTask = nil
      return
    }
    guard cachePlaybackTask == nil else { return }
    cachePlaybackTask = Task { @MainActor [weak self] in
      while !Task.isCancelled {
        guard let self else { break }
        guard UIApplication.shared.applicationState != .background else { break }
        let now = CACurrentMediaTime()
        var earliestDue = now + 0.05
        var activeCount = 0

        for entry in self.entries.values {
          guard !entry.frameHandlers.isEmpty, !entry.cachedFrames.isEmpty else { continue }
          activeCount += 1
          if entry.nextFrameAt <= 0 || now > entry.nextFrameAt + 0.35 {
            entry.nextFrameAt = now
          }
          if now + 0.004 >= entry.nextFrameAt {
            let count = entry.cachedFrames.count
            let idx = entry.cachedPlaybackIndex % count
            let frameItem = entry.cachedFrames[idx]
            entry.cachedPlaybackIndex = (idx + 1) % count
            let delay = max(0.048, min(0.25, frameItem.delay))
            entry.nextFrameAt = max(now + 0.016, min(now + delay, entry.nextFrameAt + delay))
            entry.lastFrame = frameItem.image
            for handler in entry.frameHandlers.values {
              handler(frameItem.image)
            }
          }
          earliestDue = min(earliestDue, entry.nextFrameAt)
        }

        if activeCount == 0 { break }
        let sleepSec = min(0.05, max(0.016, earliestDue - CACurrentMediaTime()))
        try? await Task.sleep(nanoseconds: UInt64(sleepSec * 1_000_000_000))
      }
      self?.cachePlaybackTask = nil
    }
  }

  private func updateCachePlaybackLoopLocked() {
    let hasPlayableCache = entries.values.contains { !$0.frameHandlers.isEmpty && !$0.cachedFrames.isEmpty }
    if hasPlayableCache {
      startCachePlaybackIfNeeded()
    } else {
      cachePlaybackTask?.cancel()
      cachePlaybackTask = nil
    }
  }

  func release(forKey key: String, ownerId: ObjectIdentifier) {
    guard !key.isEmpty, let entry = entries[key] else { return }
    entry.frameHandlers.removeValue(forKey: ownerId)
    entry.errorHandlers.removeValue(forKey: ownerId)
    if entry.frameHandlers.isEmpty {
      if entry.pumpTask != nil && hasWaitingUncachedEntry(excluding: key) {
        cancelPump(entry)
        scheduleNextWaitingPump()
      }
      entry.cleanupTask?.cancel()
      entry.cleanupTask = Task { @MainActor [weak self] in
        try? await Task.sleep(nanoseconds: 1_200_000_000)
        guard let self, !Task.isCancelled else { return }
        guard let current = self.entries[key], current === entry, current.frameHandlers.isEmpty else { return }
        self.cancelPump(current)
        self.clearCacheForEntry(current)
        self.entries.removeValue(forKey: key)
        self.updateCachePlaybackLoopLocked()
        self.scheduleNextWaitingPump()
      }
    }
  }

  private func resumeAllActive() {
    guard UIApplication.shared.applicationState != .background else { return }
    updateCachePlaybackLoopLocked()
    scheduleNextWaitingPump()
  }

  private func pauseAll() {
    memoryRecoveryTask?.cancel()
    memoryRecoveryTask = nil
    cachePlaybackTask?.cancel()
    cachePlaybackTask = nil
    for entry in entries.values {
      cancelPump(entry)
    }
  }

  private func handleMemoryWarning() {
    memoryWarningUntil = Date().addingTimeInterval(25.0)
    cachePlaybackTask?.cancel()
    cachePlaybackTask = nil
    totalCacheBytes = 0
    var emptyKeys: [String] = []
    var activeKeys: [(String, Date)] = []
    for (key, entry) in entries {
      entry.lastFrame = nil
      entry.cachedFrames.removeAll(keepingCapacity: false)
      entry.cacheBytes = 0
      entry.cachedPlaybackIndex = 0
      entry.nextFrameAt = 0
      if entry.frameHandlers.isEmpty {
        entry.cleanupTask?.cancel()
        entry.cleanupTask = nil
        cancelPump(entry)
        emptyKeys.append(key)
      } else if entry.pumpTask != nil {
        activeKeys.append((key, entry.lastUsedAt))
      }
    }
    for key in emptyKeys {
      entries.removeValue(forKey: key)
    }
    if activeKeys.count > 1 {
      let victims = activeKeys.sorted { $0.1 < $1.1 }.dropLast(1)
      for (key, _) in victims {
        if let entry = entries[key] {
          cancelPump(entry)
        }
      }
    }
    memoryRecoveryTask?.cancel()
    memoryRecoveryTask = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 2_500_000_000)
      guard let self, !Task.isCancelled else { return }
      self.memoryRecoveryTask = nil
      self.resumeAllActive()
    }
  }

  private func enforcePumpCapLocked(keeping activeKey: String) {
    let running = entries.values
      .filter { $0.key != activeKey && $0.pumpTask != nil }
      .sorted { $0.lastUsedAt < $1.lastUsedAt }
    var excess = running.count - (maxConcurrentPumps - 1)
    for victim in running where excess > 0 {
      cancelPump(victim)
      excess -= 1
    }
  }

  private func markEntryUnrecoverable(_ entry: Entry) {
    entry.failedUnrecoverable = true
    let handlers = Array(entry.errorHandlers.values)
    for handler in handlers {
      handler()
    }
  }

  private func startPumpIfNeeded(_ entry: Entry) {
    guard entry.pumpTask == nil, entry.cachedFrames.isEmpty, !entry.failedUnrecoverable else { return }
    entry.lastUsedAt = Date()
    entry.pumpStartedAt = CACurrentMediaTime()
    enforcePumpCapLocked(keeping: entry.key)
    entry.pumpGeneration &+= 1
    let pumpGen = entry.pumpGeneration
    let pumpStartedAt = entry.pumpStartedAt
    let url = entry.url
    let cacheFramesLimit = maxCachedFramesPerEntry
    let cacheSingleByteLimit = maxSingleEntryCacheBytes
    entry.pumpTask = Task.detached(priority: .userInitiated) { [weak self, weak entry] in
      let asset = AVURLAsset(url: url)
      guard let tracks = try? await asset.loadTracks(withMediaType: .video),
            let videoTrack = tracks.first else {
        await MainActor.run {
          guard let self else { return }
          if let entry, self.entries[entry.key] === entry, entry.pumpGeneration == pumpGen {
            entry.pumpTask = nil
            self.markEntryUnrecoverable(entry)
          }
          self.scheduleNextWaitingPump()
        }
        return
      }
      let preferredTransform = (try? await videoTrack.load(.preferredTransform)) ?? .identity
      var loopPassCount = 0

      while !Task.isCancelled {
        let stateCheck = await MainActor.run { () -> (canRun: Bool, shouldCollectCache: Bool) in
          let active = UIApplication.shared.applicationState != .background
          guard let self, let entry,
                self.entries[entry.key] === entry,
                entry.pumpGeneration == pumpGen,
                !entry.frameHandlers.isEmpty else {
            return (false, false)
          }
          let canCache = !self.isMemoryWarningActive
            && entry.cachedFrames.isEmpty
            && self.totalCacheBytes < self.maxCacheBytesTotal
          return (active, canCache)
        }
        if !stateCheck.canRun || Task.isCancelled { break }
        guard let reader = try? AVAssetReader(asset: asset) else {
          await MainActor.run {
            if let self, let entry, self.entries[entry.key] === entry, entry.pumpGeneration == pumpGen {
              self.markEntryUnrecoverable(entry)
            }
          }
          break
        }
        let outputSettings: [String: Any] = [
          kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        ]
        let output = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: outputSettings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else {
          await MainActor.run {
            if let self, let entry, self.entries[entry.key] === entry, entry.pumpGeneration == pumpGen {
              self.markEntryUnrecoverable(entry)
            }
          }
          break
        }
        reader.add(output)
        guard reader.startReading() else {
          await MainActor.run {
            if let self, let entry, self.entries[entry.key] === entry, entry.pumpGeneration == pumpGen {
              self.markEntryUnrecoverable(entry)
            }
          }
          break
        }

        var loopStart = CACurrentMediaTime()
        var firstPts: Double?
        var decodedInPass = 0
        var lastPts = 0.0
        var lastEmittedAt = -1.0
        var lastWallEmit = 0.0
        let minFrameInterval = 0.048
        var passCacheFrames: [(image: CGImage, delay: Double)] = []
        var passCacheBytes = 0
        var passCacheAborted = !stateCheck.shouldCollectCache
        var prevCachedPts: Double?

        while !Task.isCancelled {
          let step: FrameStep = autoreleasepool {
            guard let sampleBuffer = output.copyNextSampleBuffer() else { return .end }
            let cmTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
            let ptsSec = (cmTime.isValid && cmTime.isNumeric) ? cmTime.seconds : (lastPts + (1.0 / 24.0))
            if lastEmittedAt >= 0, (ptsSec - lastEmittedAt) < minFrameInterval {
              return .skip(ptsSec)
            }
            guard let cgImage = Self.makeCGImage(from: sampleBuffer, transform: preferredTransform) else {
              return .skip(ptsSec)
            }
            return .frame(cgImage, ptsSec)
          }
          switch step {
          case .end:
            break
          case .skip(let ptsSec):
            lastPts = ptsSec
            continue
          case .frame(let image, let ptsSec):
            lastPts = ptsSec
            lastEmittedAt = ptsSec
            if firstPts == nil {
              firstPts = ptsSec
              loopStart = CACurrentMediaTime()
            }
            decodedInPass += 1
            if !passCacheAborted {
              let (cachedImg, imgBytes) = Self.downsampleForCache(image, maxSide: 144.0)
              if let prevPts = prevCachedPts, !passCacheFrames.isEmpty {
                let prevIdx = passCacheFrames.count - 1
                passCacheFrames[prevIdx].delay = max(minFrameInterval, min(0.25, ptsSec - prevPts))
              }
              prevCachedPts = ptsSec
              passCacheFrames.append((cachedImg, 0.06))
              passCacheBytes += imgBytes
              if passCacheFrames.count > cacheFramesLimit || passCacheBytes > cacheSingleByteLimit {
                passCacheAborted = true
                passCacheFrames.removeAll(keepingCapacity: false)
                passCacheBytes = 0
              }
            }
            let relPts = max(0, ptsSec - (firstPts ?? 0))
            let now = CACurrentMediaTime()
            var targetTime = loopStart + relPts
            if now > targetTime + 0.25 {
              // Resync after UI/CPU stall instead of blasting catch-up frames at high speed.
              loopStart = now - relPts
              targetTime = now
            }
            let minWallTarget = lastWallEmit > 0 ? (lastWallEmit + minFrameInterval) : now
            let wait = min(0.25, max(targetTime, minWallTarget) - now)
            if wait > 0.002 {
              try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            }
            lastWallEmit = CACurrentMediaTime()
            if Task.isCancelled { break }
            await MainActor.run {
              guard let self, let entry,
                    self.entries[entry.key] === entry,
                    entry.pumpGeneration == pumpGen,
                    !entry.frameHandlers.isEmpty else { return }
              entry.lastFrame = image
              for handler in entry.frameHandlers.values {
                handler(image)
              }
            }
            continue
          }
          break
        }

        reader.cancelReading()
        if decodedInPass == 0 {
          await MainActor.run {
            if let self, let entry, self.entries[entry.key] === entry, entry.pumpGeneration == pumpGen {
              self.markEntryUnrecoverable(entry)
            }
          }
          break
        }
        if !Task.isCancelled && !passCacheAborted && !passCacheFrames.isEmpty {
          let candidateFrames = passCacheFrames
          let candidateBytes = passCacheBytes
          passCacheFrames.removeAll(keepingCapacity: false)
          passCacheBytes = 0
          let storedInCache = await MainActor.run { () -> Bool in
            guard let self, let entry,
                  self.entries[entry.key] === entry,
                  entry.pumpGeneration == pumpGen,
                  !entry.frameHandlers.isEmpty else { return false }
            guard self.canStoreCache(bytesNeeded: candidateBytes, forKey: entry.key) else {
              return false
            }
            self.clearCacheForEntry(entry)
            entry.cachedFrames = candidateFrames
            entry.cacheBytes = candidateBytes
            entry.cachedPlaybackIndex = 0
            entry.nextFrameAt = CACurrentMediaTime() + max(0.048, candidateFrames.last?.delay ?? 0.06)
            self.totalCacheBytes += candidateBytes
            self.startCachePlaybackIfNeeded()
            return true
          }
          if storedInCache {
            break
          }
        } else {
          passCacheFrames.removeAll(keepingCapacity: false)
          passCacheBytes = 0
        }
        loopPassCount += 1
        let elapsed = CACurrentMediaTime() - pumpStartedAt
        if loopPassCount >= 1 && elapsed >= 3.5 {
          let shouldYield = await MainActor.run { () -> Bool in
            guard let self, let entry,
                  self.entries[entry.key] === entry,
                  entry.pumpGeneration == pumpGen else { return false }
            if self.hasWaitingUncachedEntry(excluding: entry.key) {
              entry.lastUsedAt = Date()
              return true
            }
            return false
          }
          if shouldYield {
            break
          }
        }
      }

      await MainActor.run {
        guard let self else { return }
        if let entry, entry.pumpGeneration == pumpGen {
          entry.pumpTask = nil
        }
        self.scheduleNextWaitingPump()
      }
    }
  }

  nonisolated private static func downsampleForCache(_ image: CGImage, maxSide: CGFloat = 144.0) -> (CGImage, Int) {
    let w = image.width
    let h = image.height
    let maxDim = max(w, h)
    if maxDim <= Int(maxSide) {
      let bytes = max(1, image.bytesPerRow * h)
      return (image, bytes)
    }
    let scale = maxSide / CGFloat(max(1, maxDim))
    let outW = max(1, Int((CGFloat(w) * scale).rounded()))
    let outH = max(1, Int((CGFloat(h) * scale).rounded()))
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfoRaw = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: outW,
      height: outH,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: colorSpace,
      bitmapInfo: bitmapInfoRaw
    ) else {
      return (image, max(1, image.bytesPerRow * h))
    }
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: outW, height: outH))
    if let scaled = ctx.makeImage() {
      let bytes = max(1, scaled.bytesPerRow * outH)
      return (scaled, bytes)
    }
    return (image, max(1, image.bytesPerRow * h))
  }

  nonisolated private static func makeCGImage(from sampleBuffer: CMSampleBuffer, transform: CGAffineTransform) -> CGImage? {
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return nil }
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    guard width > 0, height > 0, bytesPerRow > 0,
          width <= 4096, height <= 4096, bytesPerRow <= 32768,
          let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) else {
      return nil
    }
    let byteCount = bytesPerRow * height
    guard byteCount > 0, byteCount <= 32 * 1024 * 1024 else { return nil }

    let copiedData = Data(bytes: baseAddress, count: byteCount)
    guard let provider = CGDataProvider(data: copiedData as CFData) else { return nil }
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfoRaw = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
    let cgBitmapInfo = CGBitmapInfo(rawValue: bitmapInfoRaw)
    guard let rawImage = CGImage(
      width: width,
      height: height,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: cgBitmapInfo,
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    ) else {
      return nil
    }

    if width <= 256 && height <= 256 && transform.isIdentity {
      return rawImage
    }

    let rawRect = CGRect(x: 0, y: 0, width: width, height: height)
    let transformedRect = rawRect.applying(transform)
    guard transformedRect.width.isFinite, transformedRect.height.isFinite else { return rawImage }
    let maxExtent = max(1.0, max(abs(transformedRect.width), abs(transformedRect.height)))
    let scale = min(1.0, 256.0 / maxExtent)
    let outWidth = max(1, Int((abs(transformedRect.width) * scale).rounded()))
    let outHeight = max(1, Int((abs(transformedRect.height) * scale).rounded()))
    guard let ctx = CGContext(
      data: nil,
      width: outWidth,
      height: outHeight,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: colorSpace,
      bitmapInfo: bitmapInfoRaw
    ) else {
      return rawImage
    }
    ctx.interpolationQuality = .medium
    ctx.scaleBy(x: scale, y: scale)
    ctx.translateBy(x: -transformedRect.minX, y: -transformedRect.minY)
    ctx.concatenate(transform)
    ctx.draw(rawImage, in: rawRect)
    return ctx.makeImage() ?? rawImage
  }
}

final class MuseAvatarVideoView: ExpoView {
  let onVideoError = EventDispatcher()
  var videoUri: String = ""
  var posterUri: String = ""
  var playing: Bool = true
  var cornerRadius: Double = 0
  var allowDefaultVideo: Bool = true

  private let posterView = UIImageView()
  private let videoLayer = CALayer()
  private var loadedVideoURL: URL?
  private var loadedVideoKey = ""
  private var loadedPosterKey = ""

  deinit {
    let key = loadedVideoKey
    let ownerId = ObjectIdentifier(self)
    Task { @MainActor in
      MuseSharedAvatarPlayerPool.shared.release(forKey: key, ownerId: ownerId)
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .clear
    posterView.contentMode = .scaleAspectFill
    posterView.clipsToBounds = true
    posterView.image = MuseAvatarResourceLoader.defaultPosterImage()
    addSubview(posterView)

    videoLayer.contentsGravity = .resizeAspectFill
    videoLayer.masksToBounds = true
    videoLayer.backgroundColor = UIColor.clear.cgColor
    // Keep non-zero opacity (1) above posterView so CoreAnimation never culls the layer.
    videoLayer.opacity = 1
    layer.addSublayer(videoLayer)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    posterView.frame = bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    videoLayer.frame = bounds
    CATransaction.commit()
    layer.cornerRadius = cornerRadius > 0 ? CGFloat(cornerRadius) : 0
    syncVisibilityAndPlayback()
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      tearDownStream()
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    update()
  }

  private func resolvePosterImage() -> UIImage? {
    let clean = posterUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty {
      if let url = URL(string: clean), url.isFileURL,
         let img = UIImage(contentsOfFile: url.path) {
        return img
      }
      if clean.hasPrefix("data:image/"),
         let comma = clean.firstIndex(of: ","),
         let data = Data(base64Encoded: String(clean[clean.index(after: comma)...]), options: .ignoreUnknownCharacters),
         let img = UIImage(data: data) {
        return img
      }
    }
    return MuseAvatarResourceLoader.defaultPosterImage()
  }

  private func resolveVideoURL() -> URL? {
    let clean = videoUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty,
       let url = URL(string: clean),
       url.isFileURL,
       FileManager.default.fileExists(atPath: url.path) {
      return url
    }
    return allowDefaultVideo ? MuseAvatarResourceLoader.defaultVideoURL() : nil
  }

  private func syncVisibilityAndPlayback() {
    guard playing, window != nil else { return }
    if bounds.width <= 0 || bounds.height <= 0 { return }
    if loadedVideoKey.isEmpty {
      update()
      return
    }
    if let url = loadedVideoURL {
      MuseSharedAvatarPlayerPool.shared.ensureRunning(url: url)
    }
  }

  private func tearDownStream() {
    let oldKey = loadedVideoKey
    loadedVideoKey = ""
    loadedVideoURL = nil
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    videoLayer.contents = nil
    CATransaction.commit()
    if !oldKey.isEmpty {
      MuseSharedAvatarPlayerPool.shared.release(forKey: oldKey, ownerId: ObjectIdentifier(self))
    }
  }

  func update() {
    let posterKey = posterUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if loadedPosterKey != posterKey || posterView.image == nil {
      loadedPosterKey = posterKey
      posterView.image = resolvePosterImage() ?? MuseAvatarResourceLoader.defaultPosterImage()
    }
    layer.cornerRadius = cornerRadius > 0 ? CGFloat(cornerRadius) : 0
    clipsToBounds = true

    guard playing, window != nil else {
      tearDownStream()
      return
    }
    guard let resolvedURL = resolveVideoURL() else {
      tearDownStream()
      return
    }
    let nextKey = resolvedURL.absoluteString
    if loadedVideoKey != nextKey {
      tearDownStream()
      loadedVideoKey = nextKey
      loadedVideoURL = resolvedURL
      MuseSharedAvatarPlayerPool.shared.acquire(
        url: resolvedURL,
        ownerId: ObjectIdentifier(self),
        onFrame: { [weak self] cgImage in
          guard let self, self.loadedVideoKey == nextKey else { return }
          CATransaction.begin()
          CATransaction.setDisableActions(true)
          self.videoLayer.contents = cgImage
          CATransaction.commit()
        },
        onError: { [weak self] in
          guard let self, self.loadedVideoKey == nextKey else { return }
          self.onVideoError([:])
        }
      )
    } else {
      MuseSharedAvatarPlayerPool.shared.ensureRunning(url: resolvedURL)
    }
  }
}
