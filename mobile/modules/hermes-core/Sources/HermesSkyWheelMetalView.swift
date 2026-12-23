import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

/// Hardware-accelerated 60fps Midnight Sky Wheel Metal shader ("午夜星轮"),
/// faithfully crafted from stringers.io/motion/?m=midnight-sky-timer-wheel:
/// - Deep sapphire-to-twilight-teal celestial sky with subtle Milky Way dust lane & warm amber horizon dusk
/// - Razor-sharp screen-pixel fine concentric star trails rotating smoothly around the center avatar hub
/// - Ultra-delicate warm-ivory curved side rim ticks (zero digits, zero colliding center rings)
/// - Photorealistic 3D cratered crescent moon with cobalt earthshine + intermittent shooting star
/// - Five misty layered alpine ridges & organic pine conifer horizons fading into OLED midnight black
@MainActor
public final class HermesSkyWheelMetalView: UIView, MTKViewDelegate {
  private struct SkyWheelUniforms {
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

  struct SkyWheelUniforms {
    float time;
    float audioLevel;
    float phase;
    float aspect;
    float3 accent;
    float invHeight;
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
      freq *= 2.05;
      a *= 0.48;
    }
    return v;
  }

  // Pixel-crisp concentric star trails modeled after Stringers `orbit()` polar shell renderer
  static float3 starShell(
    float2 p,
    float rot,
    float gap,
    float cellLen,
    float arcLen,
    float px,
    float time,
    float seedOffset
  ) {
    float r = length(p);
    if (r < 0.105) return float3(0.0);
    float innerFade = smoothstep(0.11, 0.16, r);
    float ringIdx = floor(r / gap);
    float rNorm = (ringIdx + 0.5) * gap;
    float jitterR = (swHash(float2(ringIdx, 7.1 + seedOffset)) - 0.5) * gap * 0.62;
    float targetR = max(0.115, rNorm + jitterR);
    float radialDist = abs(r - targetR);

    // Hair-fine ~1.2 to 2.2 physical pixels wide (never blurry caterpillars)
    float sizeRand = swHash(float2(ringIdx, 19.4 + seedOffset));
    float radialWidth = max(0.00055, px * mix(1.25, 2.25, sizeRand));
    if (radialDist > radialWidth * 3.0) return float3(0.0);

    float angle = atan2(p.y, p.x) - rot;
    float circ = max(0.22, 6.2831853 * targetR);
    float cells = max(5.0, floor(circ / cellLen));
    float cellSpan = 6.2831853 / cells;
    float wrapped = fmod(fmod(angle, 6.2831853) + 6.2831853, 6.2831853);
    float baseCell = floor(wrapped / cellSpan);

    float3 accum = float3(0.0);
    for (int stepCell = -1; stepCell <= 1; stepCell++) {
      float cellIdx = fmod(baseCell + float(stepCell) + cells, cells);
      float cellHash = swHash(float2(ringIdx, cellIdx + seedOffset));
      if (cellHash < 0.50) continue;

      float starCenter = (cellIdx + 0.20 + 0.60 * swHash(float2(cellIdx, ringIdx + 31.0))) * cellSpan;
      float dAng = wrapped - starCenter;
      if (dAng > 3.1415926) dAng -= 6.2831853;
      if (dAng < -3.1415926) dAng += 6.2831853;

      float arcLinear = arcLen * (0.68 + 0.64 * cellHash);
      float arcRad = clamp(arcLinear / max(0.14, targetR), 0.018, cellSpan * 0.92);
      float headPad = max(0.003, (radialWidth * 1.4) / max(0.14, targetR));
      if (dAng < -arcRad || dAng > headPad * 2.5) continue;

      float headDist = max(0.0, dAng);
      float tailDist = max(0.0, -dAng);
      float alongT = clamp(tailDist / max(0.0001, arcRad), 0.0, 1.0);
      // Silky filament taper + bright crisp leading star head
      float taper = mix(1.0, 0.04, pow(max(0.0001, alongT), 0.72));
      float rRatio = radialDist / radialWidth;
      float hRatio = headDist / headPad;
      float core = exp(-(rRatio * rRatio)) * exp(-(hRatio * hRatio));
      float headPin = exp(-(rRatio * rRatio * 0.85)) * exp(-pow(dAng / (headPad * 1.15), 2.0));

      float twinkle = 0.78 + 0.22 * sin(time * (1.1 + cellHash * 1.9) + cellHash * 48.0);
      float temp = swHash(float2(ringIdx + 5.0, cellIdx + 9.0));
      float3 starCol = mix(float3(0.72, 0.86, 1.0), float3(1.0, 0.90, 0.74), temp);
      float normGain = 1.0 / pow(1.0 + arcLinear * 11.0, 0.36);
      float brightness = (core * taper * 0.78 + headPin * 0.62) * twinkle * innerFade * normGain * (0.45 + 0.75 * cellHash);
      accum += starCol * brightness;
    }
    return accum;
  }

