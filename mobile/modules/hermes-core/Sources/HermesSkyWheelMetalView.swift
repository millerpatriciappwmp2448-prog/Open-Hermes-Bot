import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated 60fps Ivory Orrery star-trail Metal scene ("午夜星轮").
/// Rebuilt around Stringers `midnight-sky-timer-wheel` craft, composed for the voice call avatar:
/// - Celestial pole locked to the live caller avatar center (no competing corner moon or mountain clutter)
/// - Pixel-crisp concentric star trails with audio-reactive exposure length & CPU-integrated rotation
/// - Two tilted 3D armillary orbits, one pearl companion star, and warm-ivory arc dial graduations
/// - Deep sapphire-indigo space, quiet lower caption corridor, filmic tone roll-off and OLED dither
@MainActor
public final class HermesSkyWheelMetalView: UIView, MTKViewDelegate {
  private struct SkyWheelUniforms {
    var time: Float
    var audioLevel: Float
    var phase: Float
    var aspect: Float
    var accent: SIMD3<Float>
    var invHeight: Float
    var hubX: Float
    var hubY: Float
    var avatarRadius: Float
    var rotAngle: Float
    var trailLength: Float
    var dialAngle: Float
    var energy: Float
    var muteMix: Float
    var pixelRatio: Float
    var timeSlow: Float
  }

