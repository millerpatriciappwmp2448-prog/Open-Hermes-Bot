import {
  StyleSheet,
  type ImageStyle,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useAppearance } from './appearance';
import type { ThemeName } from './appearance';


/**
 * The app's palette and geometry, taken from the mockup (mockups/mobile.css)
 * and the desktop app's own tokens (src/styles.css). One place, so a screen
 * never invents a colour.
 */

const darkColors = {
  bg: '#1d1d1f',
  sidebar: '#19191b',
  divider: 'rgba(255,255,255,0.07)',
  hover: 'rgba(255,255,255,0.04)',
  active: '#27272a',
  field: '#262628',
  field2: '#353539',
  bubble: '#29292c',
  bean: '#303036',
  paper: '#f2efe5',
  text: '#f3f3f5',
  text2: '#9a9aa1',
  text3: '#96969e',
  green: '#3ecf8e',
  blue: '#2496e8',
  red: '#ff5f57',
  sheet: '#232326',
  sheet2: '#2b2b2f',
  card: '#2a2a2e',
  cardRaised: '#242427',
  line: 'rgba(255,255,255,0.075)',
  hairline: 'rgba(255,255,255,0.055)',
  border: 'rgba(255,255,255,0.14)',
  strongBorder: 'rgba(255,255,255,0.3)',
  selected: 'rgba(62,207,142,0.08)',
  selectedBorder: '#395c4b',
  warning: '#e4aa68',
  recording: '#2a2426',
  recordingButton: '#3a3234',
  recordingInk: '#f0b9b4',
  mention: 'rgba(28,27,25,0.09)',
  scrim: 'rgba(8,8,10,0.62)',
  handle: '#66666e',
};

/** The grey a body of text is allowed to be, from title to hint. */
const darkInk = {
  title: '#f4f4f6',
  body: '#ededf0',
  quiet: '#a1a1aa',
  quiet2: '#8c8c96',
  label: '#868691',
  faint: '#72727d',
  meta: '#7e7e89',
  onPaper: '#1c1b19',
  onPaperQuiet: '#59584f',
};

export const SPACE = {
  xxs: 2,
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  xl: 12,
  xxl: 16,
  xxxl: 20,
  section: 24,
} as const;

export const RADIUS = {
  xs: 4,
  sm: 8,
  md: 10,
  lg: 12,
  card: 14,
  sheetCard: 16,
  sheet: 30,
  pill: 99,
} as const;

export const TYPE = {
  micro: 9.5,
  badge: 10,
  caption: 11.5,
  bodySm: 12,
  body: 13,
  titleSm: 14.5,
  title: 15.5,
  heading: 18,
} as const;

export const MOTION = {
  dimIn: 140,
  dimOut: 100,
  sheetIn: 260,
  sheetOut: 180,
  slideOffset: 44,
  pressOpacity: 0.72,
  springDamping: 24,
  springStiffness: 260,
  springMass: 0.9,
} as const;

export const ACCENTS = {
  blue: '#2563eb',
  indigo: '#6366f1',
  violet: '#8b5cf6',
  pink: '#ec4899',
  orange: '#ea580c',
  amber: '#f59e0b',
  emerald: '#10b981',
  teal: '#0d9488',
  crimson: '#ef3340',
} as const;

export const SHADOWS = {
  sheet: {
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
  },
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
} as const;

export const TOKENS = {
  space: SPACE,
  radius: RADIUS,
  type: TYPE,
  motion: MOTION,
  accent: ACCENTS,
  shadow: SHADOWS,
} as const;

export type DesignTokens = typeof TOKENS;

export type BackdropAtmosphere = {
  gradient: readonly [string, string, string];
  orbs: readonly [
    { cx: string; cy: string; r: string; color: string; opacity: number },
    { cx: string; cy: string; r: string; color: string; opacity: number },
    { cx: string; cy: string; r: string; color: string; opacity: number },
  ];
  glassSurface: string;
  glassBorder: string;
  specularHighlight: string;
};

