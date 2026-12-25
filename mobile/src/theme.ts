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

export type BackdropMotif = 'ivory' | 'mist' | 'tide' | 'sakura' | 'dusk' | 'amber' | 'aurora' | 'celadon' | 'lavender';

export type BackdropAtmosphere = {
  motif: BackdropMotif;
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
      bg: '#fbf9f4', sidebar: '#f7f3eb', divider: 'rgba(148,116,60,0.11)',
      hover: 'rgba(184,146,78,0.06)', active: '#efe7d8', field: '#f3ede2',
      field2: '#e9e0cf', bubble: '#fffefc', bean: '#efe7d9', paper: '#755723',
      text: '#29231d', text2: '#665c50', text3: '#7a6f62',
      green: '#78581f', blue: '#8c6523', red: '#b83c34',
      sheet: '#fdfbf7', sheet2: '#f6f0e5', card: '#fefcf8', cardRaised: '#ffffff',
      line: 'rgba(148,116,60,0.14)', hairline: 'rgba(148,116,60,0.09)',
      border: 'rgba(168,132,68,0.22)', strongBorder: 'rgba(168,132,68,0.40)',
      selected: '#f8f1e1', selectedBorder: '#cfa962', warning: '#9a5a14',
      recording: '#fbeae6', recordingButton: '#f4d6ce', recordingInk: '#9c3329',
      mention: 'rgba(255,255,255,0.20)', scrim: 'rgba(41,35,29,0.26)', handle: '#c4b396',
    },
    INK: {
      title: '#241e19', body: '#2d2620', quiet: '#665c50', quiet2: '#756a5d',
      label: '#756a5d', faint: '#8c8072', meta: '#807466',
      onPaper: '#fffdf8', onPaperQuiet: '#f0dfbe',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'ivory',
      gradient: ['#fdfbf6', '#f9f3e6', '#fcf8ef'],
      orbs: [
        { cx: '16%', cy: '12%', r: '48%', color: '#e6c884', opacity: 0.30 },
        { cx: '84%', cy: '36%', r: '46%', color: '#f7e3b5', opacity: 0.28 },
        { cx: '26%', cy: '86%', r: '50%', color: '#f3d9c6', opacity: 0.20 },
      ],
      glassSurface: 'rgba(255,253,249,0.85)',
      glassBorder: 'rgba(184,146,78,0.16)',
      specularHighlight: 'rgba(255,254,250,0.98)',
    },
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
      motif: 'mist',
      gradient: ['#e6f1fe', '#f1ecfc', '#fbf2ec'],
      orbs: [
        { cx: '14%', cy: '10%', r: '50%', color: '#7dd3fc', opacity: 0.34 },
        { cx: '88%', cy: '36%', r: '46%', color: '#c4b5fd', opacity: 0.28 },
        { cx: '26%', cy: '88%', r: '50%', color: '#fdba74', opacity: 0.24 },
      ],
      glassSurface: 'rgba(255,255,255,0.84)',
      glassBorder: 'rgba(80,100,135,0.10)',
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
      motif: 'tide',
      gradient: ['#fcf8f0', '#ecf3fb', '#fbe8dc'],
      orbs: [
        { cx: '18%', cy: '14%', r: '48%', color: '#93c5fd', opacity: 0.34 },
        { cx: '84%', cy: '44%', r: '46%', color: '#f5b097', opacity: 0.28 },
        { cx: '26%', cy: '86%', r: '50%', color: '#f8d28c', opacity: 0.26 },
      ],
      glassSurface: 'rgba(255,253,249,0.86)',
      glassBorder: 'rgba(90,80,100,0.10)',
      specularHighlight: 'rgba(255,253,249,0.96)',
    },
  },
  sakura: {
    C: {
      bg: '#fdf2f6', sidebar: '#fbedf3', divider: 'rgba(118,38,76,0.09)',
      hover: 'rgba(164,54,104,0.05)', active: '#f6dde8', field: '#f8e6ee',
      field2: '#f0d6e3', bubble: '#fffcfe', bean: '#f4dce7', paper: '#682147',
      text: '#2d1423', text2: '#674256', text3: '#7d566c',
      green: '#0e6f65', blue: '#a82c68', red: '#c4324c',
      sheet: '#fff7fa', sheet2: '#faeaf1', card: '#fff8fb', cardRaised: '#ffffff',
      line: 'rgba(118,38,76,0.11)', hairline: 'rgba(118,38,76,0.075)',
      border: 'rgba(118,38,76,0.17)', strongBorder: 'rgba(118,38,76,0.34)',
      selected: '#fde4ef', selectedBorder: '#e58cb3', warning: '#9d5318',
      recording: '#fce4ea', recordingButton: '#f8cbd7', recordingInk: '#9c2243',
      mention: 'rgba(255,255,255,0.20)', scrim: 'rgba(45,20,35,0.28)', handle: '#cca0b4',
    },
    INK: {
      title: '#27101d', body: '#321827', quiet: '#674256', quiet2: '#7a5268',
      label: '#7a5268', faint: '#916a7f', meta: '#845d72',
      onPaper: '#fff9fb', onPaperQuiet: '#f5cde0',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'sakura',
      gradient: ['#fff3f7', '#fae8f5', '#f3ecff'],
      orbs: [
        { cx: '16%', cy: '12%', r: '48%', color: '#f9a8d4', opacity: 0.36 },
        { cx: '86%', cy: '34%', r: '46%', color: '#d8b4fe', opacity: 0.28 },
        { cx: '26%', cy: '86%', r: '50%', color: '#fecdd3', opacity: 0.34 },
      ],
      glassSurface: 'rgba(255,252,254,0.85)',
      glassBorder: 'rgba(140,70,105,0.11)',
      specularHighlight: 'rgba(255,255,255,0.97)',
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
      motif: 'dusk',
      gradient: ['#070a1c', '#151233', '#23163c'],
      orbs: [
        { cx: '18%', cy: '14%', r: '48%', color: '#3b82f6', opacity: 0.30 },
        { cx: '86%', cy: '42%', r: '46%', color: '#a855f7', opacity: 0.28 },
        { cx: '32%', cy: '88%', r: '50%', color: '#f59e0b', opacity: 0.20 },
      ],
      glassSurface: 'rgba(23,28,54,0.74)',
      glassBorder: 'rgba(199,210,254,0.20)',
      specularHighlight: 'rgba(255,255,255,0.16)',
    },
  },
  amber: {
    C: {
      bg: '#fff4ea', sidebar: '#fdeee0', divider: 'rgba(128,60,30,0.09)',
      hover: 'rgba(176,78,34,0.05)', active: '#f8e1d0', field: '#f8e8dc',
      field2: '#efd9c9', bubble: '#fffcf8', bean: '#f6e2d4', paper: '#6e2c1b',
      text: '#2e1710', text2: '#6b4333', text3: '#805746',
      green: '#0e6d5b', blue: '#b84a20', red: '#c4312d',
      sheet: '#fff8f1', sheet2: '#faece0', card: '#fff9f3', cardRaised: '#ffffff',
      line: 'rgba(128,60,30,0.11)', hairline: 'rgba(128,60,30,0.075)',
      border: 'rgba(128,60,30,0.17)', strongBorder: 'rgba(128,60,30,0.34)',
      selected: '#fde8d6', selectedBorder: '#e89d6c', warning: '#a14f0d',
      recording: '#fde6e2', recordingButton: '#f9ccc4', recordingInk: '#a12622',
      mention: 'rgba(255,255,255,0.20)', scrim: 'rgba(46,23,16,0.28)', handle: '#cca58f',
    },
    INK: {
      title: '#27120c', body: '#331b13', quiet: '#6b4333', quiet2: '#7d5443',
      label: '#7d5443', faint: '#966d5c', meta: '#875f4e',
      onPaper: '#fffaf5', onPaperQuiet: '#f5d2be',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'amber',
      gradient: ['#fff6eb', '#fee8da', '#fae6ec'],
      orbs: [
        { cx: '80%', cy: '14%', r: '50%', color: '#fdba74', opacity: 0.36 },
        { cx: '20%', cy: '38%', r: '46%', color: '#fda4af', opacity: 0.28 },
        { cx: '26%', cy: '86%', r: '48%', color: '#fcd34d', opacity: 0.28 },
      ],
      glassSurface: 'rgba(255,252,248,0.85)',
      glassBorder: 'rgba(130,75,40,0.11)',
      specularHighlight: 'rgba(255,255,255,0.97)',
    },
  },
  aurora: {
    C: {
      bg: '#08131f', sidebar: '#06101b', divider: 'rgba(148,236,220,0.10)',
      hover: 'rgba(148,236,220,0.06)', active: '#132838', field: '#0f2030',
      field2: '#1a3146', bubble: '#102234', bean: '#172e42', paper: '#dcfbf4',
      text: '#effcf9', text2: '#9ec4c8', text3: '#84aeb4',
      green: '#34d399', blue: '#38bdf8', red: '#fb7185',
      sheet: '#0d1b29', sheet2: '#142638', card: '#102030', cardRaised: '#15293c',
      line: 'rgba(148,236,220,0.12)', hairline: 'rgba(148,236,220,0.08)',
      border: 'rgba(148,236,220,0.20)', strongBorder: 'rgba(148,236,220,0.38)',
      selected: 'rgba(45,212,191,0.13)', selectedBorder: '#2ea89c', warning: '#fbbf24',
      recording: '#2a1a28', recordingButton: '#3b2436', recordingInk: '#fda4af',
      mention: 'rgba(8,19,31,0.16)', scrim: 'rgba(3,8,16,0.70)', handle: '#4b7382',
    },
    INK: {
      title: '#f2fdfb', body: '#e3f7f3', quiet: '#a1c6ca', quiet2: '#89b1b6',
      label: '#88b0b5', faint: '#6d949b', meta: '#7ca3aa',
      onPaper: '#091824', onPaperQuiet: '#385866',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'aurora',
      gradient: ['#040a16', '#08192a', '#06101b'],
      orbs: [
        { cx: '26%', cy: '22%', r: '48%', color: '#2dd4bf', opacity: 0.30 },
        { cx: '80%', cy: '40%', r: '46%', color: '#818cf8', opacity: 0.24 },
        { cx: '36%', cy: '86%', r: '48%', color: '#38bdf8', opacity: 0.22 },
      ],
      glassSurface: 'rgba(16,32,48,0.74)',
      glassBorder: 'rgba(148,236,220,0.20)',
      specularHighlight: 'rgba(255,255,255,0.15)',
    },
  },
  celadon: {
    C: {
      bg: '#f0f7f4', sidebar: '#ebf4f0', divider: 'rgba(22,72,58,0.085)',
      hover: 'rgba(22,72,58,0.04)', active: '#dfece6', field: '#e7f1ec',
      field2: '#dae8e1', bubble: '#fbfefc', bean: '#e3efe9', paper: '#1d4d42',
      text: '#132620', text2: '#436056', text3: '#59756b',
      green: '#0e7a5d', blue: '#1d6f8a', red: '#c43b42',
      sheet: '#f6fbf8', sheet2: '#ecf5f0', card: '#f9fdfb', cardRaised: '#ffffff',
      line: 'rgba(22,72,58,0.10)', hairline: 'rgba(22,72,58,0.065)',
      border: 'rgba(22,72,58,0.16)', strongBorder: 'rgba(22,72,58,0.30)',
      selected: '#ddf3ea', selectedBorder: '#68bfa2', warning: '#9a5a14',
      recording: '#fcebe9', recordingButton: '#f7d6d2', recordingInk: '#a02d2f',
      mention: 'rgba(255,255,255,0.20)', scrim: 'rgba(16,38,32,0.26)', handle: '#9cbcb0',
    },
    INK: {
      title: '#10211c', body: '#172b25', quiet: '#456157', quiet2: '#567369',
      label: '#567369', faint: '#6f8c82', meta: '#617e74',
      onPaper: '#f7fcf9', onPaperQuiet: '#cce5db',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'celadon',
      gradient: ['#eef8f3', '#f4fbf8', '#f5f6ee'],
      orbs: [
        { cx: '16%', cy: '12%', r: '48%', color: '#86efac', opacity: 0.28 },
        { cx: '84%', cy: '36%', r: '46%', color: '#6ee7b7', opacity: 0.24 },
        { cx: '26%', cy: '86%', r: '50%', color: '#fde68a', opacity: 0.20 },
      ],
      glassSurface: 'rgba(255,255,255,0.85)',
      glassBorder: 'rgba(42,102,84,0.10)',
      specularHighlight: 'rgba(255,255,255,0.97)',
    },
  },
  lavender: {
    C: {
      bg: '#f6f3fc', sidebar: '#f2eefb', divider: 'rgba(76,52,126,0.085)',
      hover: 'rgba(76,52,126,0.045)', active: '#e8e0f7', field: '#efeaf9',
      field2: '#e4dcf5', bubble: '#fdfcff', bean: '#ebe4f8', paper: '#4b3578',
      text: '#211834', text2: '#55486e', text3: '#6c5f86',
      green: '#127668', blue: '#5b4bd6', red: '#c63554',
      sheet: '#faf8fe', sheet2: '#f3eefb', card: '#fcfaff', cardRaised: '#ffffff',
      line: 'rgba(76,52,126,0.10)', hairline: 'rgba(76,52,126,0.068)',
      border: 'rgba(76,52,126,0.16)', strongBorder: 'rgba(76,52,126,0.32)',
      selected: '#ece4fb', selectedBorder: '#a78bfa', warning: '#9e5a16',
      recording: '#fce8ee', recordingButton: '#f8d0dd', recordingInk: '#9e2449',
      mention: 'rgba(255,255,255,0.20)', scrim: 'rgba(33,24,52,0.26)', handle: '#b5a6d0',
    },
    INK: {
      title: '#1c132e', body: '#261c3b', quiet: '#564970', quiet2: '#685b83',
      label: '#685b83', faint: '#81749b', meta: '#73668e',
      onPaper: '#fcfaff', onPaperQuiet: '#dfd4f6',
    },
    T: TOKENS,
    atmosphere: {
      motif: 'lavender',
      gradient: ['#f6f2ff', '#f3effd', '#fbf4fa'],
      orbs: [
        { cx: '18%', cy: '12%', r: '48%', color: '#c4b5fd', opacity: 0.30 },
        { cx: '84%', cy: '36%', r: '46%', color: '#a5b4fc', opacity: 0.24 },
        { cx: '26%', cy: '86%', r: '50%', color: '#f5d0fe', opacity: 0.24 },
      ],
      glassSurface: 'rgba(255,253,255,0.85)',
      glassBorder: 'rgba(98,74,148,0.10)',
      specularHighlight: 'rgba(255,255,255,0.97)',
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
    sakura: build(factory(palettes.sakura)),
    dusk: build(factory(palettes.dusk)),
    amber: build(factory(palettes.amber)),
    aurora: build(factory(palettes.aurora)),
    celadon: build(factory(palettes.celadon)),
    lavender: build(factory(palettes.lavender)),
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
