import { memo, useEffect, useId, useRef, useState } from 'react';
import { useSafeIsFocused } from '../nav';
import { themedStyles } from '../theme';
import { Animated, Easing, Platform, Text, View } from 'react-native';
import { useAvatarMotion } from './AvatarMotion';
import Svg, { Circle, Defs, G, LinearGradient, Mask, Path, Rect, Stop } from 'react-native-svg';
import {
  BLOUB_FRAMES,
  BLOUB_SHAPES,
  type BloubShape,
  type BloubVariant,
} from '../bloubFrames';
import { box } from '../theme';
import type { BotFrame, Look } from '../vendor/bloub/engine';
import type { ArcRender, ArcSeed } from '../vendor/bloub/decor';

/**
 * The face a bot wears. The geometry is the app's own, vendored from
 * jeremy-prt/bloub (MIT) and shared with the desktop window and the mockup:
 * nothing here redraws a Bloub by hand.
 */
export const EYE_PAPER = '#f6f3e9';

export function botShape(shape?: string): BloubShape {
  const wanted = String(shape ?? '').trim() as BloubShape;
  return BLOUB_SHAPES.includes(wanted) ? wanted : 'cercle';
}

type Expr = import('../vendor/bloub/expressions').BotExpression;

type Kit = {
  BotEngine: typeof import('../vendor/bloub/engine').BotEngine;
  arcRender: typeof import('../vendor/bloub/decor').arcRender;
  /** Three of the engine's orbit rings, slowed to a calm working pace. */
  runRings: ArcSeed[];
  scale: number;
  radii: (shape: BloubShape) => number[] | null;
  /** The resting face: short slanted capsules, close to Grok's eyes. */
  neutral: Expr;
  /** Alert, focused eyes when waking up or scanning. */
  attentive: Expr;
  /** A soft happy squint, held for a moment now and then. */
  squint: Expr;
  /** Joyful curved smiling eyes for laughter and reply completion. */
  laugh: Expr;
  /** Asymmetric curious head-tilt expressions (left and right). */
  curious: [Expr, Expr];
  /** Surprised / delighted wide eyes tuned for small avatars. */
  wide: Expr;
  /** Thoughtful asymmetric squint while reasoning. */
  ponder: Expr;
  /** Warm confident upturned smile. */
  proud: Expr;
  /** Cozy half-lidded drowsy eyes. */
  sleepy: Expr;
  /** Bashful close-set gentle eyes. */
  shy: Expr;
  /** One eye closed to a short line, the other open. */
  wink: [Expr, Expr];
};

let kit: Kit | null | undefined;

/**
 * The engine precomputes its eye tables when first evaluated. Loading it on the
 * first moving face keeps that work out of app start-up; a missing engine
 * leaves the still frames in place.
 */
function loadKit(): Kit | null {
  if (kit !== undefined) return kit;
  try {
    const engine = require('../vendor/bloub/engine') as typeof import('../vendor/bloub/engine');
    const decor = require('../vendor/bloub/decor') as typeof import('../vendor/bloub/decor');
    const repere = require('../vendor/bloub/repere') as typeof import('../vendor/bloub/repere');
    const skins = require('../vendor/bloub/skins') as typeof import('../vendor/bloub/skins');
    const expressions = require('../vendor/bloub/expressions') as typeof import('../vendor/bloub/expressions');
    const neutre = expressions.EXPRESSION_BY_ID.get('neutre');
    const heureux = expressions.EXPRESSION_BY_ID.get('heureux');
    if (!neutre || !heureux) throw new Error('bloub expressions missing');
    const pickExpr = (id: string) => expressions.EXPRESSION_BY_ID.get(id) ?? neutre;
    // The vendored 0.186 x 0.412 capsule reads as a long slash on a small
    // avatar. These eyes are about 1.5 : 1, slanted by the head roll. Every
    // custom face keeps the id 'neutre': the engine's eye-fit table is keyed
    // by expression id.
    const neutral: Expr = {
      ...neutre,
      id: 'neutre',
      gaze: { yaw: 24, pitch: 18, roll: -10 },
      eyes: [
        { ...neutre.eyes[0], w: 0.2, h: 0.31 },
        { ...neutre.eyes[1], w: 0.2, h: 0.31 },
      ],
    };
    const tuned = (source: Expr, weight: number, roll: number): Expr => {
      const mixed = expressions.blendExpression(neutral, source, weight);
      return {
        ...mixed,
        id: 'neutre',
        gaze: { ...neutral.gaze, roll },
      };
    };
    const attentive = tuned(pickExpr('attentif'), 0.48, -6);
    const squint = tuned(heureux, 0.56, -2);
    const laugh = tuned(pickExpr('hilare'), 0.72, 0);
    const curiousLeft = tuned(pickExpr('curieux'), 0.72, -18);
    const curiousRight: Expr = {
      ...curiousLeft,
      gaze: { ...neutral.gaze, roll: 10 },
      eyes: [
        { ...curiousLeft.eyes[1], tilt: -(curiousLeft.eyes[1].tilt ?? 0) },
        { ...curiousLeft.eyes[0], tilt: -(curiousLeft.eyes[0].tilt ?? 0) },
      ],
    };
    const wide = tuned(pickExpr('surpris'), 0.48, -4);
    const ponder = tuned(pickExpr('confus'), 0.68, 7);
    const proud = tuned(pickExpr('fier'), 0.6, -3);
    const sleepy = tuned(pickExpr('somnolent'), 0.75, -5);
    const shy = tuned(pickExpr('timide'), 0.65, -13);
    const winkOf = (side: 0 | 1): Expr => ({
      ...neutral,
      gaze: { ...neutral.gaze, roll: side === 0 ? -13 : -6 },
      eyes: neutral.eyes.map((eye, index) => (
        index === side
          ? { ...eye, w: 0.34, h: 0.09, tilt: side === 0 ? 10 : -10 }
          : { ...eye, h: 0.33 }
      )) as Expr['eyes'],
    });
    kit = {
      BotEngine: engine.BotEngine,
      arcRender: decor.arcRender,
      // The vendored rings turn about 3.3 times a second, which reads as a
      // flash on a small avatar. At a sixth of that a ring takes about two
      // seconds per turn.
      runRings: decor.RINGS.slice(0, 3).map((ring) => ({ ...ring, speed: ring.speed * RUN_RING_PACE })),
      scale: repere.RAYON,
      radii: (shape) => skins.SHAPE_BY_ID.get(shape)?.radii ?? null,
      neutral,
      attentive,
      squint,
      laugh,
      curious: [curiousLeft, curiousRight],
      wide,
      ponder,
      proud,
      sleepy,
      shy,
      wink: [winkOf(0), winkOf(1)],
    };
  } catch {
    kit = null;
  }
  return kit ?? null;
}

