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

  // Smooth analytical silk-ribbon folding (satin liquid glass aurora, zero muddy grain)
  float hermesSilkBand(float2 p, float t, float freq, float offset, float thickness) {
    float wave = sin(p.x * freq + t * 0.72 + offset) * 0.22
               + sin(p.x * (freq * 1.65) - t * 0.48 + offset * 1.9) * 0.09
               + cos(p.y * 1.8 + t * 0.35 + offset) * 0.06;
    float d = abs(p.y - wave);
    float core = exp(-d * d * thickness);
    float veil = exp(-d * (thickness * 0.16)) * 0.32;
    return core + veil;
  }

  fragment float4 hermesNebulaFragment(VertexOut in [[stage_in]], constant NebulaUniforms &u [[buffer(0)]]) {
    float2 uv = in.uv;
    float2 p = (uv - float2(0.5, 0.43)) * float2(u.aspect, 1.0);
    float dist = length(p);

    // Calm, graceful speed per call phase
    float isSpeaking = (u.phase > 0.5 && u.phase < 1.5) ? 1.0 : 0.0;
    float isThinking = (u.phase > 1.5 && u.phase < 2.5) ? 1.0 : 0.0;
    float isMuted = (u.phase > 2.5 && u.phase < 3.5) ? 1.0 : 0.0;
    float speed = isThinking > 0.5 ? 0.46 : (isSpeaking > 0.5 ? 0.38 : (isMuted > 0.5 ? 0.12 : 0.24));
    float t = u.time * speed;
    float energy = clamp(u.audioLevel, 0.0, 1.0);

    // Deep obsidian velvet gradient (rich midnight navy-indigo, never muddy grey)
    float3 topBg = float3(0.018, 0.024, 0.058);
    float3 midBg = float3(0.036, 0.044, 0.105);
    float3 botBg = float3(0.014, 0.018, 0.042);
    float3 col = mix(botBg, mix(midBg, topBg, smoothstep(0.35, 0.95, uv.y)), smoothstep(0.0, 0.60, uv.y));

    // Curated luminous aurora palette subtly harmonized with bot accent (never muddy swizzle)
    float3 accentSoft = clamp(mix(float3(0.44, 0.48, 0.98), u.accent, 0.32), 0.15, 0.95);
    float3 glacierCyan = float3(0.22, 0.74, 0.98);
    float3 silkViolet  = float3(0.56, 0.36, 0.98);
    float3 rosePearl   = float3(0.96, 0.48, 0.76);
    float3 warmGold    = float3(0.99, 0.85, 0.64);

    // Gentle liquid domain warp for satin-smooth flowing curtains
    float2 q = p;
    q.x += sin(p.y * 2.4 + t * 0.55) * (0.14 + energy * 0.06);
    q.y += cos(p.x * 2.1 - t * 0.45) * (0.11 + energy * 0.05);

    // 3 flowing aurora silk ribbons curving gracefully around the stage
    float2 r1p = float2(q.x * 1.05 + q.y * 0.35, q.y * 1.15 - 0.12);
    float2 r2p = float2(q.x * 0.92 - q.y * 0.42, q.y * 1.08 + 0.08);
    float2 r3p = float2(q.x * 1.20 + q.y * 0.18, q.y * 1.30 - 0.02);

    float silk1 = hermesSilkBand(r1p, t, 2.4, 0.4, 24.0 - energy * 5.0);
    float silk2 = hermesSilkBand(r2p, -t * 0.85, 2.0, 2.6, 20.0 - energy * 4.0);
    float silk3 = hermesSilkBand(r3p, t * 1.15, 3.1, 4.7, 36.0 - energy * 8.0);

    // Soft radial breath behind the caller avatar (no harsh concentric stroke ring)
    float breath = 1.0 + 0.06 * sin(t * 1.6) + energy * 0.22;
    float centerMist = exp(-dist * dist * (3.2 / breath));
    float specularCaustic = exp(-dist * dist * 8.5) * (0.28 + energy * 0.38);

    // Subtle upper & lower ambient silk pools
    float2 topPool = p - float2(-0.18 + sin(t * 0.45) * 0.10, 0.34 + cos(t * 0.35) * 0.05);
    float2 botPool = p - float2(0.22 + cos(t * 0.40) * 0.10, -0.36 + sin(t * 0.38) * 0.05);
    float topGlow = exp(-dot(topPool, topPool) * 4.6);
    float botGlow = exp(-dot(botPool, botPool) * 5.2);

    float muteScale = isMuted > 0.5 ? 0.48 : 1.0;

    // Compose translucent liquid-silk layers
    col += mix(accentSoft, silkViolet, 0.48) * centerMist * (0.34 + energy * 0.22) * muteScale;
    col += glacierCyan * silk1 * (0.20 + energy * 0.16) * smoothstep(0.95, 0.08, dist) * muteScale;
    col += silkViolet  * silk2 * (0.22 + energy * 0.18) * smoothstep(0.95, 0.10, dist) * muteScale;
    col += mix(rosePearl, warmGold, isSpeaking * 0.45 + 0.15) * silk3 * (0.11 + isSpeaking * 0.11 + energy * 0.15) * smoothstep(0.75, 0.05, dist) * muteScale;
    col += mix(glacierCyan, float3(0.92, 0.95, 1.0), 0.55) * specularCaustic * (0.20 + isSpeaking * 0.12) * muteScale;
    col += glacierCyan * topGlow * 0.16 * muteScale;
    col += mix(silkViolet, rosePearl, 0.35) * botGlow * 0.15 * muteScale;

    // Subtle drifting bokeh stardust motes for depth
    float2 grid = floor(uv * float2(18.0, 32.0));
    float2 cell = fract(uv * float2(18.0, 32.0)) - 0.5;
    float rnd = hermesHash(grid);
    if (rnd > 0.90) {
      float2 drift = float2(sin(t * 0.9 + rnd * 25.0), cos(t * 0.7 + rnd * 19.0)) * 0.22;
      float dStar = length(cell - drift);
      float twinkle = 0.45 + 0.55 * sin(t * 2.2 + rnd * 40.0);
      float mote = exp(-dStar * dStar * 88.0) * twinkle * 0.34;
      col += mix(float3(0.78, 0.88, 1.0), warmGold, fract(rnd * 13.7)) * mote * muteScale;
    }

    // Soft cinema vignette & OLED 1/255 anti-banding dither
    float vig = smoothstep(1.22, 0.22, dist);
    col = mix(botBg, col, clamp(vig + 0.26, 0.0, 1.0));
    // Gentle filmic shoulder so highlights stay creamy pearl, never clipped neon
    col = col / (1.0 + col * 0.32);
    float dither = (hermesHash(in.position.xy + fract(u.time)) - 0.5) / 255.0;
    return float4(clamp(col + dither, 0.0, 1.0), 1.0);
  }
  """

  private var mtkView: MTKView?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private var startTime: CFTimeInterval = CACurrentMediaTime()

  private var targetAudioLevel: Float = 0.0
  private var smoothedAudioLevel: Float = 0.0
  private var phaseValue: Float = 0.0
  private var accentColor: SIMD3<Float> = SIMD3<Float>(0.42, 0.38, 0.95)
  private var activeRendering: Bool = true

  public override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isUserInteractionEnabled = false
    setupMetalIfAvailable()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    backgroundColor = .clear
    isUserInteractionEnabled = false
    setupMetalIfAvailable()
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
    let shouldRun = activeRendering && window != nil && !isHidden && alpha > 0.01 && pipelineState != nil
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
    guard let pipeline = pipelineState,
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
