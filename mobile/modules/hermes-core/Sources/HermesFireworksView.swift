import CoreGraphics
import Foundation
import QuartzCore
import UIKit

/// Authentic 60fps Midnight Starry City Fireworks Particle Gala backdrop ("午夜星城烟花粒子盛典").
/// Pure CoreGraphics + CADisplayLink engine with zero external dependencies:
/// - Twinkling midnight indigo-to-violet starfield sky
/// - 3-layer cached harbor city skyline with warm gold & cool blue windows + dynamic roof rim-light
/// - Rotating illuminated Ferris wheel + glowing pier lamps + shimmering bay water reflections
/// - Physics-driven crown / peony / willow / crackle fireworks with curved rocket ribbons & falling dust
/// - Live audio-reactive celebration bursts + manual salvo trigger for VoiceCallModal.
@MainActor
public final class HermesFireworksView: UIView {
  nonisolated private static let period = 15.5
  nonisolated private static let turn = 2.0 * Double.pi

  nonisolated private static func unit(_ x: Double) -> Double { min(1, max(0, x)) }
  nonisolated private static func ramp(_ a: Double, _ b: Double, _ x: Double) -> Double {
    let u = unit((x - a) / (b - a))
    return u * u * (3 - 2 * u)
  }

  nonisolated private static func wrapPhase(_ time: Double) -> Double {
    time - floor(time / period) * period
  }

  nonisolated private static func springStep(_ time: Double, _ decay: Double, _ frequency: Double) -> Double {
    let t = max(0, time)
    return 1 - exp(-decay * t) * (cos(frequency * t) + decay / frequency * sin(frequency * t))
  }

  private struct RNG {
    var seed: UInt64
    mutating func next() -> Double {
      seed &+= 0x9E3779B97F4A7C15
      var n = seed
      n = (n ^ (n >> 30)) &* 0xBF58476D1CE4E5B9
      n = (n ^ (n >> 27)) &* 0x94D049BB133111EB
      return Double((n ^ (n >> 31)) >> 11) * 0x1.0p-53
    }
    mutating func between(_ a: Double, _ b: Double) -> Double { a + (b - a) * next() }
  }

  private struct Vec {
    var x: Double
    var y: Double
    init(_ x: Double, _ y: Double) { self.x = x; self.y = y }
    var point: CGPoint { CGPoint(x: x, y: y) }
    var length: Double { hypot(x, y) }
    static func + (a: Vec, b: Vec) -> Vec { Vec(a.x + b.x, a.y + b.y) }
    static func - (a: Vec, b: Vec) -> Vec { Vec(a.x - b.x, a.y - b.y) }
    static func * (a: Vec, s: Double) -> Vec { Vec(a.x * s, a.y * s) }
  }

  private enum Hue: Int, CaseIterable {
    case champagne, amber, vermilion, rose, jade, blue, ice, lilac, pearl

    var rgb: Int {
      switch self {
      case .champagne: return 0xffd98a
      case .amber:     return 0xff8b3d
      case .vermilion: return 0xff422b
      case .rose:      return 0xff4782
      case .jade:      return 0x28ebaa
      case .blue:      return 0x4b8bff
      case .ice:       return 0x9ee0ff
      case .lilac:     return 0xc08cff
      case .pearl:     return 0xfff8ec
      }
    }
  }

  private enum Flower { case crown, peony, willow, crackle, ring, palm, mine }

  private struct Star {
    let origin: Vec
    let velocity: Vec
    let terminal: Vec
    let drag: Double
    let delay: Double
    let life: Double
    let width: Double
    let depth: Double
    let trail: Double
    let phase: Double
    let hue: Hue
    let dust: Bool
    let split: Bool

    func offset(_ t: Double) -> Vec {
      let f = (1 - exp(-drag * t)) / drag
      return origin + velocity * f + terminal * (t - f)
    }
  }

  private struct Shell {
    let beat: Double
    let target: Vec
    let launchX: Double
    let radius: Double
    let flight: Double
    let flower: Flower
    let hue: Hue
    let stars: [Star]
    let life: Double
    let bend: Double
    let live: Bool

