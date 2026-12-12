import Foundation
import HermesCore
import UIKit
import WebKit

private enum CueLiveKitResourceLoader {
  private static func resourceBundle() -> Bundle? {
    let moduleBundle = Bundle(for: HermesCueModule.self)
    if let url = moduleBundle.url(forResource: "HermesCueResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    if let url = Bundle.main.url(forResource: "HermesCueResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    return nil
  }

  static func livekitScriptSource() -> String? {
    if let url = resourceBundle()?.url(forResource: "livekit-client.umd.min", withExtension: "js"),
       let src = try? String(contentsOf: url, encoding: .utf8), !src.isEmpty {
      return src
    }
    if let url = Bundle(for: HermesCueModule.self).url(forResource: "livekit-client.umd.min", withExtension: "js"),
       let src = try? String(contentsOf: url, encoding: .utf8), !src.isEmpty {
      return src
    }
    if let url = Bundle.main.url(forResource: "livekit-client.umd.min", withExtension: "js"),
       let src = try? String(contentsOf: url, encoding: .utf8), !src.isEmpty {
      return src
    }
    return nil
  }
}

@MainActor
final class CueOfficialVoiceEngine: NSObject, WKNavigationDelegate, WKUIDelegate {
  static let shared = CueOfficialVoiceEngine()

  private var webView: WKWebView?
  private var activeAccountId = ""
  private var activeSessionId = ""
  private var activeCallId = ""
  private var onEvent: (([String: Any]) -> Void)?
  private var onEndCall: ((String, String) -> Void)?
  private var connectTimer: Task<Void, Never>?
  private var isConnected = false
  private let audioController = HermesVoiceAudioController()
  private var isMuted = false
  private var startSeq = 0





