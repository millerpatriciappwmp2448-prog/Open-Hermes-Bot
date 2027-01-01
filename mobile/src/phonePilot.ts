import { Platform } from 'react-native';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
import * as SecureStore from 'expo-secure-store';
import { t } from './i18n';

export type PhonePilotEngineMode = 'auto' | 'trollvnc' | 'native';
export type PhonePilotResolvedEngine = 'trollvnc' | 'native' | 'auto';

export type PhonePilotConfig = {
  engineMode: PhonePilotEngineMode;
  vncHost: string;
  vncPort: number;
  vncPassword: string;
  maxSteps: number;
  stepDelayMs: number;
  maxLongEdge: number;
  jpegQuality: number;
  requireConfirmSensitive: boolean;
  allowTouch: boolean;
  allowTypeText: boolean;
  allowOpenApp: boolean;
  allowSelfControl: boolean;
  isolateSession: boolean;
  enableOcr: boolean;
  smartSettle: boolean;
  floatingPiPBubble: boolean;
  autoReturnToHermes: boolean;
};

export const DEFAULT_PHONE_PILOT_CONFIG: PhonePilotConfig = {
  engineMode: 'auto',
  vncHost: '127.0.0.1',
  vncPort: 5901,
  vncPassword: '',
  maxSteps: 15,
  stepDelayMs: 1400,
  maxLongEdge: 960,
  jpegQuality: 0.72,
  requireConfirmSensitive: true,
  allowTouch: true,
  allowTypeText: true,
  allowOpenApp: true,
  allowSelfControl: false,
  isolateSession: true,
  enableOcr: true,
  smartSettle: true,
  floatingPiPBubble: true,
  autoReturnToHermes: true,
};

export type PhonePilotProbeResult = {
  recommendedEngine: PhonePilotResolvedEngine;
  trollvnc: {
    ok: boolean;
    width?: number;
    height?: number;
    serverName?: string;
    latencyMs?: number;
    error?: string;
  };
  native: {
    captureReady: boolean;
    hidReady: boolean;
    launchReady: boolean;
    screenWidth?: number;
    screenHeight?: number;
    captureDetail?: string;
    hidDetail?: string;
    launchDetail?: string;
  };
};

export type PhonePilotOcrElement = {
  text: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  confidence?: number;
};

export type PhonePilotCaptureResult = {
  ok: boolean;
  engine: PhonePilotResolvedEngine;
  width?: number;
  height?: number;
  imageWidth?: number;
  imageHeight?: number;
  jpegBase64?: string;
  orientation?: string;
  frameGrid?: string;
  ocrElements?: PhonePilotOcrElement[];
  ocrLatencyMs?: number;
  latencyMs?: number;
  serverName?: string;
  error?: string;
};

export type PhonePilotSettleResult = {
  ok: boolean;
  settled: boolean;
  changed: boolean;
  elapsedMs: number;
  probes: number;
  frame?: PhonePilotCaptureResult;
};

export type PhonePilotExecResult = {
  ok: boolean;
  engine: PhonePilotResolvedEngine;
  detail?: string;
  latencyMs?: number;
  error?: string;
};

export type PhonePilotKeyName =
  | 'home'
  | 'lock'
  | 'enter'
  | 'backspace'
  | 'escape'
  | 'tab'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'app_switcher'
  | 'select_all'
  | 'copy'
  | 'paste';