    init(
      _ beat: Double,
      _ x: Double,
      _ y: Double,
      _ start: Double,
      _ radius: Double,
      _ flight: Double,
      _ flower: Flower,
      _ hue: Hue,
      _ heart: Hue,
      _ seed: UInt64,
      live: Bool = false
    ) {
      self.beat = beat
      self.target = Vec(x, y)
      self.launchX = start
      self.radius = radius
      self.flight = flight
      self.flower = flower
      self.hue = hue
      self.live = live
      var rng = RNG(seed: seed)
      bend = (x < start ? -1.0 : 1.0) * rng.between(9, 21)
      let count: Int
      let drag, duration, tail, fall: Double
      switch flower {
      case .crown:   (count, drag, duration, tail, fall) = (56, 2.40, 2.75, 0.36, 0.34)
      case .peony:   (count, drag, duration, tail, fall) = (48, 2.80, 2.45, 0.31, 0.40)
      case .willow:  (count, drag, duration, tail, fall) = (46, 1.92, 3.45, 0.66, 0.48)
      case .crackle: (count, drag, duration, tail, fall) = (32, 2.95, 2.15, 0.21, 0.46)
      case .ring:    (count, drag, duration, tail, fall) = (42, 2.55, 2.55, 0.28, 0.26)
      case .palm:    (count, drag, duration, tail, fall) = (16, 1.85, 2.85, 0.56, 0.44)
      case .mine:    (count, drag, duration, tail, fall) = (20, 2.10, 1.85, 0.34, 0.62)
      }
      life = duration
      let outer = live ? max(20, count * 2 / 3) : count
      let inner: Int
      if flower == .mine {
        inner = 0
      } else if flower == .palm {
        inner = 8
      } else if flower == .ring {
        inner = live ? 10 : 18
      } else {
        inner = live ? 9 : (flower == .crown ? 18 : 13)
      }
      let rotation = rng.between(0, HermesFireworksView.turn)
      let wind = rng.between(-0.024, 0.024)
      let ringTilt = (x < 210 ? -0.34 : 0.34) + rng.between(-0.08, 0.08)
      var grains: [Star] = []
      grains.reserveCapacity(outer + inner + 36)
      for i in 0..<(outer + inner) {
        let core = i >= outer
        let u = (Double(i % outer) + 0.5) / Double(outer)
        let z: Double
        let v: Vec
        let k = (core && flower == .willow ? 3.8 : drag) * rng.between(0.90, 1.10)
        if flower == .ring && !core {
          // Tilted Saturn-ring ellipse framing the core (inspired by stringers.io/motion/?m=midnight-fireworks-celebration)
          let pAng = HermesFireworksView.turn * Double(i) / Double(outer) + rng.between(-0.04, 0.04)
          let rx = cos(pAng) * rng.between(0.96, 1.05)
          let ry = sin(pAng) * 0.36 * rng.between(0.96, 1.05)
          let ct = cos(ringTilt), st = sin(ringTilt)
          z = sin(pAng) * 0.85
          v = Vec(rx * ct - ry * st, rx * st + ry * ct - 0.02) * k
        } else if flower == .mine {
          // Harbor-front upward fan fountain shooting from the promenade waterline
          let spread = -Double.pi * 0.5 + rng.between(-0.34, 0.34)
          let spd = rng.between(0.55, 1.25)
          z = rng.between(-0.5, 0.5)
          v = Vec(cos(spread) * spd, sin(spread) * spd) * k
        } else if flower == .palm && !core {
          // Thick golden palm fronds arching gracefully outward
          let a = rotation + HermesFireworksView.turn * Double(i) / Double(outer) + rng.between(-0.06, 0.06)
          let spd = rng.between(0.86, 1.08)
          z = rng.between(-0.4, 0.4)
          v = Vec(cos(a) * spd, sin(a) * spd - 0.14) * k
        } else {
          z = core ? rng.between(-1, 1) : 1 - 2 * u
          let a = rotation + Double(i) * 2.39996323 + rng.between(-0.072, 0.072)
          let speed = core ? rng.between(0.28, 0.52) : rng.between(0.88, 1.03)
          let radial = sqrt(max(0, 1 - z * z)) * speed
          let lift = flower == .willow && !core ? -0.085 : -0.022
          v = Vec(cos(a) * radial, sin(a) * radial + lift) * k
        }
        let heartDelay = flower == .willow ? 0.48 : (flower == .crown ? 0.24 : 0.16)
        let delay = core ? rng.between(heartDelay, heartDelay + 0.14) : rng.between(0, flower == .mine ? 0.14 : 0.05)
        let terminal = Vec(wind, fall * rng.between(0.86, 1.12))
        let sparkLife = ((core ? min(duration, 2.35) : duration) - delay) * rng.between(core ? 0.52 : 0.72, core ? 0.80 : 1.0)
        let secondary = flower == .crackle && !core && i.isMultiple(of: 3)
        let fuse = rng.between(0.50, 0.85)
        let baseWidth = flower == .palm && !core ? rng.between(2.25, 2.85) : rng.between(1.40, 2.35)
        let grain = Star(
          origin: Vec(0, 0),
          velocity: v,
          terminal: terminal,
          drag: k,
          delay: delay,
          life: secondary ? fuse + 0.09 : sparkLife,
          width: baseWidth * (core ? 0.78 : 1),
          depth: z,
          trail: tail * rng.between(0.75, 1.24) * (core ? 0.56 : 1),
          phase: rng.between(0, HermesFireworksView.turn),
          hue: core ? heart : hue,
          dust: !core && (flower == .willow || flower == .palm || i.isMultiple(of: 4)),
          split: false
        )
        grains.append(grain)
        if secondary {
          let baseAngle = atan2(v.y, v.x)
          let inherited = terminal + (v - terminal) * exp(-k * fuse)
          for j in 0..<3 {
            let angle = baseAngle + Double(j) * HermesFireworksView.turn / 3 + rng.between(-0.28, 0.28)
            let kick = Vec(cos(angle), sin(angle)) * rng.between(0.45, 0.72)
            grains.append(
              Star(
                origin: grain.offset(fuse),
                velocity: inherited + kick,
                terminal: terminal,
                drag: 4.5,
                delay: delay + fuse,
                life: rng.between(0.46, 0.86),
                width: 1.5,
                depth: z,
                trail: 0.11,
                phase: angle,
                hue: heart,
                dust: false,
                split: true
              )
            )
          }
        }
      }
      stars = grains
    }

    static func score() -> [Shell] {
      // Choreographed around the VoiceCallModal center avatar (x=210, y=0.36):
      // zenith Saturn-ring & golden crown directly above avatar + symmetrical left/right wing bursts
      // + subtle flanking waterfront mine fountains (zero bottom countdown digits).
      [
        Shell( 0.35, 210, 0.148, 200,  96, 1.38, .ring,    .champagne, .ice,       11),
        Shell( 1.95,  88, 0.245, 138,  88, 1.44, .peony,   .rose,      .pearl,     27),
        Shell( 3.55, 332, 0.240, 282,  90, 1.46, .peony,   .jade,      .ice,       31),
        Shell( 5.20,  66, 0.785,  66,  92, 0.02, .mine,    .champagne, .amber,     37),
        Shell( 5.38, 354, 0.785, 354,  92, 0.02, .mine,    .champagne, .rose,      39),
        Shell( 5.95, 210, 0.155, 218, 102, 1.48, .palm,    .amber,     .champagne, 44),
        Shell( 7.85,  80, 0.435, 124,  70, 1.40, .crackle, .vermilion, .pearl,     51),
        Shell( 9.45, 340, 0.430, 296,  72, 1.42, .ring,    .blue,      .ice,       64),
        Shell(11.35, 118, 0.185, 158,  92, 1.50, .willow,  .champagne, .amber,     73),
        Shell(13.25, 304, 0.190, 264,  94, 1.48, .crown,   .rose,      .lilac,     82),
      ]
    }
  }

  private struct Cue {
    let shell: Shell
    let age: Double
    let center: Vec
    let radius: Double
    let energy: Double
    let gain: Double

    init?(_ shell: Shell, time: Double, height: Double, gain: Double = 1) {
      let dt = time - shell.beat
      let lead = shell.flight + 0.105
      let t = shell.live ? dt : HermesFireworksView.wrapPhase(dt + lead) - lead
      guard t >= -lead, t < shell.life, gain > 0 else { return nil }
      self.shell = shell
      self.age = t
      self.gain = gain
      let r = min(shell.radius, 0.175 * height)
      if shell.flower == .mine {
        center = Vec(min(392, max(28, shell.target.x)), height * 0.795 - 5)
      } else {
        let margin = r * (shell.flower == .crackle ? 1.15 : 1.06) + 7
        let x = min(420 - margin, max(margin, shell.target.x))
        let upper = min(height * 0.082, 72) + r * 0.72
        let lower = height * 0.785 - r * (shell.live ? 1.95 : 1.55) - 14
        center = Vec(x, max(upper, min(lower, height * shell.target.y)))
      }
      radius = r
      let on = HermesFireworksView.ramp(-0.035, 0.045, t)
      let off = 1 - HermesFireworksView.ramp(0.45, 1, max(0, t) / shell.life)
      let light = 0.47 * exp(-6.0 * max(0, t)) + 0.65 * exp(-1.15 * max(0, t))
      energy = on * off * light * gain * (shell.live ? 0.65 : 1)
    }