  private static func bridgeScript(livekitUrl: String, participantToken: String) -> String {
    let encodedUrl = String(data: (try? JSONEncoder().encode(livekitUrl)) ?? Data("\"\"".utf8), encoding: .utf8) ?? "\"\""
    let encodedToken = String(data: (try? JSONEncoder().encode(participantToken)) ?? Data("\"\"".utf8), encoding: .utf8) ?? "\"\""
    return """
    (function() {
      if (window.__hermesCueOfficialVoiceStarted) return;
      window.__hermesCueOfficialVoiceStarted = true;

      var LIVEKIT_URL = \(encodedUrl);
      var PARTICIPANT_TOKEN = \(encodedToken);

      function post(payload) {
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hermesCueVoice) {
            window.webkit.messageHandlers.hermesCueVoice.postMessage(payload);
          }
        } catch (_) {}
      }

      var LK = window.LivekitClient;
      if (!LK || !LK.Room) {
        post({ type: 'error', code: 'livekit_missing', message: 'Cue LiveKit 语音组件未就绪，请重新安装应用或检查资源包。' });
        return;
      }

      var Room = LK.Room;
      var RoomEvent = LK.RoomEvent || {};
      var Track = LK.Track || {};
      var desiredMuted = false;
      var closed = false;
      var answered = false;
      var remoteAudioEl = null;
      var agentTrack = null;
      var lastPhase = '';
      var lastUserText = '';
      var lastBotText = '';
      var connectAt = Date.now();

      post({ type: 'state', state: 'connecting', stage: 'joining_rtc' });

      var room = new Room({
        adaptiveStream: false,
        dynacast: false,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      function ensureAudioEl() {
        if (!remoteAudioEl) {
          remoteAudioEl = document.createElement('audio');
          remoteAudioEl.setAttribute('autoplay', '');
          remoteAudioEl.setAttribute('playsinline', '');
          remoteAudioEl.autoplay = true;
          remoteAudioEl.playsInline = true;
          remoteAudioEl.muted = false;
          remoteAudioEl.volume = 1.0;
          remoteAudioEl.style.display = 'none';
          (document.body || document.documentElement).appendChild(remoteAudioEl);
        }
        return remoteAudioEl;
      }

      function attachAgentAudio() {
        var el = ensureAudioEl();
        if (agentTrack && typeof agentTrack.attach === 'function') {
          try { agentTrack.attach(el); } catch (_) {}
        }
        try {
          el.muted = false;
          el.volume = 1.0;
          var p = el.play();
          if (p && typeof p.catch === 'function') p.catch(function() {});
        } catch (_) {}
      }

      function findAgentParticipant() {
        if (!room || !room.remoteParticipants) return null;
        var list = [];
        try {
          room.remoteParticipants.forEach(function(p) { list.push(p); });
        } catch (_) {}
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].isAgent) return list[i];
        }
        return list.length > 0 ? list[0] : null;
      }

      function updateAgentPhase() {
        if (!answered || closed) return;
        var agent = findAgentParticipant();
        var state = agent && agent.attributes ? String(agent.attributes['lk.agent.state'] || '') : '';
        var nextPhase = 'listening';
        if (state === 'speaking' || (agent && agent.isSpeaking && state !== 'thinking')) {
          nextPhase = 'speaking';
        } else if (state === 'thinking') {
          nextPhase = 'thinking';
        }
        if (nextPhase !== lastPhase) {
          lastPhase = nextPhase;
          post({ type: 'phase', phase: nextPhase });
        }
      }

      function completeAnswer() {
        if (answered || closed) return;
        var delayMs = Math.max(0, 600 - (Date.now() - connectAt));
        setTimeout(function() {
          if (answered || closed) return;
          answered = true;
          attachAgentAudio();
          post({ type: 'state', state: 'connected' });
          updateAgentPhase();
          try {
            Promise.resolve(room.localParticipant.setMicrophoneEnabled(!desiredMuted)).catch(function(err) {
              post({ type: 'error', code: 'microphone', message: '无法启用通话麦克风：' + (err && err.message ? err.message : String(err)) });
            });
          } catch (_) {}
          try {
            var bytes = new TextEncoder().encode('{"type":"answered"}');
            Promise.resolve(room.localParticipant.publishData(bytes, { reliable: true, topic: 'cue.call' })).catch(function() {});
          } catch (_) {}
        }, delayMs);
      }

      room.on(RoomEvent.TrackSubscribed || 'trackSubscribed', function(track, _pub, participant) {
        if (closed || !track) return;
        var audioKind = (Track.Kind && Track.Kind.Audio) || 'audio';
        if (track.kind === audioKind && (!participant || participant.isAgent || !participant.isLocal)) {
          agentTrack = track;
          if (answered) {
            attachAgentAudio();
          } else {
            completeAnswer();
          }
        }
      });

      room.on(RoomEvent.ActiveSpeakersChanged || 'activeSpeakersChanged', updateAgentPhase);
      room.on(RoomEvent.ParticipantAttributesChanged || 'participantAttributesChanged', updateAgentPhase);

      room.on(RoomEvent.TranscriptionReceived || 'transcriptionReceived', function(segments, participant) {
        if (closed || !Array.isArray(segments)) return;
        var text = segments.map(function(s) { return (s && s.text) ? String(s.text) : ''; }).join(' ').trim();
        if (!text) return;
        var isUser = !!(participant && participant.isLocal);
        if (isUser) {
          if (text !== lastUserText) {
            lastUserText = text;
            post({ type: 'caption', role: 'user', text: text });
          }
        } else if (text !== lastBotText) {
          lastBotText = text;
          post({ type: 'caption', role: 'assistant', text: text });
        }
      });

      room.on(RoomEvent.ParticipantDisconnected || 'participantDisconnected', function(participant) {
        if (closed) return;
        if (!participant || participant.isAgent || (room.remoteParticipants && room.remoteParticipants.size === 0)) {
          closed = true;
          post({ type: 'state', state: 'ended' });
        }
      });

      room.on(RoomEvent.Reconnecting || 'reconnecting', function() {
        if (!closed) post({ type: 'state', state: 'connecting', stage: 'joining_rtc' });
      });

      room.on(RoomEvent.Reconnected || 'reconnected', function() {
        if (!closed) {
          post({ type: 'state', state: 'connected' });
          updateAgentPhase();
        }
      });

      room.on(RoomEvent.Disconnected || 'disconnected', function() {
        if (!closed) {
          closed = true;
          post({ type: 'state', state: 'ended' });
        }
      });

      window.__hermesCueVoiceControl = {
        setMuted: function(m) {
          desiredMuted = !!m;
          try {
            if (room && room.localParticipant) {
              Promise.resolve(room.localParticipant.setMicrophoneEnabled(!desiredMuted)).catch(function() {});
            }
          } catch (_) {}
        },
        setSpeaker: function(enabled) {
          attachAgentAudio();
        },
        hangUp: function() {
          closed = true;
          try {
            if (agentTrack && typeof agentTrack.detach === 'function') agentTrack.detach();
          } catch (_) {}
          try {
            if (room && typeof room.disconnect === 'function') Promise.resolve(room.disconnect()).catch(function() {});
          } catch (_) {}
        }
      };

      Promise.resolve(room.connect(LIVEKIT_URL, PARTICIPANT_TOKEN)).then(function() {
        if (closed) return;
        try {
          if (room.remoteParticipants) {
            room.remoteParticipants.forEach(function(participant) {
              if (!participant || !participant.trackPublications) return;
              participant.trackPublications.forEach(function(pub) {
                var audioKind = (Track.Kind && Track.Kind.Audio) || 'audio';
                if (pub && pub.track && pub.track.kind === audioKind) {
                  agentTrack = pub.track;
                }
              });
            });
          }
          if (agentTrack) {
            completeAnswer();
          } else {
            Promise.resolve(room.localParticipant.setMicrophoneEnabled(!desiredMuted)).catch(function() {});
          }
        } catch (_) {}
      }).catch(function(err) {
        if (closed) return;
        post({ type: 'error', code: 'livekit_connect', message: 'Cue LiveKit 连接失败：' + (err && err.message ? err.message : String(err)) });
      });
    })();
    """
  }

