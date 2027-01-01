import AVFoundation
import ExpoModulesCore
import Foundation
import HermesCore
import UIKit
import WebKit

@MainActor
final class MuseSpaceBridgeRelay {
  weak var owner: MuseAccountWebView?
}

@MainActor
private final class PooledWebViewSentinel: NSObject, WKNavigationDelegate {
  weak var pool: MuseSpaceWebPool?

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    Task { @MainActor [weak self, weak webView] in
      guard let self, let webView else { return }
      self.pool?.evictWebView(webView)
    }
  }
}

@MainActor
final class MuseSpaceWebPool {
  static let shared = MuseSpaceWebPool()

  struct Entry {
    let webView: WKWebView
    let relay: MuseSpaceBridgeRelay
    var lastUrl: String
    var lastUsedAt: Date
    var renderedReady: Bool
  }

  private var entries: [String: Entry] = [:]
  private var order: [String] = []
  private let maxEntries = 2
  private let sentinel = PooledWebViewSentinel()
  private var memWarningObserver: NSObjectProtocol?
  private var backgroundObserver: NSObjectProtocol?

  private init() {
    sentinel.pool = self
    memWarningObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.evictAll()
      }
    }
    backgroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.evictStale(olderThan: 180)
      }
    }
  }

  func acquire(storeId: String) -> Entry? {
    guard let entry = entries.removeValue(forKey: storeId) else { return nil }
    order.removeAll { $0 == storeId }
    return entry
  }

  func release(storeId: String, webView: WKWebView, relay: MuseSpaceBridgeRelay, lastUrl: String, renderedReady: Bool) {
    // Always tear down live Space WebViews on exit instead of parking active muse.ai / CVM /
    // Noise WebSocket processes in RAM where they cause Jetsam OOM kills and compete with the
    // app's native gateway socket.
    relay.owner = nil
    if !storeId.isEmpty, let existing = entries.removeValue(forKey: storeId), existing.webView !== webView {
      order.removeAll { $0 == storeId }
      teardown(existing.webView)
    }
    teardown(webView)
  }

  func evictWebView(_ target: WKWebView) {
    let keys = entries.compactMap { key, value in
      value.webView === target ? key : nil
    }
    for key in keys {
      order.removeAll { $0 == key }
      if let evicted = entries.removeValue(forKey: key) {
        teardown(evicted.webView)
      }
    }
  }

  func evictStale(olderThan seconds: TimeInterval) {
    let cutoff = Date().addingTimeInterval(-seconds)
    let staleKeys = entries.compactMap { key, value in
      value.lastUsedAt < cutoff ? key : nil
    }
    for key in staleKeys {
      order.removeAll { $0 == key }
      if let evicted = entries.removeValue(forKey: key) {
        teardown(evicted.webView)
      }
    }
  }

  func evict(storeId: String) {
    guard !storeId.isEmpty else { return }
    order.removeAll { $0 == storeId }
    if let evicted = entries.removeValue(forKey: storeId) {
      teardown(evicted.webView)
    }
  }

  func evictAll() {
    let all = Array(entries.values)
    entries.removeAll()
    order.removeAll()
    for entry in all {
      teardown(entry.webView)
    }
  }

  private func teardown(_ webView: WKWebView) {
    webView.navigationDelegate = nil
    webView.uiDelegate = nil
    webView.configuration.userContentController.removeScriptMessageHandler(forName: "museBrowserBridge")
    webView.stopLoading()
    webView.removeFromSuperview()
  }
}

