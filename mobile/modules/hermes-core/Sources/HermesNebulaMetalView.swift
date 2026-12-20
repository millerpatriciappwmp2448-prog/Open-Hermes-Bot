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

  float hermesNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hermesHash(i + float2(0.0, 0.0)), hermesHash(i + float2(1.0, 0.0)), u.x),
      mix(hermesHash(i + float2(0.0, 1.0)), hermesHash(i + float2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float hermesFbm(float2 p) {
    float v = 0.0;
    float a = 0.52;
    float2x2 rot = float2x2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * hermesNoise(p);
      p = rot * p * 2.02 + float2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  fragment float4 hermesNebulaFragment(VertexOut in [[stage_in]], constant NebulaUniforms &u [[buffer(0)]]) {
    float2 uv = in.uv;
    float2 centered = (uv - float2(0.5, 0.44)) * float2(u.aspect, 1.0);
    float dist = length(centered);

    float speed = (u.phase > 1.5 && u.phase < 2.5) ? 0.55 : (u.phase > 0.5 && u.phase < 1.5 ? 0.45 : 0.24);
    float t = u.time * speed;
    float energy = clamp(u.audioLevel, 0.0, 1.0);

    float2 warp = float2(
      hermesFbm(centered * 2.1 + float2(t * 0.65, -t * 0.45)),
      hermesFbm(centered * 2.1 + float2(-t * 0.50, t * 0.60) + float2(4.2, 1.9))
    );
    float cloud = hermesFbm(centered * 2.6 + (warp - 0.5) * (1.25 + energy * 0.65) + float2(0.0, -t * 0.35));

    // Soft radial nebula glow anchored behind the center orb
    float coreGlow = exp(-dist * dist * (3.6 - energy * 1.1));
    float haloRing = exp(-pow((dist - (0.28 + energy * 0.055)) * 8.5, 2.0)) * (0.22 + energy * 0.38);

    // Subtle upper & lower ambient aurora drift
    float2 topDrift = uv - float2(0.32 + sin(t * 0.7) * 0.12, 0.20 + cos(t * 0.5) * 0.06);
    float2 botDrift = uv - float2(0.68 + cos(t * 0.6) * 0.12, 0.82 + sin(t * 0.5) * 0.05);
    float topAura = exp(-dot(topDrift, topDrift) * 5.2) * 0.26;
    float botAura = exp(-dot(botDrift, botDrift) * 5.8) * 0.20;

    float3 baseColor = float3(0.039, 0.043, 0.063);
    float3 primary = u.accent;
    float3 secondary = float3(primary.z * 0.78 + 0.14, primary.x * 0.52 + 0.16, primary.y * 0.85 + 0.22);

    float3 col = baseColor;
    col += mix(primary, secondary, cloud) * coreGlow * (0.34 + cloud * 0.42 + energy * 0.26);
    col += mix(secondary, float3(0.95, 0.96, 1.0), 0.35) * haloRing * (0.65 + cloud * 0.45);
    col += primary * topAura * (0.65 + cloud * 0.5);
    col += secondary * botAura * (0.60 + cloud * 0.4);

    // Gentle vignette so edges stay calm and dark
    float vig = smoothstep(1.15, 0.18, dist);
    col = mix(baseColor, col, clamp(vig + 0.22, 0.0, 1.0));
    return float4(col, 1.0);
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
