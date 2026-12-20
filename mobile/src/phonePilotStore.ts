import { useSyncExternalStore } from 'react';
import { t } from './i18n';
import {
  addPilotPiPStopListener,
  DEFAULT_PHONE_PILOT_CONFIG,
  loadPhonePilotConfig,
  pilotNative,
  sanitizePhonePilotConfig,
  savePhonePilotConfig,
  type PhonePilotCaptureResult,
  type PhonePilotConfig,
  type PhonePilotExecResult,
  type PhonePilotProbeResult,
  type PhonePilotStepRecord,
} from './phonePilot';
import {
  defaultSleep,
  runPhonePilotTask,
  type PhonePilotPauseInfo,
  type PhonePilotStatus,
  type PhonePilotUserDecision,
} from './phonePilotRunner';

export type PhonePilotState = {
  hydrated: boolean;
  config: PhonePilotConfig;
  probing: boolean;
  probeResult: PhonePilotProbeResult | null;
  status: PhonePilotStatus;
  phaseText: string;
  activeAccountId: string;
  activeBotName: string;
  activeTask: string;
  summary: string;
  errorMessage: string;
  pauseInfo: PhonePilotPauseInfo | null;
  steps: PhonePilotStepRecord[];
  selfTestBusy: boolean;
  selfTestCountdown: number;
  selfTestCapture: PhonePilotCaptureResult | null;
  selfTestExec: PhonePilotExecResult | null;
};

let state: PhonePilotState = {
  hydrated: false,
  config: DEFAULT_PHONE_PILOT_CONFIG,
  probing: false,
  probeResult: null,
  status: 'idle',
  phaseText: '',
  activeAccountId: '',
  activeBotName: '',
  activeTask: '',
  summary: '',
  errorMessage: '',
  pauseInfo: null,
  steps: [],
  selfTestBusy: false,
  selfTestCountdown: 0,
  selfTestCapture: null,
  selfTestExec: null,
};

let activeAbortController: AbortController | null = null;
let pendingDecisionResolver: ((decision: PhonePilotUserDecision) => void) | null = null;
let hydratePromise: Promise<void> | null = null;
let pipStopSubscription: { remove(): void } | null = null;
const listeners = new Set<() => void>();

function ensurePiPStopListener(): void {
  if (pipStopSubscription) return;
  pipStopSubscription = addPilotPiPStopListener(() => {
    if (state.status === 'running' || state.status === 'waiting_user') {
      stopPhonePilotTask();
    }
  });
}

function emit(): void {
  for (const listener of listeners) {
    try { listener(); } catch { /* ignore */ }
  }
}