    func rocket(_ u: Double, _ ground: Double) -> Vec {
      let k = 0.92
      let d = (1 - exp(-k * u)) / k
      let end = (1 - exp(-k)) / k
      let coast = 0.63 * exp(-k)
      let progress = (d - u * coast) / (end - coast)
      let x = shell.launchX + (center.x - shell.launchX) * d / end
      let bow = shell.bend * 4 * u * (1 - u)
      return Vec(x + bow, ground - 6 + (center.y - ground + 6) * progress)
    }
  }

  nonisolated private static func cgColor(_ rgb: Int, _ opacity: Double = 1) -> CGColor {
    CGColor(
      red: CGFloat((rgb >> 16) & 255) / 255,
      green: CGFloat((rgb >> 8) & 255) / 255,
      blue: CGFloat(rgb & 255) / 255,
      alpha: unit(opacity)
    )
  }

  nonisolated private static func makeGradient(_ stops: [CGColor], _ locations: [CGFloat]) -> CGGradient? {
    CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: stops as CFArray, locations: locations)
  }

  nonisolated private static func makeRadialTexture(_ stops: [CGColor], _ locations: [CGFloat], _ side: Int) -> CGImage? {
    guard let context = CGContext(
      data: nil,
      width: side,
      height: side,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ), let grad = makeGradient(stops, locations) else {
      return nil
    }
    let r = CGFloat(side) * 0.5
    let p = CGPoint(x: r, y: r)
    context.drawRadialGradient(grad, startCenter: p, startRadius: 0, endCenter: p, endRadius: r, options: [])
    return context.makeImage()
  }

  private struct LightTexture {
    let tint: CGColor
    let halo: CGImage?
    let bead: CGImage?
    let head: CGImage?
    let haze: CGImage?

    init(_ rgb: Int) {
      tint = HermesFireworksView.cgColor(rgb)
      halo = HermesFireworksView.makeRadialTexture(
        [tint, HermesFireworksView.cgColor(rgb, 0.68), HermesFireworksView.cgColor(rgb, 0.29), HermesFireworksView.cgColor(rgb, 0.075), HermesFireworksView.cgColor(rgb, 0)],
        [0, 0.14, 0.37, 0.64, 1],
        128
      )
      bead = HermesFireworksView.makeRadialTexture(
        [HermesFireworksView.cgColor(0xfffced), HermesFireworksView.cgColor(0xfff9e6), tint, HermesFireworksView.cgColor(rgb, 0.28), HermesFireworksView.cgColor(rgb, 0.065), HermesFireworksView.cgColor(rgb, 0)],
        [0, 0.085, 0.16, 0.26, 0.54, 1],
        48
      )
      head = HermesFireworksView.makeRadialTexture(
        [HermesFireworksView.cgColor(0xfffced), HermesFireworksView.cgColor(0xfff9e6), tint, HermesFireworksView.cgColor(rgb, 0.35), HermesFireworksView.cgColor(rgb, 0.112), HermesFireworksView.cgColor(rgb, 0.029), HermesFireworksView.cgColor(rgb, 0)],
        [0, 0.046, 0.089, 0.148, 0.273, 0.54, 1],
        80
      )
      haze = HermesFireworksView.makeRadialTexture(
        [HermesFireworksView.cgColor(rgb, 0.87), HermesFireworksView.cgColor(rgb, 0.55), HermesFireworksView.cgColor(rgb, 0.095), HermesFireworksView.cgColor(rgb, 0)],
        [0, 0.19, 0.56, 1],
        48
      )
    }
  }

  private struct CityLayer {
    let buildings: CGImage?
    let edges: CGPath
    let spires: [Double]
    static let bounds = CGRect(x: 0, y: -116, width: 420, height: 116)

    init(_ index: Int) {
      var rng = RNG(seed: UInt64(709 + index))
      var spireXs: [Double] = []
      let body = CGMutablePath()
      let side = CGMutablePath()
      let trim = CGMutablePath()
      let gold = CGMutablePath()
      let blue = CGMutablePath()
      let spacing = [2.8, 3.6, 4.4][index]

      if index == 0 {
        // Distant soft coastal bayfront ridge & misty horizon (serene, uncluttered)
        body.move(to: CGPoint(x: -6, y: 0))
        body.addLine(to: CGPoint(x: -6, y: -22))
        body.addCurve(
          to: CGPoint(x: 155, y: -30),
          control1: CGPoint(x: 45, y: -38),
          control2: CGPoint(x: 105, y: -18)
        )
        body.addCurve(
          to: CGPoint(x: 300, y: -20),
          control1: CGPoint(x: 205, y: -40),
          control2: CGPoint(x: 255, y: -24)
        )
        body.addCurve(
          to: CGPoint(x: 426, y: -26),
          control1: CGPoint(x: 345, y: -16),
          control2: CGPoint(x: 385, y: -34)
        )
        body.addLine(to: CGPoint(x: 426, y: 0))
        body.closeSubpath()
      } else {
        // Clean stepped modern waterfront skyline inspired by stringers.io/motion/?m=midnight-fireworks-celebration
        var x = -6.0
        while x < 422 {
          var w = rng.between(12, 22) * (index == 1 ? 0.96 : 1.08)
          var h = rng.between(0.42, 0.94) * (index == 1 ? 42.0 : 17.0)
          // Twin-peak urban envelope on left & far right, keeping the center avatar horizon & Ferris wheel bay (244..338) open
          if index == 1 && (34.0...58.0).contains(x) { h = 62; w = 20 }
          if index == 1 && (118.0...140.0).contains(x) { h = 54; w = 18 }
          if index == 1 && (362.0...384.0).contains(x) { h = 52; w = 20 }
          if x > 236 && x < 342 {
            h = index == 2 ? rng.between(7.5, 11.5) : rng.between(12.0, 19.0)
          }
          body.addRect(CGRect(x: x, y: -h, width: w, height: h))
          let ledge = w * rng.between(0.20, 0.34)
          side.addRect(CGRect(x: x + w - ledge, y: -h, width: ledge, height: h))
          trim.move(to: CGPoint(x: x, y: -h))
          trim.addLine(to: CGPoint(x: x + w, y: -h))

          // Tapered architectural spires & rooftop crowns on signature mid-ground towers
          if index == 1 && h >= 52 {
            let capW = w * 0.56
            let capH = 4.0
            body.addRect(CGRect(x: x + (w - capW) * 0.5, y: -h - capH, width: capW, height: capH + 0.5))
            let sx = x + w * 0.5
            let spireTop = -h - capH - (h >= 60 ? 14.0 : 10.0)
            body.addRect(CGRect(x: sx - 0.8, y: spireTop, width: 1.6, height: -h - capH - spireTop))
            spireXs.append(sx)
            spireXs.append(spireTop)
          } else if index == 1 && h >= 36 && rng.next() < 0.35 {
            let capW = w * 0.54
            let capH = 3.2
            body.addRect(CGRect(x: x + (w - capW) * 0.5, y: -h - capH, width: capW, height: capH + 0.5))
          }

          // Sparse, refined facade lights strictly inside building bounds
          let cols = max(2, Int((w - 2.4) / spacing))
          let rows = max(1, Int((h - 4.0) / (spacing + 1.4)))
          for row in 0..<rows {
            let band = rng.next() < 0.08
            let wy = -h + 2.2 + Double(row) * (spacing + 1.4)
            if wy > -2.5 { break }
            for col in 0..<cols {
              if rng.next() > (band ? 0.45 : 0.14) { continue }
              let wx = x + 1.4 + (Double(col) + 0.25) * (w - 2.8) / Double(cols)
              let win = CGRect(x: wx, y: wy, width: spacing * 0.34, height: spacing * 0.36)
              if rng.next() < 0.62 { gold.addRect(win) } else { blue.addRect(win) }
            }
          }
          x += w + (index == 2 ? rng.between(-1.0, 0.8) : rng.between(0.4, 2.4))
        }
        // Continuous solid waterfront seawall on foreground layer so pier & wheel sit firmly anchored
        if index == 2 {
          body.addRect(CGRect(x: -6, y: -7.5, width: 432, height: 8.0))
        }
      }

      let img: CGImage?
      if let c = CGContext(
        data: nil,
        width: 1260,
        height: 348,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ) {
        c.scaleBy(x: 3, y: 3)
        c.translateBy(x: 0, y: -Self.bounds.minY)
        c.setAlpha(1)
        c.setFillColor(HermesFireworksView.cgColor([0x2d244e, 0x1b183a, 0x0d0f27][index]))
        c.addPath(body)
        c.fillPath()
        // Clip shading & windows strictly inside building silhouettes (zero floating artifacts)
        c.saveGState()
        c.addPath(body)
        c.clip()
        c.setFillColor(HermesFireworksView.cgColor(0x070923, 0.26))
        c.addPath(side)
        c.fillPath()
        let a = [0.0, 0.42, 0.58][index]
        if a > 0 {
          c.setFillColor(HermesFireworksView.cgColor(0xffd292, a))
          c.addPath(gold)
          c.fillPath()
          c.setFillColor(HermesFireworksView.cgColor(0xb8cdff, a * 0.65))
          c.addPath(blue)
          c.fillPath()
        }
        c.restoreGState()
        img = c.makeImage()
      } else {
        img = nil
      }
      buildings = img
      edges = trim
      spires = spireXs
    }

    func paint(_ c: CGContext, _ exposure: Double, _ time: Double = 0) {
      c.setAlpha(1)
      if let buildings {
        c.draw(buildings, in: Self.bounds)
      }
      c.setLineWidth(0.65)
      c.setStrokeColor(HermesFireworksView.cgColor(0xe6c7ff, 0.13 + 0.17 * exposure))
      c.addPath(edges)
      c.strokePath()
      // Subtle blinking red aviation beacons on tall tower spires
      var idx = 0
      while idx + 1 < spires.count {
        let sx = spires[idx]
        let sy = spires[idx + 1]
        let pulse = pow(0.5 + 0.5 * sin(time * 3.49 + Double(idx)), 3.0)
        c.setFillColor(HermesFireworksView.cgColor(0xff4769, 0.25 + 0.72 * pulse))
        c.fillEllipse(in: CGRect(x: sx - 1.1, y: sy - 1.1, width: 2.2, height: 2.2))
        idx += 2
      }
    }
  }

  private struct NightRenderer {
    let sky: CGGradient?
    let water: CGGradient?
    let lights = Hue.allCases.map { LightTexture($0.rgb) }
    let city = (0..<3).map { CityLayer($0) }
    let stars: [(p: Vec, size: Double, phase: Double)]
    let waves: [(x: Double, depth: Double, width: Double, phase: Double)]
    let pier: [Vec]

    init() {
      sky = HermesFireworksView.makeGradient(
        [
          HermesFireworksView.cgColor(0x030411),
          HermesFireworksView.cgColor(0x07132c),
          HermesFireworksView.cgColor(0x102140),
          HermesFireworksView.cgColor(0x1b2949),
          HermesFireworksView.cgColor(0x2d2948),
        ],
        [0, 0.42, 0.72, 0.90, 1]
      )
      water = HermesFireworksView.makeGradient(
        [
          HermesFireworksView.cgColor(0x162038),
          HermesFireworksView.cgColor(0x0a1024),
          HermesFireworksView.cgColor(0x050713),
          HermesFireworksView.cgColor(0x020309),
        ],
        [0, 0.18, 0.56, 1]
      )
      var rng = RNG(seed: 872)
      stars = (0..<72).map { i in
        let p = Vec(rng.next() * 420, rng.next() * 0.736)
        return (p, i % 18 == 0 ? 1.06 : rng.between(0.32, 0.76), rng.next() * HermesFireworksView.turn)
      }
      waves = (0..<48).map { _ in
        let d = rng.next()
        return (rng.between(-1, 1), d * d, rng.between(1.4, 5.8), rng.next() * HermesFireworksView.turn)
      }
      var lamps: [Vec] = []
      for i in 0..<42 {
        let x = Double(i) * 10.1 + rng.between(-2.2, 2.2)
        if rng.next() > 0.26 { lamps.append(Vec(x, rng.between(0.40, 1))) }
      }
      pier = lamps
    }

    private subscript(_ hue: Hue) -> LightTexture { lights[hue.rawValue] }

    private func stamp(_ c: CGContext, _ image: CGImage?, _ p: Vec, _ rx: Double, _ ry: Double, _ alpha: Double) {
      guard let image, alpha > 0.003, rx > 0, ry > 0 else { return }
      c.setAlpha(HermesFireworksView.unit(alpha))
      c.draw(image, in: CGRect(x: p.x - rx, y: p.y - ry, width: 2 * rx, height: 2 * ry))
    }

    private func dot(_ c: CGContext, _ p: Vec, _ r: Double, _ opacity: Double) {
      c.setAlpha(HermesFireworksView.unit(opacity))
      c.fillEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
    }

    private func ribbon(_ c: CGContext, _ start: Vec, _ middle: Vec, _ tip: Vec, _ width: Double, _ alpha: Double) {
      let v = tip - start
      let len = v.length
      guard len > 0.55, alpha > 0.008 else { return }
      let n = Vec(-v.y, v.x) * (width * 0.5 / len)
      let control = middle * 2 - (start + tip) * 0.5
      c.beginPath()
      c.move(to: start.point)
      c.addQuadCurve(to: (tip + n).point, control: (control + n * 0.64).point)
      c.addLine(to: (tip - n).point)
      c.addQuadCurve(to: start.point, control: (control - n * 0.64).point)
      c.closePath()
      c.setAlpha(HermesFireworksView.unit(alpha))
      c.fillPath()
    }

    private func glint(_ c: CGContext, _ p: Vec, _ light: LightTexture, _ r: Double, _ intensity: Double) {
      stamp(c, light.halo, p, r, r * 0.048, intensity)
      stamp(c, light.halo, p, r * 0.05, r * 0.66, intensity * 0.86)
    }

    private func drawBackdrop(_ c: CGContext, _ angle: Double, _ h: Double, _ g: Double, _ audioBoost: Double) {
      if let sky {
        c.drawLinearGradient(sky, start: .zero, end: Vec(0, g).point, options: [.drawsAfterEndLocation])
      }
      c.setBlendMode(.plusLighter)
      stamp(c, self[.lilac].halo, Vec(210, g - 54), 300, 210, 0.085 + audioBoost * 0.06)
      stamp(c, self[.amber].halo, Vec(102, g), 160, 62, 0.11 + audioBoost * 0.05)
      c.setFillColor(HermesFireworksView.cgColor(0xdde3ff))
      for (i, star) in stars.enumerated() {
        let p = Vec(star.p.x, star.p.y * h)
        let b = 0.45 + 0.25 * sin(star.phase + Double(1 + i % 3) * angle)
        dot(c, p, star.size, b)
        if star.size > 1 {
          stamp(c, self[.blue].halo, p, 6, 6, b * 0.39)
          glint(c, p, self[.pearl], 6.5, b * 0.75)
        }
      }
    }

    private func drawWheel(_ c: CGContext, _ angle: Double, _ exposure: Double) {
      c.saveGState()
      // Slender indigo-lit Ferris wheel anchored cleanly behind the waterfront seawall (y=0) on the right bay
      c.translateBy(x: 292, y: -44)
      let outerR = 39.0
      let innerR = 34.5

      c.setBlendMode(.normal)
      c.setAlpha(1)
      c.setStrokeColor(HermesFireworksView.cgColor(0x52487d, 0.86))
      c.setLineWidth(1.6)
      c.move(to: CGPoint(x: -20, y: 44))
      c.addLine(to: .zero)
      c.addLine(to: CGPoint(x: 20, y: 44))
      c.move(to: CGPoint(x: -11, y: 24))
      c.addLine(to: CGPoint(x: 11, y: 24))
      c.strokePath()

      c.setStrokeColor(HermesFireworksView.cgColor(0xa694d8, 0.72))
      c.setLineWidth(0.95)
      c.strokeEllipse(in: CGRect(x: -outerR, y: -outerR, width: outerR * 2, height: outerR * 2))
      c.setStrokeColor(HermesFireworksView.cgColor(0x8878ba, 0.56))
      c.setLineWidth(0.65)
      c.strokeEllipse(in: CGRect(x: -innerR, y: -innerR, width: innerR * 2, height: innerR * 2))

      let count = 16
      c.setStrokeColor(HermesFireworksView.cgColor(0x9888c8, 0.44))
      c.setLineWidth(0.55)
      for i in 0..<count {
        let a = angle + HermesFireworksView.turn * Double(i) / Double(count)
        let p = Vec(cos(a), sin(a)) * outerR
        c.move(to: .zero)
        c.addLine(to: p.point)
      }
      c.strokePath()

      c.setBlendMode(.plusLighter)
      for i in 0..<count {
        let a = angle + HermesFireworksView.turn * Double(i) / Double(count)
        let p = Vec(cos(a), sin(a)) * outerR
        let b = 0.66 + 0.20 * cos(3.0 * a - angle) + exposure * 0.14
        stamp(c, self[.champagne].halo, p, 4.2, 4.2, b * 0.52)
        c.setFillColor(HermesFireworksView.cgColor(0xffe0a3))
        dot(c, p, 1.30, b)
      }
      c.setFillColor(HermesFireworksView.cgColor(0xffe6b3))
      dot(c, Vec(0, 0), 2.2, 0.94)
      stamp(c, self[.champagne].halo, Vec(0, 0), 8, 8, 0.52)
      c.restoreGState()
    }

    private func drawHarbour(_ c: CGContext, _ cues: [Cue], _ wheelAngle: Double, _ waterAngle: Double, _ time: Double, _ h: Double, _ g: Double, _ audioBoost: Double) {
      c.saveGState()
      c.translateBy(x: 0, y: g)
      c.setBlendMode(.normal)
      let exposure = HermesFireworksView.unit(cues.reduce(0.0) { $0 + $1.energy } + audioBoost * 0.25)
      city[0].paint(c, exposure, time)
      city[1].paint(c, exposure, time)
      c.setBlendMode(.plusLighter)
      for cue in cues where cue.energy > 0.015 {
        let light = self[cue.shell.hue]
        let intensity = cue.energy * (0.19 + cue.center.y / h * 0.30)
        stamp(c, light.halo, Vec(cue.center.x, -42), cue.radius * 1.8, 143, intensity)
      }
      c.setBlendMode(.normal)
      // Anchor the Ferris wheel cleanly behind the low waterfront seawall (city[2])
      drawWheel(c, wheelAngle, exposure)
      city[2].paint(c, exposure, time)
      if let water {
        c.drawLinearGradient(water, start: .zero, end: Vec(0, h - g).point, options: [.drawsAfterEndLocation])
      }
      c.setBlendMode(.plusLighter)
      c.setFillColor(HermesFireworksView.cgColor(0xffd7a5))
      for (i, lamp) in pier.enumerated() {
        dot(c, Vec(lamp.x, -2.2), lamp.y, 0.86)
        stamp(c, self[.amber].halo, Vec(lamp.x, -2), 6, 4, lamp.y * 0.42)
        for j in 0..<3 {
          let k = Double(j)
          let wave = sin(Double(i) * 9.7 + k * 6.8 + waterAngle * 1.4)
          let length = (1.15 + 0.38 * k) * (1.45 + wave)
          let x = lamp.x + wave * (1 + k) - length / 2
          c.setAlpha((0.32 - 0.08 * k) * lamp.y)
          c.fill(CGRect(x: x, y: 1.2 + k * k * 1.65, width: length, height: 0.9))
        }
      }
      c.clip(to: CGRect(x: 0, y: 0, width: 420, height: max(1, h - g)))
      // Subtle golden Ferris wheel reflection shimmering on the right bay water
      stamp(c, self[.champagne].halo, Vec(292, 6), 44, 34, 0.16 + exposure * 0.08)
      c.setFillColor(self[.champagne].tint)
      for j in 0..<6 {
        let k = Double(j)
        let sway = sin(k * 2.1 + waterAngle * 1.5)
        let w = (28.0 - k * 2.4) * (0.85 + 0.15 * sway)
        c.setAlpha((0.20 - k * 0.025) * (0.8 + 0.2 * sway))
        c.fill(CGRect(x: 292 - w * 0.5 + sway * 3.0, y: 4.0 + k * 7.5, width: w, height: 1.0))
      }
      for cue in cues where cue.energy > 0.03 {
        let light = self[cue.shell.hue]
        let strength = cue.energy
        let r = cue.radius
        let x = cue.center.x
        stamp(c, light.halo, Vec(x, 0), r * 1.35, 120, 0.32 * strength)
        stamp(c, light.halo, Vec(x, 0), r * 0.38, 72, 0.22 * strength)
        c.setFillColor(light.tint)
        for wave in waves {
          let d = wave.depth
          let sway = sin(wave.phase + waterAngle * 1.8 + d * 9)
          let b = strength * (1 - d) * (1 - abs(wave.x)) * (0.55 + 0.27 * sway)
          if b < 0.02 { continue }
          let xx = x + wave.x * r * (0.42 + 0.46 * d) + 3.5 * sway
          let yy = d * (h - g) * 0.41
          c.setAlpha(b)
          c.fill(CGRect(x: xx, y: yy, width: wave.width * (1.2 + d + 0.45 * sway), height: 0.65 + 0.55 * d))
        }
      }
      c.restoreGState()
    }

    private func drawLift(_ c: CGContext, _ cue: Cue, _ ground: Double) {
      let s = cue.shell
      if s.flower == .mine { return }
      let elapsed = cue.age + s.flight
      guard cue.age < 0.49 else { return }
      let gold = self[.champagne], white = self[.pearl], hot = self[.amber]
      let foot = Vec(s.launchX, ground - 6)
      let gain = cue.gain
      if elapsed < 0.23 {
        let recoil = HermesFireworksView.springStep(elapsed + 0.105, 17, 32)
        let pressure = recoil * (1 - HermesFireworksView.ramp(0, 0.23, elapsed))
        stamp(c, hot.halo, foot, 31 * recoil, 14, pressure * 0.66 * gain)
        stamp(c, gold.halo, foot, 13, 6, pressure * gain)
        glint(c, foot, white, 19, pressure * gain)
      }
      if s.live && elapsed < 0.34 {
        let press = HermesFireworksView.springStep(elapsed + 0.105, 14, 25)
        let value = press * (1 - HermesFireworksView.ramp(0.024, 0.34, elapsed)) * gain
        stamp(c, self[s.hue].halo, cue.center, 19 * press, 19 * press, 0.54 * value)
        stamp(c, white.bead, cue.center, 6, 6, value)
        glint(c, cue.center, white, 14 * press, value)
      }
      guard elapsed > 0 else { return }

      let u = HermesFireworksView.unit(elapsed / s.flight)
      let tip = cue.rocket(u, ground)
      let past = cue.rocket(max(0, u - 0.008), ground)
      let velocity = (tip - past) * (1 / (s.flight * 0.008))
      let speed = HermesFireworksView.unit(velocity.length / 1140)
      if cue.age < 0.32 {
        let after = max(0, cue.age)
        let f = min(u, (0.46 - after) / s.flight)
        let tailGain = gain * (1 - HermesFireworksView.ramp(0, 0.32, after))
        let tail = cue.rocket(u - f, ground)
        let mid = cue.rocket(u - f * 0.5, ground)
        c.setFillColor(hot.tint)
        ribbon(c, tail, mid, tip, 3.4, 0.44 * tailGain)
        c.setFillColor(gold.tint)
        ribbon(c, mid, cue.rocket(u - f * 0.25, ground), tip, 1.64, 0.94 * tailGain)
        c.setFillColor(white.tint)
        ribbon(c, cue.rocket(u - f * 0.19, ground), cue.rocket(u - f * 0.095, ground), tip, 1.03, tailGain)
      }

      let n = s.live ? 18 : 28
      for i in 1..<n {
        let sample = Double(i) / Double(n)
        let t = elapsed - sample * s.flight
        if t < 0 || t >= 0.58 { continue }
        let seed = Double(i) * 24.2 + s.bend
        let p = cue.rocket(sample, ground) + Vec(24 * t * sin(seed * 4.62), t * (32 + 64 * t + 20 * cos(seed)))
        let a = (1 - t / 0.58) * gain * (0.68 + 0.28 * cos(seed * 2.85))
        stamp(c, i % 3 == 0 ? hot.bead : gold.bead, p, 4.4, 5.4, a)
      }
      guard cue.age < 0.055 else { return }
      let fuse = HermesFireworksView.ramp(-0.105, 0, cue.age)
      let intensity = gain * HermesFireworksView.ramp(0, 0.025, elapsed) * (1 - HermesFireworksView.ramp(-0.01, 0.055, cue.age))
      stamp(c, gold.halo, tip, 14 + fuse * 9, 17 + fuse * 6, intensity * (0.56 + 0.42 * fuse))
      c.saveGState()
      c.translateBy(x: tip.x, y: tip.y)
      c.rotate(by: atan2(velocity.y, velocity.x))
      let stretch = 1 + 1.24 * speed
      let size = 10.5 + 2.5 * fuse
      stamp(c, white.bead, Vec(0, 0), size * stretch, size / sqrt(stretch), intensity)
      c.restoreGState()
      glint(c, tip, white, 8 + 16 * fuse, intensity * (0.55 + fuse * 0.42))
    }

    private func drawBreakLight(_ c: CGContext, _ cue: Cue) {
      let t = cue.age, p = cue.center, r = cue.radius
      let light = self[cue.shell.hue]
      let b = cue.energy
      stamp(c, light.halo, p, r * 1.84, r * 1.84, b * 0.30)
      let opening = 1 - exp(-3.7 * max(0, t))
      let spread = r * (0.28 + opening)
      stamp(c, light.halo, p, spread, spread, b * 0.32 * opening)
      if t < 0.42 {
        let onset = HermesFireworksView.ramp(-0.028, 0.03, t)
        let flare = onset * exp(-13 * max(0, t - 0.03)) * cue.gain
        let size = 9 + r * 0.66 * (1 - exp(-7 * max(0, t)))
        stamp(c, light.halo, p, size * 1.8, size * 1.8, flare * 0.83)
        stamp(c, self[.pearl].halo, p, size * 0.66, size * 0.66, flare * 0.74)
        glint(c, p, self[.pearl], 0.39 * r, flare * 0.72)
      }
    }

    private func drawBloom(_ c: CGContext, _ cue: Cue) {
      let s = cue.shell
      let r = cue.radius, center = cue.center
      let willow = s.flower == .willow
      let brightness = cue.gain * (s.live ? 0.92 : 1.0)
      let separation = HermesFireworksView.ramp(0.055, 0.29, cue.age)
      for star in s.stars {
        let t = cue.age - star.delay
        if t <= 0 || t >= star.life { continue }
        let u = t / star.life
        let shimmer = 0.5 + 0.5 * sin(t * 10.5 + star.phase)
        let sparkle = 1 - HermesFireworksView.ramp(0.37, 0.90, u) * 0.58 * shimmer
        let fade = (1 - HermesFireworksView.ramp(0.30, 1, u)) * sparkle
        let start = HermesFireworksView.ramp(0, star.split ? 0.04 : 0.11, t)
        let exposure = star.split ? 1.0 : 0.56 + 0.44 * separation
        let alpha = brightness * fade * start * exposure * (0.93 + star.depth * 0.15)
        if alpha < 0.02 { continue }
        let tip = center + star.offset(t) * r
        let focus = HermesFireworksView.ramp(-0.91, -0.46, star.depth)
        let light = self[star.hue]
        let size = star.width * (1.05 + 0.15 * star.depth - 0.24 * u)
        let span = min(t * 0.91, star.trail * (willow ? 1.0 : 1.14 - 0.42 * u))
        let mid = center + star.offset(t - 0.5 * span) * r
        let tail = center + star.offset(t - span) * r
        let length = (tip - tail).length
        let strength = alpha * (0.5 + 0.5 * focus)
        let thin = min(1, length / 5)
        let cooling = willow ? HermesFireworksView.ramp(0.32, 0.74, u) : 0
        let width = size * (1.22 - 0.26 * focus)
        c.setFillColor(light.tint)
        ribbon(c, tail, mid, tip, width, strength * 0.84 * thin * (1 - cooling))
        if cooling > 0 {
          c.setFillColor(self[.amber].tint)
          ribbon(c, tail, mid, tip, width, strength * 0.84 * thin * cooling)
        }
        if length > 6 && focus > 0.38 {
          let close = center + star.offset(t - 0.25 * span) * r
          c.setFillColor(self[.pearl].tint)
          let line = strength * (willow ? 0.58 : 0.46) * HermesFireworksView.ramp(6, 14, length)
          ribbon(c, mid, close, tip, size * 0.44, line)
        }
        if star.dust && length > 5 {
          let dt = willow ? 0.145 : 0.115
          var lag = t - floor(t / dt) * dt
          c.setFillColor(willow ? self[.champagne].tint : light.tint)
          while lag < span {
            let d = lag / span
            let loc = center + star.offset(t - lag) * r
            let jitter = sin((t - lag) * 42 + star.phase)
            let p = loc + Vec(jitter * d * 1.5, lag * lag * 20)
            let b = strength * (1 - d * d) * (0.56 + jitter * 0.30) * HermesFireworksView.ramp(5, 10, length)
            if b > 0.055 {
              c.setAlpha(HermesFireworksView.unit(b))
              c.fill(CGRect(x: p.x - 0.65, y: p.y - 0.75, width: 1.3, height: 1.5))
            }
            lag += dt
          }
        }
        let radius = size * (5.1 + 1.85 * separation + 2.62 * (1 - focus))
        if focus < 0.95 && separation > 0 {
          stamp(c, light.haze, tip, radius * 0.71, radius * 0.71, alpha * (1 - focus) * 0.56 * separation)
        }
        stamp(c, light.head, tip, radius, radius, alpha * (0.32 + 0.68 * focus))
        if star.dust && star.depth > 0 && shimmer > 0.76 && separation > 0 {
          let b = HermesFireworksView.ramp(0.76, 1, shimmer) * strength * separation
          glint(c, tip, self[.pearl], size * 5.4, b * 0.95)
        }
      }
    }

    func draw(_ c: CGContext, size: CGSize, time: Double, cues: [Cue], audioBoost: Double) {
      let scale = Double(size.width) / 420
      guard scale > 0 else { return }
      let h = Double(size.height) / scale
      let ground = h * 0.795
      let starAngle = time * HermesFireworksView.turn / 14.0
      // Smooth, clearly visible Ferris wheel rotation (1 full turn every 26s)
      let wheelAngle = time * HermesFireworksView.turn / 26.0
      let waterAngle = time * HermesFireworksView.turn / 10.5
      c.saveGState()
      c.scaleBy(x: scale, y: scale)
      c.interpolationQuality = .low
      drawBackdrop(c, starAngle, h, ground, audioBoost)
      for cue in cues where cue.energy > 0.005 { drawBreakLight(c, cue) }
      drawHarbour(c, cues, wheelAngle, waterAngle, time, h, ground, audioBoost)
      c.clip(to: CGRect(x: 0, y: 0, width: 420, height: ground))
      for cue in cues { drawLift(c, cue, ground) }
      for cue in cues where cue.age > 0 { drawBloom(c, cue) }
      c.restoreGState()
    }
  }

  private lazy var night = NightRenderer()
  private let baseScore = Shell.score()
  private var animTime: Double = 0.0
  private var lastFrameTimestamp: CFTimeInterval = 0
  private var liveShells: [Shell] = []
  private var rng = RNG(seed: 5320)
  private var serial: UInt64 = 500
  private var lastVoiceBurstAt = -4.0
  private var lastSalvoAt = -5.0

  private final class DisplayLinkProxy: NSObject {
    weak var target: HermesFireworksView?
    init(target: HermesFireworksView) {
      self.target = target
    }
    @objc func tick(_ link: CADisplayLink) {
      MainActor.assumeIsolated {
        target?.handleFrame(link)
      }
    }
  }

  private var displayLink: CADisplayLink?
  private var activeRendering = false
  private var appInBackground = false
  private nonisolated(unsafe) var lifecycleObservers: [NSObjectProtocol] = []
  private var targetAudioLevel: Double = 0.0
  private var smoothedAudioLevel: Double = 0.0
  private var isSpeakingPhase = false

  public override init(frame: CGRect) {
    super.init(frame: frame)
    configureSurface()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    configureSurface()
  }

  private func configureSurface() {
    isOpaque = true
    backgroundColor = UIColor(red: 0.012, green: 0.020, blue: 0.078, alpha: 1.0)
    isUserInteractionEnabled = false
    contentMode = .redraw
    contentScaleFactor = 2.0
    appInBackground = UIApplication.shared.applicationState == .background
    let nc = NotificationCenter.default
    let resign = nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = true
        self?.updateDisplayLink()
      }
    }
    let bg = nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = true
        self?.invalidateDisplayLink()
      }
    }
    let fg = nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = false
        self?.updateDisplayLink()
      }
    }
    let active = nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.appInBackground = false
        self?.updateDisplayLink()
      }
    }
    lifecycleObservers = [resign, bg, fg, active]
  }

  deinit {
    for obs in lifecycleObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    lifecycleObservers.removeAll()
    displayLink?.invalidate()
  }

  private func invalidateDisplayLink() {
    displayLink?.invalidate()
    displayLink = nil
    lastFrameTimestamp = 0
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if let screenScale = window?.screen.scale {
      contentScaleFactor = min(screenScale, 2.0)
    }
    updateDisplayLink()
  }

  public func setActive(_ active: Bool) {
    activeRendering = active
    updateDisplayLink()
  }

  public func setAudioLevel(_ level: Double) {
    targetAudioLevel = Self.unit(level)
  }

  public func setPhase(_ phase: String) {
    isSpeakingPhase = phase.lowercased() == "speaking"
  }

  public func triggerSalvo() {
    let t = animTime
    pruneLive(t)
    guard t - lastSalvoAt > 2.2, liveShells.count <= 3 else { return }
    lastSalvoAt = t
    let fan: [(Double, Double, Hue, Flower)] = [
      (82,  0.32, .rose,      .peony),
      (338, 0.32, .jade,      .peony),
      (210, 0.15, .champagne, .ring),
      (132, 0.19, .ice,       .palm),
    ]
    for (i, entry) in fan.enumerated() {
      let flight = 1.22 + 0.10 * Double(i)
      let beat = t + 0.12 + 0.22 * Double(i) + flight
      let x = entry.0
      liveShells.append(
        Shell(
          beat,
          x,
          entry.1,
          210 + (x - 210) * 0.25,
          i == 2 ? 98 : 84,
          flight,
          entry.3,
          entry.2,
          .champagne,
          serial,
          live: true
        )
      )
      serial &+= 1
    }
  }

  private func pruneLive(_ now: Double) {
    liveShells.removeAll { now > $0.beat + $0.life }
  }

  private func maybeLaunchVoiceReactiveBurst(_ now: Double) {
    guard smoothedAudioLevel > 0.42 || (isSpeakingPhase && smoothedAudioLevel > 0.20) else { return }
    guard now - lastVoiceBurstAt > 3.6, liveShells.count < 3 else { return }
    lastVoiceBurstAt = now
    // Strictly frame left wing, right wing, or zenith crown around the center VoiceCallModal avatar
    let zone = Int(serial % 3)
    let x = zone == 0 ? rng.between(74, 118) : (zone == 1 ? rng.between(302, 346) : rng.between(178, 242))
    let y = zone == 2 ? rng.between(0.135, 0.185) : rng.between(0.22, 0.37)
    let flight = rng.between(1.22, 1.46)
    let hues: [Hue] = [.champagne, .jade, .rose, .ice, .blue, .vermilion]
    let hue = hues[Int(serial % UInt64(hues.count))]
    let flower: Flower = zone == 2 ? .ring : (serial % 3 == 0 ? .palm : .peony)
    liveShells.append(
      Shell(
        now + 0.12 + flight,
        x,
        y,
        210 + (x - 210) * 0.42,
        rng.between(76, 94),
        flight,
        flower,
        hue,
        .pearl,
        serial,
        live: true
      )
    )
    serial &+= 1
  }

  private func updateDisplayLink() {
    let isBg = appInBackground || UIApplication.shared.applicationState == .background
    let shouldRun = !isBg && activeRendering && window != nil && !isHidden && alpha > 0.01
    if shouldRun {
      if displayLink == nil {
        let proxy = DisplayLinkProxy(target: self)
        let link = CADisplayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick(_:)))
        if #available(iOS 15.0, *) {
          link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        } else {
          link.preferredFramesPerSecond = 60
        }
        link.add(to: .main, forMode: .common)
        displayLink = link
      }
      lastFrameTimestamp = 0
      displayLink?.isPaused = false
    } else if window == nil || isBg || !activeRendering {
      invalidateDisplayLink()
    } else {
      lastFrameTimestamp = 0
      displayLink?.isPaused = true
    }
  }

  private func handleFrame(_ link: CADisplayLink) {
    guard !appInBackground, UIApplication.shared.applicationState != .background else {
      invalidateDisplayLink()
      return
    }
    let ts = link.timestamp
    if lastFrameTimestamp > 0 {
      let rawDt = ts - lastFrameTimestamp
      // Gentle ~22% livelier pacing for crisp fireworks & smooth Ferris wheel motion
      animTime += min(max(rawDt, 0.0), 1.0 / 24.0) * 1.22
    }
    lastFrameTimestamp = ts
    smoothedAudioLevel += (targetAudioLevel - smoothedAudioLevel) * 0.12
    pruneLive(animTime)
    maybeLaunchVoiceReactiveBurst(animTime)
    setNeedsDisplay()
  }

  public override func draw(_ rect: CGRect) {
    guard !appInBackground,
          UIApplication.shared.applicationState != .background,
          let ctx = UIGraphicsGetCurrentContext(),
          bounds.width > 1,
          bounds.height > 1 else { return }
    let now = animTime
    let stageHeight = 420.0 * Double(bounds.height / bounds.width)
    var cues = baseScore.compactMap { Cue($0, time: now, height: stageHeight) }
    for shell in liveShells {
      if let cue = Cue(shell, time: now, height: stageHeight, gain: 1.0) {
        cues.append(cue)
      }
    }
    night.draw(ctx, size: bounds.size, time: now, cues: cues, audioBoost: smoothedAudioLevel)
  }
}
