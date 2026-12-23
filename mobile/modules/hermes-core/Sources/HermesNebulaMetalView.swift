import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated Metal fluid nebula & aurora backdrop for VoiceCallModal.
/// Compiles its MSL shader at runtime with zero external dependencies and automatically
/// pauses rendering when hidden or off-window to preserve battery.
@MainActor
public final class HermesNebulaMetalView: UIView, MTKViewDelegate {
  private struct NebulaUniforms {
    var time: Float
    var audioLevel: Float
    var phase: Float
    var aspect: Float
    var accent: SIMD3<Float>
    var pad: Float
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
    float pad;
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

  float hermesHash(float2 p) {
    return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453123);
  }

  float2 hermesHash2(float2 p) {
    float n = sin(dot(p, float2(127.1, 311.7))) * 43758.5453;
    float m = sin(dot(p, float2(269.5, 183.3))) * 43758.5453;
    return fract(float2(n, m));
  }

  float hermesNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = hermesHash(i);
    float b = hermesHash(i + float2(1.0, 0.0));
    float c = hermesHash(i + float2(0.0, 1.0));
    float d = hermesHash(i + float2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float hermesFbm(float2 p) {
    float v = 0.0;
    float amp = 0.5;
    float2x2 rot = float2x2(float2(0.80, -0.60), float2(0.60, 0.80));
    for (int i = 0; i < 4; i++) {
      v += amp * hermesNoise(p);
      p = rot * p * 2.03 + float2(13.1, 7.7);
      amp *= 0.5;
    }
    return v;
  }

  // Crisp twinkling starfield layer with randomized cell offsets (never looks like a grid)
  float3 hermesStarLayer(float2 uv, float scale, float time, float seed) {
    float2 gv = uv * scale;
    float2 id = floor(gv);
    float2 f = fract(gv) - 0.5;
    float2 rnd = hermesHash2(id + seed);
    float2 offset = (rnd - 0.5) * 0.72;
    float d = length(f - offset);
    float presence = step(0.84, hermesHash(id * 1.37 + seed * 7.1));
    float twinkle = 0.58 + 0.42 * sin(time * (1.2 + rnd.x * 2.8) + rnd.y * 28.0);
    float core = exp(-d * d * 240.0) * presence * twinkle;
    float halo = exp(-d * 18.0) * 0.16 * presence * twinkle;
    float3 tint = mix(float3(0.76, 0.88, 1.0), float3(1.0, 0.93, 0.82), rnd.x);
    return tint * (core * 1.15 + halo);
  }

  // Multi-curtain volumetric Northern Lights (Aurora Borealis) with vertical ray striations
  float3 hermesAuroraSky(float2 uv, float t, float energy, float isSpeaking, float muteScale) {
    float3 sum = float3(0.0);
    float x = (uv.x - 0.5) * 2.1;

    // 3 sweeping aurora curtains at distinct altitudes & phases
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float phase = t * (0.26 + fi * 0.07) + fi * 2.15;
      float wave = sin(x * (1.45 + fi * 0.45) + phase) * 0.085
                 + sin(x * (2.8 - fi * 0.35) - phase * 0.72) * 0.042
                 + (hermesFbm(float2(x * 1.2 + fi * 3.1, t * 0.16 + fi)) - 0.5) * 0.12;
      float baseH = 0.50 + fi * 0.11 + wave + energy * 0.025;
      float dy = uv.y - baseH;

      // Sharp glowing lower edge tapering softly upward into translucent veil
      float lowerCut = smoothstep(-0.045, 0.028, dy);
      float upperFade = exp(-max(dy, 0.0) * (4.4 - fi * 0.45));
      float curtainEnvelope = lowerCut * upperFade;

      // Vertical luminous plasma rays shimmering along the ribbon
      float rayField = hermesFbm(float2(x * (5.2 + fi * 1.6) + sin(t * 0.22 + fi) * 0.6, uv.y * 1.3 - t * 0.18));
      float fineRay = 0.52 + 0.48 * sin(x * (16.0 + fi * 5.0) + rayField * 7.5 + t * (0.9 + fi * 0.3));
      float rays = mix(0.45, 1.25, rayField) * mix(0.65, 1.15, fineRay);

      // Authentic boreal altitude gradient: emerald-teal base -> turquoise mid -> violet-magenta crown
      float alt = clamp(dy * 3.6, 0.0, 1.0);
      float3 emerald = mix(float3(0.14, 0.96, 0.72), float3(0.24, 0.90, 1.00), fi * 0.32);
      float3 cyanMid = float3(0.22, 0.76, 0.98);
      float3 violetTop = mix(float3(0.58, 0.36, 0.96), float3(0.92, 0.40, 0.76), isSpeaking * 0.42 + fi * 0.18);
      float3 bandCol = mix(emerald, cyanMid, smoothstep(0.05, 0.42, alt));
      bandCol = mix(bandCol, violetTop, smoothstep(0.38, 0.95, alt));

      // Horizontal framing so curtains glow brightest across the stage and soften gently near side edges
      float sideSoft = 1.0 - smoothstep(0.15, 1.32, abs(x + (fi - 1.0) * 0.25));
      float weight = (i == 0 ? 0.82 : (i == 1 ? 0.56 : 0.38));
      sum += bandCol * curtainEnvelope * rays * sideSoft * weight;
    }
    return sum * (0.76 + energy * 0.52) * muteScale;
  }