export type PhonePilotAction =
  | { type: 'tap'; x: number; y: number }
  | { type: 'tap_text'; text: string; scrollIfMissing?: boolean }
  | { type: 'double_tap'; x: number; y: number }
  | { type: 'long_press'; x: number; y: number; durationMs?: number }
  | { type: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
  | { type: 'type_text'; text: string; submit?: boolean }
  | { type: 'press_key'; key: PhonePilotKeyName }
  | { type: 'open_app'; app: string }
  | { type: 'wait'; durationMs?: number }
  | { type: 'ask_user'; reason: string }
  | { type: 'done'; summary: string }
  | { type: 'fail'; reason: string };

export type ParsedPilotTurn = {
  thought: string;
  action: PhonePilotAction;
  rawText: string;
  parseWarning?: string;
};

export type PhonePilotStepRecord = {
  step: number;
  at: number;
  engine: PhonePilotResolvedEngine;
  screenWidth?: number;
  screenHeight?: number;
  screenshotBase64?: string;
  thought: string;
  action: PhonePilotAction;
  actionLabel: string;
  execOk: boolean;
  execDetail?: string;
  error?: string;
  durationMs?: number;
};

type HermesPilotNativeModule = {
  probeEngines(config: Record<string, unknown>): Promise<PhonePilotProbeResult>;
  captureScreen(config: Record<string, unknown>): Promise<PhonePilotCaptureResult>;
  waitForScreenSettle(
    config: Record<string, unknown>,
    baselineGrid: string,
    timeoutMs: number,
    quietMs: number,
  ): Promise<PhonePilotSettleResult>;
  executeAction(config: Record<string, unknown>, action: Record<string, unknown>): Promise<PhonePilotExecResult>;
  startBackgroundKeepAlive(): Promise<boolean>;
  stopBackgroundKeepAlive(): Promise<boolean>;
  notifyPilotEvent(title: string, body: string, requiresUserAction: boolean): Promise<boolean>;
  startFloatingBubble(title: string, detail: string, state: string): Promise<boolean>;
  updateFloatingBubble(title: string, detail: string, state: string): Promise<boolean>;
  stopFloatingBubble(): Promise<boolean>;
};

type HermesPilotEvents = {
  onPilotPiPStopRequested: (payload: { reason?: string }) => void;
};

const unavailableError = 'Phone Pilot native module is only available on iOS.';

const fallbackNativeModule: HermesPilotNativeModule = {
  probeEngines: async () => ({
    recommendedEngine: 'trollvnc',
    trollvnc: { ok: false, error: unavailableError },
    native: {
      captureReady: false,
      hidReady: false,
      launchReady: false,
      captureDetail: unavailableError,
      hidDetail: unavailableError,
      launchDetail: unavailableError,
    },
  }),
  captureScreen: async () => ({ ok: false, engine: 'auto', error: unavailableError }),
  waitForScreenSettle: async () => ({ ok: false, settled: false, changed: false, elapsedMs: 0, probes: 0 }),
  executeAction: async () => ({ ok: false, engine: 'auto', error: unavailableError }),
  startBackgroundKeepAlive: async () => false,
  stopBackgroundKeepAlive: async () => false,
  notifyPilotEvent: async () => false,
  startFloatingBubble: async () => false,
  updateFloatingBubble: async () => false,
  stopFloatingBubble: async () => false,
};

let cachedNativeModule: HermesPilotNativeModule | null = null;
let cachedPilotEmitter: EventEmitter<HermesPilotEvents> | null = null;

export function getPilotNative(): HermesPilotNativeModule {
  if (cachedNativeModule) return cachedNativeModule;
  if (Platform.OS !== 'ios') {
    cachedNativeModule = fallbackNativeModule;
    return cachedNativeModule;
  }
  try {
    cachedNativeModule = requireNativeModule<HermesPilotNativeModule>('HermesPilot');
  } catch {
    cachedNativeModule = fallbackNativeModule;
  }
  return cachedNativeModule;
}

export function addPilotPiPStopListener(
  listener: HermesPilotEvents['onPilotPiPStopRequested'],
): { remove(): void } {
  if (Platform.OS !== 'ios') return { remove() {} };
  const mod = getPilotNative();
  if (mod === fallbackNativeModule) return { remove() {} };
  try {
    if (!cachedPilotEmitter) {
      cachedPilotEmitter = new EventEmitter<HermesPilotEvents>(
        mod as unknown as EventEmitter<HermesPilotEvents>,
      );
    }
    return cachedPilotEmitter.addListener('onPilotPiPStopRequested', listener);
  } catch {
    return { remove() {} };
  }
}

export const pilotNative: HermesPilotNativeModule = {
  probeEngines: config => getPilotNative().probeEngines(config),
  captureScreen: config => getPilotNative().captureScreen(config),
  waitForScreenSettle: (config, baselineGrid, timeoutMs, quietMs) =>
    getPilotNative().waitForScreenSettle?.(config, baselineGrid, timeoutMs, quietMs) ??
    fallbackNativeModule.waitForScreenSettle(config, baselineGrid, timeoutMs, quietMs),
  executeAction: (config, action) => getPilotNative().executeAction(config, action),
  startBackgroundKeepAlive: () => getPilotNative().startBackgroundKeepAlive(),
  stopBackgroundKeepAlive: () => getPilotNative().stopBackgroundKeepAlive(),
  notifyPilotEvent: (title, body, requiresUserAction) =>
    getPilotNative().notifyPilotEvent(title, body, requiresUserAction),
  startFloatingBubble: (title, detail, state) =>
    getPilotNative().startFloatingBubble?.(title, detail, state) ?? Promise.resolve(false),
  updateFloatingBubble: (title, detail, state) =>
    getPilotNative().updateFloatingBubble?.(title, detail, state) ?? Promise.resolve(false),
  stopFloatingBubble: () =>
    getPilotNative().stopFloatingBubble?.() ?? Promise.resolve(false),
};

const PILOT_CONFIG_STORAGE_KEY = 'hermes.mobile.phone-pilot-config.v1';
const PILOT_SESSION_STORAGE_PREFIX = 'hermes.phone.pilot.session.v1.';
const knownPilotSessionsByAccount = new Map<string, Set<string>>();

function pilotSessionStorageKey(accountId: string): string {
  const clean = String(accountId || '').trim().replace(/[^A-Za-z0-9._-]/g, '_');
  return `${PILOT_SESSION_STORAGE_PREFIX}${clean || 'default'}`;
}

export function registerPhonePilotSessionId(accountId: string, sessionId: string): void {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  if (!cleanAcc || !cleanSid) return;
  let set = knownPilotSessionsByAccount.get(cleanAcc);
  if (!set) {
    set = new Set<string>();
    knownPilotSessionsByAccount.set(cleanAcc, set);
  }
  set.add(cleanSid);
}

export function isPhonePilotSessionId(accountId: string, sessionId?: string | null): boolean {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  if (!cleanAcc || !cleanSid) return false;
  return Boolean(knownPilotSessionsByAccount.get(cleanAcc)?.has(cleanSid));
}

export function clearKnownPhonePilotSessions(accountId?: string): void {
  if (accountId) {
    knownPilotSessionsByAccount.delete(String(accountId).trim());
    return;
  }
  knownPilotSessionsByAccount.clear();
}

export async function loadPhonePilotSessionId(accountId: string): Promise<string> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc) return '';
  try {
    const stored = String((await SecureStore.getItemAsync?.(pilotSessionStorageKey(cleanAcc))) || '').trim();
    if (stored) registerPhonePilotSessionId(cleanAcc, stored);
    return stored;
  } catch {
    return '';
  }
}

