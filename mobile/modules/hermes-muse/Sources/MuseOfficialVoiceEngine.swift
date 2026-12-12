import Foundation
import HermesCore
import UIKit
import WebKit

@MainActor
final class MuseOfficialVoiceEngine: NSObject, WKNavigationDelegate, WKUIDelegate {
  static let shared = MuseOfficialVoiceEngine()

  private var webView: WKWebView?
  private var activeAccountId = ""
  private var onEvent: (([String: Any]) -> Void)?
  private var connectTimer: Task<Void, Never>?
  private var isConnected = false
  private let audioController = HermesVoiceAudioController()
  private var isMuted = false
  private var startSeq = 0
  private var lastStage = "loading_page"
  private struct VoiceStartParams {
    let accountId: String
    let sessionId: String?
    let storeId: String
    let cookies: [HTTPCookie]
    let onEvent: ([String: Any]) -> Void
  }
  private var lastStartParams: VoiceStartParams?
  private var terminationRecoveries = 0




  private static let bridgeScript: String = """
  (function() {
    if (window.__hermesMuseOfficialBridgeInstalled) return;
    window.__hermesMuseOfficialBridgeInstalled = true;

    function post(payload) {
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hermesMuseVoice) {
          window.webkit.messageHandlers.hermesMuseVoice.postMessage(payload);
        }
      } catch (_) {}
    }

    post({ type: 'state', state: 'connecting', stage: 'loading_page' });

    var localAudioTracks = [];
    var peerConnections = [];
    var remoteAudioEls = [];
    var remoteAudioTracks = [];
    var fallbackAudioByTrackId = {};
    var trackedAudioContexts = [];
    var desiredMuted = false;
    var desiredSpeaker = true;
    var clickStageDone = { call: false, talk: false };
    var lastUserText = '';
    var lastBotText = '';
    var lastPhase = '';
    var currentStage = 'loading_page';
    var callObserver = null;
    var disconnectGraceTimer = null;
    var audioKeepAliveTimer = null;

    function reportStage(stage) {
      if (stage && stage !== currentStage) {
        currentStage = stage;
        post({ type: 'state', state: 'connecting', stage: stage });
      }
    }

    function syncSpeakerOnEl(el) {
      if (!el) return;
      try {
        el.muted = false;
        el.volume = 1.0;
        el.autoplay = true;
        el.playsInline = true;
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('playsinline', '');
          el.setAttribute('autoplay', '');
        }
        if (remoteAudioEls.indexOf(el) === -1) remoteAudioEls.push(el);
        if (el.paused && (el.srcObject || el.currentSrc || el.src)) {
          var p = el.play();
          if (p && typeof p.catch === 'function') p.catch(function() {});
        }
      } catch (_) {}
    }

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

    function hasActiveElForTrack(track) {
      if (!track || !track.id) return false;
      var lists = [remoteAudioEls];
      try { lists.push(document.querySelectorAll('audio')); } catch (_) {}
      for (var i = 0; i < lists.length; i++) {
        var col = lists[i];
        if (!col) continue;
        for (var j = 0; j < col.length; j++) {
          var el = col[j];
          if (!el || !el.srcObject || typeof el.srcObject.getAudioTracks !== 'function') continue;
          var tracks = el.srcObject.getAudioTracks();
          for (var k = 0; k < tracks.length; k++) {
            if (tracks[k] && tracks[k].id === track.id) return true;
          }
        }
      }
      return false;
    }

    function ensureFallbackElForTrack(track) {
      if (!track || track.kind !== 'audio' || track.readyState === 'ended') return;
      if (hasActiveElForTrack(track)) return;
      if (fallbackAudioByTrackId[track.id]) {
        syncSpeakerOnEl(fallbackAudioByTrackId[track.id]);
        return;
      }
      try {
        var audio = document.createElement('audio');
        audio.style.display = 'none';
        audio.autoplay = true;
        audio.playsInline = true;
        audio.muted = false;
        audio.volume = 1.0;
        audio.setAttribute('playsinline', '');
        audio.setAttribute('autoplay', '');
        audio.srcObject = new MediaStream([track]);
        var host = document.body || document.documentElement;
        if (host) host.appendChild(audio);
        fallbackAudioByTrackId[track.id] = audio;
        syncSpeakerOnEl(audio);
      } catch (_) {}
    }

    function applyMuteToTracks() {
      for (var i = 0; i < localAudioTracks.length; i++) {
        try { localAudioTracks[i].enabled = !desiredMuted; } catch (_) {}
      }
    }

    function applySpeakerToAudio() {
      resumeAudioContexts();
      for (var i = 0; i < remoteAudioEls.length; i++) syncSpeakerOnEl(remoteAudioEls[i]);
      try {
        var els = document.querySelectorAll('audio');
        for (var j = 0; j < els.length; j++) syncSpeakerOnEl(els[j]);
      } catch (_) {}
      for (var k = 0; k < remoteAudioTracks.length; k++) {
        var t = remoteAudioTracks[k];
        if (!t || t.readyState === 'ended') continue;
        try { t.enabled = true; } catch (_) {}
        if (!hasActiveElForTrack(t)) ensureFallbackElForTrack(t);
      }
    }

    try {
      var origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        if (this && this.tagName === 'AUDIO') syncSpeakerOnEl(this);
        return origPlay.apply(this, arguments);
      };
    } catch (_) {}

    try {
      if (typeof window.Audio === 'function') {
        var OrigAudio = window.Audio;
        window.Audio = function() {
          var a = new (Function.prototype.bind.apply(OrigAudio, [null].concat([].slice.call(arguments))))();
          syncSpeakerOnEl(a);
          return a;
        };
        window.Audio.prototype = OrigAudio.prototype;
      }
    } catch (_) {}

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

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      var origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = function(constraints) {
        return origGUM(constraints).then(function(stream) {
          try {
            var tracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
            for (var i = 0; i < tracks.length; i++) {
              if (localAudioTracks.indexOf(tracks[i]) === -1) localAudioTracks.push(tracks[i]);
            }
            applyMuteToTracks();
          } catch (_) {}
          return stream;
        });
      };
    }

    function decodeCompactStruct(bytes, offset) {
      var pos = offset;
      var len = bytes.length;
      var fields = {};
      var lastId = 0;

      function readVarint() {
        var result = 0;
        var shift = 0;
        while (pos < len) {
          var b = bytes[pos++];
          result += (b & 0x7f) * Math.pow(2, shift);
          if ((b & 0x80) === 0) return result;
          shift += 7;
        }
        return result;
      }

      function zigzag(n) {
        return (n % 2 === 1) ? -((n + 1) / 2) : (n / 2);
      }

      function readBytes() {
        var n = readVarint();
        var end = Math.min(len, pos + n);
        var slice = bytes.subarray(pos, end);
        pos = end;
        return slice;
      }

      function readValue(type) {
        switch (type) {
          case 1: return true;
          case 2: return false;
          case 3: return bytes[pos++] || 0;
          case 4:
          case 5:
          case 6: return zigzag(readVarint());
          case 7: pos = Math.min(len, pos + 8); return 0;
          case 8: return readBytes();
          case 9:
          case 10: {
            var header = bytes[pos++] || 0;
            var size = (header >> 4) & 0x0f;
            if (size === 15) size = readVarint();
            var elemType = header & 0x0f;
            var arr = [];
            for (var i = 0; i < size && pos < len; i++) arr.push(readValue(elemType));
            return arr;
          }
          case 11: {
            var size = readVarint();
            if (size === 0) return {};
            var kv = bytes[pos++] || 0;
            var kt = (kv >> 4) & 0x0f;
            var vt = kv & 0x0f;
            for (var i = 0; i < size && pos < len; i++) { readValue(kt); readValue(vt); }
            return {};
          }
          case 12: {
            var nested = decodeCompactStruct(bytes, pos);
            pos = nested.nextPos;
            return nested.fields;
          }
          default: return null;
        }
      }

      while (pos < len) {
        var tag = bytes[pos++];
        if (tag === 0) break;
        var delta = (tag >> 4) & 0x0f;
        var type = tag & 0x0f;
        var fieldId = delta === 0 ? zigzag(readVarint()) : (lastId + delta);
        lastId = fieldId;
        fields[fieldId] = readValue(type);
      }
      return { fields: fields, nextPos: pos };
    }

    function decodeBinaryStruct(bytes, offset) {
      var pos = offset;
      var len = bytes.length;
      var fields = {};

      function readI16() {
        var v = (bytes[pos] << 8) | bytes[pos + 1];
        pos += 2;
        return v > 0x7fff ? v - 0x10000 : v;
      }

      function readI32() {
        var v = (bytes[pos] * 16777216) + ((bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]);
        pos += 4;
        return v > 0x7fffffff ? v - 0x100000000 : v;
      }

      function readVal(t) {
        switch (t) {
          case 2: return bytes[pos++] !== 0;
          case 3: return bytes[pos++];
          case 4: pos = Math.min(len, pos + 8); return 0;
          case 6: return readI16();
          case 8: return readI32();
          case 10: pos = Math.min(len, pos + 8); return 0;
          case 11: {
            var blen = readI32();
            var slice = bytes.subarray(pos, Math.min(len, pos + blen));
            pos = Math.min(len, pos + blen);
            return slice;
          }
          case 12: {
            var st = decodeBinaryStruct(bytes, pos);
            pos = st.nextPos;
            return st.fields;
          }
          case 13: {
            var kt = bytes[pos++], vt = bytes[pos++], cnt = readI32();
            for (var i = 0; i < cnt && pos < len; i++) { readVal(kt); readVal(vt); }
            return {};
          }
          case 14:
          case 15: {
            var et = bytes[pos++], cnt = readI32();
            var arr = [];
            for (var i = 0; i < cnt && pos < len; i++) arr.push(readVal(et));
            return arr;
          }
          default: return null;
        }
      }

      while (pos < len) {
        var ftype = bytes[pos++];
        if (ftype === 0) break;
        var fid = readI16();
        fields[fid] = readVal(ftype);
      }
      return { fields: fields, nextPos: pos };
    }

    function bytesToUtf8(val) {
      if (!(val instanceof Uint8Array)) return '';
      try {
        return new TextDecoder('utf-8').decode(val);
      } catch (_) {
        return '';
      }
    }

    function parseStateBytes(raw) {
      try {
        var bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        if (!bytes || bytes.length < 2) return null;
        var start = (bytes[0] === 0x82 && bytes.length > 4) ? 2 : 0;
        var root = decodeCompactStruct(bytes, start).fields;
        if (!root || (root[1] === undefined && root[2] === undefined && root[3] === undefined)) {
          root = decodeBinaryStruct(bytes, 0).fields;
        }
        if (root && root[3] instanceof Uint8Array) {
          var inner = decodeCompactStruct(root[3], 0).fields;
          if (!inner || (inner[1] === undefined && inner[2] === undefined && inner[3] === undefined)) {
            inner = decodeBinaryStruct(root[3], 0).fields;
          }
          if (inner) root = inner;
        }
        return root;
      } catch (_) {
        return null;
      }
    }

    function handleStateMessage(raw) {
      var st = parseStateBytes(raw);
      if (!st) return;
      var code = typeof st[1] === 'number' ? st[1] : 0;
      var phase = code === 2 ? 'listening' : code === 3 ? 'thinking' : code === 4 ? 'speaking' : '';
      if (phase && phase !== lastPhase) {
        lastPhase = phase;
        post({ type: 'phase', phase: phase });
      }
      var userBox = st[2] && st[2][1];
      if (userBox && userBox[1]) {
        var ut = bytesToUtf8(userBox[1]).trim();
        if (ut && ut !== lastUserText) {
          lastUserText = ut;
          post({ type: 'transcript', role: 'user', text: ut, isFinal: code !== 2 });
        }
      }
      var botStruct = st[3];
      var botCaption = botStruct && botStruct[1];
      if (botCaption && botCaption[1]) {
        var bt = bytesToUtf8(botCaption[1]).trim();
        var isLast = Boolean(botStruct && botStruct[11]);
        if (bt && (bt !== lastBotText || isLast)) {
          lastBotText = bt;
          post({ type: 'transcript', role: 'assistant', text: bt, isFinal: isLast });
        }
      }
    }

    function attachChannel(ch) {
      if (!ch || ch.__hermesHooked) return;
      ch.__hermesHooked = true;
      var label = String(ch.label || '');
      if (label === 'genai_session_info') {
        ch.addEventListener('message', function() {
          post({ type: 'state', state: 'ready' });
        });
      } else if (label === 'genai_state_delivery') {
        ch.addEventListener('message', function(ev) {
          if (ev && ev.data && typeof ev.data !== 'string') handleStateMessage(ev.data);
        });
      } else if (label === 'UllcConnectionTerminated') {
        ch.addEventListener('message', function() {
          post({ type: 'state', state: 'ended' });
        });
      }
    }

    if (typeof window.RTCPeerConnection === 'function') {
      var OrigPC = window.RTCPeerConnection;
      window.RTCPeerConnection = function() {
        var pc = new (Function.prototype.bind.apply(OrigPC, [null].concat([].slice.call(arguments))))();
        peerConnections.push(pc);
        try {
          var origCreateDC = pc.createDataChannel.bind(pc);
          pc.createDataChannel = function() {
            var ch = origCreateDC.apply(pc, arguments);
            attachChannel(ch);
            return ch;
          };
          pc.addEventListener('datachannel', function(ev) {
            if (ev && ev.channel) attachChannel(ev.channel);
          });
          pc.addEventListener('track', function(ev) {
            try {
              var tr = ev && ev.track;
              if (!tr || tr.kind !== 'audio') return;
              try { tr.enabled = true; } catch (_) {}
              if (remoteAudioTracks.indexOf(tr) === -1) remoteAudioTracks.push(tr);
              if (typeof tr.addEventListener === 'function') {
                tr.addEventListener('unmute', function() { applySpeakerToAudio(); });
              }
              setTimeout(function() { applySpeakerToAudio(); }, 220);
              setTimeout(function() { applySpeakerToAudio(); }, 900);
            } catch (_) {}
          });
          pc.addEventListener('connectionstatechange', function() {
            var state = pc.connectionState;
            if (state === 'connected') {
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              try { clearInterval(bootTimer); } catch (_) {}
              if (callObserver) { try { callObserver.disconnect(); } catch (_) {} callObserver = null; }
              applySpeakerToAudio();
              post({ type: 'state', state: 'connected' });
            } else if (state === 'connecting') {
              reportStage('joining_rtc');
            } else if (state === 'disconnected') {
              try { if (typeof pc.restartIce === 'function') pc.restartIce(); } catch (_) {}
              if (!disconnectGraceTimer) {
                disconnectGraceTimer = setTimeout(function() {
                  disconnectGraceTimer = null;
                  if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
                    post({ type: 'state', state: 'ended' });
                  }
                }, 10000);
              }
            } else if (state === 'failed') {
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              post({ type: 'error', code: 'webrtc_failed', message: 'Muse WebRTC 音频通道受阻，请确认代理已开启 UDP 转发，并放行 facebook.com / fbcdn.net / meta.ai 及 IP-ASN,32934。' });
            } else if (state === 'closed') {
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              post({ type: 'state', state: 'ended' });
            }
          });
          pc.addEventListener('iceconnectionstatechange', function() {
            var ice = pc.iceConnectionState;
            if (ice === 'checking') {
              reportStage('joining_rtc');
            } else if (ice === 'connected' || ice === 'completed') {
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              try { clearInterval(bootTimer); } catch (_) {}
              if (callObserver) { try { callObserver.disconnect(); } catch (_) {} callObserver = null; }
              applySpeakerToAudio();
              post({ type: 'state', state: 'connected' });
            } else if (ice === 'disconnected') {
              try { if (typeof pc.restartIce === 'function') pc.restartIce(); } catch (_) {}
              if (!disconnectGraceTimer) {
                disconnectGraceTimer = setTimeout(function() {
                  disconnectGraceTimer = null;
                  if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
                    post({ type: 'state', state: 'ended' });
                  }
                }, 10000);
              }
            } else if (ice === 'failed') {
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              post({ type: 'error', code: 'webrtc_failed', message: 'Muse WebRTC ICE 握手失败，请确认代理支持 UDP 转发并放行 facebook.com / fbcdn.net / meta.ai 及 IP-ASN,32934。' });
            }
          });
        } catch (_) {}
        return pc;
      };
      window.RTCPeerConnection.prototype = OrigPC.prototype;
      if (OrigPC.generateCertificate) window.RTCPeerConnection.generateCertificate = OrigPC.generateCertificate.bind(OrigPC);
    }

    function isClickable(el) {
      if (!el) return false;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function labelParts(el) {
      return [
        (el.getAttribute('aria-label') || '').trim(),
        (el.getAttribute('title') || '').trim(),
        (el.innerText || '').trim(),
      ].filter(Boolean);
    }

    function scanCallStart() {
      if (document.querySelector('[data-pel-impression="login_page_impression"]') || /\\/login/.test(location.pathname || '')) {
        post({ type: 'error', code: 'auth_required', message: 'Muse 登录态已失效，请前往账号管理重新登录 Muse。' });
        return true;
      }
      if (!clickStageDone.call) reportStage('waiting_button');
      var buttons = document.querySelectorAll('button,[role="button"],a[aria-label]');
      if (!clickStageDone.talk) {
        for (var i = 0; i < buttons.length; i++) {
          var el = buttons[i];
          if (!isClickable(el)) continue;
          var joined = labelParts(el).join(' ').toLowerCase();
          if (/与\\s*muse\\s*交谈|talk to muse|start talking/.test(joined)) {
            clickStageDone.talk = true;
            reportStage('clicking_call');
            el.click();
            return true;
          }
        }
      }
      if (!clickStageDone.call) {
        var exactBtn = document.querySelector('button[aria-label="通话"], button[aria-label="Call"]');
        if (exactBtn && isClickable(exactBtn)) {
          clickStageDone.call = true;
          reportStage('clicking_call');
          exactBtn.click();
          return false;
        }
        for (var j = 0; j < buttons.length; j++) {
          var btn = buttons[j];
          if (!isClickable(btn)) continue;
          var parts = labelParts(btn);
          if (!parts.length) continue;
          var joinedCall = parts.join(' ').toLowerCase();
          if (/mute|end|hang|close|stop|cancel|dictat|record|setting|menu|attach|upload|语音输入|关闭|结束|静音/.test(joinedCall)) continue;
          var match = parts.some(function(p) {
            return /^(通话|语音通话|实时通话|call|voice|talk|start call|voice call|live)$/.test(p.toLowerCase());
          });
          if (match) {
            clickStageDone.call = true;
            reportStage('clicking_call');
            btn.click();
            return false;
          }
        }
      }
      return false;
    }

    var bootTries = 0;
    var bootTimer = setInterval(function() {
      bootTries += 1;
      var finished = scanCallStart();
      if (finished || bootTries >= 56) clearInterval(bootTimer);
    }, 450);

    if (typeof MutationObserver === 'function' && document.documentElement) {
      callObserver = new MutationObserver(function() {
        scanCallStart();
      });
      callObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    audioKeepAliveTimer = setInterval(function() {
      applySpeakerToAudio();
    }, 1200);

    window.__hermesMuseVoiceControl = {
      setMuted: function(m) {
        desiredMuted = !!m;
        applyMuteToTracks();
      },
      setSpeaker: function(enabled) {
        desiredSpeaker = !!enabled;
        applySpeakerToAudio();
      },
      hangUp: function() {
        try { clearInterval(bootTimer); } catch (_) {}
        try { if (audioKeepAliveTimer) { clearInterval(audioKeepAliveTimer); audioKeepAliveTimer = null; } } catch (_) {}
        try { if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; } } catch (_) {}
        try { if (callObserver) { callObserver.disconnect(); callObserver = null; } } catch (_) {}
        try {
          var buttons = document.querySelectorAll('button,[role="button"]');
          for (var i = 0; i < buttons.length; i++) {
            var el = buttons[i];
            if (!isClickable(el)) continue;
            var txt = labelParts(el).join(' ').toLowerCase();
            if (/结束通话|挂断|end call|hang up/.test(txt)) {
              el.click();
              break;
            }
          }
        } catch (_) {}
        for (var j = 0; j < localAudioTracks.length; j++) {
          try { localAudioTracks[j].stop(); } catch (_) {}
        }
        for (var k = 0; k < peerConnections.length; k++) {
          try { peerConnections[k].close(); } catch (_) {}
        }
      },
    };
  })();
  """

