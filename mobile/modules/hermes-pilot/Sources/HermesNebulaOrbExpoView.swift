import ExpoModulesCore
import HermesCore
import UIKit

/// ExpoView host supporting three native 60fps VoiceCallModal visual styles:
/// - "nebula": Stardust Voice Ring GPU-instanced particle scene (HermesNebulaMetalView)
/// - "fireworks": Authentic Midnight Starry City Fireworks Particle Gala (HermesFireworksView)
/// - "skywheel": Ivory Orrery centered star trails & armillary rings Metal shader (HermesSkyWheelMetalView)
public final class HermesNebulaOrbExpoView: ExpoView {
  private let nebulaView = HermesNebulaMetalView(frame: .zero)
  private let fireworksView = HermesFireworksView(frame: .zero)
  private let skyWheelView = HermesSkyWheelMetalView(frame: .zero)
  private var visualStyle: String = "nebula"
  private var activeRendering: Bool = true
  private var lastBurstNonce: Int = 0
  private var hubX: Double = 0.5
  private var hubY: Double = 0.38
  private var avatarRadius: Double = 0.115

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    isUserInteractionEnabled = false

    nebulaView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    fireworksView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    skyWheelView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    fireworksView.isHidden = true
    fireworksView.setActive(false)
    skyWheelView.isHidden = true
    skyWheelView.setActive(false)

    addSubview(nebulaView)
    addSubview(fireworksView)
    addSubview(skyWheelView)
    syncStyleVisibility()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    nebulaView.frame = bounds
    fireworksView.frame = bounds
    skyWheelView.frame = bounds
  }

  private func syncStyleVisibility() {
    let useFireworks = visualStyle == "fireworks"
    let useSkyWheel = visualStyle == "skywheel"
    let useNebula = !useFireworks && !useSkyWheel
    nebulaView.isHidden = !useNebula
    fireworksView.isHidden = !useFireworks
    skyWheelView.isHidden = !useSkyWheel
    nebulaView.setActive(activeRendering && useNebula)
    fireworksView.setActive(activeRendering && useFireworks)
    skyWheelView.setActive(activeRendering && useSkyWheel)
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
      fireworksView.triggerSalvo()
    }
  }

  public func setAudioLevel(_ level: Double) {
    nebulaView.setAudioLevel(level)
    fireworksView.setAudioLevel(level)
    skyWheelView.setAudioLevel(level)
  }

  public func setPhase(_ phase: String) {
    nebulaView.setPhase(phase)
    fireworksView.setPhase(phase)
    skyWheelView.setPhase(phase)
  }

  public func setAccentHex(_ hex: String) {
    nebulaView.setAccentHex(hex)
    skyWheelView.setAccentHex(hex)
  }

  private func pushHubLayout() {
    nebulaView.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
    skyWheelView.setHubLayout(x: hubX, y: hubY, radius: avatarRadius)
  }

  public func setHubX(_ value: Double) {
    hubX = value
    pushHubLayout()
  }

  public func setHubY(_ value: Double) {
    hubY = value
    pushHubLayout()
  }

  public func setAvatarRadius(_ value: Double) {
    avatarRadius = value
    pushHubLayout()
  }
}