export async function savePhonePilotSessionId(accountId: string, sessionId: string): Promise<void> {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  if (!cleanAcc || !cleanSid) return;
  registerPhonePilotSessionId(cleanAcc, cleanSid);
  try {
    await SecureStore.setItemAsync?.(pilotSessionStorageKey(cleanAcc), cleanSid);
  } catch {
    // Ignore storage unavailability in headless tests.
  }
}

export async function clearPhonePilotStoredSessionId(accountId: string): Promise<void> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc) return;
  clearKnownPhonePilotSessions(cleanAcc);
  try {
    await SecureStore.deleteItemAsync?.(pilotSessionStorageKey(cleanAcc));
  } catch {
    // Ignore storage unavailability in headless tests.
  }
}

export function isPhonePilotInternalPromptText(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean.includes('You are controlling an iPhone screen step-by-step via an attached screenshot.')) {
    return false;
  }
  return (
    clean.includes('Allowed action objects:') ||
    clean.includes('Progress: step ') ||
    clean.includes('User goal:')
  );
}

const PILOT_INTERNAL_ACTION_TYPES = new Set([
  'tap', 'click', 'press',
  'tap_text', 'taptext', 'click_text',
  'double_tap', 'doubletap', 'double_click',
  'long_press', 'longpress', 'hold',
  'swipe', 'scroll', 'drag',
  'type_text', 'type', 'input', 'paste_text',
  'press_key', 'key', 'home',
  'open_app', 'launch_app', 'launch', 'open',
  'wait', 'sleep',
  'ask_user', 'confirm', 'need_user',
  'done', 'complete', 'completed', 'finish',
  'fail', 'failed', 'error',
]);

export function isPhonePilotInternalReplyText(text: string): boolean {
  let clean = String(text || '').trim();
  if (!clean) return false;
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(clean);
  if (fenced) clean = fenced[1].trim();
  if (!clean.startsWith('{') || !clean.endsWith('}')) return false;
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const obj = parsed as Record<string, unknown>;
    const hasThought =
      typeof obj.thought === 'string' ||
      typeof obj.reasoning === 'string' ||
      typeof obj.observation === 'string';
    if (!hasThought) return false;
    const action = obj.action;
    if (!action || typeof action !== 'object' || Array.isArray(action)) return false;
    const rawType = String((action as Record<string, unknown>).type || '').trim().toLowerCase();
    return PILOT_INTERNAL_ACTION_TYPES.has(rawType);
  } catch {
    return false;
  }
}

export function isPhonePilotInternalMessage(role: 'user' | 'assistant', text: string): boolean {
  return role === 'user'
    ? isPhonePilotInternalPromptText(text)
    : isPhonePilotInternalReplyText(text);
}

