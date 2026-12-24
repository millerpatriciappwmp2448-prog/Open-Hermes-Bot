import AVFoundation
import ExpoModulesCore
import Foundation
import HermesCore
import UIKit
import WebKit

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

  deinit {
    if browserScriptRegistered {
      webView?.configuration.userContentController.removeScriptMessageHandler(forName: "museBrowserBridge")
    }
  }

  func handleBrowserScriptData(_ data: Data) {
    guard let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    onBrowserState(dict)
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      deactivateVoiceSessionIfNeeded()
    }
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
    guard !storeId.isEmpty, let identifier = UUID(uuidString: storeId), !sourceUrl.isEmpty else { return }
    if webView == nil || loadedStoreId != storeId {
      for popup in popupViews.values {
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
      webView?.stopLoading()
      webView?.removeFromSuperview()
      let configuration = WKWebViewConfiguration()
      if #available(iOS 17.0, *) { configuration.websiteDataStore = HermesWebsiteDataStoreRegistry.store(for: identifier) }
      configuration.limitsNavigationsToAppBoundDomains = false
      configuration.defaultWebpagePreferences.allowsContentJavaScript = true
      configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
      configuration.allowsInlineMediaPlayback = true
      configuration.mediaTypesRequiringUserActionForPlayback = []
      if browserMode || !voiceMode {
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
        browserScriptRegistered = true
        if spaceMode {
          let spaceFullscreenScript = """
          (function(){
            var SEL = 'iframe[data-hatch-space-frame],iframe[data-testid="connection-space-iframe"],iframe[src*="/api/hatch/cvm-frame"],iframe[data-space-slug]';
            function ensureStyle(){
              if (!document.getElementById('__hermes_muse_space_fs')) {
                var st = document.createElement('style');
                st.id = '__hermes_muse_space_fs';
                st.textContent =
                  'nav,aside,[role="navigation"],[data-testid="hatch-space-stage-header"],[data-testid*="sidebar"],[data-testid*="bottom-nav"],[data-testid*="mobile-nav"]{display:none!important;visibility:hidden!important;}' +
                  '.__hermes_space_fs_iframe{position:fixed!important;inset:0!important;top:0!important;left:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100dvh!important;max-width:none!important;max-height:none!important;z-index:2147483640!important;border:0!important;border-radius:0!important;margin:0!important;background:#0b101b!important;}' +
                  '.__hermes_space_fs_ancestor{transform:none!important;filter:none!important;backdrop-filter:none!important;contain:none!important;perspective:none!important;overflow:visible!important;z-index:auto!important;}' +
                  'html.__hermes_space_fs_active,html.__hermes_space_fs_active body{overflow:hidden!important;margin:0!important;padding:0!important;}';
                (document.head || document.documentElement).appendChild(st);
              }
              var frame = document.querySelector(SEL);
              if (!frame) return;
              if (!frame.classList.contains('__hermes_space_fs_iframe')) {
                frame.classList.add('__hermes_space_fs_iframe');
              }
              document.documentElement.classList.add('__hermes_space_fs_active');
              var p = frame.parentElement;
              while (p && p !== document.body && p !== document.documentElement) {
                p.classList.add('__hermes_space_fs_ancestor');
                p = p.parentElement;
              }
            }
            if (document.readyState !== 'loading') ensureStyle();
            document.addEventListener('DOMContentLoaded', ensureStyle);
            var mo = new MutationObserver(function(){ ensureStyle(); });
            if (document.documentElement) mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-hatch-space-frame', 'data-testid'] });
            setInterval(ensureStyle, 500);
          })();
          """
          configuration.userContentController.addUserScript(
            WKUserScript(source: spaceFullscreenScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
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
      next.scrollView.contentInsetAdjustmentBehavior = .automatic
      next.scrollView.delaysContentTouches = false
      next.scrollView.canCancelContentTouches = true
      next.allowsBackForwardNavigationGestures = true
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
      foregroundWebView?.reload()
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
    guard let presenter = topViewController() else { completionHandler(); return }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
    presenter.present(alert, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    guard let presenter = topViewController() else { completionHandler(false); return }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
    presenter.present(alert, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    guard let presenter = topViewController() else { completionHandler(nil); return }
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
    webView.reload()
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
