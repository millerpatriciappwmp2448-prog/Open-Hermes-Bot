import ExpoModulesCore
import HermesCore
import UIKit

/// ExpoView host supporting two native 60fps VoiceCallModal visual styles:
/// - "nebula": GPU-accelerated Metal fluid nebula shader (HermesNebulaMetalView)
/// - "fireworks": Authentic Midnight Starry City Fireworks Particle Gala (HermesFireworksView)
public final class HermesNebulaOrbExpoView: ExpoView {
  private let nebulaView = HermesNebulaMetalView(frame: .zero)
  private let fireworksView = HermesFireworksView(frame: .zero)
  private var visualStyle: String = "nebula"
  private var activeRendering: Bool = true
  private var lastBurstNonce: Int = 0

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    isUserInteractionEnabled = false

    nebulaView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    fireworksView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    fireworksView.isHidden = true
    fireworksView.setActive(false)

    addSubview(nebulaView)
    addSubview(fireworksView)
    syncStyleVisibility()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    nebulaView.frame = bounds
    fireworksView.frame = bounds
  }

  private func syncStyleVisibility() {
    let useFireworks = visualStyle == "fireworks"
    nebulaView.isHidden = useFireworks
    fireworksView.isHidden = !useFireworks
    nebulaView.setActive(activeRendering && !useFireworks)
    fireworksView.setActive(activeRendering && useFireworks)
  }

  public func setActive(_ active: Bool) {
    activeRendering = active
    syncStyleVisibility()
  }

  public func setVisualStyle(_ style: String) {
    let next = style.lowercased() == "fireworks" ? "fireworks" : "nebula"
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
  }

  public func setPhase(_ phase: String) {
    nebulaView.setPhase(phase)
    fireworksView.setPhase(phase)
  }

  public func setAccentHex(_ hex: String) {
    nebulaView.setAccentHex(hex)
  }
}