export type Palette = {
  C: typeof darkColors;
  INK: typeof darkInk;
  T: DesignTokens;
  atmosphere?: BackdropAtmosphere;
};
export const palettes: Record<ThemeName, Palette> = {
  dark: { C: darkColors, INK: darkInk, T: TOKENS },
  light: {
    C: {
      bg: '#ffffff', sidebar: '#ffffff', divider: 'rgba(13,14,16,0.07)',
      hover: 'rgba(13,14,16,0.035)', active: '#edeff2', field: '#f2f3f5',
      field2: '#e7e9ed', bubble: '#f2f3f5', bean: '#ecedf0', paper: '#0d0e10',
      text: '#0d0e10', text2: '#5b6069', text3: '#6c727c',
      green: '#15803d', blue: '#1d6ce0', red: '#d92d20',
      sheet: '#ffffff', sheet2: '#f6f7f9', card: '#f6f7f9', cardRaised: '#ffffff',
      line: 'rgba(13,14,16,0.08)', hairline: 'rgba(13,14,16,0.06)',
      border: 'rgba(13,14,16,0.13)', strongBorder: 'rgba(13,14,16,0.28)',
      selected: '#eaf7ef', selectedBorder: '#86d2a3', warning: '#a15c07',
      recording: '#fef2f2', recordingButton: '#fee2e2', recordingInk: '#b91c1c',
      mention: 'rgba(13,14,16,0.08)', scrim: 'rgba(13,14,16,0.28)', handle: '#c7cbd1',
    },
    INK: {
      title: '#0d0e10', body: '#18191c', quiet: '#565b64', quiet2: '#646a74',
      label: '#646a74', faint: '#7b818c', meta: '#737984',
      onPaper: '#ffffff', onPaperQuiet: '#d4d7dc',
    },
    T: TOKENS,
  },
  ivory: {
    C: {
      bg: '#faf7f0', sidebar: '#faf7f0', divider: 'rgba(71,52,25,0.10)',
      hover: 'rgba(137,101,46,0.05)', active: '#efe6d6', field: '#f0eade',
      field2: '#e8ddc9', bubble: '#eee7d9', bean: '#e9dfcd', paper: '#86612e',
      text: '#352e24', text2: '#736653', text3: '#827158',
      green: '#80602e', blue: '#956c33', red: '#a23d31',
      sheet: '#faf7f0', sheet2: '#f3ecdf', card: '#f3ecdf', cardRaised: '#fffdf8',
      line: 'rgba(111,82,39,0.13)', hairline: 'rgba(111,82,39,0.09)',
      border: 'rgba(111,82,39,0.22)', strongBorder: 'rgba(111,82,39,0.40)',
      selected: '#f3e8d2', selectedBorder: '#c6ab78', warning: '#86521d',
      recording: '#f4e6dc', recordingButton: '#ead7c9', recordingInk: '#8c4932',
      mention: 'rgba(255,255,255,0.13)', scrim: 'rgba(47,36,21,0.30)', handle: '#b5a589',
    },
    INK: {
      title: '#2b251c', body: '#352e24', quiet: '#6f624f', quiet2: '#7e705c',
      label: '#7d6e59', faint: '#91826d', meta: '#877863',
      onPaper: '#fffbf3', onPaperQuiet: '#f1e1c7',
    },
    T: TOKENS,
  },
  mist: {
    C: {
      bg: '#edf3fb', sidebar: '#eaf1fa', divider: 'rgba(25,53,94,0.085)',
      hover: 'rgba(25,53,94,0.04)', active: '#dde8f6', field: '#e6eef8',
      field2: '#d8e4f3', bubble: '#fbfdff', bean: '#e3ecf7', paper: '#172848',
      text: '#101d34', text2: '#42526d', text3: '#596a86',
      green: '#0b6e6e', blue: '#2259d4', red: '#c83232',
      sheet: '#f5f9fe', sheet2: '#eaf1fa', card: '#f8fbff', cardRaised: '#ffffff',
      line: 'rgba(26,53,91,0.10)', hairline: 'rgba(26,53,91,0.07)',
      border: 'rgba(26,53,91,0.16)', strongBorder: 'rgba(26,53,91,0.32)',
      selected: '#dff3f5', selectedBorder: '#5eb8c4', warning: '#9a5a12',
      recording: '#fbe9ec', recordingButton: '#f7d5dc', recordingInk: '#9f2842',
      mention: 'rgba(255,255,255,0.18)', scrim: 'rgba(15,28,48,0.28)', handle: '#9fb2cc',
    },
    INK: {
      title: '#0f1b2e', body: '#16243b', quiet: '#44546e', quiet2: '#556580',
      label: '#556580', faint: '#6e7f9a', meta: '#60718c',
      onPaper: '#f8fbff', onPaperQuiet: '#cde0f8',
    },
    T: TOKENS,
    atmosphere: {
      gradient: ['#eaf2fc', '#f2effb', '#faf3ee'],
      orbs: [
        { cx: '14%', cy: '10%', r: '48%', color: '#93c5fd', opacity: 0.30 },
        { cx: '88%', cy: '36%', r: '44%', color: '#b4a5f8', opacity: 0.24 },
        { cx: '28%', cy: '88%', r: '48%', color: '#fcd5b5', opacity: 0.24 },
      ],
      glassSurface: 'rgba(255,255,255,0.84)',
      glassBorder: 'rgba(255,255,255,0.94)',
      specularHighlight: 'rgba(255,255,255,0.96)',
    },
  },
  tide: {
    C: {
      bg: '#faf6ef', sidebar: '#f7f2e8', divider: 'rgba(62,48,32,0.09)',
      hover: 'rgba(62,48,32,0.045)', active: '#ede5d8', field: '#f1ebe1',
      field2: '#e7dfd1', bubble: '#fffdf9', bean: '#ede5d8', paper: '#1f242c',
      text: '#1f1e1b', text2: '#5a5347', text3: '#6f6659',
      green: '#0e6b5e', blue: '#265cc4', red: '#c24136',
      sheet: '#fcf9f3', sheet2: '#f3ece1', card: '#fdfaf4', cardRaised: '#fffdf9',
      line: 'rgba(62,48,32,0.10)', hairline: 'rgba(62,48,32,0.07)',
      border: 'rgba(62,48,32,0.16)', strongBorder: 'rgba(62,48,32,0.32)',
      selected: '#e9f2f7', selectedBorder: '#8db4d8', warning: '#9a5216',
      recording: '#fbeae6', recordingButton: '#f5d6cf', recordingInk: '#9c3026',
      mention: 'rgba(255,255,255,0.18)', scrim: 'rgba(31,30,27,0.28)', handle: '#b6a893',
    },
    INK: {
      title: '#1b1a17', body: '#24221e', quiet: '#5a5347', quiet2: '#6b6254',
      label: '#6b6254', faint: '#827768', meta: '#756b5d',
      onPaper: '#fffdf8', onPaperQuiet: '#d8dce3',
    },
    T: TOKENS,
    atmosphere: {
      gradient: ['#fbf8f1', '#eef3f9', '#fae9df'],
      orbs: [
        { cx: '18%', cy: '14%', r: '48%', color: '#a8cbe8', opacity: 0.34 },
        { cx: '84%', cy: '44%', r: '46%', color: '#f2b8a2', opacity: 0.28 },
        { cx: '26%', cy: '86%', r: '48%', color: '#f7d69e', opacity: 0.25 },
      ],
      glassSurface: 'rgba(255,253,249,0.86)',
      glassBorder: 'rgba(255,255,255,0.92)',
      specularHighlight: 'rgba(255,253,249,0.96)',
    },
  },
  dusk: {
    C: {
      bg: '#0c1024', sidebar: '#0a0e1f', divider: 'rgba(186,204,255,0.10)',
      hover: 'rgba(186,204,255,0.06)', active: '#1d2444', field: '#181e3b',
      field2: '#252d54', bubble: '#192140', bean: '#242b52', paper: '#e8eeff',
      text: '#f3f6ff', text2: '#a8b7d8', text3: '#8f9fc4',
      green: '#5eead4', blue: '#7dd3fc', red: '#fb7185',
      sheet: '#131832', sheet2: '#1b2242', card: '#161c38', cardRaised: '#1b2242',
      line: 'rgba(186,204,255,0.12)', hairline: 'rgba(186,204,255,0.08)',
      border: 'rgba(186,204,255,0.20)', strongBorder: 'rgba(199,210,254,0.38)',
      selected: 'rgba(94,234,212,0.12)', selectedBorder: '#3b8c8b', warning: '#fbbf24',
      recording: '#2d1a2c', recordingButton: '#3f223d', recordingInk: '#fda4af',
      mention: 'rgba(12,16,36,0.14)', scrim: 'rgba(4,6,18,0.68)', handle: '#5b6894',
    },
    INK: {
      title: '#f6f8ff', body: '#e9eefc', quiet: '#aebcd9', quiet2: '#95a5c7',
      label: '#93a3c7', faint: '#7686ad', meta: '#8797bc',
      onPaper: '#10152b', onPaperQuiet: '#4b5678',
    },
    T: TOKENS,
    atmosphere: {
      gradient: ['#070a1c', '#151233', '#23163c'],
      orbs: [
        { cx: '18%', cy: '14%', r: '48%', color: '#3b82f6', opacity: 0.30 },
        { cx: '86%', cy: '42%', r: '46%', color: '#a855f7', opacity: 0.26 },
        { cx: '32%', cy: '88%', r: '50%', color: '#f59e0b', opacity: 0.18 },
      ],
      glassSurface: 'rgba(23,28,54,0.74)',
      glassBorder: 'rgba(199,210,254,0.18)',
      specularHighlight: 'rgba(255,255,255,0.16)',
    },
  },
  jade: {
    C: {
      bg: '#0a1512', sidebar: '#08120f', divider: 'rgba(157,224,195,0.10)',
      hover: 'rgba(157,224,195,0.06)', active: '#172b25', field: '#11201b',
      field2: '#1b312a', bubble: '#152722', bean: '#1c332c', paper: '#e6f5ee',
      text: '#f0f7f4', text2: '#9dc0b3', text3: '#81a698',
      green: '#4be38a', blue: '#67d4f1', red: '#fb7185',
      sheet: '#0f1d18', sheet2: '#162923', card: '#11221d', cardRaised: '#152923',
      line: 'rgba(157,224,195,0.12)', hairline: 'rgba(157,224,195,0.08)',
      border: 'rgba(157,224,195,0.20)', strongBorder: 'rgba(167,243,208,0.36)',
      selected: 'rgba(75,227,138,0.12)', selectedBorder: '#2f8a64', warning: '#fbbf24',
      recording: '#2a1820', recordingButton: '#3c212c', recordingInk: '#fda4af',
      mention: 'rgba(10,21,18,0.14)', scrim: 'rgba(4,10,8,0.70)', handle: '#4b6e61',
    },
    INK: {
      title: '#f2faf6', body: '#e5f2ec', quiet: '#9dc0b3', quiet2: '#87ab9e',
      label: '#84a89b', faint: '#698a7e', meta: '#7a9e91',
      onPaper: '#091713', onPaperQuiet: '#3f5d52',
    },
    T: TOKENS,
    atmosphere: {
      gradient: ['#07110e', '#0d1e1a', '#09161c'],
      orbs: [
        { cx: '20%', cy: '14%', r: '48%', color: '#10b981', opacity: 0.26 },
        { cx: '84%', cy: '44%', r: '46%', color: '#2dd4bf', opacity: 0.20 },
        { cx: '30%', cy: '86%', r: '50%', color: '#38bdf8', opacity: 0.16 },
      ],
      glassSurface: 'rgba(18,36,31,0.78)',
      glassBorder: 'rgba(134,239,172,0.16)',
      specularHighlight: 'rgba(220,252,231,0.14)',
    },
  },
};