  func start(
    accountId: String,
    sessionId: String,
    callId: String,
    livekitUrl: String,
    participantToken: String,
    storeId: String?,
    onEvent: @escaping ([String: Any]) -> Void,
    onEndCall: @escaping (String, String) -> Void
  ) async {
    let seq = startSeq + 1
    startSeq = seq
    stopInternal(deactivateAudio: false, notifyEndCall: true)

    self.activeAccountId = accountId
    self.activeSessionId = sessionId
    self.activeCallId = callId
    self.onEvent = onEvent
    self.onEndCall = onEndCall
    self.isConnected = false
    self.isMuted = false
    audioController.loudspeaker = true

    emit(["type": "state", "state": "connecting", "stage": "joining_rtc"])

    let granted = await HermesVoiceAudioController.requestMicrophonePermission()
    guard seq == startSeq else { return }
    guard granted else {
      emit(["type": "error", "code": "permission", "message": "请在系统设置中允许 Hermes Bot 使用麦克风以进行 Cue 语音通话。"])
      stopInternal(deactivateAudio: true, notifyEndCall: true)
      return
    }

    guard let livekitSource = CueLiveKitResourceLoader.livekitScriptSource() else {
      emit(["type": "error", "code": "resource", "message": "未找到 Cue LiveKit 运行时资源，请重新打包 IPA。"])
      stopInternal(deactivateAudio: true, notifyEndCall: true)
      return
    }

    audioController.activate(
      loudspeaker: true,
      isActive: { [weak self] in self?.webView != nil },
      onInterruptionEnded: { [weak self] in
        guard let self else { return }
        self.setMuted(self.isMuted)
      }
    )

    let configuration = WKWebViewConfiguration()
    if #available(iOS 17.0, *) {
      if let cleanStoreId = storeId, let uuid = UUID(uuidString: cleanStoreId) {
        configuration.websiteDataStore = HermesWebsiteDataStoreRegistry.store(for: uuid)
      } else {
        let ephemeralStore = WKWebsiteDataStore.nonPersistent()
        ephemeralStore.proxyConfigurations = HermesProxySettings.configurations()
        configuration.websiteDataStore = ephemeralStore
      }
    }
    guard seq == startSeq else { return }