  func start(accountId: String, sessionId: String?, storeId: String, cookies: [HTTPCookie], onEvent: @escaping ([String: Any]) -> Void, isRecovery: Bool = false) async {
    let seq = startSeq + 1
    startSeq = seq
    if !isRecovery {
      terminationRecoveries = 0
    }
    lastStartParams = VoiceStartParams(accountId: accountId, sessionId: sessionId, storeId: storeId, cookies: cookies, onEvent: onEvent)
    stopInternal(deactivateAudio: false)
    self.activeAccountId = accountId
    self.onEvent = onEvent
    self.isConnected = false
    self.isMuted = false
    audioController.loudspeaker = true
    self.lastStage = "loading_page"

    emit(["type": "state", "state": "connecting", "stage": "loading_page"])
    let granted = await HermesVoiceAudioController.requestMicrophonePermission()
    guard seq == startSeq else { return }
    guard granted else {
      emit(["type": "error", "code": "permission", "message": "Microphone permission denied"])
      stopInternal(deactivateAudio: true)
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
    if #available(iOS 17.0, *), let uuid = UUID(uuidString: storeId) {
      let dataStore = HermesWebsiteDataStoreRegistry.store(for: uuid)
      for cookie in cookies {
        await dataStore.httpCookieStore.setCookie(cookie)
      }
      configuration.websiteDataStore = dataStore
    }
    guard seq == startSeq else { return }
    configuration.limitsNavigationsToAppBoundDomains = false
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    configuration.userContentController.add(
      HermesWeakScriptMessageHandler { [weak self] body in
        guard let dict = body as? [String: Any],
              let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
        Task { @MainActor [weak self] in
          self?.handleScriptMessageData(data)
        }
      },
      name: "hermesMuseVoice"
    )
    configuration.userContentController.addUserScript(
      WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )

    let window = HermesWebKitUtils.keyWindow()
    let frame = window?.bounds ?? CGRect(x: 0, y: 0, width: 390, height: 844)
    let view = WKWebView(frame: frame, configuration: configuration)
    view.customUserAgent = MuseAccountWebView.safariUserAgent()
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

    let cleanSid = (sessionId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let encodedSid = cleanSid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? cleanSid
    let targetUrlString = (!cleanSid.isEmpty && !cleanSid.hasPrefix("muse:") && !cleanSid.contains("/"))
      ? "https://muse.ai/chat/\(encodedSid)"
      : "https://muse.ai/"
    if let url = URL(string: targetUrlString) ?? URL(string: "https://muse.ai/") {
      view.load(URLRequest(url: url))
    }

    connectTimer = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 35_000_000_000)
      guard let self, self.startSeq == seq, !self.isConnected else { return }
      let stageMsg: String
      switch self.lastStage {
      case "joining_rtc":
        stageMsg = "Muse WebRTC 音频握手超时，请检查代理是否开启 UDP 转发并放行 facebook.com / meta.ai。"
      case "waiting_button":
        stageMsg = "未在 Muse 页面找到通话入口，请确认网络正常或前往账号管理重新验证 Muse 登录态。"
      default:
        stageMsg = "Muse 通话连接超时，请检查代理/网络后重试。"
      }
      self.emit(["type": "error", "code": "timeout", "stage": self.lastStage, "message": stageMsg])
      self.stopInternal(deactivateAudio: true)
    }
  }


  func setMuted(_ muted: Bool) {
    self.isMuted = muted
    webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.setMuted(\(muted ? "true" : "false"));", completionHandler: nil)
  }

  func setSpeaker(_ enabled: Bool) {
    audioController.setSpeaker(enabled)
    webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.setSpeaker(\(enabled ? "true" : "false"));", completionHandler: nil)
  }

  func stop() {
    startSeq += 1
    lastStartParams = nil
    terminationRecoveries = 0
    stopInternal(deactivateAudio: true)
  }

  private func stopInternal(deactivateAudio: Bool) {
    connectTimer?.cancel()
    connectTimer = nil
    isConnected = false
    activeAccountId = ""
    audioController.deactivate(deactivateAudioSession: false)
    if let current = webView {
      webView = nil
      current.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.hangUp();") { [weak current] _, _ in
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesMuseVoice")
        current?.stopLoading()
        current?.removeFromSuperview()
      }
      Task { @MainActor [weak current] in
        try? await Task.sleep(nanoseconds: 250_000_000)
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesMuseVoice")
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
      if let stage = dict["stage"] as? String, !stage.isEmpty {
        lastStage = stage
      }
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
    let trusted = host == "muse.ai" || host.hasSuffix(".muse.ai")
      || host == "museai.com" || host.hasSuffix(".museai.com")
      || host == "meta.ai" || host.hasSuffix(".meta.ai")
    decisionHandler(trusted ? .grant : .prompt)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let nsError = error as NSError
    if nsError.code == NSURLErrorCancelled { return }
    emit(["type": "error", "code": "network", "message": error.localizedDescription])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if let params = lastStartParams, terminationRecoveries < 2 {
      terminationRecoveries += 1
      emit(["type": "state", "state": "connecting", "stage": "loading_page"])
      Task { @MainActor [weak self] in
        guard let self else { return }
        await self.start(
          accountId: params.accountId,
          sessionId: params.sessionId,
          storeId: params.storeId,
          cookies: params.cookies,
          onEvent: params.onEvent,
          isRecovery: true
        )
      }
      return
    }
    emit(["type": "error", "code": "terminated", "message": "Muse 语音引擎进程异常重启，请点击重试。"])
    stop()
  }
}