/**
 * One display-synced clock for every face on screen, capped near 30 fps and
 * running only while a face is mounted.
 */
const MIN_FRAME_MS = 32;
const listeners = new Set<(now: number) => void>();
const hasRaf = typeof requestAnimationFrame === 'function';
let pending: { cancel: () => void } | null = null;
let lastTick = 0;
const clock = () => Date.now() / 1000;

function tick() {
  pending = null;
  if (!listeners.size) return;
  const ms = Date.now();
  const minMs = listeners.size > 3 ? 60 : MIN_FRAME_MS;
  if (ms - lastTick >= minMs) {
    lastTick = ms;
    const now = ms / 1000;
    listeners.forEach((fn) => fn(now));
  }
  schedule();
}

function schedule() {
  if (pending || !listeners.size) return;
  if (hasRaf) {
    const id = requestAnimationFrame(tick);
    pending = { cancel: () => cancelAnimationFrame(id) };
  } else {
    const id = setTimeout(tick, 33);
    pending = { cancel: () => clearTimeout(id) };
  }
}

function onFrame(listener: (now: number) => void) {
  listeners.add(listener);
  schedule();
  return () => {
    listeners.delete(listener);
    if (!listeners.size && pending) {
      pending.cancel();
      pending = null;
    }
  };
}

