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
    float2 p = (uv - float2(0.5, 0.45)) * float2(u.aspect, 1.0);
    float dist = length(p);

    // Serene Apple-grade "Horizon Glow / 极光微澜" velvet backdrop (no muddy nebula waves or polka-dot grid)
    float isSpeaking = (u.phase > 0.5 && u.phase < 1.5) ? 1.0 : 0.0;
    float isThinking = (u.phase > 1.5 && u.phase < 2.5) ? 1.0 : 0.0;
    float isMuted = (u.phase > 2.5 && u.phase < 3.5) ? 1.0 : 0.0;
    float speed = isThinking > 0.5 ? 0.55 : (isSpeaking > 0.5 ? 0.44 : (isMuted > 0.5 ? 0.14 : 0.28));
    float t = u.time * speed;
    float energy = clamp(u.audioLevel, 0.0, 1.0);
    float muteScale = isMuted > 0.5 ? 0.45 : 1.0;

    // Clean deep midnight sapphire-obsidian vertical sky
    float3 topBg = float3(0.014, 0.018, 0.042);
    float3 midBg = float3(0.028, 0.036, 0.082);
    float3 botBg = float3(0.010, 0.012, 0.028);
    float3 col = mix(botBg, mix(midBg, topBg, smoothstep(0.32, 0.96, uv.y)), smoothstep(0.0, 0.55, uv.y));

    // Soft sculpted circular halo breathing gently behind the avatar
    float breath = 1.0 + 0.055 * sin(t * 1.4) + energy * 0.26;
    float haloOuter = exp(-dist * dist * (2.6 / breath));
    float haloInner = exp(-dist * dist * (7.2 / breath));

    // Graceful planetary horizon rim arc near the upper-mid stage
    float2 arcCenter = float2(0.0, -0.82);
    float arcR = length(p - arcCenter);
    float arcDist = abs(arcR - (1.28 + 0.018 * sin(t * 0.9) + energy * 0.035));
    float rimLine = exp(-arcDist * arcDist * 920.0);
    float rimBloom = exp(-arcDist * 16.0) * 0.28;

    // Subtle curated hue harmony with caller accent
    float3 baseTint = clamp(mix(float3(0.38, 0.56, 0.98), u.accent, 0.35), 0.18, 0.96);
    float3 coolMist = float3(0.42, 0.78, 1.00);
    float3 softIris = float3(0.60, 0.52, 0.98);
    float3 pearlWarm = float3(0.98, 0.88, 0.78);

    // Slow drifting ambient color kiss (pure smooth radial, zero streaky clutter)
    float2 driftA = p - float2(sin(t * 0.52) * 0.22, 0.08 + cos(t * 0.44) * 0.09);
    float2 driftB = p - float2(-sin(t * 0.41) * 0.24, -0.10 + sin(t * 0.37) * 0.08);
    float poolA = exp(-dot(driftA, driftA) * 4.2);
    float poolB = exp(-dot(driftB, driftB) * 4.6);

    col += mix(baseTint, softIris, 0.35) * haloOuter * (0.28 + energy * 0.22) * muteScale;
    col += mix(coolMist, pearlWarm, isSpeaking * 0.45 + 0.12) * haloInner * (0.24 + energy * 0.32) * muteScale;
    col += coolMist * poolA * (0.14 + energy * 0.10) * muteScale;
    col += softIris * poolB * (0.13 + energy * 0.10) * muteScale;
    col += mix(coolMist, pearlWarm, 0.35) * (rimLine * 0.28 + rimBloom * 0.22) * smoothstep(0.95, 0.0, abs(p.x)) * muteScale;

    // Bottom velvet vignette so frameless white speech captions pop with razor clarity
    float bottomScrim = smoothstep(0.46, 0.0, uv.y);
    col = mix(col, float3(0.010, 0.013, 0.030), bottomScrim * 0.46);

    // Gentle filmic shoulder + OLED anti-banding dither
    col = col / (1.0 + col * 0.28);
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