export function sanitizePhonePilotConfig(raw?: Partial<PhonePilotConfig> | null): PhonePilotConfig {
  const mode = raw?.engineMode === 'trollvnc' || raw?.engineMode === 'native' || raw?.engineMode === 'auto'
    ? raw.engineMode
    : DEFAULT_PHONE_PILOT_CONFIG.engineMode;
  const host = String(raw?.vncHost ?? DEFAULT_PHONE_PILOT_CONFIG.vncHost).trim() || DEFAULT_PHONE_PILOT_CONFIG.vncHost;
  const portNum = Number(raw?.vncPort ?? DEFAULT_PHONE_PILOT_CONFIG.vncPort);
  const vncPort = Number.isFinite(portNum) ? Math.max(1, Math.min(65535, Math.round(portNum))) : DEFAULT_PHONE_PILOT_CONFIG.vncPort;
  const stepsNum = Number(raw?.maxSteps ?? DEFAULT_PHONE_PILOT_CONFIG.maxSteps);
  const maxSteps = Number.isFinite(stepsNum) ? Math.max(1, Math.min(40, Math.round(stepsNum))) : DEFAULT_PHONE_PILOT_CONFIG.maxSteps;
  const delayNum = Number(raw?.stepDelayMs ?? DEFAULT_PHONE_PILOT_CONFIG.stepDelayMs);
  const stepDelayMs = Number.isFinite(delayNum) ? Math.max(400, Math.min(5000, Math.round(delayNum))) : DEFAULT_PHONE_PILOT_CONFIG.stepDelayMs;
  const edgeNum = Number(raw?.maxLongEdge ?? DEFAULT_PHONE_PILOT_CONFIG.maxLongEdge);
  const maxLongEdge = Number.isFinite(edgeNum) ? Math.max(480, Math.min(1440, Math.round(edgeNum))) : DEFAULT_PHONE_PILOT_CONFIG.maxLongEdge;
  const qualNum = Number(raw?.jpegQuality ?? DEFAULT_PHONE_PILOT_CONFIG.jpegQuality);
  const jpegQuality = Number.isFinite(qualNum) ? Math.max(0.4, Math.min(0.92, qualNum)) : DEFAULT_PHONE_PILOT_CONFIG.jpegQuality;
  return {
    engineMode: mode,
    vncHost: host,
    vncPort,
    vncPassword: String(raw?.vncPassword ?? ''),
    maxSteps,
    stepDelayMs,
    maxLongEdge,
    jpegQuality,
    requireConfirmSensitive: raw?.requireConfirmSensitive !== false,
    allowTouch: raw?.allowTouch !== false,
    allowTypeText: raw?.allowTypeText !== false,
    allowOpenApp: raw?.allowOpenApp !== false,
    allowSelfControl: raw?.allowSelfControl === true,
    isolateSession: raw?.isolateSession !== false,
    enableOcr: raw?.enableOcr !== false,
    smartSettle: raw?.smartSettle !== false,
    floatingPiPBubble: raw?.floatingPiPBubble !== false,
    autoReturnToHermes: raw?.autoReturnToHermes !== false,
  };
}

export async function loadPhonePilotConfig(): Promise<PhonePilotConfig> {
  try {
    const raw = await SecureStore.getItemAsync?.(PILOT_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_PHONE_PILOT_CONFIG;
    return sanitizePhonePilotConfig(JSON.parse(raw) as Partial<PhonePilotConfig>);
  } catch {
    return DEFAULT_PHONE_PILOT_CONFIG;
  }
}

export async function savePhonePilotConfig(config: PhonePilotConfig): Promise<PhonePilotConfig> {
  const clean = sanitizePhonePilotConfig(config);
  try {
    await SecureStore.setItemAsync?.(PILOT_CONFIG_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage unavailability in headless tests.
  }
  return clean;
}

const APP_ALIAS_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/微信|wechat/i, 'com.tencent.xin'],
  [/支付宝|支付寶|alipay/i, 'com.alipay.iphoneclient'],
  [/淘宝|淘寶|taobao/i, 'com.taobao.taobao4iphone'],
  [/小红书|小紅書|xiaohongshu|rednote/i, 'com.xingin.discover'],
  [/抖音|douyin/i, 'com.ss.iphone.ugc.Aweme'],
  [/美团|美團|meituan/i, 'com.meituan.imeituan'],
  [/京东|京東|\bjd\b/i, 'com.360buy.jdmobile'],
  [/拼多多|\bpdd\b/i, 'com.xunmeng.pinduoduo'],
  [/哔哩哔哩|嗶哩嗶哩|b站|bilibili/i, 'tv.danmaku.bilianime'],
  [/高德地图|高德地圖|高德/i, 'com.autonavi.minimap'],
  [/百度地图|百度地圖/i, 'com.baidu.map'],
  [/知乎/i, 'com.zhihu.ios'],
  [/微博/i, 'com.sina.weibo'],
  [/设置|設置|設定|settings/i, 'com.apple.Preferences'],
  [/safari|浏览器|瀏覽器/i, 'com.apple.mobilesafari'],
  [/相册|相冊|相簿|photos/i, 'com.apple.mobileslideshow'],
  [/备忘录|備忘錄|notes/i, 'com.apple.mobilenotes'],
  [/日历|日曆/i, 'com.apple.mobilecal'],
  [/地图|地圖|maps/i, 'com.apple.Maps'],
  [/短信|信息|簡訊|訊息/i, 'com.apple.MobileSMS'],
  [/快捷指令|shortcuts/i, 'com.apple.shortcuts'],
  [/电话|電話/i, 'com.apple.mobilephone'],
  [/trollstore/i, 'com.opa334.TrollStore'],
  [/trollvnc/i, 'com.82flex.TrollVNC'],
  [/youtube|油管|油管视频/i, 'com.google.ios.youtube'],
  [/hermes(\s*bot)?|赫尔墨斯/i, 'com.hermesbot.mobile'],
  [/telegram|\btg\b|电报|電報/i, 'ph.telegra.Telegraph'],
  [/\bx\b|twitter|推特/i, 'com.atebits.Tweetie2'],
  [/spotify|声田/i, 'com.spotify.client'],
  [/instagram|\bins\b|\big\b/i, 'com.burbn.instagram'],
  [/whatsapp/i, 'net.whatsapp.WhatsApp'],
  [/tiktok/i, 'com.zhiliaoapp.musically'],
  [/chrome|谷歌浏览器/i, 'com.google.chrome.ios'],
  [/netflix|奈飞|網飛/i, 'com.netflix.Netflix'],
  [/chatgpt/i, 'com.openai.chat'],
  [/apple\s*music|苹果音乐|音樂/i, 'com.apple.Music'],
];