  // Serene alpine mountain ridge height in normalized uv.y
  float hermesRidgeHeight(float x) {
    float farRidge = 0.225
      + 0.036 * exp(-pow((x - 0.18) * 3.4, 2.0))
      + 0.052 * exp(-pow((x - 0.78) * 3.0, 2.0))
      + 0.022 * sin(x * 9.5 + 0.6) * 0.5
      + 0.012 * hermesNoise(float2(x * 16.0, 2.3));
    return farRidge;
  }

  fragment float4 hermesNebulaFragment(VertexOut in [[stage_in]], constant NebulaUniforms &u [[buffer(0)]]) {
    float2 uv = in.uv;
    float isSpeaking = (u.phase > 0.5 && u.phase < 1.5) ? 1.0 : 0.0;
    float isThinking = (u.phase > 1.5 && u.phase < 2.5) ? 1.0 : 0.0;
    float isMuted = (u.phase > 2.5 && u.phase < 3.5) ? 1.0 : 0.0;
    float speed = isThinking > 0.5 ? 1.35 : (isSpeaking > 0.5 ? 1.15 : (isMuted > 0.5 ? 0.42 : 0.78));
    float t = u.time * speed;
    float energy = clamp(u.audioLevel, 0.0, 1.0);
    float muteScale = isMuted > 0.5 ? 0.52 : 1.0;

    float horizon = 0.215;

    // Deep arctic midnight gradient sky
    float3 zenithCol = float3(0.008, 0.014, 0.038);
    float3 midSkyCol = float3(0.018, 0.044, 0.095);
    float3 lowSkyCol = float3(0.026, 0.082, 0.138);
    float skyT = clamp((uv.y - horizon) / (1.0 - horizon), 0.0, 1.0);
    float3 col = mix(lowSkyCol, mix(midSkyCol, zenithCol, smoothstep(0.28, 0.96, skyT)), smoothstep(0.0, 0.42, skyT));

    if (uv.y >= horizon) {
      // Crisp twinkling starfield (brightest high in sky, softly dimmed by horizon haze)
      float2 starUv = float2(uv.x * u.aspect, uv.y);
      float starMask = smoothstep(horizon + 0.04, 0.46, uv.y);
      col += hermesStarLayer(starUv, 14.0, u.time, 1.3) * starMask * 0.85;
      col += hermesStarLayer(starUv, 26.0, u.time * 0.8, 5.7) * starMask * 0.55;

      // Sweeping volumetric Northern Lights curtains
      float3 aurora = hermesAuroraSky(uv, t, energy, isSpeaking, muteScale);
      col += aurora;

      // Subtle atmospheric aurora glow near the mountain horizon
      float horizonMist = exp(-pow((uv.y - horizon) * 8.5, 2.0));
      col += float3(0.10, 0.48, 0.52) * horizonMist * (0.20 + energy * 0.14) * muteScale;

      // Distant silhouetted Nordic mountain range framing the horizon
      float ridgeY = hermesRidgeHeight(uv.x);
      float mountainMask = 1.0 - smoothstep(ridgeY - 0.004, ridgeY + 0.004, uv.y);
      float ridgeRim = exp(-abs(uv.y - ridgeY) * 260.0) * smoothstep(horizon, horizon + 0.015, uv.y);
      float3 mountainCol = float3(0.010, 0.018, 0.036) + float3(0.05, 0.14, 0.18) * smoothstep(horizon, ridgeY, uv.y) * 0.45;
      col = mix(col, mountainCol, mountainMask);
      col += float3(0.32, 0.88, 0.82) * ridgeRim * (0.24 + energy * 0.14) * muteScale;
    } else {
      // Serene arctic glacial lake mirroring the dancing Northern Lights with subtle ripples
      float depth = clamp((horizon - uv.y) / horizon, 0.0, 1.0);
      float ripple = sin(uv.y * 165.0 + t * 2.4 + hermesNoise(float2(uv.x * 12.0, uv.y * 24.0)) * 4.0) * (0.004 + depth * 0.012);
      float2 reflUv = float2(uv.x + ripple, horizon + (horizon - uv.y) * 2.55);
      float3 reflAurora = hermesAuroraSky(reflUv, t, energy, isSpeaking, muteScale);
      float waterSparkle = 0.72 + 0.28 * sin(uv.y * 210.0 - t * 3.0 + uv.x * 18.0);
      float3 lakeBase = mix(float3(0.014, 0.036, 0.068), float3(0.006, 0.010, 0.024), smoothstep(0.0, 0.92, depth));
      col = lakeBase + reflAurora * 0.44 * waterSparkle * (1.0 - depth * 0.65);

      // Clean razor-thin shore glint right along the water's edge
      float shoreLine = exp(-abs(uv.y - horizon) * 320.0);
      col += float3(0.36, 0.88, 0.84) * shoreLine * 0.30 * muteScale;
    }

    // Gentle center halo boost behind the caller avatar when speaking
    float2 avatarP = (uv - float2(0.5, 0.60)) * float2(u.aspect, 1.0);
    float avatarHalo = exp(-dot(avatarP, avatarP) * 7.5);
    col += mix(float3(0.18, 0.82, 0.86), float3(0.56, 0.48, 0.98), isSpeaking * 0.45) * avatarHalo * (0.08 + energy * 0.20) * muteScale;

    // Subtle lower readability veil so frameless speech captions & buttons stay crystal clear
    float captionScrim = 1.0 - smoothstep(0.0, 0.42, uv.y);
    col = mix(col, float3(0.006, 0.010, 0.022), captionScrim * 0.42);

    // Smooth filmic roll-off + OLED anti-banding dither
    col = col / (1.0 + col * 0.24);
    float dither = (hermesHash(in.position.xy + fract(u.time)) - 0.5) / 255.0;
    return float4(clamp(col + dither, 0.0, 1.0), 1.0);
  }
  """

  private nonisolated(unsafe) var mtkView: MTKView?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private var startTime: CFTimeInterval = CACurrentMediaTime()

  private var targetAudioLevel: Float = 0.0
  private var smoothedAudioLevel: Float = 0.0
  private var phaseValue: Float = 0.0
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.42, 0.38, 0.95)
  private var activeRendering: Bool = true
  private var appInBackground: Bool = false
  private nonisolated(unsafe) var lifecycleObservers: [NSObjectProtocol] = []

  public override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isUserInteractionEnabled = false
    setupLifecycleObservers()
    setupMetalIfAvailable()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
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
      desc.colorAttachments[0].pixelFormat = .bgra8Unorm
      let pipeline = try device.makeRenderPipelineState(descriptor: desc)

      let view = MTKView(frame: bounds, device: device)
      view.delegate = self
      view.preferredFramesPerSecond = 60
      view.enableSetNeedsDisplay = false
      view.isPaused = true
      view.framebufferOnly = true
      view.colorPixelFormat = .bgra8Unorm
      view.clearColor = MTLClearColorMake(0.039, 0.043, 0.063, 1.0)
      view.isUserInteractionEnabled = false
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)

      self.commandQueue = queue
      self.pipelineState = pipeline
      self.mtkView = view
      updatePauseState()
    } catch {
      // Silently keep clear view so JS/SVG fallback remains visible.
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
    var uniforms = NebulaUniforms(
      time: Float(CACurrentMediaTime() - startTime),
      audioLevel: smoothedAudioLevel,
      phase: phaseValue,
      aspect: aspect,
      accent: accentColor,
      pad: 0
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<NebulaUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
