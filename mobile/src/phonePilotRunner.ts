import { t } from './i18n';
import {
  addMuseGatewayListener,
  cancelMuseChat,
  createMuseAccountSession,
  isMuseLazySessionId,
  MUSE_LAZY_SESSION_ID,
  museAssistantReplyAfterAck,
  museEventMessageId,
  museEventName,
  museEventPayload,
  museEventSessionId,
  museEventText,
  museEventUserMessageId,
  museJson,
  museNative,
  museNodeId,
  museStreamAck,
  museStreamAckError,
} from './museNative';
import { createLivenessWatchdog, MUSE_CHAT_CAPABILITIES } from './store/helpers';
import {
  buildPhonePilotStepPrompt,
  checkPilotActionPermission,
  classifySensitivePilotAction,
  clearKnownPhonePilotSessions,
  clearPhonePilotStoredSessionId,
  formatPilotActionLabel,
  loadPhonePilotSessionId,
  matchOcrElement,
  parseMusePilotAction,
  pilotNative,
  registerPhonePilotSessionId,
  savePhonePilotSessionId,
  type PhonePilotAction,
  type PhonePilotCaptureResult,
  type PhonePilotConfig,
  type PhonePilotExecResult,
  type PhonePilotResolvedEngine,
  type PhonePilotSettleResult,
  type PhonePilotStepRecord,
} from './phonePilot';

export type PhonePilotStatus =
  | 'idle'
  | 'running'
  | 'waiting_user'
  | 'done'
  | 'stopped'
  | 'error';

export type PhonePilotPauseInfo = {
  step: number;
  reason: string;
  isCaptcha: boolean;
  proposedAction: PhonePilotAction;
  thought: string;
  screenshotBase64?: string;
};

export type PhonePilotUserDecision = 'resume_after_manual' | 'execute_proposed' | 'stop';