export function resolveAppTarget(rawTarget: string): string {
  const clean = String(rawTarget || '').trim();
  if (!clean) return '';
  if (clean.includes('://')) return clean;
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+){2,}$/.test(clean)) return clean;
  for (const [pattern, bundleId] of APP_ALIAS_RULES) {
    if (pattern.test(clean)) return bundleId;
  }
  return clean;
}

export function clampNormCoord(value: unknown, fallback = 500): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1000, Math.round(num)));
}

function normalizeMatchToken(raw: string): string {
  return String(raw || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Matches an OCR element by pipe-separated alternatives (e.g. "Battery | 电池 | 電池").
 * Prefers exact normalized matches first, then shortest substring match.
 */
export function matchOcrElement(
  elements: PhonePilotOcrElement[] | undefined,
  query: string,
): PhonePilotOcrElement | null {
  if (!Array.isArray(elements) || !elements.length) return null;
  const alternatives = String(query || '')
    .split('|')
    .map(part => normalizeMatchToken(part))
    .filter(Boolean);
  if (!alternatives.length) return null;

  for (const alt of alternatives) {
    const exact = elements.find(el => normalizeMatchToken(el.text) === alt);
    if (exact) return exact;
  }

  let bestContain: PhonePilotOcrElement | null = null;
  let bestLen = Infinity;
  for (const alt of alternatives) {
    if (alt.length < 2) continue;
    for (const el of elements) {
      const norm = normalizeMatchToken(el.text);
      if (norm.includes(alt) || (norm.length >= 2 && alt.includes(norm))) {
        if (norm.length < bestLen) {
          bestLen = norm.length;
          bestContain = el;
        }
      }
    }
  }
  return bestContain;
}

export function buildPhonePilotStepPrompt(opts: {
  task: string;
  step: number;
  maxSteps: number;
  screenWidth?: number;
  screenHeight?: number;
  ocrElements?: PhonePilotOcrElement[];
  history: PhonePilotStepRecord[];
  stuckHint?: string;
}): string {
  const recentHistory = opts.history.slice(-6).map(item => (
    `- Step ${item.step}: action=${JSON.stringify(item.action)} | result=${item.execOk ? (item.execDetail || 'ok') : `failed(${item.error || 'unknown'})`}`
  )).join('\n');

  const sizeInfo = opts.screenWidth && opts.screenHeight
    ? `${opts.screenWidth}x${opts.screenHeight}`
    : 'unknown';

  const ocrLines = Array.isArray(opts.ocrElements) && opts.ocrElements.length > 0
    ? opts.ocrElements
        .slice(0, 40)
        .map(el => `- "${String(el.text).replace(/"/g, "'")}" (${el.x}, ${el.y})`)
        .join('\n')
    : '';

  return [
    'You are controlling an iPhone screen step-by-step via an attached screenshot.',
    `User goal: ${opts.task}`,
    `Progress: step ${opts.step} of ${opts.maxSteps}. Screen pixel size: ${sizeInfo}.`,
    recentHistory ? `Recent actions:\n${recentHistory}` : 'Recent actions: none yet.',
    ...(opts.stuckHint ? ['', `STUCK RECOVERY ALERT: ${opts.stuckHint}`] : []),
    ...(ocrLines ? ['', 'On-screen OCR text elements (0-1000 center coords):', ocrLines] : []),
    '',
    'Coordinate system:',
    '- Normalized integer coordinates from 0 to 1000: (0, 0) is top-left, (1000, 1000) is bottom-right.',
    '',
    'Reply with STRICT JSON only (no markdown outside the JSON object, no extra prose):',
    '{"thought":"brief observation of current screen and next intent","action":{"type":"...","..."}}',
    '',
    'Allowed action objects:',
    '- {"type":"tap_text","text":"Battery | General","scrollIfMissing":true}  (PREFERRED for labeled rows/buttons; supports pipe-separated alternatives in the screen language, matches on-screen OCR precisely, and scrolls if needed)',
    '- {"type":"tap","x":500,"y":500}  (use for icon-only controls or exact OCR coordinates)',
    '- {"type":"double_tap","x":500,"y":500}',
    '- {"type":"long_press","x":500,"y":500,"durationMs":800}',
    '- {"type":"swipe","x1":500,"y1":760,"x2":500,"y2":260,"durationMs":380}',
    '- {"type":"type_text","text":"search keywords","submit":true}',
    '- {"type":"press_key","key":"home|app_switcher|enter|backspace|escape|select_all|copy|paste"}',
    '- {"type":"open_app","app":"com.tencent.xin or app name"}',
    '- {"type":"wait","durationMs":1200}',
    '- {"type":"ask_user","reason":"Explain what manual input is needed"}',
    '- {"type":"done","summary":"Final concise result for the user"}',
    '- {"type":"fail","reason":"Why the goal cannot be completed"}',
    '',
    'Strict safety & anti-loop rules:',
    '1. If you see a payment sheet, bank/transfer confirmation, password/Face ID prompt, SMS/OTP verification code, login screen, CAPTCHA/human-check slider, or irreversible delete confirmation, NEVER tap confirm or bypass it — ALWAYS return {"type":"ask_user","reason":"..."}.',
    '2. Prefer tap_text when tapping a visible labeled button or setting row; use tap(x, y) only for unlabeled icons or precise positions.',
    '3. To type into a text field, first tap the input field if not focused, then on the next step use type_text.',
    '4. If the screen shows the target goal is already achieved, immediately return {"type":"done","summary":"..."}.',
    '5. Avoid repeating the exact same tap twice if the screen did not change; try scrolling, open_app, or ask_user.',
    '6. If open_app did not leave the current app, do NOT repeat open_app again — use press_key {"key":"home"} and tap the target app icon, or return {"type":"ask_user","reason":"..."}.',
    '7. In video/media apps (e.g. YouTube, Bilibili), if a comments drawer, description panel, or bottom sheet covers the player, tap its close/X button or swipe DOWN (e.g. x1:500,y1:320 -> x2:500,y2:780) to dismiss it and reveal the video player — do NOT swipe up into more comments or give up with ask_user. Once the player is visible, tap the upper video area to reveal controls, then tap Play to resume.',
    '8. To return to Hermes Bot after finishing inside another app, call {"type":"open_app","app":"com.hermesbot.mobile"}.',
    '9. Never return ask_user merely because an app opened to an unexpected tab/comments/overlay; attempt to close the overlay, navigate back, or swipe first.',
  ].join('\n');
}

function extractJsonCandidates(rawText: string): string[] {
  const candidates: string[] = [];
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return candidates;
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = null;
  while ((match = fenceMatch.exec(trimmed)) !== null) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  candidates.push(trimmed);

  // Balanced brace scan for embedded JSON objects in prose replies.
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < trimmed.length; j += 1) {
      const ch = trimmed[j];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          candidates.push(trimmed.slice(i, j + 1));
          break;
        }
      }
    }
  }
  return candidates;
}

