import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated 60fps Stardust Voice Ring Metal scene ("星尘声环", internal style id "nebula").
/// Inspired by stringers.io `voice-particle-ring-orb` (B39):
/// - ~9,000 GPU-instanced jewel-like grains with comet streaks rendered in one instanced draw call
/// - Spring-driven Fibonacci sphere <-> torus voice-ring morph, syllable waves traveling equator -> poles
/// - Violet -> magenta -> coral -> gold -> warm-white palette over deep obsidian-plum space
/// - Opaque background pass + premultiplied additive particle pass (no double-alpha darkening)
@MainActor
public final class HermesNebulaMetalView: UIView, MTKViewDelegate {
  private struct NebulaUniforms {
    var time: Float
    var audioLevel: Float
    var phase: Float
    var aspect: Float
    var accent: SIMD3<Float>
    var invHeight: Float
    var hubX: Float
    var hubY: Float
    var avatarRadius: Float
    var morph: Float
    var spin: Float
    var timeSlow: Float
    var energy: Float
    var muteMix: Float
    var pixelRatio: Float
    var pad0: Float
  }

  private static let grainCount = 9000
  private static let historyCapacity = 48
  private static let historyRate: Double = 240.0

  private static let shaderSource = """
  #include <metal_stdlib>
  using namespace metal;

  struct VertexOut {
    float4 position [[position]];
    float2 uv;
  };

  struct StardustOut {
    float4 position [[position]];
    float2 localUV;
    float4 color;
  };

  struct NebulaUniforms {
    float time;
    float audioLevel;
    float phase;
    float aspect;
    float3 accent;
    float invHeight;
    float hubX;
    float hubY;
    float avatarRadius;
    float morph;
    float spin;
    float timeSlow;
    float energy;
    float muteMix;
    float pixelRatio;
    float pad0;
  };

  static float sdHash(float n) {
    return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
  }

  static float2 sdHash2(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract(float2((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y));
  }

  static float sdNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = sdHash2(i).x;
    float b = sdHash2(i + float2(1.0, 0.0)).x;
    float c = sdHash2(i + float2(0.0, 1.0)).x;
    float d = sdHash2(i + float2(1.0, 1.0)).x;
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  static float hermesFbm(float2 p) {
    float v = 0.0;
    float amp = 0.5;
    float2x2 rot = float2x2(float2(0.80, -0.60), float2(0.60, 0.80));
    for (int i = 0; i < 4; i++) {
      v += amp * sdNoise(p);
      p = rot * p * 2.02 + float2(11.3, 6.7);
      amp *= 0.5;
    }
    return v;
  }

  // violet -> magenta -> coral -> orange -> gold -> warm white (Stringers B39 palette)
  static float3 sdPalette(float t) {
    float x = clamp(t, 0.0, 1.0) * 5.0;
    float3 c0 = float3(0.30, 0.22, 0.95);
    float3 c1 = float3(0.70, 0.26, 0.70);
    float3 c2 = float3(0.97, 0.32, 0.50);
    float3 c3 = float3(1.00, 0.50, 0.32);
    float3 c4 = float3(1.00, 0.76, 0.46);
    float3 c5 = float3(1.00, 0.95, 0.86);
    float3 col = mix(c0, c1, clamp(x, 0.0, 1.0));
    col = mix(col, c2, clamp(x - 1.0, 0.0, 1.0));
    col = mix(col, c3, clamp(x - 2.0, 0.0, 1.0));
    col = mix(col, c4, clamp(x - 3.0, 0.0, 1.0));
    col = mix(col, c5, clamp(x - 4.0, 0.0, 1.0));
    return col;
  }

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

  fragment float4 hermesNebulaFragment(VertexOut in [[stage_in]], constant NebulaUniforms &u [[buffer(0)]]) {
    float2 uvTop = float2(in.uv.x, 1.0 - in.uv.y);
    float hazeNoise = hermesFbm(float2(uvTop.x * u.aspect * 3.2 + u.timeSlow * 0.035, uvTop.y * 3.2 - u.timeSlow * 0.025));
    float2 p = float2((uvTop.x - u.hubX) * u.aspect, uvTop.y - u.hubY);
    float r = length(p);
    float energy = u.energy;
    float m = clamp(u.morph, 0.0, 1.0);
    float vis = 1.0 - 0.50 * u.muteMix;

    // Deep obsidian-plum base with subtle vertical depth
    float3 col = mix(float3(0.048, 0.028, 0.058), float3(0.018, 0.011, 0.026), smoothstep(0.05, 0.95, uvTop.y));
    // Plum-magenta volumetric halo around the voice ring
    float haloR = 0.34 + 0.06 * m + 0.05 * energy;
    float halo = exp(-pow(r / haloR, 2.0) * 1.35);
    col += float3(0.42, 0.12, 0.40) * halo * (0.50 + 0.28 * energy) * vis;
    col += float3(0.22, 0.08, 0.36) * exp(-pow(r / (haloR * 1.9), 2.0)) * 0.24 * vis * (0.8 + 0.4 * hazeNoise);

    // Warm coral inner spill glow hugging the clean avatar cavity
    float innerGlow = exp(-pow(max(r - u.avatarRadius * 0.95, 0.0) / 0.12, 2.0));
    col += mix(float3(1.0, 0.48, 0.34), float3(1.0, 0.68, 0.38), m) * innerGlow * (0.10 + 0.24 * energy) * (1.0 - 0.30 * m) * vis;

    // Keep avatar cavity velvety dark so the bot avatar and hairline ring stay crisp
    float cavity = 1.0 - smoothstep(u.avatarRadius * 0.92, u.avatarRadius * 1.24, r);
    col = mix(col, float3(0.026, 0.015, 0.033), cavity * 0.84);

    // Calm lower caption & dock region (avoid competing glow behind subtitles)
    float lowerDim = smoothstep(0.56, 0.92, uvTop.y);
    col *= mix(1.0, 0.54, lowerDim);

    // Subtle radial vignette
    float2 edgeP = (uvTop - float2(0.5, 0.45)) * float2(u.aspect * 1.4, 1.25);
    col *= 1.0 - 0.30 * smoothstep(0.35, 1.05, length(edgeP));

    col = float3(1.0) - exp(-col * 1.35);
    float dither = (sdHash(in.position.x + in.position.y * 71.7 + fract(u.time) * 13.0) - 0.5) / 255.0;
    return float4(clamp(col + dither, 0.0, 1.0), 1.0);
  }

  // Returns float4(screenPx.x, screenPx.y, zDepth01, heat) in physical pixels (top-left origin)
  static float4 sdGrainScreen(uint gid, float t, float m, float lv, float baseR, float2 hubPx, float minClearPx) {
    float fi = float(gid);
    float y = 1.0 - 2.0 * (fi + 0.5) / 9000.0;
    float a0 = fmod(fi * 2.39996323, 6.2831853);
    float r1 = sdHash(fi * 1.37 + 11.1);
    float r2 = sdHash(fi * 2.91 + 47.7);
    float tubeA = sdHash(fi * 4.13 + 83.3) * 6.2831853;
    float tubeR = pow(sdHash(fi * 5.71 + 19.9), 0.8);

    float ph = t * 1.14239733; // 5.5s breathing reference
    float mC = clamp(m, 0.0, 1.0);
    float l = max(0.0, lv);
    float rho = sqrt(max(0.0, 1.0 - y * y));
    float sa = a0 + t * 0.24;
    float nse = (sin(a0 * 3.0 + y * 5.0 + t * 1.14) + sin(a0 * 5.0 - y * 7.0 - t * 1.71) + sin(y * 11.0 + a0 * 2.0 + t * 0.57)) * 0.3333;
    float crest = max(0.0, nse);
    float fling = r2 > 0.86 ? (r2 - 0.86) * 3.4 : 0.0;
    // Voice waves ripple out from equator toward poles and fling fine stardust off crests
    float raw = 0.030 * nse + l * (0.06 + 0.44 * crest * crest + 0.16 * nse + fling * (0.28 + crest)) * (1.0 - 0.45 * mC);
    float disp = raw > 0.20 ? 0.20 + (raw - 0.20) / (1.0 + (raw - 0.20) * 3.2) : raw;
    float shell = 1.0 - 0.10 * r1 * r1 + disp;

    // Torus ring parameters (B39)
    float tr = 0.04 + 0.15 * tubeR;
    float wob = 0.026 * sin(a0 * 3.0 + ph * 3.0);
    float rr = 1.12 + tr * cos(tubeA + ph * 2.0) + wob;
    float ry = tr * 0.42 * sin(tubeA + ph * 2.0) + 0.05 * sin(a0 * 2.0 + ph * 2.0);
    float twist = mC * (2.6 + 1.2 * (1.0 - tubeR));
    float ang = sa + twist;

    float rad = (rho * shell) * (1.0 - mC) + rr * mC;
    float yy = (y * shell * 0.86) * (1.0 - mC) + ry * mC;
    float x3 = rad * cos(ang);
    float z3 = rad * sin(ang);

    float tiltX = -(0.44 + 0.24 * mC + 0.05 * sin(ph));
    float rollZ = -0.14 - 0.18 * mC;
    float breathe = 1.0 + 0.016 * sin(ph * 2.0) + 0.035 * l;
    float radiusScale = baseR * breathe;
    float cx = cos(tiltX), sx = sin(tiltX);
    float cz = cos(rollZ), sz = sin(rollZ);
    float y1 = yy * cx - z3 * sx;
    float z1 = yy * sx + z3 * cx;
    float x2 = x3 * cz - y1 * sz;
    float y2 = x3 * sz + y1 * cz;
    float persp = 4.2 / max(1.2, 4.2 - z1);
    float2 screenPx = hubPx + float2(x2, -y2) * persp * radiusScale;

    // Keep a clean velvet cavity around the caller avatar
    float2 fromHub = screenPx - hubPx;
    float distHub = length(fromHub);
    if (distHub < minClearPx) {
      float2 dirH = distHub > 0.5 ? (fromHub / distHub) : float2(0.0, -1.0);
      screenPx = hubPx + dirH * minClearPx;
    }

    float zNorm = clamp((z1 / 1.35) * 0.5 + 0.5, 0.0, 1.0);
    float sweep = clamp(0.5 + 0.5 * (x2 * 0.45 - y2 * 0.75), 0.0, 1.0);
    float heat = clamp(0.12 + 0.46 * sweep + 0.92 * l + 0.14 * mC * (1.0 - tubeR) + (r1 > 0.95 ? 0.26 : 0.0), 0.0, 1.0);
    return float4(screenPx, zNorm, heat);
  }

  vertex StardustOut hermesNebulaParticleVertex(
    uint vid [[vertex_id]],
    uint iid [[instance_id]],
    constant NebulaUniforms &u [[buffer(0)]],
    constant float *lagHistory [[buffer(1)]]
  ) {
    // Quad corners: x = 1 is head (at current position), x = -1 is tail
    float2 corners[6] = {
      float2( 1.0, -1.0), float2(-1.0, -1.0), float2( 1.0, 1.0),
      float2( 1.0,  1.0), float2(-1.0, -1.0), float2(-1.0, 1.0)
    };
    float2 corner = corners[vid];

    float fi = float(iid);
    float r1 = sdHash(fi * 1.37 + 11.1);
    float yNorm = abs(1.0 - 2.0 * (fi + 0.5) / 9000.0);

    // lagHistory: 64 slots of (level, morph), newest first
    int slotMorph = min(63, int((0.03 + 0.20 * r1) * 63.0));
    int slotVoice = min(63, int((0.015 + 0.24 * yNorm) * 63.0));
    float lvNow = lagHistory[0];
    float lvLag = lagHistory[slotVoice * 2];
    float mNow = lagHistory[1];
    float mLag = lagHistory[slotMorph * 2 + 1];

    float physH = 1.0 / max(u.invHeight, 0.00001);
    float physW = physH * u.aspect;
    float halfH = physH * 0.5;
    float2 hubPx = float2(u.hubX * physW, u.hubY * physH);
    float minClearPx = u.avatarRadius * physH * 1.10;
    float baseR = physH * mix(0.178, 0.190, mNow);

    float4 cur = sdGrainScreen(iid, u.timeSlow, mLag, lvLag, baseR, hubPx, minClearPx);
    float4 nxt = sdGrainScreen(iid, u.timeSlow + 0.020, mLag, lvLag, baseR, hubPx, minClearPx);

    float2 screenPx = cur.xy;
    float2 motion = nxt.xy - cur.xy;
    float motionLen = length(motion);
    float2 dirMotion = motionLen > 0.0005 ? (motion / motionLen) : float2(1.0, 0.0);
    float2 dirPerp = float2(-dirMotion.y, dirMotion.x);

    float zNorm = cur.z;
    float depthScale = mix(0.85, 2.05, zNorm) * u.pixelRatio * (0.82 + 0.36 * r1);
    float streakPx = min(depthScale * 5.5, motionLen * (1.6 + 3.2 * lvLag) + depthScale * 1.6);
    float halfWid = depthScale * 0.72;

    float s = (1.0 - corner.x) * 0.5; // 0 at head, 1 at tail
    float2 posPx = screenPx - dirMotion * (s * streakPx) + dirPerp * (corner.y * halfWid);
    float2 ndc = float2((posPx.x / physW) * 2.0 - 1.0, 1.0 - (posPx.y / physH) * 2.0);

    float3 tint = sdPalette(cur.w);
    tint = mix(tint, float3(1.0, 0.96, 0.88), smoothstep(0.58, 1.05, lvLag) * 0.42);
    float alpha = (0.30 + 0.70 * pow(max(zNorm, 0.0001), 1.2)) * (0.85 + 0.35 * lvLag) * (1.0 - 0.50 * u.muteMix) * (0.42 + 0.58 * min(1.0, streakPx / (depthScale * 3.0)));

    float uvTopY = posPx.y / physH;
    alpha *= mix(1.0, 0.42, smoothstep(0.58, 0.88, uvTopY));

    StardustOut out;
    out.position = float4(ndc, 0.5, 1.0);
    out.localUV = float2(corner.x, corner.y * depthScale / max(halfWid, 0.0001));
    out.color = float4(tint, alpha);
    return out;
  }

  fragment float4 hermesNebulaParticleFragment(StardustOut in [[stage_in]]) {
    // localUV.x in [-1, 1]: 1 at head, -1 at tail; localUV.y in [-1, 1] across streak width
    float qx = in.localUV.x;
    float qy = in.localUV.y;
    float radial = exp(-qy * qy * 2.4);
    float taper = mix(0.06, 1.0, smoothstep(-1.0, 1.0, qx));
    // Bright jewel core near the head, soft bloom around it
    float headX = (qx - 0.55) / 0.45;
    float headCore = exp(-headX * headX) * exp(-qy * qy * 3.2);
    float intensity = radial * taper * 0.65 + headCore * 0.95;
    float a = in.color.a * intensity;
    return float4(in.color.rgb * a, 0.0);
  }
  """