export function useTheme() {
  const appearance = useAppearance();
  const themeName: ThemeName = appearance.preference === 'system' ? appearance.scheme : appearance.preference;
  return { ...appearance, themeName, ...palettes[themeName] };
}

/** Precompute every palette once. Each consumer reacts without remounting. */
export function themedStyles<T extends Record<string, ViewStyle | TextStyle | ImageStyle>>(
  factory: (palette: Palette) => T,
  scale = true,
) {
  const build = scale ? createStyles<T> : StyleSheet.create<T>;
  const sheets = {
    light: build(factory(palettes.light)),
    dark: build(factory(palettes.dark)),
    ivory: build(factory(palettes.ivory)),
    mist: build(factory(palettes.mist)),
    tide: build(factory(palettes.tide)),
    dusk: build(factory(palettes.dusk)),
    jade: build(factory(palettes.jade)),
  };
  return function useStyles() {
    const theme = useTheme();
    return { ...theme, styles: sheets[theme.themeName] };
  };
}

/** The ios system font: the mockup asks for -apple-system, and this is it. */
export const FONT = {
  regular: undefined,
} as const;

/** Legacy mockup sizes are normalized to compact, readable native points.
 * Tiny labels keep an 11pt floor; regular body copy stops at 16pt. Titles
 * already use native point sizes and must not get enlarged a second time.
 * The OS remains free to apply Dynamic Type on top of these defaults.
 */