final class MuseAccountWebView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  let onNavigation = EventDispatcher()
  let onOpenWindow = EventDispatcher()
  let onProgress = EventDispatcher()
  let onError = EventDispatcher()
  let onLoadEnd = EventDispatcher()
  let onBrowserState = EventDispatcher()
  var storeId = ""
  var sourceUrl = ""
  var allowedHosts: [String] = []
  var backSignal = 0
  var forwardSignal = 0
  var reloadSignal = 0
  var closePopupSignal = 0
  var voiceMode = false
  var autoClickVoice = false
  var browserMode = false
  var browserTaskId = ""
  var focusViewport = true
  var spaceMode = false
  private var loadedStoreId = ""
  private var requestedSourceUrl = ""
  private var webView: WKWebView?
  private var spaceBridgeRelay: MuseSpaceBridgeRelay?
  private var isPooledSpaceWebView = false
  private var popupViews: [ObjectIdentifier: WKWebView] = [:]
  private var activePopup: WKWebView?
  private var progressObservation: NSKeyValueObservation?
  private var loadingObservation: NSKeyValueObservation?
  private var urlObservation: NSKeyValueObservation?
  private var lastBackSignal = 0
  private var lastForwardSignal = 0
  private var lastReloadSignal = 0
  private var lastClosePopupSignal = 0
  private var lastFocusViewport = true
  private var lastBrowserTaskId = ""
  private var voiceSessionActive = false
  private var voicePermissionPending = false
  private var didAttemptAutoClickVoice = false
  private var browserScriptRegistered = false
  private var hasRenderedSpaceContent = false
  private var lastLoadFailed = false
  private var processTerminateCount = 0
  private var lastProcessTerminateAt: Date = .distantPast

  deinit {
    progressObservation?.invalidate()
    loadingObservation?.invalidate()
    urlObservation?.invalidate()
    let wv = webView
    let popups = Array(popupViews.values)
    let shouldUnregister = browserScriptRegistered && !isPooledSpaceWebView
    if wv != nil || !popups.isEmpty {
      DispatchQueue.main.async {
        for popup in popups {
          popup.navigationDelegate = nil
          popup.uiDelegate = nil
          popup.stopLoading()
          popup.removeFromSuperview()
        }
        if let wv {
          wv.navigationDelegate = nil
          wv.uiDelegate = nil
          if shouldUnregister {
            wv.configuration.userContentController.removeScriptMessageHandler(forName: "museBrowserBridge")
          }
          wv.stopLoading()
          wv.removeFromSuperview()
        }
      }
    }
  }

  func handleBrowserScriptData(_ data: Data) {
    guard let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if spaceMode, let type = dict["type"] as? String {
      if type == "space_content_ready" || type == "space_cvm_inner_loaded"
        || (type == "space_frame_ready" && (dict["loaded"] as? Bool) == true && (dict["isCvm"] as? Bool) == false) {
        hasRenderedSpaceContent = true
        lastLoadFailed = false
        processTerminateCount = 0
      } else if type == "space_auth_required" || type == "space_page_error" {
        hasRenderedSpaceContent = false
      }
    }
    onBrowserState(dict)
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      deactivateVoiceSessionIfNeeded()
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      progressObservation?.invalidate()
      loadingObservation?.invalidate()
      urlObservation?.invalidate()
      progressObservation = nil
      loadingObservation = nil
      urlObservation = nil
      // Defer subview teardown out of UIKit's window transition traversal to prevent NSGenericException.
      DispatchQueue.main.async { [weak self] in
        guard let self, self.window == nil else { return }
        self.releaseSpaceWebViewToPoolIfNeeded()
      }
    } else if spaceMode && webView == nil && !storeId.isEmpty && !sourceUrl.isEmpty {
      update()
    } else if let fg = foregroundWebView {
      observe(fg)
    }
  }

  private static func normalizedSpaceUrl(_ raw: String) -> String {
    var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    while trimmed.count > 1 && trimmed.hasSuffix("/") {
      trimmed.removeLast()
    }
    return trimmed
  }

  private func releaseSpaceWebViewToPoolIfNeeded() {
    guard spaceMode, let activeWv = webView, let relay = spaceBridgeRelay, !loadedStoreId.isEmpty else { return }
    progressObservation?.invalidate()
    loadingObservation?.invalidate()
    urlObservation?.invalidate()
    progressObservation = nil
    loadingObservation = nil
    urlObservation = nil
    for popup in popupViews.values {
      popup.stopLoading()
      popup.removeFromSuperview()
    }
    popupViews.removeAll()
    activePopup = nil
    let currentUrl = activeWv.url?.absoluteString.isEmpty == false ? (activeWv.url?.absoluteString ?? requestedSourceUrl) : requestedSourceUrl
    let readyToPool = hasRenderedSpaceContent && !lastLoadFailed
    webView = nil
    spaceBridgeRelay = nil
    isPooledSpaceWebView = false
    browserScriptRegistered = false
    hasRenderedSpaceContent = false
    lastLoadFailed = false
    MuseSpaceWebPool.shared.release(storeId: loadedStoreId, webView: activeWv, relay: relay, lastUrl: currentUrl, renderedReady: readyToPool)
  }

  private func activateVoiceSessionIfNeeded() {
    guard voiceMode, !voiceSessionActive, !voicePermissionPending else { return }
    voicePermissionPending = true
    let finish: @Sendable (Bool) -> Void = { [weak self] granted in
      Task { @MainActor [weak self] in
        guard let self else { return }
        self.voicePermissionPending = false
        guard granted, self.voiceMode, !self.voiceSessionActive else { return }
        self.voiceSessionActive = true
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers])
        try? session.setActive(true)
      }
    }
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: finish)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(finish)
    }
  }

  private func deactivateVoiceSessionIfNeeded() {
    voicePermissionPending = false
    guard voiceSessionActive else { return }
    voiceSessionActive = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
    popupViews.values.forEach { $0.frame = bounds }
  }

  @MainActor
  static func safariUserAgent() -> String {
    HermesWebKitUtils.safariUserAgent()
  }

  private func observe(_ target: WKWebView) {
    progressObservation?.invalidate()
    loadingObservation?.invalidate()
    urlObservation?.invalidate()
    progressObservation = target.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
      Task { @MainActor [weak self, weak wv] in
        guard let self, let wv else { return }
        self.onProgress(["progress": wv.estimatedProgress, "loading": wv.isLoading])
      }
    }
    loadingObservation = target.observe(\.isLoading, options: [.new]) { [weak self] wv, _ in
      Task { @MainActor [weak self, weak wv] in
        guard let self, let wv else { return }
        self.onProgress(["progress": wv.estimatedProgress, "loading": wv.isLoading])
      }
    }
    urlObservation = target.observe(\.url, options: [.new]) { [weak self] wv, _ in
      Task { @MainActor [weak self, weak wv] in
        guard let self, let wv else { return }
        self.emitNavigation(for: wv)
      }
    }
  }

  func update() {
    if voiceMode {
      activateVoiceSessionIfNeeded()
    } else {
      deactivateVoiceSessionIfNeeded()
    }
    let isLocalLoopbackSpace = spaceMode && sourceUrl.hasPrefix("http://127.0.0.1:")
    guard !sourceUrl.isEmpty, (isLocalLoopbackSpace || (!storeId.isEmpty && UUID(uuidString: storeId) != nil)) else { return }
    let identifier = UUID(uuidString: storeId)
    if webView == nil || loadedStoreId != storeId {
      if spaceMode && webView != nil && spaceBridgeRelay != nil && !loadedStoreId.isEmpty {
        releaseSpaceWebViewToPoolIfNeeded()
      } else {
        for popup in popupViews.values {
          popup.navigationDelegate = nil
          popup.uiDelegate = nil
          popup.stopLoading()
          popup.removeFromSuperview()
        }
        popupViews.removeAll()
        progressObservation?.invalidate()
        loadingObservation?.invalidate()
        urlObservation?.invalidate()
        if browserScriptRegistered {
          webView?.configuration.userContentController.removeScriptMessageHandler(forName: "museBrowserBridge")
          browserScriptRegistered = false
        }
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        webView?.stopLoading()
        webView?.removeFromSuperview()
        webView = nil
      }

      if spaceMode && !isLocalLoopbackSpace, let pooled = MuseSpaceWebPool.shared.acquire(storeId: storeId) {
        let reused = pooled.webView
        pooled.relay.owner = self
        reused.frame = bounds
        reused.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        reused.scrollView.keyboardDismissMode = .interactive
        reused.scrollView.contentInsetAdjustmentBehavior = .never
        reused.scrollView.bounces = false
        reused.scrollView.isScrollEnabled = true
        reused.scrollView.alwaysBounceVertical = false
        reused.scrollView.alwaysBounceHorizontal = false
        reused.scrollView.delaysContentTouches = false
        reused.scrollView.canCancelContentTouches = true
        reused.allowsBackForwardNavigationGestures = false
        reused.navigationDelegate = self
        reused.uiDelegate = self
        addSubview(reused)
        webView = reused
        spaceBridgeRelay = pooled.relay
        isPooledSpaceWebView = true
        browserScriptRegistered = true
        activePopup = nil
        loadedStoreId = storeId
        requestedSourceUrl = sourceUrl
        didAttemptAutoClickVoice = false
        lastBackSignal = backSignal
        lastForwardSignal = forwardSignal
        lastReloadSignal = reloadSignal
        lastClosePopupSignal = closePopupSignal
        lastFocusViewport = focusViewport
        lastBrowserTaskId = browserTaskId
        observe(reused)
        lastLoadFailed = false
        let sameUrl = pooled.renderedReady
          && !pooled.lastUrl.isEmpty
          && reused.url != nil
          && Self.normalizedSpaceUrl(pooled.lastUrl) == Self.normalizedSpaceUrl(sourceUrl)
          && !reused.isLoading
          && Date().timeIntervalSince(pooled.lastUsedAt) < 180
        if sameUrl {
          reused.evaluateJavaScript("window.__hermesSpaceReapply ? window.__hermesSpaceReapply() : false") { [weak self, weak reused] result, error in
            Task { @MainActor [weak self, weak reused] in
              guard let self, let reused, self.webView === reused else { return }
              if error == nil, (result as? Bool) == true {
                self.hasRenderedSpaceContent = true
                self.emitNavigation(for: reused)
                self.onProgress(["progress": 1.0, "loading": false])
                self.onLoadEnd([:])
                self.onBrowserState(["type": "space_content_ready", "warmHit": true])
              } else if let url = URL(string: self.sourceUrl) {
                self.hasRenderedSpaceContent = false
                self.onProgress(["progress": 0.12, "loading": true])
                reused.load(URLRequest(url: url))
              }
            }
          }
        } else if let url = URL(string: sourceUrl) {
          hasRenderedSpaceContent = false
          reused.stopLoading()
          onProgress(["progress": 0.12, "loading": true])
          reused.load(URLRequest(url: url))
        }
        return
      }

      let configuration = WKWebViewConfiguration()
      if isLocalLoopbackSpace {
        configuration.websiteDataStore = .nonPersistent()
      } else if #available(iOS 17.0, *), let identifier {
        configuration.websiteDataStore = HermesWebsiteDataStoreRegistry.store(for: identifier)
      }
      configuration.limitsNavigationsToAppBoundDomains = false
      configuration.defaultWebpagePreferences.allowsContentJavaScript = true
      configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
      configuration.allowsInlineMediaPlayback = true
      configuration.mediaTypesRequiringUserActionForPlayback = []
      if browserMode || !voiceMode {
        if spaceMode {
          let relay = MuseSpaceBridgeRelay()
          relay.owner = self
          spaceBridgeRelay = relay
          isPooledSpaceWebView = true
          configuration.userContentController.add(
            HermesWeakScriptMessageHandler { [weak relay] body in
              guard let dict = body as? [String: Any],
                    let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
              Task { @MainActor [weak relay] in
                relay?.owner?.handleBrowserScriptData(data)
              }
            },
            name: "museBrowserBridge"
          )
        } else {
          spaceBridgeRelay = nil
          isPooledSpaceWebView = false
          configuration.userContentController.add(
            HermesWeakScriptMessageHandler { [weak self] body in
              guard let dict = body as? [String: Any],
                    let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
              Task { @MainActor [weak self] in
                self?.handleBrowserScriptData(data)
              }
            },
            name: "museBrowserBridge"
          )
        }
        browserScriptRegistered = true
        if spaceMode && !isLocalLoopbackSpace {
          let spaceFullscreenScript = """
          (function(){
            var SEL = 'iframe[data-hatch-space-frame],iframe[data-testid="connection-space-iframe"],iframe[src*="/api/hatch/cvm-frame"],iframe[data-space-slug]';
            var appliedFrame = null;
            var appliedAncestors = [];
            var scheduled = false;
            var lastApplyAt = 0;
            var timer = null;
            var recheckTimer = null;
            var tries = 0;
            var authNotified = false;
            var errorNotified = false;
            var lastReadyFrame = null;
            function postBridge(payload){
              try {
                if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.museBrowserBridge) {
                  window.webkit.messageHandlers.museBrowserBridge.postMessage(payload);
                }
              } catch (_) {}
            }
            function ensureStyleTag(){
              if (document.getElementById('__hermes_muse_space_fs')) return;
              var st = document.createElement('style');
              st.id = '__hermes_muse_space_fs';
              st.textContent =
                'html.__hermes_space_fs_active nav,html.__hermes_space_fs_active aside,html.__hermes_space_fs_active [role="navigation"],html.__hermes_space_fs_active [data-testid="hatch-space-stage-header"],html.__hermes_space_fs_active [data-testid*="sidebar"],html.__hermes_space_fs_active [data-testid*="bottom-nav"],html.__hermes_space_fs_active [data-testid*="mobile-nav"]{display:none!important;visibility:hidden!important;}' +
                '.__hermes_space_fs_iframe{position:fixed!important;inset:0!important;top:0!important;left:0!important;right:0!important;bottom:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;z-index:2147483640!important;border:0!important;border-radius:0!important;margin:0!important;background:transparent!important;opacity:1!important;visibility:visible!important;touch-action:pan-y pan-x!important;pointer-events:auto!important;-webkit-overflow-scrolling:touch!important;}' +
                '.__hermes_space_fs_ancestor{overflow:visible!important;z-index:auto!important;transform:none!important;contain:none!important;filter:none!important;}' +
                'html.__hermes_space_fs_active,html.__hermes_space_fs_active body{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;max-height:100%!important;overflow:hidden!important;margin:0!important;padding:0!important;overscroll-behavior:none!important;}';
              (document.head || document.documentElement).appendChild(st);
            }
            function hasRealFrameSource(f){
              var rawSrc = '';
              try { rawSrc = String((f.getAttribute && f.getAttribute('src')) || f.src || '').trim(); } catch (_) {}
              var lower = rawSrc.toLowerCase();
              var hasSrcdoc = false;
              try { hasSrcdoc = Boolean(f.hasAttribute && f.hasAttribute('srcdoc') && String(f.getAttribute('srcdoc') || '').trim()); } catch (_) {}
              if (hasSrcdoc) return true;
              if (!rawSrc || lower === 'about:blank' || lower === 'javascript:false') return false;
              return true;
            }
            function isFrameHidden(f, skipRectCheck){
              var inlineSt = f.style || {};
              var inlineOp = (inlineSt.opacity !== '' && inlineSt.opacity !== undefined) ? parseFloat(inlineSt.opacity) : NaN;
              if (inlineSt.display === 'none' || inlineSt.visibility === 'hidden' || inlineSt.pointerEvents === 'none' || (!isNaN(inlineOp) && inlineOp <= 0.05)) {
                return true;
              }
              if (typeof window.getComputedStyle === 'function') {
                try {
                  var cs = window.getComputedStyle(f);
                  if (cs) {
                    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') return true;
                    if (cs.opacity !== '' && cs.opacity !== undefined && parseFloat(cs.opacity) <= 0.05 && !(inlineOp > 0.5)) return true;
                  }
                } catch (_) {}
              }
              var skipViewportRect = (typeof window.innerWidth === 'number' && window.innerWidth >= 0 && window.innerWidth < 80)
                || (typeof window.innerHeight === 'number' && window.innerHeight >= 0 && window.innerHeight < 80);
              if (!skipRectCheck && !skipViewportRect && typeof f.getBoundingClientRect === 'function') {
                try {
                  var r = f.getBoundingClientRect();
                  if (!r || r.width < 80 || r.height < 80) return true;
                } catch (_) {}
              }
              return false;
            }
            function scoreFrame(f, index){
              var src = String((f.getAttribute && f.getAttribute('src')) || f.src || '');
              var frameAttr = String((f.getAttribute && f.getAttribute('data-hatch-space-frame')) || '');
              var testId = String((f.getAttribute && f.getAttribute('data-testid')) || '');
              var slug = String((f.getAttribute && f.getAttribute('data-space-slug')) || '').trim();
              var score = 0;
              if (src.indexOf('/api/hatch/cvm-frame') !== -1) score += 100;
              if (testId === 'connection-space-iframe') score += 80;
              if (frameAttr === 'cvm') score += 60;
              if (slug) score += 40;
              var zi = 0;
              try {
                var rawZi = (f.style && f.style.zIndex) || (typeof window.getComputedStyle === 'function' ? (window.getComputedStyle(f) || {}).zIndex : '');
                zi = parseInt(rawZi || '0', 10);
              } catch (_) {}
              if (!isNaN(zi) && zi > 0) score += 20;
              return score * 1000 + index;
            }
            function pickActiveSpaceFrame(){
              var list = document.querySelectorAll(SEL);
              var best = null;
              var bestScore = -1;
              for (var i = 0; i < list.length; i++) {
                var f = list[i];
                if (!f || !hasRealFrameSource(f)) continue;
                var skipRect = (f === appliedFrame);
                if (isFrameHidden(f, skipRect)) continue;
                var sc = scoreFrame(f, i);
                if (sc >= bestScore) {
                  best = f;
                  bestScore = sc;
                }
              }
              return best;
            }
            function clearAppliedFrame(){
              if (appliedFrame) {
                try { appliedFrame.classList.remove('__hermes_space_fs_iframe'); } catch (_) {}
                appliedFrame = null;
              }
              for (var i = 0; i < appliedAncestors.length; i++) {
                try { appliedAncestors[i].classList.remove('__hermes_space_fs_ancestor'); } catch (_) {}
              }
              appliedAncestors = [];
              if (document.documentElement) {
                document.documentElement.classList.remove('__hermes_space_fs_active');
              }
            }
            function checkAuthOrPageError(){
              try {
                var loc = window.location || (typeof location !== 'undefined' ? location : null);
                var host = loc && loc.hostname ? String(loc.hostname).toLowerCase() : '';
                var path = loc && loc.pathname ? String(loc.pathname).toLowerCase() : '';
                var isAuthPath = path === '/login' || path.indexOf('/login/') === 0
                  || path === '/signin' || path.indexOf('/signin/') === 0
                  || path === '/auth' || path.indexOf('/auth/') === 0;
                if (host === 'accountscenter.meta.com' || isAuthPath) {
                  if (!authNotified) {
                    authNotified = true;
                    postBridge({ type: 'space_auth_required', url: String((loc && loc.href) || '') });
                  }
                  return true;
                }
              } catch (_) {}
              try {
                if (!appliedFrame && !errorNotified && document.body) {
                  var bodyTxt = String(document.body.innerText || '').trim();
                  if (bodyTxt.length > 0 && bodyTxt.length < 900 && /(?:not shared with you|未与你共享|你还没有访问权限|you don't have access|explicit_unavailable|access denied|space not found|找不到此空间|doesn't exist|unable to load space|failed to load space)/i.test(bodyTxt)) {
                    errorNotified = true;
                    postBridge({ type: 'space_page_error', message: bodyTxt.slice(0, 180) });
                    return true;
                  }
                }
              } catch (_) {}
              return false;
            }
            function applyFullscreen(){
              scheduled = false;
              lastApplyAt = Date.now();
              ensureStyleTag();
              if (checkAuthOrPageError()) return;
              var best = pickActiveSpaceFrame();
              if (!best) {
                if (appliedFrame) clearAppliedFrame();
                var anyReal = false;
                var all = document.querySelectorAll(SEL);
                for (var j = 0; j < all.length; j++) {
                  if (all[j] && hasRealFrameSource(all[j])) { anyReal = true; break; }
                }
                if (anyReal && !recheckTimer) {
                  recheckTimer = setTimeout(function(){
                    recheckTimer = null;
                    scheduleApply();
                  }, 260);
                }
                return;
              }
              if (recheckTimer) { clearTimeout(recheckTimer); recheckTimer = null; }
              if (appliedFrame && appliedFrame === best && best.isConnected && best.classList.contains('__hermes_space_fs_iframe')) {
                return;
              }
              if (appliedFrame) clearAppliedFrame();
              appliedFrame = best;
              best.classList.add('__hermes_space_fs_iframe');
              try { best.setAttribute('scrolling', 'yes'); } catch (_) {}
              if (document.documentElement) {
                document.documentElement.classList.add('__hermes_space_fs_active');
              }
              var p = best.parentElement;
              while (p && p !== document.body && p !== document.documentElement) {
                if (!p.classList.contains('__hermes_space_fs_ancestor')) {
                  p.classList.add('__hermes_space_fs_ancestor');
                  appliedAncestors.push(p);
                }
                p = p.parentElement;
              }
              var frameSrc = String((best.getAttribute && best.getAttribute('src')) || best.src || '');
              var isCvm = frameSrc.indexOf('/api/hatch/cvm-frame') !== -1 || String((best.getAttribute && best.getAttribute('data-hatch-space-frame')) || '') === 'cvm';
              postBridge({ type: 'space_frame_ready', hasFrame: true, isCvm: isCvm });
              if (lastReadyFrame !== best) {
                lastReadyFrame = best;
                best.addEventListener('load', function(){
                  postBridge({ type: 'space_frame_ready', hasFrame: true, loaded: true, isCvm: isCvm });
                }, { once: true });
              }
              if (timer) { clearInterval(timer); timer = null; }
            }
            function scheduleApply(){
              if (scheduled) return;
              var wait = Math.max(0, 120 - (Date.now() - lastApplyAt));
              scheduled = true;
              var run = function(){
                if (typeof requestAnimationFrame === 'function') {
                  requestAnimationFrame(applyFullscreen);
                } else {
                  applyFullscreen();
                }
              };
              if (wait > 0) setTimeout(run, wait);
              else run();
            }
            window.__hermesPickActiveSpaceFrame = pickActiveSpaceFrame;
            window.__hermesSpaceReapply = function(){
              applyFullscreen();
              var ok = Boolean(appliedFrame && appliedFrame.isConnected);
              if (ok) {
                postBridge({ type: 'space_content_ready', reapplied: true });
              }
              return ok;
            };
            if (document.readyState !== 'loading') scheduleApply();
            document.addEventListener('DOMContentLoaded', scheduleApply, { once: true });
            var mo = new MutationObserver(scheduleApply);
            if (document.documentElement) {
              mo.observe(document.documentElement, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['src', 'style', 'class', 'data-hatch-space-frame']
              });
            }
            timer = setInterval(function(){
              tries += 1;
              scheduleApply();
              if ((appliedFrame && appliedFrame.isConnected) || tries >= 90) {
                clearInterval(timer);
                timer = null;
              }
            }, 500);
          })();
          """
          let spaceSubframeScrollScript = """
          (function(){
            if (window === window.top) return;
            function postBridge(payload){
              try {
                if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.museBrowserBridge) {
                  window.webkit.messageHandlers.museBrowserBridge.postMessage(payload);
                }
              } catch (_) {}
            }
            function ensureViewport(){
              try {
                var head = document.head || document.documentElement;
                if (!head) return;
                if (!document.querySelector('meta[name="viewport"]')) {
                  var m = document.createElement('meta');
                  m.name = 'viewport';
                  m.content = 'width=device-width,initial-scale=1,maximum-scale=3,viewport-fit=cover,user-scalable=yes';
                  head.insertBefore(m, head.firstChild);
                }
              } catch (_) {}
            }
            ensureViewport();
            var isCvmBridge = String(location.pathname || '').indexOf('/api/hatch/cvm-frame') !== -1;
            if (isCvmBridge) {
              if (!document.getElementById('__hermes_cvm_frame_fix')) {
                var st = document.createElement('style');
                st.id = '__hermes_cvm_frame_fix';
                st.textContent =
                  'html,body{width:100%!important;height:100%!important;margin:0!important;padding:0!important;overflow:hidden!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y pan-x!important;}' +
                  'iframe{display:block!important;width:100%!important;height:100%!important;border:0!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y pan-x!important;}';
                (document.head || document.documentElement).appendChild(st);
              }
              var mountedSent = false;
              var loadedSent = false;
              var fallbackTimer = null;
              var pollTimer = null;
              var pollCount = 0;
              function markInnerLoaded(isFallback){
                if (loadedSent) return;
                loadedSent = true;
                if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                postBridge(isFallback ? { type: 'space_cvm_inner_loaded', fallback: true } : { type: 'space_cvm_inner_loaded' });
              }
              function enableInnerIframeScroll(){
                var frames = document.querySelectorAll('iframe');
                for (var i = 0; i < frames.length; i++) {
                  var fr = frames[i];
                  try { fr.setAttribute('scrolling', 'yes'); } catch (_) {}
                  var rawSrc = '';
                  try { rawSrc = String((fr.getAttribute && fr.getAttribute('src')) || fr.src || '').trim(); } catch (_) {}
                  var hasSrcdoc = false;
                  try { hasSrcdoc = Boolean(fr.hasAttribute && fr.hasAttribute('srcdoc') && String(fr.getAttribute('srcdoc') || '').trim()); } catch (_) {}
                  var hasReal = hasSrcdoc || (rawSrc && rawSrc.toLowerCase() !== 'about:blank');
                  if (hasReal) {
                    if (!mountedSent) {
                      mountedSent = true;
                      postBridge({ type: 'space_cvm_inner_mounted' });
                    }
                    if (!fr.__hermesLoadHooked) {
                      fr.__hermesLoadHooked = true;
                      fr.addEventListener('load', function(){
                        markInnerLoaded(false);
                      }, { once: true });
                    }
                    if (mountedSent && !loadedSent && !fallbackTimer) {
                      try {
                        var rect = fr.getBoundingClientRect ? fr.getBoundingClientRect() : null;
                        if (rect && rect.height > 40) {
                          fallbackTimer = setTimeout(function(){
                            fallbackTimer = null;
                            markInnerLoaded(true);
                          }, 650);
                        }
                      } catch (_) {}
                    }
                  }
                }
              }
              enableInnerIframeScroll();
              if (document.documentElement) {
                new MutationObserver(enableInnerIframeScroll).observe(document.documentElement, {
                  childList: true,
                  subtree: true,
                  attributes: true,
                  attributeFilter: ['src', 'srcdoc']
                });
              }
              pollTimer = setInterval(function(){
                pollCount += 1;
                enableInnerIframeScroll();
                if (loadedSent || pollCount >= 45) {
                  clearInterval(pollTimer);
                  pollTimer = null;
                }
              }, 300);
              return;
            }
            if (!document.getElementById('__hermes_space_inner_scroll')) {
              var innerStyle = document.createElement('style');
              innerStyle.id = '__hermes_space_inner_scroll';
              innerStyle.textContent =
                'html{min-height:100%!important;height:auto!important;width:100%!important;max-width:100%!important;margin:0!important;padding:0!important;overflow-x:hidden!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;-webkit-text-size-adjust:100%!important;}' +
                'body{min-height:100%!important;width:100%!important;max-width:100%!important;--bottom-padding:env(safe-area-inset-bottom,0px);overflow-x:hidden!important;overflow-y:visible!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y pinch-zoom!important;box-sizing:border-box!important;}' +
                'main,[role="main"]{-webkit-overflow-scrolling:touch;}' +
                'canvas{touch-action:auto;}';
              (document.head || document.documentElement).appendChild(innerStyle);
            }
            var announcedReady = false;
            function unlockTrappedWrapper(el){
              if (!el || !el.style || typeof window.getComputedStyle !== 'function') return;
              try {
                var cs = window.getComputedStyle(el);
                if (!cs) return;
                if (cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 12) {
                  var hasInnerScroller = false;
                  var kids = el.querySelectorAll('*');
                  for (var i = 0; i < Math.min(kids.length, 40); i++) {
                    var kc = window.getComputedStyle(kids[i]);
                    if (kc && (kc.overflowY === 'auto' || kc.overflowY === 'scroll') && kids[i].scrollHeight > kids[i].clientHeight + 8) {
                      hasInnerScroller = true;
                      break;
                    }
                  }
                  if (!hasInnerScroller) {
                    el.style.overflowY = 'auto';
                    el.style.height = 'auto';
                    el.style.webkitOverflowScrolling = 'touch';
                  }
                }
              } catch (_) {}
            }
            function checkInnerScrollAndReady(){
              try {
                if (!document.body) return;
                var cs = window.getComputedStyle(document.body);
                if (cs && cs.display && cs.display.indexOf('flex') !== -1 && cs.alignItems === 'center' && document.body.scrollHeight > document.body.clientHeight + 4) {
                  document.body.style.alignItems = 'flex-start';
                }
                unlockTrappedWrapper(document.getElementById('root'));
                unlockTrappedWrapper(document.getElementById('app'));
                unlockTrappedWrapper(document.getElementById('__next'));
                if (document.body.firstElementChild && document.body.firstElementChild.tagName === 'DIV') {
                  unlockTrappedWrapper(document.body.firstElementChild);
                }
                if (!announcedReady) {
                  var bodyRectH = (document.body.getBoundingClientRect && document.body.getBoundingClientRect().height) || 0;
                  var hasVisible = (document.body.innerText && document.body.innerText.trim().length > 0)
                    || Boolean(document.body.querySelector('canvas,svg,img,video,button,input,table,main,section'))
                    || (document.body.children && document.body.children.length > 0 && bodyRectH > 20);
                  if (hasVisible) {
                    announcedReady = true;
                    postBridge({ type: 'space_content_ready', innerFrame: true });
                  }
                }
              } catch (_) {}
            }
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', checkInnerScrollAndReady, { once: true });
            }
            checkInnerScrollAndReady();
            setTimeout(checkInnerScrollAndReady, 180);
            setTimeout(checkInnerScrollAndReady, 650);
            var obsRoot = document.body || document.documentElement;
            if (obsRoot) {
              var innerMo = new MutationObserver(function(){
                checkInnerScrollAndReady();
                if (announcedReady) { try { innerMo.disconnect(); } catch (_) {} }
              });
              innerMo.observe(obsRoot, { childList: true, subtree: true });
            }
          })();
          """
          configuration.userContentController.addUserScript(
            WKUserScript(source: spaceFullscreenScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
          )
          configuration.userContentController.addUserScript(
            WKUserScript(source: spaceSubframeScrollScript, injectionTime: .atDocumentEnd, forMainFrameOnly: false)
          )
        } else if !browserMode && !voiceMode {
          let emailCaptureSource = """
          (function(){
            var lastReported = '';
            var re = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
            function report(raw){
              var v = String(raw || '').trim();
              if (!v || v.length > 160 || !re.test(v)) return;
              if (v === lastReported) return;
              lastReported = v;
              try {
                if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.museBrowserBridge) {
                  window.webkit.messageHandlers.museBrowserBridge.postMessage({ type: 'login_email', email: v });
                }
              } catch (_) {}
            }
            function isEmailInput(el){
              if (!el || !el.tagName) return false;
              var tag = el.tagName.toUpperCase();
              if (tag !== 'INPUT') return false;
              var t = String(el.type || '').toLowerCase();
              if (t === 'password' || t === 'hidden') return false;
              if (t === 'email') return true;
              var hints = [el.name, el.id, el.autocomplete, el.getAttribute('placeholder'), el.getAttribute('aria-label')].join(' ').toLowerCase();
              return /email|mail|user|account|login|identifier/.test(hints);
            }
            function scanTarget(el){
              if (isEmailInput(el)) report(el.value);
            }
            document.addEventListener('input', function(e){ scanTarget(e.target); }, true);
            document.addEventListener('change', function(e){ scanTarget(e.target); }, true);
            document.addEventListener('blur', function(e){ scanTarget(e.target); }, true);
            document.addEventListener('submit', function(e){
              var form = e.target;
              if (!form || !form.querySelectorAll) return;
              var inputs = form.querySelectorAll('input');
              for (var i = 0; i < inputs.length; i++) scanTarget(inputs[i]);
            }, true);
            document.addEventListener('click', function(e){
              var node = e.target;
              for (var depth = 0; node && depth < 5; depth++, node = node.parentElement) {
                var tag = String(node.tagName || '').toUpperCase();
                if (tag === 'INPUT' || tag === 'TEXTAREA') break;
                var txt = String(node.innerText || '').trim();
                if (txt.length > 0 && txt.length < 180) {
                  var m = txt.match(/[^\\s@]+@[^\\s@]+\\.[^\\s@]+/);
                  if (m && m[0]) { report(m[0]); break; }
                }
              }
            }, true);
          })();
          """
          configuration.userContentController.addUserScript(
            WKUserScript(source: emailCaptureSource, injectionTime: .atDocumentEnd, forMainFrameOnly: false)
          )
        }
      }
      let next = WKWebView(frame: bounds, configuration: configuration)
      if #available(iOS 16.4, *) { next.isInspectable = true }
      next.customUserAgent = Self.safariUserAgent()
      next.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      next.scrollView.keyboardDismissMode = .interactive
      next.scrollView.contentInsetAdjustmentBehavior = spaceMode ? .never : .automatic
      next.scrollView.bounces = isLocalLoopbackSpace || !spaceMode
      next.scrollView.isScrollEnabled = true
      next.scrollView.alwaysBounceVertical = false
      next.scrollView.alwaysBounceHorizontal = false
      next.scrollView.delaysContentTouches = false
      next.scrollView.canCancelContentTouches = true
      next.allowsBackForwardNavigationGestures = isLocalLoopbackSpace || !spaceMode
      next.navigationDelegate = self
      next.uiDelegate = self
      addSubview(next)
      webView = next
      activePopup = nil
      loadedStoreId = storeId
      requestedSourceUrl = sourceUrl
      didAttemptAutoClickVoice = false
      lastBackSignal = backSignal
      lastForwardSignal = forwardSignal
      lastReloadSignal = reloadSignal
      lastClosePopupSignal = closePopupSignal
      lastFocusViewport = focusViewport
      lastBrowserTaskId = browserTaskId
      observe(next)
      if let url = URL(string: sourceUrl) { next.load(URLRequest(url: url)) }
      return
    }
    if backSignal != lastBackSignal {
      lastBackSignal = backSignal
      foregroundWebView?.goBack()
    }
    if forwardSignal != lastForwardSignal {
      lastForwardSignal = forwardSignal
      foregroundWebView?.goForward()
    }
    if reloadSignal != lastReloadSignal {
      lastReloadSignal = reloadSignal
      hasRenderedSpaceContent = false
      lastLoadFailed = false
      if let fg = foregroundWebView {
        let currentStr = fg.url?.absoluteString ?? ""
        let lowerStr = currentStr.lowercased()
        let needsFreshLoad = currentStr.isEmpty
          || currentStr == "about:blank"
          || (spaceMode && (lowerStr.contains("/login") || lowerStr.contains("/auth")))
        if needsFreshLoad, let url = URL(string: sourceUrl) {
          onProgress(["progress": 0.12, "loading": true])
          fg.load(URLRequest(url: url))
        } else {
          fg.reload()
        }
      }
    }
    if closePopupSignal != lastClosePopupSignal {
      lastClosePopupSignal = closePopupSignal
      closeActivePopup()
    }
    if browserMode, (lastFocusViewport != focusViewport || lastBrowserTaskId != browserTaskId), let activeWebView = webView {
      lastFocusViewport = focusViewport
      lastBrowserTaskId = browserTaskId
      injectBrowserViewportScript(on: activeWebView)
    }
    guard requestedSourceUrl != sourceUrl, let url = URL(string: sourceUrl) else { return }
    requestedSourceUrl = sourceUrl
    didAttemptAutoClickVoice = false
    hasRenderedSpaceContent = false
    lastLoadFailed = false
    processTerminateCount = 0
    onProgress(["progress": 0.12, "loading": true])
    webView?.load(URLRequest(url: url))
  }

  private func injectBrowserViewportScript(on targetWebView: WKWebView) {
    guard browserMode else { return }
    let focusFlag = focusViewport ? "true" : "false"
    let taskJson = (try? String(data: JSONSerialization.data(withJSONObject: [browserTaskId]), encoding: .utf8)) ?? "[\"\"]"
    let script = """
    (function(){
      var focus = \(focusFlag);
      var taskIds = \(taskJson);
      var wantedTaskId = (taskIds && taskIds[0]) ? String(taskIds[0]) : '';
      if (!document.getElementById('__hermes_muse_browser_style')) {
        var st = document.createElement('style');
        st.id = '__hermes_muse_browser_style';
        st.textContent = '.__hermes_muse_browser_focus { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; z-index: 2147483640 !important; background: #000 !important; object-fit: contain !important; border-radius: 0 !important; }';
        (document.head || document.documentElement).appendChild(st);
      }
      function isAvatarMedia(el) {
        if (!el) return false;
        return Boolean(el.closest && el.closest('.hatch-muse-charm-media, .hatch-muse-charm-view'));
      }
      function findBrowserMedia() {
        var selectors = [
          '[data-browser-task-id]' + (wantedTaskId ? '[data-browser-task-id="' + wantedTaskId.replace(/"/g, '\\"') + '"]' : ''),
          '.hatch-browser-viewer',
          '[class*="browser-viewer"]',
          '[class*="browserViewer"]',
          '[class*="takeover"]',
          '[class*="browser-task"] video',
          '[class*="browser_task"] video',
          'video',
          'canvas'
        ];
        for (var i = 0; i < selectors.length; i++) {
          var list = document.querySelectorAll(selectors[i]);
          for (var j = 0; j < list.length; j++) {
            var el = list[j];
            if (isAvatarMedia(el)) continue;
            var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
            if (!rect || (rect.width >= 180 && rect.height >= 100) || (el.tagName === 'VIDEO' && el.videoWidth > 160)) {
              var media = (el.tagName === 'VIDEO' || el.tagName === 'CANVAS') ? el : (el.querySelector('video, canvas') || el);
              if (media && !isAvatarMedia(media)) return media;
            }
          }
        }
        return null;
      }
      function tryExpandCard() {
        if (window.__hermesMuseExpandedOnce) return;
        var buttons = document.querySelectorAll('button,[role="button"]');
        for (var i = 0; i < buttons.length; i++) {
          var btn = buttons[i];
          var label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.innerText || '')).trim().toLowerCase();
          if (/^(watch|live|view browser|open browser|take over|takeover|接管|查看浏览器|实时画面)$/.test(label)) {
            window.__hermesMuseExpandedOnce = true;
            btn.click();
            return;
          }
        }
      }
      function syncViewport() {
        document.querySelectorAll('.__hermes_muse_browser_focus').forEach(function(n){ n.classList.remove('__hermes_muse_browser_focus'); });
        var target = findBrowserMedia();
        if (!target) {
          tryExpandCard();
          target = findBrowserMedia();
        }
        if (focus && target) {
          target.classList.add('__hermes_muse_browser_focus');
        }
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.museBrowserBridge) {
          window.webkit.messageHandlers.museBrowserBridge.postMessage({
            state: target ? 'streaming' : 'idle',
            hasVideo: Boolean(target),
            title: String(document.title || '')
          });
        }
      }
      window.__hermesMuseBrowserSync = syncViewport;
      if (!window.__hermesMuseBrowserTimer) {
        window.__hermesMuseBrowserTimer = setInterval(function(){
          if (typeof window.__hermesMuseBrowserSync === 'function') window.__hermesMuseBrowserSync();
        }, 1200);
      }
      syncViewport();
    })();
    """
    targetWebView.evaluateJavaScript(script, completionHandler: nil)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if navigationAction.targetFrame?.isMainFrame == false {
      decisionHandler(.allow)
      return
    }
    guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
    let scheme = url.scheme?.lowercased() ?? ""
    // Custom app URL schemes (e.g. fb://, instagram://, whatsapp://, tg://, mailto:, tel:, hermesbot://)
    // cannot render in WKWebView — hand off directly to iOS so native app OAuth / deep-link returns work.
    if !scheme.isEmpty && scheme != "http" && scheme != "https" && scheme != "about" && scheme != "blob" && scheme != "data" && scheme != "javascript" {
      Task { @MainActor in
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
      }
      decisionHandler(.cancel)
      return
    }
    guard isAllowedMainFrame(url) else { decisionHandler(.cancel); return }
    if spaceMode && sourceUrl.hasPrefix("http://127.0.0.1:") && navigationAction.navigationType == .linkActivated && url.host != "127.0.0.1" {
      onBrowserState(["type": "space_open_url", "url": url.absoluteString])
      decisionHandler(.cancel)
      return
    }
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView, pendingUrl: url)
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard navigationAction.targetFrame?.isMainFrame != true,
          let url = navigationAction.request.url ?? URL(string: "about:blank"),
          isAllowedMainFrame(url) else { return nil }
    onOpenWindow(["url": url.absoluteString])
    guard let identifier = UUID(uuidString: storeId),
          configuration.websiteDataStore.identifier == identifier else { return nil }
    let popup = WKWebView(frame: bounds, configuration: configuration)
    popup.customUserAgent = Self.safariUserAgent()
    popup.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    popup.scrollView.keyboardDismissMode = .interactive
    popup.scrollView.delaysContentTouches = false
    popup.scrollView.canCancelContentTouches = true
    popup.allowsBackForwardNavigationGestures = true
    popup.navigationDelegate = self
    popup.uiDelegate = self
    popupViews[ObjectIdentifier(popup)] = popup
    activePopup = popup
    addSubview(popup)
    observe(popup)
    emitNavigation(for: popup, pendingUrl: url)
    return popup
  }

  func webViewDidClose(_ webView: WKWebView) {
    popupViews.removeValue(forKey: ObjectIdentifier(webView))
    if activePopup === webView { activePopup = popupViews.values.first }
    webView.navigationDelegate = nil
    webView.uiDelegate = nil
    webView.stopLoading()
    webView.removeFromSuperview()
    if let foregroundWebView {
      observe(foregroundWebView)
      emitNavigation(for: foregroundWebView)
    }
  }

  private func closeActivePopup() {
    guard let popup = activePopup else { return }
    webViewDidClose(popup)
  }

  private func topViewController() -> UIViewController? {
    HermesWebKitUtils.topViewController(from: self)
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    guard let presenter = topViewController(),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed,
          !presenter.isBeingPresented,
          presenter.viewIfLoaded?.window != nil else {
      completionHandler()
      return
    }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
    presenter.present(alert, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    guard let presenter = topViewController(),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed,
          !presenter.isBeingPresented,
          presenter.viewIfLoaded?.window != nil else {
      completionHandler(false)
      return
    }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
    presenter.present(alert, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    guard let presenter = topViewController(),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed,
          !presenter.isBeingPresented,
          presenter.viewIfLoaded?.window != nil else {
      completionHandler(nil)
      return
    }
    let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
    alert.addTextField { $0.text = defaultText }
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
    presenter.present(alert, animated: true)
  }

  @available(iOS 15.0, *)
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

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    processTerminateCount = 0
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
    onLoadEnd([:])
    if browserMode, webView == self.webView {
      injectBrowserViewportScript(on: webView)
    }
    if voiceMode, autoClickVoice, !didAttemptAutoClickVoice,
       let host = webView.url?.host?.lowercased(), host.contains("muse") {
      didAttemptAutoClickVoice = true
      let script = """
      (function(){
        var tries = 0;
        function isClickable(el){
          if(!el) return false;
          if(el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
          var r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }
        function scan(){
          tries += 1;
          var nodes = document.querySelectorAll('button,[role="button"],a[aria-label]');
          for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            if (!isClickable(el)) continue;
            var parts = [
              (el.getAttribute('aria-label') || '').trim(),
              (el.getAttribute('title') || '').trim(),
              (el.innerText || '').trim()
            ].filter(Boolean);
            if (!parts.length) continue;
            var joined = parts.join(' ').toLowerCase();
            if (/mute|end|hang|close|stop|cancel|dictat|record|setting|menu|attach|upload|语音输入|关闭|结束|静音/.test(joined)) continue;
            var matched = parts.some(function(p){
              var s = p.toLowerCase();
              return /^(通话|语音通话|实时通话|call|voice|talk|start call|voice call|live|speak)$/.test(s);
            }) || (/voice/.test(joined) && /call|mode|chat|live/.test(joined));
            if (matched) {
              el.click();
              return;
            }
          }
          if (tries < 15) setTimeout(scan, 400);
        }
        setTimeout(scan, 400);
      })();
      """
      webView.evaluateJavaScript(script, completionHandler: nil)
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    hasRenderedSpaceContent = false
    let now = Date()
    if now.timeIntervalSince(lastProcessTerminateAt) < 30 {
      processTerminateCount += 1
    } else {
      processTerminateCount = 1
    }
    lastProcessTerminateAt = now
    if processTerminateCount > 2 {
      lastLoadFailed = true
      onError(["message": "空间页面内存占用过高，已停止自动重载，请点击重试或在浏览器打开。"])
      return
    }
    if spaceMode {
      onBrowserState(["type": "space_process_restarting"])
    }
    let currentStr = webView.url?.absoluteString ?? ""
    if (currentStr.isEmpty || currentStr == "about:blank"), let url = URL(string: sourceUrl) {
      webView.load(URLRequest(url: url))
    } else {
      webView.reload()
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { report(error) }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { report(error) }

  private func isAllowedMainFrame(_ url: URL) -> Bool {
    let raw = url.absoluteString.lowercased()
    if raw.isEmpty || raw.hasPrefix("about:") || raw.hasPrefix("blob:") || raw.hasPrefix("data:") { return true }
    guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
          let host = url.host?.lowercased(), !host.isEmpty else { return false }
    return true
  }

  private var foregroundWebView: WKWebView? { activePopup ?? webView }

  private func emitNavigation(for webView: WKWebView, pendingUrl: URL? = nil) {
    let urlString = webView.url?.absoluteString ?? pendingUrl?.absoluteString ?? ""
    onNavigation(["url": urlString, "canGoBack": webView.canGoBack, "canGoForward": webView.canGoForward, "isPopup": popupViews[ObjectIdentifier(webView)] != nil])
  }

  private func report(_ error: Error) {
    let value = error as NSError
    guard value.code != NSURLErrorCancelled else { return }
    lastLoadFailed = true
    hasRenderedSpaceContent = false
    var details: [String] = []
    if let failingUrl = value.userInfo[NSURLErrorFailingURLStringErrorKey] as? String,
       let host = URL(string: failingUrl)?.host, !host.isEmpty {
      details.append(host)
    }
    details.append("code=\(value.code)")
    if let underlying = value.userInfo[NSUnderlyingErrorKey] as? NSError {
      details.append("ssl=\(underlying.code)")
    } else if let cfCode = value.userInfo["_kCFStreamErrorCodeKey"] as? Int {
      details.append("cf=\(cfCode)")
    }
    let suffix = details.isEmpty ? "" : " [\(details.joined(separator: ", "))]"
    onError(["message": "\(error.localizedDescription)\(suffix)"])
  }
}