  private nonisolated(unsafe) var mtkView: MTKView?
  private var commandQueue: MTLCommandQueue?
  private var bgPipelineState: MTLRenderPipelineState?
  private var particlePipelineState: MTLRenderPipelineState?

  private var startTime: CFTimeInterval = CACurrentMediaTime()
  private var lastFrameTime: CFTimeInterval = CACurrentMediaTime()
  private var smoothedAudioLevel: Float = 0.0
  private var targetAudioLevel: Float = 0.0
  private var levelSpringVel: Float = 0.0
  private var morphSpring: Float = 0.0
  private var morphSpringVel: Float = 0.0
  private var phaseValue: Float = 0.0
  private var smoothPhase: Float = 0.0
  private var timeSlow: Float = 0.0
  private var muteMix: Float = 0.0
  private var accentColor: SIMD3<Float> = SIMD3<Float>(1.0, 0.62, 0.44)
  private var hubXNorm: Float = 0.5
  private var hubYNorm: Float = 0.38
  private var avatarRadiusNorm: Float = 0.115
  private var activeRendering: Bool = true
  private var appInBackground: Bool = false
  private nonisolated(unsafe) var lifecycleObservers: [NSObjectProtocol] = []

  private var historyBuffer: [Float] = Array(repeating: 0, count: 128)
  private var levelHistoryRing = [Float](repeating: 0, count: HermesNebulaMetalView.historyCapacity)
  private var morphHistoryRing = [Float](repeating: 0, count: HermesNebulaMetalView.historyCapacity)
  private var historyHead: Int = 0
  private var historyAccumulator: Double = 0.0