const TEXT_SCALE = 1.18;
const BOX_SCALE = 1.1;

function textFactor(size: number): number {
  if (size <= 0) return 1;
  if (size > 16) return 1;
  return Math.min(16, Math.max(11, size * TEXT_SCALE)) / size;
}

const TEXT_SIZE = /^(fontSize|lineHeight|letterSpacing)$/;
const BOX_SIZE =
  /^(width|height|minWidth|minHeight|maxWidth|maxHeight|padding|paddingTop|paddingBottom|paddingLeft|paddingRight|paddingHorizontal|paddingVertical|margin|marginTop|marginBottom|marginLeft|marginRight|marginHorizontal|marginVertical|gap|rowGap|columnGap|borderRadius|borderTopLeftRadius|borderTopRightRadius|borderBottomLeftRadius|borderBottomRightRadius|top|bottom|left|right)$/;

function scaled(key: string, value: unknown): unknown {
  if (typeof value !== 'number') return value;
  if (TEXT_SIZE.test(key)) return Math.round(value * textFactor(value) * 10) / 10;
  if (BOX_SIZE.test(key)) return Math.round(value * BOX_SCALE);
  return value;
}

/**
 * StyleSheet.create, with the scale applied. Percentages are left alone — a
 * width of "78%" is already a share of the screen, not a number of points.
 */
export function createStyles<
  T extends Record<string, ViewStyle | TextStyle | ImageStyle>,
>(styles: T): T {
  const out: Record<string, ViewStyle | TextStyle | ImageStyle> = {};
  for (const [name, style] of Object.entries(styles)) {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(style)) next[key] = scaled(key, value);
    if ('fontSize' in style && typeof style.fontSize === 'number') {
      const factor = textFactor(style.fontSize);
      if ('lineHeight' in style && typeof style.lineHeight === 'number') next.lineHeight = Math.round(style.lineHeight * factor * 10) / 10;
      if ('letterSpacing' in style) next.letterSpacing = style.letterSpacing;
    }
    out[name] = next as ViewStyle;
  }
  return StyleSheet.create(out) as T;
}

/** A face or an icon, scaled by the same box factor the layout uses. */
export function box(pts: number): number {
  return Math.round(pts * BOX_SCALE);
}