function seedOf(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** A small seeded generator, so every face moves differently but repeatably. */
function randomFrom(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** The engine's blink table ends at 900 s; faces rewind well before it. */
const REWIND_AT = 840;
/** Half the engine's own canvas: rings reach about 1.45 R from the centre. */
const HALF_VIEW = 158;
/** Seconds a glance takes; the engine eases it out (quintic), so >=1.3 s stays silky. */
const LOOK_SECONDS = 1.35;
/** Fraction of the engine's ring speed used while the agent works. */
const RUN_RING_PACE = 0.16;
/** Seconds the working rings take to fade in or out. */
const RING_FADE = 0.4;
/**
 * Smallest avatar, in points, that draws the working rings: the conversation
 * list (42) shows them, the chat header (33) and the typing row stay plain.
 */
const RING_MIN_PX = 40;

const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

type Gaze = { yaw: number; pitch: number };
type ActKind =
  | 'wink'
  | 'doubleWink'
  | 'squint'
  | 'laugh'
  | 'bounce'
  | 'wiggle'
  | 'curious'
  | 'peek'
  | 'nod'
  | 'surprised'
  | 'sleepy'
  | 'shy'
  | 'ponder'
  | 'scan'
  | 'aha'
  | 'celebrate'
  | 'spin360'
  | 'dizzy'
  | 'tour'
  | 'tourReverse';
type Act = { kind: ActKind; at: number; until: number; side: 0 | 1; stage: number };
const ACT_SECONDS: Record<ActKind, number> = {
  wink: 0.78,
  doubleWink: 1.45,
  squint: 1.35,
  laugh: 1.5,
  bounce: 1.55,
  wiggle: 2.2,
  curious: 2.1,
  peek: 2.6,
  nod: 1.75,
  surprised: 1.35,
  sleepy: 2.3,
  shy: 2.0,
  ponder: 2.4,
  scan: 2.4,
  aha: 1.35,
  celebrate: 1.45,
  spin360: 1.45,
  dizzy: 2.6,
  tour: 1.85,
  tourReverse: 1.85,
};
const IDLE_ACTS: readonly ActKind[] = [
  'spin360',
  'spin360',
  'tour',
  'tourReverse',
  'bounce',
  'wiggle',
  'dizzy',
  'wink',
  'doubleWink',
  'squint',
  'laugh',
  'curious',
  'peek',
  'nod',
  'surprised',
  'shy',
  'sleepy',
];
const ACTIVE_ACTS: readonly ActKind[] = ['ponder', 'scan', 'curious', 'aha', 'wink'];
const REACTION_ACTS: readonly ActKind[] = [
  'spin360',
  'bounce',
  'tour',
  'doubleWink',
  'wiggle',
  'laugh',
  'tourReverse',
  'dizzy',
  'surprised',
  'nod',
  'curious',
];
type FaceFrame = BotFrame & { bodyTransform: string };

/**
 * Drives one face. The engine is a pure function of time and already blinks,
 * drifts the gaze and breathes; this decides where the face looks and what
 * micro-expressions and choreography it plays. The eyes turn across the face
 * while the body gently tilts, nods, leans or hops with them, without
 * squashing its chosen shape. Coloured rings appear only while the agent
 * works: the face shifts into focused thinking expressions as three slow
 * rings fade in around it, then celebrates briefly and fades the rings out
 * when it finishes.
 */
class FaceDriver {
  private engine: InstanceType<Kit['BotEngine']>;
  private readonly rand: () => number;
  private readonly offset: number;
  private readonly ringEpoch: number;
  private origin: number;
  private active = false;
  /** Ring opacity when `active` last changed, and when that was. */
  private ringFrom = 0;
  private ringAt = 0;
  private expr: Expr;
  private readonly rest: Gaze;
  private readonly busy: Gaze;
  private goal: Gaze;
  private away = false;
  private turn: number;
  private lookAt: number;
  private nextLookAt: number;
  private nextActAt: number;
  private act: Act | null = null;
  private lastAct: ActKind | null = null;
  private reactionStep = 0;

  constructor(
    private readonly tools: Kit,
    private readonly shape: BloubShape,
    seed: number,
    now: number,
    private readonly rings: boolean,
  ) {
    this.expr = tools.neutral;
    this.engine = this.build();
    this.rand = randomFrom(seed);
    // Faces share the engine's blink table; a per-face offset keeps them
    // from blinking in unison.
    this.offset = 2 + (seed % 5800) / 100;
    this.origin = now;
    // Rings keep their own clock, so a rewind never makes them jump, and a
    // per-face start keeps two working faces from turning in step.
    this.ringEpoch = now - (seed % 997) / 100;
    this.turn = seed % 6;
    const t = this.offset;
    this.rest = { yaw: this.span(22, 28), pitch: this.span(16, 22) };
    this.busy = { yaw: this.span(14, 20), pitch: this.span(30, 34) };
    this.goal = this.rest;
    this.snapLook(t);
    this.lookAt = t - LOOK_SECONDS;
    this.nextLookAt = t + this.span(1.0, 2.2);
    this.nextActAt = t + this.span(1.6, 3.2);
  }

  private span(lo: number, hi: number) {
    return lo + (hi - lo) * this.rand();
  }

  private build() {
    const { BotEngine, scale, radii } = this.tools;
    return new BotEngine(scale, 'idle', radii(this.shape), this.expr);
  }

  private look(gaze: Gaze, spin = 0): Look {
    return { yaw: gaze.yaw, pitch: gaze.pitch, mix: 1, spin, wander: 0.7 };
  }

  /** Sets the look so it is already reached at `t`. */
  private snapLook(t: number, spin = 0) {
    this.engine.setLook(this.look(this.goal, spin), t - 1 / 60, 1 / 60);
  }

  private steerLook(gaze: Gaze, t: number, duration: number) {
    this.goal = gaze;
    // BotEngine eases look transitions with easeOutQuint (~83% travel in the
    // first 30% of duration), so keeping horizontal pans >= 0.75 s prevents
    // jerky eye snapping.
    this.engine.setLook(this.look(gaze), t, Math.max(0.75, duration));
    this.lookAt = t;
  }

  private wear(expr: Expr, t: number) {
    this.expr = expr;
    this.engine.setExpression(expr, t);
  }

  private time(now: number) {
    let t = this.offset + Math.max(0, now - this.origin);
    if (t <= REWIND_AT) return t;
    this.endAct(t);
    const delta = t - this.offset;
    this.engine = this.build();
    this.origin = now;
    t = this.offset;
    this.lookAt -= delta;
    this.nextLookAt -= delta;
    this.nextActAt -= delta;
    this.snapLook(t);
    return t;
  }

  /**
   * Looks away from rest or back to it across six varied directions (or four
   * focused scanning angles while thinking), so every face feels curious and
   * alive rather than repeating one loop.
   */
  private glance(t: number) {
    let hold: number;
    if (this.away) {
      this.goal = this.active ? this.busy : this.rest;
      this.away = false;
      hold = this.span(1.8, 3.4);
    } else if (this.active) {
      const pick = this.turn % 4;
      this.turn = (this.turn + 1) % 6;
      if (pick === 0) this.goal = { yaw: this.span(-6, 4), pitch: this.span(26, 33) };
      else if (pick === 1) this.goal = { yaw: this.span(16, 24), pitch: this.span(28, 34) };
      else if (pick === 2) this.goal = { yaw: this.span(-10, -2), pitch: this.span(18, 25) };
      else this.goal = { yaw: this.span(6, 16), pitch: this.span(30, 35) };
      this.away = true;
      hold = this.span(1.3, 2.6);
    } else {
      const pick = this.turn;
      this.turn = (this.turn + 1) % 6;
      if (pick === 0) this.goal = { yaw: this.span(-12, -4), pitch: this.span(12, 20) };
      else if (pick === 1) this.goal = { yaw: this.span(18, 26), pitch: this.span(2, 9) };
      else if (pick === 2) this.goal = { yaw: this.span(10, 18), pitch: this.span(27, 33) };
      else if (pick === 3) this.goal = { yaw: this.span(26, 33), pitch: this.span(14, 22) };
      else if (pick === 4) this.goal = { yaw: this.span(-8, 2), pitch: this.span(24, 30) };
      else this.goal = { yaw: this.span(-6, 4), pitch: this.span(4, 11) };
      this.away = true;
      hold = this.span(1.6, 3.0);
    }
    this.engine.setLook(this.look(this.goal), t, this.span(LOOK_SECONDS, LOOK_SECONDS + 0.25));
    this.lookAt = t;
    this.nextLookAt = t + LOOK_SECONDS + hold;
  }

  private beginAct(kind: ActKind, t: number) {
    // Never run full-body 360 spins while thinking so active tilt stays gentle.
    if (this.active && kind === 'spin360') {
      kind = 'aha';
    }
    // A spherical eye orbit starts cleanly once a gaze transition settles.
    if ((kind === 'tour' || kind === 'tourReverse' || kind === 'dizzy') && t - this.lookAt < 0.9) {
      kind = this.active ? 'ponder' : 'spin360';
    }
    const side: 0 | 1 = this.rand() < 0.5 ? 0 : 1;
    this.act = { kind, at: t, until: t + ACT_SECONDS[kind], side, stage: 0 };
    this.lastAct = kind;

    switch (kind) {
      case 'wink':
        this.wear(this.tools.wink[side], t);
        break;
      case 'doubleWink':
        this.wear(this.tools.wink[side], t);
        break;
      case 'squint':
        this.wear(this.tools.squint, t);
        break;
      case 'laugh':
      case 'celebrate':
      case 'bounce':
        this.wear(this.tools.laugh, t);
        this.steerLook({ yaw: this.span(18, 25), pitch: this.span(18, 24) }, t, 0.85);
        this.away = false;
        break;
      case 'wiggle':
        this.wear(this.tools.proud, t);
        this.steerLook({ yaw: side === 0 ? this.span(2, 10) : this.span(22, 29), pitch: this.span(16, 22) }, t, 1.0);
        this.away = true;
        break;
      case 'spin360':
        this.wear(this.tools.wide, t);
        this.away = false;
        break;
      case 'dizzy':
        this.wear(this.tools.wide, t);
        break;
      case 'curious':
        this.wear(this.tools.curious[side], t);
        this.steerLook(
          { yaw: side === 0 ? this.span(-12, -4) : this.span(26, 33), pitch: this.span(18, 25) },
          t,
          1.05,
        );
        this.away = true;
        break;
      case 'peek':
        this.wear(this.tools.wide, t);
        this.steerLook({ yaw: this.span(-12, -4), pitch: this.span(15, 21) }, t, 1.05);
        this.away = true;
        break;
      case 'nod':
        this.wear(this.tools.proud, t);
        this.steerLook({ yaw: this.rest.yaw, pitch: this.span(4, 9) }, t, 0.75);
        this.away = true;
        break;
      case 'surprised':
        this.wear(this.tools.wide, t);
        this.steerLook({ yaw: this.span(14, 22), pitch: this.span(25, 32) }, t, 0.85);
        this.away = true;
        break;
      case 'sleepy':
        this.wear(this.tools.sleepy, t);
        this.steerLook({ yaw: this.span(12, 20), pitch: this.span(2, 7) }, t, 1.05);
        this.away = true;
        break;
      case 'shy':
        this.wear(this.tools.shy, t);
        this.steerLook(
          { yaw: side === 0 ? this.span(-12, -4) : this.span(25, 31), pitch: this.span(4, 9) },
          t,
          1.05,
        );
        this.away = true;
        break;
      case 'ponder':
        this.wear(this.tools.ponder, t);
        this.steerLook({ yaw: this.span(-6, 2), pitch: this.span(26, 32) }, t, 1.05);
        this.away = true;
        break;
      case 'scan':
        this.wear(this.tools.attentive, t);
        this.steerLook({ yaw: this.span(-8, 0), pitch: this.span(20, 27) }, t, 1.0);
        this.away = true;
        break;
      case 'aha':
        this.wear(this.tools.wide, t);
        this.steerLook({ yaw: this.span(12, 20), pitch: this.span(29, 34) }, t, 0.85);
        this.away = true;
        break;
      case 'tour':
      case 'tourReverse':
        break;
    }
  }

  private startAct(t: number) {
    const pool = this.active ? ACTIVE_ACTS : IDLE_ACTS;
    const candidates = pool.filter((kind) => {
      if (kind === this.lastAct) return false;
      if ((kind === 'tour' || kind === 'tourReverse' || kind === 'dizzy') && t - this.lookAt < 0.9) return false;
      return true;
    });
    const list = candidates.length > 0 ? candidates : pool;
    const chosen = list[Math.floor(this.rand() * list.length)] ?? 'wink';
    this.beginAct(chosen, t);
  }

  private endAct(t: number) {
    const act = this.act;
    if (!act) return;
    this.act = null;
    if (act.kind === 'tour' || act.kind === 'tourReverse') {
      this.snapLook(t);
    } else {
      this.wear(this.active ? this.tools.attentive : this.tools.neutral, t);
      if (
        act.kind === 'curious' ||
        act.kind === 'peek' ||
        act.kind === 'nod' ||
        act.kind === 'surprised' ||
        act.kind === 'sleepy' ||
        act.kind === 'shy' ||
        act.kind === 'ponder' ||
        act.kind === 'scan' ||
        act.kind === 'aha' ||
        act.kind === 'wiggle' ||
        act.kind === 'dizzy'
      ) {
        const home = this.active ? this.busy : this.rest;
        this.away = false;
        this.steerLook(home, t, 1.05);
      }
    }
    this.nextActAt = t + (this.active ? this.span(2.8, 5.0) : this.span(3.0, 5.6));
    this.nextLookAt = Math.max(this.nextLookAt, t + 0.9);
  }

  private update(t: number) {
    const act = this.act;
    if (act) {
      if (t >= act.until) {
        this.endAct(t);
        return;
      }
      const p = (t - act.at) / (act.until - act.at);
      switch (act.kind) {
        case 'tour':
          // 360 deg is the same angle as 0, so the spin starts and ends in place.
          this.snapLook(t, 360 * (1 - easeInOutCubic(p)));
          break;
        case 'tourReverse':
          // Counter-clockwise 360 deg spherical eye orbit.
          this.snapLook(t, -360 * (1 - easeInOutCubic(p)));
          break;
        case 'spin360':
          if (act.stage === 0 && p >= 0.72) {
            act.stage = 1;
            this.wear(this.tools.laugh, t);
          }
          break;
        case 'dizzy':
          if (p < 0.64) {
            const spinProgress = p / 0.64;
            const dir = act.side === 0 ? 1 : -1;
            this.snapLook(t, dir * 360 * (1 - easeInOutCubic(spinProgress)));
          } else if (act.stage === 0) {
            act.stage = 1;
            this.snapLook(t, 0);
            this.wear(this.tools.curious[act.side], t);
          } else if (act.stage === 1 && p >= 0.84) {
            act.stage = 2;
            this.wear(this.tools.squint, t);
          }
          break;
        case 'wiggle':
          if (act.stage === 0 && p >= 0.48) {
            act.stage = 1;
            this.wear(this.tools.wink[act.side], t);
            this.steerLook({ yaw: act.side === 0 ? this.span(22, 29) : this.span(2, 10), pitch: this.span(16, 22) }, t, 1.05);
          } else if (act.stage === 1 && p >= 0.82) {
            act.stage = 2;
            this.wear(this.tools.squint, t);
          }
          break;
        case 'doubleWink':
          if (act.stage === 0 && p >= 0.36) {
            act.stage = 1;
            this.wear(this.tools.neutral, t);
          } else if (act.stage === 1 && p >= 0.58) {
            act.stage = 2;
            this.wear(this.tools.wink[act.side === 0 ? 1 : 0], t);
          }
          break;
        case 'peek':
          if (act.stage === 0 && p >= 0.44) {
            act.stage = 1;
            this.steerLook({ yaw: this.span(24, 32), pitch: this.span(15, 21) }, t, 1.15);
          } else if (act.stage === 1 && p >= 0.78) {
            act.stage = 2;
            this.wear(this.tools.squint, t);
            this.steerLook(this.rest, t, 1.0);
          }
          break;
        case 'nod':
          if (act.stage === 0 && p >= 0.3) {
            act.stage = 1;
            this.steerLook({ yaw: this.rest.yaw, pitch: this.span(21, 26) }, t, 0.75);
          } else if (act.stage === 1 && p >= 0.58) {
            act.stage = 2;
            this.steerLook({ yaw: this.rest.yaw, pitch: this.span(5, 10) }, t, 0.75);
          } else if (act.stage === 2 && p >= 0.82) {
            act.stage = 3;
            this.steerLook(this.rest, t, 0.8);
          }
          break;
        case 'surprised':
          if (act.stage === 0 && p >= 0.58) {
            act.stage = 1;
            this.wear(this.tools.attentive, t);
          }
          break;
        case 'sleepy':
          if (act.stage === 0 && p >= 0.68) {
            act.stage = 1;
            this.wear(this.tools.attentive, t);
            this.steerLook({ yaw: this.rest.yaw, pitch: this.span(19, 25) }, t, 0.95);
          }
          break;
        case 'shy':
          if (act.stage === 0 && p >= 0.58) {
            act.stage = 1;
            this.wear(this.tools.squint, t);
            this.steerLook(this.rest, t, 1.0);
          }
          break;
        case 'ponder':
          if (act.stage === 0 && p >= 0.52) {
            act.stage = 1;
            this.steerLook({ yaw: this.span(16, 24), pitch: this.span(28, 33) }, t, 1.1);
          }
          break;
        case 'scan':
          if (act.stage === 0 && p >= 0.42) {
            act.stage = 1;
            this.steerLook({ yaw: this.span(20, 28), pitch: this.span(22, 29) }, t, 1.15);
          } else if (act.stage === 1 && p >= 0.78) {
            act.stage = 2;
            this.steerLook(this.busy, t, 1.0);
          }
          break;
        case 'aha':
          if (act.stage === 0 && p >= 0.58) {
            act.stage = 1;
            this.wear(this.tools.proud, t);
          }
          break;
        default:
          break;
      }
      return;
    }
    if (t >= this.nextActAt) this.startAct(t);
    else if (t >= this.nextLookAt) this.glance(t);
  }

  /** Trigger an immediate playful reaction (e.g. when the user taps the avatar). */
  react(now: number) {
    const t = this.time(now);
    const kind = REACTION_ACTS[this.reactionStep % REACTION_ACTS.length] ?? 'laugh';
    this.reactionStep += 1;
    this.beginAct(kind, t);
  }

  setActive(active: boolean, now: number) {
    if (active === this.active) return false;
    const t = this.time(now);
    this.ringFrom = this.ringLevel(now);
    this.ringAt = now;
    this.active = active;
    if (active) {
      const act = this.act;
      this.act = null;
      this.wear(this.tools.attentive, t);
      // Start looking towards the rings, then keep glancing while working.
      // Keep the chosen silhouette instead of the engine's thinking dots.
      this.goal = this.busy;
      this.away = false;
      this.engine.setLook(this.look(this.busy), t, act?.kind === 'tour' ? 0.3 : 0.6);
      this.lookAt = t;
      this.nextLookAt = t + this.span(0.9, 1.8);
      this.nextActAt = t + this.span(1.8, 3.4);
    } else {
      // Reply finished: briefly celebrate with happy eyes and a gentle hop while rings fade out.
      this.goal = this.rest;
      this.away = false;
      this.beginAct('celebrate', t);
      this.nextLookAt = t + this.span(1.6, 2.8);
      this.nextActAt = t + this.span(3.0, 5.4);
    }
    return true;
  }

  /** Ring opacity, easing towards 1 while working and towards 0 at rest. */
  private ringLevel(now: number) {
    const k = Math.min(1, Math.max(0, (now - this.ringAt) / RING_FADE));
    return this.ringFrom + ((this.active ? 1 : 0) - this.ringFrom) * k;
  }

  frame(now: number): FaceFrame {
    const t = this.time(now);
    this.update(t);
    // Keep the phase independent of active/idle changes and the engine rewind.
    // Move the body AND its eye mask together; orbit paths remain outside
    // this group, so they do not drag the face around with them.
    const phase = now - this.ringEpoch;
    const strength = this.ringLevel(now);
    const turn = Math.sin((phase * Math.PI * 2) / 6.8);
    // The engine already adds subtle breathing. A second non-uniform scale
    // exaggerated it into visible deformation, especially on round faces.
    let rotation = (2.5 + 1.5 * strength) * turn;
    let lift = (1.5 + 2 * strength) * Math.sin((phase * Math.PI * 2) / 5.3);
    let shiftX = 0;

    const act = this.act;
    let isFullSpin = false;
    if (act) {
      const p = Math.min(1, Math.max(0, (t - act.at) / (act.until - act.at)));
      const env = Math.sin(p * Math.PI);
      if (act.kind === 'spin360' && !this.active) {
        isFullSpin = true;
        const dir = act.side === 0 ? 1 : -1;
        rotation += dir * 360 * easeInOutCubic(p);
        lift -= 7.5 * env;
      } else if (act.kind === 'laugh' || act.kind === 'celebrate') {
        lift -= 6.5 * Math.abs(Math.sin(p * Math.PI * 2)) * env;
      } else if (act.kind === 'bounce') {
        lift -= 6.8 * Math.abs(Math.sin(p * Math.PI * 3)) * env;
      } else if (act.kind === 'wiggle') {
        shiftX += 3.0 * Math.sin(p * Math.PI * 2) * env;
        rotation += 1.3 * Math.sin(p * Math.PI * 2) * env;
      } else if (act.kind === 'dizzy') {
        if (p >= 0.62) {
          const wobbleP = (p - 0.62) / 0.38;
          shiftX += 2.4 * Math.sin(wobbleP * Math.PI * 2) * Math.sin(wobbleP * Math.PI);
          rotation += 1.1 * Math.sin(wobbleP * Math.PI * 2) * Math.sin(wobbleP * Math.PI);
        }
      } else if (act.kind === 'nod') {
        lift += 3.6 * Math.sin(p * Math.PI * 4) * env;
      } else if (act.kind === 'surprised' || act.kind === 'aha') {
        lift -= 5.2 * Math.sin(Math.min(1, p * 2.0) * Math.PI);
      } else if (act.kind === 'curious') {
        const dir = act.side === 0 ? -1 : 1;
        shiftX += dir * 2.6 * env;
        rotation += dir * 1.1 * env;
      } else if (act.kind === 'peek') {
        shiftX += -2.5 * Math.sin(p * Math.PI * 2) * env;
        rotation += -0.8 * Math.sin(p * Math.PI * 2) * env;
      } else if (act.kind === 'sleepy') {
        lift += 3.2 * Math.sin(Math.min(1, p * 1.4) * Math.PI);
      } else if (act.kind === 'shy') {
        shiftX += (act.side === 0 ? -2.0 : 2.0) * env;
        lift += 2.0 * env;
      } else if (act.kind === 'wink' || act.kind === 'doubleWink') {
        const beats = act.kind === 'doubleWink' ? 2 : 1;
        rotation += (act.side === 0 ? -0.9 : 0.9) * Math.sin(p * Math.PI * beats) * env;
      } else if (act.kind === 'ponder' || act.kind === 'scan') {
        shiftX += 2.0 * Math.sin(p * Math.PI * 2) * env;
      }
    }

    // Keep head tilt gently bounded across every non-spin act and throughout thinking mode.
    if (!isFullSpin) {
      rotation = Math.max(-4.0, Math.min(4.0, rotation));
    }
    const bodyTransform = `translate(${shiftX.toFixed(3)} ${lift.toFixed(3)}) rotate(${rotation.toFixed(3)})`;
    const base: FaceFrame = { ...this.engine.sample(t), bodyTransform };
    const level = this.rings ? this.ringLevel(now) : 0;
    if (level <= 0.01) return base;
    const rt = now - this.ringEpoch;
    const { arcRender, runRings, scale } = this.tools;
    const arcs: ArcRender[] = runRings.map((seed, index) => arcRender(seed, rt, scale, `run${index}`, level));
    return { ...base, arcs: [...base.arcs, ...arcs] };
  }
}

function sameFrame(a: FaceFrame, b: FaceFrame) {
  if (a.bodyTransform !== b.bodyTransform) return false;
  if (a.bodyPath !== b.bodyPath || a.bodyAlpha !== b.bodyAlpha || a.dotsBehind !== b.dotsBehind) return false;
  if (a.eyes.length !== b.eyes.length || a.dots.length !== b.dots.length || a.arcs.length !== b.arcs.length) return false;
  for (let i = 0; i < a.eyes.length; i += 1) {
    const p = a.eyes[i];
    const q = b.eyes[i];
    if (p.d !== q.d || p.matrix !== q.matrix || p.alpha !== q.alpha) return false;
  }
  for (let i = 0; i < a.dots.length; i += 1) {
    const p = a.dots[i];
    const q = b.dots[i];
    if (p.x !== q.x || p.y !== q.y || p.r !== q.r || p.opacity !== q.opacity || p.d !== q.d || p.rot !== q.rot) return false;
  }
  for (let i = 0; i < a.arcs.length; i += 1) {
    const p = a.arcs[i];
    const q = b.arcs[i];
    if (p.id !== q.id || p.front !== q.front || p.back !== q.back || p.opacity !== q.opacity) return false;
  }
  const samePoint = (p: BotFrame['notif'], q: BotFrame['notif']) => (
    p === q || (!!p && !!q && p.x === q.x && p.y === q.y && p.r === q.r)
  );
  return samePoint(a.notif, b.notif) && samePoint(a.notch, b.notch);
}

type FaceProps = {
  shape: BloubShape;
  color: string;
  active: boolean;
  reactionKey: number;
  px: number;
  view: number;
  maskId: string;
  tools: Kit;
};

/**
 * A face the engine redraws on every frame. It draws on the engine's own
 * +-158 canvas, enlarged and centred so the body matches the still frame; the
 * extra margin, outside the avatar's box, is where the rings pass.
 */
function LiveFace({ shape, color, active, reactionKey, px, view, maskId, tools }: FaceProps) {
  const [driver] = useState(() => new FaceDriver(tools, shape, seedOf(`${shape}:${color}`), clock(), px >= RING_MIN_PX));
  const lastReaction = useRef(reactionKey);
  const [frame, setFrame] = useState(() => {
    const now = clock();
    driver.setActive(active, now);
    return driver.frame(now);
  });

  useEffect(() => {
    const now = clock();
    if (driver.setActive(active, now)) setFrame(driver.frame(now));
  }, [active, driver]);

  useEffect(() => {
    if (reactionKey > lastReaction.current) {
      lastReaction.current = reactionKey;
      const now = clock();
      driver.react(now);
      setFrame(driver.frame(now));
    } else {
      lastReaction.current = reactionKey;
    }
  }, [reactionKey, driver]);

  useEffect(() => onFrame((now) => {
    const next = driver.frame(now);
    setFrame((current) => (sameFrame(current, next) ? current : next));
  }), [driver]);

  const size = (px * HALF_VIEW) / view;
  const inset = (px - size) / 2;
  const span = HALF_VIEW * 2;
  const dots = frame.dots.map((dot, index) => (
    dot.d ? (
      <Path
        key={index}
        d={dot.d}
        transform={`translate(${dot.x} ${dot.y}) rotate(${dot.rot ?? 0}) scale(${tools.scale})`}
        fill={dot.color ?? color}
        opacity={dot.opacity}
      />
    ) : (
      <Circle key={index} cx={dot.x} cy={dot.y} r={dot.r} fill={dot.color ?? color} opacity={dot.opacity} />
    )
  ));
  const ring = (side: 'front' | 'back') => frame.arcs.map((arc) => (
    <Path
      key={`${side}-${arc.id}`}
      d={arc[side]}
      fill="none"
      stroke={`url(#${maskId}-${arc.id})`}
      strokeWidth={arc.width}
      strokeLinecap="round"
      opacity={arc.opacity}
    />
  ));

  return (
    <View style={{ width: px, height: px }} pointerEvents="none">
      <Svg
        width={size}
        height={size}
        viewBox={`${-HALF_VIEW} ${-HALF_VIEW} ${span} ${span}`}
        style={{ position: 'absolute', left: inset, top: inset }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Defs>
          <Mask id={maskId} maskUnits="userSpaceOnUse" x={-HALF_VIEW} y={-HALF_VIEW} width={span} height={span}>
            <Path d={frame.bodyPath} fill="#fff" />
            {frame.eyes.map((eye, index) => (
              <Path key={index} d={eye.d} transform={eye.matrix} opacity={eye.alpha} fill="#000" />
            ))}
            {frame.notch ? <Circle cx={frame.notch.x} cy={frame.notch.y} r={frame.notch.r} fill="#000" /> : null}
          </Mask>
          {frame.arcs.map((arc) => (
            <LinearGradient
              key={arc.id}
              id={`${maskId}-${arc.id}`}
              gradientUnits="userSpaceOnUse"
              x1={arc.grad.x1}
              y1={arc.grad.y1}
              x2={arc.grad.x2}
              y2={arc.grad.y2}
            >
              {arc.grad.stops.map((stop, index, all) => (
                <Stop key={index} offset={all.length > 1 ? index / (all.length - 1) : 0} stopColor={stop} />
              ))}
            </LinearGradient>
          ))}
        </Defs>
        {ring('back')}
        {frame.dotsBehind ? dots : null}
        <G opacity={frame.bodyAlpha} transform={frame.bodyTransform}>
          <Path d={frame.bodyPath} fill={EYE_PAPER} />
          <G mask={`url(#${maskId})`}>
            <Rect x={-HALF_VIEW} y={-HALF_VIEW} width={span} height={span} fill={color} />
          </G>
        </G>
        {frame.dotsBehind ? null : dots}
        {frame.notif ? <Circle cx={frame.notif.x} cy={frame.notif.y} r={frame.notif.r} fill="#2496e8" /> : null}
        {ring('front')}
      </Svg>
    </View>
  );
}

type BloubProps = {
  shape?: BloubShape;
  color: string;
  variant?: BloubVariant;
  size?: number;
  animated?: boolean;
  active?: boolean;
  reactionKey?: number;
};

export const Bloub = memo(function Bloub({ shape = 'cercle', color, variant = 'neutral', size = 40, animated = size >= 30, active = false, reactionKey = 0 }: BloubProps) {
  const raw = useId();
  const maskId = `bloub-${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const data = BLOUB_FRAMES[shape] ?? BLOUB_FRAMES.cercle;
  const frame = data.variants[active && variant === 'neutral' ? 'attentive' : variant] ?? data.variants.neutral;
  const view = data.viewBox;
  const px = box(size);
  const allowed = useAvatarMotion();
  const focused = useSafeIsFocused();
  const moving = animated && allowed && focused;
  const tools = moving ? loadKit() : null;
  // Without the engine, a gentle whole-body sway keeps the still face alive.
  const swaying = moving && !tools;
  const motion = useRef(new Animated.Value(0)).current;
  // Match the engine's gentle motion even if it fails to load. Preserve the
  // selected silhouette: independent X/Y scales visibly distort small faces.
  const sway = { lift: active ? 0.025 : 0.015, turn: active ? '4deg' : '2.5deg' };

  useEffect(() => {
    motion.setValue(0);
    if (!swaying) return;
    // Transform only: iOS drives this on the UI thread, without rerendering the
    // SVG paths or blocking interactions. Offscreen navigation stops the loop.
    const duration = active ? 2600 : 3000 + (shape.length % 4) * 170;
    const step = (toValue: number) => Animated.timing(motion, {
      toValue, duration, easing: Easing.inOut(Easing.sin),
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
    loop.start();
    return () => { loop.stop(); motion.setValue(0); };
  }, [active, motion, swaying, shape]);

  return (
    <Animated.View
      testID={moving ? (active ? 'avatar-thinking' : 'avatar-idle') : 'avatar-still'}
      style={swaying ? { width: px, height: px, transform: [
        { translateY: motion.interpolate({ inputRange: [0, 1], outputRange: [0, -px * sway.lift] }) },
        { rotate: motion.interpolate({ inputRange: [0, 1], outputRange: ['0deg', sway.turn] }) },
      ] } : { width: px, height: px }}
    >
      {tools ? (
        <LiveFace
          key={`${shape}:${color}`}
          shape={shape}
          color={color}
          active={active}
          reactionKey={reactionKey}
          px={px}
          view={view}
          maskId={maskId}
          tools={tools}
        />
      ) : (
        <Svg
          width={px}
          height={px}
          viewBox={`${-view} ${-view} ${view * 2} ${view * 2}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Defs>
            <Mask
              id={maskId}
              maskUnits="userSpaceOnUse"
              x={-view}
              y={-view}
              width={view * 2}
              height={view * 2}
            >
              <Path d={frame.bodyPath} fill="#fff" />
              {frame.eyes.map((eye, index) => (
                <Path
                  key={index}
                  d={eye.d}
                  transform={eye.matrix}
                  opacity={eye.alpha}
                  fill="#000"
                />
              ))}
            </Mask>
          </Defs>
          <Path d={frame.bodyPath} fill={EYE_PAPER} />
          <G mask={`url(#${maskId})`}>
            <Rect x={-view} y={-view} width={view * 2} height={view * 2} fill={color} />
          </G>
        </Svg>
      )}
    </Animated.View>
  );
});

