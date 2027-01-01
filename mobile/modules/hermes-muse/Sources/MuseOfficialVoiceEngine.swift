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
    let onClearStaleVmCookies: (@Sendable () async -> Void)?
    let onEvent: ([String: Any]) -> Void
  }
  private var lastStartParams: VoiceStartParams?
  private var terminationRecoveries = 0
  private var staleCookieRecoveries = 0
  private var navigationRetryCount = 0
  private var micStallRecoveries = 0
  private var inPageRecoveryRestarts = 0
  private var reconnectWatchdogTimer: Task<Void, Never>?
  private var warmWebView: WKWebView?
  private var warmAccountId = ""
  private var warmTargetUrl = ""
  private var warmStoreId = ""
  private var warmCreatedAt: Date?
  private var warmSeq = 0
  private var backgroundObserver: NSObjectProtocol?
  private var memoryWarningObserver: NSObjectProtocol?
  private static let warmTtlSeconds: TimeInterval = 420
  private static let preferTcpDefaultsKey = "hermes.muse.voice.prefer-tcp.v1"
  private var userPreferTcp: Bool = UserDefaults.standard.bool(forKey: MuseOfficialVoiceEngine.preferTcpDefaultsKey)
  private var autoTcpFallbackActive = false
  private var effectivePreferTcp: Bool { userPreferTcp || autoTcpFallbackActive }

  func currentAccountId() -> String? {
    guard webView != nil, !activeAccountId.isEmpty else { return nil }
    return activeAccountId
  }

  func getPreferTcpTransport() -> Bool {
    userPreferTcp
  }

  func setPreferTcpTransport(_ enabled: Bool) {
    userPreferTcp = enabled
    UserDefaults.standard.set(enabled, forKey: Self.preferTcpDefaultsKey)
    invalidateWarmView()
    webView?.evaluateJavaScript(
      "window.__hermesMuseVoicePreferTcp = \(effectivePreferTcp ? "true" : "false"); window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.setPreferTcp(\(effectivePreferTcp ? "true" : "false"));",
      completionHandler: nil
    )
  }

  func resetAutoTcpFallback() {
    autoTcpFallbackActive = false
  }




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

    var localAudioTracks = [];
    var peerConnections = [];
    var remoteAudioEls = [];
    var remoteAudioTracks = [];
    var fallbackAudioByTrackId = {};
    var trackedAudioContexts = [];
    var desiredMuted = false;
    var desiredSpeaker = true;
    var userPreferTcp = Boolean(window.__hermesMuseVoiceUserPreferTcp);
    var preferTcpTransport = Boolean(window.__hermesMuseVoicePreferTcp);
    var autoStartEnabled = (window.__hermesMuseVoiceAutoStart !== false);
    var userHungUp = false;
    var inPageRedialCount = 0;
    var inPageRedialTimer = null;
    var healthyStreakTimer = null;
    var iceCheckingStallTimer = null;
    var clickStageDone = { call: false, talk: false };
    var lastUserText = '';
    var lastBotText = '';
    var lastPhase = '';
    var currentStage = 'loading_page';
    var callObserver = null;
    var bootTimer = null;
    var bootTries = 0;
    var disconnectGraceTimer = null;
    var reconnectBannerTimer = null;
    var outboundAudioCheckTimer = null;
    var micHealthTimer = null;
    var audioLevelTimer = null;
    var micCheckDebounceTimer = null;
    var audioKeepAliveTimer = null;
    var captionObserverTimer = null;
    var origGUM = null;
    var lastMicRecoverAt = 0;
    var inPlaceMicRecoveryCount = 0;
    var micRecoveryInFlight = false;
    var lastPostedInputLevel = 0;
    var lastPostedOutputLevel = 0;
    var isWebRtcConnected = false;
    var lastNotifiedConnected = false;
    var connectedAtMs = 0;
    var lastUserDataCaptionAt = 0;
    var lastBotDataCaptionAt = 0;
    var hasReceivedUserDataCaption = false;
    var hasReceivedBotDataCaption = false;
    var lastCallClickAt = 0;
    var lastUnmuteClickAt = 0;
    var lastDomUserText = '';
    var lastDomBotText = '';
    var reportedPageError = false;

    if (autoStartEnabled) {
      post({ type: 'state', state: 'connecting', stage: 'loading_page' });
    }

    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        var reqUrl = '';
        try {
          reqUrl = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
        } catch (_) {}
        return origFetch(input, init).then(function(res) {
          try {
            if (res && (res.status === 401 || res.status === 403)) {
              var lowerUrl = reqUrl.toLowerCase();
              if (lowerUrl.indexOf('/api/hatch/token') !== -1 && res.status === 401 && typeof res.clone === 'function') {
                res.clone().text().then(function(txt) {
                  if (/hatch_vm_auth_no_match/i.test(txt || '')) {
                    post({ type: 'stale_vm_cookie' });
                  } else {
                    post({ type: 'error', code: 'auth_required', message: 'Muse 登录态已失效，请前往账号管理重新登录 Muse。' });
                  }
                }).catch(function() {});
              } else if (lowerUrl.indexOf('/api/auth/check') !== -1 || lowerUrl.indexOf('/api/session') !== -1) {
                post({ type: 'error', code: 'auth_required', message: 'Muse 登录态已失效，请前往账号管理重新登录 Muse。' });
              }
            }
          } catch (_) {}
          return res;
        });
      };
    }

    function reportStage(stage) {
      if (stage && stage !== currentStage) {
        currentStage = stage;
        post({ type: 'state', state: 'connecting', stage: stage });
      }
    }

    function isStreamAudio(el) {
      return Boolean(el && el.srcObject);
    }

    function getPrimaryAudioTrackId(el) {
      if (!el || !el.srcObject || typeof el.srcObject.getAudioTracks !== 'function') return '';
      try {
        var tracks = el.srcObject.getAudioTracks();
        for (var i = 0; i < tracks.length; i++) {
          if (tracks[i] && tracks[i].id && tracks[i].readyState !== 'ended') return tracks[i].id;
        }
        return tracks[0] && tracks[0].id ? tracks[0].id : '';
      } catch (_) {
        return '';
      }
    }

    function hasUnmutedElForTrack(trackId, excludeEl) {
      if (!trackId) return false;
      var lists = [remoteAudioEls];
      try { lists.push(document.querySelectorAll('audio')); } catch (_) {}
      for (var i = 0; i < lists.length; i++) {
        var col = lists[i];
        if (!col) continue;
        for (var j = 0; j < col.length; j++) {
          var cand = col[j];
          if (!cand || cand === excludeEl || cand.muted || Number(cand.volume || 0) <= 0) continue;
          if (!cand.srcObject || typeof cand.srcObject.getAudioTracks !== 'function') continue;
          var tracks = cand.srcObject.getAudioTracks();
          for (var k = 0; k < tracks.length; k++) {
            if (tracks[k] && tracks[k].id === trackId && tracks[k].readyState !== 'ended') return true;
          }
        }
      }
      return false;
    }

    function muteDuplicateWebAudioForTrack(trackId, winnerEl) {
      if (!trackId) return false;
      var mutedAny = false;
      var lists = [remoteAudioEls];
      try { lists.push(document.querySelectorAll('audio')); } catch (_) {}
      for (var i = 0; i < lists.length; i++) {
        var col = lists[i];
        if (!col) continue;
        for (var j = 0; j < col.length; j++) {
          var cand = col[j];
          if (!cand || cand === winnerEl || !cand.__hermesWebCreatedAudio) continue;
          if (getPrimaryAudioTrackId(cand) === trackId) {
            if (!cand.muted || Number(cand.volume || 0) > 0) mutedAny = true;
            cand.muted = true;
            cand.volume = 0;
          }
        }
      }
      return mutedAny;
    }

    function syncSpeakerOnEl(el) {
      if (!el) return;
      try {
        if (!isStreamAudio(el)) {
          el.muted = true;
          el.volume = 0;
          if (!el.paused && typeof el.pause === 'function') el.pause();
          return;
        }
        el.autoplay = true;
        el.playsInline = true;
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('playsinline', '');
          el.setAttribute('autoplay', '');
        }
        if (remoteAudioEls.indexOf(el) === -1) remoteAudioEls.push(el);
        var tid = getPrimaryAudioTrackId(el);
        if (tid && hasUnmutedElForTrack(tid, el)) {
          if (el.__hermesWebCreatedAudio) {
            el.muted = true;
            el.volume = 0;
            return;
          }
          // Prefer real DOM <audio> over Muse's keepalive new Audio() so the same stream never plays twice.
          muteDuplicateWebAudioForTrack(tid, el);
          if (hasUnmutedElForTrack(tid, el)) {
            el.muted = true;
            el.volume = 0;
            return;
          }
        }
        el.muted = false;
        el.volume = 1.0;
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
      return hasUnmutedElForTrack(track.id, null);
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

    function ensureWebMicUnmuted() {
      if (desiredMuted) return;
      var now = Date.now();
      if (lastUnmuteClickAt > 0 && now - lastUnmuteClickAt < 1000) return;
      try {
        var selector = 'button[aria-label="Unmute"], button[aria-label="取消静音"], button[aria-label^="Unmute"], button[aria-label*="unmute" i], button[aria-label*="取消静音"], button[aria-label*="开启麦克风"], button[aria-label*="打开麦克风"]';
        var unmuteBtns = document.querySelectorAll(selector);
        for (var i = 0; i < unmuteBtns.length; i++) {
          var btn = unmuteBtns[i];
          if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
          var lbl = String(btn.getAttribute('aria-label') || '').toLowerCase();
          if (/speaker|audio|sound|volume|扬声器|声音|播报|免提/.test(lbl)) continue;
          var rect = btn.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          lastUnmuteClickAt = now;
          btn.click();
          break;
        }
      } catch (_) {}
    }

    function scheduleMicHealthCheck(delayMs) {
      if (userHungUp || desiredMuted || !isWebRtcConnected) return;
      if (micCheckDebounceTimer) return;
      micCheckDebounceTimer = setTimeout(function() {
        micCheckDebounceTimer = null;
        if (userHungUp || desiredMuted || !isWebRtcConnected) return;
        for (var i = 0; i < peerConnections.length; i++) {
          var p = peerConnections[i];
          if (p && !p.__hermesReplaced && (p.connectionState === 'connected' || p.iceConnectionState === 'connected' || p.iceConnectionState === 'completed')) {
            runMicStatsCheck(p, false);
            break;
          }
        }
      }, delayMs || 650);
    }

    function registerLocalAudioTrack(track) {
      if (!track || track.kind !== 'audio') return;
      if (track.readyState !== 'ended' && localAudioTracks.indexOf(track) === -1) {
        localAudioTracks.push(track);
      }
      if (!track.__hermesTrackHooked && typeof track.addEventListener === 'function') {
        track.__hermesTrackHooked = true;
        track.addEventListener('mute', function() {
          if (!userHungUp && !desiredMuted && isWebRtcConnected) {
            scheduleMicHealthCheck(650);
          }
        });
        track.addEventListener('unmute', function() {
          if (!userHungUp) {
            applyMuteToTracks();
          }
        });
        track.addEventListener('ended', function() {
          pruneEndedLocalTracks();
          if (!userHungUp && !desiredMuted && isWebRtcConnected) {
            scheduleMicHealthCheck(450);
          }
        });
      }
    }

    function collectLiveAudioSenders(pc) {
      var senders = [];
      if (!pc || typeof pc.getSenders !== 'function') return senders;
      try {
        var all = pc.getSenders();
        for (var i = 0; i < all.length; i++) {
          var s = all[i];
          if (!s) continue;
          var tr = s.track;
          if (tr && tr.kind === 'audio') {
            registerLocalAudioTrack(tr);
            senders.push(s);
          } else if (!tr && s.__hermesAudioSender) {
            senders.push(s);
          }
        }
      } catch (_) {}
      return senders;
    }

    function pruneEndedLocalTracks() {
      var live = [];
      for (var i = 0; i < localAudioTracks.length; i++) {
        var t = localAudioTracks[i];
        if (t && t.readyState !== 'ended') live.push(t);
      }
      localAudioTracks = live;
    }

    function hasLiveLocalAudioTrack() {
      pruneEndedLocalTracks();
      return localAudioTracks.length > 0;
    }

    function applyMuteToTracks() {
      pruneEndedLocalTracks();
      for (var i = 0; i < localAudioTracks.length; i++) {
        try { localAudioTracks[i].enabled = !desiredMuted; } catch (_) {}
      }
      for (var p = 0; p < peerConnections.length; p++) {
        var pc = peerConnections[p];
        if (!pc || pc.__hermesReplaced || typeof pc.getSenders !== 'function') continue;
        try {
          var senders = pc.getSenders();
          for (var j = 0; j < senders.length; j++) {
            var st = senders[j] && senders[j].track;
            if (st && st.kind === 'audio' && st.readyState !== 'ended') {
              registerLocalAudioTrack(st);
              st.enabled = !desiredMuted;
            }
          }
        } catch (_) {}
      }
      if (!desiredMuted) {
        ensureWebMicUnmuted();
      }
    }

    function applySpeakerToAudio() {
      resumeAudioContexts();
      for (var i = 0; i < remoteAudioEls.length; i++) syncSpeakerOnEl(remoteAudioEls[i]);
      try {
        var els = document.querySelectorAll('audio');
        for (var j = 0; j < els.length; j++) {
          if (isStreamAudio(els[j])) {
            syncSpeakerOnEl(els[j]);
          } else {
            els[j].muted = true;
            els[j].volume = 0;
            if (!els[j].paused && typeof els[j].pause === 'function') els[j].pause();
          }
        }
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
        if (this && this.tagName === 'AUDIO') {
          if (!isStreamAudio(this)) {
            this.muted = true;
            this.volume = 0;
            return Promise.resolve();
          }
          syncSpeakerOnEl(this);
        }
        return origPlay.apply(this, arguments);
      };
    } catch (_) {}

    try {
      var srcObjDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
      if (srcObjDesc && typeof srcObjDesc.set === 'function') {
        var origSetSrcObj = srcObjDesc.set;
        Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
          configurable: true,
          enumerable: srcObjDesc.enumerable,
          get: srcObjDesc.get,
          set: function(val) {
            origSetSrcObj.call(this, val);
            if (val && this && this.tagName === 'AUDIO') {
              syncSpeakerOnEl(this);
            }
          },
        });
      }
    } catch (_) {}

    try {
      if (typeof window.Audio === 'function') {
        var OrigAudio = window.Audio;
        window.Audio = function() {
          var a = new (Function.prototype.bind.apply(OrigAudio, [null].concat([].slice.call(arguments))))();
          a.__hermesWebCreatedAudio = true;
          a.muted = true;
          a.volume = 0;
          return a;
        };
        window.Audio.prototype = OrigAudio.prototype;
      }
    } catch (_) {}

    function silenceSfxNode(ctx, node) {
      if (!ctx || !node || node.__hermesSfxSilenced) return node;
      node.__hermesSfxSilenced = true;
      try {
        var origConnect = node.connect.bind(node);
        var mutedGain = ctx.createGain();
        mutedGain.gain.value = 0;
        origConnect(mutedGain);
        mutedGain.connect(ctx.destination);
        node.connect = function(dest) { return dest; };
      } catch (_) {}
      return node;
    }

    ['AudioContext', 'webkitAudioContext'].forEach(function(key) {
      try {
        var OrigCtx = window[key];
        if (typeof OrigCtx !== 'function') return;
        window[key] = function() {
          var ctx = new (Function.prototype.bind.apply(OrigCtx, [null].concat([].slice.call(arguments))))();
          if (trackedAudioContexts.indexOf(ctx) === -1) trackedAudioContexts.push(ctx);
          try {
            if (typeof ctx.createOscillator === 'function') {
              var origOsc = ctx.createOscillator.bind(ctx);
              ctx.createOscillator = function() {
                return silenceSfxNode(ctx, origOsc.apply(ctx, arguments));
              };
            }
            if (typeof ctx.createBufferSource === 'function') {
              var origBuf = ctx.createBufferSource.bind(ctx);
              ctx.createBufferSource = function() {
                return silenceSfxNode(ctx, origBuf.apply(ctx, arguments));
              };
            }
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
      origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = function(constraints) {
        return origGUM(constraints).then(function(stream) {
          try {
            var tracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
            for (var i = 0; i < tracks.length; i++) {
              registerLocalAudioTrack(tracks[i]);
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

    function hasStructContent(fields) {
      return Boolean(fields && (fields[1] !== undefined || fields[2] !== undefined || fields[3] !== undefined));
    }

    function parseStateBytes(raw) {
      try {
        var bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        if (!bytes || bytes.length < 2) return null;
        var root = null;
        if (bytes[0] === 0x82 && bytes.length > 4) {
          root = decodeCompactStruct(bytes, 2).fields;
          if (!hasStructContent(root)) {
            var pos = 2;
            while (pos < bytes.length && (bytes[pos] & 0x80) !== 0) pos++;
            pos++;
            var nameLen = 0;
            var shift = 0;
            while (pos < bytes.length) {
              var b = bytes[pos++];
              nameLen += (b & 0x7f) * Math.pow(2, shift);
              if ((b & 0x80) === 0) break;
              shift += 7;
            }
            if (nameLen > 0 && nameLen < 128 && pos + nameLen < bytes.length) {
              pos += nameLen;
              root = decodeCompactStruct(bytes, pos).fields;
            }
          }
        }
        if (!hasStructContent(root)) {
          root = decodeCompactStruct(bytes, 0).fields;
        }
        if (!hasStructContent(root)) {
          root = decodeBinaryStruct(bytes, 0).fields;
        }
        var envelopeBytes = (root && root[3] instanceof Uint8Array) ? root[3]
          : (root && root[1] === undefined && root[2] instanceof Uint8Array) ? root[2]
          : (root && root[2] === undefined && root[3] === undefined && root[1] instanceof Uint8Array) ? root[1]
          : null;
        if (envelopeBytes) {
          var inner = decodeCompactStruct(envelopeBytes, 0).fields;
          if (!hasStructContent(inner)) {
            inner = decodeBinaryStruct(envelopeBytes, 0).fields;
          }
          if (inner && hasStructContent(inner)) root = inner;
        }
        return root;
      } catch (_) {
        return null;
      }
    }

    function extractFirstUtf8String(node, depth) {
      if (!node || depth > 4) return '';
      if (typeof node === 'string') return node.trim();
      if (node instanceof Uint8Array) return bytesToUtf8(node).trim();
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) {
          var arrMatch = extractFirstUtf8String(node[i], depth + 1);
          if (arrMatch) return arrMatch;
        }
        return '';
      }
      if (typeof node === 'object') {
        var keys = Object.keys(node);
        for (var k = 0; k < keys.length; k++) {
          var objMatch = extractFirstUtf8String(node[keys[k]], depth + 1);
          if (objMatch) return objMatch;
        }
      }
      return '';
    }

    function isNonCaptionTimestampOrId(txt) {
      var s = String(txt || '').trim();
      if (!s) return true;
      if (/^\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?$/.test(s)) return true;
      if (/^\\d+(?:\\.\\d+)?$/.test(s)) return true;
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
      if (/^(?:otid|resp|bot|msg)[_-]?[0-9a-zA-Z-]{6,}$/i.test(s)) return true;
      var stripped = s.replace(/^[\\[\\(\\{<「【\\s]+|[\\]\\)\\}>」】.!！。·…\\s]+$/g, '').trim();
      if (/^(?:call[\\s_-]*in(?:\\s+progress)?|calling[\\s_-]*in|call[\\s_-]*out|in[\\s_-]*call|voice[\\s_-]*call|call[\\s_-]*(?:started|connected|ended)|joined[\\s_-]*call|通话已接通|通话开始|语音通话)$/i.test(stripped)) return true;
      return false;
    }

    function normalizeCaptionCompare(s) {
      return String(s || '')
        .replace(/\\s+/g, '')
        .replace(/[，。！？、,.!?;；:："'“”‘’()（）]/g, '')
        .trim()
        .toLowerCase();
    }

    function isNonCaptionMachineToken(txt) {
      var s = String(txt || '').trim();
      if (isNonCaptionTimestampOrId(s)) return true;
      if (/^https?:\\/\\//i.test(s)) return true;
      if (/^[a-z]+\\/[a-z0-9.+-]+$/i.test(s)) return true;
      if (/^[a-z]{2,3}[_-][A-Z]{2}$/.test(s)) return true;
      if (/^(?:[A-Z0-9]+_[A-Z0-9_]+|[a-z0-9]+_[a-z0-9_]+)$/.test(s)) return true;
      if (/^[0-9a-f]{8,}$/i.test(s)) return true;
      return false;
    }

    function extractCaptionString(node, depth, strictToken) {
      if (!node || depth > 4) return '';
      if (typeof node === 'string') {
        var s = node.trim();
        if (!s) return '';
        if (strictToken ? isNonCaptionMachineToken(s) : isNonCaptionTimestampOrId(s)) return '';
        return s;
      }
      if (node instanceof Uint8Array) {
        var u = bytesToUtf8(node).trim();
        if (!u) return '';
        if (strictToken ? isNonCaptionMachineToken(u) : isNonCaptionTimestampOrId(u)) return '';
        return u;
      }
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) {
          var arrMatch = extractCaptionString(node[i], depth + 1, strictToken);
          if (arrMatch) return arrMatch;
        }
        return '';
      }
      if (typeof node === 'object') {
        var keys = Object.keys(node);
        for (var k = 0; k < keys.length; k++) {
          var objMatch = extractCaptionString(node[keys[k]], depth + 1, strictToken);
          if (objMatch) return objMatch;
        }
      }
      return '';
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
      var botStruct = st[3];
      var botCaption = botStruct && botStruct[1];
      var bt = '';
      if (botCaption && botCaption[1]) {
        bt = bytesToUtf8(botCaption[1]).trim();
      }
      if (isNonCaptionTimestampOrId(bt)) bt = '';
      if (!bt && botCaption) {
        bt = extractCaptionString(botCaption, 0, false);
      }
      if (!bt && botStruct && typeof botStruct === 'object') {
        var botCandKeys = [2, 3, 4, 5];
        for (var bk = 0; bk < botCandKeys.length && !bt; bk++) {
          var botCand = botStruct[botCandKeys[bk]];
          if (botCand) {
            bt = extractCaptionString(botCand, 0, true);
          }
        }
      }
      var userBox = st[2] && st[2][1];
      var ut = '';
      if (userBox && userBox[1]) {
        ut = bytesToUtf8(userBox[1]).trim();
      }
      if (isNonCaptionTimestampOrId(ut)) ut = '';
      if (!ut && userBox) {
        ut = extractCaptionString(userBox, 0, false);
      }
      var normUt = normalizeCaptionCompare(ut);
      var normLastUser = normalizeCaptionCompare(lastUserText);
      var isStaleUserRefinement = code === 4 && Boolean(lastBotText) && Boolean(lastUserText) && Boolean(normUt) && (normUt === normLastUser || normUt.indexOf(normLastUser) === 0 || normLastUser.indexOf(normUt) === 0);
      // Never re-emit stale st[2] user text while the bot is actively speaking with its own caption.
      if (ut && ut !== lastUserText && !(code === 4 && bt) && !isStaleUserRefinement) {
        lastUserText = ut;
        lastBotText = '';
        lastDomBotText = '';
        hasReceivedUserDataCaption = true;
        lastUserDataCaptionAt = Date.now();
        post({ type: 'transcript', role: 'user', text: ut, isFinal: code !== 2 });
      }
      var isLast = Boolean(botStruct && botStruct[11]);
      if (bt && (bt !== lastBotText || isLast)) {
        lastBotText = bt;
        hasReceivedBotDataCaption = true;
        lastBotDataCaptionAt = Date.now();
        post({ type: 'transcript', role: 'assistant', text: bt, isFinal: isLast });
      }
    }

    function unwrapJsonPayload(obj) {
      if (!obj || typeof obj !== 'object') return obj;
      if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) return obj.data;
      if (obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)) return obj.payload;
      if (obj.event && typeof obj.event === 'object' && !Array.isArray(obj.event)) return obj.event;
      if (obj.message && typeof obj.message === 'object' && !Array.isArray(obj.message)) return obj.message;
      return obj;
    }

    function handleTextChannelMessage(rawStr) {
      if (typeof rawStr !== 'string') return;
      var trimmed = rawStr.trim();
      if (!trimmed || (trimmed.charAt(0) !== '{' && trimmed.charAt(0) !== '[')) return;
      try {
        var parsed = JSON.parse(trimmed);
        var items = Array.isArray(parsed) ? parsed : [parsed];
        for (var idx = 0; idx < items.length; idx++) {
          var rootObj = items[idx];
          if (!rootObj || typeof rootObj !== 'object') continue;
          var obj = unwrapJsonPayload(rootObj);
          var rawPhase = String(obj.phase || obj.state || obj.agent_state || obj.status || rootObj.phase || rootObj.state || '').toLowerCase();
          var mappedPhase = rawPhase === 'listening' || rawPhase === 'thinking' || rawPhase === 'speaking' ? rawPhase : '';
          if (mappedPhase && mappedPhase !== lastPhase) {
            lastPhase = mappedPhase;
            post({ type: 'phase', phase: mappedPhase });
          }
          var role = String(obj.role || obj.speaker || obj.sender || obj.author || obj.from || obj.speaker_type || obj.speakerType || rootObj.role || rootObj.speaker || '').toLowerCase();
          var evtType = String(obj.type || rootObj.type || '').toLowerCase();
          var isUserRole = /^(user|human|self|local|client|caller)$/.test(role) || obj.is_user === true || obj.isUser === true;
          var userObjText = typeof obj.user_utterance === 'string' ? obj.user_utterance : (obj.user_utterance && obj.user_utterance.text ? obj.user_utterance.text : '');
          var asrObjText = typeof obj.asr === 'string' ? obj.asr : (obj.asr && obj.asr.text ? obj.asr.text : '');
          var botObjText = typeof obj.bot_response === 'string' ? obj.bot_response : (obj.bot_response && obj.bot_response.text ? obj.bot_response.text : '');
          var capText = typeof obj.caption === 'string' ? obj.caption : (obj.caption && obj.caption.text ? obj.caption.text : '');
          var genericText = obj.text || obj.transcript || capText || obj.content || obj.utterance || obj.delta || '';
          var userText = String(obj.user_text || obj.userText || obj.user_transcript || obj.userTranscript || userObjText || asrObjText || (isUserRole ? genericText : '')).trim();
          var explicitBotText = String(obj.assistant_text || obj.assistantText || obj.bot_text || obj.botText || botObjText || obj.response_text || obj.responseText || obj.output_text || obj.outputText || '').trim();
          var inferBotRole = !isUserRole && (Boolean(role) || obj.is_user === false || obj.isUser === false || /assistant|bot|agent|ai|model|response|reply|tts|output|caption/.test(evtType) || lastPhase === 'speaking');
          var botText = (explicitBotText || (!userText && inferBotRole ? String(genericText || '') : '')).trim();
          if (isNonCaptionTimestampOrId(userText)) userText = '';
          if (isNonCaptionTimestampOrId(botText)) botText = '';
          var isFinal = Boolean(obj.is_final || obj.isFinal || obj.final);
          if (userText && userText !== lastUserText && !(mappedPhase === 'speaking' && botText)) {
            lastUserText = userText;
            lastBotText = '';
            lastDomBotText = '';
            hasReceivedUserDataCaption = true;
            lastUserDataCaptionAt = Date.now();
            post({ type: 'transcript', role: 'user', text: userText, isFinal: isFinal });
          }
          if (botText && (botText !== lastBotText || isFinal)) {
            lastBotText = botText;
            hasReceivedBotDataCaption = true;
            lastBotDataCaptionAt = Date.now();
            post({ type: 'transcript', role: 'assistant', text: botText, isFinal: isFinal });
          }
        }
      } catch (_) {}
    }

    function looksLikeUtf8Json(bytes) {
      if (!bytes || !bytes.length) return false;
      var i = 0;
      while (i < bytes.length && i < 16) {
        var b = bytes[i];
        if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) { i++; continue; }
        return b === 0x7b || b === 0x5b;
      }
      return false;
    }

    function handleBinaryDataChannel(raw) {
      try {
        var bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        if (!bytes || !bytes.length) return;
        if (looksLikeUtf8Json(bytes)) {
          handleTextChannelMessage(bytesToUtf8(bytes));
          return;
        }
        handleStateMessage(bytes);
      } catch (_) {}
    }

    function attachChannel(ch) {
      if (!ch || ch.__hermesHooked) return;
      ch.__hermesHooked = true;
      var label = String(ch.label || '');
      if (label === 'genai_session_info') {
        ch.addEventListener('message', function() {
          post({ type: 'state', state: 'ready' });
        });
      } else if (label === 'UllcConnectionTerminated') {
        ch.addEventListener('message', function() {
          if (userHungUp) return;
          if (!hasOtherLivePeer(null) && triggerInPageRedial('ullc_terminated')) return;
          post({ type: 'state', state: 'ended' });
        });
      } else {
        // Handle genai_state_delivery, transcript, caption, state, and any JSON/Thrift text/binary data channels
        ch.addEventListener('message', function(ev) {
          if (!ev || !ev.data) return;
          if (typeof ev.data === 'string') {
            handleTextChannelMessage(ev.data);
          } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob && typeof ev.data.arrayBuffer === 'function') {
            ev.data.arrayBuffer().then(handleBinaryDataChannel).catch(function() {});
          } else {
            handleBinaryDataChannel(ev.data);
          }
        });
      }
    }

    function clearCallDiscovery() {
      try { if (bootTimer) { clearInterval(bootTimer); bootTimer = null; } } catch (_) {}
      if (callObserver) { try { callObserver.disconnect(); } catch (_) {} callObserver = null; }
    }

    function isTcpCandidateLine(line) {
      return /\\s+tcp\\s+/i.test(String(line || ''));
    }

    function isUdpCandidateLine(line) {
      return /\\s+udp\\s+/i.test(String(line || ''));
    }

    function sdpHasTcpCandidate(sdp) {
      return typeof sdp === 'string' && /^a=candidate:.*\\s+tcp\\s+/im.test(sdp);
    }

    function filterSdpForTcp(sdp) {
      if (!sdpHasTcpCandidate(sdp)) return sdp;
      var lines = sdp.split(/\\r\\n|\\n/);
      var kept = [];
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (/^a=candidate:/i.test(line) && isUdpCandidateLine(line) && !isTcpCandidateLine(line)) {
          continue;
        }
        kept.push(line);
      }
      return kept.join('\\r\\n');
    }

    function prioritizeTcpIceServers(rawConfig) {
      if (!rawConfig || typeof rawConfig !== 'object') return rawConfig;
      var next = {};
      var keys = Object.keys(rawConfig);
      for (var i = 0; i < keys.length; i++) next[keys[i]] = rawConfig[keys[i]];
      if (!next.bundlePolicy) next.bundlePolicy = 'max-bundle';
      if (!next.rtcpMuxPolicy) next.rtcpMuxPolicy = 'require';
      if (preferTcpTransport && Array.isArray(next.iceServers)) {
        var tcpFirst = [];
        var others = [];
        for (var j = 0; j < next.iceServers.length; j++) {
          var srv = next.iceServers[j];
          var urls = srv && (Array.isArray(srv.urls) ? srv.urls.join(' ') : String(srv.urls || ''));
          if (/turns:|transport=tcp/i.test(urls)) tcpFirst.push(srv);
          else others.push(srv);
        }
        next.iceServers = tcpFirst.concat(others);
      }
      return next;
    }

    function clearIceRecoveryTimers() {
      if (iceCheckingStallTimer) { clearTimeout(iceCheckingStallTimer); iceCheckingStallTimer = null; }
    }

    function markConnectedHealthy() {
      clearIceRecoveryTimers();
      if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
      if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; }
      if (inPageRedialTimer) { clearTimeout(inPageRedialTimer); inPageRedialTimer = null; }
      if (healthyStreakTimer) { clearTimeout(healthyStreakTimer); }
      healthyStreakTimer = setTimeout(function() {
        healthyStreakTimer = null;
        if (isWebRtcConnected && !userHungUp) {
          inPageRedialCount = 0;
          inPlaceMicRecoveryCount = 0;
          post({ type: 'call_healthy' });
        }
      }, 25000);
    }

    function clearMicWatchdogTimers() {
      if (outboundAudioCheckTimer) { clearTimeout(outboundAudioCheckTimer); outboundAudioCheckTimer = null; }
      if (micHealthTimer) { clearInterval(micHealthTimer); micHealthTimer = null; }
      if (audioLevelTimer) { clearInterval(audioLevelTimer); audioLevelTimer = null; }
      if (micCheckDebounceTimer) { clearTimeout(micCheckDebounceTimer); micCheckDebounceTimer = null; }
    }

    function attemptInPlaceMicRecovery(pc, reason) {
      if (userHungUp || desiredMuted || !isWebRtcConnected || pc.__hermesReplaced) return;
      if (micRecoveryInFlight) return;
      var now = Date.now();
      if (lastMicRecoverAt > 0 && (now - lastMicRecoverAt < 4500)) return;
      ensureWebMicUnmuted();
      applyMuteToTracks();
      var senders = collectLiveAudioSenders(pc);
      if (inPlaceMicRecoveryCount < 3 && typeof origGUM === 'function' && senders.length > 0) {
        micRecoveryInFlight = true;
        inPlaceMicRecoveryCount += 1;
        lastMicRecoverAt = now;
        post({ type: 'mic_status', status: 'recovering', reason: reason });
        origGUM({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function(stream) {
          var freshTrack = stream && stream.getAudioTracks ? stream.getAudioTracks()[0] : null;
          if (!freshTrack || freshTrack.readyState === 'ended' || userHungUp || pc.__hermesReplaced) {
            try {
              if (stream && stream.getTracks) stream.getTracks().forEach(function(tr) { tr.stop(); });
            } catch (_) {}
            micRecoveryInFlight = false;
            if (!userHungUp && !pc.__hermesReplaced) {
              post({ type: 'mic_stalled', reason: reason || 'empty_gum_track' });
            }
            return;
          }
          var oldTracks = [];
          for (var i = 0; i < senders.length; i++) {
            if (senders[i] && senders[i].track && senders[i].track !== freshTrack) {
              oldTracks.push(senders[i].track);
            }
          }
          var ops = senders.map(function(sender) {
            try {
              return Promise.resolve(sender.replaceTrack(freshTrack));
            } catch (_) {
              return Promise.resolve();
            }
          });
          Promise.all(ops).then(function() {
            for (var j = 0; j < oldTracks.length; j++) {
              try {
                if (oldTracks[j] && (oldTracks[j].muted || oldTracks[j].readyState === 'ended')) {
                  oldTracks[j].stop();
                }
              } catch (_) {}
            }
            registerLocalAudioTrack(freshTrack);
            freshTrack.enabled = !desiredMuted;
            pc.__hermesLastBytes = -1;
            pc.__hermesLastPackets = -1;
            pc.__hermesLastSamplesDur = -1;
            pc.__hermesStallCount = 0;
            micRecoveryInFlight = false;
            post({ type: 'mic_status', status: 'recovered', reason: reason });
          }).catch(function() {
            try { freshTrack.stop(); } catch (_) {}
            micRecoveryInFlight = false;
            if (!pc.__hermesInboundFlowing) {
              post({ type: 'mic_stalled', reason: reason || 'replace_track_failed' });
            }
          });
        }).catch(function() {
          micRecoveryInFlight = false;
          if (!pc.__hermesInboundFlowing) {
            post({ type: 'mic_stalled', reason: reason || 'gum_recovery_failed' });
          }
        });
        return;
      }
      if (!pc.__hermesInboundFlowing && (reason === 'no_live_track' || reason === 'track_muted' || reason === 'zero_outbound_audio')) {
        post({ type: 'mic_stalled', reason: reason });
      } else if (reason === 'no_live_track' || reason === 'track_muted') {
        post({ type: 'mic_stalled', reason: reason });
      }
    }

    function runMicStatsCheck(pc, immediate) {
      if (!pc || userHungUp || !isWebRtcConnected || pc.__hermesReplaced) return;
      if (desiredMuted) {
        pc.__hermesStallCount = 0;
        pc.__hermesLastBytes = -1;
        pc.__hermesLastPackets = -1;
        pc.__hermesLastSamplesDur = -1;
        return;
      }
      if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') return;
      collectLiveAudioSenders(pc);
      var hasLiveTrack = hasLiveLocalAudioTrack();
      var allTracksMuted = true;
      var allTracksDisabled = hasLiveTrack;
      for (var i = 0; i < localAudioTracks.length; i++) {
        var tr = localAudioTracks[i];
        if (!tr || tr.readyState !== 'live') continue;
        if (!tr.muted) allTracksMuted = false;
        if (tr.enabled) allTracksDisabled = false;
      }
      if (allTracksDisabled && !desiredMuted) {
        applyMuteToTracks();
      }
      if (typeof pc.getStats === 'function') {
        pc.getStats().then(function(stats) {
          if (userHungUp || desiredMuted || !isWebRtcConnected || pc.__hermesReplaced) return;
          var hasOutboundAudio = false;
          var hasMediaSource = false;
          var totalBytes = 0;
          var totalPackets = 0;
          var totalSamplesDur = 0;
          var totalInboundBytes = 0;
          stats.forEach(function(report) {
            if (!report) return;
            if (report.type === 'outbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
              hasOutboundAudio = true;
              totalBytes += Number(report.bytesSent || 0);
              totalPackets += Number(report.packetsSent || 0);
            } else if (report.type === 'media-source' && report.kind === 'audio' && typeof report.totalSamplesDuration === 'number') {
              hasMediaSource = true;
              totalSamplesDur += Number(report.totalSamplesDuration || 0);
            } else if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
              totalInboundBytes += Number(report.bytesReceived || 0);
            }
          });
          var prevBytes = typeof pc.__hermesLastBytes === 'number' ? pc.__hermesLastBytes : -1;
          var prevPackets = typeof pc.__hermesLastPackets === 'number' ? pc.__hermesLastPackets : -1;
          var prevSamplesDur = typeof pc.__hermesLastSamplesDur === 'number' ? pc.__hermesLastSamplesDur : -1;
          var prevInboundBytes = typeof pc.__hermesLastInboundBytes === 'number' ? pc.__hermesLastInboundBytes : -1;
          pc.__hermesLastBytes = totalBytes;
          pc.__hermesLastPackets = totalPackets;
          pc.__hermesLastSamplesDur = hasMediaSource ? totalSamplesDur : -1;
          pc.__hermesLastInboundBytes = totalInboundBytes;
          pc.__hermesInboundFlowing = prevInboundBytes >= 0 && totalInboundBytes > prevInboundBytes;

          var sinceConnectedMs = connectedAtMs ? (Date.now() - connectedAtMs) : 0;
          var samplesFrozen = hasMediaSource && prevSamplesDur >= 0 && totalSamplesDur === prevSamplesDur;
          var rtpFrozen = hasOutboundAudio && prevPackets >= 0 && totalPackets === prevPackets && totalBytes === prevBytes;
          var dtxPaused = lastPhase === 'speaking' || (hasMediaSource && !samplesFrozen);
          var zeroAtStart = hasOutboundAudio && totalPackets === 0 && totalBytes === 0 && sinceConnectedMs >= 7000 && !dtxPaused;
          // Ignore quiet-listening Opus DTX pauses while hardware audio capture advances or bot is speaking.
          var deltaFrozen = rtpFrozen && !dtxPaused;
          var stalled = !hasLiveTrack || allTracksMuted || deltaFrozen || zeroAtStart;
          if (!stalled) {
            pc.__hermesStallCount = 0;
            if (inPlaceMicRecoveryCount > 0 && lastMicRecoverAt > 0 && (Date.now() - lastMicRecoverAt > 20000)) {
              inPlaceMicRecoveryCount = 0;
            }
            return;
          }
          var reason = !hasLiveTrack ? 'no_live_track' : allTracksMuted ? 'track_muted' : deltaFrozen ? 'frozen_outbound_audio' : 'zero_outbound_audio';
          var threshold = (deltaFrozen || reason === 'zero_outbound_audio') ? 4 : 2;
          pc.__hermesStallCount = (pc.__hermesStallCount || 0) + (immediate ? threshold : 1);
          if (pc.__hermesStallCount >= threshold) {
            pc.__hermesStallCount = 0;
            attemptInPlaceMicRecovery(pc, reason);
          }
        }).catch(function() {});
      } else if (!hasLiveTrack || allTracksMuted) {
        pc.__hermesStallCount = (pc.__hermesStallCount || 0) + (immediate ? 2 : 1);
        if (pc.__hermesStallCount >= 2) {
          pc.__hermesStallCount = 0;
          attemptInPlaceMicRecovery(pc, !hasLiveTrack ? 'no_live_track' : 'track_muted');
        }
      }
    }

    function pollAudioLevels(pc) {
      if (!pc || userHungUp || !isWebRtcConnected || pc.__hermesReplaced || typeof pc.getStats !== 'function') return;
      if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') return;
      pc.getStats().then(function(stats) {
        if (userHungUp || !isWebRtcConnected || pc.__hermesReplaced) return;
        var inMax = 0;
        var outMax = 0;
        stats.forEach(function(report) {
          if (!report) return;
          if (report.type === 'media-source' && report.kind === 'audio' && typeof report.audioLevel === 'number') {
            if (report.audioLevel > inMax) inMax = report.audioLevel;
          } else if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio') && typeof report.audioLevel === 'number') {
            if (report.audioLevel > outMax) outMax = report.audioLevel;
          }
        });
        var inLvl = desiredMuted ? 0 : Math.min(1, Math.max(0, Math.round(inMax * 100) / 100));
        var outLvl = Math.min(1, Math.max(0, Math.round(outMax * 100) / 100));
        var changed = Math.abs(inLvl - lastPostedInputLevel) >= 0.03
          || Math.abs(outLvl - lastPostedOutputLevel) >= 0.03
          || (inLvl === 0 && lastPostedInputLevel > 0)
          || (outLvl === 0 && lastPostedOutputLevel > 0);
        if (changed) {
          lastPostedInputLevel = inLvl;
          lastPostedOutputLevel = outLvl;
          post({ type: 'audio_level', inputLevel: inLvl, outputLevel: outLvl });
        }
      }).catch(function() {});
    }

    function startOutboundAudioWatchdog(pc) {
      clearMicWatchdogTimers();
      if (!pc || userHungUp) return;
      pc.__hermesLastBytes = -1;
      pc.__hermesLastPackets = -1;
      pc.__hermesStallCount = 0;
      outboundAudioCheckTimer = setTimeout(function() {
        runMicStatsCheck(pc, false);
      }, 2400);
      micHealthTimer = setInterval(function() {
        runMicStatsCheck(pc, false);
      }, 1600);
      audioLevelTimer = setInterval(function() {
        pollAudioLevels(pc);
      }, 220);
    }

    function notifyConnectedOnce(pc) {
      if (lastNotifiedConnected) return;
      lastNotifiedConnected = true;
      currentStage = 'connected';
      post({ type: 'state', state: 'connected' });
      startOutboundAudioWatchdog(pc);
    }

    function isMediaFlowingRecently(pc, callback) {
      if (!pc || typeof pc.getStats !== 'function') {
        callback(false);
        return;
      }
      pc.getStats().then(function(stats) {
        var inBytes = 0;
        var outBytes = 0;
        stats.forEach(function(report) {
          if (!report) return;
          if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
            inBytes += Number(report.bytesReceived || 0);
          } else if (report.type === 'outbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
            outBytes += Number(report.bytesSent || 0);
          }
        });
        var prevIn = typeof pc.__hermesGraceInboundBytes === 'number' ? pc.__hermesGraceInboundBytes : -1;
        var prevOut = typeof pc.__hermesGraceOutboundBytes === 'number' ? pc.__hermesGraceOutboundBytes : -1;
        pc.__hermesGraceInboundBytes = inBytes;
        pc.__hermesGraceOutboundBytes = outBytes;
        var flowing = (prevIn >= 0 && inBytes > prevIn) || (prevOut >= 0 && outBytes > prevOut);
        callback(flowing);
      }).catch(function() { callback(false); });
    }

    function scheduleDisconnectHandling(pc, reason) {
      if (!isWebRtcConnected || hasOtherLivePeer(pc)) return;
      if (typeof pc.__hermesGraceInboundBytes !== 'number') {
        isMediaFlowingRecently(pc, function() {});
      }
      // Debounce transient UDP/ICE jitter by 3.6s and confirm RTP isn't still flowing before showing UI banner.
      if (!reconnectBannerTimer) {
        reconnectBannerTimer = setTimeout(function() {
          reconnectBannerTimer = null;
          if (!userHungUp && !pc.__hermesReplaced && !hasOtherLivePeer(pc) && pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
            isMediaFlowingRecently(pc, function(flowing) {
              if (userHungUp || pc.__hermesReplaced || hasOtherLivePeer(pc)) return;
              if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') return;
              if (flowing) return;
              lastNotifiedConnected = false;
              currentStage = 'reconnecting';
              post({ type: 'state', state: 'connecting', stage: 'reconnecting' });
            });
          }
        }, 3600);
      }
      // Give Meta's native WebRTC ICE stack 14s to self-recover before checking live RTP or switching transport & redialing.
      if (!disconnectGraceTimer) {
        disconnectGraceTimer = setTimeout(function() {
          disconnectGraceTimer = null;
          if (!userHungUp && !pc.__hermesReplaced && !hasOtherLivePeer(pc) && pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
            isMediaFlowingRecently(pc, function(flowing) {
              if (userHungUp || pc.__hermesReplaced || hasOtherLivePeer(pc)) return;
              if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') return;
              if (flowing) {
                scheduleDisconnectHandling(pc, 'stale_webkit_state');
                return;
              }
              var longLivedUdpCall = connectedAtMs > 0 && (Date.now() - connectedAtMs > 12000) && inPageRedialCount === 0;
              if (!preferTcpTransport && !longLivedUdpCall) {
                preferTcpTransport = true;
                post({ type: 'transport_fallback', mode: 'tcp', reason: reason || 'disconnect_timeout' });
              }
              if (!triggerInPageRedial(reason)) {
                lastNotifiedConnected = false;
                post({ type: 'state', state: 'ended' });
              }
            });
          }
        }, 14000);
      }
    }

    function triggerInPageRedial(reason) {
      if (userHungUp || !isWebRtcConnected || inPageRedialCount >= 4) return false;
      inPageRedialCount += 1;
      if (!userPreferTcp && preferTcpTransport && inPageRedialCount >= 2) {
        preferTcpTransport = false;
        post({ type: 'transport_fallback', mode: 'auto', reason: 'tcp_retry_alternate' });
      }
      lastNotifiedConnected = false;
      clearIceRecoveryTimers();
      clearMicWatchdogTimers();
      micRecoveryInFlight = false;
      lastPostedInputLevel = 0;
      lastPostedOutputLevel = 0;
      if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
      if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; }
      if (inPageRedialTimer) { clearTimeout(inPageRedialTimer); inPageRedialTimer = null; }
      if (healthyStreakTimer) { clearTimeout(healthyStreakTimer); healthyStreakTimer = null; }
      clearCallDiscovery();
      try {
        var endButtons = document.querySelectorAll('button,[role="button"]');
        for (var b = 0; b < endButtons.length; b++) {
          var endBtn = endButtons[b];
          if (!isClickable(endBtn)) continue;
          var endLabel = labelParts(endBtn).join(' ').toLowerCase();
          if (/结束通话|挂断|end call|hang up/.test(endLabel)) {
            endBtn.click();
            break;
          }
        }
      } catch (_) {}
      for (var t = 0; t < localAudioTracks.length; t++) {
        try { localAudioTracks[t].stop(); } catch (_) {}
      }
      localAudioTracks = [];
      remoteAudioTracks = [];
      remoteAudioEls = [];
      try {
        var fbKeys = Object.keys(fallbackAudioByTrackId);
        for (var f = 0; f < fbKeys.length; f++) {
          var fbEl = fallbackAudioByTrackId[fbKeys[f]];
          if (fbEl && fbEl.parentNode) fbEl.parentNode.removeChild(fbEl);
        }
      } catch (_) {}
      fallbackAudioByTrackId = {};
      for (var i = 0; i < peerConnections.length; i++) {
        try {
          peerConnections[i].__hermesReplaced = true;
          peerConnections[i].close();
        } catch (_) {}
      }
      peerConnections = [];
      clickStageDone = { call: false, talk: false };
      lastCallClickAt = 0;
      reportedPageError = false;
      autoStartEnabled = true;
      currentStage = 'reconnecting';
      post({ type: 'state', state: 'connecting', stage: 'reconnecting', reason: reason || 'network' });
      setTimeout(function() {
        if (!userHungUp) startCallDiscovery();
      }, 450);
      inPageRedialTimer = setTimeout(function() {
        inPageRedialTimer = null;
        if (!userHungUp && !hasOtherLivePeer(null)) {
          lastNotifiedConnected = false;
          post({ type: 'state', state: 'ended' });
        }
      }, 22000);
      return true;
    }

    function hasOtherLivePeer(excludePc) {
      for (var i = 0; i < peerConnections.length; i++) {
        var other = peerConnections[i];
        if (!other || other === excludePc) continue;
        if (
          other.connectionState === 'connected' ||
          other.connectionState === 'connecting' ||
          other.iceConnectionState === 'connected' ||
          other.iceConnectionState === 'completed' ||
          other.iceConnectionState === 'checking'
        ) {
          return true;
        }
      }
      return false;
    }

    if (typeof window.RTCPeerConnection === 'function') {
      var OrigPC = window.RTCPeerConnection;
      window.RTCPeerConnection = function() {
        var args = [].slice.call(arguments);
        if (args.length > 0 && args[0] && typeof args[0] === 'object') {
          args[0] = prioritizeTcpIceServers(args[0]);
        }
        var pc = new (Function.prototype.bind.apply(OrigPC, [null].concat(args)))();
        pc.__hermesSawRemoteTcp = false;
        peerConnections.push(pc);
        try {
          if (typeof pc.setRemoteDescription === 'function') {
            var origSetRemote = pc.setRemoteDescription.bind(pc);
            pc.setRemoteDescription = function(desc) {
              if (desc && typeof desc.sdp === 'string' && sdpHasTcpCandidate(desc.sdp)) {
                pc.__hermesSawRemoteTcp = true;
                if (preferTcpTransport) {
                  var filteredDesc = { type: desc.type, sdp: filterSdpForTcp(desc.sdp) };
                  try {
                    return Promise.resolve(origSetRemote(filteredDesc)).catch(function() {
                      return origSetRemote(desc);
                    });
                  } catch (_) {
                    return origSetRemote(desc);
                  }
                }
              }
              return origSetRemote(desc);
            };
          }
          if (typeof pc.addIceCandidate === 'function') {
            var origAddIce = pc.addIceCandidate.bind(pc);
            pc.addIceCandidate = function(candidate) {
              var candStr = candidate && typeof candidate === 'object' ? String(candidate.candidate || '') : '';
              if (isTcpCandidateLine(candStr)) {
                pc.__hermesSawRemoteTcp = true;
              } else if (preferTcpTransport && pc.__hermesSawRemoteTcp && isUdpCandidateLine(candStr) && !isTcpCandidateLine(candStr)) {
                return Promise.resolve();
              }
              return origAddIce(candidate);
            };
          }
          if (typeof pc.addTrack === 'function') {
            var origAddTrack = pc.addTrack.bind(pc);
            pc.addTrack = function(track) {
              registerLocalAudioTrack(track);
              applyMuteToTracks();
              var sender = origAddTrack.apply(pc, arguments);
              if (sender && track && track.kind === 'audio') sender.__hermesAudioSender = true;
              return sender;
            };
          }
          if (typeof pc.addTransceiver === 'function') {
            var origAddTransceiver = pc.addTransceiver.bind(pc);
            pc.addTransceiver = function(trackOrKind) {
              if (trackOrKind && typeof trackOrKind === 'object' && trackOrKind.kind === 'audio') {
                registerLocalAudioTrack(trackOrKind);
                applyMuteToTracks();
              }
              var tr = origAddTransceiver.apply(pc, arguments);
              if (tr && tr.sender && (trackOrKind === 'audio' || (trackOrKind && trackOrKind.kind === 'audio'))) {
                tr.sender.__hermesAudioSender = true;
              }
              return tr;
            };
          }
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
              applySpeakerToAudio();
              setTimeout(function() { applySpeakerToAudio(); }, 220);
              setTimeout(function() { applySpeakerToAudio(); }, 900);
            } catch (_) {}
          });
          pc.addEventListener('connectionstatechange', function() {
            if (pc.__hermesReplaced || userHungUp) return;
            var state = pc.connectionState;
            if (state === 'connected') {
              isWebRtcConnected = true;
              if (!connectedAtMs) connectedAtMs = Date.now();
              markConnectedHealthy();
              if (localAudioTracks.length > 0) {
                clearCallDiscovery();
              } else {
                setTimeout(function() {
                  clearCallDiscovery();
                }, 4000);
              }
              ensureWebMicUnmuted();
              applySpeakerToAudio();
              notifyConnectedOnce(pc);
            } else if (state === 'connecting') {
              if (!isWebRtcConnected) reportStage('joining_rtc');
            } else if (state === 'disconnected') {
              scheduleDisconnectHandling(pc, 'connection_disconnected');
            } else if (state === 'failed') {
              if (hasOtherLivePeer(pc)) return;
              clearIceRecoveryTimers();
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; }
              if (!preferTcpTransport) {
                preferTcpTransport = true;
                post({ type: 'transport_fallback', mode: 'tcp', reason: 'webrtc_failed' });
                isWebRtcConnected = true;
                if (triggerInPageRedial('webrtc_failed')) return;
                isWebRtcConnected = false;
              } else if (triggerInPageRedial('webrtc_failed')) {
                return;
              }
              lastNotifiedConnected = false;
              post({ type: 'error', code: 'webrtc_failed', message: 'Muse WebRTC 音频通道受阻，请开启“优先 TCP 穿透”或确认代理已放行 facebook.com / fbcdn.net / meta.ai。' });
            } else if (state === 'closed') {
              if (hasOtherLivePeer(pc)) return;
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; }
              if (triggerInPageRedial('webrtc_closed')) return;
              lastNotifiedConnected = false;
              post({ type: 'state', state: 'ended' });
            }
          });
          pc.addEventListener('iceconnectionstatechange', function() {
            if (pc.__hermesReplaced || userHungUp) return;
            var ice = pc.iceConnectionState;
            if (ice === 'checking') {
              if (!isWebRtcConnected) reportStage('joining_rtc');
              if (iceCheckingStallTimer) { clearTimeout(iceCheckingStallTimer); iceCheckingStallTimer = null; }
              if (!preferTcpTransport && !isWebRtcConnected) {
                iceCheckingStallTimer = setTimeout(function() {
                  iceCheckingStallTimer = null;
                  if (!userHungUp && !pc.__hermesReplaced && !isWebRtcConnected && pc.iceConnectionState === 'checking' && pc.__hermesSawRemoteTcp) {
                    preferTcpTransport = true;
                    post({ type: 'transport_fallback', mode: 'tcp', reason: 'udp_ice_stalled' });
                    isWebRtcConnected = true;
                    if (!triggerInPageRedial('udp_ice_stalled_tcp_fallback')) {
                      isWebRtcConnected = false;
                    }
                  }
                }, 6500);
              }
            } else if (ice === 'connected' || ice === 'completed') {
              clearIceRecoveryTimers();
              isWebRtcConnected = true;
              if (!connectedAtMs) connectedAtMs = Date.now();
              markConnectedHealthy();
              if (localAudioTracks.length > 0) {
                clearCallDiscovery();
              } else {
                setTimeout(function() {
                  clearCallDiscovery();
                }, 4000);
              }
              ensureWebMicUnmuted();
              applySpeakerToAudio();
              notifyConnectedOnce(pc);
              if (typeof pc.getStats === 'function') {
                pc.getStats().then(function(stats) {
                  stats.forEach(function(report) {
                    if (report && report.type === 'candidate-pair' && (report.nominated || report.state === 'succeeded')) {
                      post({
                        type: 'transport_info',
                        state: String(report.state || ''),
                        rttMs: typeof report.currentRoundTripTime === 'number' ? Math.round(report.currentRoundTripTime * 1000) : 0,
                      });
                    }
                  });
                }).catch(function() {});
              }
            } else if (ice === 'disconnected') {
              scheduleDisconnectHandling(pc, 'ice_disconnected');
            } else if (ice === 'failed') {
              if (hasOtherLivePeer(pc)) return;
              clearIceRecoveryTimers();
              if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; }
              if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; }
              if (!preferTcpTransport) {
                preferTcpTransport = true;
                post({ type: 'transport_fallback', mode: 'tcp', reason: 'ice_failed' });
                isWebRtcConnected = true;
                if (triggerInPageRedial('ice_failed')) return;
                isWebRtcConnected = false;
              } else if (triggerInPageRedial('ice_failed')) {
                return;
              }
              lastNotifiedConnected = false;
              post({ type: 'error', code: 'webrtc_failed', message: 'Muse WebRTC ICE 握手失败，请开启“优先 TCP 穿透”或确认代理支持 UDP 并放行 facebook.com / fbcdn.net / meta.ai。' });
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

    function detectVoiceErrorBanner() {
      if (reportedPageError || peerConnections.length > 0) return false;
      var nodes = document.querySelectorAll('[role="alert"], [aria-live="assertive"], [data-testid*="error"]');
      for (var i = 0; i < nodes.length; i++) {
        var txt = (nodes[i].innerText || '').trim();
        if (!txt || txt.length > 260) continue;
        if (/out of usage|aren['’]t available right now|voice call failed|the avatar change didn['’]t finish|could not start the call|语音通话失败|额度已用完|暂不可用|不可用/i.test(txt)) {
          reportedPageError = true;
          post({ type: 'error', code: 'voice_service_error', message: txt });
          return true;
        }
      }
      return false;
    }

    function scanCallStart() {
      if (document.querySelector('[data-pel-impression="login_page_impression"]') || /\\/login/.test(location.pathname || '')) {
        post({ type: 'error', code: 'auth_required', message: 'Muse 登录态已失效，请前往账号管理重新登录 Muse。' });
        return true;
      }
      if (detectVoiceErrorBanner()) return true;
      ensureWebMicUnmuted();
      if (!clickStageDone.call) reportStage('waiting_button');
      if (clickStageDone.call && peerConnections.length === 0 && lastCallClickAt > 0 && (Date.now() - lastCallClickAt > 1600)) {
        clickStageDone.call = false;
        lastCallClickAt = 0;
      }
      var dialogButtons = document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button, [role="dialog"] [role="button"]');
      for (var d = 0; d < dialogButtons.length; d++) {
        var dBtn = dialogButtons[d];
        if (!isClickable(dBtn)) continue;
        var dJoined = labelParts(dBtn).join(' ').toLowerCase();
        if (/not now|close|cancel|暂不|关闭|取消|learn more/.test(dJoined)) continue;
        if (/^(与\\s*muse\\s*交谈|开始交谈|talk to\\s+\\S+|start talking|try again|重试|重新连接|重连|重新呼叫|reconnect|call again)$/i.test(dJoined)) {
          clickStageDone.talk = true;
          reportStage('clicking_call');
          dBtn.click();
          return false;
        }
      }
      var buttons = document.querySelectorAll('button,[role="button"],a[aria-label]');
      if (!clickStageDone.talk) {
        for (var i = 0; i < buttons.length; i++) {
          var el = buttons[i];
          if (!isClickable(el)) continue;
          var joined = labelParts(el).join(' ').toLowerCase();
          if (/not now|close|cancel|暂不|关闭|取消/.test(joined)) continue;
          if (/与\\s*muse\\s*交谈|talk to\\s+(?:muse|\\S+)|start talking/.test(joined)) {
            clickStageDone.talk = true;
            reportStage('clicking_call');
            el.click();
            return false;
          }
        }
      }
      if (!clickStageDone.call) {
        var exactBtn = document.querySelector('button[aria-label="通话"], button[aria-label="Call"], button[aria-label^="Call"], button[aria-label^="Voice call"], button[aria-label^="Start voice call"], button[aria-label^="通话"], button[aria-label^="语音通话"]');
        if (exactBtn && isClickable(exactBtn)) {
          var exactLabel = labelParts(exactBtn).join(' ').toLowerCase();
          if (!/mute|end|hang|close|stop|cancel|dictat|record|setting|menu|attach|upload|语音输入|关闭|结束|静音/.test(exactLabel)) {
            clickStageDone.call = true;
            lastCallClickAt = Date.now();
            reportStage('clicking_call');
            exactBtn.click();
            return false;
          }
        }
        for (var j = 0; j < buttons.length; j++) {
          var btn = buttons[j];
          if (!isClickable(btn)) continue;
          var parts = labelParts(btn);
          if (!parts.length) continue;
          var joinedCall = parts.join(' ').toLowerCase();
          if (/mute|end|hang|close|stop|cancel|dictat|record|setting|menu|attach|upload|not now|暂不|语音输入|关闭|结束|静音/.test(joinedCall)) continue;
          var match = parts.some(function(p) {
            return /^(通话|语音通话|实时通话|开始通话|开始语音通话|呼叫|致电|重新连接|重连|重新呼叫|重试|call|voice call|start call|start voice call|call again|reconnect|try again|talk|live)(?:[\\s.。,:：·\\-]|$)/i.test(p.trim());
          });
          if (match) {
            clickStageDone.call = true;
            lastCallClickAt = Date.now();
            reportStage('clicking_call');
            btn.click();
            return false;
          }
        }
      }
      return false;
    }

    function startCallDiscovery() {
      clearCallDiscovery();
      if (!autoStartEnabled || userHungUp) return;
      bootTries = 0;
      bootTimer = setInterval(function() {
        bootTries += 1;
        var finished = scanCallStart();
        if (finished || bootTries >= 135) clearInterval(bootTimer);
      }, 250);
      if (typeof MutationObserver === 'function' && document.documentElement) {
        callObserver = new MutationObserver(function() {
          scanCallStart();
        });
        callObserver.observe(document.documentElement, { childList: true, subtree: true });
      }
      if (typeof document !== 'undefined' && document.readyState !== 'loading') {
        scanCallStart();
      }
    }

    if (autoStartEnabled) {
      startCallDiscovery();
    }

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', function() {
        if (autoStartEnabled) scanCallStart();
      });
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('load', function() {
        if (autoStartEnabled) scanCallStart();
      });
    }

    audioKeepAliveTimer = setInterval(function() {
      if (userHungUp || !isWebRtcConnected) return;
      for (var i = 0; i < trackedAudioContexts.length; i++) {
        if (trackedAudioContexts[i] && trackedAudioContexts[i].state === 'suspended') {
          resumeAudioContexts();
          break;
        }
      }
      var needsAudioRepair = false;
      for (var k = 0; k < remoteAudioTracks.length; k++) {
        var t = remoteAudioTracks[k];
        if (!t || t.readyState === 'ended') continue;
        if (!hasActiveElForTrack(t)) {
          needsAudioRepair = true;
          break;
        }
      }
      if (!needsAudioRepair) {
        for (var m = 0; m < remoteAudioEls.length; m++) {
          var rel = remoteAudioEls[m];
          if (rel && !rel.muted && isStreamAudio(rel) && rel.paused) {
            needsAudioRepair = true;
            break;
          }
        }
      }
      if (needsAudioRepair) {
        applySpeakerToAudio();
      }
    }, 3500);

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('online', function() {
        if (!userHungUp) {
          resumeAudioContexts();
          applySpeakerToAudio();
          if (currentStage === 'reconnecting' && !hasOtherLivePeer(null)) {
            scanCallStart();
          }
        }
      });
    }

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function() {
        if (!userHungUp && (isWebRtcConnected || peerConnections.length > 0)) {
          resumeAudioContexts();
          applySpeakerToAudio();
          setTimeout(function() { if (!userHungUp) { resumeAudioContexts(); applySpeakerToAudio(); } }, 350);
          setTimeout(function() { if (!userHungUp) { resumeAudioContexts(); applySpeakerToAudio(); } }, 1200);
        }
      });
    }

    captionObserverTimer = setInterval(function() {
      if (!isWebRtcConnected) return;
      var nowMs = Date.now();
      var allowDomUser = (nowMs - lastUserDataCaptionAt) > (hasReceivedUserDataCaption ? 12000 : 1800);
      var allowDomBot = (nowMs - lastBotDataCaptionAt) > (hasReceivedBotDataCaption ? 12000 : 1800);
      if (!allowDomUser && !allowDomBot) return;
      try {
        var nodes = document.querySelectorAll('[data-testid*="transcript"], [data-testid*="caption"], [aria-live="polite"], [aria-live="assertive"], [class*="transcript" i], [class*="caption" i], [class*="subtitle" i]');
        var latestDomUser = '';
        var latestDomBot = '';
        for (var i = 0; i < nodes.length; i++) {
          var node = nodes[i];
          if (!node || !node.tagName) continue;
          var tag = String(node.tagName).toUpperCase();
          if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') continue;
          var nodeRole = node.getAttribute('role');
          if (nodeRole === 'alert' || nodeRole === 'timer' || nodeRole === 'log') continue;
          if (typeof node.closest === 'function' && node.closest('[role="timer"]')) continue;
          // Skip outer containers wrapping multiple turns/messages so user + bot captions never merge.
          if (typeof node.querySelectorAll === 'function' && node.querySelectorAll('[data-testid*="transcript"], [data-testid*="caption"], [class*="transcript" i], [class*="caption" i], [class*="message" i]').length > 1) continue;
          var txt = (node.innerText || '').trim();
          if (!txt || txt.length > 400) continue;
          if (/^(connected|connecting|listening|thinking|speaking|正在|已接通|静音|mute|unmute)/i.test(txt)) continue;
          if (isNonCaptionTimestampOrId(txt)) continue;
          if (/^[\\w\\s()（）·.\\-]{1,28}\\s+\\d{1,2}:\\d{2}(?::\\d{2})?$/.test(txt)) continue;
          var clsName = typeof node.className === 'string' ? node.className : '';
          var ancestor = typeof node.closest === 'function' ? node.closest('[data-role],[data-author],[data-message-author-role]') : null;
          var ancestorHint = ancestor ? ((ancestor.getAttribute('data-role') || '') + ' ' + (ancestor.getAttribute('data-author') || '') + ' ' + (ancestor.getAttribute('data-message-author-role') || '')) : '';
          var hint = ((node.getAttribute('data-testid') || '') + ' ' + clsName + ' ' + (node.getAttribute('aria-label') || '') + ' ' + (node.getAttribute('data-role') || '') + ' ' + (node.getAttribute('data-author') || '') + ' ' + (node.getAttribute('data-sender') || '') + ' ' + ancestorHint).toLowerCase();
          var isUser = /user|you|self|mine|outgoing|local/.test(hint);
          if (!isUser && lastUserText && lastUserText.length >= 6 && (txt.indexOf(lastUserText + '\\n') === 0 || txt.indexOf(lastUserText + '\\r\\n') === 0)) continue;
          if (isUser) {
            latestDomUser = txt;
          } else {
            latestDomBot = txt;
          }
        }
        if (allowDomUser && latestDomUser && latestDomUser !== lastUserText && latestDomUser !== lastDomUserText && !(lastPhase === 'speaking' && latestDomBot)) {
          lastDomUserText = latestDomUser;
          lastUserText = latestDomUser;
          lastBotText = '';
          lastDomBotText = '';
          post({ type: 'transcript', role: 'user', text: latestDomUser, isFinal: false });
        }
        if (allowDomBot && latestDomBot && latestDomBot !== lastBotText && latestDomBot !== lastDomBotText) {
          lastDomBotText = latestDomBot;
          lastBotText = latestDomBot;
          post({ type: 'transcript', role: 'assistant', text: latestDomBot, isFinal: false });
        }
      } catch (_) {}
    }, 750);

    window.__hermesMuseVoiceControl = {
      onBackground: function() {
        if (!userHungUp) {
          resumeAudioContexts();
          applySpeakerToAudio();
          setTimeout(function() {
            if (!userHungUp) {
              resumeAudioContexts();
              applySpeakerToAudio();
            }
          }, 400);
        }
      },
      checkMicHealthNow: function() {
        if (userHungUp || !isWebRtcConnected) return;
        resumeAudioContexts();
        applySpeakerToAudio();
        applyMuteToTracks();
        if (!desiredMuted && (!connectedAtMs || Date.now() - connectedAtMs > 4500)) {
          scheduleMicHealthCheck(350);
        }
      },
      onResumeFromInterruption: function() {
        if (userHungUp) return;
        resumeAudioContexts();
        applySpeakerToAudio();
        applyMuteToTracks();
        if (isWebRtcConnected && !desiredMuted) {
          scheduleMicHealthCheck(450);
        }
      },
      startDial: function() {
        autoStartEnabled = true;
        userHungUp = false;
        inPageRedialCount = 0;
        inPlaceMicRecoveryCount = 0;
        micRecoveryInFlight = false;
        hasReceivedUserDataCaption = false;
        hasReceivedBotDataCaption = false;
        lastUserDataCaptionAt = 0;
        lastBotDataCaptionAt = 0;
        lastUserText = '';
        lastBotText = '';
        lastDomUserText = '';
        lastDomBotText = '';
        clickStageDone = { call: false, talk: false };
        lastCallClickAt = 0;
        reportedPageError = false;
        post({ type: 'state', state: 'connecting', stage: 'clicking_call' });
        startCallDiscovery();
      },
      setMuted: function(m) {
        desiredMuted = !!m;
        applyMuteToTracks();
      },
      setSpeaker: function(enabled) {
        desiredSpeaker = !!enabled;
        applySpeakerToAudio();
      },
      setPreferTcp: function(enabled) {
        preferTcpTransport = !!enabled;
      },
      hangUp: function() {
        userHungUp = true;
        clearCallDiscovery();
        clearIceRecoveryTimers();
        clearMicWatchdogTimers();
        micRecoveryInFlight = false;
        try { if (audioKeepAliveTimer) { clearInterval(audioKeepAliveTimer); audioKeepAliveTimer = null; } } catch (_) {}
        try { if (captionObserverTimer) { clearInterval(captionObserverTimer); captionObserverTimer = null; } } catch (_) {}
        try { if (disconnectGraceTimer) { clearTimeout(disconnectGraceTimer); disconnectGraceTimer = null; } } catch (_) {}
        try { if (reconnectBannerTimer) { clearTimeout(reconnectBannerTimer); reconnectBannerTimer = null; } } catch (_) {}
        try { if (inPageRedialTimer) { clearTimeout(inPageRedialTimer); inPageRedialTimer = null; } } catch (_) {}
        try { if (healthyStreakTimer) { clearTimeout(healthyStreakTimer); healthyStreakTimer = null; } } catch (_) {}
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
          try {
            peerConnections[k].__hermesReplaced = true;
            peerConnections[k].close();
          } catch (_) {}
        }
      },
    };
  })();
  """

  private static func resolveTargetUrlString(sessionId: String?) -> String {
    let cleanSid = (sessionId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let encodedSid = cleanSid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? cleanSid
    return (!cleanSid.isEmpty && !cleanSid.hasPrefix("muse:") && !cleanSid.contains("/"))
      ? "https://muse.ai/chat/\(encodedSid)"
      : "https://muse.ai/"
  }

  private static func syncCookiesToStore(storeId: String, cookies: [HTTPCookie]) async -> WKWebsiteDataStore? {
    guard #available(iOS 17.0, *), let uuid = UUID(uuidString: storeId) else { return nil }
    let dataStore = HermesWebsiteDataStoreRegistry.store(for: uuid)
    let existingCookies = await withCheckedContinuation { (continuation: CheckedContinuation<[HTTPCookie], Never>) in
      dataStore.httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
    }
    var existingValuesByKey: [String: String] = [:]
    var existingSessValue = ""
    for cookie in existingCookies {
      let val = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !val.isEmpty else { continue }
      let lowerName = cookie.name.lowercased()
      if lowerName == "hatch_sess" && existingSessValue.isEmpty {
        existingSessValue = val
      }
      let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
      let normPath = cookie.path.isEmpty ? "/" : cookie.path
      existingValuesByKey["\(lowerName)|\(normDomain)|\(normPath)"] = val
    }
    let incomingSessValue = cookies.first { $0.name.lowercased() == "hatch_sess" }?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let existingHasValidSess = !existingSessValue.isEmpty
    let sessValueChanged = !incomingSessValue.isEmpty && existingSessValue != incomingSessValue
    for cookie in HermesKeychainVault.deduplicatedCookies(cookies) {
      let lowerName = cookie.name.lowercased()
      if existingHasValidSess && !sessValueChanged && (lowerName == "hatch_gw" || lowerName == "hatch_vml") {
        continue
      }
      let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
      let normPath = cookie.path.isEmpty ? "/" : cookie.path
      let key = "\(lowerName)|\(normDomain)|\(normPath)"
      let nextVal = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
      if let existingVal = existingValuesByKey[key], existingVal == nextVal {
        continue
      }
      for old in existingCookies {
        let oldPath = old.path.isEmpty ? "/" : old.path
        if old.name == cookie.name
          && HermesKeychainVault.normalizedCookieDomain(old.domain) == normDomain
          && oldPath == normPath
          && old.domain != cookie.domain {
          await dataStore.httpCookieStore.delete(old)
        }
      }
      await dataStore.httpCookieStore.setCookie(cookie)
    }
    return dataStore
  }

  private func ensureBackgroundObserver() {
    if backgroundObserver == nil {
      backgroundObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          self?.invalidateWarmView()
        }
      }
    }
    if memoryWarningObserver == nil {
      memoryWarningObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          self?.invalidateWarmView()
        }
      }
    }
  }

  func invalidateWarmView(accountId: String? = nil) {
    if let accountId, !accountId.isEmpty, warmAccountId != accountId {
      return
    }
    warmSeq += 1
    if let warm = warmWebView {
      warmWebView = nil
      warm.navigationDelegate = nil
      warm.uiDelegate = nil
      warm.configuration.userContentController.removeScriptMessageHandler(forName: "hermesMuseVoice")
      warm.stopLoading()
      warm.removeFromSuperview()
    }
    warmAccountId = ""
    warmTargetUrl = ""
    warmStoreId = ""
    warmCreatedAt = nil
  }

  private func makeConfiguration(autoStart: Bool, dataStore: WKWebsiteDataStore?) -> WKWebViewConfiguration {
    let configuration = WKWebViewConfiguration()
    if let dataStore {
      configuration.websiteDataStore = dataStore
    }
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
    let autoStartLiteral = autoStart ? "true" : "false"
    let preferTcpLiteral = effectivePreferTcp ? "true" : "false"
    let userPreferTcpLiteral = userPreferTcp ? "true" : "false"
    configuration.userContentController.addUserScript(
      WKUserScript(source: "window.__hermesMuseVoiceAutoStart = \(autoStartLiteral); window.__hermesMuseVoicePreferTcp = \(preferTcpLiteral); window.__hermesMuseVoiceUserPreferTcp = \(userPreferTcpLiteral);", injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )
    configuration.userContentController.addUserScript(
      WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )
    return configuration
  }

  private func createHiddenWebView(configuration: WKWebViewConfiguration) -> WKWebView {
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
    return view
  }

  func prewarm(
    accountId: String,
    sessionId: String?,
    storeId: String,
    cookies: [HTTPCookie]
  ) async {
    guard webView == nil, !accountId.isEmpty else { return }
    let targetUrl = Self.resolveTargetUrlString(sessionId: sessionId)
    if warmWebView != nil,
       warmAccountId == accountId,
       warmTargetUrl == targetUrl,
       warmStoreId == storeId,
       warmCreatedAt.map({ Date().timeIntervalSince($0) < Self.warmTtlSeconds }) == true {
      return
    }
    invalidateWarmView()
    ensureBackgroundObserver()
    warmSeq += 1
    let seq = warmSeq
    let dataStore = await Self.syncCookiesToStore(storeId: storeId, cookies: cookies)
    guard seq == warmSeq, webView == nil else { return }
    let configuration = makeConfiguration(autoStart: false, dataStore: dataStore)
    let view = createHiddenWebView(configuration: configuration)
    warmWebView = view
    warmAccountId = accountId
    warmTargetUrl = targetUrl
    warmStoreId = storeId
    warmCreatedAt = Date()
    if let url = URL(string: targetUrl) ?? URL(string: "https://muse.ai/") {
      view.load(URLRequest(url: url))
    }
  }

  func start(
    accountId: String,
    sessionId: String?,
    storeId: String,
    cookies: [HTTPCookie],
    onClearStaleVmCookies: (@Sendable () async -> Void)? = nil,
    onEvent: @escaping ([String: Any]) -> Void,
    isRecovery: Bool = false
  ) async {
    let seq = startSeq + 1
    startSeq = seq
    if !isRecovery {
      resetAutoTcpFallback()
      terminationRecoveries = 0
      staleCookieRecoveries = 0
      navigationRetryCount = 0
      micStallRecoveries = 0
      inPageRecoveryRestarts = 0
    }
    lastStartParams = VoiceStartParams(
      accountId: accountId,
      sessionId: sessionId,
      storeId: storeId,
      cookies: cookies,
      onClearStaleVmCookies: onClearStaleVmCookies,
      onEvent: onEvent
    )
    stopInternal(deactivateAudio: false)
    ensureBackgroundObserver()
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
        self.webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.onResumeFromInterruption();", completionHandler: nil)
      },
      onEnterBackground: { [weak self] in
        self?.webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.onBackground();", completionHandler: nil)
      },
      onRouteChanged: { [weak self] in
        self?.webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.checkMicHealthNow();", completionHandler: nil)
      },
      onEnterForeground: { [weak self] in
        self?.webView?.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.checkMicHealthNow();", completionHandler: nil)
      }
    )

    let targetUrlString = Self.resolveTargetUrlString(sessionId: sessionId)
    let warmHit = !isRecovery
      && warmWebView != nil
      && warmAccountId == accountId
      && warmTargetUrl == targetUrlString
      && warmStoreId == storeId
      && warmCreatedAt.map { Date().timeIntervalSince($0) < Self.warmTtlSeconds } == true

    if warmHit, let warm = warmWebView {
      warmSeq += 1
      warmWebView = nil
      warmAccountId = ""
      warmTargetUrl = ""
      warmStoreId = ""
      warmCreatedAt = nil
      _ = await Self.syncCookiesToStore(storeId: storeId, cookies: cookies)
      guard seq == startSeq else {
        warm.navigationDelegate = nil
        warm.uiDelegate = nil
        warm.configuration.userContentController.removeScriptMessageHandler(forName: "hermesMuseVoice")
        warm.stopLoading()
        warm.removeFromSuperview()
        return
      }
      self.webView = warm
      self.lastStage = "clicking_call"
      emit(["type": "state", "state": "connecting", "stage": "clicking_call"])
      warm.evaluateJavaScript("window.__hermesMuseVoiceAutoStart = true; window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.startDial();", completionHandler: nil)
    } else {
      invalidateWarmView()
      let dataStore = await Self.syncCookiesToStore(storeId: storeId, cookies: cookies)
      guard seq == startSeq else { return }
      let configuration = makeConfiguration(autoStart: true, dataStore: dataStore)
      let view = createHiddenWebView(configuration: configuration)
      self.webView = view
      if let url = URL(string: targetUrlString) ?? URL(string: "https://muse.ai/") {
        view.load(URLRequest(url: url))
      }
    }

    connectTimer = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 48_000_000_000)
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
    reconnectWatchdogTimer?.cancel()
    reconnectWatchdogTimer = nil
    isConnected = false
    activeAccountId = ""
    audioController.deactivate(deactivateAudioSession: false)
    if let current = webView {
      webView = nil
      current.evaluateJavaScript("window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.hangUp();") { [weak current] _, _ in
        current?.navigationDelegate = nil
        current?.uiDelegate = nil
        current?.configuration.userContentController.removeScriptMessageHandler(forName: "hermesMuseVoice")
        current?.stopLoading()
        current?.removeFromSuperview()
      }
      Task { @MainActor [weak current] in
        try? await Task.sleep(nanoseconds: 250_000_000)
        current?.navigationDelegate = nil
        current?.uiDelegate = nil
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

  private func triggerHotVoiceRecovery(seq: Int) {
    guard let params = lastStartParams else { return }
    emit(["type": "state", "state": "connecting", "stage": "reconnecting"])
    stopInternal(deactivateAudio: false)
    Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 400_000_000)
      guard let self, self.startSeq == seq else { return }
      await self.start(
        accountId: params.accountId,
        sessionId: params.sessionId,
        storeId: params.storeId,
        cookies: params.cookies,
        onClearStaleVmCookies: params.onClearStaleVmCookies,
        onEvent: params.onEvent,
        isRecovery: true
      )
    }
  }

  private func scheduleReconnectWatchdog(seq: Int) {
    reconnectWatchdogTimer?.cancel()
    reconnectWatchdogTimer = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 26_000_000_000)
      guard let self, self.startSeq == seq, !self.isConnected else { return }
      if self.lastStartParams != nil && self.inPageRecoveryRestarts < 2 {
        self.inPageRecoveryRestarts += 1
        self.triggerHotVoiceRecovery(seq: seq)
      }
    }
  }

  func handleScriptMessageData(_ data: Data) {
    guard webView != nil else { return }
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
        reconnectWatchdogTimer?.cancel()
        reconnectWatchdogTimer = nil
        if !wasConnected {
          setMuted(isMuted)
          // Avoid calling audio-session setActive(true) mid-call after WebKit getUserMedia has started.
          audioController.reassertOutputRouteOnly()
          let speakerEnabled = audioController.loudspeaker
          webView?.evaluateJavaScript(
            "window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.setSpeaker(\(speakerEnabled ? "true" : "false"));",
            completionHandler: nil
          )
          audioController.schedulePostConnectRouteReassert(
            isStillActive: { [weak self] in
              guard let self else { return false }
              return self.startSeq == seq && self.webView != nil
            },
            onReassert: { [weak self] speakerEnabled in
              self?.webView?.evaluateJavaScript(
                "window.__hermesMuseVoiceControl && window.__hermesMuseVoiceControl.setSpeaker(\(speakerEnabled ? "true" : "false"));",
                completionHandler: nil
              )
            }
          )
        }
      } else if state == "connecting", (dict["stage"] as? String) == "reconnecting" {
        isConnected = false
        scheduleReconnectWatchdog(seq: startSeq)
      } else if state == "ended" {
        let shouldAttemptHotRecovery = (isConnected || lastStage == "reconnecting")
          && lastStartParams != nil
          && inPageRecoveryRestarts < 2
        if shouldAttemptHotRecovery {
          inPageRecoveryRestarts += 1
          triggerHotVoiceRecovery(seq: startSeq)
          return
        }
      }
      emit(dict)
      return
    }
    if type == "call_healthy" {
      micStallRecoveries = 0
      terminationRecoveries = 0
      inPageRecoveryRestarts = 0
      return
    }
    if type == "mic_stalled" {
      if let params = lastStartParams, micStallRecoveries < 4 {
        micStallRecoveries += 1
        let seq = startSeq
        emit(["type": "state", "state": "connecting", "stage": "reconnecting"])
        stopInternal(deactivateAudio: true)
        Task { @MainActor [weak self] in
          try? await Task.sleep(nanoseconds: 350_000_000)
          guard let self, self.startSeq == seq else { return }
          await self.start(
            accountId: params.accountId,
            sessionId: params.sessionId,
            storeId: params.storeId,
            cookies: params.cookies,
            onClearStaleVmCookies: params.onClearStaleVmCookies,
            onEvent: params.onEvent,
            isRecovery: true
          )
        }
      }
      return
    }
    if type == "stale_vm_cookie" {
      if let params = lastStartParams, staleCookieRecoveries < 1, let activeWebView = webView {
        staleCookieRecoveries += 1
        emit(["type": "state", "state": "connecting", "stage": "loading_page"])
        let cleanSid = (params.sessionId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let encodedSid = cleanSid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? cleanSid
        let targetUrlString = (!cleanSid.isEmpty && !cleanSid.hasPrefix("muse:") && !cleanSid.contains("/"))
          ? "https://muse.ai/chat/\(encodedSid)"
          : "https://muse.ai/"
        Task { @MainActor [weak self, weak activeWebView] in
          guard let self, let activeWebView, self.webView === activeWebView else { return }
          let cookieStore = activeWebView.configuration.websiteDataStore.httpCookieStore
          let currentCookies = await withCheckedContinuation { (continuation: CheckedContinuation<[HTTPCookie], Never>) in
            cookieStore.getAllCookies { continuation.resume(returning: $0) }
          }
          for cookie in currentCookies where cookie.name.lowercased() == "hatch_gw" || cookie.name.lowercased() == "hatch_vml" {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
              cookieStore.delete(cookie) { continuation.resume() }
            }
          }
          await params.onClearStaleVmCookies?()
          if self.webView === activeWebView, let url = URL(string: targetUrlString) ?? URL(string: "https://muse.ai/") {
            activeWebView.load(URLRequest(url: url))
          }
        }
      }
      return
    }
    if type == "transport_fallback" {
      let mode = (dict["mode"] as? String) ?? ""
      if mode == "tcp" {
        autoTcpFallbackActive = true
        lastStage = "reconnecting"
        scheduleReconnectWatchdog(seq: startSeq)
        emit(["type": "state", "state": "connecting", "stage": "reconnecting"])
      } else if mode == "auto" {
        autoTcpFallbackActive = false
        lastStage = "reconnecting"
        scheduleReconnectWatchdog(seq: startSeq)
        emit(["type": "state", "state": "connecting", "stage": "reconnecting"])
      }
      return
    }
    if type == "transport_info" {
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

  func webView(_ finishedWebView: WKWebView, didFinish navigation: WKNavigation!) {
    if finishedWebView === webView {
      navigationRetryCount = 0
    }
  }

  func webView(_ failedWebView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if failedWebView === warmWebView {
      invalidateWarmView()
      return
    }
    guard failedWebView === webView else { return }
    let nsError = error as NSError
    if nsError.code == NSURLErrorCancelled { return }
    let retryableCodes: Set<Int> = [
      NSURLErrorSecureConnectionFailed,
      NSURLErrorNetworkConnectionLost,
      NSURLErrorTimedOut,
      NSURLErrorCannotConnectToHost,
      NSURLErrorCannotFindHost,
      NSURLErrorDNSLookupFailed,
      NSURLErrorNotConnectedToInternet,
    ]
    if nsError.domain == NSURLErrorDomain,
       retryableCodes.contains(nsError.code),
       navigationRetryCount < 3,
       let params = lastStartParams {
      navigationRetryCount += 1
      let retryNum = navigationRetryCount
      let seq = startSeq
      emit(["type": "state", "state": "connecting", "stage": "loading_page"])
      let delayNs: UInt64 = retryNum == 1 ? 700_000_000 : retryNum == 2 ? 1_400_000_000 : 2_200_000_000
      let fallbackSessionId = retryNum >= 3 ? nil : params.sessionId
      let targetUrlString = Self.resolveTargetUrlString(sessionId: fallbackSessionId)
      Task { @MainActor [weak self, weak failedWebView] in
        try? await Task.sleep(nanoseconds: delayNs)
        guard let self, self.startSeq == seq else { return }
        if retryNum == 1, let activeView = failedWebView, self.webView === activeView,
           let url = URL(string: targetUrlString) ?? URL(string: "https://muse.ai/") {
          var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 20)
          if #available(iOS 14.5, *) { req.assumesHTTP3Capable = false }
          activeView.load(req)
          return
        }
        await self.start(
          accountId: params.accountId,
          sessionId: fallbackSessionId,
          storeId: params.storeId,
          cookies: params.cookies,
          onClearStaleVmCookies: params.onClearStaleVmCookies,
          onEvent: params.onEvent,
          isRecovery: true
        )
      }
      return
    }
    let sslCodes: Set<Int> = [
      NSURLErrorSecureConnectionFailed,
      NSURLErrorServerCertificateHasBadDate,
      NSURLErrorServerCertificateUntrusted,
      NSURLErrorServerCertificateHasUnknownRoot,
      NSURLErrorServerCertificateNotYetValid,
      NSURLErrorClientCertificateRejected,
      NSURLErrorClientCertificateRequired,
    ]
    let message = (nsError.domain == NSURLErrorDomain && sslCodes.contains(nsError.code))
      ? "Muse 安全连接（SSL）建立失败，请切换稳定代理节点或关闭 Quantumult X 对 muse.ai 的 MitM/重写后重试。"
      : error.localizedDescription
    emit(["type": "error", "code": "network", "message": message])
  }

  func webViewWebContentProcessDidTerminate(_ terminatedWebView: WKWebView) {
    if terminatedWebView === warmWebView {
      invalidateWarmView()
      return
    }
    guard terminatedWebView === webView else { return }
    if let params = lastStartParams, terminationRecoveries < 3 {
      terminationRecoveries += 1
      emit(["type": "state", "state": "connecting", "stage": "loading_page"])
      Task { @MainActor [weak self] in
        guard let self else { return }
        await self.start(
          accountId: params.accountId,
          sessionId: params.sessionId,
          storeId: params.storeId,
          cookies: params.cookies,
          onClearStaleVmCookies: params.onClearStaleVmCookies,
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
