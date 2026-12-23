import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated 60fps transparent volumetric Aurora & Starlight Metal overlay ("冰岛极光").
/// Floats smoothly over the HD Icelandic nightscape artwork with alpha blending:
/// - Domain-warped silk aurora curtains (zero harsh sine stripes, zero blocky hills)
/// - Crisp pinpoint twinkling stars + subtle voice-reactive cosmic halo behind the caller avatar
/// - Soft emerald shimmer reflected along the lower dark glacial water
@MainActor
public final class HermesNebulaMetalView: UIView, MTKViewDelegate {
  private struct NebulaUniforms {
    var time: Float
    var audioLevel: Float
    var phase: Float
    var aspect: Float
    var accent: SIMD3<Float>
    var invHeight: Float
  }

  private static let shaderSource = """
  #include <metal_stdlib>
  using namespace metal;

  struct VertexOut {
    float4 position [[position]];
    float2 uv;
  };

  struct NebulaUniforms {
    float time;
    float audioLevel;
    float phase;
    float aspect;
    float3 accent;
    float invHeight;
  };

  vertex VertexOut hermesNebulaVertex(uint vid [[vertex_id]]) {
    float2 positions[3] = {
      float2(-1.0, -1.0),
      float2( 3.0, -1.0),
      float2(-1.0,  3.0)
    };
    VertexOut out;
    out.position = float4(positions[vid], 0.0, 1.0);
    out.uv = positions[vid] * 0.5 + 0.5;
    return out;
  }

  static float hermesHash(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  static float2 hermesHash2(float2 p) {
    float n = hermesHash(p);
    float m = hermesHash(p + float2(37.2, 19.7));
    return float2(n, m);
  }

  static float hermesNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = hermesHash(i);
    float b = hermesHash(i + float2(1.0, 0.0));
    float c = hermesHash(i + float2(0.0, 1.0));
    float d = hermesHash(i + float2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  static float hermesFbm(float2 p) {
    float v = 0.0;
    float amp = 0.5;
    float2x2 rot = float2x2(float2(0.80, -0.60), float2(0.60, 0.80));
    for (int i = 0; i < 4; i++) {
      v += amp * hermesNoise(p);
      p = rot * p * 2.02 + float2(11.3, 6.7);
      amp *= 0.5;
    }
    return v;
  }

  // Ultra-fine twinkling pinpoint stars (1-2px crisp cores)
  static float3 hermesPinpointStars(float2 uv, float scale, float time, float seed) {
    float2 gv = uv * scale;
    float2 id = floor(gv);
    float2 f = fract(gv) - 0.5;
    float2 rnd = hermesHash2(id + seed);
    float2 offset = (rnd - 0.5) * 0.72;
    float d = length(f - offset);
    float presence = step(0.86, hermesHash(id * 1.41 + seed * 9.3));
    float twinkle = 0.52 + 0.48 * sin(time * (1.1 + rnd.x * 2.2) + rnd.y * 36.0);
    float core = exp(-d * d * 420.0) * presence * twinkle;
    float halo = exp(-d * 24.0) * 0.10 * presence * twinkle;
    float3 tint = mix(float3(0.76, 0.90, 1.0), float3(1.0, 0.95, 0.85), rnd.x);
    return tint * (core * 1.15 + halo);
  }

  // Silky domain-warped volumetric northern lights curtains (soft, translucent, non-striped)
  static float3 hermesSilkAurora(float2 uv, float t, float energy, float isSpeaking) {
    float3 total = float3(0.0);
    float x = (uv.x - 0.5) * 1.75;

    for (int i = 0; i < 2; i++) {
      float fi = float(i);
      float drift = t * (0.14 + fi * 0.05) + fi * 2.4;
      float warpA = hermesFbm(float2(x * 1.15 + drift * 0.42, uv.y * 0.9 - drift * 0.16));
      float warpB = hermesFbm(float2(x * 2.10 - drift * 0.30 + warpA * 1.35, uv.y * 1.6 + fi * 4.1));
      float ridge = 0.48 + fi * 0.13 + sin(x * (1.3 + fi * 0.4) + drift) * 0.075 + (warpA - 0.5) * 0.14;
      float dy = uv.y - ridge;

      // Soft lower glowing ribbon rising smoothly upward into sheer twilight veil
      float lower = smoothstep(-0.07, 0.035, dy);
      float upper = exp(-max(dy, 0.0) * (3.6 - fi * 0.5));
      float veil = lower * upper * smoothstep(0.28, 0.84, warpB);

      float alt = clamp(dy * 2.9, 0.0, 1.0);
      float3 emerald = float3(0.16, 0.94, 0.72);
      float3 aqua    = float3(0.22, 0.78, 0.98);
      float3 orchid  = mix(float3(0.56, 0.40, 0.96), float3(0.86, 0.46, 0.82), isSpeaking * 0.45);
      float3 bandCol = mix(emerald, aqua, smoothstep(0.06, 0.46, alt));
      bandCol = mix(bandCol, orchid, smoothstep(0.42, 0.95, alt));

      float sideSoft = 1.0 - smoothstep(0.12, 1.25, abs(x + (fi - 0.5) * 0.22));
      total += bandCol * veil * sideSoft * (i == 0 ? 0.68 : 0.44);
    }
    return total * (0.62 + energy * 0.48);
  }

  fragment float4 hermesNebulaFragment(VertexOut in [[stage_in]], constant NebulaUniforms &u [[buffer(0)]]) {
    float2 uv = in.uv; // Metal NDC: uv.y = 0 bottom, 1 top
    float isSpeaking = (u.phase > 0.5 && u.phase < 1.5) ? 1.0 : 0.0;
    float isThinking = (u.phase > 1.5 && u.phase < 2.5) ? 1.0 : 0.0;
    float isMuted = (u.phase > 2.5 && u.phase < 3.5) ? 1.0 : 0.0;
    float speed = isThinking > 0.5 ? 1.25 : (isSpeaking > 0.5 ? 1.08 : (isMuted > 0.5 ? 0.40 : 0.75));
    float t = u.time * speed;
    float energy = clamp(u.audioLevel, 0.0, 1.0);
    float muteScale = isMuted > 0.5 ? 0.48 : 1.0;

    float3 glow = float3(0.0);

    // 1. Silky volumetric aurora veils in upper 68% of frame (uv.y >= 0.30)
    float skyMask = smoothstep(0.24, 0.44, uv.y);
    glow += hermesSilkAurora(uv, t, energy, isSpeaking) * skyMask * muteScale;

    // 2. Delicate twinkling stars across upper sky
    float2 starUv = float2(uv.x * u.aspect, uv.y);
    float starMask = smoothstep(0.38, 0.68, uv.y);
    glow += hermesPinpointStars(starUv, 15.0, u.time, 1.7) * starMask * 0.78 * muteScale;
    glow += hermesPinpointStars(starUv, 26.0, u.time * 0.85, 7.3) * starMask * 0.46 * muteScale;

    // 3. Soft reflective aurora shimmer across lower glacial water (uv.y < 0.24)
    float waterMask = 1.0 - smoothstep(0.14, 0.26, uv.y);
    if (waterMask > 0.01) {
      float ripple = hermesNoise(float2(uv.x * 11.0 + t * 0.35, uv.y * 42.0 - t * 0.9));
      float2 reflUv = float2(uv.x + (ripple - 0.5) * 0.025, 0.55 + (0.24 - uv.y) * 1.4);
      float3 refl = hermesSilkAurora(reflUv, t, energy, isSpeaking);
      float depthFade = smoothstep(0.0, 0.20, uv.y);
      glow += refl * waterMask * depthFade * (0.26 + 0.16 * ripple) * muteScale;
    }

    // 4. Subtle voice-reactive luminous breath centered behind caller avatar (uv.y ≈ 0.62)
    float2 avatarP = (uv - float2(0.50, 0.62)) * float2(u.aspect, 1.0);
    float avatarHalo = exp(-dot(avatarP, avatarP) * 9.5);
    float3 haloTint = mix(float3(0.20, 0.86, 0.84), u.accent, 0.35);
    glow += haloTint * avatarHalo * (0.07 + energy * 0.24) * muteScale;

    // Filmic roll-off and transparent alpha so the HD Icelandic backdrop shines crisply beneath
    glow = glow / (1.0 + glow * 0.35);
    float lum = max(glow.r, max(glow.g, glow.b));
    float alpha = clamp(lum * 1.15, 0.0, 0.82);
    return float4(clamp(glow, 0.0, 1.0), alpha);
  }
  """