/** The three faces of a group, laid over one another as the app does it. */
const GROUP_LAYOUT = [
  { top: 0, left: 9, scale: 0.64 },
  { bottom: 0, left: 0, scale: 0.57 },
  { bottom: 2, right: 0, scale: 0.53 },
] as const;

type GroupProps = {
  members: { shape: BloubShape; color: string }[];
  size?: number;
  active?: boolean;
};

export function BloubGroup({ members, size = 40, active = false }: GroupProps) {
  const { styles, INK } = useStyles();
  const visible = members.slice(0, 3);
  const extra = members.length - visible.length;
  const px = box(size);

  return (
    <View style={{ width: px, height: px }}>
      {visible.map((member, index) => {
        const place = GROUP_LAYOUT[index];
        const shade = place.scale * 100;
        return (
          <View
            key={index}
            style={[
              styles.groupItem,
              {
                width: `${shade}%`,
                height: `${shade}%`,
                top: 'top' in place ? `${place.top}%` : undefined,
                bottom: 'bottom' in place ? `${place.bottom}%` : undefined,
                left: 'left' in place ? `${place.left}%` : undefined,
                right: 'right' in place ? `${place.right}%` : undefined,
              },
            ]}
          >
            <Bloub shape={member.shape} color={member.color} size={Math.round(size * place.scale)} animated active={active} />
          </View>
        );
      })}
      {extra > 0 && size >= 32 ? (
        <View
          style={[
            styles.more,
            {
              minWidth: px * 0.3,
              height: px * 0.3,
              borderRadius: px,
            },
          ]}
        >
          <Text style={{ fontSize: Math.max(10, Math.round(px * 0.3 * 0.62)), color: INK.onPaper }}>
            +{extra}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C }) => ({
  groupItem: { position: 'absolute' },
  more: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: C.sidebar,
    backgroundColor: C.paper,
  },
}));
