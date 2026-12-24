#!/usr/bin/env python3
"""Reproducible boutique bubble textures, enamel charms, and theme wallpapers.

Run from anywhere:
    python mobile/scripts/generate-bubbles.py

Design rules:
- Bubble JPGs are smooth satin/glaze materials (soft diagonal gradient + gentle
  edge bloom + tiny anti-banding grain). The center 70% never contains hard
  stripes, stars, mountains, or objects that get cropped by resizeMode="cover".
- Charm PNGs use a unified fine metallic-bezel enamel pin language with ZERO
  outer glow. Masks are rendered at 4x supersampling (2048 -> 512) and composited
  against fully-defined RGB buffers so transparent edges never bleed white/black.
- Every surface's textColor and mutedTextColor are verified for WCAG contrast
  against the lightest and darkest pixels of the actual encoded JPG.
"""

from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
BUBBLE_DIR = ROOT / "assets" / "bubbles"
THEME_DIR = ROOT / "assets" / "themes"


def hex_rgb(value: str) -> np.ndarray:
    value = value.lstrip("#")
    return np.array([int(value[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64)


def srgb_to_linear(arr: np.ndarray) -> np.ndarray:
    x = arr / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(arr: np.ndarray) -> np.ndarray:
    x = np.clip(arr, 0.0, 1.0)
    s = np.where(x <= 0.0031308, x * 12.92, 1.055 * (x ** (1.0 / 2.4)) - 0.055)
    return np.clip(s * 255.0, 0.0, 255.0)


def rel_luminance(rgb: np.ndarray) -> np.ndarray:
    lin = srgb_to_linear(rgb.astype(np.float64))
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def mix_linear(c0: np.ndarray, c1: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Interpolate RGB colors in linear light. t broadcasts to (..., 1)."""
    l0 = srgb_to_linear(np.asarray(c0, dtype=np.float64))
    l1 = srgb_to_linear(np.asarray(c1, dtype=np.float64))
    return linear_to_srgb(l0 + (l1 - l0) * t[..., None])


def value_noise_1d(x: np.ndarray, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    lattice = rng.random(512)
    pos = np.mod(x, 511.0)
    i = np.floor(pos).astype(np.int64)
    f = pos - i
    u = f * f * (3.0 - 2.0 * f)
    return lattice[i] * (1.0 - u) + lattice[(i + 1) % 512] * u


# ============================================================================
# Bubble satin / glaze surfaces (960 x 480)
# ============================================================================

SURFACES = {
    "sakura": {
        "user-light": {"c0": "#ffd6e6", "c1": "#f7b9d2", "edge": "#f0a3c4", "text": "#3d1629", "muted": "#6b2b47", "fallback": "#fad0e0", "border": "rgba(224,92,152,0.30)"},
        "user-dark": {"c0": "#532a44", "c1": "#3b1c30", "edge": "#311528", "text": "#fff0f6", "muted": "#eec5d8", "fallback": "#492339", "border": "rgba(255,190,220,0.28)"},
        "bot-light": {"c0": "#fff8fb", "c1": "#fceef5", "edge": "#f4d8e7", "text": "#2d1623", "muted": "#6d4258", "fallback": "#fdf1f6", "border": "rgba(214,120,162,0.24)"},
        "bot-dark": {"c0": "#2c1b2b", "c1": "#241722", "edge": "#1b1019", "text": "#fbeaf2", "muted": "#d4b2c3", "fallback": "#261925", "border": "rgba(249,168,212,0.20)"},
    },
    "starlight": {
        "user-light": {"c0": "#e4e8ff", "c1": "#d1d9ff", "edge": "#bfc9fa", "text": "#1e244d", "muted": "#444c7d", "fallback": "#d8dfff", "border": "rgba(98,108,196,0.30)"},
        "user-dark": {"c0": "#272c5e", "c1": "#1a1f49", "edge": "#141838", "text": "#f5efe2", "muted": "#c8c9ee", "fallback": "#202552", "border": "rgba(216,183,120,0.40)"},
        "bot-light": {"c0": "#f9f8fd", "c1": "#f2f1fa", "edge": "#e2e1f4", "text": "#1b1d3d", "muted": "#4f537c", "fallback": "#f4f3fb", "border": "rgba(120,116,180,0.24)"},
        "bot-dark": {"c0": "#171c39", "c1": "#12162e", "edge": "#0d1022", "text": "#eceef8", "muted": "#bac1e8", "fallback": "#14182f", "border": "rgba(216,183,120,0.26)"},
    },
    "celadon": {
        "user-light": {"c0": "#d2ece1", "c1": "#bee2d3", "edge": "#a9d3c1", "text": "#14332b", "muted": "#356256", "fallback": "#c6e6d9", "border": "rgba(52,128,108,0.30)"},
        "user-dark": {"c0": "#2b584d", "c1": "#1d4038", "edge": "#15332c", "text": "#eaf8f2", "muted": "#bce5d7", "fallback": "#244b41", "border": "rgba(168,138,82,0.38)"},
        "bot-light": {"c0": "#f7fbf8", "c1": "#eef7f2", "edge": "#d8ece3", "text": "#1c322b", "muted": "#4a6d62", "fallback": "#f0f8f3", "border": "rgba(88,148,130,0.24)"},
        "bot-dark": {"c0": "#18332d", "c1": "#132521", "edge": "#0e1c19", "text": "#e4f2ed", "muted": "#b0d8cb", "fallback": "#152d28", "border": "rgba(154,222,204,0.20)"},
    },
    "pet": {
        "user-light": {"c0": "#fce2c2", "c1": "#f7d2ab", "edge": "#efc292", "text": "#3b2414", "muted": "#6f492e", "fallback": "#f9d8b6", "border": "rgba(186,120,62,0.30)"},
        "user-dark": {"c0": "#422f20", "c1": "#322419", "edge": "#271b12", "text": "#fff4e6", "muted": "#e6c8aa", "fallback": "#3a291c", "border": "rgba(246,204,158,0.30)"},
        "bot-light": {"c0": "#fffbf5", "c1": "#fdf5ea", "edge": "#f5e5cf", "text": "#332216", "muted": "#73553d", "fallback": "#fdf6ec", "border": "rgba(192,140,92,0.25)"},
        "bot-dark": {"c0": "#281e17", "c1": "#201914", "edge": "#17110d", "text": "#f8efe6", "muted": "#dbc2aa", "fallback": "#241b15", "border": "rgba(242,202,164,0.20)"},
    },
    "aurora": {
        "user-light": {"c0": "#d2edff", "c1": "#c3ebee", "edge": "#addceb", "text": "#10233d", "muted": "#36587e", "fallback": "#c9eaf7", "border": "rgba(64,144,214,0.30)"},
        "user-dark": {"c0": "#193a63", "c1": "#15344e", "edge": "#102742", "text": "#eef7ff", "muted": "#b9def5", "fallback": "#17364f", "border": "rgba(125,211,252,0.30)"},
        "bot-light": {"c0": "#f7fbff", "c1": "#eef7ff", "edge": "#d7ecfc", "text": "#14263f", "muted": "#46688c", "fallback": "#f0f8ff", "border": "rgba(96,164,232,0.25)"},
        "bot-dark": {"c0": "#152842", "c1": "#101c30", "edge": "#0b1525", "text": "#e6f1ff", "muted": "#b5d4f2", "fallback": "#13233a", "border": "rgba(147,197,253,0.22)"},
    },
    "sunset": {
        "user-light": {"c0": "#ffd2b8", "c1": "#ffbea8", "edge": "#f7a9b8", "text": "#4a1e12", "muted": "#803d2c", "fallback": "#ffc8b1", "border": "rgba(226,102,74,0.32)"},
        "user-dark": {"c0": "#632f23", "c1": "#4b241c", "edge": "#3a1b15", "text": "#fff3ea", "muted": "#f3c9b4", "fallback": "#56291f", "border": "rgba(251,166,110,0.32)"},
        "bot-light": {"c0": "#fff9f5", "c1": "#fff1e8", "edge": "#fad9cb", "text": "#3a2018", "muted": "#7b4d3d", "fallback": "#fff3eb", "border": "rgba(222,128,96,0.25)"},
        "bot-dark": {"c0": "#2d1b17", "c1": "#241715", "edge": "#1a0f0e", "text": "#fceee6", "muted": "#e5c0ae", "fallback": "#281915", "border": "rgba(253,186,116,0.22)"},
    },
}


def render_surface(spec: dict, seed: int) -> np.ndarray:
    w, h = 960, 480
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x = xx / (w - 1)
    y = yy / (h - 1)

    diag = np.clip(0.62 * x + 0.38 * y, 0.0, 1.0)
    col = mix_linear(hex_rgb(spec["c0"]), hex_rgb(spec["c1"]), diag * 0.85)

    r = np.sqrt(((x - 0.46) / 0.86) ** 2 + ((y - 0.42) / 0.92) ** 2)
    rim = smoothstep(0.52, 1.45, r) * 0.42
    col = mix_linear(col, hex_rgb(spec["edge"]), rim)

    sheen = np.exp(-(((x - 0.26) / 0.42) ** 2 + ((y - 0.16) / 0.48) ** 2)) * 0.018
    col = linear_to_srgb(srgb_to_linear(col) * (1.0 + sheen[..., None]))

    rng = np.random.default_rng(seed)
    grain = rng.normal(0.0, 0.95, size=(h, w, 1))
    return np.rint(np.clip(col + grain, 0.0, 255.0)).astype(np.uint8)


# ============================================================================
# Enamel pin charm rendering (4x supersampled contours + uniform bezel rings)
# ============================================================================

S = 2048
CEN = S / 2.0


def new_mask() -> Image.Image:
    return Image.new("L", (S, S), 0)


def arr_of(im: Image.Image) -> np.ndarray:
    return np.asarray(im, dtype=np.float64) / 255.0


def ellipse_poly(cx: float, cy: float, rx: float, ry: float, deg: float = 0.0, n: int = 120) -> list[tuple[float, float]]:
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    pts = []
    for i in range(n):
        t = 2.0 * math.pi * i / n
        px, py = rx * math.cos(t), ry * math.sin(t)
        pts.append((cx + px * ca - py * sa, cy + px * sa + py * ca))
    return pts


def smooth_closed(pts: list[tuple[float, float]], per_seg: int = 14) -> list[tuple[float, float]]:
    out = []
    count = len(pts)
    for i in range(count):
        p0 = np.array(pts[(i - 1) % count], dtype=np.float64)
        p1 = np.array(pts[i], dtype=np.float64)
        p2 = np.array(pts[(i + 1) % count], dtype=np.float64)
        p3 = np.array(pts[(i + 2) % count], dtype=np.float64)
        for j in range(per_seg):
            t = j / per_seg
            t2, t3 = t * t, t * t * t
            q = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append((float(q[0]), float(q[1])))
    return out


def star_pts(cx: float, cy: float, r_out: float, r_in: float, n: int, deg: float = -90.0) -> list[tuple[float, float]]:
    pts = []
    for i in range(2 * n):
        r = r_out if i % 2 == 0 else r_in
        a = math.radians(deg) + i * math.pi / n
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def teardrop_pts(cx: float, cy: float, r: float, deg: float = 0.0) -> list[tuple[float, float]]:
    ctrl = [
        (0.0, -1.42), (0.46, -0.78), (0.86, -0.12), (0.96, 0.42),
        (0.66, 0.86), (0.0, 1.0), (-0.66, 0.86), (-0.96, 0.42),
        (-0.86, -0.12), (-0.46, -0.78),
    ]
    pts = smooth_closed([(cx + px * r, cy + py * r) for px, py in ctrl], 16)
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    return [(cx + (x - cx) * ca - (y - cy) * sa, cy + (x - cx) * sa + (y - cy) * ca) for x, y in pts]


def poly_mask(pts: list[tuple[float, float]]) -> np.ndarray:
    m = new_mask()
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return arr_of(m)


def smooth_poly_mask(ctrl: list[tuple[float, float]], per_seg: int = 12) -> np.ndarray:
    return poly_mask(smooth_closed(ctrl, per_seg))


def body_masks(
    contours: list[list[tuple[float, float]]],
    bezel_px: int = 92,
    factor: float = 0.87,
    inner_dy: float = 18.0,
) -> tuple[np.ndarray, np.ndarray]:
    """(outer_silhouette, inner_enamel) with strictly uniform bezel via Euclidean DT."""
    inner_bin = np.zeros((S, S), dtype=np.uint8)
    for pts in contours:
        ins = [
            (CEN + (x - CEN) * factor, CEN + (y - CEN) * factor + inner_dy)
            for x, y in pts
        ]
        cv2.fillPoly(inner_bin, [np.rint(ins).astype(np.int32)], 1)
    dt_out = cv2.distanceTransform(1 - inner_bin, cv2.DIST_L2, 5)
    dt_in = cv2.distanceTransform(inner_bin, cv2.DIST_L2, 5)
    inner_np = np.clip(dt_in - 0.5, 0.0, 1.0)
    outer_np = np.clip(bezel_px - dt_out + 0.5, 0.0, 1.0)
    return outer_np, inner_np


def morph_aa(mask_im: Image.Image, close_px: float, erode_px: float = 0.0) -> np.ndarray:
    """Smooth morphological close then erosion using fast distance transforms."""
    m = (np.asarray(mask_im, dtype=np.uint8) > 127).astype(np.uint8)
    if close_px > 0:
        dt_inv = cv2.distanceTransform(1 - m, cv2.DIST_L2, 5)
        m = (dt_inv <= close_px).astype(np.uint8)
        dt_m = cv2.distanceTransform(m, cv2.DIST_L2, 5)
        m = (dt_m > close_px).astype(np.uint8)
    dt_in = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    return np.clip(dt_in - erode_px, 0.0, 1.0)


def stroke_pair_aa(
    segments: list[tuple[tuple[float, float], tuple[float, float]]],
    outer_w: float,
    inner_w: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Draw round-capped vector segments at two widths for exact metallic bezels."""
    im_out = new_mask()
    im_in = new_mask()
    do, di = ImageDraw.Draw(im_out), ImageDraw.Draw(im_in)
    for (x0, y0), (x1, y1) in segments:
        do.line([(x0, y0), (x1, y1)], fill=255, width=int(round(outer_w)))
        di.line([(x0, y0), (x1, y1)], fill=255, width=int(round(inner_w)))
        for cx, cy, w, d in [(x0, y0, outer_w, do), (x1, y1, outer_w, do), (x0, y0, inner_w, di), (x1, y1, inner_w, di)]:
            r = w / 2.0
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    return arr_of(im_out), arr_of(im_in)


def grid_512() -> tuple[np.ndarray, np.ndarray]:
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float64)
    return xx / 511.0, yy / 511.0


def enamel_fill(c_hi: str, c_mid: str, c_lo: str) -> np.ndarray:
    x, y = grid_512()
    t = np.clip(0.56 * x + 0.44 * y, 0.0, 1.0)
    base = mix_linear(hex_rgb(c_hi), hex_rgb(c_mid), np.clip(t * 1.55, 0.0, 1.0))
    base = mix_linear(base, hex_rgb(c_lo), np.clip((t - 0.34) / 0.66, 0.0, 1.0) * 0.85)
    hl = np.exp(-(((x - 0.34) / 0.26) ** 2 + ((y - 0.25) / 0.22) ** 2)) * 0.13
    return linear_to_srgb(srgb_to_linear(base) * (1.0 + hl[..., None]))


def metal_fill(c_hi: str, c_mid: str, c_lo: str) -> np.ndarray:
    x, y = grid_512()
    t = np.clip(0.62 * x + 0.78 * y, 0.0, 1.0)
    c = mix_linear(hex_rgb(c_hi), hex_rgb(c_mid), smoothstep(0.0, 0.52, t))
    return mix_linear(c, hex_rgb(c_lo), smoothstep(0.48, 1.0, t))


def blend(dst: np.ndarray, src: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    a = np.clip(alpha, 0.0, 1.0)[..., None]
    return dst * (1.0 - a) + src * a


def solid(rgb_hex: str) -> np.ndarray:
    return np.broadcast_to(hex_rgb(rgb_hex), (512, 512, 3)).copy()


GOLD = ("#fff1c4", "#e8bc62", "#b5812e")
ROSE_GOLD = ("#ffe6d8", "#e5a78e", "#b56d55")
SILVER_ICE = ("#f5fcff", "#b9ddf7", "#759fc9")
CHAMPAGNE = ("#fff4da", "#e5c68a", "#ae8948")
COCOA_RIM = ("#b97c4b", "#7d4b28", "#4f2c14")
INDIGO_RIM = ("#7c83e8", "#464ca8", "#292d73")


def to_512(arr: np.ndarray) -> np.ndarray:
    im = Image.fromarray(np.rint(np.clip(arr, 0.0, 1.0) * 255).astype(np.uint8), mode="L")
    small = im.resize((512, 512), Image.Resampling.LANCZOS)
    return np.asarray(small, dtype=np.float64) / 255.0


def shift_512(alpha_512: np.ndarray, dx: float, dy: float) -> np.ndarray:
    im = Image.fromarray(np.rint(np.clip(alpha_512, 0.0, 1.0) * 255).astype(np.uint8), mode="L")
    moved = im.transform((512, 512), Image.Transform.AFFINE, (1, 0, -dx, 0, 1, -dy))
    return np.asarray(moved, dtype=np.float64) / 255.0


def pin_canvas(
    outer_np: np.ndarray,
    inner_np: np.ndarray,
    fill_rgb: np.ndarray,
    rim_colors: tuple[str, str, str] = GOLD,
) -> np.ndarray:
    """Compose RGB inside outer_np and alpha outside, with zero outer glow."""
    m_out = to_512(outer_np)
    m_in = to_512(inner_np)
    bevel_hi = np.clip(m_in - shift_512(m_in, 10, 16), 0.0, 1.0) * 0.50
    bevel_lo = np.clip(m_in - shift_512(m_in, 0, -12), 0.0, 1.0) * 0.14

    fill_eff = blend(fill_rgb.copy(), solid("#ffffff"), bevel_hi)
    fill_eff = blend(fill_eff, fill_eff * 0.72, bevel_lo)

    rgb = blend(metal_fill(*rim_colors), fill_eff, m_in)
    return np.dstack([np.clip(rgb, 0.0, 255.0), m_out * 255.0])


def crop_charm(rgba: np.ndarray) -> Image.Image:
    im = Image.fromarray(np.rint(rgba).astype(np.uint8), mode="RGBA")
    a = np.asarray(im, dtype=np.float64)[..., 3]
    ys, xs = np.where(a > 128.0)
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    pad = int(round(max(x1 - x0, y1 - y0) * 0.06))
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(511, x1 + pad), min(511, y1 + pad)
    arr = np.array(im.crop((x0, y0, x1 + 1, y1 + 1)), dtype=np.uint8)
    arr[arr[..., 3] < 40, 3] = 0
    arr[arr[..., 3] == 0, 0:3] = 0
    return Image.fromarray(arr, mode="RGBA")


def build_charms(style: str) -> tuple[Image.Image, Image.Image]:
    if style == "sakura":
        u_petals, b_petals = [], []
        for k in range(5):
            deg = -90 + k * 72
            rad = math.radians(deg)
            u_petals.append(ellipse_poly(CEN + 530 * math.cos(rad), CEN + 530 * math.sin(rad), 492, 415, deg))
            b_petals.append(ellipse_poly(CEN + 550 * math.cos(rad), CEN + 550 * math.sin(rad), 492, 412, deg))

        out_u, in_u = body_masks(u_petals, bezel_px=86, factor=0.86, inner_dy=18)
        rgba_u = pin_canvas(out_u, in_u, enamel_fill("#ffe3ee", "#f78cb8", "#e5508d"), GOLD)
        ring_m = np.clip(poly_mask(ellipse_poly(CEN, CEN, 265, 265)) - poly_mask(ellipse_poly(CEN, CEN, 190, 190)), 0.0, 1.0)
        rgb_u = blend(rgba_u[..., :3], metal_fill(*GOLD), to_512(ring_m))
        core = poly_mask(ellipse_poly(CEN, CEN, 182, 182))
        rgb_u = blend(rgb_u, enamel_fill("#ffb38a", "#fa7a7a", "#e04867"), to_512(core))
        for k in range(5):
            a = math.radians(-90 + k * 72)
            dot = poly_mask(ellipse_poly(CEN + 232 * math.cos(a), CEN + 232 * math.sin(a), 23, 23))
            rgb_u = blend(rgb_u, solid("#fff6db"), to_512(dot) * 0.95)
        rgba_u[..., :3] = rgb_u

        out_b, in_b = body_masks(b_petals, bezel_px=86, factor=0.86, inner_dy=18)
        rgba_b = pin_canvas(out_b, in_b, enamel_fill("#fff9f5", "#ffe2df", "#f7b8c6"), ROSE_GOLD)
        heart = poly_mask(ellipse_poly(CEN, CEN, 222, 222))
        rgba_b[..., :3] = blend(rgba_b[..., :3], enamel_fill("#ff8fa3", "#f43f5e", "#be123c"), to_512(heart))
        return crop_charm(rgba_u), crop_charm(rgba_b)

    if style == "starlight":
        cx1, cy1, r1 = CEN - 120, CEN + 70, 860
        cx2, cy2, r2 = CEN + 300, CEN - 155, 800
        out_d1, in_d1 = body_masks([ellipse_poly(cx1, cy1, r1, r1)], bezel_px=92, factor=0.88, inner_dy=18)
        out_d2, in_d2 = body_masks([ellipse_poly(cx2, cy2, r2, r2)], bezel_px=92, factor=0.88, inner_dy=18)
        out_c = np.clip(out_d1 - in_d2, 0.0, 1.0)
        in_c = np.clip(in_d1 - in_d2, 0.0, 1.0)

        out_s, in_s = body_masks([smooth_closed(star_pts(CEN + 525, CEN - 470, 405, 130, 4, -90), 12)], bezel_px=78, factor=0.85, inner_dy=12)
        out_all = np.maximum(out_c, out_s)
        rgba = pin_canvas(out_all, in_c, enamel_fill("#8b7ff0", "#5b4bc4", "#322a7d"), GOLD)
        rgba[..., :3] = blend(rgba[..., :3], enamel_fill("#fff4c8", "#f6cd64", "#db9c2c"), to_512(in_s))

        b_big = smooth_closed(star_pts(CEN - 110, CEN + 80, 880, 255, 4, -90), 12)
        b_small = smooth_closed(star_pts(CEN + 560, CEN - 540, 300, 92, 4, -90), 10)
        out_b, in_b = body_masks([b_big, b_small], bezel_px=84, factor=0.86, inner_dy=14)
        rgba_b = pin_canvas(out_b, in_b, enamel_fill("#fff8e2", "#f7d67e", "#e2a436"), INDIGO_RIM)
        return crop_charm(rgba), crop_charm(rgba_b)

    if style == "celadon":
        cloud_ctrl = [
            (CEN - 820, CEN + 360), (CEN - 880, CEN + 40), (CEN - 700, CEN - 210),
            (CEN - 360, CEN - 250), (CEN - 220, CEN - 560), (CEN + 120, CEN - 640),
            (CEN + 420, CEN - 450), (CEN + 520, CEN - 170), (CEN + 820, CEN - 110),
            (CEN + 930, CEN + 180), (CEN + 800, CEN + 430), (CEN + 420, CEN + 470),
            (CEN - 420, CEN + 470),
        ]
        cloud_im = new_mask()
        ImageDraw.Draw(cloud_im).polygon(smooth_closed(cloud_ctrl, 18), fill=255)
        out_u = morph_aa(cloud_im, close_px=12.0, erode_px=0.0)
        dt_in_u = cv2.distanceTransform((out_u > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
        in_u = np.clip(dt_in_u - 96.0 + 0.5, 0.0, 1.0)
        rgba_u = pin_canvas(out_u, in_u, enamel_fill("#d4f5e9", "#6acbb5", "#2f937f"), CHAMPAGNE)
        emblem_o = poly_mask(ellipse_poly(CEN, CEN + 50, 255, 255))
        emblem_i = poly_mask(ellipse_poly(CEN, CEN + 50, 182, 182))
        em_ring = np.clip(emblem_o - emblem_i, 0.0, 1.0) * in_u
        em_dot = poly_mask(ellipse_poly(CEN, CEN + 50, 92, 92)) * in_u
        gold_paint = solid("#f6dc9b")
        rgb_u = blend(rgba_u[..., :3], gold_paint, to_512(em_ring) * 0.92)
        rgb_u = blend(rgb_u, gold_paint, to_512(em_dot) * 0.95)
        rgba_u[..., :3] = rgb_u

        drop = teardrop_pts(CEN, CEN + 40, 820, 0)
        out_b, in_b = body_masks([drop], bezel_px=94, factor=0.88, inner_dy=20)
        rgba_b = pin_canvas(out_b, in_b, enamel_fill("#6ff2d8", "#17bea9", "#0e7c70"), GOLD)
        hl = poly_mask(ellipse_poly(CEN - 245, CEN - 40, 82, 165, -22))
        rgba_b[..., :3] = blend(rgba_b[..., :3], solid("#ecfeff"), to_512(hl) * to_512(in_b) * 0.78)
        return crop_charm(rgba_u), crop_charm(rgba_b)

    if style == "pet":
        im_u = new_mask()
        d_u = ImageDraw.Draw(im_u)
        d_u.polygon(ellipse_poly(CEN, CEN + 190, 830, 700, n=160), fill=255)
        d_u.polygon(smooth_closed([(CEN - 770, CEN - 80), (CEN - 710, CEN - 870), (CEN - 160, CEN - 450)], 18), fill=255)
        d_u.polygon(smooth_closed([(CEN + 770, CEN - 80), (CEN + 710, CEN - 870), (CEN + 160, CEN - 450)], 18), fill=255)
        out_u = morph_aa(im_u, close_px=62.0, erode_px=0.0)
        dt_in_cat = cv2.distanceTransform((out_u > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
        in_u = np.clip(dt_in_cat - 94.0 + 0.5, 0.0, 1.0)

        rgba_u = pin_canvas(out_u, in_u, enamel_fill("#fff2dc", "#f9cd96", "#eda561"), COCOA_RIM)
        rgb_u = rgba_u[..., :3]
        in_u_512 = to_512(in_u)
        for ear in [
            smooth_closed([(CEN - 615, CEN - 220), (CEN - 585, CEN - 680), (CEN - 300, CEN - 445)], 12),
            smooth_closed([(CEN + 615, CEN - 220), (CEN + 585, CEN - 680), (CEN + 300, CEN - 445)], 12),
        ]:
            rgb_u = blend(rgb_u, solid("#f2939e"), to_512(poly_mask(ear)) * in_u_512 * 0.85)
        for ex in (CEN - 300, CEN + 300):
            rgb_u = blend(rgb_u, solid("#3d2314"), to_512(poly_mask(ellipse_poly(ex, CEN + 155, 76, 96))))
            rgb_u = blend(rgb_u, solid("#ffffff"), to_512(poly_mask(ellipse_poly(ex - 24, CEN + 120, 24, 27))))
        nose = smooth_poly_mask([(CEN - 62, CEN + 308), (CEN + 62, CEN + 308), (CEN, CEN + 386)], 8)
        rgb_u = blend(rgb_u, solid("#e06377"), to_512(nose))
        im_m = new_mask()
        d_m = ImageDraw.Draw(im_m)
        d_m.arc([CEN - 135, CEN + 355, CEN - 3, CEN + 475], start=10, end=165, fill=255, width=24)
        d_m.arc([CEN + 3, CEN + 355, CEN + 135, CEN + 475], start=15, end=170, fill=255, width=24)
        rgb_u = blend(rgb_u, solid("#5a331d"), to_512(arr_of(im_m)) * 0.85)
        rgba_u[..., :3] = rgb_u

        toe_positions = [
            (CEN - 505, CEN - 330, 190, 238, -18),
            (CEN - 172, CEN - 555, 195, 246, -6),
            (CEN + 172, CEN - 555, 195, 246, 6),
            (CEN + 505, CEN - 330, 190, 238, 18),
        ]
        main_pad_ctrl = [
            (CEN - 565, CEN + 350), (CEN - 495, CEN + 40), (CEN - 225, CEN - 115),
            (CEN, CEN - 155), (CEN + 225, CEN - 115), (CEN + 495, CEN + 40),
            (CEN + 565, CEN + 350), (CEN + 340, CEN + 640), (CEN - 340, CEN + 640),
        ]
        im_b = new_mask()
        d_b = ImageDraw.Draw(im_b)
        for cx, cy, rx, ry, rot in toe_positions:
            d_b.polygon(ellipse_poly(cx, cy, rx + 88, ry + 88, rot), fill=255)
        d_b.polygon(smooth_closed(main_pad_ctrl, 16), fill=255)
        out_b = morph_aa(im_b, close_px=170.0, erode_px=0.0)
        dt_in_paw = cv2.distanceTransform((out_b > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
        in_b = np.clip(dt_in_paw - 90.0 + 0.5, 0.0, 1.0)

        rgba_b = pin_canvas(out_b, in_b, enamel_fill("#fff4e2", "#fce2c2", "#f1c592"), COCOA_RIM)
        bean_fill = enamel_fill("#fda4af", "#f43f5e", "#d91e4f")
        rgb_b = rgba_b[..., :3]
        for cx, cy, rx, ry, rot in toe_positions:
            bm = poly_mask(ellipse_poly(cx, cy, rx, ry, rot))
            rgb_b = blend(rgb_b, bean_fill, to_512(bm))
        mp_small = [(CEN + (x - CEN) * 0.92, CEN + 280 + (y - (CEN + 280)) * 0.92) for x, y in smooth_closed(main_pad_ctrl, 16)]
        rgb_b = blend(rgb_b, bean_fill, to_512(poly_mask(mp_small)))
        rgba_b[..., :3] = rgb_b
        return crop_charm(rgba_u), crop_charm(rgba_b)

    if style == "aurora":
        hex_out = star_pts(CEN, CEN, 960, 960, 6, deg=-90)
        out_u, in_u = body_masks([hex_out], bezel_px=92, factor=0.87, inner_dy=18)
        rgba_u = pin_canvas(out_u, in_u, enamel_fill("#c8eeff", "#43bdfa", "#6663e8"), SILVER_ICE)
        im_f = new_mask()
        d_f = ImageDraw.Draw(im_f)
        for k in range(6):
            a = math.radians(-90 + k * 60)
            p_out = (CEN + 830 * math.cos(a), CEN + 18 + 830 * math.sin(a))
            p_in = (CEN + 340 * math.cos(a), CEN + 18 + 340 * math.sin(a))
            d_f.line([p_in, p_out], fill=255, width=40)
        hex_in_o = poly_mask(star_pts(CEN, CEN + 18, 350, 350, 6, deg=-90))
        hex_in_i = poly_mask(star_pts(CEN, CEN + 18, 300, 300, 6, deg=-90))
        facet = np.clip(arr_of(im_f) + np.clip(hex_in_o - hex_in_i, 0.0, 1.0), 0.0, 1.0)
        rgba_u[..., :3] = blend(rgba_u[..., :3], solid("#f0faff"), to_512(facet) * to_512(in_u) * 0.82)
        c_dia = poly_mask(star_pts(CEN, CEN + 18, 195, 138, 4, deg=0))
        rgba_u[..., :3] = blend(rgba_u[..., :3], solid("#f5fdff"), to_512(c_dia) * 0.95)

        segs_b: list[tuple[tuple[float, float], tuple[float, float]]] = []
        for k in range(6):
            a = math.radians(k * 60)
            dx, dy = math.cos(a), math.sin(a)
            segs_b.append(((CEN + dx * 90.0, CEN + dy * 90.0), (CEN + dx * 905.0, CEN + dy * 905.0)))
            for rr in (470.0, 680.0):
                bx, by = CEN + dx * rr, CEN + dy * rr
                for sgn in (-1, 1):
                    ba = a + sgn * math.radians(42)
                    bdx, bdy = math.cos(ba), math.sin(ba)
                    blen = 245.0 if rr < 500 else 172.0
                    segs_b.append(((bx, by), (bx + bdx * blen, by + bdy * blen)))
        out_b, in_b = stroke_pair_aa(segs_b, outer_w=106.0, inner_w=54.0)
        hex_o = poly_mask(star_pts(CEN, CEN, 295, 295, 6, deg=-90))
        hex_i = poly_mask(star_pts(CEN, CEN, 205, 205, 6, deg=-90))
        out_b = np.maximum(out_b, hex_o)
        in_b = np.maximum(in_b, hex_i)
        rgba_b = pin_canvas(out_b, in_b, enamel_fill("#67e8f9", "#06b6d4", "#0284c7"), SILVER_ICE)
        inner_core = poly_mask(star_pts(CEN, CEN, 122, 122, 6, deg=-90))
        rgba_b[..., :3] = blend(rgba_b[..., :3], enamel_fill("#e0f2fe", "#38bdf8", "#2563eb"), to_512(inner_core))
        return crop_charm(rgba_u), crop_charm(rgba_b)

    sun_ctrl = ellipse_poly(CEN, CEN - 40, 900, 900, n=160)
    out_u, in_u = body_masks([sun_ctrl], bezel_px=94, factor=0.88, inner_dy=20)
    rgba_u = pin_canvas(out_u, in_u, enamel_fill("#fde047", "#fb923c", "#f43f5e"), GOLD)
    rgb_u = rgba_u[..., :3]
    in_u_512 = to_512(in_u)
    for wy, half_h, amp in [(CEN + 230, 46, 44.0), (CEN + 445, 38, 34.0)]:
        xx = np.arange(S, dtype=np.float64)
        wave = wy + amp * np.sin((xx - CEN) / 190.0)
        y0 = np.floor(wave - half_h).astype(np.int64)[None, :]
        y1 = np.ceil(wave + half_h).astype(np.int64)[None, :]
        yy = np.arange(S)[:, None]
        band = ((yy >= y0) & (yy <= y1)).astype(np.float64)
        rgb_u = blend(rgb_u, metal_fill("#9a4322", "#6b2813", "#47180b"), to_512(band) * in_u_512 * 0.88)
    rgba_u[..., :3] = rgb_u

    fan_arc = []
    for i in range(180):
        t = math.radians(-162 + (144 * i) / 179)
        r = 930 * (1.0 + 0.032 * math.cos(7.0 * (t + math.pi / 2)))
        fan_arc.append((CEN + r * math.cos(t), CEN + 120 + r * math.sin(t)))
    shell_ctrl = smooth_closed(fan_arc + [(CEN + 185, CEN + 840), (CEN - 185, CEN + 840)], 5)
    out_b, in_b = body_masks([shell_ctrl], bezel_px=92, factor=0.88, inner_dy=20)
    rgba_b = pin_canvas(out_b, in_b, enamel_fill("#fff6ee", "#fed3d6", "#fc9c62"), CHAMPAGNE)
    im_r = new_mask()
    d_r = ImageDraw.Draw(im_r)
    hinge_y = CEN + 600
    for k in range(-2, 3):
        a = math.radians(-90 + k * 25)
        x0, y0 = CEN + 160 * math.cos(a), hinge_y + 160 * math.sin(a)
        x1, y1 = CEN + 1050 * math.cos(a), hinge_y + 1050 * math.sin(a)
        d_r.line([(x0, y0), (x1, y1)], fill=255, width=38)
    rgba_b[..., :3] = blend(
        rgba_b[..., :3],
        solid("#d95f59"),
        to_512(arr_of(im_r)) * to_512(in_b) * 0.45,
    )
    return crop_charm(rgba_u), crop_charm(rgba_b)


# ============================================================================
# Theme wallpapers (960 x 2079)
# ============================================================================

def render_tide() -> np.ndarray:
    w, h = 960, 2079
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x, y = xx / (w - 1), yy / (h - 1)
    col = mix_linear(hex_rgb("#e3eff7"), hex_rgb("#f1e6da"), y)
    for cx, cy, r, c, strength in [
        (0.18, 0.16, 0.52, "#9ed3f2", 0.66),
        (0.88, 0.38, 0.48, "#f6c4b2", 0.62),
        (0.22, 0.80, 0.55, "#f3d494", 0.48),
        (0.78, 0.86, 0.48, "#a6d7f0", 0.54),
    ]:
        d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)
        col = mix_linear(col, hex_rgb(c), np.clip(np.exp(-d2 * 1.6) * strength, 0.0, 1.0))
    edge = np.maximum(smoothstep(0.48, 1.12, np.abs(x - 0.5) * 2.0), smoothstep(0.60, 1.1, np.abs(y - 0.45) * 2.0))
    col = mix_linear(col, hex_rgb("#a8cbe0"), edge * 0.30)
    grain = np.random.default_rng(101).normal(0.0, 1.0, (h, w, 1))
    return np.rint(np.clip(col + grain, 0, 255)).astype(np.uint8)


def render_amber() -> np.ndarray:
    w, h = 960, 2079
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x, y = xx / (w - 1), yy / (h - 1)
    col = mix_linear(hex_rgb("#f6dab8"), hex_rgb("#f1cbb8"), y)
    for cx, cy, r, c, strength in [
        (0.80, 0.16, 0.50, "#f5a855", 0.68),
        (0.16, 0.40, 0.48, "#f79a90", 0.52),
        (0.26, 0.86, 0.52, "#f4bc3d", 0.48),
        (0.86, 0.78, 0.50, "#ef9258", 0.48),
    ]:
        d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)
        col = mix_linear(col, hex_rgb(c), np.clip(np.exp(-d2 * 1.5) * strength, 0.0, 1.0))
    edge = np.maximum(smoothstep(0.48, 1.12, np.abs(x - 0.5) * 2.0), smoothstep(0.60, 1.1, np.abs(y - 0.45) * 2.0))
    col = mix_linear(col, hex_rgb("#cf8d52"), edge * 0.28)
    grain = np.random.default_rng(102).normal(0.0, 1.0, (h, w, 1))
    return np.rint(np.clip(col + grain, 0, 255)).astype(np.uint8)


def add_stars(img: np.ndarray, n_stars: int, y_max: float, seed: int) -> np.ndarray:
    h, w, _ = img.shape
    rng = np.random.default_rng(seed)
    for i in range(n_stars):
        cx, cy = rng.uniform(0.03, 0.97) * w, rng.uniform(0.02, y_max) * h
        rad = float(rng.choice([0.85, 1.15, 1.5, 2.0], p=[0.42, 0.34, 0.19, 0.05]))
        alpha = float(rng.uniform(0.12, 0.44))
        x0, x1 = max(0, int(cx - 10)), min(w, int(cx + 11))
        y0, y1 = max(0, int(cy - 10)), min(h, int(cy + 11))
        gy, gx = np.mgrid[y0:y1, x0:x1].astype(np.float64)
        a = np.exp(-((gx - cx) ** 2 + (gy - cy) ** 2) / (rad * rad) * 1.6) * alpha
        tint = hex_rgb("#e8eeff") if i % 4 else hex_rgb("#fde6b8")
        img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1.0 - a[..., None]) + tint * a[..., None]
    return img


def render_dusk() -> np.ndarray:
    w, h = 960, 2079
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x, y = xx / (w - 1), yy / (h - 1)
    col = mix_linear(hex_rgb("#050917"), hex_rgb("#121532"), smoothstep(0.0, 0.65, y))
    col = mix_linear(col, hex_rgb("#22153b"), smoothstep(0.35, 0.95, y) * 0.78)
    for cx, cy, r, c, s in [
        (0.22, 0.18, 0.42, "#2b5cb8", 0.34),
        (0.84, 0.42, 0.46, "#7c3aed", 0.30),
        (0.50, 0.78, 0.50, "#1e3a8a", 0.24),
    ]:
        d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)
        col = mix_linear(col, hex_rgb(c), np.exp(-d2 * 1.8) * s)
    img = add_stars(col.copy(), 220, 0.82, 103)
    bottom = smoothstep(0.86, 1.0, y) * 0.45
    img = mix_linear(img, hex_rgb("#040712"), bottom)
    grain = np.random.default_rng(103).normal(0.0, 0.9, (h, w, 1))
    return np.rint(np.clip(img + grain, 0, 255)).astype(np.uint8)


def render_aurora_theme() -> np.ndarray:
    """Polar zenith perspective: soft auroral arcs with magnetic-field-aligned rays."""
    w, h = 960, 2079
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    x, y = xx / (w - 1), yy / (h - 1)

    col = mix_linear(hex_rgb("#030a16"), hex_rgb("#081d2d"), smoothstep(0.05, 0.72, y))
    col = mix_linear(col, hex_rgb("#030b15"), smoothstep(0.62, 1.0, y))

    pole_x, pole_y = 0.46, -0.14
    dx = (x - pole_x) * (w / h)
    dy = y - pole_y
    theta = np.arctan2(dx, dy)
    rad = np.sqrt(dx * dx + dy * dy)

    def theta_noise(freq: float, seed: int) -> np.ndarray:
        t = theta + math.pi
        n1 = value_noise_1d((t / (2 * math.pi)) * freq, seed)
        n2 = value_noise_1d((t / (2 * math.pi)) * freq * 2.0 + 17.0, seed + 31)
        return 0.62 * n1 + 0.38 * n2

    rays_broad = theta_noise(38.0, 41)
    rays_mid = theta_noise(110.0, 57)
    rays_fine = theta_noise(260.0, 73)
    ray_tex = np.clip(0.28 + 0.55 * rays_broad + 0.45 * rays_mid * rays_fine, 0.0, 1.45)

    curtains = [
        (0.54, 0.042, 2.2, 0.4, 0.15, 0.78),
        (0.68, 0.050, 1.8, 2.2, 0.17, 0.52),
        (0.43, 0.030, 2.8, 3.6, 0.12, 0.34),
    ]
    glow_lin = np.zeros((h, w, 3), dtype=np.float64)
    for base_r, amp, freq, ph, thick, gain in curtains:
        fold = base_r + amp * np.sin(freq * theta + ph) + amp * 0.5 * np.sin((freq * 2.3) * theta - ph * 0.7)
        # up > 0 above the fold (toward magnetic zenith): bright emerald lower hem -> teal -> violet upper fringe
        r_up = fold - rad
        hem = np.exp(-((r_up - thick * 0.05) / (thick * 0.13)) ** 2) * 0.40
        up = np.maximum(r_up, 0.0)
        body = np.exp(-up / thick) * smoothstep(-0.018, 0.016, r_up) * ray_tex
        h_frac = np.clip(up / (thick * 2.4), 0.0, 1.0)
        c_col = mix_linear(hex_rgb("#34f5b5"), hex_rgb("#19c8d4"), np.clip(h_frac * 1.9, 0.0, 1.0))
        c_col = mix_linear(c_col, hex_rgb("#7c68f0"), smoothstep(0.36, 1.0, h_frac) * 0.85)
        c_col = mix_linear(c_col, hex_rgb("#c858b8"), smoothstep(0.74, 1.0, h_frac) * 0.34)
        below_fade = np.exp(-np.maximum(-r_up, 0.0) / 0.045)
        glow_lin += srgb_to_linear(c_col) * ((hem * below_fade + body * 1.12) * gain)[..., None]

    sector = 1.0 - smoothstep(0.72, 1.34, np.abs(theta))
    glow_lin *= sector[..., None]
    glow_lin += srgb_to_linear(hex_rgb("#14b8a6")) * (np.exp(-((rad - 0.56) / 0.24) ** 2) * 0.042 * sector)[..., None]

    lin = srgb_to_linear(col) + glow_lin * 0.58
    out = linear_to_srgb(1.0 - np.exp(-lin * 1.32))

    x_blur = (ray_tex + np.roll(ray_tex, 16, axis=1) + np.roll(ray_tex, -16, axis=1)) / 3.0
    refl = np.exp(-((y - 0.80) / 0.046) ** 2) * (0.35 + 0.65 * x_blur) * 0.045
    out = mix_linear(out, hex_rgb("#2dd4bf"), refl)

    out = add_stars(out.copy(), 170, 0.55, 104)
    grain = np.random.default_rng(104).normal(0.0, 0.85, (h, w, 1))
    return np.rint(np.clip(out + grain, 0, 255)).astype(np.uint8)


# ============================================================================
# Main + WCAG verification
# ============================================================================

def main() -> None:
    failures: list[str] = []
    min_text_ratio = 999.0
    min_muted_ratio = 999.0

    seed = 1000
    for style, spec in SURFACES.items():
        sdir = BUBBLE_DIR / style
        sdir.mkdir(parents=True, exist_ok=True)
        for key in ("user-light", "user-dark", "bot-light", "bot-dark"):
            seed += 7
            s = spec[key]
            arr = render_surface(s, seed)
            out = sdir / f"{key}.jpg"
            Image.fromarray(arr, mode="RGB").save(out, quality=94, subsampling=0, optimize=True)
            reloaded = np.asarray(Image.open(out).convert("RGB"), dtype=np.float64)
            lum = rel_luminance(reloaded)
            tc_lum = float(rel_luminance(hex_rgb(s["text"])))
            mc_lum = float(rel_luminance(hex_rgb(s["muted"])))
            t_min = float(((np.maximum(lum, tc_lum) + 0.05) / (np.minimum(lum, tc_lum) + 0.05)).min())
            m_min = float(((np.maximum(lum, mc_lum) + 0.05) / (np.minimum(lum, mc_lum) + 0.05)).min())
            min_text_ratio = min(min_text_ratio, t_min)
            min_muted_ratio = min(min_muted_ratio, m_min)
            ok = t_min >= 7.0 and m_min >= 4.5
            print(f"{style:10s} {key:10s} text_min={t_min:5.2f} muted_min={m_min:5.2f} [{'OK' if ok else 'FAIL'}]", flush=True)
            if not ok:
                failures.append(f"{style}/{key}: text={t_min:.2f}, muted={m_min:.2f}")

        cu, cb = build_charms(style)
        cu.save(sdir / "charm-user.png", optimize=True)
        cb.save(sdir / "charm-bot.png", optimize=True)

    for name, fn in {
        "tide.jpg": render_tide,
        "amber.jpg": render_amber,
        "dusk.jpg": render_dusk,
        "aurora.jpg": render_aurora_theme,
    }.items():
        arr = fn()
        Image.fromarray(arr, mode="RGB").save(THEME_DIR / name, quality=92, optimize=True)
        print(f"theme {name:12s} mean_lum={float(rel_luminance(arr).mean()):.3f}", flush=True)

    print(f"\nGlobal minimum text contrast: {min_text_ratio:.2f}, muted contrast: {min_muted_ratio:.2f}", flush=True)
    if failures:
        raise SystemExit("Contrast check failed:\n" + "\n".join(failures))


if __name__ == "__main__":
    main()
