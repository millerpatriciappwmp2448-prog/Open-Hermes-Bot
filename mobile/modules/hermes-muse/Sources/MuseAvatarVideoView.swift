import AVFoundation
import ExpoModulesCore
import Foundation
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
    return nil
  }

  static func defaultVideoURL() -> URL? {
    if let url = resourceBundle()?.url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    if let url = Bundle(for: HermesMuseModule.self).url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    return Bundle.main.url(forResource: "default-avatar", withExtension: "mp4")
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
    return UIImage(named: "default-avatar.jpg")
  }
}

final class MuseAvatarVideoView: ExpoView {
  var videoUri: String = ""
  var posterUri: String = ""
  var playing: Bool = true
  var cornerRadius: Double = 0
  var allowDefaultVideo: Bool = true

  private final class ObserverBag: @unchecked Sendable {
    var tokens: [NSObjectProtocol] = []
    deinit {
      for token in tokens {
        NotificationCenter.default.removeObserver(token)
      }
    }
  }

  private let posterView = UIImageView()
  private let observerBag = ObserverBag()
  private var playerLayer: AVPlayerLayer?
  private var queuePlayer: AVQueuePlayer?
  private var playerLooper: AVPlayerLooper?
  private var readyObservation: NSKeyValueObservation?
  private var looperStatusObservation: NSKeyValueObservation?
  private var loadedVideoKey = ""
  private var loadedPosterKey = ""

  deinit {
    readyObservation?.invalidate()
    looperStatusObservation?.invalidate()
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .clear
    posterView.contentMode = .scaleAspectFill
    posterView.clipsToBounds = true
    posterView.image = MuseAvatarResourceLoader.defaultPosterImage()
    addSubview(posterView)

    let fg = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.syncVisibilityAndPlayback()
      }
    }
    let active = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.syncVisibilityAndPlayback()
      }
    }
    let interruption = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let rawType = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      Task { @MainActor [weak self] in
        guard let self else { return }
        if let rawType, AVAudioSession.InterruptionType(rawValue: rawType) == .ended {
          self.syncVisibilityAndPlayback()
        }
      }
    }
    let bg = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.queuePlayer?.pause()
      }
    }
    observerBag.tokens = [fg, active, interruption, bg]
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    posterView.frame = bounds
    playerLayer?.frame = bounds
    if cornerRadius > 0 {
      layer.cornerRadius = CGFloat(cornerRadius)
    } else {
      layer.cornerRadius = 0
    }
    syncVisibilityAndPlayback()
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      tearDownPlayer()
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

  private func syncPlayerLayerOpacity(ready: Bool) {
    guard let playerLayer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    playerLayer.opacity = ready ? 1 : 0
    CATransaction.commit()
  }

  private func syncVisibilityAndPlayback() {
    guard playing, window != nil else { return }
    if bounds.width <= 0 || bounds.height <= 0 { return }
    if queuePlayer == nil {
      update()
      return
    }
    if let playerLayer {
      syncPlayerLayerOpacity(ready: playerLayer.isReadyForDisplay)
    }
    if queuePlayer?.timeControlStatus != .playing {
      queuePlayer?.play()
    }
  }

  private func tearDownPlayer() {
    readyObservation?.invalidate()
    readyObservation = nil
    looperStatusObservation?.invalidate()
    looperStatusObservation = nil
    queuePlayer?.pause()
    playerLooper?.disableLooping()
    playerLooper = nil
    playerLayer?.removeFromSuperlayer()
    playerLayer = nil
    queuePlayer = nil
    loadedVideoKey = ""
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
      tearDownPlayer()
      return
    }
    guard let resolvedURL = resolveVideoURL() else {
      tearDownPlayer()
      return
    }
    let nextKey = resolvedURL.absoluteString
    if loadedVideoKey != nextKey || queuePlayer == nil {
      tearDownPlayer()
      loadedVideoKey = nextKey
      let asset = AVURLAsset(url: resolvedURL)
      let item = AVPlayerItem(asset: asset)
      let player = AVQueuePlayer()
      player.isMuted = true
      player.volume = 0
      player.preventsDisplaySleepDuringVideoPlayback = false
      player.automaticallyWaitsToMinimizeStalling = false
      player.audiovisualBackgroundPlaybackPolicy = .pauses
      let looper = AVPlayerLooper(player: player, templateItem: item)
      let layer = AVPlayerLayer(player: player)
      layer.videoGravity = .resizeAspectFill
      layer.backgroundColor = UIColor.clear.cgColor
      layer.opacity = 0
      layer.frame = bounds
      self.layer.addSublayer(layer)
      self.playerLayer = layer
      self.queuePlayer = player
      self.playerLooper = looper
      self.readyObservation = layer.observe(\.isReadyForDisplay, options: [.initial, .new]) { [weak self] observedLayer, _ in
        let isReady = observedLayer.isReadyForDisplay
        Task { @MainActor [weak self] in
          self?.syncPlayerLayerOpacity(ready: isReady)
        }
      }
      self.looperStatusObservation = looper.observe(\.status, options: [.new]) { [weak self] observedLooper, _ in
        if observedLooper.status == .failed {
          Task { @MainActor [weak self] in
            self?.tearDownPlayer()
          }
        }
      }
    } else if let playerLayer {
      syncPlayerLayerOpacity(ready: playerLayer.isReadyForDisplay)
    }
    queuePlayer?.play()
  }
}