export type PhonePilotRunnerDeps = {
  captureScreen?: (config: PhonePilotConfig) => Promise<PhonePilotCaptureResult>;
  waitForScreenSettle?: (
    config: PhonePilotConfig,
    baselineGrid: string,
    timeoutMs: number,
    quietMs: number,
  ) => Promise<PhonePilotSettleResult>;
  executeAction?: (config: PhonePilotConfig, action: PhonePilotAction) => Promise<PhonePilotExecResult>;
  startKeepAlive?: () => Promise<boolean>;
  stopKeepAlive?: () => Promise<boolean>;
  startFloatingBubble?: (title: string, detail: string, state: string) => Promise<boolean>;
  updateFloatingBubble?: (title: string, detail: string, state: string) => Promise<boolean>;
  stopFloatingBubble?: () => Promise<boolean>;
  notifyEvent?: (title: string, body: string, requiresUserAction: boolean) => Promise<boolean>;
  askMuse?: (opts: {
    accountId: string;
    sessionId: string;
    prompt: string;
    jpegBase64: string;
    step: number;
    signal: AbortSignal;
    onSessionResolved?: (sessionId: string) => void;
  }) => Promise<string>;
  createSession?: (accountId: string) => Promise<string>;
  loadCachedSession?: (accountId: string) => Promise<string>;
  saveCachedSession?: (accountId: string, sessionId: string) => Promise<void>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type PhonePilotRunCallbacks = {
  onPhase?: (phase: string) => void;
  onStatusChange?: (status: PhonePilotStatus, pauseInfo?: PhonePilotPauseInfo | null) => void;
  onStepRecorded?: (step: PhonePilotStepRecord) => void;
  onFinish?: (result: { status: PhonePilotStatus; summary: string; error?: string }) => void;
  waitForUserDecision?: (pauseInfo: PhonePilotPauseInfo) => Promise<PhonePilotUserDecision>;
};

const pilotSessionByAccount = new Map<string, string>();

export function clearPhonePilotSessionCache(): void {
  pilotSessionByAccount.clear();
  clearKnownPhonePilotSessions();
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function askMuseWithScreenshotDefault(opts: {
  accountId: string;
  sessionId: string;
  prompt: string;
  jpegBase64: string;
  step: number;
  signal: AbortSignal;
  onSessionResolved?: (sessionId: string) => void;
}): Promise<string> {
  if (opts.signal.aborted) throw new Error(t('已停止'));

  const subId = `pilot-sub:${opts.accountId}:${Date.now().toString(36)}`;
  const requestId = `pilot-req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let activeSessionId = opts.sessionId || '';
  let accumulatedText = '';
  let userMessageId = '';
  let acknowledged = false;
  let settled = false;
  let backfillTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatchdog: () => void = () => undefined;
  let lastActivityAt = Date.now();
  const earlyLines: Array<{ accountId?: string; requestId: string; line: string }> = [];

  await museNative.startChatSubscription(opts.accountId, subId);

  return await new Promise<string>((resolve, reject) => {
    let listenerSub: { remove(): void } = { remove() {} };

    const cleanup = () => {
      if (backfillTimer) {
        clearTimeout(backfillTimer);
        backfillTimer = null;
      }
      stopWatchdog();
      listenerSub.remove();
      opts.signal.removeEventListener('abort', onAbort);
      void museNative.stopChatSubscription(subId).catch(() => undefined);
    };

    const finishResolve = (value: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const bumpWatchdog = () => {
      lastActivityAt = Date.now();
    };
    stopWatchdog = createLivenessWatchdog(
      () => lastActivityAt,
      () => {
        if (accumulatedText.trim()) {
          finishResolve(accumulatedText.trim());
        } else {
          finishReject(new Error(t('Muse 看图决策超时，请重试。')));
        }
      },
      90_000,
      300_000,
    );

    const onAbort = () => {
      if (activeSessionId && !isMuseLazySessionId(activeSessionId)) {
        void cancelMuseChat(opts.accountId, activeSessionId);
      }
      finishReject(new Error(t('已停止')));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });
    bumpWatchdog();

    const processEvent = (event: { accountId?: string; requestId: string; line: string }) => {
      if (settled) return;
      const row = museJson(event.line);
      if (String(row.type || '') !== 'event') return;
      const eventAcc = String(event.accountId || '').trim();
      if (eventAcc && eventAcc !== opts.accountId) return;
      const sid = museEventSessionId(row);
      if (activeSessionId && !isMuseLazySessionId(activeSessionId) && sid && sid !== activeSessionId) return;

      if (!acknowledged && event.requestId !== requestId) {
        if (earlyLines.length < 128) earlyLines.push(event);
        return;
      }

      const evUserId = museEventUserMessageId(row);
      if (userMessageId && evUserId && evUserId !== userMessageId && event.requestId !== requestId) {
        return;
      }

      const name = museEventName(row);
      const payload = museEventPayload(row);

      if (name === 'delta.text_append' || name === 'delta.text') {
        const chunk = museEventText('delta.text_append', { ...row, ...payload });
        if (chunk) {
          accumulatedText += chunk;
          bumpWatchdog();
        }
      } else if (name === 'delta.message_done' || name === 'message.assistant') {
        const finalText = museEventText(
          name === 'delta.message_done' ? 'delta.message_done' : 'message.assistant',
          { ...row, ...payload },
        );
        const text = (finalText || accumulatedText).trim();
        if (text) {
          finishResolve(text);
        }
      } else if (name === 'gateway.error' || name === 'message.error' || name === 'turn.error') {
        const msg = String(payload.message || payload.error || payload.reason || '').trim();
        finishReject(new Error(msg || t('Muse 请求失败')));
      } else {
        const msgId = museEventMessageId(row);
        if (msgId && accumulatedText.trim()) bumpWatchdog();
      }
    };

    const scheduleBackfill = (delayMs: number) => {
      if (settled || !activeSessionId || isMuseLazySessionId(activeSessionId) || !userMessageId) return;
      backfillTimer = setTimeout(() => {
        if (settled) return;
        void museNative.gatewayRequest(
          opts.accountId,
          '/chat/history?session_id=' + encodeURIComponent(activeSessionId) + '&limit=20',
          'GET',
          null,
        ).then(res => {
          if (settled) return;
          if (res.status >= 200 && res.status < 300) {
            const recovered = museAssistantReplyAfterAck(res.body, userMessageId);
            if (recovered && recovered.trim()) {
              finishResolve(recovered.trim());
              return;
            }
          }
          scheduleBackfill(3000);
        }).catch(() => {
          scheduleBackfill(4000);
        });
      }, delayMs);
    };

    listenerSub = addMuseGatewayListener(processEvent);

    const payload: Record<string, unknown> = {
      ...(activeSessionId && !isMuseLazySessionId(activeSessionId) ? { session_id: activeSessionId } : {}),
      node_id: museNodeId(opts.accountId),
      items: [
        { type: 'text', text: opts.prompt },
        {
          type: 'image',
          mime_type: 'image/jpeg',
          data_base64: opts.jpegBase64,
          filename: `phone-step-${opts.step}.jpg`,
        },
      ],
      capabilities: MUSE_CHAT_CAPABILITIES,
    };

    void museNative.gatewayStream(
      opts.accountId,
      '/chat/stream',
      'POST',
      JSON.stringify(payload),
      requestId,
    ).then(result => {
      if (settled) return;
      if (result.status < 200 || result.status >= 300) {
        finishReject(new Error(`Muse HTTP ${result.status}`));
        return;
      }
      const ackErr = museStreamAckError(result.body);
      if (ackErr) {
        finishReject(new Error(ackErr));
        return;
      }
      const ack = museStreamAck(result.body) || museJson(result.body);
      const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
      const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
      if (ackSessionId && ackSessionId !== opts.accountId) {
        activeSessionId = ackSessionId;
        opts.onSessionResolved?.(ackSessionId);
      }
      userMessageId = String(
        ack.user_message_id || ack.userMessageId || ack.message_id ||
        ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '',
      );
      acknowledged = true;
      bumpWatchdog();
      const queued = earlyLines.splice(0, earlyLines.length);
      for (const ev of queued) processEvent(ev);
      if (!settled && userMessageId && activeSessionId && !isMuseLazySessionId(activeSessionId)) {
        scheduleBackfill(2500);
      }
    }).catch(err => {
      if (!settled) {
        finishReject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

export async function runPhonePilotTask(opts: {
  accountId: string;
  task: string;
  config: PhonePilotConfig;
  signal: AbortSignal;
  deps?: PhonePilotRunnerDeps;
  callbacks?: PhonePilotRunCallbacks;
}): Promise<{ status: PhonePilotStatus; summary: string; steps: PhonePilotStepRecord[] }> {
  const deps = opts.deps ?? {};
  const callbacks = opts.callbacks ?? {};
  const captureFn = deps.captureScreen ?? (cfg => pilotNative.captureScreen(cfg));
  const waitForSettleFn = deps.waitForScreenSettle ?? ((cfg, grid, timeoutMs, quietMs) =>
    pilotNative.waitForScreenSettle(cfg, grid, timeoutMs, quietMs));
  const execFn = deps.executeAction ?? ((cfg, action) => pilotNative.executeAction(cfg, action as Record<string, unknown>));
  const startKeepAliveFn = deps.startKeepAlive ?? (() => pilotNative.startBackgroundKeepAlive());
  const stopKeepAliveFn = deps.stopKeepAlive ?? (() => pilotNative.stopBackgroundKeepAlive());
  const startBubbleFn = deps.startFloatingBubble ?? ((title, detail, st) => pilotNative.startFloatingBubble(title, detail, st));
  const updateBubbleFn = deps.updateFloatingBubble ?? ((title, detail, st) => pilotNative.updateFloatingBubble(title, detail, st));
  const stopBubbleFn = deps.stopFloatingBubble ?? (() => pilotNative.stopFloatingBubble());
  const notifyFn = deps.notifyEvent ?? ((title, body, urgent) => pilotNative.notifyPilotEvent(title, body, urgent));
  const askMuseFn = deps.askMuse ?? askMuseWithScreenshotDefault;
  const createSessionFn = deps.createSession ?? (acc => createMuseAccountSession(acc, museNative.gatewayRequest));
  const sleepFn = deps.sleep ?? defaultSleep;

  const loadCachedSessionFn = deps.loadCachedSession ?? (deps.createSession ? async () => '' : loadPhonePilotSessionId);
  const saveCachedSessionFn = deps.saveCachedSession ?? (deps.createSession ? async () => undefined : savePhonePilotSessionId);
  const createIsolatedSession = async (): Promise<string> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await sleepFn(600, opts.signal);
      if (opts.signal.aborted) return '';
      const created = await createSessionFn(opts.accountId).catch(() => '');
      if (created && created !== opts.accountId && !isMuseLazySessionId(created)) {
        return created;
      }
    }
    return '';
  };

  const history: PhonePilotStepRecord[] = [];
  let sessionFromCache = false;
  let sessionId = '';
  if (opts.config.isolateSession) {
    sessionId = pilotSessionByAccount.get(opts.accountId) || '';
    if (sessionId) {
      sessionFromCache = true;
      registerPhonePilotSessionId(opts.accountId, sessionId);
    } else {
      const persisted = await loadCachedSessionFn(opts.accountId).catch(() => '');
      if (persisted && persisted !== opts.accountId && !isMuseLazySessionId(persisted)) {
        sessionId = persisted;
        sessionFromCache = true;
        pilotSessionByAccount.set(opts.accountId, sessionId);
        registerPhonePilotSessionId(opts.accountId, sessionId);
      }
    }
    if (!sessionId) {
      callbacks.onPhase?.(t('正在准备独立 Muse 操控会话…'));
      sessionId = await createIsolatedSession();
      if (sessionId) {
        pilotSessionByAccount.set(opts.accountId, sessionId);
        registerPhonePilotSessionId(opts.accountId, sessionId);
        await saveCachedSessionFn(opts.accountId, sessionId).catch(() => undefined);
      } else {
        const errMsg = t('无法创建独立 Muse 操控会话，为避免污染主对话已中止。请检查网络后重试。');
        callbacks.onStatusChange?.('error', null);
        callbacks.onFinish?.({ status: 'error', summary: errMsg, error: errMsg });
        return { status: 'error', summary: errMsg, steps: history };
      }
    }
  } else {
    sessionId = MUSE_LAZY_SESSION_ID;
  }

  let finalStatus: PhonePilotStatus = 'stopped';
  let finalSummary = '';

  await startKeepAliveFn().catch(() => false);
  const bubbleEnabled = opts.config.floatingPiPBubble !== false;
  if (bubbleEnabled) {
    await startBubbleFn('Muse Pilot', t('准备接管屏幕…'), 'running').catch(() => false);
  }
  const syncBubble = (stepNum: number, detail: string, state: PhonePilotStatus = 'running') => {
    if (!bubbleEnabled) return;
    const title = stepNum > 0 ? `Muse Pilot · ${stepNum}/${opts.config.maxSteps}` : 'Muse Pilot';
    void updateBubbleFn(title, detail, state).catch(() => false);
  };
  callbacks.onStatusChange?.('running', null);

  let prefetchedFrame: PhonePilotCaptureResult | null = null;

  let lastFrameGrid = '';
  let unchangedFrameStreak = 0;
  let lastActionType = '';
  let lastOpenAppTarget = '';

  try {
    for (let step = 1; step <= opts.config.maxSteps; step += 1) {
      if (opts.signal.aborted) {
        finalStatus = 'stopped';
        finalSummary = t('已手动停止手机操控');
        break;
      }

      const stepStart = Date.now();
      let frame: PhonePilotCaptureResult;
      if (prefetchedFrame && prefetchedFrame.ok && prefetchedFrame.jpegBase64) {
        frame = prefetchedFrame;
        prefetchedFrame = null;
      } else {
        callbacks.onPhase?.(t('第 {0}/{1} 步 · 正在截取手机屏幕…', { '0': String(step), '1': String(opts.config.maxSteps) }));
        syncBubble(step, t('正在识别当前屏幕…'), 'running');
        frame = await captureFn(opts.config);
      }
      if (opts.signal.aborted) {
        finalStatus = 'stopped';
        finalSummary = t('已手动停止手机操控');
        break;
      }
      if (!frame.ok || !frame.jpegBase64) {
        const errMsg = frame.error || t('无法截取手机画面，请先检查 TrollVNC 或原生引擎状态。');
        finalStatus = 'error';
        finalSummary = errMsg;
        syncBubble(step, errMsg, 'error');
        callbacks.onStatusChange?.('error', null);
        callbacks.onFinish?.({ status: 'error', summary: errMsg, error: errMsg });
        return { status: 'error', summary: errMsg, steps: history };
      }

      const currentGrid = frame.frameGrid || '';
      if (currentGrid && lastFrameGrid && currentGrid === lastFrameGrid && lastActionType && lastActionType !== 'wait') {
        unchangedFrameStreak += 1;
      } else {
        unchangedFrameStreak = 0;
      }
      lastFrameGrid = currentGrid;
      const stuckHint = unchangedFrameStreak >= 2
        ? `The screen did not change across the last ${unchangedFrameStreak} consecutive actions. You MUST try a different strategy now (close/dismiss overlay or bottom sheet, swipe down/back, tap a different control, or press_key {"key":"home"}) instead of repeating the same tap.`
        : undefined;

      const activeEngine: PhonePilotResolvedEngine = frame.engine || opts.config.engineMode;
      const prompt = buildPhonePilotStepPrompt({
        task: opts.task,
        step,
        maxSteps: opts.config.maxSteps,
        screenWidth: frame.width,
        screenHeight: frame.height,
        ocrElements: frame.ocrElements,
        history,
        stuckHint,
      });

      callbacks.onPhase?.(t('第 {0}/{1} 步 · 正在等待 Muse 看图决策…', { '0': String(step), '1': String(opts.config.maxSteps) }));
      syncBubble(step, t('等待 Muse 决策下一步…'), 'running');
      const runStepAsk = () => askMuseFn({
        accountId: opts.accountId,
        sessionId,
        prompt,
        jpegBase64: frame.jpegBase64!,
        step,
        signal: opts.signal,
        onSessionResolved: nextSid => {
          if (opts.config.isolateSession && nextSid && !isMuseLazySessionId(nextSid)) {
            sessionId = nextSid;
            pilotSessionByAccount.set(opts.accountId, nextSid);
            registerPhonePilotSessionId(opts.accountId, nextSid);
            void saveCachedSessionFn(opts.accountId, nextSid).catch(() => undefined);
          }
        },
      });
      const isTransientChannelError = (errMsg: string) =>
        /timed?\s*out|timeout|通道|断|disconnect|closed|reset|network|socket|eof|502|503|504|cancelled|canceled|连接/i.test(errMsg);

      let rawReply = '';
      let askSucceeded = false;
      let lastAskErr: unknown = null;
      for (let askAttempt = 0; askAttempt < 3; askAttempt += 1) {
        let lastFrameGrid = '';
  let unchangedFrameStreak = 0;
  let lastActionType = '';
  let lastOpenAppTarget = '';

  try {
          rawReply = await runStepAsk();
          askSucceeded = true;
          break;
        } catch (askErr) {
          lastAskErr = askErr;
          if (opts.signal.aborted) throw askErr;
          const askMsg = askErr instanceof Error ? askErr.message : String(askErr);
          if (opts.config.isolateSession && sessionFromCache && step === 1 && /\b404\b|session.*not\s*found/i.test(askMsg)) {
            pilotSessionByAccount.delete(opts.accountId);
            await clearPhonePilotStoredSessionId(opts.accountId).catch(() => undefined);
            const freshSid = await createIsolatedSession();
            if (!freshSid) throw askErr;
            sessionId = freshSid;
            sessionFromCache = false;
            pilotSessionByAccount.set(opts.accountId, freshSid);
            registerPhonePilotSessionId(opts.accountId, freshSid);
            await saveCachedSessionFn(opts.accountId, freshSid).catch(() => undefined);
            continue;
          }
          if (askAttempt < 2 && isTransientChannelError(askMsg)) {
            const backoffMs = askAttempt === 0 ? 1200 : 2400;
            callbacks.onPhase?.(t('通道波动，正在自动重连 Muse…'));
            syncBubble(step, t('通道波动，正在重连…'), 'running');
            await sleepFn(backoffMs, opts.signal);
            if (opts.signal.aborted) throw askErr;
            continue;
          }
          throw askErr;
        }
      }
      if (!askSucceeded) throw (lastAskErr || new Error(t('Muse 看图决策超时，请重试。')));

      if (opts.signal.aborted) {
        finalStatus = 'stopped';
        finalSummary = t('已手动停止手机操控');
        break;
      }

      let parsed = parseMusePilotAction(rawReply);
      // Auto-retry once when Muse replies with prose instead of strict JSON so we don't stall on benign screens (e.g. YouTube comments).
      if (parsed.parseWarning === 'unstructured_reply' && !opts.signal.aborted) {
        let lastFrameGrid = '';
  let unchangedFrameStreak = 0;
  let lastActionType = '';
  let lastOpenAppTarget = '';

  try {
          const retryPrompt = `${prompt}\n\nIMPORTANT: Your previous reply was NOT valid JSON (${rawReply.slice(0, 120)}). Reply NOW with ONE single valid JSON object only: {"thought":"...","action":{"type":"..."}}.`;
          const retryReply = await askMuseFn({
            accountId: opts.accountId,
            sessionId,
            prompt: retryPrompt,
            jpegBase64: frame.jpegBase64!,
            step,
            signal: opts.signal,
            onSessionResolved: nextSid => {
              if (opts.config.isolateSession && nextSid && !isMuseLazySessionId(nextSid)) {
                sessionId = nextSid;
                pilotSessionByAccount.set(opts.accountId, nextSid);
                registerPhonePilotSessionId(opts.accountId, nextSid);
                void saveCachedSessionFn(opts.accountId, nextSid).catch(() => undefined);
              }
            },
          });
          const retryParsed = parseMusePilotAction(retryReply);
          if (!retryParsed.parseWarning) parsed = retryParsed;
        } catch {
          // Keep original parsed result if retry fails.
        }
      }
      let action = parsed.action;
      const permCheck = checkPilotActionPermission(action, opts.config);
      const safety = classifySensitivePilotAction(action, parsed.thought);

      if (action.type === 'done') {
        if (
          opts.config.autoReturnToHermes &&
          !opts.signal.aborted &&
          !(lastActionType === 'open_app' && /com\.hermesbot\.mobile/i.test(lastOpenAppTarget))
        ) {
          await execFn(opts.config, { type: 'open_app', app: 'com.hermesbot.mobile' }).catch(() => undefined);
        }
        const record: PhonePilotStepRecord = {
          step,
          at: Date.now(),
          engine: activeEngine,
          screenWidth: frame.width,
          screenHeight: frame.height,
          screenshotBase64: frame.jpegBase64,
          thought: parsed.thought,
          action,
          actionLabel: formatPilotActionLabel(action),
          execOk: true,
          execDetail: action.summary,
          durationMs: Date.now() - stepStart,
        };
        history.push(record);
        callbacks.onStepRecorded?.(record);
        finalStatus = 'done';
        finalSummary = action.summary || t('Muse 已完成手机操控任务');
        syncBubble(step, finalSummary, 'done');
        void notifyFn(t('Muse 手机操控已完成'), finalSummary, false);
        callbacks.onStatusChange?.('done', null);
        callbacks.onFinish?.({ status: 'done', summary: finalSummary });
        return { status: 'done', summary: finalSummary, steps: history };
      }

      if (action.type === 'fail') {
        const record: PhonePilotStepRecord = {
          step,
          at: Date.now(),
          engine: activeEngine,
          screenWidth: frame.width,
          screenHeight: frame.height,
          screenshotBase64: frame.jpegBase64,
          thought: parsed.thought,
          action,
          actionLabel: formatPilotActionLabel(action),
          execOk: false,
          error: action.reason,
          durationMs: Date.now() - stepStart,
        };
        history.push(record);
        callbacks.onStepRecorded?.(record);
        finalStatus = 'error';
        finalSummary = action.reason;
        syncBubble(step, action.reason, 'error');
        void notifyFn(t('Muse 手机操控已中止'), action.reason, false);
        callbacks.onStatusChange?.('error', null);
        callbacks.onFinish?.({ status: 'error', summary: action.reason, error: action.reason });
        return { status: 'error', summary: action.reason, steps: history };
      }

      if (
        action.type === 'ask_user' ||
        !permCheck.allowed ||
        (opts.config.requireConfirmSensitive && safety.sensitive)
      ) {
        const pauseInfo: PhonePilotPauseInfo = {
          step,
          reason: !permCheck.allowed
            ? (permCheck.reason || t('该动作已在操控权限中关闭'))
            : (safety.reason || t('当前界面需要你本人处理')),
          isCaptcha: safety.isCaptcha,
          proposedAction: action,
          thought: parsed.thought,
          screenshotBase64: frame.jpegBase64,
        };
        callbacks.onStatusChange?.('waiting_user', pauseInfo);
        callbacks.onPhase?.(t('已暂停 · 等待你本人确认或手动处理'));
        syncBubble(step, pauseInfo.reason, 'waiting_user');
        void notifyFn(t('Muse 手机操控需要你确认'), pauseInfo.reason, true);

        const decision = callbacks.waitForUserDecision
          ? await callbacks.waitForUserDecision(pauseInfo)
          : 'stop';

        if (opts.signal.aborted || decision === 'stop') {
          const stoppedRec: PhonePilotStepRecord = {
            step,
            at: Date.now(),
            engine: activeEngine,
            screenWidth: frame.width,
            screenHeight: frame.height,
            screenshotBase64: frame.jpegBase64,
            thought: parsed.thought,
            action: { type: 'ask_user', reason: pauseInfo.reason },
            actionLabel: formatPilotActionLabel({ type: 'ask_user', reason: pauseInfo.reason }),
            execOk: true,
            execDetail: t('用户已停止任务'),
            durationMs: Date.now() - stepStart,
          };
          history.push(stoppedRec);
          callbacks.onStepRecorded?.(stoppedRec);
          finalStatus = 'stopped';
          finalSummary = t('已手动停止手机操控');
          break;
        }

        callbacks.onStatusChange?.('running', null);

        if (decision === 'resume_after_manual' || action.type === 'ask_user' || safety.isCaptcha) {
          const resumedRec: PhonePilotStepRecord = {
            step,
            at: Date.now(),
            engine: activeEngine,
            screenWidth: frame.width,
            screenHeight: frame.height,
            screenshotBase64: frame.jpegBase64,
            thought: parsed.thought,
            action: { type: 'ask_user', reason: pauseInfo.reason },
            actionLabel: formatPilotActionLabel({ type: 'ask_user', reason: pauseInfo.reason }),
            execOk: true,
            execDetail: t('用户已手动处理并继续'),
            durationMs: Date.now() - stepStart,
          };
          history.push(resumedRec);
          callbacks.onStepRecorded?.(resumedRec);
          await sleepFn(Math.min(800, opts.config.stepDelayMs), opts.signal);
          continue;
        }
      }

      const actionLabel = formatPilotActionLabel(action);
      callbacks.onPhase?.(t('第 {0}/{1} 步 · 正在执行：{2}', {
        '0': String(step),
        '1': String(opts.config.maxSteps),
        '2': actionLabel,
      }));
      syncBubble(step, actionLabel, 'running');

      let execRes: PhonePilotExecResult;
      let baselineGrid = frame.frameGrid || '';
      let actionSkippedSettle = false;

      if (action.type === 'tap_text') {
        let hit = matchOcrElement(frame.ocrElements, action.text);
        let scrolledProbes = 0;
        if (!hit && action.scrollIfMissing !== false) {
          for (let attempt = 1; attempt <= 2; attempt += 1) {
            if (opts.signal.aborted) break;
            scrolledProbes = attempt;
            syncBubble(step, t('翻页查找「{0}」…', { '0': action.text.slice(0, 14) }), 'running');
            await execFn(opts.config, {
              type: 'swipe',
              x1: 500,
              y1: 720,
              x2: 500,
              y2: 320,
              durationMs: 360,
              ...(frame.orientation ? { orientation: frame.orientation } : {}),
            } as PhonePilotAction);
            await sleepFn(Math.min(700, opts.config.stepDelayMs), opts.signal);
            if (opts.signal.aborted) break;
            const probeFrame = await captureFn(opts.config);
            if (probeFrame.ok && probeFrame.jpegBase64) {
              if (probeFrame.frameGrid) baselineGrid = probeFrame.frameGrid;
              hit = matchOcrElement(probeFrame.ocrElements, action.text);
              if (!hit) {
                prefetchedFrame = probeFrame;
              } else {
                prefetchedFrame = null;
                break;
              }
            }
          }
        }
        if (hit) {
          const tapRes = await execFn(opts.config, {
            type: 'tap',
            x: hit.x,
            y: hit.y,
            ...(frame.orientation ? { orientation: frame.orientation } : {}),
          } as PhonePilotAction);
          execRes = {
            ...tapRes,
            detail: tapRes.ok
              ? `OCR 命中「${hit.text}」(${hit.x}, ${hit.y})${scrolledProbes > 0 ? ` · 下翻 ${scrolledProbes} 次` : ''}`
              : tapRes.detail,
          };
        } else {
          actionSkippedSettle = true;
          execRes = {
            ok: false,
            engine: activeEngine,
            error: scrolledProbes > 0
              ? `未在屏幕及下翻 ${scrolledProbes} 次后找到文字「${action.text}」`
              : `未在当前屏幕 OCR 中找到文字「${action.text}」`,
          };
        }
      } else {
        const execPayload = frame.orientation && action.type !== 'open_app' && action.type !== 'wait' && action.type !== 'type_text'
          ? ({ ...action, orientation: frame.orientation } as unknown as PhonePilotAction)
          : action;
        execRes = await execFn(opts.config, execPayload);
      }

      let settleNote = '';
      if (
        !actionSkippedSettle &&
        execRes.ok &&
        action.type !== 'wait' &&
        step < opts.config.maxSteps &&
        !opts.signal.aborted
      ) {
        if (opts.config.smartSettle && baselineGrid) {
          const settleTimeoutMs = action.type === 'open_app'
            ? Math.max(opts.config.stepDelayMs, 3200)
            : Math.max(opts.config.stepDelayMs, 2400);
          const settleRes = await waitForSettleFn(opts.config, baselineGrid, settleTimeoutMs, 360).catch(() => null);
          if (settleRes && settleRes.ok) {
            settleNote = settleRes.changed
              ? ` · 画面已更新 (${settleRes.elapsedMs}ms)`
              : ` · 画面未变化 (${settleRes.elapsedMs}ms)`;
            if (settleRes.frame && settleRes.frame.ok && settleRes.frame.jpegBase64) {
              prefetchedFrame = settleRes.frame;
            }
          } else {
            const waitMs = action.type === 'open_app'
              ? Math.max(opts.config.stepDelayMs, 2400)
              : opts.config.stepDelayMs;
            await sleepFn(waitMs, opts.signal);
          }
        } else {
          const waitMs = action.type === 'open_app'
            ? Math.max(opts.config.stepDelayMs, 2400)
            : opts.config.stepDelayMs;
          await sleepFn(waitMs, opts.signal);
        }
      }

      const record: PhonePilotStepRecord = {
        step,
        at: Date.now(),
        engine: execRes.engine || activeEngine,
        screenWidth: frame.width,
        screenHeight: frame.height,
        screenshotBase64: frame.jpegBase64,
        thought: parsed.thought,
        action,
        actionLabel,
        execOk: execRes.ok,
        execDetail: execRes.detail ? `${execRes.detail}${settleNote}` : (settleNote ? settleNote.replace(/^\s*·\s*/, '') : undefined),
        error: execRes.error,
        durationMs: Date.now() - stepStart,
      };
      lastActionType = action.type;
      lastOpenAppTarget = action.type === 'open_app' ? action.app : '';
      history.push(record);
      callbacks.onStepRecorded?.(record);
    }

    if (finalStatus === 'stopped' && !opts.signal.aborted && history.length >= opts.config.maxSteps) {
      finalStatus = 'done';
      finalSummary = t('已达到最大步数（{0} 步），停止继续点击。', { '0': String(opts.config.maxSteps) });
      void notifyFn(t('Muse 手机操控已暂停'), finalSummary, false);
      callbacks.onStatusChange?.('done', null);
      callbacks.onFinish?.({ status: 'done', summary: finalSummary });
      return { status: 'done', summary: finalSummary, steps: history };
    }

    callbacks.onStatusChange?.('stopped', null);
    callbacks.onFinish?.({ status: 'stopped', summary: finalSummary || t('已停止') });
    return { status: 'stopped', summary: finalSummary || t('已停止'), steps: history };
  } catch (err) {
    if (opts.signal.aborted) {
      callbacks.onStatusChange?.('stopped', null);
      callbacks.onFinish?.({ status: 'stopped', summary: t('已停止') });
      return { status: 'stopped', summary: t('已停止'), steps: history };
    }
    const msg = err instanceof Error ? err.message : String(err);
    callbacks.onStatusChange?.('error', null);
    callbacks.onFinish?.({ status: 'error', summary: msg, error: msg });
    void notifyFn(t('Muse 手机操控出错'), msg, false);
    return { status: 'error', summary: msg, steps: history };
  } finally {
    await stopBubbleFn().catch(() => false);
    await stopKeepAliveFn().catch(() => false);
  }
}
