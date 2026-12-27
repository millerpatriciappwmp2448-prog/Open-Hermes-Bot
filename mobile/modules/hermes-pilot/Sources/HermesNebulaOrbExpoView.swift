import ExpoModulesCore
import HermesCore
import UIKit

/// ExpoView host supporting three native 60fps VoiceCallModal visual styles:
/// - "nebula": Stardust Voice Ring GPU-instanced particle scene (HermesNebulaMetalView)
/// - "fireworks": Authentic Midnight Starry City Fireworks Particle Gala (HermesFireworksView)
/// - "skywheel": Ivory Orrery centered star trails & armillary rings Metal shader (HermesSkyWheelMetalView)
public final class HermesNebulaOrbExpoView: ExpoView {
  private var nebulaView: HermesNebulaMetalView?
  private var fireworksView: HermesFireworksView?
  private var skyWheelView: HermesSkyWheelMetalView?
  private var visualStyle: String = "nebula"
  private var activeRendering: Bool = true
  private var lastBurstNonce: Int = 0
  private var audioLevel: Double = 0.0
  private var phase: String = "listening"
  private var accentHex: String = "#ff8f6b"
  private var hubX: Double = 0.5
  private var hubY: Double = 0.38
  private var avatarRadius: Double = 0.115

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    isUserInteractionEnabled = false
    syncStyleVisibility()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    nebulaView?.frame = bounds
    fireworksView?.frame = bounds
    skyWheelView?.frame = bounds
  }

  public override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      tearDownNebula()
      tearDownFireworks()
      tearDownSkyWheel()
    }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      syncStyleVisibility()
    }
  }

  private func tearDownNebula() {
    guard let view = nebulaView else { return }
    view.setActive(false)
    view.removeFromSuperview()
    nebulaView = nil
  }

  private func tearDownFireworks() {
    guard let view = fireworksView else { return }
    view.setActive(false)
    view.removeFromSuperview()
    fireworksView = nil
  }

  private func tearDownSkyWheel() {
    guard let view = skyWheelView else { return }
    view.setActive(false)
    view.removeFromSuperview()
    skyWheelView = nil
  }

  private func syncStyleVisibility() {
    guard activeRendering else {
      tearDownNebula()
      tearDownFireworks()
      tearDownSkyWheel()
      return
    }
    let useFireworks = visualStyle == "fireworks"
    let useSkyWheel = visualStyle == "skywheel"
    let useNebula = !useFireworks && !useSkyWheel

    if !useNebula { tearDownNebula() }
    if !useFireworks { tearDownFireworks() }
    if !useSkyWheel { tearDownSkyWheel() }

    if useNebula {
      let view = nebulaView ?? {
        let created = HermesNebulaMetalView(frame: bounds)
        created.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        created.setAccentHex(accentHex)
        created.setPhase(phase)
        created.setAudioLevel(audioLevel)
        created.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
        addSubview(created)
        nebulaView = created
        return created
      }()
      view.frame = bounds
      view.isHidden = false
      view.setActive(true)
    } else if useFireworks {
      let view = fireworksView ?? {
        let created = HermesFireworksView(frame: bounds)
        created.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        created.setPhase(phase)
        created.setAudioLevel(audioLevel)
        addSubview(created)
        fireworksView = created
        return created
      }()
      view.frame = bounds
      view.isHidden = false
      view.setActive(true)
    } else if useSkyWheel {
      let view = skyWheelView ?? {
        let created = HermesSkyWheelMetalView(frame: bounds)
        created.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        created.setAccentHex(accentHex)
        created.setPhase(phase)
        created.setAudioLevel(audioLevel)
        created.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
        addSubview(created)
        skyWheelView = created
        return created
      }()
      view.frame = bounds
      view.isHidden = false
      view.setActive(true)
    }
  }

  public func setActive(_ active: Bool) {
    activeRendering = active
    syncStyleVisibility()
  }

  public func setVisualStyle(_ style: String) {
    let lower = style.lowercased()
    let next = lower == "fireworks" ? "fireworks" : (lower == "skywheel" ? "skywheel" : "nebula")
    guard next != visualStyle else { return }
    visualStyle = next
    syncStyleVisibility()
  }

  public func setBurstNonce(_ nonce: Int) {
    guard nonce > 0, nonce != lastBurstNonce else { return }
    lastBurstNonce = nonce
    if visualStyle == "fireworks" {
      fireworksView?.triggerSalvo()
    }
  }

  public func setAudioLevel(_ level: Double) {
    guard level.isFinite else { return }
    audioLevel = level
    nebulaView?.setAudioLevel(level)
    fireworksView?.setAudioLevel(level)
    skyWheelView?.setAudioLevel(level)
  }

  public func setPhase(_ phase: String) {
    self.phase = phase
    nebulaView?.setPhase(phase)
    fireworksView?.setPhase(phase)
    skyWheelView?.setPhase(phase)
  }

  public func setAccentHex(_ hex: String) {
    accentHex = hex
    nebulaView?.setAccentHex(hex)
    skyWheelView?.setAccentHex(hex)
  }

  private func pushHubLayout() {
    nebulaView?.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
    skyWheelView?.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
  }

  public func setHubX(_ value: Double) {
    guard value.isFinite else { return }
    hubX = value
    pushHubLayout()
  }

  public func setHubY(_ value: Double) {
    guard value.isFinite else { return }
    hubY = value
    pushHubLayout()
  }

  public func setAvatarRadius(_ value: Double) {
    guard value.isFinite else { return }
    avatarRadius = value
    pushHubLayout()
  }
}
