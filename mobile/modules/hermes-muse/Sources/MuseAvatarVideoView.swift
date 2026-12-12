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
  private var itemStatusObservation: NSKeyValueObservation?
  private var loadedVideoKey = ""
  private var loadedPosterKey = ""

  deinit {
    readyObservation?.invalidate()
    itemStatusObservation?.invalidate()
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
        guard let self, self.playing, self.window != nil else { return }
        self.queuePlayer?.play()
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
    observerBag.tokens = [fg, bg]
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
    return MuseAvatarResourceLoader.defaultVideoURL()
  }

  private func tearDownPlayer() {
    readyObservation?.invalidate()
    readyObservation = nil
    itemStatusObservation?.invalidate()
    itemStatusObservation = nil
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
      layer.isHidden = true
      layer.frame = bounds
      self.layer.addSublayer(layer)
      self.playerLayer = layer
      self.queuePlayer = player
      self.playerLooper = looper
      self.readyObservation = layer.observe(\.isReadyForDisplay, options: [.initial, .new]) { [weak self] observedLayer, _ in
        let isReady = observedLayer.isReadyForDisplay
        Task { @MainActor [weak self] in
          self?.playerLayer?.isHidden = !isReady
        }
      }
      self.itemStatusObservation = item.observe(\.status, options: [.new]) { [weak self] observedItem, _ in
        if observedItem.status == .failed {
          Task { @MainActor [weak self] in
            self?.tearDownPlayer()
          }
        }
      }
    }
    queuePlayer?.play()
  }
}