    configuration.limitsNavigationsToAppBoundDomains = false
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    configuration.userContentController.add(
      HermesWeakScriptMessageHandler { [weak self] body in
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        Task { @MainActor [weak self] in
          self?.handleScriptMessageData(data)
        }
      },
      name: "hermesCueVoice"
    )
    configuration.userContentController.addUserScript(
      WKUserScript(source: livekitSource, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )
    configuration.userContentController.addUserScript(
      WKUserScript(source: Self.bridgeScript(livekitUrl: livekitUrl, participantToken: participantToken), injectionTime: .atDocumentEnd, forMainFrameOnly: true)
    )

    let window = HermesWebKitUtils.keyWindow()
    let frame = window?.bounds ?? CGRect(x: 0, y: 0, width: 390, height: 844)
    let view = WKWebView(frame: frame, configuration: configuration)
    view.customUserAgent = HermesWebKitUtils.safariUserAgent()
    view.alpha = 0.01
    view.isHidden = false
    view.isUserInteractionEnabled = false
    view.isOpaque = false
    view.backgroundColor = .clear
    view.accessibilityElementsHidden = true
    view.navigationDelegate = self
    view.uiDelegate = self
    window?.insertSubview(view, at: 0)
    self.webView = view

    let baseURL = URL(string: "https://cue.im/voice-call")
    view.loadHTMLString("<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>", baseURL: baseURL)

    connectTimer = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 45_000_000_000)
      guard let self, self.startSeq == seq, !self.isConnected else { return }
      self.emit(["type": "error", "code": "timeout", "stage": "joining_rtc", "message": "Cue 语音通话接通超时，请检查网络或代理设置后重试。"])
      self.stopInternal(deactivateAudio: true, notifyEndCall: true)
    }
  }


  func setMuted(_ muted: Bool) {
    self.isMuted = muted
    webView?.evaluateJavaScript("window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.setMuted(\(muted ? "true" : "false"));", completionHandler: nil)
  }

  func setSpeaker(_ enabled: Bool) {
    audioController.setSpeaker(enabled)
    webView?.evaluateJavaScript("window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.setSpeaker(\(enabled ? "true" : "false"));", completionHandler: nil)
  }

  func stop() {
    startSeq += 1
    stopInternal(deactivateAudio: true, notifyEndCall: true)
  }

  private func stopInternal(deactivateAudio: Bool, notifyEndCall: Bool) {
    connectTimer?.cancel()
    connectTimer = nil
    isConnected = false

    let endedSessionId = activeSessionId
    let endedCallId = activeCallId
    let endCallback = onEndCall
    activeAccountId = ""
    activeSessionId = ""
    activeCallId = ""
    onEndCall = nil

    if notifyEndCall, !endedSessionId.isEmpty, !endedCallId.isEmpty {
      endCallback?(endedSessionId, endedCallId)
    }

    audioController.deactivate(deactivateAudioSession: false)

    if let current = webView {
      webView = nil
      current.evaluateJavaScript("window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.hangUp();") { [weak current] _, _ in
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesCueVoice")
        current?.stopLoading()
        current?.removeFromSuperview()
      }
      Task { @MainActor [weak current] in
        try? await Task.sleep(nanoseconds: 250_000_000)
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesCueVoice")
        current?.stopLoading()
        current?.removeFromSuperview()
      }
    }

    if deactivateAudio {
      audioController.deactivate(deactivateAudioSession: true)
    }
  }

  private func emit(_ payload: [String: Any]) {
    onEvent?(payload)
  }

  func handleScriptMessageData(_ data: Data) {
    guard let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    let type = (dict["type"] as? String) ?? ""
    if type == "state" {
      let state = (dict["state"] as? String) ?? ""
      if state == "connected" || state == "ready" {
        let wasConnected = isConnected
        let seq = startSeq
        isConnected = true
        connectTimer?.cancel()
        connectTimer = nil
        setMuted(isMuted)
        setSpeaker(audioController.loudspeaker)
        if !wasConnected {
          audioController.playConnectedChime()
        }
        audioController.schedulePostConnectRouteReassert(
          isStillActive: { [weak self] in
            guard let self else { return false }
            return self.startSeq == seq && self.webView != nil
          },
          onReassert: { [weak self] speakerEnabled in
            self?.setSpeaker(speakerEnabled)
          }
        )
      } else if state == "ended" {
        connectTimer?.cancel()
        connectTimer = nil
        stopInternal(deactivateAudio: true, notifyEndCall: true)
      }
      emit(dict)
      return
    }
    if type == "error" {
      connectTimer?.cancel()
      connectTimer = nil
      emit(dict)
      return
    }
    emit(dict)
  }

  func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    let host = origin.host.lowercased()
    let trusted = host == "cue.im" || host.hasSuffix(".cue.im")
      || host == "manus.im" || host.hasSuffix(".manus.im")
    decisionHandler(trusted ? .grant : .prompt)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    emit(["type": "error", "code": "terminated", "message": "Cue 语音引擎进程异常结束，请点击重试。"])
    stop()
  }
}
