import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated 60fps Midnight Sky Wheel Metal shader ("午夜星轮") inspired by stringers.io/motion/?m=midnight-sky-timer-wheel:
/// - Deep twilight-to-dusk sky gradient with subtle Milky Way band & warm horizon glow
/// - Concentric rotating polar star trails centered smoothly on the voice-call avatar stage
/// - Minimalist luminous astronomical dial ticks rotating around the center halo (zero blocking digits)
/// - Crisp 3D cratered crescent moon + occasional meteor streaking across the upper sky
/// - 5 parallax ridged mountain & pine forest silhouettes along the bottom edge
@MainActor
public final class HermesSkyWheelMetalView: UIView, MTKViewDelegate {
  private struct SkyWheelUniforms {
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

  struct SkyWheelUniforms {
    float time;
    float audioLevel;
    float phase;
    float aspect;
    float3 accent;
    float pad;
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

  static float swHash(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  static float swNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = swHash(i);
    float b = swHash(i + float2(1.0, 0.0));
    float c = swHash(i + float2(0.0, 1.0));
    float d = swHash(i + float2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  static float swFbm(float2 p) {
    float v = 0.0;
    float a = 0.5;
    float2x2 rot = float2x2(float2(0.80, -0.60), float2(0.60, 0.80));
    for (int i = 0; i < 4; i++) {
      v += a * swNoise(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  static float swRidge(float x) {
    float v = 0.0;
    float a = 0.54;
    float freq = 1.0;
    for (int i = 0; i < 4; i++) {
      float n = swNoise(float2(x * freq, float(i) * 17.3 + 2.1));
      float r = 1.0 - abs(n * 2.0 - 1.0);
      v += a * r * r;
      freq *= 2.07;
      a *= 0.48;
    }
    return v;
  }

  static float3 starShell(float2 p, float rot, float gap, float cellLen, float arcLen, float time, float seedOffset) {
    float r = length(p);
    if (r < 0.115) return float3(0.0);
    float innerFade = smoothstep(0.118, 0.165, r);
    float ringIdx = floor(r / gap);
    float rNorm = (ringIdx + 0.5) * gap;
    float jitterR = (swHash(float2(ringIdx, 7.1 + seedOffset)) - 0.5) * gap * 0.58;
    float targetR = max(0.125, rNorm + jitterR);
    float radialDist = abs(r - targetR);
    float radialWidth = mix(0.0018, 0.0032, swHash(float2(ringIdx, 19.4 + seedOffset)));
    if (radialDist > radialWidth * 2.8) return float3(0.0);

    float angle = atan2(p.y, p.x) - rot;
    float circ = max(0.25, 6.2831853 * targetR);
    float cells = max(5.0, floor(circ / cellLen));
    float cellSpan = 6.2831853 / cells;
    float wrapped = fmod(fmod(angle, 6.2831853) + 6.2831853, 6.2831853);
    float baseCell = floor(wrapped / cellSpan);

    // Check current and next angular cell so long concentric star-trail arcs never clip at cell boundaries
    float3 accum = float3(0.0);
    for (int stepCell = 0; stepCell < 2; stepCell++) {
      float cellIdx = fmod(baseCell + float(stepCell), cells);
      float cellHash = swHash(float2(ringIdx, cellIdx + seedOffset));
      if (cellHash < 0.52) continue;

      float starCenter = (cellIdx + 0.22 + 0.56 * swHash(float2(cellIdx, ringIdx + 31.0))) * cellSpan;
      float dAng = wrapped - starCenter;
      if (dAng > 3.1415926) dAng -= 6.2831853;
      if (dAng < -3.1415926) dAng += 6.2831853;

      float arcRad = clamp((arcLen * (0.72 + 0.58 * cellHash)) / max(0.16, targetR), 0.025, cellSpan * 0.88);
      if (dAng < -arcRad || dAng > 0.012) continue;

      float headDist = max(0.0, dAng);
      float tailDist = max(0.0, -dAng);
      float alongT = clamp(tailDist / arcRad, 0.0, 1.0);
      float taper = mix(1.0, 0.06, pow(max(0.0001, alongT), 0.68));
      float rRatio = radialDist / radialWidth;
      float hRatio = headDist / 0.007;
      float core = exp(-(rRatio * rRatio)) * exp(-(hRatio * hRatio));
      float twinkle = 0.78 + 0.22 * sin(time * (1.1 + cellHash * 1.8) + cellHash * 42.0);
      float temp = swHash(float2(ringIdx + 5.0, cellIdx + 9.0));
      float3 starCol = mix(float3(0.70, 0.83, 1.0), float3(1.0, 0.89, 0.72), temp);
      float brightness = core * taper * twinkle * innerFade * (0.44 + 0.68 * cellHash);
      accum += starCol * brightness;
    }
    return accum;
  }

  fragment float4 hermesSkyWheelFragment(VertexOut in [[stage_in]], constant SkyWheelUniforms &u [[buffer(0)]]) {
    // Flip Y so uv.y = 0 is top of screen, 1 is bottom (matches portrait stage coordinates)
    float2 uv = float2(in.uv.x, 1.0 - in.uv.y);
    float t = u.time;
    float mutedFade = (abs(u.phase - 3.0) < 0.5) ? 0.48 : 1.0;
    float speakBoost = (abs(u.phase - 1.0) < 0.5) ? (0.30 + u.audioLevel * 0.85) : (u.audioLevel * 0.35);

    // Aspect-corrected space centered dead-on the VoiceCallModal avatar hub (x=0.50, y=0.365)
    float2 centerUV = float2(0.50, 0.365);
    float2 p = float2((uv.x - centerUV.x) * u.aspect, uv.y - centerUV.y);

    // 1. Deep nocturnal sky gradient + warm dusk horizon glow
    float skyT = clamp(uv.y / 0.82, 0.0, 1.0);
    float3 colZenith = float3(0.010, 0.020, 0.062);
    float3 colMid    = float3(0.026, 0.082, 0.190);
    float3 colHoriz  = float3(0.090, 0.255, 0.390);
    float3 sky = mix(colZenith, colMid, smoothstep(0.0, 0.54, skyT));
    sky = mix(sky, colHoriz, smoothstep(0.44, 1.0, skyT));

    // Warm horizon amber-peach mist behind right ridge
    float2 duskDelta = float2((uv.x - 0.72) * u.aspect, (uv.y - 0.74) * 1.9);
    float duskGlow = exp(-dot(duskDelta, duskDelta) * 3.8);
    sky += float3(1.0, 0.46, 0.17) * duskGlow * (0.24 + 0.06 * speakBoost) * mutedFade;

    // Subtle Milky Way nebula band + dust lane
    float bandCoord = (uv.x - 0.5) * 0.72 + (uv.y - 0.34) * 0.55;
    float bandMask = exp(-bandCoord * bandCoord * 7.5) * (1.0 - smoothstep(0.54, 0.86, uv.y));
    float dust = swFbm(float2(uv.x * 4.2 + 0.8, uv.y * 4.2 - 0.4) + float2(t * 0.004, 0.0));
    sky += float3(0.16, 0.24, 0.44) * bandMask * smoothstep(0.28, 0.78, dust) * 0.48 * mutedFade;

    // 2. Long concentric rotating polar star trails around the hero avatar center
    float rot = t * 0.068;
    float arcBase = (0.088 + 0.072 * speakBoost) * mutedFade;
    float3 trails = float3(0.0);
    trails += starShell(p, rot,         0.0145, 0.135, arcBase,        t,  3.1);
    trails += starShell(p, rot * 0.90,  0.0245, 0.205, arcBase * 1.25, t, 17.7);
    trails += starShell(p, rot * 0.82,  0.0460, 0.340, arcBase * 1.05, t, 41.9);
    // Horizon fade so stars stay clean behind atmospheric mist
    float starVis = (1.0 - smoothstep(0.54, 0.78, uv.y)) * mutedFade;
    sky += trails * starVis;

    // 3. Minimalist astronomical dial ring framing the avatar (clamped strictly inside screen width)
    float rad = length(p);
    float ringR = min(0.186, u.aspect * 0.405);
    float ringDist = abs(rad - ringR);
    float thinRing = exp(-pow(ringDist / 0.0013, 2.0)) * 0.20;
    float outerGuideDist = abs(rad - (ringR + 0.022));
    float outerGuide = exp(-pow(outerGuideDist / 0.0010, 2.0)) * 0.09;
    float dialAngle = atan2(p.y, p.x) - rot * 0.65;
    float ticks60 = abs(fract((dialAngle + 3.1415926) * 60.0 / 6.2831853 + 0.5) - 0.5);
    float isMajor = step(fract((dialAngle + 3.1415926) * 12.0 / 6.2831853 + 0.08), 0.16);
    float tickLen = mix(0.007, 0.015, isMajor);
    float inTickBand = step(ringR - tickLen * 0.35, rad) * step(rad, ringR + tickLen);
    float tickCrisp = (1.0 - smoothstep(0.02, 0.11, ticks60)) * inTickBand * mix(0.24, 0.56, isMajor);
    float dialAlpha = (thinRing + outerGuide + tickCrisp) * (0.68 + 0.32 * speakBoost) * mutedFade;
    sky += float3(1.0, 0.955, 0.87) * dialAlpha;

    // 3b. Curved left & right cylindrical rim ticks (signature detail from midnight-sky-timer-wheel, zero digits)
    float sideY = (uv.y - 0.43) / 0.21;
    if (abs(sideY) < 1.0) {
      float th = asin(clamp(sideY, -0.99, 0.99));
      float rimEnv = cos(min(1.57, abs(th) * 1.08));
      float tickCoord = th * 11.5 - t * 0.38;
      float tickFrac = abs(fract(tickCoord + 0.5) - 0.5);
      float isMajRim = step(fract(tickCoord * 0.2 + 0.08), 0.16);
      float edgeDist = min(uv.x, 1.0 - uv.x);
      float inset = 0.046 - (1.0 - cos(th)) * 0.020;
      float rimLen = mix(0.022, 0.044, isMajRim) * (0.75 + 0.25 * rimEnv);
      float inX = step(inset, edgeDist) * step(edgeDist, inset + rimLen);
      float rimLine = (1.0 - smoothstep(0.02, 0.10, tickFrac)) * inX * rimEnv * rimEnv * mix(0.22, 0.52, isMajRim);
      sky += float3(1.0, 0.955, 0.87) * rimLine * mutedFade;
    }

    // Soft nocturnal halo behind avatar
    float haloGlow = exp(-pow((rad - 0.11) / 0.15, 2.0));
    sky += mix(float3(0.24, 0.38, 0.68), u.accent, 0.25) * haloGlow * (0.14 + 0.12 * speakBoost) * mutedFade;

    // 4. Occasional subtle shooting star in upper-left sky
    float meteorCycle = fmod(t, 11.0);
    if (meteorCycle < 0.85) {
      float mProg = meteorCycle / 0.85;
      float2 mHead = float2(0.12 + mProg * 0.24, 0.15 + mProg * 0.10);
      float2 mDir = normalize(float2(0.24, 0.10));
      float2 metP = float2((uv.x - mHead.x) * u.aspect, uv.y - mHead.y);
      float proj = dot(metP, -mDir);
      float perp = length(metP + mDir * proj);
      float mEnv = sin(mProg * 3.1415926);
      if (proj >= 0.0 && proj < 0.095) {
        float pRatio = perp / 0.0014;
        float streak = exp(-(pRatio * pRatio)) * (1.0 - proj / 0.095) * mEnv;
        sky += float3(1.0, 0.95, 0.86) * streak * 1.15 * mutedFade;
      }
    }

    // 5. Procedural 3D cratered crescent moon nestled cleanly at upper-right sky
    float2 moonCenter = float2(0.79, 0.195);
    float moonR = 0.044;
    float2 mp = float2((uv.x - moonCenter.x) * u.aspect, uv.y - moonCenter.y);
    float mDist = length(mp);
    float mGlow = exp(-mDist * 14.0) * 0.24 * mutedFade;
    sky += float3(0.55, 0.72, 0.96) * mGlow;
    if (mDist < moonR) {
      float2 q = mp / moonR;
      float z = sqrt(max(0.0, 1.0 - dot(q, q)));
      float3 N = normalize(float3(q.x, -q.y, z));
      float sunAngle = 2.15 + 0.18 * sin(t * 0.08);
      float3 S = normalize(float3(cos(sunAngle), 0.22, sin(sunAngle)));
      float maria = swFbm(q * 3.2 + float2(1.7, -0.9));
      float craters = swFbm(q * 11.5 - float2(0.4, 2.1));
      float3 bumpyN = normalize(N + float3(craters - 0.5, maria - 0.5, 0.0) * 0.34);
      float diffuse = smoothstep(-0.06, 0.85, dot(bumpyN, S));
      float3 albedo = mix(float3(0.58, 0.60, 0.64), float3(0.96, 0.93, 0.86), smoothstep(0.32, 0.72, maria));
      float3 earthshine = float3(0.08, 0.13, 0.24) * (1.0 - diffuse);
      float3 moonCol = albedo * diffuse * 1.08 + earthshine;
      float edgeAA = 1.0 - smoothstep(moonR * 0.94, moonR, mDist);
      sky = mix(sky, moonCol, edgeAA);
    }

    // 6. Five parallax ridged mountain & pine conifer ranges along bottom (y = 0.69 .. 1.0)
    float3 mColors[5] = {
      float3(0.080, 0.205, 0.315),
      float3(0.048, 0.135, 0.225),
      float3(0.026, 0.078, 0.142),
      float3(0.014, 0.041, 0.082),
      float3(0.006, 0.014, 0.032)
    };
    float mBases[5]  = { 0.692, 0.746, 0.798, 0.852, 0.912 };
    float mAmps[5]   = { 0.070, 0.058, 0.048, 0.038, 0.024 };
    float mScales[5] = { 2.40,  3.35,  4.40,  5.80,  8.50 };
    float mShift[5]  = { 0.4,   3.9,   8.2,   12.7,  19.1 };

    float3 col = sky;
    for (int i = 0; i < 5; i++) {
      float drift = t * (0.0018 * float(i + 1));
      float ridgeH = mBases[i] - swRidge(uv.x * mScales[i] + mShift[i] + drift) * mAmps[i];
      if (i >= 3) {
        // Subtle pine tree crown silhouettes along foreground ridges
        float pinePhase = fract(uv.x * (38.0 + float(i) * 18.0) + mShift[i]);
        float pine = (1.0 - abs(pinePhase * 2.0 - 1.0)) * (0.009 + 0.005 * swHash(float2(floor(uv.x * 46.0), float(i))));
        ridgeH -= pine;
      }
      if (uv.y >= ridgeH - 0.0025) {
        float depthInLayer = clamp((uv.y - ridgeH) / 0.14, 0.0, 1.0);
        float mist = exp(-max(0.0, uv.y - ridgeH) * 18.0) * (i < 4 ? 0.42 : 0.18);
        float3 mc = mix(mColors[i], mColors[i] * 1.75 + float3(0.015, 0.032, 0.052), mist);
        float rim = exp(-abs(uv.y - ridgeH) * 420.0) * (i < 4 ? 0.20 : 0.07);
        mc += float3(0.30, 0.42, 0.56) * rim;
        mc *= mix(1.0, 0.78, depthInLayer * 0.5);
        float mask = smoothstep(ridgeH - 0.002, ridgeH + 0.0015, uv.y);
        col = mix(col, mc, mask);
      }
    }

    // Subtle dithering to avoid gradient banding on OLED
    float dither = (swHash(in.position.xy + fract(t)) - 0.5) / 255.0;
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
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.42, 0.55, 0.95)
  private var activeRendering: Bool = false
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
      view.colorPixelFormat = .bgra8Unorm
      view.clearColor = MTLClearColorMake(0.012, 0.024, 0.075, 1.0)
      view.isUserInteractionEnabled = false
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)

      self.commandQueue = queue
      self.pipelineState = pipeline
      self.mtkView = view
      updatePauseState()
    } catch {
      // Keep clear fallback view if Metal shader creation fails.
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
    var uniforms = SkyWheelUniforms(
      time: Float(CACurrentMediaTime() - startTime),
      audioLevel: smoothedAudioLevel,
      phase: phaseValue,
      aspect: aspect,
      accent: accentColor,
      pad: 0
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<SkyWheelUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