const VALID_KEYS = new Set<PhonePilotKeyName>([
  'home',
  'lock',
  'enter',
  'backspace',
  'escape',
  'tab',
  'up',
  'down',
  'left',
  'right',
  'app_switcher',
  'select_all',
  'copy',
  'paste',
]);

function normalizePilotActionObject(raw: Record<string, any>): PhonePilotAction | null {
  const rawType = String(raw.type || raw.action || raw.op || '').trim().toLowerCase();
  switch (rawType) {
    case 'tap':
    case 'click':
    case 'press':
      return {
        type: 'tap',
        x: clampNormCoord(raw.x ?? raw.cx ?? raw.point?.[0], 500),
        y: clampNormCoord(raw.y ?? raw.cy ?? raw.point?.[1], 500),
      };
    case 'tap_text':
    case 'taptext':
    case 'click_text': {
      const label = String(raw.text ?? raw.label ?? raw.target ?? '').trim();
      if (!label) return null;
      return {
        type: 'tap_text',
        text: label.slice(0, 80),
        scrollIfMissing: raw.scrollIfMissing !== false && raw.scroll_if_missing !== false,
      };
    }
    case 'double_tap':
    case 'doubletap':
    case 'double_click':
      return {
        type: 'double_tap',
        x: clampNormCoord(raw.x ?? raw.cx ?? raw.point?.[0], 500),
        y: clampNormCoord(raw.y ?? raw.cy ?? raw.point?.[1], 500),
      };
    case 'long_press':
    case 'longpress':
    case 'hold': {
      const dur = Number(raw.durationMs ?? raw.duration_ms ?? 750);
      return {
        type: 'long_press',
        x: clampNormCoord(raw.x ?? raw.cx ?? raw.point?.[0], 500),
        y: clampNormCoord(raw.y ?? raw.cy ?? raw.point?.[1], 500),
        durationMs: Number.isFinite(dur) ? Math.max(300, Math.min(3000, Math.round(dur))) : 750,
      };
    }
    case 'swipe':
    case 'scroll':
    case 'drag': {
      let x1 = raw.x1 ?? raw.startX ?? raw.start?.[0];
      let y1 = raw.y1 ?? raw.startY ?? raw.start?.[1];
      let x2 = raw.x2 ?? raw.endX ?? raw.end?.[0];
      let y2 = raw.y2 ?? raw.endY ?? raw.end?.[1];
      const dir = String(raw.direction || '').trim().toLowerCase();
      if ((x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) && dir) {
        if (dir === 'up') { x1 = 500; y1 = 740; x2 = 500; y2 = 260; }
        else if (dir === 'down') { x1 = 500; y1 = 260; x2 = 500; y2 = 740; }
        else if (dir === 'left') { x1 = 800; y1 = 500; x2 = 200; y2 = 500; }
        else if (dir === 'right') { x1 = 200; y1 = 500; x2 = 800; y2 = 500; }
      }
      const dur = Number(raw.durationMs ?? raw.duration_ms ?? 360);
      return {
        type: 'swipe',
        x1: clampNormCoord(x1, 500),
        y1: clampNormCoord(y1, 740),
        x2: clampNormCoord(x2, 500),
        y2: clampNormCoord(y2, 260),
        durationMs: Number.isFinite(dur) ? Math.max(160, Math.min(2000, Math.round(dur))) : 360,
      };
    }
    case 'type_text':
    case 'type':
    case 'input':
    case 'paste_text':
      return {
        type: 'type_text',
        text: String(raw.text ?? raw.value ?? ''),
        submit: raw.submit === true || raw.enter === true,
      };
    case 'press_key':
    case 'key': {
      const k = String(raw.key || raw.name || 'home').trim().toLowerCase() as PhonePilotKeyName;
      return {
        type: 'press_key',
        key: VALID_KEYS.has(k) ? k : 'home',
      };
    }
    case 'home':
      return { type: 'press_key', key: 'home' };
    case 'open_app':
    case 'launch_app':
    case 'launch':
    case 'open': {
      const target = String(raw.app ?? raw.bundleId ?? raw.bundle_id ?? raw.target ?? raw.name ?? '').trim();
      if (!target) return null;
      return { type: 'open_app', app: resolveAppTarget(target) };
    }
    case 'wait':
    case 'sleep': {
      const dur = Number(raw.durationMs ?? raw.duration_ms ?? 1200);
      return {
        type: 'wait',
        durationMs: Number.isFinite(dur) ? Math.max(200, Math.min(8000, Math.round(dur))) : 1200,
      };
    }
    case 'ask_user':
    case 'confirm':
    case 'need_user':
      return {
        type: 'ask_user',
        reason: String(raw.reason || raw.message || raw.summary || t('需要你本人确认或手动处理当前界面')).trim(),
      };
    case 'done':
    case 'complete':
    case 'completed':
    case 'finish':
      return {
        type: 'done',
        summary: String(raw.summary || raw.message || raw.result || t('任务已完成')).trim(),
      };
    case 'fail':
    case 'failed':
    case 'error':
      return {
        type: 'fail',
        reason: String(raw.reason || raw.message || raw.error || t('无法继续执行当前任务')).trim(),
      };
    default:
      return null;
  }
}

