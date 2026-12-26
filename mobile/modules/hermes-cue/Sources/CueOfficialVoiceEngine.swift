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

      var closed = false;
      var answered = false;

      window.addEventListener('error', function(ev) {
        if (closed || answered) return;
        var msg = (ev && ev.message) ? String(ev.message).trim() : '';
        if (msg) post({ type: 'error', code: 'livekit_runtime', message: 'Cue 语音运行异常：' + msg });
      });

      window.addEventListener('unhandledrejection', function(ev) {
        if (closed || answered) return;
        var reason = ev && ev.reason;
        var msg = reason && reason.message ? String(reason.message).trim() : (reason ? String(reason).trim() : '');
        if (msg) post({ type: 'error', code: 'livekit_runtime', message: 'Cue 语音运行异常：' + msg });
      });

      var trackedAudioContexts = [];
      ['AudioContext', 'webkitAudioContext'].forEach(function(key) {
        try {
          var OrigCtx = window[key];
          if (typeof OrigCtx !== 'function') return;
          window[key] = function() {
            var ctx = new (Function.prototype.bind.apply(OrigCtx, [null].concat([].slice.call(arguments))))();
            if (trackedAudioContexts.indexOf(ctx) === -1) trackedAudioContexts.push(ctx);
            try {
              if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
                ctx.resume().catch(function() {});
              }
            } catch (_) {}
            return ctx;
          };
          window[key].prototype = OrigCtx.prototype;
        } catch (_) {}
      });

      var LK = window.LivekitClient;
      if (!LK || !LK.Room) {
        post({ type: 'error', code: 'livekit_missing', message: 'Cue LiveKit 语音组件未就绪，请重新安装应用或检查资源包。' });
        return;
      }

      var Room = LK.Room;
      var RoomEvent = LK.RoomEvent || {};
      var Track = LK.Track || {};
      var desiredMuted = false;
      var answeredSentToAgent = false;
      var attachedTracks = {};
      var trackSeq = 0;
      var lastPhase = '';
      var lastUserText = '';
      var lastBotText = '';
      var connectAt = Date.now();
      var disconnectGraceTimer = null;
      var reconnectingTimer = null;
      var audioKeepAliveTimer = null;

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

      function resumeAudioContexts() {
        for (var i = 0; i < trackedAudioContexts.length; i++) {
          var ctx = trackedAudioContexts[i];
          try {
            if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
              ctx.resume().catch(function() {});
            }
          } catch (_) {}
        }
      }

      function unlockRoomAudio() {
        resumeAudioContexts();
        try {
          if (room && typeof room.startAudio === 'function') {
            Promise.resolve(room.startAudio()).catch(function() {});
          }
        } catch (_) {}
      }

      function trackKey(track) {
        return (track && (track.sid || (track.mediaStreamTrack && track.mediaStreamTrack.id))) || String(++trackSeq);
      }

      function attachRemoteTrack(track) {
        if (!track || closed) return;
        var key = trackKey(track);
        var entry = attachedTracks[key];
        if (!entry) {
          var el = document.createElement('audio');
          el.setAttribute('autoplay', '');
          el.setAttribute('playsinline', '');
          el.autoplay = true;
          el.playsInline = true;
          el.muted = false;
          el.volume = 1.0;
          el.style.display = 'none';
          (document.body || document.documentElement).appendChild(el);
          if (typeof track.attach === 'function') {
            try { track.attach(el); } catch (_) {}
          }
          entry = { track: track, el: el };
          attachedTracks[key] = entry;
        }
        try {
          entry.el.muted = false;
          entry.el.volume = 1.0;
          var p = entry.el.play();
          if (p && typeof p.catch === 'function') p.catch(function() {});
        } catch (_) {}
        unlockRoomAudio();
      }

      function detachRemoteTrack(track) {
        if (!track) return;
        var key = track.sid || (track.mediaStreamTrack && track.mediaStreamTrack.id);
        if (!key || !attachedTracks[key]) return;
        var entry = attachedTracks[key];
        delete attachedTracks[key];
        try {
          if (entry.track && typeof entry.track.detach === 'function') entry.track.detach(entry.el);
        } catch (_) {}
        try {
          if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
        } catch (_) {}
      }

      function keepAliveAudio() {
        if (closed) return;
        unlockRoomAudio();
        var keys = Object.keys(attachedTracks);
        for (var i = 0; i < keys.length; i++) {
          var entry = attachedTracks[keys[i]];
          if (!entry || !entry.el) continue;
          try {
            entry.el.muted = false;
            entry.el.volume = 1.0;
            if (entry.el.paused) {
              var p = entry.el.play();
              if (p && typeof p.catch === 'function') p.catch(function() {});
            }
          } catch (_) {}
        }
      }

      function clearDisconnectGrace() {
        if (disconnectGraceTimer) {
          clearTimeout(disconnectGraceTimer);
          disconnectGraceTimer = null;
        }
        if (reconnectingTimer) {
          clearTimeout(reconnectingTimer);
          reconnectingTimer = null;
        }
      }

      function cleanupAllTimersAndTracks() {
        clearDisconnectGrace();
        if (audioKeepAliveTimer) {
          clearInterval(audioKeepAliveTimer);
          audioKeepAliveTimer = null;
        }
        var keys = Object.keys(attachedTracks);
        for (var i = 0; i < keys.length; i++) {
          var entry = attachedTracks[keys[i]];
          if (!entry) continue;
          try {
            if (entry.track && typeof entry.track.detach === 'function') entry.track.detach(entry.el);
          } catch (_) {}
          try {
            if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
          } catch (_) {}
        }
        attachedTracks = {};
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

      function sendAnsweredSignal() {
        if (closed) return;
        try {
          if (room && room.localParticipant && typeof room.localParticipant.publishData === 'function') {
            var bytes = new TextEncoder().encode('{"type":"answered"}');
            Promise.resolve(room.localParticipant.publishData(bytes, { reliable: true, topic: 'cue.call' })).catch(function() {});
          }
        } catch (_) {}
      }

      function enableMicWithRetry(attempt) {
        if (closed || !room || !room.localParticipant) return;
        try {
          Promise.resolve(room.localParticipant.setMicrophoneEnabled(!desiredMuted)).catch(function(err) {
            if (closed) return;
            if (attempt < 1) {
              setTimeout(function() { enableMicWithRetry(attempt + 1); }, 400);
              return;
            }
            post({ type: 'error', code: 'microphone', message: '无法启用通话麦克风：' + (err && err.message ? err.message : String(err)) });
          });
        } catch (err) {
          if (attempt < 1) {
            setTimeout(function() { enableMicWithRetry(attempt + 1); }, 400);
          }
        }
      }

      function completeAnswer() {
        if (answered || closed) return;
        var delayMs = Math.max(0, 300 - (Date.now() - connectAt));
        setTimeout(function() {
          if (answered || closed) return;
          answered = true;
          keepAliveAudio();
          post({ type: 'state', state: 'connected' });
          updateAgentPhase();
          enableMicWithRetry(0);
          sendAnsweredSignal();
          if (findAgentParticipant()) {
            answeredSentToAgent = true;
          }
        }, delayMs);
      }

      room.on(RoomEvent.TrackSubscribed || 'trackSubscribed', function(track, _pub, participant) {
        if (closed || !track) return;
        var audioKind = (Track.Kind && Track.Kind.Audio) || 'audio';
        if (track.kind === audioKind && (!participant || participant.isAgent || !participant.isLocal)) {
          clearDisconnectGrace();
          attachRemoteTrack(track);
          if (!answered) completeAnswer();
        }
      });

      room.on(RoomEvent.TrackUnsubscribed || 'trackUnsubscribed', function(track) {
        if (track) detachRemoteTrack(track);
      });

      room.on(RoomEvent.AudioPlaybackStatusChanged || 'audioPlaybackStatusChanged', function() {
        if (!closed) keepAliveAudio();
      });

      room.on(RoomEvent.ParticipantConnected || 'participantConnected', function(participant) {
        if (closed) return;
        clearDisconnectGrace();
        if (answered && !answeredSentToAgent && (!participant || participant.isAgent)) {
          answeredSentToAgent = true;
          sendAnsweredSignal();
        }
        updateAgentPhase();
      });

      room.on(RoomEvent.ActiveSpeakersChanged || 'activeSpeakersChanged', updateAgentPhase);
      room.on(RoomEvent.ParticipantAttributesChanged || 'participantAttributesChanged', updateAgentPhase);

      function emitCueCaption(isUser, rawText, isFinal) {
        var text = String(rawText || '').trim();
        if (!text) return;
        if (isUser) {
          if (text !== lastUserText || isFinal) {
            lastUserText = text;
            lastBotText = '';
            post({ type: 'caption', role: 'user', text: text, isFinal: Boolean(isFinal) });
          }
        } else if (text !== lastBotText || isFinal) {
          lastBotText = text;
          post({ type: 'caption', role: 'assistant', text: text, isFinal: Boolean(isFinal) });
        }
      }

      room.on(RoomEvent.TranscriptionReceived || 'transcriptionReceived', function(segments, participant) {
        if (closed || !Array.isArray(segments)) return;
        var text = segments.map(function(s) { return (s && s.text) ? String(s.text) : ''; }).join(' ').trim();
        if (!text) return;
        var isUser = !!(participant && participant.isLocal);
        var isFinal = segments.every(function(s) { return Boolean(s && (s.final || s.isFinal)); });
        emitCueCaption(isUser, text, isFinal);
      });

      if (typeof room.registerTextStreamHandler === 'function') {
        try {
          room.registerTextStreamHandler('lk.transcription', function(reader, participantInfo) {
            if (closed || !reader) return;
            var localId = room.localParticipant && room.localParticipant.identity ? String(room.localParticipant.identity) : '';
            var senderId = participantInfo && participantInfo.identity ? String(participantInfo.identity) : '';
            var isUser = Boolean(localId && senderId && localId === senderId);
            var accumulated = '';
            var handleFull = function(full) {
              if (!closed && full) emitCueCaption(isUser, full, true);
            };
            if (typeof Symbol !== 'undefined' && Symbol.asyncIterator && typeof reader[Symbol.asyncIterator] === 'function') {
              (async function() {
                try {
                  for await (var chunk of reader) {
                    if (closed) return;
                    if (chunk) {
                      accumulated += String(chunk);
                      emitCueCaption(isUser, accumulated, false);
                    }
                  }
                  if (!closed && accumulated.trim()) emitCueCaption(isUser, accumulated, true);
                } catch (_) {
                  if (typeof reader.readAll === 'function') {
                    Promise.resolve(reader.readAll()).then(handleFull).catch(function() {});
                  }
                }
              })();
            } else if (typeof reader.readAll === 'function') {
              Promise.resolve(reader.readAll()).then(handleFull).catch(function() {});
            }
          });
        } catch (_) {}
      }

      room.on(RoomEvent.ParticipantDisconnected || 'participantDisconnected', function(participant) {
        if (closed) return;
        if (participant && !participant.isAgent && room.remoteParticipants && room.remoteParticipants.size > 0) {
          return;
        }
        if (!disconnectGraceTimer) {
          disconnectGraceTimer = setTimeout(function() {
            disconnectGraceTimer = null;
            if (closed) return;
            if (!findAgentParticipant()) {
              closed = true;
              cleanupAllTimersAndTracks();
              post({ type: 'state', state: 'ended' });
            }
          }, 10000);
        }
      });

      room.on(RoomEvent.ConnectionStateChanged || 'connectionStateChanged', function(connState) {
        if (closed) return;
        var s = String(connState || '').toLowerCase();
        if (s === 'connected' && answered) {
          clearDisconnectGrace();
          keepAliveAudio();
          post({ type: 'state', state: 'connected' });
          updateAgentPhase();
        }
      });

      room.on(RoomEvent.Reconnecting || 'reconnecting', function() {
        if (closed || reconnectingTimer) return;
        reconnectingTimer = setTimeout(function() {
          reconnectingTimer = null;
          if (!closed) post({ type: 'state', state: 'connecting', stage: 'reconnecting' });
        }, 3200);
      });

      room.on(RoomEvent.Reconnected || 'reconnected', function() {
        if (!closed) {
          clearDisconnectGrace();
          keepAliveAudio();
          post({ type: 'state', state: 'connected' });
          updateAgentPhase();
        }
      });

      room.on(RoomEvent.Disconnected || 'disconnected', function() {
        if (!closed) {
          closed = true;
          cleanupAllTimersAndTracks();
          post({ type: 'state', state: 'ended' });
        }
      });

      audioKeepAliveTimer = setInterval(function() {
        keepAliveAudio();
      }, 2500);

      if (typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', function() {
          if (!closed) {
            keepAliveAudio();
            setTimeout(keepAliveAudio, 350);
            setTimeout(keepAliveAudio, 1200);
          }
        });
      }

      window.__hermesCueVoiceControl = {
        onBackground: function() {
          if (!closed) {
            keepAliveAudio();
            setTimeout(keepAliveAudio, 400);
          }
        },
        setMuted: function(m) {
          desiredMuted = !!m;
          try {
            if (room && room.localParticipant) {
              Promise.resolve(room.localParticipant.setMicrophoneEnabled(!desiredMuted)).catch(function() {});
            }
          } catch (_) {}
        },
        setSpeaker: function(enabled) {
          keepAliveAudio();
        },
        hangUp: function() {
          closed = true;
          cleanupAllTimersAndTracks();
          try {
            if (room && typeof room.disconnect === 'function') Promise.resolve(room.disconnect()).catch(function() {});
          } catch (_) {}
        }
      };

      Promise.resolve(room.connect(LIVEKIT_URL, PARTICIPANT_TOKEN)).then(function() {
        if (closed) return;
        try {
          unlockRoomAudio();
          if (room.remoteParticipants) {
            room.remoteParticipants.forEach(function(participant) {
              if (!participant || !participant.trackPublications) return;
              participant.trackPublications.forEach(function(pub) {
                var audioKind = (Track.Kind && Track.Kind.Audio) || 'audio';
                if (pub && pub.track && pub.track.kind === audioKind) {
                  attachRemoteTrack(pub.track);
                }
              });
            });
          }
          completeAnswer();
        } catch (_) {}
      }).catch(function(err) {
        if (closed) return;
        cleanupAllTimersAndTracks();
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
      },
      onEnterBackground: { [weak self] in
        self?.webView?.evaluateJavaScript("window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.onBackground();", completionHandler: nil)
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
        current?.navigationDelegate = nil
        current?.uiDelegate = nil
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesCueVoice")
        current?.stopLoading()
        current?.removeFromSuperview()
      }
      Task { @MainActor [weak current] in
        try? await Task.sleep(nanoseconds: 250_000_000)
        current?.navigationDelegate = nil
        current?.uiDelegate = nil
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
    guard webView != nil else { return }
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
        if !wasConnected {
          setMuted(isMuted)
          audioController.reassertOutputRouteOnly()
          let speakerEnabled = audioController.loudspeaker
          webView?.evaluateJavaScript(
            "window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.setSpeaker(\(speakerEnabled ? "true" : "false"));",
            completionHandler: nil
          )
          audioController.schedulePostConnectRouteReassert(
            isStillActive: { [weak self] in
              guard let self else { return false }
              return self.startSeq == seq && self.webView != nil
            },
            onReassert: { [weak self] speakerEnabled in
              self?.webView?.evaluateJavaScript(
                "window.__hermesCueVoiceControl && window.__hermesCueVoiceControl.setSpeaker(\(speakerEnabled ? "true" : "false"));",
                completionHandler: nil
              )
            }
          )
        }
      } else if state == "connecting", (dict["stage"] as? String) == "reconnecting" {
        isConnected = false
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
    let trusted = host.isEmpty || host == "cue.im" || host.hasSuffix(".cue.im")
      || host == "manus.im" || host.hasSuffix(".manus.im")
    decisionHandler(trusted ? .grant : .prompt)
  }

  func webViewWebContentProcessDidTerminate(_ terminatedWebView: WKWebView) {
    guard terminatedWebView === webView else { return }
    emit(["type": "error", "code": "terminated", "message": "Cue 语音引擎进程异常结束，请点击重试。"])
    stop()
  }
}