  fragment float4 hermesSkyWheelFragment(VertexOut in [[stage_in]], constant SkyWheelUniforms &u [[buffer(0)]]) {
    // Flip Y so uv.y = 0 is top of screen, 1 is bottom
    float2 uv = float2(in.uv.x, 1.0 - in.uv.y);
    float t = u.time;
    float px = max(0.0005, u.invHeight);
    float mutedFade = (abs(u.phase - 3.0) < 0.5) ? 0.50 : 1.0;
    float speakBoost = (abs(u.phase - 1.0) < 0.5) ? (0.30 + u.audioLevel * 0.85) : (u.audioLevel * 0.32);

    // Celestial pole centered smoothly behind the VoiceCallModal avatar hub (x=0.50, y=0.36)
    float2 poleUV = float2(0.50, 0.36);
    float2 p = float2((uv.x - poleUV.x) * u.aspect, uv.y - poleUV.y);

    // 1. Authentic Stringers nocturnal sapphire-to-twilight-teal sky gradient
    float skyT = clamp(uv.y / 0.78, 0.0, 1.0);
    float3 colZenith = float3(0.008, 0.016, 0.052);
    float3 colMid    = float3(0.024, 0.078, 0.184);
    float3 colHoriz  = float3(0.088, 0.245, 0.378);
    float3 sky = mix(colZenith, colMid, smoothstep(0.0, 0.52, skyT));
    sky = mix(sky, colHoriz, smoothstep(0.42, 1.0, skyT));

    // Warm peach-amber twilight afterglow behind right alpine valley
    float2 duskDelta = float2((uv.x - 0.72) * u.aspect, (uv.y - 0.73) * 1.95);
    float duskGlow = exp(-dot(duskDelta, duskDelta) * 3.6);
    sky += float3(1.0, 0.46, 0.17) * duskGlow * (0.26 + 0.06 * speakBoost) * mutedFade;

    // Subtle Milky Way nebula diagonal band & dark cosmic dust rift
    float bandCoord = (uv.x - 0.48) * 0.70 + (uv.y - 0.34) * 0.56;
    float bandMask = exp(-bandCoord * bandCoord * 7.8) * (1.0 - smoothstep(0.52, 0.82, uv.y));
    float dust = swFbm(float2(uv.x * 4.0 + 0.8, uv.y * 4.0 - 0.4) + float2(t * 0.003, 0.0));
    float rift = smoothstep(0.32, 0.76, dust);
    sky += float3(0.16, 0.25, 0.45) * bandMask * rift * 0.48 * mutedFade;

    // 2. Razor-sharp concentric rotating star trails across 3 depth shells
    float rot = t * 0.058;
    float arcBase = (0.072 + 0.064 * speakBoost) * mutedFade;
    float3 trails = float3(0.0);
    trails += starShell(p, rot,         0.0120, 0.110, arcBase,        px, t,  3.1);
    trails += starShell(p, rot * 0.90,  0.0210, 0.175, arcBase * 1.25, px, t, 17.7);
    trails += starShell(p, rot * 0.82,  0.0400, 0.295, arcBase * 1.05, px, t, 41.9);
    float starVis = (1.0 - smoothstep(0.54, 0.77, uv.y)) * mutedFade;
    sky += trails * starVis;

    // 3. Soft cosmic voice-reactive halo behind center avatar (NO harsh colliding ring!)
    float rad = length(p);
    float haloGlow = exp(-pow(max(0.0, rad - 0.09) / 0.15, 2.0));
    sky += mix(float3(0.24, 0.44, 0.76), u.accent, 0.22) * haloGlow * (0.11 + 0.14 * speakBoost) * mutedFade;

    // 4. Ultra-fine 1px curved left & right cylindrical rim ticks (signature Stringers detail, zero digits)
    float sideY = (uv.y - 0.44) / 0.21;
    if (abs(sideY) < 0.98) {
      float th = asin(clamp(sideY, -0.98, 0.98));
      float rimEnv = cos(min(1.57, abs(th) * 1.10));
      float tickCoord = th * 12.5 - t * 0.34;
      float tickDist = abs(fract(tickCoord + 0.5) - 0.5);
      float isMajRim = step(fract(tickCoord * 0.2 + 0.07), 0.14);
      float edgeDist = min(uv.x, 1.0 - uv.x);
      float inset = 0.036 - (1.0 - cos(th)) * 0.018;
      float rimLen = mix(0.018, 0.038, isMajRim) * (0.78 + 0.22 * rimEnv);
      float inX = step(inset, edgeDist) * step(edgeDist, inset + rimLen);
      float lineHalf = mix(0.038, 0.056, isMajRim);
      float rimLine = (1.0 - smoothstep(lineHalf * 0.4, lineHalf, tickDist)) * inX * rimEnv * rimEnv * mix(0.22, 0.56, isMajRim);
      sky += float3(1.0, 0.955, 0.87) * rimLine * mutedFade;
    }

    // 5. Delicate 1px diagonal shooting star in upper-left sky
    float meteorCycle = fmod(t, 9.5);
    if (meteorCycle < 0.82) {
      float mProg = meteorCycle / 0.82;
      float2 mHead = float2(0.11 + mProg * 0.24, 0.14 + mProg * 0.10);
      float2 mDir = normalize(float2(0.24, 0.10));
      float2 metP = float2((uv.x - mHead.x) * u.aspect, uv.y - mHead.y);
      float proj = dot(metP, -mDir);
      float perp = length(metP + mDir * proj);
      float mEnv = sin(mProg * 3.1415926);
      if (proj >= 0.0 && proj < 0.095) {
        float pRatio = perp / max(0.00075, px * 1.5);
        float streak = exp(-(pRatio * pRatio)) * (1.0 - proj / 0.095) * mEnv;
        sky += float3(1.0, 0.96, 0.88) * streak * 1.25 * mutedFade;
      }
    }

    // 6. Photorealistic 3D cratered crescent moon at upper-right sky
    float2 moonCenter = float2(0.77, 0.185);
    float moonR = 0.062;
    float2 mp = float2((uv.x - moonCenter.x) * u.aspect, uv.y - moonCenter.y);
    float mDist = length(mp);
    float mCorona = exp(-mDist * 11.5) * 0.24 * mutedFade + exp(-mDist * 26.0) * 0.14 * mutedFade;
    sky += float3(0.58, 0.76, 0.98) * mCorona;
    if (mDist < moonR) {
      float2 q = mp / moonR;
      float z = sqrt(max(0.0, 1.0 - dot(q, q)));
      float3 N = normalize(float3(q.x, -q.y, z));
      float sunAngle = 2.08 + 0.16 * sin(t * 0.07);
      float3 S = normalize(float3(cos(sunAngle), 0.24, sin(sunAngle)));
      float maria = swFbm(q * 3.0 + float2(1.7, -0.9));
      float cratersA = swFbm(q * 9.5 - float2(0.4, 2.1));
      float cratersB = swFbm(q * 21.0 + float2(3.1, 1.2));
      float3 bumpyN = normalize(N + float3(cratersA - 0.5, cratersB - 0.5, 0.0) * 0.36);
      float diffuse = smoothstep(-0.08, 0.82, dot(bumpyN, S));
      float3 albedo = mix(float3(0.56, 0.59, 0.65), float3(0.99, 0.95, 0.87), smoothstep(0.30, 0.72, maria));
      float3 earthshine = float3(0.09, 0.15, 0.28) * (1.0 - diffuse);
      float3 moonCol = albedo * diffuse * 1.10 + earthshine;
      float edgeAA = 1.0 - smoothstep(moonR * 0.95, moonR, mDist);
      sky = mix(sky, moonCol, edgeAA);
    }

    // 7. Five misty layered alpine ridges + organic pine treeline silhouettes along bottom
    float3 mColors[5] = {
      float3(0.080, 0.205, 0.315),
      float3(0.048, 0.135, 0.225),
      float3(0.026, 0.078, 0.142),
      float3(0.014, 0.041, 0.082),
      float3(0.006, 0.014, 0.032)
    };
    float mBases[5]  = { 0.690, 0.745, 0.798, 0.854, 0.916 };
    float mAmps[5]   = { 0.072, 0.060, 0.050, 0.038, 0.024 };
    float mScales[5] = { 2.35,  3.25,  4.35,  5.70,  8.20 };
    float mShift[5]  = { 0.4,   3.9,   8.2,   12.7,  19.1 };

    float3 col = sky;
    for (int i = 0; i < 5; i++) {
      float drift = t * (0.0014 * float(i + 1));
      float ridgeH = mBases[i] - swRidge(uv.x * mScales[i] + mShift[i] + drift) * mAmps[i];
      if (i >= 3) {
        // Multi-frequency organic conifer silhouettes (never mechanical sawtooth)
        float f1 = swNoise(float2(uv.x * (58.0 + float(i) * 14.0) + mShift[i], float(i) * 5.3));
        float f2 = swNoise(float2(uv.x * (124.0 + float(i) * 24.0) + mShift[i] * 2.1, float(i) * 11.7));
        float treeSpike = pow(clamp(f1 * 0.62 + f2 * 0.38, 0.0, 1.0), 1.8) * (i == 3 ? 0.014 : 0.018);
        ridgeH -= treeSpike;
      }
      if (uv.y >= ridgeH - 0.0025) {
        float depthInLayer = clamp((uv.y - ridgeH) / 0.14, 0.0, 1.0);
        float mist = exp(-max(0.0, uv.y - ridgeH) * 18.0) * (i < 4 ? 0.44 : 0.16);
        float3 mc = mix(mColors[i], mColors[i] * 1.78 + float3(0.015, 0.034, 0.054), mist);
        float rim = exp(-abs(uv.y - ridgeH) * 440.0) * (i < 4 ? 0.22 : 0.06);
        mc += float3(0.32, 0.46, 0.60) * rim;
        mc *= mix(1.0, 0.76, depthInLayer * 0.5);
        float mask = smoothstep(ridgeH - 0.0018, ridgeH + 0.0014, uv.y);
        col = mix(col, mc, mask);
      }
    }

    // Subtle filmic tone roll-off + OLED anti-banding dither
    col = col / (1.0 + col * 0.16);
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
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.42, 0.58, 0.96)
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
      view.clearColor = MTLClearColorMake(0.008, 0.016, 0.052, 1.0)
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
    let invH = Float(1.0 / max(400.0, Double(size.height)))
    var uniforms = SkyWheelUniforms(
      time: Float(CACurrentMediaTime() - startTime),
      audioLevel: smoothedAudioLevel,
      phase: phaseValue,
      aspect: aspect,
      accent: accentColor,
      invHeight: invH
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<SkyWheelUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}