export function parseMusePilotAction(rawText: string): ParsedPilotTurn {
  const candidates = extractJsonCandidates(rawText);
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, any>;
      const thought = String(obj.thought || obj.reasoning || obj.observation || '').trim();
      const actionInput = obj.action && typeof obj.action === 'object' && !Array.isArray(obj.action)
        ? obj.action as Record<string, any>
        : obj;
      const normalized = normalizePilotActionObject(actionInput);
      if (normalized) {
        return { thought: thought || rawText.slice(0, 120), action: normalized, rawText };
      }
    } catch {
      // Try next candidate.
    }
  }
  const cleanSnippet = String(rawText || '').trim().slice(0, 180);
  return {
    thought: cleanSnippet || t('Muse 返回了非结构化回复'),
    action: {
      type: 'ask_user',
      reason: cleanSnippet
        ? t('Muse 未按动作指令格式返回，请查看说明后决定是否继续：{0}', { '0': cleanSnippet })
        : t('Muse 返回内容为空，请确认当前画面后重试或停止。'),
    },
    rawText,
    parseWarning: 'unstructured_reply',
  };
}

const SENSITIVE_TEXT_RE = /支付|付款|转账|红包|扣款|收银台|面容\s*id|指纹|输入密码|交易密码|解锁密码|验证码|人机验证|滑块|拼图|确认购买|立即支付|确认删除|注销账号|confirm\s+pay(ment)?|\bpayment\b|\bpay\s+now\b|checkout|transfer\s+money|wire\s+transfer|passcode|password|face\s*id|touch\s*id|verification\s*code|\botp\b|captcha|turnstile|recaptcha|delete\s+account/i;
const CAPTCHA_RE = /验证码|人机验证|滑块|拼图|captcha|turnstile|recaptcha|verify\s*you\s*are\s*human/i;