  private static let shaderSource = """
  #include <metal_stdlib>
  using namespace metal;

  constant float TAU = 6.28318530718;
  constant float PI = 3.14159265359;

  struct VertexOut {
    float4 position [[position]];
    float2 uv;
  };

  struct SkyWheelUniforms {
    float time;
    float audioLevel;
    float phase;
    float aspect;
    float3 accent;
    float invHeight;
    float hubX;
    float hubY;
    float avatarRadius;
    float rotAngle;
    float trailLength;
    float dialAngle;
    float energy;
    float muteMix;
    float pixelRatio;
    float timeSlow;
  };

  vertex VertexOut hermesSkyWheelVertex(uint vid [[vertex_id]]) {
    float2 pos[3] = {
      float2(-1.0, -1.0),
      float2( 3.0, -1.0),
      float2(-1.0,  3.0)
    };
    VertexOut out;
    out.position = float4(pos[vid], 0.0, 1.0);
    out.uv = pos[vid] * 0.5 + 0.5;
    return out;
  }

  static float h1(float n) {
    return fract(sin(n * 127.1 + 17.3) * 43758.5453123);
  }

  static float h2(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  static float vn(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + float2(1.0, 0.0)), f.x), mix(h2(i + float2(0.0, 1.0)), h2(i + float2(1.0, 1.0)), f.x), f.y);
  }

  static float swFbm(float2 p) {
    float s = 0.0;
    float a = 0.5;
    float2x2 rot = float2x2(float2(0.80, -0.60), float2(0.60, 0.80));
    for (int i = 0; i < 4; i++) {
      s += a * vn(p);
      p = rot * p * 2.03 + float2(3.1, 1.7);
      a *= 0.5;
    }
    return s;
  }

  // Stringers exposure-trail star shell: r, L, rad in physical pixels, L in radians.
  // All smoothstep calls strictly use edge0 < edge1.
  static float3 swOrbit(
    float r,
    float a,
    float L,
    float gap,
    float cellLen,
    float keep,
    float rad,
    float glow,
    float ck,
    float seed
  ) {
    float i = floor(r / gap);
    float rs = h1(i * 3.17 + seed);
    float ri = max(gap * 0.5, (i + 0.5 + (rs - 0.5) * 0.36) * gap);
    float nF = max(3.0, floor(TAU * ri / cellLen));
    int n = int(nF);
    float cw = TAU / float(n);
    float la = fract((a + rs * TAU) / TAU) * TAU;
    float lo = min(0.0, L);
    float hi = max(0.0, L);
    float pad = min(cw, (rad * 5.0 + 4.0) / ri);
    int k0 = int(floor((la + lo - pad) / cw));
    int k1 = int(floor((la + hi + pad) / cw));
    k1 = min(k1, k0 + 12);
    float3 sum = float3(0.0);
    float lenPx = abs(L) * ri;
    for (int k = k0; k <= k1; k++) {
      float kk = float(((k % n) + n) % n);
      float2 id = float2(kk + i * 17.0, i + seed * 31.0);
      float pr = h2(id);
      if (pr > keep) { continue; }
      float s = (float(k) + h2(id + 7.7)) * cw;
      float d = s - la;
      float ex = d < lo ? (lo - d) : (d > hi ? (d - hi) : 0.0);
      float dist = length(float2(r - ri, ex * ri));
      float m = pow(h2(id + 3.3), 2.6) * 0.9 + 0.1;
      float alongT = clamp(abs(d) / max(abs(L), 0.0001), 0.0, 1.0);
      float tail = lenPx < 1.0 ? 1.0 : mix(1.0, 0.10, pow(alongT, 0.78));
      float tw = 0.80 + 0.20 * sin(ck * (1.0 + floor(h2(id + 9.1) * 4.0)) + pr * 40.0);
      float w = rad * (0.65 + 0.7 * m);
      float core = 1.0 - smoothstep(w * 0.35, w + 0.65, dist);
      float bloom = glow * exp(-dist * dist / 10.0) * 0.34 + glow * 0.08 * exp(-dist / 5.0);
      float3 tint = mix(float3(0.72, 0.85, 1.0), float3(1.0, 0.90, 0.76), smoothstep(0.52, 0.94, h2(id + 5.5)));
      if (h2(id + 14.2) > 0.93) {
        tint = float3(1.0, 0.80, 0.48); // rare champagne-gold accent star
      }
      sum += tint * (core + bloom) * m * tail * tw / pow(1.0 + lenPx / (18.0 * (gap / 8.0)), 0.36);
    }
    return sum;
  }

  static float2 rot2(float2 v, float ang) {
    float c = cos(ang), s = sin(ang);
    return float2(v.x * c - v.y * s, v.x * s + v.y * c);
  }

  fragment float4 hermesSkyWheelFragment(VertexOut in [[stage_in]], constant SkyWheelUniforms &u [[buffer(0)]]) {
    float2 uvTop = float2(in.uv.x, 1.0 - in.uv.y);
    float physH = 1.0 / max(u.invHeight, 0.00001);
    float physW = physH * u.aspect;
    float pr = max(1.0, u.pixelRatio);
    float px = 1.0; // distances below are in physical pixels
    float energy = u.energy;
    float muteScale = 1.0 - 0.52 * u.muteMix;
    float isThinking = (u.phase > 1.5 && u.phase < 2.5) ? 1.0 : 0.0;

    // Celestial pole locked to the live caller avatar center
    float2 polePx = float2(u.hubX * physW, u.hubY * physH);
    float2 dPx = float2(uvTop.x * physW, uvTop.y * physH) - polePx;
    float rPx = length(dPx);
    float rAvPx = max(24.0 * pr, u.avatarRadius * physH);
    float ck = u.timeSlow * 2.2;
    float L = u.trailLength; // CPU-smoothed signed angular exposure (radians)
    float rot = u.rotAngle;

    // 1. Deep midnight indigo sky (rich, dark, no bright horizon band)
    float3 col = mix(float3(0.006, 0.012, 0.036), float3(0.012, 0.028, 0.078), smoothstep(0.0, 0.55, uvTop.y));
    col = mix(col, float3(0.006, 0.012, 0.034), smoothstep(0.55, 1.0, uvTop.y));

    // Faint diagonal Milky Way veil (subtle, confined to upper sky)
    float bandCoord = ((dPx.x / physW) * 0.62 + (dPx.y / physH) * 0.78 + 0.08) / 0.26;
    float band = exp(-bandCoord * bandCoord);
    float neb = swFbm(dPx / physH * 3.4 + float2(7.0, u.timeSlow * 0.012));
    float dust = smoothstep(0.44, 0.72, swFbm(dPx / physH * 5.6 + 2.0));
    float skyMask = 1.0 - smoothstep(0.48, 0.76, uvTop.y);
    col += float3(0.12, 0.20, 0.38) * (neb * neb) * band * skyMask * (0.55 - 0.32 * dust) * (0.7 + 0.4 * energy) * muteScale;

    // Soft voice halo behind avatar cavity
    float halo = exp(-pow(max(0.0, rPx - rAvPx * 0.8) / (rAvPx * 1.4), 2.0));
    col += mix(float3(0.20, 0.36, 0.68), u.accent, 0.18) * halo * (0.11 + 0.16 * energy) * muteScale;

    // 2. Concentric star trail shells around avatar pole, starting cleanly outside avatar halo
    float innerClear = smoothstep(rAvPx * 1.12, rAvPx * 1.52, rPx);
    float outerSoft = 1.0 - smoothstep(physH * 0.50, physH * 0.80, rPx);
    float3 st = swOrbit(rPx, atan2(dPx.y, dPx.x) - rot, L, 6.5 * pr, 52.0 * pr, 0.40, 0.62 * pr, 0.0, ck, 1.0) * 0.95;
    st += swOrbit(rPx, atan2(dPx.y, dPx.x) - rot * 0.92, L * 1.22, 13.5 * pr, 96.0 * pr, 0.34, 0.86 * pr, 0.24, ck, 5.0) * 1.15;
    st += swOrbit(rPx, atan2(dPx.y, dPx.x) - rot * 0.84, L * 1.40, 40.0 * pr, 195.0 * pr, 0.38, 1.28 * pr, 0.95, ck, 9.0) * 1.55;
    float captionCalm = mix(1.0, 0.14, smoothstep(0.50, 0.72, uvTop.y));
    col += st * innerClear * outerSoft * captionCalm * muteScale * (0.86 + 0.34 * energy);

    // 3. Two tilted 3D armillary ellipses (breaks concentric "target" symmetry, adds 3D celestial-sphere depth)
    for (int e = 0; e < 2; e++) {
      float fe = float(e);
      float inclineAng = e == 0 ? -0.34 : 0.48;
      float squash = e == 0 ? 0.44 : 0.62;
      float2 q = rot2(dPx, inclineAng - 0.08 * rot);
      float rEll = length(float2(q.x, q.y / squash));
      float R = rAvPx * (2.12 + fe * 0.86) + 8.0 * energy * pr;
      float bandW = 1.15 * pr;
      float ellDelta = (rEll - R) / bandW;
      float ellGlowDelta = (rEll - R) / (5.0 * pr);
      float line = exp(-ellDelta * ellDelta) * 0.22;
      float glowL = exp(-ellGlowDelta * ellGlowDelta) * 0.045;
      // Fade ellipses smoothly in lower caption zone and inside avatar clearance
      float ellMask = innerClear * mix(1.0, 0.10, smoothstep(0.48, 0.70, uvTop.y));
      float3 ellTint = e == 0 ? float3(1.0, 0.955, 0.87) : float3(0.68, 0.84, 1.0);
      col += ellTint * (line + glowL) * ellMask * muteScale * (0.75 + 0.5 * energy);

      // One pearl companion star riding the first ellipse + delicate trailing arc
      if (e == 0) {
        float beadAng = u.dialAngle * 3.0 + 0.7;
        float2 beadQ = float2(cos(beadAng), sin(beadAng) * squash) * R;
        float2 beadPos = rot2(beadQ, inclineAng - 0.08 * rot);
        float bd = length(dPx - beadPos);
        float pearlCore = exp(-bd * bd / (9.0 * pr * pr)) * 1.5;
        float pearlGlow = exp(-bd / (14.0 * pr)) * 0.26;
        // Arc tail behind the pearl along ellipse tangent
        float dAng = beadAng - atan2(q.y / squash, q.x);
        dAng = dAng - TAU * floor(dAng / TAU); // wrap to [0, 2pi)
        float tailSpan = 0.62 + 0.25 * energy;
        float tailMask = (1.0 - smoothstep(0.0, tailSpan, dAng)) * step(dAng, tailSpan);
        col += float3(1.0, 0.96, 0.88) * (pearlCore + pearlGlow) * ellMask * muteScale;
        col += float3(1.0, 0.82, 0.56) * line * tailMask * 2.2 * ellMask * muteScale;
      }
    }

    // 4. Warm-ivory precision arc dial graduations (upper-left & upper-right arcs only, zero digits)
    float dialR = rAvPx * 2.96;
    float dr = abs(rPx - dialR);
    if (dr < 22.0 * pr && uvTop.y < 0.62) {
      float phi = atan2(dPx.x, -dPx.y); // 0 = directly above pole, +/-pi = below
      float absPhi = abs(phi);
      // Two open windows on the upper-left and upper-right, bottom left clean
      float sector = (1.0 - smoothstep(1.55, 2.05, absPhi)) * smoothstep(0.18, 0.42, absPhi);
      if (sector > 0.001) {
        float dialA = phi - u.dialAngle * 0.22;
        float divisions = 96.0;
        float cell = TAU / divisions;
        float cellIdx = floor(dialA / cell + 0.5);
        float dPhi = (dialA - cellIdx * cell) * rPx;
        int ci = ((int(cellIdx) % 8) + 8) % 8;
        bool major = (ci == 0);
        float tickLen = (major ? 13.0 : 5.5) * pr;
        float halfW = (major ? 0.75 : 0.55) * pr;
        float lineW = 1.0 - smoothstep(halfW * 0.5, halfW + 0.6, abs(dPhi));
        float radialIn = smoothstep(dialR - 1.5 * pr, dialR, rPx);
        float radialOut = 1.0 - smoothstep(dialR + tickLen - 0.8 * pr, dialR + tickLen + 0.6 * pr, rPx);
        float tickAlpha = lineW * radialIn * radialOut * sector * (major ? 0.46 : 0.24);
        // Hairline base ring connecting ticks
        float ringLine = (1.0 - smoothstep(0.3 * pr, 0.3 * pr + 0.7, dr)) * sector * 0.13;
        col += float3(1.0, 0.955, 0.87) * (tickAlpha + ringLine) * captionCalm * muteScale;
      }
    }

    // 5. Sparse pinpoint background stars (clean, never grainy)
    float2 sGrid = float2(uvTop.x * u.aspect, uvTop.y) * 38.0;
    float2 sId = floor(sGrid);
    float2 sF = fract(sGrid) - 0.5;
    float2 sOff = (float2(h2(sId + 3.1), h2(sId + 9.4)) - 0.5) * 0.6;
    float sd = length(sF - sOff);
    float present = step(0.94, h2(sId * 1.37 + 5.0));
    float twk = 0.55 + 0.45 * sin(ck * 0.6 + h2(sId) * 30.0);
    float bgStar = exp(-sd * sd * 110.0) * present * twk * 0.42;
    col += float3(0.78, 0.88, 1.0) * bgStar * skyMask * (1.0 - 0.85 * innerClear * 0.0) * innerClear * muteScale;

    // 6. Rare quiet shooting star in upper sky (every ~21s, never crosses captions)
    float mCycle = fmod(u.timeSlow + 6.0, 21.0);
    if (mCycle < 0.95) {
      float mp = mCycle / 0.95;
      float ease = 1.0 - pow(max(0.0, 1.0 - mp), 1.7);
      float2 A = float2(physW * 0.86, physH * 0.07);
      float2 B = float2(physW * 0.16, physH * 0.20);
      float2 hd = mix(A, B, ease);
      float2 dirM = normalize(B - A);
      float2 v = float2(uvTop.x * physW, uvTop.y * physH) - hd;
      float al = -dot(v, dirM);
      float pe = abs(dot(v, float2(-dirM.y, dirM.x)));
      float tl = physH * 0.11 * sin(mp * PI);
      float tt = clamp(al / max(tl, 1.0), 0.0, 1.0);
      float body = step(0.0, al) * (1.0 - tt) * (1.0 - tt) * (1.0 - smoothstep(0.4 * pr, (1.6 * (1.0 - tt) + 0.5) * pr, pe));
      float head = exp(-dot(v, v) / (6.0 * pr * pr));
      float env = 1.0 - smoothstep(0.72, 1.0, mp);
      col += (float3(0.75, 0.88, 1.0) * body * 0.8 + float3(1.0, 0.97, 0.90) * head) * env * muteScale;
    }

    // Bottom controls/dock vignette for legibility
    col *= mix(1.0, 0.48, smoothstep(0.68, 0.98, uvTop.y));
    // Gentle vignette
    float2 vP = (uvTop - float2(0.5, 0.40)) * float2(1.3, 1.1);
    col *= 1.0 - 0.28 * smoothstep(0.45, 1.05, length(vP));

    // Stringers filmic exposure curve + OLED anti-banding dither
    col = float3(1.0) - exp(-col * 1.32);
    col += (h2(in.position.xy * 1.3 + ck) - 0.5) / 255.0;
    return float4(clamp(col, 0.0, 1.0), 1.0);
  }
  """