  private nonisolated(unsafe) var mtkView: MTKView?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private var startTime: CFTimeInterval = CACurrentMediaTime()

  private var targetAudioLevel: Float = 0.0
  private var smoothedAudioLevel: Float = 0.0
  private var phaseValue: Float = 0.0
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.36, 0.78, 0.96)
  private var activeRendering: Bool = true
  private var appInBackground: Bool = false
  private nonisolated(unsafe) var lifecycleObservers: [NSObjectProtocol] = []

  public override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    setupLifecycleObservers()
    setupMetalIfAvailable()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    setupLifecycleObservers()
    setupMetalIfAvailable()
  }

  deinit {
    for obs in lifecycleObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    lifecycleObservers.removeAll()
    let view = mtkView
    mtkView = nil
    Task { @MainActor in
      view?.isPaused = true
      view?.delegate = nil
    }
  }

  private func setupLifecycleObservers() {
    appInBackground = UIApplication.shared.applicationState == .background
    let nc = NotificationCenter.default
    let resign = nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = true
        self?.updatePauseState()
      }
    }
    let bg = nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = true
        self?.updatePauseState()
      }
    }
    let fg = nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = false
        self?.updatePauseState()
      }
    }
    let active = nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = false
        self?.updatePauseState()
      }
    }
    lifecycleObservers = [resign, bg, fg, active]
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    mtkView?.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updatePauseState()
  }

  public func setActive(_ active: Bool) {
    activeRendering = active
    updatePauseState()
  }

  public func setAudioLevel(_ level: Double) {
    targetAudioLevel = Float(max(0.0, min(1.0, level)))
  }

  public func setPhase(_ phase: String) {
    switch phase.lowercased() {
    case "speaking":
      phaseValue = 1.0
    case "thinking":
      phaseValue = 2.0
    case "muted":
      phaseValue = 3.0
    case "connecting":
      phaseValue = 4.0
    default:
      phaseValue = 0.0
    }
  }

  public func setAccentHex(_ hex: String) {
    let clean = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# \t\n\r"))
    guard clean.count == 6, let rgb = UInt32(clean, radix: 16) else { return }
    let r = Float((rgb >> 16) & 0xFF) / 255.0
    let g = Float((rgb >> 8) & 0xFF) / 255.0
    let b = Float(rgb & 0xFF) / 255.0
    accentColor = SIMD3<Float>(r, g, b)
  }

  private func updatePauseState() {
    let isBg = appInBackground || UIApplication.shared.applicationState == .background
    let shouldRun = !isBg && activeRendering && window != nil && !isHidden && alpha > 0.01 && pipelineState != nil
    mtkView?.isPaused = !shouldRun
  }

  private func setupMetalIfAvailable() {
    guard let device = MTLCreateSystemDefaultDevice(),
          let queue = device.makeCommandQueue()
    else {
      return
    }

    do {
      let library = try device.makeLibrary(source: Self.shaderSource, options: nil)
      guard let vFn = library.makeFunction(name: "hermesNebulaVertex"),
            let fFn = library.makeFunction(name: "hermesNebulaFragment")
      else {
        return
      }

      let desc = MTLRenderPipelineDescriptor()
      desc.vertexFunction = vFn
      desc.fragmentFunction = fFn
      if let att = desc.colorAttachments[0] {
        att.pixelFormat = .bgra8Unorm
        att.isBlendingEnabled = true
        att.rgbBlendOperation = .add
        att.alphaBlendOperation = .add
        att.sourceRGBBlendFactor = .sourceAlpha
        att.destinationRGBBlendFactor = .oneMinusSourceAlpha
        att.sourceAlphaBlendFactor = .one
        att.destinationAlphaBlendFactor = .oneMinusSourceAlpha
      }
      let pipeline = try device.makeRenderPipelineState(descriptor: desc)

      let view = MTKView(frame: bounds, device: device)
      view.delegate = self
      view.preferredFramesPerSecond = 60
      view.enableSetNeedsDisplay = false
      view.isPaused = true
      view.framebufferOnly = true
      view.isOpaque = false
      view.backgroundColor = .clear
      view.colorPixelFormat = .bgra8Unorm
      view.clearColor = MTLClearColorMake(0, 0, 0, 0)
      view.isUserInteractionEnabled = false
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)

      self.commandQueue = queue
      self.pipelineState = pipeline
      self.mtkView = view
      updatePauseState()
    } catch {
      // Silently keep clear view so HD artwork backdrop remains visible.
    }
  }

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  public func draw(in view: MTKView) {
    guard !appInBackground,
          UIApplication.shared.applicationState != .background,
          window != nil,
          let pipeline = pipelineState,
          let queue = commandQueue,
          let passDesc = view.currentRenderPassDescriptor,
          let drawable = view.currentDrawable,
          let cmdBuf = queue.makeCommandBuffer(),
          let encoder = cmdBuf.makeRenderCommandEncoder(descriptor: passDesc)
    else {
      return
    }

    smoothedAudioLevel += (targetAudioLevel - smoothedAudioLevel) * 0.16
    let size = view.drawableSize
    let aspect = size.height > 1 ? Float(size.width / size.height) : 0.56
    let invH = Float(1.0 / max(400.0, Double(size.height)))
    var uniforms = NebulaUniforms(
      time: Float(CACurrentMediaTime() - startTime),
      audioLevel: smoothedAudioLevel,
      phase: phaseValue,
      aspect: aspect,
      accent: accentColor,
      invHeight: invH
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<NebulaUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