export function classifySensitivePilotAction(
  action: PhonePilotAction,
  thought = '',
): { sensitive: boolean; isCaptcha: boolean; reason: string } {
  if (action.type === 'ask_user') {
    const isCaptcha = CAPTCHA_RE.test(action.reason) || CAPTCHA_RE.test(thought);
    return { sensitive: true, isCaptcha, reason: action.reason };
  }
  if (action.type === 'done' || action.type === 'fail' || action.type === 'wait') {
    return { sensitive: false, isCaptcha: false, reason: '' };
  }
  if (action.type === 'press_key' && action.key === 'lock') {
    return {
      sensitive: true,
      isCaptcha: false,
      reason: t('Muse 请求锁屏，需要你确认后再继续。'),
    };
  }
  const combined = [
    thought,
    action.type === 'tap_text' ? action.text : '',
    action.type === 'type_text' ? action.text : '',
    action.type === 'open_app' ? action.app : '',
  ].join(' ');
  const isCaptcha = CAPTCHA_RE.test(combined);
  if (isCaptcha) {
    return {
      sensitive: true,
      isCaptcha: true,
      reason: t('检测到验证码或人机校验画面，请本人手动完成后再点“继续”。'),
    };
  }
  if (SENSITIVE_TEXT_RE.test(combined)) {
    return {
      sensitive: true,
      isCaptcha: false,
      reason: t('检测到涉及支付、密码或不可逆敏感操作，请本人确认后再继续。'),
    };
  }
  return { sensitive: false, isCaptcha: false, reason: '' };
}

export function checkPilotActionPermission(
  action: PhonePilotAction,
  config: PhonePilotConfig,
): { allowed: boolean; reason?: string } {
  if (
    action.type === 'tap' ||
    action.type === 'tap_text' ||
    action.type === 'double_tap' ||
    action.type === 'long_press' ||
    action.type === 'swipe'
  ) {
    if (config.allowTouch === false) {
      return {
        allowed: false,
        reason: t('已在操控权限中关闭「触控点击与滑动」'),
      };
    }
    return { allowed: true };
  }
  if (action.type === 'type_text' && config.allowTypeText === false) {
    return {
      allowed: false,
      reason: t('已在操控权限中关闭「文本输入与粘贴」'),
    };
  }
  if (action.type === 'press_key') {
    const key = String(action.key || '').trim().toLowerCase();
    if ((key === 'home' || key === 'app_switcher') && config.allowOpenApp === false) {
      return {
        allowed: false,
        reason: t('已在操控权限中关闭「打开与切换应用」'),
      };
    }
    return { allowed: true };
  }
  if (action.type === 'open_app') {
    if (config.allowOpenApp === false) {
      return {
        allowed: false,
        reason: t('已在操控权限中关闭「打开与切换应用」'),
      };
    }
    const targetLower = String(action.app || '').trim().toLowerCase();
    const resolvedTarget = resolveAppTarget(action.app).toLowerCase();
    const targetsSelf =
      targetLower.includes('com.hermesbot.mobile') ||
      resolvedTarget.includes('com.hermesbot.mobile') ||
      targetLower.startsWith('hermesbot://') ||
      targetLower === 'hermes' ||
      targetLower.includes('hermes bot');
    if (targetsSelf && config.allowSelfControl !== true) {
      return {
        allowed: false,
        reason: t('已在操控权限中关闭「操作 Hermes Bot 自身」'),
      };
    }
  }
  return { allowed: true };
}

export function formatPilotActionLabel(action: PhonePilotAction): string {
  switch (action.type) {
    case 'tap':
      return t('点击 ({0}, {1})', { '0': String(action.x), '1': String(action.y) });
    case 'tap_text':
      return t('点击「{0}」', { '0': action.text.slice(0, 24) });
    case 'double_tap':
      return t('双击 ({0}, {1})', { '0': String(action.x), '1': String(action.y) });
    case 'long_press':
      return t('长按 ({0}, {1})', { '0': String(action.x), '1': String(action.y) });
    case 'swipe':
      return t('滑动 ({0},{1}) → ({2},{3})', {
        '0': String(action.x1),
        '1': String(action.y1),
        '2': String(action.x2),
        '3': String(action.y2),
      });
    case 'type_text':
      return t('输入：{0}', { '0': action.text.slice(0, 24) });
    case 'press_key':
      return t('按键：{0}', { '0': action.key });
    case 'open_app':
      return t('打开：{0}', { '0': action.app });
    case 'wait':
      return t('等待 {0} ms', { '0': String(action.durationMs ?? 1200) });
    case 'ask_user':
      return t('等待本人处理');
    case 'done':
      return t('已完成');
    case 'fail':
      return t('执行中断');
  }
}