function setState(patch: Partial<PhonePilotState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getPhonePilotSnapshot(): PhonePilotState {
  return state;
}

export function subscribePhonePilot(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePhonePilot(): PhonePilotState {
  return useSyncExternalStore(subscribePhonePilot, getPhonePilotSnapshot, getPhonePilotSnapshot);
}

export async function hydratePhonePilotConfig(): Promise<void> {
  if (state.hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = loadPhonePilotConfig()
    .then(config => {
      setState({ hydrated: true, config });
    })
    .catch(() => {
      setState({ hydrated: true });
    })
    .finally(() => {
      hydratePromise = null;
    });
  return hydratePromise;
}

export async function updatePhonePilotConfig(patch: Partial<PhonePilotConfig>): Promise<PhonePilotConfig> {
  const merged = sanitizePhonePilotConfig({ ...state.config, ...patch });
  setState({ config: merged });
  return savePhonePilotConfig(merged);
}

export async function probePhonePilotEngines(): Promise<PhonePilotProbeResult> {
  setState({ probing: true });
  try {
    const res = await pilotNative.probeEngines(state.config);
    setState({ probing: false, probeResult: res });
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const fallback: PhonePilotProbeResult = {
      recommendedEngine: 'trollvnc',
      trollvnc: { ok: false, error: msg },
      native: { captureReady: false, hidReady: false, launchReady: false, captureDetail: msg },
    };
    setState({ probing: false, probeResult: fallback });
    return fallback;
  }
}

export async function startPhonePilotTask(opts: {
  accountId: string;
  botName?: string;
  task: string;
}): Promise<void> {
  const cleanTask = opts.task.trim();
  const cleanAcc = opts.accountId.trim();
  if (!cleanAcc) {
    setState({ status: 'error', errorMessage: t('请先选择或绑定一个 Muse 账号。') });
    return;
  }
  if (!cleanTask) {
    setState({ status: 'error', errorMessage: t('请输入想让 Muse 执行的操作指令。') });
    return;
  }

  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  if (pendingDecisionResolver) {
    pendingDecisionResolver('stop');
    pendingDecisionResolver = null;
  }

  const controller = new AbortController();
  activeAbortController = controller;
  ensurePiPStopListener();

  setState({
    status: 'running',
    phaseText: t('正在启动手机操控…'),
    activeAccountId: cleanAcc,
    activeBotName: opts.botName || 'Muse',
    activeTask: cleanTask,
    summary: '',
    errorMessage: '',
    pauseInfo: null,
    steps: [],
  });

  await runPhonePilotTask({
    accountId: cleanAcc,
    task: cleanTask,
    config: state.config,
    signal: controller.signal,
    callbacks: {
      onPhase: phaseText => setState({ phaseText }),
      onStatusChange: (status, pauseInfo) => setState({ status, pauseInfo: pauseInfo ?? null }),
      onStepRecorded: record => setState({ steps: [...state.steps, record] }),
      onFinish: result => {
        setState({
          status: result.status,
          summary: result.summary,
          errorMessage: result.error || '',
          pauseInfo: null,
          phaseText: '',
        });
      },
      waitForUserDecision: () =>
        new Promise<PhonePilotUserDecision>(resolve => {
          pendingDecisionResolver = decision => {
            pendingDecisionResolver = null;
            resolve(decision);
          };
          controller.signal.addEventListener(
            'abort',
            () => {
              if (pendingDecisionResolver) {
                const fn = pendingDecisionResolver;
                pendingDecisionResolver = null;
                fn('stop');
              }
            },
            { once: true },
          );
        }),
    },
  });

  if (activeAbortController === controller) {
    activeAbortController = null;
  }
}

export function resumePhonePilotTask(decision: PhonePilotUserDecision): void {
  if (pendingDecisionResolver) {
    const fn = pendingDecisionResolver;
    pendingDecisionResolver = null;
    fn(decision);
  }
}

export function stopPhonePilotTask(): void {
  if (pendingDecisionResolver) {
    const fn = pendingDecisionResolver;
    pendingDecisionResolver = null;
    fn('stop');
  }
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  void pilotNative.stopFloatingBubble().catch(() => false);
  void pilotNative.stopBackgroundKeepAlive().catch(() => false);
  setState({
    status: 'stopped',
    pauseInfo: null,
    phaseText: '',
    summary: state.summary || t('已手动停止手机操控'),
  });
}

export async function runCaptureSelfTest(): Promise<PhonePilotCaptureResult> {
  setState({ selfTestBusy: true, selfTestCountdown: 0 });
  try {
    const frame = await pilotNative.captureScreen(state.config);
    setState({ selfTestBusy: false, selfTestCapture: frame });
    return frame;
  } catch (err) {
    const frame: PhonePilotCaptureResult = {
      ok: false,
      engine: state.config.engineMode,
      error: err instanceof Error ? err.message : String(err),
    };
    setState({ selfTestBusy: false, selfTestCapture: frame });
    return frame;
  }
}

export async function runTouchSelfTest(): Promise<PhonePilotExecResult> {
  if (state.selfTestBusy) {
    return { ok: false, engine: state.config.engineMode, error: t('正在执行自检…') };
  }
  setState({ selfTestBusy: true, selfTestCountdown: 3, selfTestExec: null });
  for (let sec = 3; sec >= 1; sec -= 1) {
    setState({ selfTestCountdown: sec });
    await defaultSleep(1000);
  }
  setState({ selfTestCountdown: 0 });
  try {
    const res = await pilotNative.executeAction(state.config, { type: 'tap', x: 500, y: 500 });
    setState({ selfTestBusy: false, selfTestExec: res });
    return res;
  } catch (err) {
    const res: PhonePilotExecResult = {
      ok: false,
      engine: state.config.engineMode,
      error: err instanceof Error ? err.message : String(err),
    };
    setState({ selfTestBusy: false, selfTestExec: res });
    return res;
  }
}

export function clearPhonePilotHistory(): void {
  setState({ steps: [], summary: '', errorMessage: '' });
}