  public override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    backgroundColor = UIColor(red: 0.035, green: 0.022, blue: 0.045, alpha: 1.0)
    isUserInteractionEnabled = false
    setupLifecycleObservers()
    setupMetalIfAvailable()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    isOpaque = true
    backgroundColor = UIColor(red: 0.035, green: 0.022, blue: 0.045, alpha: 1.0)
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
      MainActor.assumeIsolated {
        self?.appInBackground = true
        self?.updatePauseState()
      }
    }
    let bg = nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.appInBackground = true
        self?.updatePauseState()
      }
    }
    let fg = nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.appInBackground = false
        self?.updatePauseState()
      }
    }
    let active = nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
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
    lastFrameTime = CACurrentMediaTime()
    updatePauseState()
  }

  public func setActive(_ active: Bool) {
    activeRendering = active
    if active { lastFrameTime = CACurrentMediaTime() }
    updatePauseState()
  }

  public func setAudioLevel(_ level: Double) {
    guard level.isFinite else { return }
    targetAudioLevel = Float(max(0.0, min(1.2, level)))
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

  public func setHubLayout(x: Double, y: Double, radius: Double) {
    guard x.isFinite, y.isFinite, radius.isFinite else { return }
    hubXNorm = Float(max(0.1, min(0.9, x)))
    hubYNorm = Float(max(0.1, min(0.85, y)))
    avatarRadiusNorm = Float(max(0.04, min(0.32, radius)))
  }

  private func updatePauseState() {
    let isActive = !appInBackground && UIApplication.shared.applicationState == .active
    let shouldRun = isActive && activeRendering && window != nil && !isHidden && alpha > 0.01 && bgPipelineState != nil && particlePipelineState != nil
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
            let fFn = library.makeFunction(name: "hermesNebulaFragment"),
            let pvFn = library.makeFunction(name: "hermesNebulaParticleVertex"),
            let pfFn = library.makeFunction(name: "hermesNebulaParticleFragment")
      else {
        return
      }

      let bgDesc = MTLRenderPipelineDescriptor()
      bgDesc.vertexFunction = vFn
      bgDesc.fragmentFunction = fFn
      bgDesc.colorAttachments[0].pixelFormat = .bgra8Unorm
      let bgPipeline = try device.makeRenderPipelineState(descriptor: bgDesc)

      let pDesc = MTLRenderPipelineDescriptor()
      pDesc.vertexFunction = pvFn
      pDesc.fragmentFunction = pfFn
      if let att = pDesc.colorAttachments[0] {
        att.pixelFormat = .bgra8Unorm
        att.isBlendingEnabled = true
        att.rgbBlendOperation = .add
        att.alphaBlendOperation = .add
        att.sourceRGBBlendFactor = .one
        att.destinationRGBBlendFactor = .one
        att.sourceAlphaBlendFactor = .one
        att.destinationAlphaBlendFactor = .one
      }
      let particlePipeline = try device.makeRenderPipelineState(descriptor: pDesc)

      let view = MTKView(frame: bounds, device: device)
      view.delegate = self
      view.preferredFramesPerSecond = 60
      view.enableSetNeedsDisplay = false
      view.isPaused = true
      view.framebufferOnly = true
      view.isOpaque = true
      view.colorPixelFormat = .bgra8Unorm
      view.clearColor = MTLClearColorMake(0.035, 0.022, 0.045, 1.0)
      view.isUserInteractionEnabled = false
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)

      self.commandQueue = queue
      self.bgPipelineState = bgPipeline
      self.particlePipelineState = particlePipeline
      self.mtkView = view
      updatePauseState()
    } catch {
      // Keep plum fallback view if Metal shader creation fails.
    }
  }

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  private func stepSimulation(dt: Double, now: CFTimeInterval) {
    let isSpeaking = abs(phaseValue - 1.0) < 0.5
    let isThinking = abs(phaseValue - 2.0) < 0.5
    let isMuted = abs(phaseValue - 3.0) < 0.5
    let isConnecting = abs(phaseValue - 4.0) < 0.5

    let targetMute: Float = isMuted ? 1.0 : 0.0
    muteMix += (targetMute - muteMix) * Float(1.0 - exp(-dt / 0.35))
    smoothPhase += (phaseValue - smoothPhase) * Float(1.0 - exp(-dt / 0.30))

    let elapsed = Float(now - startTime)
    let idleBreath = 0.045 + 0.03 * sin(elapsed * 1.9) + 0.02 * sin(elapsed * 3.7)
    let rawTarget = isMuted ? Float(0.02) : targetAudioLevel
    let levelTarget = max(rawTarget, Float(idleBreath))
    let subSteps = max(1, Int(ceil(dt / 0.004)))
    let h = dt / Double(subSteps)
    for _ in 0..<subSteps {
      let wl = 2.0 * Double.pi / 0.16
      let zl = 0.70
      let al = wl * wl * (Double(levelTarget) - Double(smoothedAudioLevel)) - 2.0 * zl * wl * Double(levelSpringVel)
      levelSpringVel += Float(al * h)
      smoothedAudioLevel = max(0, smoothedAudioLevel + levelSpringVel * Float(h))

      // Sphere at rest, blooming open into a resonant torus as voice energy rises
      let morphTarget: Double
      if isThinking {
        morphTarget = 0.86
      } else if isSpeaking {
        morphTarget = 0.22 + 0.58 * min(1.0, Double(smoothedAudioLevel))
      } else if isConnecting {
        morphTarget = 0.42 + 0.22 * sin((now - startTime) * 2.4)
      } else {
        morphTarget = 0.08 + 0.06 * sin((now - startTime) * 0.55)
      }
      let wm = 2.0 * Double.pi / 0.92
      let zm = 0.74
      let am = wm * wm * (morphTarget - Double(morphSpring)) - 2.0 * zm * wm * Double(morphSpringVel)
      morphSpringVel += Float(am * h)
      morphSpring = max(0.0, min(1.05, morphSpring + morphSpringVel * Float(h)))

      let speed: Double = isMuted ? 0.35 : (isThinking ? 1.22 : (isSpeaking ? 1.08 : 0.78))
      timeSlow += Float(h * speed)

      historyAccumulator += h
      let stepDt = 1.0 / Self.historyRate
      while historyAccumulator >= stepDt {
        historyAccumulator -= stepDt
        historyHead = (historyHead + 1) % Self.historyCapacity
        levelHistoryRing[historyHead] = smoothedAudioLevel
        morphHistoryRing[historyHead] = morphSpring
      }
    }

    for slot in 0..<64 {
      let stepsBack = min(Self.historyCapacity - 1, slot * (Self.historyCapacity - 1) / 63)
      let idx = (historyHead - stepsBack + Self.historyCapacity * 2) % Self.historyCapacity
      historyBuffer[slot * 2] = levelHistoryRing[idx]
      historyBuffer[slot * 2 + 1] = morphHistoryRing[idx]
    }
  }

  public func draw(in view: MTKView) {
    guard !appInBackground,
          UIApplication.shared.applicationState == .active,
          window != nil,
          let bgPipeline = bgPipelineState,
          let particlePipeline = particlePipelineState,
          let queue = commandQueue,
          let passDesc = view.currentRenderPassDescriptor,
          let drawable = view.currentDrawable,
          let cmdBuf = queue.makeCommandBuffer(),
          let encoder = cmdBuf.makeRenderCommandEncoder(descriptor: passDesc)
    else {
      return
    }

    let now = CACurrentMediaTime()
    let dt = min(max(now - lastFrameTime, 0.0), 0.05)
    lastFrameTime = now
    stepSimulation(dt: dt, now: now)

    let size = view.drawableSize
    let aspect = size.height > 1 ? Float(size.width / size.height) : 0.56
    let invH = Float(1.0 / max(400.0, Double(size.height)))
    let boundsH = max(1.0, Double(bounds.height))
    var uniforms = NebulaUniforms(
      time: Float(now - startTime),
      audioLevel: smoothedAudioLevel,
      phase: smoothPhase,
      aspect: aspect,
      accent: accentColor,
      invHeight: invH,
      hubX: hubXNorm,
      hubY: hubYNorm,
      avatarRadius: avatarRadiusNorm,
      morph: morphSpring,
      spin: 0,
      timeSlow: timeSlow,
      energy: smoothedAudioLevel,
      muteMix: muteMix,
      pixelRatio: Float(max(1.0, min(3.0, Double(size.height) / boundsH))),
      pad0: 0
    )

    encoder.setRenderPipelineState(bgPipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<NebulaUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)

    encoder.setRenderPipelineState(particlePipeline)
    encoder.setVertexBytes(&uniforms, length: MemoryLayout<NebulaUniforms>.stride, index: 0)
    historyBuffer.withUnsafeMutableBytes { rawBuf in
      if let base = rawBuf.baseAddress {
        encoder.setVertexBytes(base, length: rawBuf.count, index: 1)
      }
    }
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: Self.grainCount)

    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