  private nonisolated(unsafe) var mtkView: MTKView?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private var startTime: CFTimeInterval = CACurrentMediaTime()
  private var lastFrameTime: CFTimeInterval = CACurrentMediaTime()

  private var targetAudioLevel: Float = 0.0
  private var smoothedAudioLevel: Float = 0.0
  private var phaseValue: Float = 0.0
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.98, 0.88, 0.70)
  private var hubXNorm: Float = 0.5
  private var hubYNorm: Float = 0.38
  private var avatarRadiusNorm: Float = 0.116

  // CPU-integrated angles and trail exposure (never time * speed jumps)
  private var rotAngle: Float = 0.0
  private var trailLength: Float = 0.09
  private var dialAngle: Float = 0.0
  private var timeSlow: Float = 0.0
  private var muteMix: Float = 0.0
  private var activeRendering: Bool = false
  private var appInBackground: Bool = false
  private nonisolated(unsafe) var lifecycleObservers: [NSObjectProtocol] = []

  public override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    backgroundColor = UIColor(red: 0.006, green: 0.012, blue: 0.036, alpha: 1.0)
    isUserInteractionEnabled = false
    setupLifecycleObservers()
    setupMetalIfAvailable()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    isOpaque = true
    backgroundColor = UIColor(red: 0.006, green: 0.012, blue: 0.036, alpha: 1.0)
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

  public func setHubLayout(x: Double, y: Double, radius: Double) {
    guard x.isFinite, y.isFinite, radius.isFinite else { return }
    hubXNorm = Float(max(0.1, min(0.9, x)))
    hubYNorm = Float(max(0.1, min(0.85, y)))
    avatarRadiusNorm = Float(max(0.04, min(0.32, radius)))
  }

  private func updatePauseState() {
    let isActive = !appInBackground && UIApplication.shared.applicationState == .active
    let shouldRun = isActive && activeRendering && window != nil && !isHidden && alpha > 0.01 && pipelineState != nil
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
      guard let vFn = library.makeFunction(name: "hermesSkyWheelVertex"),
            let fFn = library.makeFunction(name: "hermesSkyWheelFragment")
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
      view.isOpaque = true
      view.colorPixelFormat = .bgra8Unorm
      view.clearColor = MTLClearColorMake(0.006, 0.012, 0.036, 1.0)
      view.isUserInteractionEnabled = false
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)

      self.commandQueue = queue
      self.pipelineState = pipeline
      self.mtkView = view
      updatePauseState()
    } catch {
      // Keep deep midnight fallback view if Metal shader creation fails.
    }
  }

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  public func draw(in view: MTKView) {
    guard !appInBackground,
          UIApplication.shared.applicationState == .active,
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

    let now = CACurrentMediaTime()
    let dt = min(max(now - lastFrameTime, 0.0), 0.05)
    lastFrameTime = now

    let isSpeaking = abs(phaseValue - 1.0) < 0.5
    let isThinking = abs(phaseValue - 2.0) < 0.5
    let isMuted = abs(phaseValue - 3.0) < 0.5

    // Frame-rate independent exponential smoothing
    let audioAlpha = Float(1.0 - exp(-dt / (targetAudioLevel > smoothedAudioLevel ? 0.06 : 0.22)))
    smoothedAudioLevel += (targetAudioLevel - smoothedAudioLevel) * audioAlpha
    let energy = isMuted ? 0.0 : smoothedAudioLevel
    muteMix += ((isMuted ? 1.0 : 0.0) - muteMix) * Float(1.0 - exp(-dt / 0.35))

    let omega = Float(isMuted ? 0.012 : (0.036 + 0.11 * energy + (isThinking ? 0.065 : 0.0)))
    rotAngle += omega * Float(dt)
    dialAngle += Float(0.020 + 0.075 * energy + (isThinking ? 0.04 : 0.0)) * Float(dt) * (isMuted ? 0.25 : 1.0)
    timeSlow += Float(dt) * (isMuted ? 0.35 : 1.0)

    let targetTrail = Float(isMuted ? 0.035 : (0.085 + 0.26 * energy + (isThinking ? 0.06 : 0.0)))
    // Stringers trail inertia (follows speed with ~14 Hz response)
    trailLength += (targetTrail - trailLength) * Float(1.0 - exp(-dt * 12.0))

    let size = view.drawableSize
    let aspect = size.height > 1 ? Float(size.width / size.height) : 0.56
    let invH = Float(1.0 / max(400.0, Double(size.height)))
    let boundsH = max(1.0, Double(bounds.height))
    var uniforms = SkyWheelUniforms(
      time: Float(now - startTime),
      audioLevel: energy,
      phase: phaseValue,
      aspect: aspect,
      accent: accentColor,
      invHeight: invH,
      hubX: hubXNorm,
      hubY: hubYNorm,
      avatarRadius: avatarRadiusNorm,
      rotAngle: rotAngle,
      trailLength: trailLength,
      dialAngle: dialAngle,
      energy: energy,
      muteMix: muteMix,
      pixelRatio: Float(max(1.0, min(3.0, Double(size.height) / boundsH))),
      timeSlow: timeSlow
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<SkyWheelUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
