import ExpoModulesCore
import Foundation
import Network
import Security
import UIKit
import WebKit
import CryptoKit
import AVFoundation
import AudioToolbox

private enum MuseProxySettings {
  static let enabledKey = "hermes.native.proxy.enabled"
  static let schemeKey = "hermes.native.proxy.scheme"
  static let hostKey = "hermes.native.proxy.host"
  static let portKey = "hermes.native.proxy.port"
  static let usernameKey = "hermes.native.proxy.username"
  static let passwordKey = "hermes.native.proxy.password"

  static func save(_ config: [String: Any]) {
    let defaults = UserDefaults.standard
    let enabled = (config["enabled"] as? Bool) ?? false
    let scheme = ((config["scheme"] as? String) ?? "http").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let host = ((config["host"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port = (config["port"] as? Int) ?? Int((config["port"] as? Double) ?? 0)
    let username = (config["username"] as? String) ?? ""
    let password = (config["password"] as? String) ?? ""
    defaults.set(enabled && !host.isEmpty && port >= 1 && port <= 65535, forKey: enabledKey)
    defaults.set(scheme == "socks5" ? "socks5" : "http", forKey: schemeKey)
    defaults.set(host, forKey: hostKey)
    defaults.set(port, forKey: portKey)
    defaults.set(username, forKey: usernameKey)
    defaults.set(password, forKey: passwordKey)
  }

  @available(iOS 17.0, *)
  static func configurations() -> [ProxyConfiguration] {
    let defaults = UserDefaults.standard
    guard defaults.bool(forKey: enabledKey) else { return [] }
    let host = (defaults.string(forKey: hostKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port = defaults.integer(forKey: portKey)
    guard !host.isEmpty, port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else { return [] }
    let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: nwPort)
    let scheme = (defaults.string(forKey: schemeKey) ?? "http").lowercased()
    let proxy = scheme == "socks5" ? ProxyConfiguration(socksv5Proxy: endpoint) : ProxyConfiguration(httpCONNECTProxy: endpoint)
    let username = defaults.string(forKey: usernameKey) ?? ""
    let password = defaults.string(forKey: passwordKey) ?? ""
    if !username.isEmpty {
      proxy.applyCredential(username: username, password: password)
    }
    return [proxy]
  }
}

@MainActor
private enum MuseWebsiteDataStoreRegistry {
  private static var cache: [UUID: WKWebsiteDataStore] = [:]

  static func store(for identifier: UUID) -> WKWebsiteDataStore {
    if let existing = cache[identifier] {
      if #available(iOS 17.0, *) {
        existing.proxyConfigurations = MuseProxySettings.configurations()
      }
      return existing
    }
    let created = WKWebsiteDataStore(forIdentifier: identifier)
    if #available(iOS 17.0, *) {
      created.proxyConfigurations = MuseProxySettings.configurations()
    }
    cache[identifier] = created
    return created
  }

  static func applyProxyToCachedStores() {
    guard #available(iOS 17.0, *) else { return }
    let configs = MuseProxySettings.configurations()
    for store in cache.values {
      store.proxyConfigurations = configs
    }
  }

  static func remove(for identifier: UUID) async {
    cache.removeValue(forKey: identifier)
    if #available(iOS 17.0, *) {
      try? await WKWebsiteDataStore.remove(forIdentifier: identifier)
    }
  }
}

private final class WeakMuseBrowserScriptHandler: NSObject, WKScriptMessageHandler {
  weak var target: MuseAccountWebView?

  init(_ target: MuseAccountWebView) {
    self.target = target
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let dict = message.body as? [String: Any],
          let data = try? JSONSerialization.data(withJSONObject: dict) else {
      return
    }
    Task { @MainActor [weak target = self.target] in
      target?.handleBrowserScriptData(data)
    }
  }
}

private final class MuseAccountWebView: ExpoView, WKNavigationDelegate, WKUIDelegate {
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
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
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
  fileprivate static func safariUserAgent() -> String {
    let parts = UIDevice.current.systemVersion.split(separator: ".")
    let major = parts.first.map(String.init) ?? "18"
    let minor = parts.count > 1 ? String(parts[1]) : "0"
    return "Mozilla/5.0 (iPhone; CPU iPhone OS \(major)_\(minor) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/\(major).\(minor) Mobile/15E148 Safari/604.1"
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
      if #available(iOS 17.0, *) { configuration.websiteDataStore = MuseWebsiteDataStoreRegistry.store(for: identifier) }
      configuration.limitsNavigationsToAppBoundDomains = false
      configuration.defaultWebpagePreferences.allowsContentJavaScript = true
      configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
      configuration.allowsInlineMediaPlayback = true
      configuration.mediaTypesRequiringUserActionForPlayback = []
      if browserMode {
        configuration.userContentController.add(WeakMuseBrowserScriptHandler(self), name: "museBrowserBridge")
        browserScriptRegistered = true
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
    guard let url = navigationAction.request.url, isAllowedMainFrame(url) else { decisionHandler(.cancel); return }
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
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    var current = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController ?? scene?.windows.first?.rootViewController
    while let presented = current?.presentedViewController { current = presented }
    return current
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

private enum MuseAvatarResourceLoader {
  private static func resourceBundle() -> Bundle? {
    let moduleBundle = Bundle(for: HermesMuseModule.self)
    if let url = moduleBundle.url(forResource: "HermesMuseResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    if let url = Bundle.main.url(forResource: "HermesMuseResources", withExtension: "bundle"),
       let bundle = Bundle(url: url) {
      return bundle
    }
    return nil
  }

  static func defaultVideoURL() -> URL? {
    if let url = resourceBundle()?.url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    if let url = Bundle(for: HermesMuseModule.self).url(forResource: "default-avatar", withExtension: "mp4") {
      return url
    }
    return Bundle.main.url(forResource: "default-avatar", withExtension: "mp4")
  }

  static func defaultPosterImage() -> UIImage? {
    if let bundle = resourceBundle(),
       let path = bundle.path(forResource: "default-avatar", ofType: "jpg"),
       let img = UIImage(contentsOfFile: path) {
      return img
    }
    if let path = Bundle(for: HermesMuseModule.self).path(forResource: "default-avatar", ofType: "jpg"),
       let img = UIImage(contentsOfFile: path) {
      return img
    }
    return UIImage(named: "default-avatar.jpg")
  }
}

private final class MuseAvatarVideoView: ExpoView {
  var videoUri: String = ""
  var posterUri: String = ""
  var playing: Bool = true
  var cornerRadius: Double = 0

  private final class ObserverBag: @unchecked Sendable {
    var tokens: [NSObjectProtocol] = []
    deinit {
      for token in tokens {
        NotificationCenter.default.removeObserver(token)
      }
    }
  }

  private let posterView = UIImageView()
  private let observerBag = ObserverBag()
  private var playerLayer: AVPlayerLayer?
  private var queuePlayer: AVQueuePlayer?
  private var playerLooper: AVPlayerLooper?
  private var readyObservation: NSKeyValueObservation?
  private var itemStatusObservation: NSKeyValueObservation?
  private var loadedVideoKey = ""
  private var loadedPosterKey = ""

  deinit {
    readyObservation?.invalidate()
    itemStatusObservation?.invalidate()
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .clear
    posterView.contentMode = .scaleAspectFill
    posterView.clipsToBounds = true
    posterView.image = MuseAvatarResourceLoader.defaultPosterImage()
    addSubview(posterView)

    let fg = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, self.playing, self.window != nil else { return }
        self.queuePlayer?.play()
      }
    }
    let bg = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.queuePlayer?.pause()
      }
    }
    observerBag.tokens = [fg, bg]
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    posterView.frame = bounds
    playerLayer?.frame = bounds
    if cornerRadius > 0 {
      layer.cornerRadius = CGFloat(cornerRadius)
    } else {
      layer.cornerRadius = 0
    }
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      tearDownPlayer()
    } else {
      update()
    }
  }

  private func resolvePosterImage() -> UIImage? {
    let clean = posterUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty {
      if let url = URL(string: clean), url.isFileURL,
         let img = UIImage(contentsOfFile: url.path) {
        return img
      }
      if clean.hasPrefix("data:image/"),
         let comma = clean.firstIndex(of: ","),
         let data = Data(base64Encoded: String(clean[clean.index(after: comma)...]), options: .ignoreUnknownCharacters),
         let img = UIImage(data: data) {
        return img
      }
    }
    return MuseAvatarResourceLoader.defaultPosterImage()
  }

  private func resolveVideoURL() -> URL? {
    let clean = videoUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty,
       let url = URL(string: clean),
       url.isFileURL,
       FileManager.default.fileExists(atPath: url.path) {
      return url
    }
    return MuseAvatarResourceLoader.defaultVideoURL()
  }

  private func tearDownPlayer() {
    readyObservation?.invalidate()
    readyObservation = nil
    itemStatusObservation?.invalidate()
    itemStatusObservation = nil
    queuePlayer?.pause()
    playerLooper?.disableLooping()
    playerLooper = nil
    playerLayer?.removeFromSuperlayer()
    playerLayer = nil
    queuePlayer = nil
    loadedVideoKey = ""
  }

  func update() {
    let posterKey = posterUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if loadedPosterKey != posterKey || posterView.image == nil {
      loadedPosterKey = posterKey
      posterView.image = resolvePosterImage() ?? MuseAvatarResourceLoader.defaultPosterImage()
    }
    layer.cornerRadius = cornerRadius > 0 ? CGFloat(cornerRadius) : 0
    clipsToBounds = true

    guard playing, window != nil else {
      tearDownPlayer()
      return
    }
    guard let resolvedURL = resolveVideoURL() else {
      tearDownPlayer()
      return
    }
    let nextKey = resolvedURL.absoluteString
    if loadedVideoKey != nextKey || queuePlayer == nil {
      tearDownPlayer()
      loadedVideoKey = nextKey
      let asset = AVURLAsset(url: resolvedURL)
      let item = AVPlayerItem(asset: asset)
      let player = AVQueuePlayer()
      player.isMuted = true
      player.volume = 0
      player.preventsDisplaySleepDuringVideoPlayback = false
      player.automaticallyWaitsToMinimizeStalling = false
      player.audiovisualBackgroundPlaybackPolicy = .pauses
      let looper = AVPlayerLooper(player: player, templateItem: item)
      let layer = AVPlayerLayer(player: player)
      layer.videoGravity = .resizeAspectFill
      layer.backgroundColor = UIColor.clear.cgColor
      layer.isHidden = true
      layer.frame = bounds
      self.layer.addSublayer(layer)
      self.playerLayer = layer
      self.queuePlayer = player
      self.playerLooper = looper
      self.readyObservation = layer.observe(\.isReadyForDisplay, options: [.initial, .new]) { [weak self] observedLayer, _ in
        let isReady = observedLayer.isReadyForDisplay
        Task { @MainActor [weak self] in
          self?.playerLayer?.isHidden = !isReady
        }
      }
      self.itemStatusObservation = item.observe(\.status, options: [.new]) { [weak self] observedItem, _ in
        if observedItem.status == .failed {
          Task { @MainActor [weak self] in
            self?.tearDownPlayer()
          }
        }
      }
    }
    queuePlayer?.play()
  }
}

private actor MuseCookieMutationGate {
  private var isLocked = false
  private var waiters: [CheckedContinuation<Void, Never>] = []

  func acquire() async {
    if !isLocked {
      isLocked = true
      return
    }
    await withCheckedContinuation { continuation in waiters.append(continuation) }
  }

  func release() {
    if waiters.isEmpty {
      isLocked = false
    } else {
      waiters.removeFirst().resume()
    }
  }
}

private enum MuseAccountIdentityCheck {
  case matching
  case mismatched
  case rejected
  case inconclusive
}

private struct MuseGatewayTicket: Sendable {
  let vmId: String
  let vmName: String
  let gatewayUrl: String
  let authToken: String
  let notaryToken: String
  let expiresAt: Date
}

private final class MuseVoiceUtterance: AVSpeechUtterance {
  let utteranceId: String

  init(utteranceId: String, text: String) {
    self.utteranceId = utteranceId
    super.init(string: text)
  }

  required init?(coder: NSCoder) {
    self.utteranceId = ""
    super.init(coder: coder)
  }
}

@MainActor
private final class MuseVoiceSpeaker: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
  static let shared = MuseVoiceSpeaker()
  private let synthesizer = AVSpeechSynthesizer()
  private var audioPlayer: AVAudioPlayer?
  private var activePlayerUtteranceId = ""
  var onEvent: (([String: Any]) -> Void)?

  private override init() {
    super.init()
    synthesizer.usesApplicationAudioSession = true
    synthesizer.delegate = self
  }

  private static func hasExternalOutputRoute(_ session: AVAudioSession) -> Bool {
    let externalTypes: Set<AVAudioSession.Port> = [
      .bluetoothA2DP,
      .bluetoothHFP,
      .bluetoothLE,
      .headphones,
      .airPlay,
      .carAudio,
      .usbAudio,
    ]
    return session.currentRoute.outputs.contains { externalTypes.contains($0.portType) }
  }

  private func stopAudioPlayerIfNeeded() {
    if let player = audioPlayer {
      player.stop()
      audioPlayer = nil
    }
    if !activePlayerUtteranceId.isEmpty {
      let stoppedId = activePlayerUtteranceId
      activePlayerUtteranceId = ""
      onEvent?(["utteranceId": stoppedId, "status": "stopped"])
    }
  }

  func prepareAudioSession(mode: String, loudspeaker: Bool) {
    let session = AVAudioSession.sharedInstance()
    if mode == "idle" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      return
    }
    if mode == "record" {
      synthesizer.stopSpeaking(at: .immediate)
      stopAudioPlayerIfNeeded()
      try? session.overrideOutputAudioPort(.none)
      try? session.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      )
      try? session.setActive(true)
      return
    }
    try? session.setCategory(
      .playAndRecord,
      mode: .spokenAudio,
      options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP, .mixWithOthers]
    )
    try? session.setActive(true)
    if loudspeaker && !Self.hasExternalOutputRoute(session) {
      try? session.overrideOutputAudioPort(.speaker)
    } else {
      try? session.overrideOutputAudioPort(.none)
    }
  }

  private static func qualityRank(_ voice: AVSpeechSynthesisVoice) -> Int {
    if #available(iOS 16.0, *), voice.quality == .premium {
      return 3
    }
    if voice.quality == .enhanced {
      return 2
    }
    return 1
  }

  private static func pickBestVoice(for language: String) -> AVSpeechSynthesisVoice? {
    let cleanLang = language.trimmingCharacters(in: .whitespacesAndNewlines)
    let lowerLang = cleanLang.lowercased()
    let prefix = String(lowerLang.split(separator: "-").first ?? Substring(lowerLang))
    let candidates = AVSpeechSynthesisVoice.speechVoices().filter { voice in
      let vLower = voice.language.lowercased()
      return vLower == lowerLang || (!prefix.isEmpty && (vLower.hasPrefix("\(prefix)-") || vLower == prefix))
    }
    if let best = candidates.max(by: { lhs, rhs in
      let lRank = qualityRank(lhs)
      let rRank = qualityRank(rhs)
      if lRank != rRank { return lRank < rRank }
      let lExact = lhs.language.lowercased() == lowerLang ? 1 : 0
      let rExact = rhs.language.lowercased() == lowerLang ? 1 : 0
      return lExact < rExact
    }) {
      return best
    }
    return AVSpeechSynthesisVoice(language: cleanLang.isEmpty ? "zh-CN" : cleanLang)
      ?? AVSpeechSynthesisVoice(language: "zh-CN")
      ?? AVSpeechSynthesisVoice(language: "en-US")
  }

  func speak(utteranceId: String, text: String, language: String, rate: Double, pitch: Double, loudspeaker: Bool) {
    let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanText.isEmpty else {
      onEvent?(["utteranceId": utteranceId, "status": "done"])
      return
    }
    prepareAudioSession(mode: "playback", loudspeaker: loudspeaker)
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    synthesizer.usesApplicationAudioSession = true
    synthesizer.delegate = self
    let utterance = MuseVoiceUtterance(utteranceId: utteranceId, text: cleanText)
    utterance.voice = Self.pickBestVoice(for: language)
    utterance.volume = 1.0
    utterance.rate = Float(min(max(rate, 0.5), 1.5)) * AVSpeechUtteranceDefaultSpeechRate
    utterance.pitchMultiplier = Float(min(max(pitch, 0.5), 2.0))
    utterance.preUtteranceDelay = 0
    utterance.postUtteranceDelay = 0.05
    synthesizer.speak(utterance)
  }

  func playAudioData(utteranceId: String, data: Data, loudspeaker: Bool) -> Bool {
    guard !data.isEmpty else { return false }
    prepareAudioSession(mode: "playback", loudspeaker: loudspeaker)
    stop()
    let player = (try? AVAudioPlayer(data: data, fileTypeHint: AVFileType.mp3.rawValue))
      ?? (try? AVAudioPlayer(data: data))
    guard let player else { return false }
    player.delegate = self
    player.volume = 1.0
    player.prepareToPlay()
    guard player.play() else { return false }
    self.audioPlayer = player
    self.activePlayerUtteranceId = utteranceId
    onEvent?(["utteranceId": utteranceId, "status": "started"])
    return true
  }

  func stop() {
    if synthesizer.isSpeaking {
      synthesizer.stopSpeaking(at: .immediate)
    }
    stopAudioPlayerIfNeeded()
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor [weak self] in
      guard let self, self.audioPlayer === player else { return }
      let id = self.activePlayerUtteranceId
      self.audioPlayer = nil
      self.activePlayerUtteranceId = ""
      guard !id.isEmpty else { return }
      self.onEvent?(["utteranceId": id, "status": flag ? "done" : "error"])
    }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    Task { @MainActor [weak self] in
      guard let self, self.audioPlayer === player else { return }
      let id = self.activePlayerUtteranceId
      self.audioPlayer = nil
      self.activePlayerUtteranceId = ""
      guard !id.isEmpty else { return }
      self.onEvent?(["utteranceId": id, "status": "error"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "started"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "done"])
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    let id = (utterance as? MuseVoiceUtterance)?.utteranceId ?? ""
    guard !id.isEmpty else { return }
    Task { @MainActor [weak self] in
      self?.onEvent?(["utteranceId": id, "status": "stopped"])
    }
  }
}

private final class WeakMuseOfficialVoiceScriptHandler: NSObject, WKScriptMessageHandler {
  weak var target: MuseOfficialVoiceEngine?

  init(_ target: MuseOfficialVoiceEngine) {
    self.target = target
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let dict = message.body as? [String: Any],
          let data = try? JSONSerialization.data(withJSONObject: dict) else {
      return
    }
    Task { @MainActor [weak target = self.target] in
      target?.handleScriptMessageData(data)
    }
  }
}

@MainActor
private final class MuseOfficialVoiceEngine: NSObject, WKNavigationDelegate, WKUIDelegate {
  static let shared = MuseOfficialVoiceEngine()

  private var webView: WKWebView?
  private var activeAccountId = ""
  private var onEvent: (([String: Any]) -> Void)?
  private var connectTimer: Task<Void, Never>?
  private var isConnected = false
  private var isMuted = false
  private var loudspeaker = true
  private var startSeq = 0
  private var lastStage = "loading_page"
  private var routeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var mediaResetObserver: NSObjectProtocol?
  private struct VoiceStartParams {
    let accountId: String
    let sessionId: String?
    let storeId: String
    let cookies: [HTTPCookie]
    let onEvent: ([String: Any]) -> Void
  }
  private var lastStartParams: VoiceStartParams?
  private var terminationRecoveries = 0

  private static func hasExternalOutputRoute(_ session: AVAudioSession) -> Bool {
    let externalTypes: Set<AVAudioSession.Port> = [
      .bluetoothA2DP,
      .bluetoothHFP,
      .bluetoothLE,
      .headphones,
      .airPlay,
      .carAudio,
      .usbAudio,
    ]
    return session.currentRoute.outputs.contains { externalTypes.contains($0.portType) }
  }

  private static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    return active?.windows.first(where: \.isKeyWindow) ?? active?.windows.first
  }

  private static func requestMicrophonePermission() async -> Bool {
    await withCheckedContinuation { continuation in
      let finish: @Sendable (Bool) -> Void = { granted in
        continuation.resume(returning: granted)
      }
      if #available(iOS 17.0, *) {
        AVAudioApplication.requestRecordPermission(completionHandler: finish)
      } else {
        AVAudioSession.sharedInstance().requestRecordPermission(finish)
      }
    }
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

    post({ type: 'state', state: 'connecting', stage: 'loading_page' });

    var localAudioTracks = [];
    var peerConnections = [];
    var remoteAudioEls = [];
    var desiredMuted = false;
    var desiredSpeaker = true;
    var clickStageDone = { call: false, talk: false };
    var lastUserText = '';
    var lastBotText = '';
    var lastPhase = '';
    var currentStage = 'loading_page';
    var callObserver = null;
    var disconnectGraceTimer = null;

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
        if (remoteAudioEls.indexOf(el) === -1) remoteAudioEls.push(el);
      } catch (_) {}
    }

    function applyMuteToTracks() {
      for (var i = 0; i < localAudioTracks.length; i++) {
        try { localAudioTracks[i].enabled = !desiredMuted; } catch (_) {}
      }
    }

    function applySpeakerToAudio() {
      for (var i = 0; i < remoteAudioEls.length; i++) syncSpeakerOnEl(remoteAudioEls[i]);
      try {
        var els = document.querySelectorAll('audio');
        for (var j = 0; j < els.length; j++) syncSpeakerOnEl(els[j]);
      } catch (_) {}
    }

    try {
      var origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        if (this && this.tagName === 'AUDIO') syncSpeakerOnEl(this);
        return origPlay.apply(this, arguments);
      };
    } catch (_) {}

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
    self.loudspeaker = true
    self.lastStage = "loading_page"

    emit(["type": "state", "state": "connecting", "stage": "loading_page"])
    let granted = await Self.requestMicrophonePermission()
    guard seq == startSeq else { return }
    guard granted else {
      emit(["type": "error", "code": "permission", "message": "Microphone permission denied"])
      stopInternal(deactivateAudio: true)
      return
    }

    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
    try? session.setActive(true)
    if loudspeaker && !Self.hasExternalOutputRoute(session) {
      try? session.overrideOutputAudioPort(.speaker)
    }
    if routeObserver == nil {
      routeObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, self.webView != nil else { return }
          let activeSession = AVAudioSession.sharedInstance()
          if self.loudspeaker && !Self.hasExternalOutputRoute(activeSession) {
            try? activeSession.overrideOutputAudioPort(.speaker)
          }
        }
      }
    }
    if interruptionObserver == nil {
      interruptionObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.interruptionNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        let rawType = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue
        let rawOpts = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
        Task { @MainActor [weak self] in
          guard let self, self.webView != nil else { return }
          guard rawType == AVAudioSession.InterruptionType.ended.rawValue else { return }
          let _ = rawOpts
          let activeSession = AVAudioSession.sharedInstance()
          try? activeSession.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
          try? activeSession.setActive(true)
          if self.loudspeaker && !Self.hasExternalOutputRoute(activeSession) {
            try? activeSession.overrideOutputAudioPort(.speaker)
          } else {
            try? activeSession.overrideOutputAudioPort(.none)
          }
          self.setMuted(self.isMuted)
        }
      }
    }
    if mediaResetObserver == nil {
      mediaResetObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.mediaServicesWereResetNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, self.webView != nil else { return }
          let activeSession = AVAudioSession.sharedInstance()
          try? activeSession.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
          try? activeSession.setActive(true)
          if self.loudspeaker && !Self.hasExternalOutputRoute(activeSession) {
            try? activeSession.overrideOutputAudioPort(.speaker)
          } else {
            try? activeSession.overrideOutputAudioPort(.none)
          }
        }
      }
    }

    let configuration = WKWebViewConfiguration()
    if #available(iOS 17.0, *), let uuid = UUID(uuidString: storeId) {
      let dataStore = MuseWebsiteDataStoreRegistry.store(for: uuid)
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
    configuration.userContentController.add(WeakMuseOfficialVoiceScriptHandler(self), name: "hermesMuseVoice")
    configuration.userContentController.addUserScript(
      WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )

    let window = Self.keyWindow()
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
    self.loudspeaker = enabled
    let session = AVAudioSession.sharedInstance()
    if enabled && !Self.hasExternalOutputRoute(session) {
      try? session.overrideOutputAudioPort(.speaker)
    } else {
      try? session.overrideOutputAudioPort(.none)
    }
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
    if let observer = routeObserver {
      NotificationCenter.default.removeObserver(observer)
      routeObserver = nil
    }
    if let observer = interruptionObserver {
      NotificationCenter.default.removeObserver(observer)
      interruptionObserver = nil
    }
    if let observer = mediaResetObserver {
      NotificationCenter.default.removeObserver(observer)
      mediaResetObserver = nil
    }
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
      let session = AVAudioSession.sharedInstance()
      try? session.overrideOutputAudioPort(.none)
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  private func emit(_ payload: [String: Any]) {
    onEvent?(payload)
  }

  fileprivate func handleScriptMessageData(_ data: Data) {
    guard let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    let type = (dict["type"] as? String) ?? ""
    if type == "state" {
      if let stage = dict["stage"] as? String, !stage.isEmpty {
        lastStage = stage
      }
      let state = (dict["state"] as? String) ?? ""
      if state == "connected" || state == "ready" {
        let wasConnected = isConnected
        isConnected = true
        connectTimer?.cancel()
        connectTimer = nil
        setMuted(isMuted)
        setSpeaker(loudspeaker)
        if !wasConnected {
          AudioServicesPlaySystemSound(1113)
        }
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

public final class HermesMuseModule: Module {
  private struct KnownMuseVm {
    let vmId: String
    let vmName: String
    let gatewayUrl: String
    let vmType: String
    let cvmDisabled: Bool
  }
  private let cookieMutationGate = MuseCookieMutationGate()
  private let ticketLock = NSLock()
  private var gatewayTickets: [String: MuseGatewayTicket] = [:]
  private var knownVms: [String: KnownMuseVm] = [:]
  private var activeVoiceCache: [String: (voiceId: String, fetchedAt: Date)] = [:]
  private var cachedQuotaActionId: String?
  private let gatewayPool = MuseGatewayPool()
  private let subscriptionRegistry = MuseSubscriptionRegistry()
  private var activeAccountId: String?
  private var activeLoginStoreId: String?
  private var foregroundObserver: NSObjectProtocol?
  private var pathMonitor: NWPathMonitor?
  private let pathMonitorQueue = DispatchQueue(label: "hermes.muse.network.path")
  private var lastNetworkSignature: String?
  private var networkProbeWorkItem: DispatchWorkItem?
  deinit {
    if let observer = foregroundObserver {
      NotificationCenter.default.removeObserver(observer)
      foregroundObserver = nil
    }
    networkProbeWorkItem?.cancel()
    networkProbeWorkItem = nil
    pathMonitor?.cancel()
    pathMonitor = nil
  }
  private static func networkSignature(for path: NWPath) -> String {
    var iface: [String] = []
    if path.usesInterfaceType(.wifi) { iface.append("wifi") }
    if path.usesInterfaceType(.cellular) { iface.append("cell") }
    if path.usesInterfaceType(.wiredEthernet) { iface.append("eth") }
    if path.usesInterfaceType(.other) { iface.append("other") }
    return "\(path.status):\(iface.joined(separator: "+")):exp=\(path.isExpensive):con=\(path.isConstrained)"
  }
  private func startNetworkPathMonitor() {
    guard pathMonitor == nil else { return }
    let monitor = NWPathMonitor()
    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let sig = Self.networkSignature(for: path)
      let prev = self.lastNetworkSignature
      self.lastNetworkSignature = sig
      guard prev != nil, sig != prev, path.status == .satisfied else { return }
      self.networkProbeWorkItem?.cancel()
      let item = DispatchWorkItem { [weak self] in
        guard let self else { return }
        Task { await self.gatewayPool.probeAllOnForeground() }
      }
      self.networkProbeWorkItem = item
      self.pathMonitorQueue.asyncAfter(deadline: .now() + 0.35, execute: item)
    }
    monitor.start(queue: pathMonitorQueue)
    pathMonitor = monitor
  }
  private func stopNetworkPathMonitor() {
    networkProbeWorkItem?.cancel()
    networkProbeWorkItem = nil
    pathMonitor?.cancel()
    pathMonitor = nil
    lastNetworkSignature = nil
  }
  private static func isIdempotentMusePath(method: String, path: String) -> Bool {
    if method.uppercased() == "GET" { return true }
    let cleanPath = URLComponents(string: path)?.path ?? path
    return cleanPath.hasPrefix("/api/session")
      || cleanPath.hasPrefix("/api/hatch/token")
      || cleanPath.hasPrefix("/api/hatch/vm/wake")
      || cleanPath.hasPrefix("/api/auth/check")
  }
  private static func isTransientHttpError(_ error: Error) -> Bool {
    let ns = error as NSError
    guard ns.domain == NSURLErrorDomain else { return false }
    switch ns.code {
    case NSURLErrorTimedOut,
         NSURLErrorNetworkConnectionLost,
         NSURLErrorCannotConnectToHost,
         NSURLErrorSecureConnectionFailed,
         NSURLErrorCannotFindHost,
         NSURLErrorDNSLookupFailed:
      return true
    default:
      return false
    }
  }
  private static func makeEphemeralSession(maxConnectionsPerHost: Int? = nil) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 30
    configuration.multipathServiceType = .handover
    if let maxConnectionsPerHost {
      configuration.httpMaximumConnectionsPerHost = maxConnectionsPerHost
    }
    if #available(iOS 17.0, *) {
      configuration.proxyConfigurations = MuseProxySettings.configurations()
    }
    return URLSession(configuration: configuration)
  }

  private static func hasValidSessionCookie(_ cookies: [HTTPCookie]) -> Bool {
    let now = Date()
    return cookies.contains { cookie in
      cookie.name == "hatch_sess"
        && !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        && (cookie.expiresDate.map { $0 > now } ?? true)
    }
  }

  private static func isGatewayHandshakeRejection(_ error: Error) -> Bool {
    ((error as NSError).userInfo["museHandshakeRejected"] as? Bool) == true
  }

  private lazy var accountSession: URLSession = Self.makeEphemeralSession()
  private lazy var quotaSession: URLSession = Self.makeEphemeralSession(maxConnectionsPerHost: 4)

  private func rebuildNetworkSessions() {
    ticketLock.lock()
    gatewayTickets.removeAll()
    ticketLock.unlock()
    Task { await self.gatewayPool.resetAll() }
    let oldSession = accountSession
    let oldQuotaSession = quotaSession
    accountSession = Self.makeEphemeralSession()
    quotaSession = Self.makeEphemeralSession(maxConnectionsPerHost: 4)
    oldSession.finishTasksAndInvalidate()
    oldQuotaSession.finishTasksAndInvalidate()
  }

  public func definition() -> ModuleDefinition {
    Name("HermesMuse")
    Events("onMuseGatewayEvent", "onMuseVoiceSpeech", "onMuseOfficialVoiceEvent")

    OnCreate {
      if self.foregroundObserver == nil {
        self.foregroundObserver = NotificationCenter.default.addObserver(
          forName: UIApplication.willEnterForegroundNotification,
          object: nil,
          queue: nil
        ) { [weak self] _ in
          guard let self else { return }
          Task { await self.gatewayPool.probeAllOnForeground() }
        }
      }
      self.startNetworkPathMonitor()
    }

    OnDestroy {
      if let observer = self.foregroundObserver {
        NotificationCenter.default.removeObserver(observer)
        self.foregroundObserver = nil
      }
      self.stopNetworkPathMonitor()
      self.stopAllSubscriptions()
      Task { await self.gatewayPool.resetAll() }
    }

    View(MuseAccountWebView.self) {
      ViewName("AccountWebView")
      Events("onNavigation", "onOpenWindow", "onProgress", "onError", "onLoadEnd", "onBrowserState")
      Prop("storeId") { (view, value: String) in view.storeId = value }
      Prop("sourceUrl") { (view, value: String) in view.sourceUrl = value }
      Prop("allowedHosts") { (view, value: [String]) in view.allowedHosts = value }
      Prop("backSignal") { (view, value: Int) in view.backSignal = value }
      Prop("forwardSignal") { (view, value: Int) in view.forwardSignal = value }
      Prop("reloadSignal") { (view, value: Int) in view.reloadSignal = value }
      Prop("closePopupSignal") { (view, value: Int) in view.closePopupSignal = value }
      Prop("voiceMode") { (view, value: Bool) in view.voiceMode = value }
      Prop("autoClickVoice") { (view, value: Bool) in view.autoClickVoice = value }
      Prop("browserMode") { (view, value: Bool) in view.browserMode = value }
      Prop("browserTaskId") { (view, value: String) in view.browserTaskId = value }
      Prop("focusViewport") { (view, value: Bool) in view.focusViewport = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    View(MuseAvatarVideoView.self) {
      ViewName("MuseAvatarView")
      Prop("videoUri") { (view, value: String) in view.videoUri = value }
      Prop("posterUri") { (view, value: String) in view.posterUri = value }
      Prop("playing") { (view, value: Bool) in view.playing = value }
      Prop("cornerRadius") { (view, value: Double) in view.cornerRadius = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    View(MuseCloudBrowserView.self) {
      ViewName("MuseCloudBrowserView")
      Events("onBrowserState")
      Prop("accountId") { (view, value: String) in view.accountId = value }
      Prop("taskId") { (view, value: String) in view.taskId = value }
      Prop("viewOnly") { (view, value: Bool) in view.viewOnly = value }
      Prop("reloadSignal") { (view, value: Int) in view.reloadSignal = value }
      OnViewDidUpdateProps { view in
        if view.streamOpener == nil {
          view.streamOpener = { [weak self] accountId, taskId, onChunk, onClosed in
            guard let self else { throw MuseError(message: "Muse module released") }
            return try await self.openBrowserVncStream(accountId: accountId, taskId: taskId, onChunk: onChunk, onClosed: onClosed)
          }
        }
        view.update()
      }
    }

    AsyncFunction("resolveAccountAvatar") { (accountId: String) async throws -> [String: Any] in
      return try await self.resolveAccountAvatar(accountId: accountId)
    }

    AsyncFunction("prepareAccountStore") { (accountId: String) async throws -> String in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty else { throw self.error("Missing Muse account id", 400) }
      await self.cookieMutationGate.acquire()
      let stored = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanId))
      let storeId: String
      if let stored, UUID(uuidString: stored) != nil {
        storeId = stored
      } else {
        storeId = UUID().uuidString
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(cleanId))
      }
      let existing = await self.cookies(storeId: storeId)
      if !existing.contains(where: { $0.name == "hatch_sess" && !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
         let saved = self.loadCookieData(cleanId) {
        await self.restore(saved, storeId: storeId, clearExisting: false)
      }
      await self.cookieMutationGate.release()
      return storeId
    }

    AsyncFunction("selectLoginSession") { (storeId: String, accountId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      await self.cookieMutationGate.acquire()
      self.activeLoginStoreId = storeId
      self.activeAccountId = accountId.isEmpty ? nil : accountId
      if !accountId.isEmpty, let saved = self.loadCookieData(accountId), UserDefaults.standard.string(forKey: self.accountStoreKey(accountId)) != storeId {
        let existing = await self.cookies(storeId: storeId)
        let identity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
        if existing.isEmpty || identity == .rejected {
          await self.restore(saved, storeId: storeId, clearExisting: true)
          let restoredIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
          guard restoredIdentity == .matching else {
            self.activeLoginStoreId = nil
            self.activeAccountId = nil
            await self.cookieMutationGate.release()
            throw self.error("Unable to verify the saved Muse session. Please retry or sign in again.", restoredIdentity == .mismatched ? 409 : 503)
          }
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.save(accountId, await self.cookies(storeId: storeId), staged: false)
        } else if identity == .matching {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.save(accountId, existing, staged: false)
        } else if identity == .mismatched {
          self.activeLoginStoreId = nil
          self.activeAccountId = nil
          await self.cookieMutationGate.release()
          throw self.error("This Muse login store belongs to a different account.", 409)
        } else {
          self.activeLoginStoreId = nil
          self.activeAccountId = nil
          await self.cookieMutationGate.release()
          throw self.error("Unable to verify this Muse login store. Existing cookies were preserved; retry when the service is available.", 503)
        }
      } else if !accountId.isEmpty {
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("request") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.http(accountId: accountId, path: path, method: method, body: body)
    }

    AsyncFunction("currentRequest") { (path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.currentHttp(path: path, method: method, body: body)
    }

    AsyncFunction("hasLoginSession") { (storeId: String) async -> Bool in
      guard UUID(uuidString: storeId) != nil else { return false }
      return !(await self.cookies(storeId: storeId)).isEmpty
    }

    AsyncFunction("hasAuthCookie") { (storeId: String) async -> Bool in
      guard UUID(uuidString: storeId) != nil else { return false }
      let values = await self.cookies(storeId: storeId)
      return values.contains { $0.name == "hatch_sess" && !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    AsyncFunction("importSessionCookies") { (storeId: String, entries: [[String: Any]]) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      let defaultExpiry = Date().addingTimeInterval(60 * 60 * 24 * 30)
      var cookiesToSet: [HTTPCookie] = []
      for row in entries {
        guard let name = (row["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
              let value = (row["value"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { continue }
        let rawDomain = (row["domain"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ".muse.ai"
        let cleanDomain = rawDomain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard cleanDomain == "muse.ai" || cleanDomain.hasSuffix(".muse.ai") else { continue }
        let domain = rawDomain.isEmpty ? ".muse.ai" : rawDomain
        let path = (row["path"] as? String)?.isEmpty == false ? (row["path"] as? String ?? "/") : "/"
        let expiry = (row["expires"] as? Double).flatMap { $0 > Date().timeIntervalSince1970 ? Date(timeIntervalSince1970: $0) : nil } ?? defaultExpiry
        let props: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: path, .name: name, .value: value, .secure: "TRUE", .expires: expiry]
        if let cookie = HTTPCookie(properties: props) {
          cookiesToSet.append(cookie)
        }
      }
      guard !cookiesToSet.isEmpty else { throw self.error("No valid Muse session cookie found.", 400) }
      await self.cookieMutationGate.acquire()
      self.activeLoginStoreId = storeId
      for cookie in cookiesToSet {
        await self.setCookie(cookie, storeId: storeId)
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("setProxyConfig") { (config: [String: Any]) async -> Void in
      MuseProxySettings.save(config)
      await MainActor.run {
        MuseWebsiteDataStoreRegistry.applyProxyToCachedStores()
      }
      self.rebuildNetworkSessions()
    }

    AsyncFunction("quotaAction") { (accountId: String) async throws -> [String: Any] in
      return try await self.quotaAction(accountId: accountId)
    }

    AsyncFunction("gatewayRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: nil, timeoutSeconds: 20)
    }

    AsyncFunction("gatewayServiceRequest") { (accountId: String, service: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: nil, timeoutSeconds: 20, service: service)
    }

    AsyncFunction("gatewayStream") { (accountId: String, path: String, method: String, body: String?, requestId: String) async throws -> [String: Any] in
      return try await self.streamGateway(accountId: accountId, path: path, method: method, body: body, requestId: requestId, timeoutSeconds: 30)
    }

    AsyncFunction("startChatSubscription") { (accountId: String, subscriptionId: String) async throws -> Void in
      guard !accountId.isEmpty, !subscriptionId.isEmpty else { throw self.error("Missing Muse subscription identity", 400) }
      let gw = await self.gatewayPool.gateway(for: accountId)
      let active = await gw.hasActiveSubscription(id: subscriptionId)
      if active { return }
      // Coalesce concurrent callers (e.g. history pre-warm + user send) on the same in-flight
      // subscription gate instead of cancelling the first task and raising Swift.CancellationError.
      if let existingGate = await self.subscriptionRegistry.existingGate(id: subscriptionId, accountId: accountId) {
        let pending = await existingGate.isPending()
        if pending {
          do {
            try await existingGate.wait(timeoutSeconds: 38, stageProvider: { await gw.currentConnectStage() })
            return
          } catch {
            _ = await self.subscriptionRegistry.remove(id: subscriptionId)
            await gw.disconnect(reason: "connect-timeout")
            throw error
          }
        }
      }

      let subscribeBody = "{\"capabilities\":[\"hotel_results\",\"chat_cancel\",\"delta_stream\",\"custom_reactions\",\"custom_reactions_facebook_thumbs_up_v1\"]}"
      let readyGate = MuseAsyncGate()
      let subState = MuseSubscriptionState()
      let generation = await self.subscriptionRegistry.nextGeneration(id: subscriptionId)

      var consecutiveHandshakeRejections = 0
      let task = Task { [weak self] in
        guard let self else { await readyGate.fail(MuseError(message: "Muse module released")); return }
        while !Task.isCancelled {
          do {
            try await self.runPersistentSubscription(
              accountId: accountId,
              subscriptionId: subscriptionId,
              body: subscribeBody,
              onSubscribed: {
                consecutiveHandshakeRejections = 0
                Task {
                  await subState.markSubscribed()
                  await readyGate.succeed()
                }
              }
            )
            await subState.resetRetries()
            if Task.isCancelled { break }
            try? await Task.sleep(nanoseconds: 400_000_000)
          } catch {
            if Task.isCancelled { break }
            let nsError = error as NSError
            let hadSubscribed = await subState.didSubscribe()
            let retry = await subState.incrementRetries()
            let handshakeRejected = Self.isGatewayHandshakeRejection(error)
            if handshakeRejected {
              consecutiveHandshakeRejections += 1
              self.clearGatewayTicket(for: accountId)
      self.clearKnownVm(for: accountId)
            } else {
              consecutiveHandshakeRejections = 0
            }
            let fatalAuthFailure = nsError.code == 412
              || ((nsError.code == 401 || nsError.code == 403) && (!handshakeRejected || consecutiveHandshakeRejections >= 2))
            if fatalAuthFailure {
              if !hadSubscribed {
                await readyGate.fail(error)
              }
              let payload = try? JSONSerialization.data(withJSONObject: ["type": "subscription.error", "error": error.localizedDescription])
              let line = payload.flatMap { String(data: $0, encoding: .utf8) } ?? "{\"type\":\"subscription.error\"}"
              self.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": subscriptionId, "line": line])
              break
            }
            let isPlannedReset = handshakeRejected
              || (error is CancellationError)
              || error.localizedDescription.contains("(retry)")
              || error.localizedDescription.contains("(force-refresh)")
              || error.localizedDescription.contains("(idle-stale)")
              || error.localizedDescription.contains("连接已重置")
              || error.localizedDescription.contains("连接请求已取消")
            if !hadSubscribed && (!handshakeRejected || consecutiveHandshakeRejections >= 2) && (!isPlannedReset || retry >= 2) {
              let cleanError: Error = (error is CancellationError)
                ? MuseError(message: "Muse 实时通道连接被中断，请重试。")
                : error
              await readyGate.fail(cleanError)
            }
            if !isPlannedReset {
              let payload = try? JSONSerialization.data(withJSONObject: ["type": "subscription.error", "error": error.localizedDescription])
              let line = payload.flatMap { String(data: $0, encoding: .utf8) } ?? "{\"type\":\"subscription.error\"}"
              self.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": subscriptionId, "line": line])
            }
            let delayNs: UInt64 = (retry == 1 && (hadSubscribed || isPlannedReset))
              ? 300_000_000
              : UInt64(min(20, max(1, 1 << min(retry, 4)))) * 1_000_000_000
            try? await Task.sleep(nanoseconds: delayNs)
          }
        }
        await readyGate.fail(MuseError(message: "Muse 实时通道已重新初始化，请重试。"))
        await self.subscriptionRegistry.clearIfGeneration(id: subscriptionId, generation: generation)
      }
      await self.subscriptionRegistry.register(id: subscriptionId, accountId: accountId, generation: generation, task: task, readyGate: readyGate)
      // Wait until the persistent Noise socket is connected and /chat/subscribe is acknowledged
      // so the immediate /chat/stream request never races ahead of the event listener.
      do {
        try await readyGate.wait(timeoutSeconds: 38, stageProvider: { await gw.currentConnectStage() })
      } catch {
        task.cancel()
        await readyGate.fail(error)
        await self.subscriptionRegistry.clearIfGeneration(id: subscriptionId, generation: generation)
        await gw.disconnect(reason: "connect-timeout")
        throw error
      }
    }

    AsyncFunction("stopChatSubscription") { (subscriptionId: String) async -> Void in
      let accountId = await self.subscriptionRegistry.remove(id: subscriptionId)
      if let accountId {
        let gw = await self.gatewayPool.gateway(for: accountId)
        await gw.cancelSubscription(id: subscriptionId)
      }
    }

    AsyncFunction("prepareVoiceAudio") { (mode: String, loudspeaker: Bool) async -> Void in
      await MainActor.run {
        MuseVoiceSpeaker.shared.prepareAudioSession(mode: mode, loudspeaker: loudspeaker)
      }
    }

    AsyncFunction("speakVoice") { (utteranceId: String, text: String, language: String, rate: Double, pitch: Double, loudspeaker: Bool) async -> Void in
      await MainActor.run {
        let speaker = MuseVoiceSpeaker.shared
        speaker.onEvent = { [weak self] payload in
          self?.sendEvent("onMuseVoiceSpeech", payload)
        }
        speaker.speak(
          utteranceId: utteranceId,
          text: text,
          language: language,
          rate: rate,
          pitch: pitch,
          loudspeaker: loudspeaker
        )
      }
    }

    AsyncFunction("stopVoice") { () async -> Void in
      await MainActor.run {
        MuseVoiceSpeaker.shared.stop()
      }
    }

    AsyncFunction("speakMuseCloudVoice") { (accountId: String, utteranceId: String, text: String, voiceId: String?, loudspeaker: Bool) async -> Bool in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty, !cleanText.isEmpty else { return false }

      var resolvedVoiceId = (voiceId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if resolvedVoiceId.isEmpty {
        self.ticketLock.lock()
        let cached = self.activeVoiceCache[cleanId]
        self.ticketLock.unlock()
        if let cached, Date().timeIntervalSince(cached.fetchedAt) < 30 {
          resolvedVoiceId = cached.voiceId
        } else if let voiceRes = try? await self.gateway(
          accountId: cleanId,
          path: "/api/voice/active-voice",
          method: "GET",
          body: nil,
          requestId: nil,
          timeoutSeconds: 8
        ), let bodyStr = voiceRes["body"] as? String,
           let jsonData = bodyStr.data(using: .utf8),
           let root = (try? JSONSerialization.jsonObject(with: jsonData)) as? [String: Any] {
          let nested = (root["result"] as? [String: Any])
            ?? (root["payload"] as? [String: Any])
            ?? (root["data"] as? [String: Any])
            ?? root
          let parsedId = String(describing: nested["voice_id"] ?? nested["voiceId"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
          if !parsedId.isEmpty {
            resolvedVoiceId = parsedId
            self.ticketLock.lock()
            self.activeVoiceCache[cleanId] = (voiceId: parsedId, fetchedAt: Date())
            self.ticketLock.unlock()
          }
        }
      }

      var payload: [String: Any] = [
        "text": cleanText,
        "format": "mp3",
        "stream": true,
      ]
      if !resolvedVoiceId.isEmpty {
        payload["voice_id"] = resolvedVoiceId
      }
      guard let bodyData = try? JSONSerialization.data(withJSONObject: payload),
            let bodyStr = String(data: bodyData, encoding: .utf8) else {
        return false
      }
      guard let res = try? await self.gatewayRaw(
        accountId: cleanId,
        path: "/api/voice/speak",
        method: "POST",
        body: bodyStr,
        timeoutSeconds: 22,
        maxBodyBytes: 6 * 1024 * 1024
      ), res.status >= 200 && res.status < 300, res.data.count > 256 else {
        return false
      }

      return await MainActor.run {
        let speaker = MuseVoiceSpeaker.shared
        speaker.onEvent = { [weak self] eventPayload in
          self?.sendEvent("onMuseVoiceSpeech", eventPayload)
        }
        return speaker.playAudioData(utteranceId: utteranceId, data: res.data, loudspeaker: loudspeaker)
      }
    }

    AsyncFunction("startOfficialVoiceCall") { (accountId: String, sessionId: String?) async throws -> Void in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty else { throw self.error("Missing Muse account id", 400) }
      var storeId = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanId)) ?? ""
      if UUID(uuidString: storeId) == nil {
        storeId = UUID().uuidString.lowercased()
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(cleanId))
      }
      var storedCookies: [HTTPCookie] = []
      if let raw = self.loadCookieData(cleanId),
         let data = raw.data(using: .utf8),
         let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
        for row in rows {
          guard let name = row["name"] as? String,
                let value = row["value"] as? String,
                let domain = row["domain"] as? String else { continue }
          var properties: [HTTPCookiePropertyKey: Any] = [
            .domain: domain,
            .path: (row["path"] as? String) ?? "/",
            .name: name,
            .value: value,
          ]
          if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
          if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
          if let cookie = HTTPCookie(properties: properties) {
            storedCookies.append(cookie)
          }
        }
      }
      await MainActor.run {
        Task { @MainActor in
          await MuseOfficialVoiceEngine.shared.start(accountId: cleanId, sessionId: sessionId, storeId: storeId, cookies: storedCookies) { [weak self] payload in
            self?.sendEvent("onMuseOfficialVoiceEvent", payload)
          }
        }
      }
    }

    AsyncFunction("gatewayBinaryBase64") { (accountId: String, path: String, method: String?, body: String?, service: String?) async throws -> [String: Any] in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      let res = try await self.gatewayRaw(
        accountId: cleanId,
        path: path,
        method: method ?? "GET",
        body: body,
        timeoutSeconds: 20,
        maxBodyBytes: 15 * 1024 * 1024
      )
      return [
        "status": res.status,
        "dataBase64": res.data.base64EncodedString(),
        "mimeType": Self.inferImageMimeType(from: res.data),
      ]
    }

    AsyncFunction("sendCloudBrowserText") { (taskId: String, text: String) async -> Bool in
      await MainActor.run {
        guard let view = MuseCloudBrowserRegistry.shared.view(for: taskId) else { return false }
        view.sendTextInput(text)
        return true
      }
    }

    AsyncFunction("sendCloudBrowserKey") { (taskId: String, keysym: Int) async -> Bool in
      await MainActor.run {
        guard let view = MuseCloudBrowserRegistry.shared.view(for: taskId), keysym > 0 else { return false }
        view.sendKeysym(UInt32(keysym))
        return true
      }
    }

    AsyncFunction("setOfficialVoiceMuted") { (muted: Bool) async -> Void in
      await MainActor.run {
        MuseOfficialVoiceEngine.shared.setMuted(muted)
      }
    }

    AsyncFunction("setOfficialVoiceSpeaker") { (enabled: Bool) async -> Void in
      await MainActor.run {
        MuseOfficialVoiceEngine.shared.setSpeaker(enabled)
      }
    }

    AsyncFunction("stopOfficialVoiceCall") { () async -> Void in
      await MainActor.run {
        MuseOfficialVoiceEngine.shared.stop()
      }
    }

    AsyncFunction("getMediaCacheBytes") { () -> Int in
      return Self.mediaCacheBytes()
    }

    AsyncFunction("clearMediaCache") { () -> Int in
      return Self.clearMediaCache()
    }

    AsyncFunction("captureAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      await self.cookieMutationGate.acquire()
      do {
        var cookies: [HTTPCookie] = []
        for attempt in 0..<6 {
          cookies = await self.cookies(storeId: storeId)
          if !cookies.isEmpty { break }
          if attempt < 5 { try? await Task.sleep(nanoseconds: 350_000_000) }
        }
        guard !cookies.isEmpty else { throw self.error("No Muse website session found. Sign in first.", 401) }
        try self.save(accountId, cookies, staged: true)
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("stagedRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.http(accountId: accountId, path: path, method: method, body: body, staged: true)
    }

    AsyncFunction("commitStagedAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      await self.cookieMutationGate.acquire()
      guard let staged = self.loadCookieData(accountId, staged: true) else {
        await self.cookieMutationGate.release()
        throw self.error("Staged Muse account session not found. Sign in again.", 404)
      }
      do {
        guard let stagedData = staged.data(using: .utf8) else { throw self.error("Invalid staged Muse session", 500) }
        let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
        try self.save(accountId, data: stagedData, staged: false)
        self.deleteStaged(accountId)
        self.clearGatewayTicket(for: accountId)
      self.clearKnownVm(for: accountId)
        await self.gatewayPool.reset(accountId: accountId)
        self.activeAccountId = accountId
        self.activeLoginStoreId = storeId
        for (existingKey, existingValue) in UserDefaults.standard.dictionaryRepresentation()
          where existingKey.hasPrefix("hermes.muse.account-store.") && existingKey != self.accountStoreKey(accountId) {
          if (existingValue as? String) == storeId {
            UserDefaults.standard.removeObject(forKey: existingKey)
          }
        }
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        let liveCookies = await self.cookies(storeId: storeId)
        let hasLiveSession = liveCookies.contains { $0.name == "hatch_sess" && !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if liveCookies.isEmpty || (previousStoreId != storeId && !hasLiveSession) {
          await self.restore(staged, storeId: storeId, clearExisting: true)
        }
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("discardStagedAccount") { (accountId: String) async -> Void in
      await self.cookieMutationGate.acquire()
      self.deleteStaged(accountId)
      await self.cookieMutationGate.release()
    }

    AsyncFunction("activateAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      guard let header = self.loadCookieData(accountId) else { throw self.error("Saved Muse account session not found. Sign in again.", 404) }
      await self.cookieMutationGate.acquire()
      self.activeLoginStoreId = storeId
      self.activeAccountId = accountId
      let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
      let existingCookies = await self.cookies(storeId: storeId)
      if !existingCookies.isEmpty {
        let currentIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
        if currentIdentity == .matching {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.save(accountId, existingCookies, staged: false)
          await self.cookieMutationGate.release()
          return
        }
        if currentIdentity != .rejected {
          self.activeLoginStoreId = nil
          self.activeAccountId = nil
          await self.cookieMutationGate.release()
          throw self.error(currentIdentity == .mismatched ? "This login store belongs to a different Muse account." : "Unable to verify the Muse account in this login store. Existing cookies were preserved; retry when the service is available.", currentIdentity == .mismatched ? 409 : 503)
        }
      }
      await self.restore(header, storeId: storeId, clearExisting: true)
      let identity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
      guard identity == .matching else {
        if let previousStoreId {
          UserDefaults.standard.set(previousStoreId, forKey: self.accountStoreKey(accountId))
        } else {
          UserDefaults.standard.removeObject(forKey: self.accountStoreKey(accountId))
        }
        self.activeLoginStoreId = nil
        self.activeAccountId = nil
        await self.cookieMutationGate.release()
        throw self.error(identity == .mismatched ? "The saved Muse session belongs to a different account." : "Unable to verify the restored Muse account session.", identity == .mismatched ? 409 : 503)
      }
      UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
      try? self.save(accountId, await self.cookies(storeId: storeId), staged: false)
      await self.cookieMutationGate.release()
    }

    AsyncFunction("clearLoginSession") { (storeId: String) async -> Void in
      await self.cookieMutationGate.acquire()
      if self.activeLoginStoreId == storeId {
        self.activeLoginStoreId = nil
        self.activeAccountId = nil
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("removeLoginStore") { (storeId: String) async -> Void in
      guard let identifier = UUID(uuidString: storeId) else { return }
      if #available(iOS 17.0, *) { await self.removeWebsiteDataStore(identifier) }
    }

    AsyncFunction("signOut") { (accountId: String, storeId: String?) async -> Void in
      await self.subscriptionRegistry.removeAll(forAccount: accountId)
      await self.cookieMutationGate.acquire()
      self.clearGatewayTicket(for: accountId)
      self.clearKnownVm(for: accountId)
      await self.gatewayPool.reset(accountId: accountId)
      self.delete(accountId)
      UserDefaults.standard.removeObject(forKey: self.accountStoreKey(accountId))
      if self.activeAccountId == accountId {
        self.activeAccountId = nil
        if self.activeLoginStoreId == storeId { self.activeLoginStoreId = nil }
      }
      if let storeId, UUID(uuidString: storeId) != nil {
        await self.clearCurrentCookies(storeId: storeId)
      }
      await self.cookieMutationGate.release()
    }
  }

  private func error(_ message: String, _ code: Int) -> NSError { NSError(domain: "HermesMuse", code: code, userInfo: [NSLocalizedDescriptionKey: message]) }
  private func stopAllSubscriptions() {
    Task { await self.subscriptionRegistry.removeAll() }
  }
  private static let museUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
  private func applyMuseRequestHeaders(_ request: inout URLRequest, cookieHeader: String, accept: String = "application/json", contentType: String? = "application/json", refererPath: String = "/") {
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    request.setValue(accept, forHTTPHeaderField: "Accept")
    request.setValue("en-US,en;q=0.9,zh-CN;q=0.8", forHTTPHeaderField: "Accept-Language")
    if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
    request.setValue("https://muse.ai", forHTTPHeaderField: "Origin")
    request.setValue("https://muse.ai\(refererPath)", forHTTPHeaderField: "Referer")
    request.setValue("\"Chromium\";v=\"136\", \"Google Chrome\";v=\"136\", \"Not.A/Brand\";v=\"99\"", forHTTPHeaderField: "Sec-Ch-Ua")
    request.setValue("?0", forHTTPHeaderField: "Sec-Ch-Ua-Mobile")
    request.setValue("\"macOS\"", forHTTPHeaderField: "Sec-Ch-Ua-Platform")
    request.setValue("same-origin", forHTTPHeaderField: "Sec-Fetch-Site")
    request.setValue("cors", forHTTPHeaderField: "Sec-Fetch-Mode")
    request.setValue("empty", forHTTPHeaderField: "Sec-Fetch-Dest")
    request.setValue(Self.museUserAgent, forHTTPHeaderField: "User-Agent")
    request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
  }
  private func http(accountId: String, path: String, method: String, body: String?, staged: Bool = false, timeoutInterval: TimeInterval = 20) async throws -> [String: Any] {
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse API path", 400) }
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    let cookieHeader: String
    let requestPath = URLComponents(string: path)?.path ?? "/"
    guard let saved = await accountCookieHeader(accountId: accountId, host: "muse.ai", path: requestPath, staged: staged), !saved.isEmpty else { throw error("Saved Muse account session not found. Sign in again.", 401) }
    cookieHeader = saved
    guard let url = URL(string: "https://muse.ai\(path)") else { throw error("Invalid Muse request URL", 400) }
    var request = URLRequest(url: url); request.httpMethod = method == "GET" ? "GET" : "POST"; request.timeoutInterval = timeoutInterval
    applyMuseRequestHeaders(&request, cookieHeader: cookieHeader, contentType: request.httpMethod == "GET" ? nil : "application/json")
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let maxAttempts = Self.isIdempotentMusePath(method: request.httpMethod ?? "GET", path: path) ? 2 : 1
    for attempt in 1...maxAttempts {
      do {
        let (data, response) = try await accountSession.data(for: request)
        if let response = response as? HTTPURLResponse { await persistResponseCookies(response, accountId: accountId, staged: staged) }
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        if attempt < maxAttempts && (statusCode == 502 || statusCode == 503 || statusCode == 504) {
          try? await Task.sleep(nanoseconds: 450_000_000)
          continue
        }
        return ["status": statusCode, "body": String(data: data, encoding: .utf8) ?? "{}"]
      } catch {
        if attempt < maxAttempts && Self.isTransientHttpError(error) {
          try? await Task.sleep(nanoseconds: 450_000_000)
          continue
        }
        throw error
      }
    }
    throw error("Muse request failed", 503)
  }
  private func currentHttp(path: String, method: String, body: String?) async throws -> [String: Any] {
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse API path", 400) }
    let requestPath = URLComponents(string: path)?.path ?? "/"
    guard let cookieHeader = Self.cookieHeader(await cookies(), host: "muse.ai", path: requestPath) else { throw error("No active Muse login session found. Sign in first.", 401) }
    guard let url = URL(string: "https://muse.ai\(path)") else { throw error("Invalid Muse request URL", 400) }
    var request = URLRequest(url: url); request.httpMethod = method == "GET" ? "GET" : "POST"; request.timeoutInterval = 30
    applyMuseRequestHeaders(&request, cookieHeader: cookieHeader)
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let (data, response) = try await accountSession.data(for: request)
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }
  private static func looksLikeSubscriptionPayload(_ text: String) -> Bool {
    return text.contains("\"subscription\"")
      || text.contains("\"percentUsed\"")
      || text.contains("\"percent_used\"")
      || text.contains("\"usageRowValueLabel\"")
      || text.contains("\"usage_row_value_label\"")
  }

  private func invokeQuotaAction(actionId: String, cookie: String, base: URL, timeout: TimeInterval = 10) async throws -> [String: Any]? {
    for actionPath in ["/settings", "/"] {
      guard let actionUrl = URL(string: actionPath, relativeTo: base) else { continue }
      var request = URLRequest(url: actionUrl); request.httpMethod = "POST"; request.timeoutInterval = timeout
      applyMuseRequestHeaders(&request, cookieHeader: cookie, accept: "text/x-component", contentType: "text/plain;charset=UTF-8", refererPath: actionPath)
      request.setValue(actionId, forHTTPHeaderField: "Next-Action")
      request.httpBody = try JSONSerialization.data(withJSONObject: [["includeAgreement": false]])
      let (data, response) = try await quotaSession.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      let body = String(decoding: data, as: UTF8.self)
      if status == 401 || status == 403 {
        return ["status": status, "body": body]
      }
      if status >= 200 && status < 300 && Self.looksLikeSubscriptionPayload(body) {
        return ["status": status, "body": body]
      }
    }
    return nil
  }

  private func tryRestQuotaEndpoints(cookie: String, base: URL) async -> [String: Any]? {
    for endpoint in ["/api/subscription", "/api/hatch/subscription", "/api/billing/subscription"] {
      guard let url = URL(string: endpoint, relativeTo: base) else { continue }
      var request = URLRequest(url: url); request.httpMethod = "GET"; request.timeoutInterval = 8
      applyMuseRequestHeaders(&request, cookieHeader: cookie, accept: "application/json", contentType: nil, refererPath: "/")
      guard let (data, response) = try? await quotaSession.data(for: request),
            let http = response as? HTTPURLResponse,
            http.statusCode >= 200 && http.statusCode < 300 else { continue }
      let body = String(decoding: data, as: UTF8.self)
      if Self.looksLikeSubscriptionPayload(body) || body.contains("\"tier\"") {
        return ["status": http.statusCode, "body": body]
      }
    }
    return nil
  }

  private func getCachedQuotaActionId() -> String? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    return cachedQuotaActionId
  }

  private func setCachedQuotaActionId(_ actionId: String) {
    ticketLock.lock()
    cachedQuotaActionId = actionId
    ticketLock.unlock()
  }

  private func quotaAction(accountId: String) async throws -> [String: Any] {
    let cookie: String
    guard let saved = await accountCookieHeader(accountId: accountId, host: "muse.ai", path: "/settings"), !saved.isEmpty else { throw error("Saved Muse account session not found. Sign in again.", 401) }
    cookie = saved
    guard let base = URL(string: "https://muse.ai") else { throw error("Muse service URL is invalid", 500) }
    // Fast path: try the cached or known Next-Action hash first (~0.4s) before scanning HTML/JS bundles.
    // Only accept responses that actually contain subscription data so a stale hash returning HTML/empty 200 triggers rediscovery.
    let knownId = getCachedQuotaActionId() ?? "409b972cbb33d3e372f4ca9d3c8332677217064f62"
    if let fast = try? await invokeQuotaAction(actionId: knownId, cookie: cookie, base: base, timeout: 10) {
      return fast
    }
    let scriptRegex = try NSRegularExpression(pattern: #"<script[^>]+src=[\"']([^\"']+\.js[^\"']*)[\"']"#, options: [.caseInsensitive])
    let actionPatterns = try [
      #"(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"'][\s\S]{0,200}?[\"']fetchSubscriptionAction[\"']"#,
      #"[\"']fetchSubscriptionAction[\"'][\s\S]{0,200}?(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"']"#,
      #"fetchSubscriptionAction[\s\S]{0,140}?([a-f0-9]{40,44})|([a-f0-9]{40,44})[\s\S]{0,140}?fetchSubscriptionAction"#
    ].map { try NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }
    var sourceUrls: [URL] = []
    var seenSources = Set<String>()
    var directActionId: String?
    for pagePath in ["/settings", "/chat", "/"] {
      guard let pageUrl = URL(string: pagePath, relativeTo: base) else { continue }
      var pageRequest = URLRequest(url: pageUrl); pageRequest.setValue(cookie, forHTTPHeaderField: "Cookie")
      if #available(iOS 14.5, *) { pageRequest.assumesHTTP3Capable = false }
      pageRequest.setValue("text/html", forHTTPHeaderField: "Accept"); pageRequest.timeoutInterval = 12
      guard let (page, response) = try? await quotaSession.data(for: pageRequest), (response as? HTTPURLResponse)?.statusCode == 200 else { continue }
      let html = String(decoding: page, as: UTF8.self); let range = NSRange(html.startIndex..., in: html)
      for actionRegex in actionPatterns {
        if let match = actionRegex.firstMatch(in: html, range: range) {
          for index in 1..<match.numberOfRanges where match.range(at: index).location != NSNotFound {
            if let r = Range(match.range(at: index), in: html) { directActionId = String(html[r]); break }
          }
        }
        if directActionId != nil { break }
      }
      if directActionId != nil { break }
      for match in scriptRegex.matches(in: html, range: range) {
        guard let r = Range(match.range(at: 1), in: html), let url = URL(string: String(html[r]), relativeTo: base)?.absoluteURL else { continue }
        if (url.host == "muse.ai" || url.host == "www.muse.ai"), seenSources.insert(url.absoluteString).inserted { sourceUrls.append(url) }
      }
      for match in html.matches(of: /\/_next\/static\/(?:immutable\/)?chunks\/[A-Za-z0-9_-]+\.js/) {
        guard let url = URL(string: String(match.0), relativeTo: base)?.absoluteURL else { continue }
        if seenSources.insert(url.absoluteString).inserted { sourceUrls.append(url) }
      }
    }
    var actionId: String?
    let sourcesToCheck = Array(sourceUrls.prefix(96))
    for start in stride(from: 0, to: sourcesToCheck.count, by: 8) where actionId == nil {
      let batch = Array(sourcesToCheck[start..<min(start + 8, sourcesToCheck.count)])
      actionId = await withTaskGroup(of: String?.self, returning: String?.self) { group in
        for source in batch {
          group.addTask {
            var scriptRequest = URLRequest(url: source)
            if #available(iOS 14.5, *) { scriptRequest.assumesHTTP3Capable = false }
            scriptRequest.setValue(cookie, forHTTPHeaderField: "Cookie")
            scriptRequest.timeoutInterval = 8
            guard let (data, _) = try? await self.quotaSession.data(for: scriptRequest) else { return nil }
            let script = String(decoding: data, as: UTF8.self)
            let scriptRange = NSRange(script.startIndex..., in: script)
            for actionRegex in actionPatterns {
              guard let match = actionRegex.firstMatch(in: script, range: scriptRange) else { continue }
              for index in 1..<match.numberOfRanges where match.range(at: index).location != NSNotFound {
                if let range = Range(match.range(at: index), in: script) { return String(script[range]) }
              }
            }
            return nil
          }
        }
        for await found in group {
          if let found { group.cancelAll(); return found }
        }
        return nil
      }
    }
    if let resolvedId = directActionId ?? actionId,
       let res = try await invokeQuotaAction(actionId: resolvedId, cookie: cookie, base: base, timeout: 12) {
      setCachedQuotaActionId(resolvedId)
      return res
    }
    if let rest = await tryRestQuotaEndpoints(cookie: cookie, base: base) {
      return rest
    }
    throw error("Muse quota Server Action is unavailable on this page", 404)
  }
  private func cachedGatewayTicket(for accountId: String) -> MuseGatewayTicket? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    guard let ticket = gatewayTickets[accountId], ticket.expiresAt > Date() else { return nil }
    return ticket
  }
  private func storeGatewayTicket(_ ticket: MuseGatewayTicket, for accountId: String) {
    ticketLock.lock()
    gatewayTickets[accountId] = ticket
    ticketLock.unlock()
  }
  private func clearGatewayTicket(for accountId: String) {
    ticketLock.lock()
    gatewayTickets.removeValue(forKey: accountId)
    ticketLock.unlock()
  }
  private func cachedKnownVm(for accountId: String) -> KnownMuseVm? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    return knownVms[accountId]
  }
  private func storeKnownVm(for accountId: String, vmId: String, vmName: String, gatewayUrl: String, vmType: String, cvmDisabled: Bool? = nil) {
    let cleanId = vmId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanUrl = gatewayUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, !cleanUrl.isEmpty else { return }
    ticketLock.lock()
    let existing = knownVms[accountId]
    knownVms[accountId] = KnownMuseVm(
      vmId: cleanId,
      vmName: vmName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? cleanId : vmName,
      gatewayUrl: cleanUrl,
      vmType: vmType.isEmpty ? (existing?.vmType ?? "") : vmType,
      cvmDisabled: cvmDisabled ?? existing?.cvmDisabled ?? false
    )
    ticketLock.unlock()
  }
  private func markKnownVmCvmDisabled(for accountId: String) {
    ticketLock.lock()
    if let existing = knownVms[accountId] {
      knownVms[accountId] = KnownMuseVm(
        vmId: existing.vmId,
        vmName: existing.vmName,
        gatewayUrl: existing.gatewayUrl,
        vmType: existing.vmType,
        cvmDisabled: true
      )
    } else {
      knownVms[accountId] = KnownMuseVm(vmId: "", vmName: "", gatewayUrl: "", vmType: "", cvmDisabled: true)
    }
    ticketLock.unlock()
  }
  private func clearKnownVm(for accountId: String) {
    ticketLock.lock()
    knownVms.removeValue(forKey: accountId)
    ticketLock.unlock()
  }
  private static func jsonString(_ object: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let text = String(data: data, encoding: .utf8) else { return "{}" }
    return text
  }
  private static func serviceTypeCode(_ service: String) -> UInt64 {
    switch service.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "sentinel": return 1
    case "vault": return 2
    case "authd": return 3
    case "ssh_access": return 4
    case "yolk": return 5
    default: return 0 // SERVICE_DAEMON
    }
  }
  private static func defaultServiceForPath(_ path: String) -> String {
    let clean = path.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if clean.hasPrefix("/v1/credentials") || clean.hasPrefix("/api_key_auth/") || clean.hasPrefix("/username_password_auth/") || clean.hasPrefix("/custom_connectors") {
      return "authd"
    }
    if clean.hasPrefix("/approvals") || clean.hasPrefix("/permissions/") {
      return "sentinel"
    }
    return "daemon"
  }
  private func fetchGatewayTicket(
    accountId: String,
    forceRefresh: Bool = false,
    onStage: (@Sendable (String) async -> Void)? = nil
  ) async throws -> MuseGatewayTicket {
    var leaseError: Error?
    var leaseAttempts: [String] = []
    var vmName = ""
    var gatewayUrl = ""
    var vmId = ""
    var discoveredVmType = ""
    var sessionStatusNone = false
    var ready = false
    let readyStatuses: Set<String> = ["assigned", "ready", "running", "active", "allocated", "provisioned", "ok", "healthy"]
    let wakingStatuses: Set<String> = ["sleeping", "stopped", "suspended", "waking", "starting", "provisioning", "pending", "creating"]
    let leaseBodies: [(label: String, body: String)] = [
      ("standard", "{\"vmType\":\"standard\"}"),
      ("confidential", "{\"vmType\":\"confidential\"}"),
    ]
    func firstString(_ dicts: [[String: Any]], keys: [String]) -> String {
      for dict in dicts {
        for key in keys {
          if let val = dict[key] as? String {
            let trimmed = val.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
          }
        }
      }
      return ""
    }
    func preferredVmEntries(from root: [String: Any]) -> [[String: Any]] {
      var list: [[String: Any]] = []
      if let vms = root["vms"] as? [[String: Any]], !vms.isEmpty {
        let sorted = vms.sorted { lhs, rhs in
          let lhsPref = (lhs["is_preferred"] as? Bool == true) || (lhs["isPreferred"] as? Bool == true)
          let rhsPref = (rhs["is_preferred"] as? Bool == true) || (rhs["isPreferred"] as? Bool == true)
          if lhsPref != rhsPref { return lhsPref }
          let lhsCvm = ((lhs["vm_type"] as? String) ?? (lhs["vmType"] as? String) ?? "").lowercased().contains("cvm")
          let rhsCvm = ((rhs["vm_type"] as? String) ?? (rhs["vmType"] as? String) ?? "").lowercased().contains("cvm")
          if lhsCvm != rhsCvm { return !lhsCvm }
          return false
        }
        list.append(contentsOf: sorted)
      }
      if let data = root["data"] as? [String: Any] { list.append(data) }
      if let vm = root["vm"] as? [String: Any] { list.append(vm) }
      if let lease = root["lease"] as? [String: Any] { list.append(lease) }
      if let elig = root["cvm_eligibility"] as? [String: Any], let defVm = elig["defaultVm"] as? [String: Any] {
        list.append(defVm)
      }
      list.append(root)
      return list
    }
    func applyVmDiscoveryPayload(_ rawBody: String, sourceLabel: String) throws -> (isReady: Bool, isWaking: Bool) {
      let root = try json(rawBody)
      if let issue = root["vm_resolution_issue"] as? [String: Any],
         let kind = (issue["kind"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
         kind == "explicit_unavailable" {
        let issueTitle = (issue["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let issueSummary = (issue["summary"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let msg = [issueTitle, issueSummary].filter { !$0.isEmpty }.joined(separator: " — ")
        throw error(msg.isEmpty ? "Muse VM workspace is explicitly unavailable." : msg, 503)
      }
      let nested = preferredVmEntries(from: root)
      // Prefer top-level `status` / `state` over `vm_state` because live `/api/session?vm_state=live`
      // returns `status: "assigned"` alongside `vm_state: "UNKNOWN"` when the VM is fully connectable.
      let explicitStatus = firstString([root, root["data"] as? [String: Any], root["lease"] as? [String: Any]].compactMap { $0 }, keys: ["status", "state"]).lowercased()
      if explicitStatus == "none" { sessionStatusNone = true }
      let vmState = firstString(nested, keys: ["vm_state", "vmState"]).lowercased()
      let status = !explicitStatus.isEmpty ? explicitStatus : (vmState == "unknown" ? "" : vmState)
      let candidateName = firstString(nested, keys: ["vm_name", "vmName", "name", "id"])
      let candidateType = firstString(nested, keys: ["vm_type", "vmType"]).lowercased()
      if !candidateType.isEmpty { discoveredVmType = candidateType }
      var candidateGateway = firstString(nested, keys: ["endpoint_url", "endpointUrl", "gatewayUrl", "gateway_url", "vmAddress", "vm_address", "vmHostname", "vm_hostname", "hostname", "url", "endpoint"])
      let explicitVmId = firstString(nested, keys: ["vm_id", "vmId"])
      let candidateId = !explicitVmId.isEmpty
        ? explicitVmId
        : (Self.vmId(candidateGateway) ?? (candidateName.isEmpty ? firstString(nested, keys: ["id"]) : candidateName))
      if candidateGateway.isEmpty, !candidateId.isEmpty {
        candidateGateway = "wss://\(candidateId).metaaivm.com/"
      }
      if !candidateName.isEmpty { vmName = candidateName }
      else if vmName.isEmpty && !candidateId.isEmpty { vmName = candidateId }
      if !candidateGateway.isEmpty { gatewayUrl = candidateGateway }
      if !candidateId.isEmpty { vmId = candidateId }
      if status.contains("cvm_") || status.contains("owner") || status.contains("locked") {
        leaseError = error("Muse CVM verification required (\(status)). Open Muse web in Account Management once to complete verification.", 412)
        return (false, false)
      }
      if !gatewayUrl.isEmpty && !vmId.isEmpty {
        let isWaking = wakingStatuses.contains(status)
        let isReady = readyStatuses.contains(status) || status.isEmpty || !isWaking
        return (isReady, isWaking)
      }
      leaseAttempts.append("\(sourceLabel): status=\(status.isEmpty ? "unknown" : status)")
      if leaseError == nil {
        leaseError = error("Muse VM lease status: \(status.isEmpty ? "unknown" : status)", 503)
      }
      return (false, wakingStatuses.contains(status) && !vmId.isEmpty)
    }

    // Step 1 (Official live muse.ai control plane): query GET /api/session first (fastest), then /api/session?vm_state=live
    // to obtain the user's already-assigned VM (endpoint_url / vm_id / vm_name) before falling back to lease-vm.
    await onStage?("查询账号 VM 状态")
    for sessionPath in ["/api/session", "/api/session?vm_state=live"] {
      if Task.isCancelled { throw MuseError(message: "Muse 连接请求已取消，请重试。") }
      do {
        let reqTimeout: TimeInterval = 12
        let sessionRes = try await http(accountId: accountId, path: sessionPath, method: "GET", body: nil, timeoutInterval: reqTimeout)
        let statusCode = sessionRes["status"] as? Int ?? 0
        let rawBody = sessionRes["body"] as? String ?? "{}"
        if statusCode == 401 || statusCode == 403 {
          throw error("Muse 登录已过期（HTTP \(statusCode)），请重新登录账号。", statusCode)
        }
        if statusCode >= 200 && statusCode < 300 {
          let outcome = try applyVmDiscoveryPayload(rawBody, sourceLabel: sessionPath)
          if outcome.isReady || !vmId.isEmpty {
            ready = outcome.isReady
            break
          }
        } else {
          let snippet = rawBody.replacingOccurrences(of: "\n", with: " ").prefix(90)
          leaseAttempts.append("\(sessionPath): HTTP \(statusCode)\(snippet.isEmpty ? "" : " \(snippet)")")
        }
      } catch {
        let ns = error as NSError
        if ns.code == 401 || ns.code == 403 || (ns.domain == "HermesMuse" && ns.code == 503 && ns.localizedDescription.contains("explicitly")) { throw error }
        if ns.domain == "HermesMuse", let explicitMsg = (error as? MuseError)?.message, !explicitMsg.isEmpty, leaseError == nil {
          leaseError = error
        }
        leaseAttempts.append("\(sessionPath): \(error.localizedDescription)")
      }
    }

    if !vmId.isEmpty && !gatewayUrl.isEmpty {
      storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
    } else if vmId.isEmpty, let cachedVm = cachedKnownVm(for: accountId), !cachedVm.vmId.isEmpty, !cachedVm.gatewayUrl.isEmpty {
      vmId = cachedVm.vmId
      vmName = cachedVm.vmName
      gatewayUrl = cachedVm.gatewayUrl
      if discoveredVmType.isEmpty { discoveredVmType = cachedVm.vmType }
      ready = false
    }

    // If /api/session already returned an assigned vmId + gatewayUrl (typical for older accounts),
    // avoid blocking on cold-lease-cvm upfront; kick off wakeVm asynchronously when already ready,
    // or wait briefly once if sleeping/stopped, then try /api/hatch/token directly.
    if !vmId.isEmpty && !gatewayUrl.isEmpty {
      if ready {
        let assignedVmId = vmId
        Task { [weak self] in
          await self?.wakeVm(accountId: accountId, vmId: assignedVmId, retryCount: 0)
        }
      } else {
        await onStage?("唤醒云端 VM")
        await wakeVm(accountId: accountId, vmId: vmId, retryCount: 0)
        ready = true
      }
    } else {
      await onStage?("唤醒并申请云端 VM")
    }

    // Step 2 (Fallback only for accounts with no assigned vmId yet): POST /api/hatch/lease-vm.
    if !ready && vmId.isEmpty {
      for attempt in 0..<2 {
        if Task.isCancelled { throw MuseError(message: "Muse 连接请求已取消，请重试。") }
        var sawWakingVm = false
        let skipConfidential = cachedKnownVm(for: accountId)?.cvmDisabled == true
        for entry in leaseBodies {
          if skipConfidential && entry.label == "confidential" { continue }
          do {
            let lease = try await http(accountId: accountId, path: "/api/hatch/lease-vm", method: "POST", body: entry.body, timeoutInterval: 12)
            let statusCode = lease["status"] as? Int ?? 0
            let rawBody = lease["body"] as? String ?? "{}"
            if statusCode == 401 || statusCode == 403 {
              throw error("Muse 登录已过期（HTTP \(statusCode)），请重新登录账号。", statusCode)
            }
            guard statusCode >= 200, statusCode < 300 else {
              let snippet = rawBody.replacingOccurrences(of: "\n", with: " ").prefix(120)
              let snippetStr = String(snippet)
              leaseAttempts.append("\(entry.label): HTTP \(statusCode)\(snippetStr.isEmpty ? "" : " \(snippetStr)")")
              if snippetStr.lowercased().contains("lease_rejected"),
                 let retrySess = try? await http(accountId: accountId, path: "/api/session?vm_state=live", method: "GET", body: nil, timeoutInterval: 10),
                 (retrySess["status"] as? Int ?? 0) >= 200 && (retrySess["status"] as? Int ?? 0) < 300,
                 let retryBody = retrySess["body"] as? String {
                let recheck = try? applyVmDiscoveryPayload(retryBody, sourceLabel: "/api/session?lease_rejected")
                if !vmId.isEmpty && !gatewayUrl.isEmpty {
                  storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
                  await wakeVm(accountId: accountId, vmId: vmId, retryCount: 0)
                  ready = recheck?.isReady ?? true
                  break
                }
              }
              let isInvalidVmType = snippetStr.lowercased().contains("invalid vmtype")
              let isCvmDisabled = snippetStr.lowercased().contains("cvm_disabled")
              if isCvmDisabled {
                markKnownVmCvmDisabled(for: accountId)
              }
              if leaseError == nil || (!isInvalidVmType && !isCvmDisabled) {
                leaseError = error("Muse VM lease failed (HTTP \(statusCode)\(snippetStr.isEmpty ? "" : ": \(snippetStr)"))", statusCode > 0 ? statusCode : 503)
              }
              continue
            }
            let outcome = try applyVmDiscoveryPayload(rawBody, sourceLabel: entry.label)
            if !vmId.isEmpty && !gatewayUrl.isEmpty {
              storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
            }
            if outcome.isReady {
              ready = true
              break
            }
            if outcome.isWaking {
              sawWakingVm = true
              break
            }
          } catch {
            let ns = error as NSError
            if ns.code == 401 || ns.code == 403 { throw error }
            leaseAttempts.append("\(entry.label): \(error.localizedDescription)")
            if leaseError == nil { leaseError = error }
          }
        }
        if ready && !gatewayUrl.isEmpty && !vmId.isEmpty {
          break
        }
        if !vmId.isEmpty {
          await wakeVm(accountId: accountId, vmId: vmId, retryCount: attempt + 1)
          ready = true
          break
        } else if !sawWakingVm && !sessionStatusNone {
          break
        }
        if attempt < 1 {
          try? await Task.sleep(nanoseconds: 1_200_000_000)
        }
      }
    }
    guard ready, !gatewayUrl.isEmpty, !vmId.isEmpty else {
      if let leaseError { throw leaseError }
      let detail = leaseAttempts.prefix(3).joined(separator: "; ")
      throw error(detail.isEmpty ? "Muse VM is unavailable" : "Muse VM is unavailable (\(detail))", 503)
    }
    // Step 3: POST /api/hatch/token — try exact gatewayUrl first, toggling trailing slash once on HTTP 400.
    // Only fall back to cold-lease-cvm if token fails on CVM / transient sleeping VM errors.
    await onStage?("申请网关令牌")
    var tokenAddresses = [gatewayUrl]
    let altAddress = gatewayUrl.hasSuffix("/") ? String(gatewayUrl.dropLast()) : "\(gatewayUrl)/"
    if !altAddress.isEmpty && altAddress != gatewayUrl { tokenAddresses.append(altAddress) }
    var token: [String: Any] = [:]
    var tokenStatus = 0
    for (idx, addr) in tokenAddresses.enumerated() {
      var tokenPayload: [String: Any] = ["vmAddress": addr, "vmName": vmName]
      if forceRefresh { tokenPayload["force_refresh"] = true }
      let res = try await http(accountId: accountId, path: "/api/hatch/token", method: "POST", body: Self.jsonString(tokenPayload), timeoutInterval: 10)
      token = res
      tokenStatus = res["status"] as? Int ?? 0
      if tokenStatus == 401 || tokenStatus == 403 {
        throw error("Muse 登录已过期（HTTP \(tokenStatus)），请重新登录账号。", tokenStatus)
      }
      if tokenStatus >= 200 && tokenStatus < 300 {
        gatewayUrl = addr
        break
      }
      if tokenStatus != 400 || idx + 1 >= tokenAddresses.count { break }
    }
    if !(tokenStatus >= 200 && tokenStatus < 300) && !vmId.isEmpty {
      let cvmBlocked = cachedKnownVm(for: accountId)?.cvmDisabled == true
      let shouldTryColdLease = !cvmBlocked && (
        discoveredVmType.contains("cvm")
        || discoveredVmType.contains("confidential")
        || tokenStatus == 503
        || tokenStatus == 504
        || tokenStatus == 409
      )
      if shouldTryColdLease {
        await onStage?("冷启动云端 VM")
        let encodedVmId = vmId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? vmId
        if let coldRes = try? await http(accountId: accountId, path: "/api/hatch/cold-lease-cvm?vmId=\(encodedVmId)", method: "GET", body: nil, timeoutInterval: 14),
           (coldRes["status"] as? Int ?? 0) >= 200 && (coldRes["status"] as? Int ?? 0) < 300,
           let coldRoot = try? json(coldRes["body"] as? String ?? "{}"),
           (coldRoot["ok"] as? Bool) == true,
           let sess = coldRoot["session"] as? [String: Any] {
          let coldGw = firstString([sess], keys: ["gatewayUrl", "gateway_url", "endpoint_url"])
          let coldName = firstString([sess], keys: ["vmName", "vm_name"])
          let coldAuth = firstString([sess], keys: ["authToken", "auth_token"])
          var coldNotary = firstString([sess], keys: ["noiseNotaryToken", "notary_token", "notaryToken"])
          if coldNotary.hasPrefix("delegation.") { coldNotary = "" }
          if !coldGw.isEmpty && !coldAuth.isEmpty {
            let ticket = MuseGatewayTicket(
              vmId: vmId,
              vmName: coldName.isEmpty ? vmId : coldName,
              gatewayUrl: coldGw,
              authToken: coldAuth,
              notaryToken: coldNotary,
              expiresAt: Date().addingTimeInterval(75)
            )
            storeGatewayTicket(ticket, for: accountId)
            return ticket
          }
        }
        await wakeVm(accountId: accountId, vmId: vmId, retryCount: 1)
        var retryPayload: [String: Any] = ["vmAddress": gatewayUrl, "vmName": vmName]
        if forceRefresh { retryPayload["force_refresh"] = true }
        if let retryRes = try? await http(accountId: accountId, path: "/api/hatch/token", method: "POST", body: Self.jsonString(retryPayload), timeoutInterval: 10) {
          let retryStatus = retryRes["status"] as? Int ?? 0
          if retryStatus == 401 || retryStatus == 403 {
            throw error("Muse 登录已过期（HTTP \(retryStatus)），请重新登录账号。", retryStatus)
          }
          if retryStatus >= 200 && retryStatus < 300 {
            token = retryRes
            tokenStatus = retryStatus
          }
        }
      }
    }
    guard tokenStatus >= 200, tokenStatus < 300 else { throw error("Muse gateway token request failed (HTTP \(tokenStatus))", tokenStatus > 0 ? tokenStatus : 502) }
    let tokenRoot = try json(token["body"] as? String ?? "{}")
    let tokenDicts = [tokenRoot["data"] as? [String: Any], tokenRoot].compactMap { $0 }
    let auth = firstString(tokenDicts, keys: ["token", "accessToken", "access_token", "gatewayToken", "gateway_token"])
    guard !auth.isEmpty else { throw error("Muse gateway token unavailable", 502) }
    var notary = firstString(tokenDicts, keys: ["notary_token", "notaryToken"])
    if notary.isEmpty, let fallback = try? await http(accountId: accountId, path: "/api/hatch/noise-notary-token", method: "POST", body: Self.jsonString(["vmName": vmName]), timeoutInterval: 4) {
      if (fallback["status"] as? Int ?? 0) >= 200 && (fallback["status"] as? Int ?? 0) < 300 {
        let fallbackObj = (try? json(fallback["body"] as? String ?? "{}")) ?? [:]
        notary = firstString([fallbackObj["data"] as? [String: Any], fallbackObj].compactMap { $0 }, keys: ["notary_token", "notaryToken"])
      }
    }
    if notary.hasPrefix("delegation.") { notary = "" }
    let ticket = MuseGatewayTicket(vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, authToken: auth, notaryToken: notary, expiresAt: Date().addingTimeInterval(75))
    storeGatewayTicket(ticket, for: accountId)
    return ticket
  }
  private func wakeVm(accountId: String, vmId: String?, retryCount: Int) async {
    guard let vmId, !vmId.isEmpty else { return }
    let payload: [String: Any] = ["retry_count": retryCount, "vm_id": vmId, "vmId": vmId]
    _ = try? await http(accountId: accountId, path: "/api/hatch/vm/wake", method: "POST", body: Self.jsonString(payload), timeoutInterval: 4)
  }
  private func resolveTicket(
    accountId: String,
    forceRefresh: Bool,
    onStage: (@Sendable (String) async -> Void)? = nil
  ) async throws -> MuseGatewayTicket {
    if !forceRefresh, let cached = cachedGatewayTicket(for: accountId) {
      return cached
    }
    if forceRefresh { clearGatewayTicket(for: accountId) }
    return try await fetchGatewayTicket(accountId: accountId, forceRefresh: forceRefresh, onStage: onStage)
  }
  private func runPersistentSubscription(
    accountId: String,
    subscriptionId: String,
    body: String,
    onSubscribed: @escaping @Sendable () -> Void
  ) async throws {
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { throw error("Muse gateway URL is invalid", 500) }
    let gw = await gatewayPool.gateway(for: accountId)
    try await gw.subscribe(
      id: subscriptionId,
      socketUrl: gatewaySocketUrl,
      userAgent: Self.museUserAgent,
      path: "/chat/subscribe",
      body: body,
      fetchTicket: { [weak self] force in
        guard let self else { throw MuseError(message: "Muse module released") }
        return try await self.resolveTicket(accountId: accountId, forceRefresh: force, onStage: { stage in
          await gw.updateConnectStage(stage)
        })
      },
      onWake: { [weak self] vmId in
        guard let self else { return }
        await self.wakeVm(accountId: accountId, vmId: vmId, retryCount: 1)
      },
      onSubscribed: onSubscribed,
      onLine: { [weak self] line in
        self?.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": subscriptionId, "line": line])
      }
    )
  }
  private func streamGateway(accountId: String, path: String, method: String, body: String?, requestId: String, timeoutSeconds: UInt64 = 30) async throws -> [String: Any] {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse gateway path", 400) }
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { throw error("Muse gateway URL is invalid", 500) }
    let gw = await gatewayPool.gateway(for: accountId)
    let result = try await gw.streamRequest(
      socketUrl: gatewaySocketUrl,
      userAgent: Self.museUserAgent,
      path: path,
      method: method,
      body: body ?? "{}",
      ackTimeoutSeconds: timeoutSeconds,
      fetchTicket: { [weak self] force in
        guard let self else { throw MuseError(message: "Muse module released") }
        return try await self.resolveTicket(accountId: accountId, forceRefresh: force, onStage: { stage in
          await gw.updateConnectStage(stage)
        })
      },
      onWake: { [weak self] vmId in
        guard let self else { return }
        await self.wakeVm(accountId: accountId, vmId: vmId, retryCount: 1)
      },
      onLine: { [weak self] line in
        self?.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": requestId, "line": line])
      }
    )
    return ["status": result.status, "body": result.body]
  }
  private func resolveAccountAvatar(accountId: String) async throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { return ["hasCustomAvatar": false] }
    let identityRaw = try? await gatewayRaw(accountId: cleanId, path: "/identity", method: "GET", body: nil, timeoutSeconds: 12, maxBodyBytes: 2 * 1024 * 1024)
    guard let identityRaw,
          identityRaw.status >= 200,
          identityRaw.status < 300,
          let obj = try? JSONSerialization.jsonObject(with: identityRaw.data) as? [String: Any] else {
      return ["hasCustomAvatar": false]
    }
    let root = (obj["result"] as? [String: Any]) ?? (obj["data"] as? [String: Any]) ?? obj
    let rawName = (root["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let name = (!rawName.isEmpty && rawName != "Assistant") ? rawName : "Muse"
    let emoji = (root["emoji"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let avatar = root["avatar"] as? [String: Any]
    let accentColor = (avatar?["chat_theme_color"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let canonical = (avatar?["canonical_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let imageExists = (avatar?["image_exists"] as? Bool) ?? true
    let videoExists = (avatar?["video_exists"] as? Bool) ?? true
    let variants = avatar?["video_variants"] as? [String: Any]
    let darkVariants = avatar?["darkmode_video_variants"] as? [String: Any]
    let explicitImage = (avatar?["image_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let explicitVideo = ((variants?["idle"] as? String) ?? (avatar?["video_path"] as? String))?.trimmingCharacters(in: .whitespacesAndNewlines)
    let explicitDarkImage = (avatar?["darkmode_image_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let explicitDarkVideo = (darkVariants?["idle"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let explicitWorkingVideo = (variants?["working"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let explicitDarkWorkingVideo = (darkVariants?["working"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let imagePath: String? = !imageExists ? nil : ((explicitImage?.isEmpty == false ? explicitImage : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0).webp" })
    let videoPath: String? = !videoExists ? nil : ((explicitVideo?.isEmpty == false ? explicitVideo : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0).mp4" })
    let darkImagePath: String? = !imageExists ? nil : (explicitDarkImage?.isEmpty == false ? explicitDarkImage : nil)
    let darkVideoPath: String? = !videoExists ? nil : (explicitDarkVideo?.isEmpty == false ? explicitDarkVideo : nil)
    let workingVideoPath: String? = !videoExists ? nil : ((explicitWorkingVideo?.isEmpty == false ? explicitWorkingVideo : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0)-working.mp4" })
    let darkWorkingVideoPath: String? = !videoExists ? nil : (explicitDarkWorkingVideo?.isEmpty == false ? explicitDarkWorkingVideo : nil)

    var out: [String: Any] = ["name": name, "hasCustomAvatar": false]
    if !emoji.isEmpty { out["emoji"] = emoji }
    if !accentColor.isEmpty { out["accentColor"] = accentColor }

    async let cachedImageUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: imagePath, fallbackExt: "webp", maxBytes: 4 * 1024 * 1024)
    async let cachedVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: videoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024)
    async let cachedDarkImageUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkImagePath, fallbackExt: "webp", maxBytes: 4 * 1024 * 1024)
    async let cachedDarkVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024)
    async let cachedWorkingVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: workingVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024)
    async let cachedDarkWorkingVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkWorkingVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024)
    let (imgUri, vidUri, darkImgUri, darkVidUri, workVidUri, darkWorkVidUri) = await (
      cachedImageUri,
      cachedVideoUri,
      cachedDarkImageUri,
      cachedDarkVideoUri,
      cachedWorkingVideoUri,
      cachedDarkWorkingVideoUri
    )
    if let imgUri {
      out["imageUri"] = imgUri
      out["hasCustomAvatar"] = true
    }
    if let vidUri {
      out["videoUri"] = vidUri
      out["hasCustomAvatar"] = true
    }
    if let darkImgUri {
      out["darkImageUri"] = darkImgUri
      out["hasCustomAvatar"] = true
    }
    if let darkVidUri {
      out["darkVideoUri"] = darkVidUri
      out["hasCustomAvatar"] = true
    }
    if let workVidUri {
      out["workingVideoUri"] = workVidUri
      out["hasCustomAvatar"] = true
    }
    if let darkWorkVidUri {
      out["darkWorkingVideoUri"] = darkWorkVidUri
      out["hasCustomAvatar"] = true
    }
    return out
  }

  private static func isValidAvatarMedia(_ data: Data, ext: String) -> Bool {
    guard !data.isEmpty else { return false }
    switch ext.lowercased() {
    case "mp4", "mov", "m4v":
      guard data.count >= 1024 else { return false }
      return data.prefix(64).range(of: Data("ftyp".utf8)) != nil
    default:
      return UIImage(data: data) != nil
    }
  }

  private static func avatarCacheDirectory() -> URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("hermes-muse-avatars", isDirectory: true)
  }

  private static func mediaCacheBytes() -> Int {
    var total = URLCache.shared.currentDiskUsage
    if let dir = avatarCacheDirectory(),
       let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey], options: .skipsHiddenFiles) {
      for url in files {
        if let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize {
          total += max(0, size)
        }
      }
    }
    return total
  }

  private static func clearMediaCache() -> Int {
    let before = mediaCacheBytes()
    URLCache.shared.removeAllCachedResponses()
    if let dir = avatarCacheDirectory(),
       let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: .skipsHiddenFiles) {
      for url in files {
        try? FileManager.default.removeItem(at: url)
      }
    }
    let after = mediaCacheBytes()
    return max(0, before - after)
  }

  private func fetchCachedAvatarMedia(accountId: String, remotePath: String?, fallbackExt: String, maxBytes: Int) async -> String? {
    guard let raw = remotePath?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
    let normalized = raw.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard !normalized.isEmpty, !normalized.contains("..") else { return nil }
    guard let dir = Self.avatarCacheDirectory() else { return nil }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let ext = (normalized as NSString).pathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
    let safeExt = ext.isEmpty ? fallbackExt : ext.lowercased()
    let digest = SHA256.hash(data: Data("\(accountId):\(normalized)".utf8)).map { String(format: "%02x", $0) }.joined()
    let dest = dir.appendingPathComponent("\(digest).\(safeExt)")
    if FileManager.default.fileExists(atPath: dest.path) {
      if let existing = try? Data(contentsOf: dest), Self.isValidAvatarMedia(existing, ext: safeExt) {
        return dest.absoluteString
      }
      try? FileManager.default.removeItem(at: dest)
    }
    let encodedSegments = normalized.split(separator: "/").compactMap { seg in
      String(seg).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    }.joined(separator: "/")
    guard !encodedSegments.isEmpty else { return nil }
    let gatewayPath = "/fs/raw/\(encodedSegments)"
    guard let res = try? await gatewayRaw(accountId: accountId, path: gatewayPath, method: "GET", body: nil, timeoutSeconds: 18, maxBodyBytes: maxBytes),
          res.status >= 200,
          res.status < 300,
          res.data.count <= maxBytes,
          Self.isValidAvatarMedia(res.data, ext: safeExt) else {
      return nil
    }
    do {
      try res.data.write(to: dest, options: .atomic)
      return dest.absoluteString
    } catch {
      return nil
    }
  }

  private func gatewayRaw(accountId: String, path: String, method: String, body: String?, timeoutSeconds: UInt64 = 20, maxBodyBytes: Int = 4 * 1024 * 1024) async throws -> (status: Int, data: Data) {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse gateway path", 400) }
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { throw error("Muse gateway URL is invalid", 500) }
    let gw = await gatewayPool.gateway(for: accountId)
    var lastError: Error?
    for attempt in 0..<2 {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      do {
        let result = try await gw.unaryRequestRaw(
          socketUrl: gatewaySocketUrl,
          userAgent: Self.museUserAgent,
          path: path,
          method: method,
          body: body ?? "{}",
          timeoutSeconds: timeoutSeconds,
          maxBodyBytes: maxBodyBytes,
          forceRefresh: attempt > 0,
          fetchTicket: { [weak self] force in
            guard let self else { throw MuseError(message: "Muse module released") }
            return try await self.resolveTicket(accountId: accountId, forceRefresh: force, onStage: { stage in
              await gw.updateConnectStage(stage)
            })
          }
        )
        if attempt == 0 && (result.status == 401 || result.status == 403) {
          clearGatewayTicket(for: accountId)
          await gw.disconnect(reason: "unauthorized")
          continue
        }
        return result
      } catch {
        lastError = error
        let nsError = error as NSError
        if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !Self.isGatewayHandshakeRejection(error)) { throw error }
        let knownVmId = cachedGatewayTicket(for: accountId)?.vmId ?? cachedKnownVm(for: accountId)?.vmId
        let socketAlive = await gw.isSocketAlive()
        if !socketAlive {
          clearGatewayTicket(for: accountId)
          await gw.disconnect(reason: "retry")
        }
        if attempt == 0 {
          await wakeVm(accountId: accountId, vmId: knownVmId, retryCount: 1)
          try? await Task.sleep(nanoseconds: 800_000_000)
          continue
        }
        throw error
      }
    }
    throw lastError ?? error("Muse gateway request failed", 503)
  }

  private func gateway(accountId: String, path: String, method: String, body: String?, requestId: String?, timeoutSeconds: UInt64 = 20, service: String? = nil) async throws -> [String: Any] {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse gateway path", 400) }
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { throw error("Muse gateway URL is invalid", 500) }
    let serviceType = Self.serviceTypeCode(service ?? Self.defaultServiceForPath(path))
    let gw = await gatewayPool.gateway(for: accountId)
    var lastError: Error?
    for attempt in 0..<2 {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      do {
        let result = try await gw.unaryRequest(
          socketUrl: gatewaySocketUrl,
          userAgent: Self.museUserAgent,
          path: path,
          method: method,
          body: body ?? "{}",
          timeoutSeconds: timeoutSeconds,
          serviceType: serviceType,
          forceRefresh: attempt > 0,
          fetchTicket: { [weak self] force in
            guard let self else { throw MuseError(message: "Muse module released") }
            return try await self.resolveTicket(accountId: accountId, forceRefresh: force, onStage: { stage in
              await gw.updateConnectStage(stage)
            })
          },
          onLine: { [weak self] line in
            guard let requestId else { return }
            self?.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": requestId, "line": line])
          }
        )
        if attempt == 0 && (result.status == 401 || result.status == 403) {
          clearGatewayTicket(for: accountId)
          await gw.disconnect(reason: "unauthorized")
          continue
        }
        return ["status": result.status, "body": result.body]
      } catch {
        lastError = error
        let nsError = error as NSError
        // Do not retry explicit auth failures, CVM owner verification failures, or outer caller cancellation.
        if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !Self.isGatewayHandshakeRejection(error)) { throw error }
        // Never tear down a healthy active subscription socket on a single unary stream timeout.
        let isStreamTimeout = error.localizedDescription.contains("response timed out")
        let knownVmId = cachedGatewayTicket(for: accountId)?.vmId ?? cachedKnownVm(for: accountId)?.vmId
        let socketAlive = await gw.isSocketAlive()
        if isStreamTimeout && socketAlive {
          throw error
        }
        if !socketAlive {
          clearGatewayTicket(for: accountId)
          await gw.disconnect(reason: "retry")
        }
        if attempt == 0 {
          await wakeVm(accountId: accountId, vmId: knownVmId, retryCount: 1)
          try? await Task.sleep(nanoseconds: 800_000_000)
          continue
        }
        throw error
      }
    }
    throw lastError ?? error("Muse gateway request failed", 503)
  }
  private static func inferImageMimeType(from data: Data) -> String {
    guard data.count >= 4 else { return "application/octet-stream" }
    let b = [UInt8](data.prefix(12))
    if b.count >= 12, b[0] == 0x52, b[1] == 0x49, b[2] == 0x46, b[3] == 0x46, b[8] == 0x57, b[9] == 0x45, b[10] == 0x42, b[11] == 0x50 {
      return "image/webp"
    }
    if b[0] == 0x89, b[1] == 0x50, b[2] == 0x4E, b[3] == 0x47 {
      return "image/png"
    }
    if b[0] == 0xFF, b[1] == 0xD8, b[2] == 0xFF {
      return "image/jpeg"
    }
    if b[0] == 0x47, b[1] == 0x49, b[2] == 0x46 {
      return "image/gif"
    }
    return "image/webp"
  }

  private func openBrowserVncStream(
    accountId: String,
    taskId: String,
    onChunk: @escaping @Sendable (Data) -> Void,
    onClosed: @escaping @Sendable (Error?) -> Void
  ) async throws -> MuseVncStreamHandle {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanTask = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard !cleanTask.isEmpty else { throw error("Missing Muse browser task id", 400) }
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else {
      throw error("Muse gateway URL is invalid", 500)
    }
    let encodedTask = cleanTask.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? cleanTask
    let streamPath = "/api/browser-task/\(encodedTask)/websockify?mode=attach"
    let gw = await gatewayPool.gateway(for: cleanId)

    var lastError: Error?
    for attempt in 0..<2 {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      do {
        let streamId = try await gw.openBidirectionalStream(
          socketUrl: gatewaySocketUrl,
          userAgent: Self.museUserAgent,
          path: streamPath,
          method: "POST",
          serviceType: 0,
          timeoutSeconds: 30,
          forceRefresh: attempt > 0,
          fetchTicket: { [weak self] force in
            guard let self else { throw MuseError(message: "Muse module released") }
            return try await self.resolveTicket(accountId: cleanId, forceRefresh: force, onStage: { stage in
              await gw.updateConnectStage(stage)
            })
          },
          onWake: { [weak self] vmId in
            await self?.wakeVm(accountId: cleanId, vmId: vmId, retryCount: 2)
          },
          onBinaryChunk: onChunk,
          onClosed: onClosed
        )
        var continuation: AsyncStream<Data>.Continuation?
        let outbound = AsyncStream<Data> { continuation = $0 }
        let pumpTask = Task {
          for await payload in outbound {
            if Task.isCancelled { break }
            do {
              try await gw.sendStreamChunk(streamId: streamId, data: payload, endBody: false, serviceType: 0)
            } catch {
              break
            }
          }
        }
        return MuseVncStreamHandle(
          send: { data in
            continuation?.yield(data)
          },
          close: {
            continuation?.finish()
            pumpTask.cancel()
            Task { await gw.closeBidirectionalStream(streamId: streamId) }
          }
        )
      } catch {
        lastError = error
        let nsError = error as NSError
        if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !Self.isGatewayHandshakeRejection(error)) {
          throw error
        }
        let knownVmId = cachedGatewayTicket(for: cleanId)?.vmId ?? cachedKnownVm(for: cleanId)?.vmId
        clearGatewayTicket(for: cleanId)
        await gw.disconnect(reason: "retry")
        if attempt == 0 {
          await wakeVm(accountId: cleanId, vmId: knownVmId, retryCount: 1)
          try? await Task.sleep(nanoseconds: 600_000_000)
          continue
        }
        throw error
      }
    }
    throw lastError ?? error("Muse cloud browser stream failed", 503)
  }

  private func json(_ value: String) throws -> [String: Any] { guard let data = value.data(using: .utf8), let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw error("Muse returned invalid JSON", 502) }; return object }
  private static func vmId(_ url: String) -> String? {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let host = URL(string: trimmed)?.host ?? (trimmed.contains("://") ? nil : trimmed.split(separator: "/").first.map(String.init))
    let first = host?.split(separator: ".").first.map(String.init)
    guard let first, !first.isEmpty, first.lowercased() != "hatch" else { return nil }
    return first
  }
  private func accountStoreKey(_ accountId: String) -> String { "hermes.muse.account-store.\(accountId)" }
  private func verifyAccountIdentity(accountId: String, storeId: String) async -> MuseAccountIdentityCheck {
    let initialCookies = await cookies(storeId: storeId)
    guard let cookieHeader = Self.cookieHeader(initialCookies, host: "muse.ai", path: "/") else { return .inconclusive }
    guard let url = URL(string: "https://muse.ai/api/auth/check") else { return .inconclusive }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.timeoutInterval = 20
    applyMuseRequestHeaders(&request, cookieHeader: cookieHeader)
    request.httpBody = Data("{}".utf8)
    guard let (data, response) = try? await accountSession.data(for: request), let http = response as? HTTPURLResponse else { return .inconclusive }
    if http.statusCode == 401 || http.statusCode == 403 { return .rejected }
    guard http.statusCode == 200,
          Self.cookieHeader(await cookies(storeId: storeId), host: "muse.ai", path: "/") != nil,
          let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return .inconclusive }
    guard (payload["ok"] as? Bool == true) || (payload["authenticated"] as? Bool == true) else { return .inconclusive }
    let source = (payload["viewer"] as? [String: Any]) ?? (payload["user"] as? [String: Any]) ?? (payload["data"] as? [String: Any]) ?? payload
    for key in ["viewer_id", "viewerId", "user_id", "userId", "ownerId", "owner_id", "uid", "id", "sessionBindingId", "session_binding_id", "email"] {
      if let value = source[key], !(value is NSNull) {
        let identity = String(describing: value).trimmingCharacters(in: .whitespacesAndNewlines)
        if !identity.isEmpty { return identity == accountId ? .matching : .mismatched }
      }
    }
    return .inconclusive
  }
  private func accountCookieHeader(accountId: String, host: String, path: String, staged: Bool = false) async -> String? {
    if staged { return loadCookieHeader(accountId, host: host, path: path, staged: true) }
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      let values = await cookies(storeId: storeId)
      if Self.hasValidSessionCookie(values), let header = Self.cookieHeader(values, host: host, path: path) {
        try? self.save(accountId, values, staged: false)
        return header
      }
    }
    return loadCookieHeader(accountId, host: host, path: path, staged: false)
  }
  private func persistResponseCookies(_ response: HTTPURLResponse, accountId: String, staged: Bool = false) async {
    guard let url = response.url else { return }
    var fields: [String: String] = [:]
    for (key, value) in response.allHeaderFields {
      fields[String(describing: key)] = String(describing: value)
    }
    let updates = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url)
    guard !updates.isEmpty else { return }
    await cookieMutationGate.acquire()
    if staged {
      guard loadCookieData(accountId, staged: true) != nil else {
        await cookieMutationGate.release()
        return
      }
    }
    if !staged, let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      for cookie in updates {
        if cookie.expiresDate.map({ $0 <= Date() }) == true {
          await deleteCookie(cookie, storeId: storeId)
        } else {
          await setCookie(cookie, storeId: storeId)
        }
      }
    } else if !staged {
      await cookieMutationGate.release()
      return
    }
    var rows: [[String: Any]] = []
    if let stored = loadCookieData(accountId, staged: staged), let data = stored.data(using: .utf8), let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      rows = saved
    }
    for cookie in updates {
      rows.removeAll { ($0["name"] as? String) == cookie.name && ($0["domain"] as? String) == cookie.domain && ($0["path"] as? String ?? "/") == cookie.path }
      if cookie.expiresDate.map({ $0 > Date() }) ?? true {
        var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
        if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
        rows.append(row)
      }
    }
    if let data = try? JSONSerialization.data(withJSONObject: rows) {
      try? save(accountId, data: data, staged: staged)
    }
    await cookieMutationGate.release()
  }
  private func cookies(storeId: String? = nil) async -> [HTTPCookie] {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return [] }
    return await cookiesOnMainActor(storeId: selectedStoreId)
  }

  @MainActor
  private func cookiesOnMainActor(storeId: String) async -> [HTTPCookie] {
    let store = websiteDataStore(storeId)
    return await withCheckedContinuation { continuation in
      store.httpCookieStore.getAllCookies { cookies in
        continuation.resume(returning: cookies.filter { $0.domain.lowercased().contains("muse.ai") })
      }
    }
  }

  private func setCookie(_ cookie: HTTPCookie, storeId: String) async {
    await setCookieOnMainActor(cookie, storeId: storeId)
  }

  @MainActor
  private func setCookieOnMainActor(_ cookie: HTTPCookie, storeId: String) async {
    let store = websiteDataStore(storeId)
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      store.httpCookieStore.setCookie(cookie) { continuation.resume() }
    }
  }

  private func deleteCookie(_ cookie: HTTPCookie, storeId: String) async {
    await deleteCookieOnMainActor(cookie, storeId: storeId)
  }

  @MainActor
  private func deleteCookieOnMainActor(_ cookie: HTTPCookie, storeId: String) async {
    let store = websiteDataStore(storeId)
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      store.httpCookieStore.delete(cookie) { continuation.resume() }
    }
  }

  private func clearCurrentCookies(storeId: String? = nil) async {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return }
    for cookie in await cookies(storeId: selectedStoreId) {
      await deleteCookie(cookie, storeId: selectedStoreId)
    }
  }
  private func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId) else { return }
    await restore(header)
  }
  private func service(_ id: String, staged: Bool = false) -> String { "hermes.muse.cookies.\(id)\(staged ? ".staged" : "")" }
  private func save(_ id: String, _ cookies: [HTTPCookie], staged: Bool = false) throws {
    let rows: [[String: Any]] = cookies.map { cookie in
      var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
      if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
      return row
    }
    let data = try JSONSerialization.data(withJSONObject: rows)
    try save(id, data: data, staged: staged)
  }
  private func save(_ id: String, data: Data, staged: Bool) throws {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id, staged: staged), kSecAttrAccount as String: id]
    let updated = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if updated == errSecSuccess { return }
    var item = base
    item[kSecValueData as String] = data
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw error("Unable to save Muse account session", 500) }
  }
  private func loadCookieHeader(_ id: String, host: String = "muse.ai", path: String = "/", staged: Bool = false) -> String? {
    guard let stored = loadCookieData(id, staged: staged) else { return nil }
    if let data = stored.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      let cookies = rows.compactMap { row -> HTTPCookie? in
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { return nil }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        return HTTPCookie(properties: properties)
      }
      return Self.cookieHeader(cookies, host: host, path: path)
    }
    return stored
  }
  private static func cookieHeader(_ cookies: [HTTPCookie], host: String, path: String) -> String? {
    let normalizedHost = host.lowercased()
    let normalizedPath = path.isEmpty ? "/" : path
    let pairs = cookies.filter { cookie in
      let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      let domainMatches = normalizedHost == domain
        || (cookie.domain.hasPrefix(".") && normalizedHost.hasSuffix(".\(domain)"))
        || (normalizedHost == "muse.ai" && domain == "www.muse.ai")
      let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
      let pathMatches = normalizedPath == cookiePath || (normalizedPath.hasPrefix(cookiePath) && (cookiePath.hasSuffix("/") || normalizedPath.dropFirst(cookiePath.count).first == "/"))
      let isUnexpired = cookie.expiresDate.map { $0 > Date() } ?? true
      return domainMatches && pathMatches && isUnexpired
    }.sorted { $0.path.count > $1.path.count }.map { "\($0.name)=\($0.value)" }
    return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
  }
  private func loadCookieData(_ id: String, staged: Bool = false) -> String? {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id, staged: staged), kSecAttrAccount as String: id, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess, let data = value as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }
  private func delete(_ id: String) { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id), kSecAttrAccount as String: id] as CFDictionary) }
  private func deleteStaged(_ id: String) { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id, staged: true), kSecAttrAccount as String: id] as CFDictionary) }
  private func restore(_ header: String, storeId: String? = nil, clearExisting: Bool = true) async {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return }
    if clearExisting {
      for cookie in await cookies(storeId: selectedStoreId) { await deleteCookie(cookie, storeId: selectedStoreId) }
    }
    if let data = header.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      for row in rows {
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { continue }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        if let cookie = HTTPCookie(properties: properties) { await setCookie(cookie, storeId: selectedStoreId) }
      }
      return
    }
    for item in header.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init); guard pair.count == 2 else { continue }
      let props: [HTTPCookiePropertyKey: Any] = [.domain: ".muse.ai", .path: "/", .name: pair[0].trimmingCharacters(in: .whitespaces), .value: pair[1].trimmingCharacters(in: .whitespaces)]
      if let cookie = HTTPCookie(properties: props) { await setCookie(cookie, storeId: selectedStoreId) }
    }
  }

  @MainActor
  private func websiteDataStore(_ storeId: String) -> WKWebsiteDataStore {
    if #available(iOS 17.0, *), let identifier = UUID(uuidString: storeId) {
      return MuseWebsiteDataStoreRegistry.store(for: identifier)
    }
    return .default()
  }

  @MainActor
  private func removeWebsiteDataStore(_ identifier: UUID) async {
    await MuseWebsiteDataStoreRegistry.remove(for: identifier)
  }
}

private actor MuseTimeoutFlag {
  private var timedOut = false
  func markTimedOut() { timedOut = true }
  func didTimeOut() -> Bool { timedOut }
}

private actor MuseSubscriptionState {
  private var subscribedOnce = false
  private var retries = 0
  func markSubscribed() {
    subscribedOnce = true
    retries = 0
  }
  func resetRetries() { retries = 0 }
  func didSubscribe() -> Bool { subscribedOnce }
  func incrementRetries() -> Int {
    retries += 1
    return retries
  }
}

private actor MuseSubscriptionRegistry {
  private struct Entry {
    let accountId: String
    let generation: Int
    let task: Task<Void, Never>
    let readyGate: MuseAsyncGate
  }

  private var entries: [String: Entry] = [:]
  private var generations: [String: Int] = [:]

  func existingGate(id: String, accountId: String) -> MuseAsyncGate? {
    guard let entry = entries[id], entry.accountId == accountId, !entry.task.isCancelled else { return nil }
    return entry.readyGate
  }

  func nextGeneration(id: String) -> Int {
    let next = (generations[id] ?? 0) + 1
    generations[id] = next
    return next
  }

  func register(id: String, accountId: String, generation: Int, task: Task<Void, Never>, readyGate: MuseAsyncGate) {
    if let old = entries.removeValue(forKey: id) {
      old.task.cancel()
    }
    entries[id] = Entry(accountId: accountId, generation: generation, task: task, readyGate: readyGate)
  }

  func clearIfGeneration(id: String, generation: Int) {
    if entries[id]?.generation == generation {
      entries.removeValue(forKey: id)
    }
  }

  func remove(id: String) -> String? {
    generations[id] = (generations[id] ?? 0) + 1
    guard let entry = entries.removeValue(forKey: id) else { return nil }
    entry.task.cancel()
    return entry.accountId
  }

  func removeAll(forAccount accountId: String) {
    let ids = entries.filter { $0.value.accountId == accountId }.map { $0.key }
    for id in ids {
      generations[id] = (generations[id] ?? 0) + 1
      entries.removeValue(forKey: id)?.task.cancel()
    }
  }

  func removeAll() {
    for (id, entry) in entries {
      generations[id] = (generations[id] ?? 0) + 1
      entry.task.cancel()
    }
    entries.removeAll()
  }
}

private final class MuseWebSocketDelegate: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
  struct Snapshot: Sendable {
    let didOpen: Bool
    let closeCode: Int
    let closeReason: String
    let httpStatus: Int
    let completeError: String
  }

  private let lock = NSLock()
  private var didOpen = false
  private var closeCode = 0
  private var closeReason = ""
  private var httpStatus = 0
  private var completeError = ""
  private let onOpenCallback: (@Sendable () -> Void)?

  init(onOpen: (@Sendable () -> Void)? = nil) {
    self.onOpenCallback = onOpen
    super.init()
  }

  func snapshot() -> Snapshot {
    lock.lock()
    defer { lock.unlock() }
    return Snapshot(didOpen: didOpen, closeCode: closeCode, closeReason: closeReason, httpStatus: httpStatus, completeError: completeError)
  }

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
    lock.lock()
    didOpen = true
    lock.unlock()
    onOpenCallback?()
  }

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
    let reasonText = reason.flatMap { String(data: $0, encoding: .utf8) }?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    lock.lock()
    self.closeCode = closeCode.rawValue
    self.closeReason = String(reasonText.prefix(100))
    lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    let desc = error?.localizedDescription ?? ""
    lock.lock()
    if status > 0 { httpStatus = status }
    if !desc.isEmpty { completeError = desc }
    lock.unlock()
  }
}

private actor MuseAsyncGate {
  private var settled: Result<Void, Error>?
  private var waiters: [UUID: CheckedContinuation<Void, Error>] = [:]

  func isPending() -> Bool {
    settled == nil
  }

  func hasFailed() -> Bool {
    if case .failure = settled { return true }
    return false
  }

  func succeed() {
    guard settled == nil else { return }
    settled = .success(())
    let pending = Array(waiters.values)
    waiters.removeAll()
    for waiter in pending { waiter.resume(returning: ()) }
  }

  func fail(_ error: Error) {
    guard settled == nil else { return }
    settled = .failure(error)
    let pending = Array(waiters.values)
    waiters.removeAll()
    for waiter in pending { waiter.resume(throwing: error) }
  }

  private func resumeWaiter(_ id: UUID, with error: Error) {
    guard let waiter = waiters.removeValue(forKey: id) else { return }
    waiter.resume(throwing: error)
  }

  func wait(timeoutSeconds: UInt64, stageProvider: (@Sendable () async -> String)? = nil) async throws {
    if let settled {
      try settled.get()
      return
    }
    let id = UUID()
    let timeoutTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: timeoutSeconds * 1_000_000_000)
      guard !Task.isCancelled else { return }
      let stage: String
      if let stageProvider {
        stage = await stageProvider()
      } else {
        stage = ""
      }
      let msg = stage.isEmpty
        ? "Muse 实时通道连接超时，请检查网络或代理设置。"
        : "Muse 实时通道连接超时（阶段：\(stage)），请检查网络或代理设置。"
      await self?.resumeWaiter(id, with: MuseError(message: msg))
    }
    defer { timeoutTask.cancel() }
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        if let settled {
          continuation.resume(with: settled)
        } else {
          waiters[id] = continuation
        }
      }
    } onCancel: {
      Task { await self.resumeWaiter(id, with: MuseError(message: "Muse 连接等待已取消，请重试。")) }
    }
  }
}

private actor MuseGatewayPool {
  private var gateways: [String: MusePersistentGateway] = [:]

  func gateway(for accountId: String) -> MusePersistentGateway {
    if let existing = gateways[accountId] { return existing }
    let created = MusePersistentGateway()
    gateways[accountId] = created
    return created
  }

  func reset(accountId: String) async {
    if let gw = gateways.removeValue(forKey: accountId) {
      await gw.disconnect(reason: "reset")
    }
  }

  func resetAll() async {
    let all = Array(gateways.values)
    gateways.removeAll()
    for gw in all {
      await gw.disconnect(reason: "proxy-updated")
    }
  }

  func probeAllOnForeground() async {
    let all = Array(gateways.values)
    await withTaskGroup(of: Void.self) { group in
      for gw in all {
        group.addTask { await gw.probeOnForeground() }
      }
    }
  }
}

private actor MusePersistentGateway {
  private static let maxChunkBytes = 65489
  private static let queryValueAllowed: CharacterSet = {
    var set = CharacterSet.alphanumerics
    set.insert(charactersIn: "-._~")
    return set
  }()

  private final class PendingStream {
    var status: Int?
    var body = Data()
    var lineBuffer = Data()
    var ackNotified = false
    let maxBodyBytes: Int
    let isSubscription: Bool
    let resolveOnFirstAck: Bool
    let isBidirectional: Bool
    let onLine: (@Sendable (String) -> Void)?
    let onAck: (@Sendable () -> Void)?
    let onBinaryChunk: (@Sendable (Data) -> Void)?
    let onClosed: (@Sendable (Error?) -> Void)?
    var finish: CheckedContinuation<(status: Int, data: Data), Error>?
    var timeoutTask: Task<Void, Never>?

    init(
      maxBodyBytes: Int = 4 * 1024 * 1024,
      isSubscription: Bool,
      resolveOnFirstAck: Bool,
      isBidirectional: Bool = false,
      onLine: (@Sendable (String) -> Void)?,
      onAck: (@Sendable () -> Void)?,
      onBinaryChunk: (@Sendable (Data) -> Void)? = nil,
      onClosed: (@Sendable (Error?) -> Void)? = nil,
      finish: CheckedContinuation<(status: Int, data: Data), Error>?
    ) {
      self.maxBodyBytes = maxBodyBytes
      self.isSubscription = isSubscription
      self.resolveOnFirstAck = resolveOnFirstAck
      self.isBidirectional = isBidirectional
      self.onLine = onLine
      self.onAck = onAck
      self.onBinaryChunk = onBinaryChunk
      self.onClosed = onClosed
      self.finish = finish
    }
  }

  private var socket: URLSessionWebSocketTask?
  private var session: URLSession?
  private var socketDelegate: MuseWebSocketDelegate?
  private var sendCipher: MuseCipher?
  private var recvCipher: MuseCipher?
  private var activeVmId: String?
  private var nextStreamId: UInt64 = 1
  private var streams: [UInt64: PendingStream] = [:]
  private var subscriptionStreams: [String: UInt64] = [:]
  private var assemblies: [UInt64: (total: Int, parts: [Int: Data])] = [:]
  private var readerTask: Task<Void, Never>?
  private var heartbeatTask: Task<Void, Never>?
  private var connectTask: Task<Void, Error>?
  private var connectStartedAt: Date?
  private var sendChain: Task<Void, Never>?
  private var lastActivityAt: Date = Date()
  private var generation: Int = 0
  private var connectStage: String = "准备连接"

  private static func encodeQueryValue(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: queryValueAllowed) ?? value
  }

  func currentConnectStage() -> String {
    connectStage
  }

  func updateConnectStage(_ stage: String) {
    connectStage = stage
  }

  private func setConnectStage(_ stage: String) {
    connectStage = stage
  }

  func isSocketAlive() -> Bool {
    guard socket != nil, sendCipher != nil, recvCipher != nil else { return false }
    return Date().timeIntervalSince(lastActivityAt) <= 75
  }

  func hasActiveSubscription(id: String) -> Bool {
    guard let streamId = subscriptionStreams[id] else { return false }
    guard socket != nil, streams[streamId] != nil else { return false }
    return Date().timeIntervalSince(lastActivityAt) <= 75
  }

  func cancelSubscription(id: String) {
    guard let streamId = subscriptionStreams.removeValue(forKey: id),
          let pending = streams.removeValue(forKey: streamId) else { return }
    pending.timeoutTask?.cancel()
    pending.timeoutTask = nil
    sendReset(streamId: streamId)
    let cont = pending.finish
    pending.finish = nil
    cont?.resume(throwing: MuseError(message: "Muse 订阅通道已关闭。"))
  }

  func disconnect(reason: String) {
    generation += 1
    let currentGen = generation
    let cancelConnect = reason == "reset" || reason == "proxy-updated" || reason == "connect-timeout" || reason == "unauthorized"
    let oldReader = readerTask
    let oldHeartbeat = heartbeatTask
    let oldConnect = cancelConnect ? connectTask : nil
    let oldSend = sendChain
    readerTask = nil
    heartbeatTask = nil
    if cancelConnect {
      connectTask = nil
      connectStartedAt = nil
    }
    sendChain = nil
    oldReader?.cancel()
    oldHeartbeat?.cancel()
    oldConnect?.cancel()
    oldSend?.cancel()
    let oldSocket = socket
    let oldSession = session
    socket = nil
    session = nil
    socketDelegate = nil
    sendCipher = nil
    recvCipher = nil
    activeVmId = nil
    assemblies.removeAll()
    subscriptionStreams.removeAll()
    let pendingList = Array(streams.values)
    streams.removeAll()
    oldSocket?.cancel(with: .goingAway, reason: nil)
    oldSession?.invalidateAndCancel()
    let err = MuseError(message: "Muse gateway disconnected (\(reason))")
    for pending in pendingList {
      pending.timeoutTask?.cancel()
      pending.timeoutTask = nil
      let cont = pending.finish
      pending.finish = nil
      if let cont {
        cont.resume(throwing: err)
      } else if pending.isBidirectional {
        pending.onClosed?(err)
      }
    }
    _ = currentGen
  }

  private func ensureConnected(
    socketUrl: URL,
    userAgent: String,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws {
    if !forceRefresh, socket != nil, sendCipher != nil, recvCipher != nil {
      if Date().timeIntervalSince(lastActivityAt) <= 75 {
        return
      }
      disconnect(reason: "idle-stale")
    }
    if let existingConnect = connectTask {
      let recentConnect = connectStartedAt.map { Date().timeIntervalSince($0) < 10 } ?? false
      if !forceRefresh || recentConnect {
        do {
          try await existingConnect.value
          return
        } catch is CancellationError {
          // Another caller reset the connection mid-flight; start fresh below if needed.
          if socket != nil, sendCipher != nil, recvCipher != nil { return }
        } catch {
          throw error
        }
      }
    }
    if forceRefresh {
      disconnect(reason: "force-refresh")
    }
    if let existingConnect = connectTask {
      do {
        try await existingConnect.value
        return
      } catch is CancellationError {
        if socket != nil, sendCipher != nil, recvCipher != nil { return }
      } catch {
        throw error
      }
    }
    let task = Task<Void, Error> {
      try await self.performConnect(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
    }
    connectTask = task
    connectStartedAt = Date()
    do {
      try await task.value
      if connectTask == task {
        connectTask = nil
        connectStartedAt = nil
      }
    } catch is CancellationError {
      if connectTask == task {
        connectTask = nil
        connectStartedAt = nil
      }
      throw MuseError(message: "Muse 网关连接已重置，请重试。")
    } catch {
      if connectTask == task {
        connectTask = nil
        connectStartedAt = nil
      }
      throw error
    }
  }

  private func performConnect(
    socketUrl: URL,
    userAgent: String,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws {
    connectStage = "唤醒并申请云端 VM"
    let ticket = try await fetchTicket(forceRefresh)
    var queryPairs = [
      "vm_id=\(Self.encodeQueryValue(ticket.vmId))",
      "auth_token=\(Self.encodeQueryValue(ticket.authToken))",
    ]
    if !ticket.notaryToken.isEmpty {
      queryPairs.append("notary_token=\(Self.encodeQueryValue(ticket.notaryToken))")
    }
    queryPairs.append("app_id=hatch-web")
    queryPairs.append("request_id=\(Self.encodeQueryValue(UUID().uuidString))")
    guard var components = URLComponents(url: socketUrl, resolvingAgainstBaseURL: false) else {
      throw MuseError(message: "Muse gateway URL is invalid")
    }
    components.percentEncodedQuery = queryPairs.joined(separator: "&")
    guard let requestUrl = components.url else {
      throw MuseError(message: "Muse gateway request URL is invalid")
    }
    var request = URLRequest(url: requestUrl)
    request.setValue("https://muse.ai", forHTTPHeaderField: "Origin")
    request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    request.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    connectStage = "建立 WebSocket 连接"
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    if #available(iOS 17.0, *) {
      configuration.proxyConfigurations = MuseProxySettings.configurations()
    }
    let session = URLSession(configuration: configuration)
    let socket = session.webSocketTask(with: request)
    socket.maximumMessageSize = 16 * 1024 * 1024
    let wsDelegate = MuseWebSocketDelegate(onOpen: { [weak self] in
      Task { await self?.setConnectStage("Noise 加密握手") }
    })
    socket.delegate = wsDelegate
    socket.resume()
    do {
      let pair = try await MuseNoiseHandshake(socket: socket, wsDelegate: wsDelegate).run(timeoutSeconds: 12)
      generation += 1
      let connGen = generation
      self.socket = socket
      self.session = session
      self.socketDelegate = wsDelegate
      self.sendCipher = pair.send
      self.recvCipher = pair.recv
      self.activeVmId = ticket.vmId
      self.nextStreamId = 1
      self.lastActivityAt = Date()
      self.connectStage = "已连接"
      self.sendChain?.cancel()
      self.sendChain = nil
      self.assemblies.removeAll()
      self.readerTask = Task { [weak self] in
        await self?.runReaderLoop(socket: socket, connectionGeneration: connGen)
      }
      self.heartbeatTask = Task { [weak self] in
        await self?.runHeartbeatLoop(connectionGeneration: connGen)
      }
    } catch {
      let snap = wsDelegate.snapshot()
      let httpStatus = (socket.response as? HTTPURLResponse)?.statusCode ?? snap.httpStatus
      socket.cancel(with: .goingAway, reason: nil)
      session.invalidateAndCancel()
      let nsError = error as NSError
      if httpStatus > 0 && (nsError.domain == NSURLErrorDomain || !snap.didOpen) {
        throw NSError(
          domain: "HermesMuse",
          code: httpStatus,
          userInfo: [
            NSLocalizedDescriptionKey: "Muse 网关握手被拒绝（HTTP \(httpStatus)）",
            "museHandshakeRejected": true,
          ]
        )
      }
      if snap.closeCode > 0 && snap.closeCode != URLSessionWebSocketTask.CloseCode.normalClosure.rawValue {
        let suffix = snap.closeReason.isEmpty ? "" : "：\(snap.closeReason)"
        throw NSError(
          domain: "HermesMuse",
          code: (snap.closeCode == 4001 || snap.closeCode == 4003 || snap.closeCode == 1008) ? 401 : 502,
          userInfo: [NSLocalizedDescriptionKey: "Muse 网关关闭了连接（code \(snap.closeCode)\(suffix)）"]
        )
      }
      if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorBadServerResponse {
        throw NSError(
          domain: "HermesMuse",
          code: 502,
          userInfo: [NSLocalizedDescriptionKey: "Muse 网关握手异常（-1011，云端环境可能仍在唤醒或被代理拦截）"]
        )
      }
      throw error
    }
  }

  private func runReaderLoop(socket: URLSessionWebSocketTask, connectionGeneration: Int) async {
    while !Task.isCancelled {
      do {
        let message = try await socket.receive()
        guard generation == connectionGeneration else { return }
        self.lastActivityAt = Date()
        guard case .data(let data) = message else { continue }
        try handleInboundEncrypted(data)
      } catch {
        guard generation == connectionGeneration else { return }
        failConnection(generation: connectionGeneration, error: error)
        return
      }
    }
  }

  func probeOnForeground() async {
    let currentGen = generation
    guard socket != nil, sendCipher != nil, recvCipher != nil else { return }
    if Date().timeIntervalSince(lastActivityAt) < 8 { return }
    do {
      _ = try await executeStreamOnActiveSocket(
        path: "/api/ping",
        method: "POST",
        body: "{\"presence\":\"visible\"}",
        timeoutSeconds: 4,
        isSubscription: false,
        resolveOnFirstAck: false,
        subscriptionId: nil,
        onAck: nil,
        onLine: nil
      )
    } catch {
      guard generation == currentGen else { return }
      failConnection(generation: currentGen, error: error)
    }
  }

  private func runHeartbeatLoop(connectionGeneration: Int) async {
    var consecutiveFailures = 0
    while !Task.isCancelled {
      let intervalNs: UInt64 = consecutiveFailures == 0 ? 30_000_000_000 : 3_000_000_000
      try? await Task.sleep(nanoseconds: intervalNs)
      guard !Task.isCancelled, generation == connectionGeneration, socket != nil else { return }
      do {
        _ = try await executeStreamOnActiveSocket(
          path: "/api/ping",
          method: "POST",
          body: "{\"presence\":\"visible\"}",
          timeoutSeconds: 10,
          isSubscription: false,
          resolveOnFirstAck: false,
          subscriptionId: nil,
          onAck: nil,
          onLine: nil
        )
        consecutiveFailures = 0
      } catch {
        guard generation == connectionGeneration else { return }
        if Date().timeIntervalSince(lastActivityAt) < 25 {
          consecutiveFailures = 0
          continue
        }
        consecutiveFailures += 1
        if consecutiveFailures >= 2 {
          failConnection(generation: connectionGeneration, error: error)
          return
        }
      }
    }
  }

  private func failConnection(generation expectedGen: Int, error: Error) {
    guard generation == expectedGen else { return }
    generation += 1
    let oldReader = readerTask
    let oldHeartbeat = heartbeatTask
    let oldSend = sendChain
    readerTask = nil
    heartbeatTask = nil
    sendChain = nil
    oldReader?.cancel()
    oldHeartbeat?.cancel()
    oldSend?.cancel()
    let oldSocket = socket
    let oldSession = session
    socket = nil
    session = nil
    socketDelegate = nil
    sendCipher = nil
    recvCipher = nil
    assemblies.removeAll()
    subscriptionStreams.removeAll()
    let pendingList = Array(streams.values)
    streams.removeAll()
    oldSocket?.cancel(with: .goingAway, reason: nil)
    oldSession?.invalidateAndCancel()
    for pending in pendingList {
      pending.timeoutTask?.cancel()
      pending.timeoutTask = nil
      let cont = pending.finish
      pending.finish = nil
      if let cont {
        cont.resume(throwing: error)
      } else if pending.isBidirectional {
        pending.onClosed?(error)
      }
    }
  }

  private func encryptFrames(serviceFrame: Data, serviceType: UInt64 = 0) throws -> [Data] {
    guard var cipher = sendCipher else { throw MuseError(message: "Muse gateway cipher unavailable") }
    let wrapped = (serviceType > 0 ? MuseProto.uint(1, serviceType) : Data()) + MuseProto.bytes(2, serviceFrame)
    let total = max(1, (wrapped.count + Self.maxChunkBytes - 1) / Self.maxChunkBytes)
    guard total <= 256 else { throw MuseError(message: "Muse request payload exceeded chunk limit") }
    let chunkId = UInt64.random(in: 1...UInt64.max)
    var frames: [Data] = []
    frames.reserveCapacity(total)
    for idx in 0..<total {
      let start = idx * Self.maxChunkBytes
      let end = min(wrapped.count, start + Self.maxChunkBytes)
      let part = wrapped.subdata(in: start..<end)
      let chunk = MuseProto.uint(1, chunkId) + MuseProto.uint(2, UInt64(idx)) + MuseProto.uint(3, UInt64(total)) + MuseProto.bytes(4, part)
      frames.append(try cipher.encrypt(chunk, aad: Data()))
    }
    sendCipher = cipher
    return frames
  }

  private func enqueueSend(_ frames: [Data], socket: URLSessionWebSocketTask, connectionGeneration: Int, streamId: UInt64?) {
    let previous = sendChain
    sendChain = Task { [weak self] in
      if let previous { await previous.value }
      guard !Task.isCancelled else { return }
      do {
        for frame in frames {
          try await socket.send(.data(frame))
        }
      } catch {
        // Sending failed after sendCipher advanced its nonce; tear down the socket so it reconnects cleanly.
        await self?.failConnection(generation: connectionGeneration, error: error)
        if let streamId {
          await self?.finishStream(streamId: streamId, error: error)
        }
      }
    }
  }

  private func sendReset(streamId: UInt64) {
    guard let socket else { return }
    let resetBody = MuseProto.uint(1, 1)
    let service = MuseProto.uint(1, streamId) + MuseProto.bytes(5, resetBody)
    guard let frames = try? encryptFrames(serviceFrame: service) else { return }
    enqueueSend(frames, socket: socket, connectionGeneration: generation, streamId: nil)
  }

  private func handleInboundEncrypted(_ data: Data) throws {
    guard var cipher = recvCipher else { throw MuseError(message: "Muse gateway receive cipher unavailable") }
    let plain = try cipher.decrypt(data, aad: Data())
    recvCipher = cipher

    let chunkFields = MuseProto.fields(plain)
    let chunkId = MuseProto.integer(chunkFields[1] ?? Data())
    let rawChunkIndex = MuseProto.integer(chunkFields[2] ?? Data())
    let rawChunkTotal = MuseProto.integer(chunkFields[3] ?? Data())
    guard rawChunkIndex <= UInt64(Int.max), rawChunkTotal <= UInt64(Int.max) else {
      throw MuseError(message: "Muse gateway returned invalid chunk indexes")
    }
    let chunkIndex = Int(rawChunkIndex)
    let chunkTotal = Int(rawChunkTotal)
    guard chunkTotal > 0, chunkTotal <= 256, chunkIndex >= 0, chunkIndex < chunkTotal, let chunkPayload = chunkFields[4] else {
      throw MuseError(message: "Muse gateway returned invalid chunk framing")
    }
    var wrapped = chunkPayload
    if chunkTotal > 1 {
      guard assemblies.count < 16 || assemblies[chunkId] != nil else {
        throw MuseError(message: "Muse gateway exceeded pending chunk limit")
      }
      var assembly = assemblies[chunkId] ?? (chunkTotal, [:])
      guard assembly.total == chunkTotal, assembly.parts[chunkIndex] == nil else {
        throw MuseError(message: "Muse gateway sent inconsistent chunks")
      }
      assembly.parts[chunkIndex] = chunkPayload
      assemblies[chunkId] = assembly
      guard assembly.parts.count == chunkTotal else { return }
      wrapped = (0..<chunkTotal).reduce(into: Data()) { result, index in
        result.append(assembly.parts[index] ?? Data())
      }
      assemblies.removeValue(forKey: chunkId)
      guard wrapped.count <= 16 * 1024 * 1024 else {
        throw MuseError(message: "Muse gateway chunk assembly exceeded 16 MiB")
      }
    }
    let envelope = MuseProto.fields(wrapped)
    guard let responsePayload = envelope[1] else { return }
    // Canonical Muse ServiceResponse puts ServiceFrame directly in field 1 (matching transport.ts).
    // Keep a safe fallback for legacy double-wrapped frames where fields 3/4/5 live one level deeper.
    var serviceFrame = MuseProto.fields(responsePayload)
    if serviceFrame[3] == nil && serviceFrame[4] == nil && serviceFrame[5] == nil,
       let nestedFrameData = serviceFrame[1], nestedFrameData.count > 2 {
      let nestedFrame = MuseProto.fields(nestedFrameData)
      if nestedFrame[3] != nil || nestedFrame[4] != nil || nestedFrame[5] != nil {
        serviceFrame = nestedFrame
      }
    }
    let streamId = MuseProto.integer(serviceFrame[1] ?? Data())
    guard let pending = streams[streamId] else { return }

    if let responseData = serviceFrame[3] {
      let responseFields = MuseProto.fields(responseData)
      let status = Int(MuseProto.integer(responseFields[1] ?? Data()))
      pending.status = status
      if pending.isBidirectional {
        if status >= 200 && status < 300 {
          if !pending.ackNotified {
            pending.ackNotified = true
            pending.timeoutTask?.cancel()
            pending.timeoutTask = nil
            let cont = pending.finish
            pending.finish = nil
            cont?.resume(returning: (status, Data()))
          }
          if let raw = responseFields[3], !raw.isEmpty {
            pending.onBinaryChunk?(raw)
          }
          if MuseProto.integer(responseFields[4] ?? Data()) != 0 {
            streams.removeValue(forKey: streamId)
            pending.onClosed?(nil)
          }
        } else {
          finishStream(streamId: streamId, error: NSError(domain: "HermesMuse", code: status > 0 ? status : 502, userInfo: [NSLocalizedDescriptionKey: "Muse 云端浏览器流打开失败（HTTP \(status)）"]))
        }
        return
      }
      if let raw = responseFields[3], !raw.isEmpty {
        if !pending.isSubscription {
          guard raw.count <= pending.maxBodyBytes - pending.body.count else {
            finishStream(streamId: streamId, error: MuseError(message: "Muse gateway response exceeded limit"))
            return
          }
          pending.body.append(raw)
        }
        if pending.onLine != nil || pending.isSubscription || pending.resolveOnFirstAck {
          processChunkLines(raw, streamId: streamId, pending: pending)
        }
      }
      if pending.isSubscription && !pending.ackNotified && streams[streamId] != nil {
        if status >= 200 && status < 300 {
          pending.ackNotified = true
          pending.onAck?()
        } else {
          finishStream(streamId: streamId, error: NSError(domain: "HermesMuse", code: status > 0 ? status : 502, userInfo: [NSLocalizedDescriptionKey: "Muse 订阅通道被拒绝（HTTP \(status)）"]))
          return
        }
      }
      if pending.resolveOnFirstAck && (status < 200 || status >= 300) && streams[streamId] != nil && MuseProto.integer(responseFields[4] ?? Data()) == 0 {
        let bodyText = String(data: pending.body, encoding: .utf8) ?? "{}"
        resolveStreamAck(streamId: streamId, pending: pending, status: status, body: bodyText)
      }
      if MuseProto.integer(responseFields[4] ?? Data()) != 0 {
        finishStream(streamId: streamId, error: nil)
      }
    } else if let bodyChunk = serviceFrame[4] {
      let bodyFields = MuseProto.fields(bodyChunk)
      if pending.isBidirectional {
        if let bytes = bodyFields[1], !bytes.isEmpty {
          pending.onBinaryChunk?(bytes)
        }
        if MuseProto.integer(bodyFields[2] ?? Data()) != 0 {
          streams.removeValue(forKey: streamId)
          pending.onClosed?(nil)
        }
        return
      }
      if let bytes = bodyFields[1], !bytes.isEmpty {
        if !pending.isSubscription && !pending.resolveOnFirstAck {
          guard bytes.count <= pending.maxBodyBytes - pending.body.count else {
            finishStream(streamId: streamId, error: MuseError(message: "Muse gateway response exceeded limit"))
            return
          }
          pending.body.append(bytes)
        } else if pending.resolveOnFirstAck && !pending.ackNotified && pending.body.count < 512 * 1024 {
          pending.body.append(bytes)
        }
        if pending.onLine != nil || pending.isSubscription || pending.resolveOnFirstAck {
          processChunkLines(bytes, streamId: streamId, pending: pending)
        }
      }
      if MuseProto.integer(bodyFields[2] ?? Data()) != 0 {
        finishStream(streamId: streamId, error: nil)
      }
    } else if serviceFrame[5] != nil {
      finishStream(streamId: streamId, error: MuseError(message: "Muse gateway reset the request stream"))
    }
  }

  private func resolveStreamAck(streamId: UInt64, pending: PendingStream, status: Int, body: String) {
    pending.ackNotified = true
    pending.timeoutTask?.cancel()
    // Keep /chat/stream open in background to continue relaying NDJSON events until endBody,
    // with a 5-minute safety ceiling so an abandoned stream cannot linger forever.
    pending.timeoutTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 300_000_000_000)
      guard !Task.isCancelled else { return }
      await self?.cleanupIdlePostAckStream(streamId: streamId)
    }
    let cont = pending.finish
    pending.finish = nil
    cont?.resume(returning: (status, Data(body.utf8)))
  }

  private func cleanupIdlePostAckStream(streamId: UInt64) {
    guard let pending = streams.removeValue(forKey: streamId) else { return }
    pending.timeoutTask?.cancel()
    pending.timeoutTask = nil
    sendReset(streamId: streamId)
  }

  private func processChunkLines(_ data: Data, streamId: UInt64, pending: PendingStream) {
    let lines = Self.extractLines(data, buffer: &pending.lineBuffer)
    for line in lines {
      guard streams[streamId] != nil else { return }
      processSingleLine(line, streamId: streamId, pending: pending)
    }
  }

  private func processSingleLine(_ line: String, streamId: UInt64, pending: PendingStream) {
    if (pending.isSubscription || pending.resolveOnFirstAck),
       let jsonData = line.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any] {
      let type = (obj["type"] as? String) ?? ""
      if type != "event" {
        if pending.isSubscription {
          let failed = (obj["ok"] as? Bool == false) || (obj["success"] as? Bool == false)
          if failed {
            let errObj = obj["error"] as? [String: Any]
            let msg = (errObj?["message"] as? String) ?? (obj["error"] as? String) ?? (obj["message"] as? String) ?? "Muse 订阅请求被拒绝"
            finishStream(streamId: streamId, error: NSError(domain: "HermesMuse", code: pending.status ?? 400, userInfo: [NSLocalizedDescriptionKey: msg]))
            return
          }
          if !pending.ackNotified {
            pending.ackNotified = true
            pending.onAck?()
          }
        } else if pending.resolveOnFirstAck && !pending.ackNotified {
          pending.onLine?(line)
          resolveStreamAck(streamId: streamId, pending: pending, status: pending.status ?? 200, body: line)
          return
        }
      }
    }
    pending.onLine?(line)
  }

  private func finishStream(streamId: UInt64, error: Error?) {
    guard let pending = streams.removeValue(forKey: streamId) else { return }
    pending.timeoutTask?.cancel()
    pending.timeoutTask = nil
    for (subId, mapped) in subscriptionStreams where mapped == streamId {
      subscriptionStreams.removeValue(forKey: subId)
    }
    let cont = pending.finish
    pending.finish = nil
    if let error {
      if let cont {
        cont.resume(throwing: error)
      } else if pending.isBidirectional {
        pending.onClosed?(error)
      }
      return
    }
    if pending.isBidirectional {
      if let cont {
        cont.resume(returning: (pending.status ?? 200, Data()))
      }
      pending.onClosed?(nil)
      return
    }
    let tail = String(decoding: pending.lineBuffer, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    pending.lineBuffer.removeAll()
    if !tail.isEmpty { pending.onLine?(tail) }
    guard let status = pending.status else {
      cont?.resume(throwing: MuseError(message: "Muse gateway ended without response headers"))
      return
    }
    cont?.resume(returning: (status, pending.body))
  }

  private func cancelTimedOutStream(streamId: UInt64, message: String) {
    guard let pending = streams.removeValue(forKey: streamId) else { return }
    pending.timeoutTask?.cancel()
    pending.timeoutTask = nil
    for (subId, mapped) in subscriptionStreams where mapped == streamId {
      subscriptionStreams.removeValue(forKey: subId)
    }
    sendReset(streamId: streamId)
    let cont = pending.finish
    pending.finish = nil
    cont?.resume(throwing: MuseError(message: message))
  }

  private func executeStreamOnActiveSocket(
    path: String,
    method: String,
    body: String,
    timeoutSeconds: UInt64?,
    serviceType: UInt64 = 0,
    maxBodyBytes: Int = 4 * 1024 * 1024,
    isSubscription: Bool,
    resolveOnFirstAck: Bool,
    isBidirectional: Bool = false,
    subscriptionId: String?,
    onAck: (@Sendable () -> Void)?,
    onLine: (@Sendable (String) -> Void)?,
    onBinaryChunk: (@Sendable (Data) -> Void)? = nil,
    onClosed: (@Sendable (Error?) -> Void)? = nil,
    assignedStreamId: (@Sendable (UInt64) -> Void)? = nil
  ) async throws -> (status: Int, data: Data) {
    guard let socket else { throw MuseError(message: "Muse gateway is not connected") }
    let streamId = nextStreamId
    nextStreamId += 1
    assignedStreamId?(streamId)
    let upperMethod = method.uppercased()
    let omitBody = isBidirectional || upperMethod == "GET" || body.isEmpty
    let headers = [
      omitBody ? Data() : MuseProto.bytes(3, MuseProto.bytes(1, Data("Content-Type".utf8)) + MuseProto.bytes(2, Data("application/json".utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("x-request-id".utf8)) + MuseProto.bytes(2, Data(UUID().uuidString.utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("x-app-id".utf8)) + MuseProto.bytes(2, Data("hatch-web".utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("Accept-Language".utf8)) + MuseProto.bytes(2, Data("en-US".utf8)))
    ].reduce(Data(), +)
    let request = MuseProto.bytes(1, Data(upperMethod.utf8)) + MuseProto.bytes(2, Data(path.utf8)) + headers + (omitBody ? Data() : MuseProto.bytes(4, Data(body.utf8))) + MuseProto.bool(5, isBidirectional ? false : true)
    let service = MuseProto.uint(1, streamId) + MuseProto.bytes(2, request)
    let frames = try encryptFrames(serviceFrame: service, serviceType: serviceType)
    let connGen = generation

    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<(status: Int, data: Data), Error>) in
        let pending = PendingStream(
          maxBodyBytes: maxBodyBytes,
          isSubscription: isSubscription,
          resolveOnFirstAck: resolveOnFirstAck,
          isBidirectional: isBidirectional,
          onLine: onLine,
          onAck: onAck,
          onBinaryChunk: onBinaryChunk,
          onClosed: onClosed,
          finish: continuation
        )
        if let timeoutSeconds {
          pending.timeoutTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: timeoutSeconds * 1_000_000_000)
            guard !Task.isCancelled else { return }
            await self?.cancelTimedOutStream(streamId: streamId, message: "Muse gateway response timed out (\(path))")
          }
        }
        self.streams[streamId] = pending
        if let subscriptionId {
          self.subscriptionStreams[subscriptionId] = streamId
        }
        self.enqueueSend(frames, socket: socket, connectionGeneration: connGen, streamId: streamId)
      }
    } onCancel: {
      Task { await self.cancelTimedOutStream(streamId: streamId, message: "Muse request cancelled") }
    }
  }

  func openBidirectionalStream(
    socketUrl: URL,
    userAgent: String,
    path: String,
    method: String,
    serviceType: UInt64 = 0,
    timeoutSeconds: UInt64 = 30,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void,
    onBinaryChunk: @escaping @Sendable (Data) -> Void,
    onClosed: @escaping @Sendable (Error?) -> Void
  ) async throws -> UInt64 {
    if forceRefresh {
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: true, fetchTicket: fetchTicket)
    } else {
      try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, fetchTicket: fetchTicket, onWake: onWake)
    }
    var capturedId: UInt64 = 0
    _ = try await executeStreamOnActiveSocket(
      path: path,
      method: method,
      body: "",
      timeoutSeconds: timeoutSeconds,
      serviceType: serviceType,
      maxBodyBytes: 0,
      isSubscription: false,
      resolveOnFirstAck: false,
      isBidirectional: true,
      subscriptionId: nil,
      onAck: nil,
      onLine: nil,
      onBinaryChunk: onBinaryChunk,
      onClosed: onClosed,
      assignedStreamId: { capturedId = $0 }
    )
    return capturedId
  }

  func sendStreamChunk(streamId: UInt64, data: Data, endBody: Bool = false, serviceType: UInt64 = 0) throws {
    guard let socket, streams[streamId] != nil else {
      throw MuseError(message: "Muse gateway stream is closed")
    }
    let bodyChunk = MuseProto.bytes(1, data) + (endBody ? MuseProto.bool(2, true) : Data())
    let service = MuseProto.uint(1, streamId) + MuseProto.bytes(4, bodyChunk)
    let frames = try encryptFrames(serviceFrame: service, serviceType: serviceType)
    enqueueSend(frames, socket: socket, connectionGeneration: generation, streamId: nil)
  }

  func closeBidirectionalStream(streamId: UInt64) {
    guard streams.removeValue(forKey: streamId) != nil else { return }
    sendReset(streamId: streamId)
  }

  func unaryRequestRaw(
    socketUrl: URL,
    userAgent: String,
    path: String,
    method: String,
    body: String,
    timeoutSeconds: UInt64,
    maxBodyBytes: Int = 15 * 1024 * 1024,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws -> (status: Int, data: Data) {
    try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
    return try await executeStreamOnActiveSocket(
      path: path,
      method: method,
      body: body,
      timeoutSeconds: timeoutSeconds,
      maxBodyBytes: maxBodyBytes,
      isSubscription: false,
      resolveOnFirstAck: false,
      subscriptionId: nil,
      onAck: nil,
      onLine: nil
    )
  }

  func unaryRequest(
    socketUrl: URL,
    userAgent: String,
    path: String,
    method: String,
    body: String,
    timeoutSeconds: UInt64,
    serviceType: UInt64 = 0,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onLine: (@Sendable (String) -> Void)?
  ) async throws -> (status: Int, body: String) {
    try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
    let result = try await executeStreamOnActiveSocket(
      path: path,
      method: method,
      body: body,
      timeoutSeconds: timeoutSeconds,
      serviceType: serviceType,
      isSubscription: false,
      resolveOnFirstAck: false,
      subscriptionId: nil,
      onAck: nil,
      onLine: onLine
    )
    return (result.status, String(data: result.data, encoding: .utf8) ?? "{}")
  }

  private func connectWithAutoRefresh(
    socketUrl: URL,
    userAgent: String,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void
  ) async throws {
    do {
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: false, fetchTicket: fetchTicket)
    } catch {
      let nsError = error as NSError
      let handshakeRejected = (nsError.userInfo["museHandshakeRejected"] as? Bool) == true
      if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !handshakeRejected) {
        throw error
      }
      if !handshakeRejected {
        await onWake(activeVmId)
        try? await Task.sleep(nanoseconds: 800_000_000)
      }
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, forceRefresh: true, fetchTicket: fetchTicket)
    }
  }

  func streamRequest(
    socketUrl: URL,
    userAgent: String,
    path: String,
    method: String,
    body: String,
    ackTimeoutSeconds: UInt64,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void,
    onLine: @escaping @Sendable (String) -> Void
  ) async throws -> (status: Int, body: String) {
    try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, fetchTicket: fetchTicket, onWake: onWake)
    let result = try await executeStreamOnActiveSocket(
      path: path,
      method: method,
      body: body,
      timeoutSeconds: ackTimeoutSeconds,
      isSubscription: false,
      resolveOnFirstAck: true,
      subscriptionId: nil,
      onAck: nil,
      onLine: onLine
    )
    return (result.status, String(data: result.data, encoding: .utf8) ?? "{}")
  }

  func subscribe(
    id: String,
    socketUrl: URL,
    userAgent: String,
    path: String,
    body: String,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void,
    onSubscribed: @escaping @Sendable () -> Void,
    onLine: @escaping @Sendable (String) -> Void
  ) async throws {
    try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, fetchTicket: fetchTicket, onWake: onWake)
    connectStage = "订阅实时消息通道"
    _ = try await executeStreamOnActiveSocket(
      path: path,
      method: "POST",
      body: body,
      timeoutSeconds: nil,
      isSubscription: true,
      resolveOnFirstAck: false,
      subscriptionId: id,
      onAck: onSubscribed,
      onLine: onLine
    )
  }

  private static func extractLines(_ data: Data, buffer: inout Data) -> [String] {
    var out: [String] = []
    buffer.append(data)
    while let newline = buffer.firstIndex(of: 0x0a) {
      let line = String(decoding: buffer[..<newline], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      buffer.removeSubrange(buffer.startIndex..<buffer.index(after: newline))
      if !line.isEmpty { out.append(line) }
    }
    return out
  }
}

private struct MuseNoiseHandshake: @unchecked Sendable {
  let socket: URLSessionWebSocketTask
  let wsDelegate: MuseWebSocketDelegate
  private static func isOwnerRvChallenge(_ payload: Data) -> Bool {
    let fields = MuseProto.fields(payload)
    guard let att = fields[1], !att.isEmpty,
          let stateData = fields[2],
          let nonce = fields[3], nonce.count == 32 else { return false }
    let state = MuseProto.integer(stateData)
    return state == 1 || state == 2
  }
  func run(timeoutSeconds: UInt64 = 12) async throws -> (send: MuseCipher, recv: MuseCipher) {
    let socket = self.socket
    let timer = MuseTimeoutFlag()
    let timeoutTask = Task {
      try? await Task.sleep(nanoseconds: timeoutSeconds * 1_000_000_000)
      guard !Task.isCancelled else { return }
      await timer.markTimedOut()
      socket.cancel(with: .goingAway, reason: nil)
    }
    defer { timeoutTask.cancel() }
    do {
      var state = MuseNoiseState()
      let ephemeral = Curve25519.KeyAgreement.PrivateKey(); state.e = ephemeral
      let freshness = MuseProto.bytes(1, Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
      let msg1 = try state.writeMessage1(ephemeral.publicKey.rawRepresentation, payload: freshness)
      try await socket.send(.data(msg1))
      guard case .data(let data2) = try await socket.receive() else { throw MuseError(message: "Muse handshake returned text") }
      let payload2 = try state.readMessage2(data2)
      if Self.isOwnerRvChallenge(payload2) {
        throw NSError(
          domain: "HermesMuse",
          code: 412,
          userInfo: [NSLocalizedDescriptionKey: "Muse CVM verification required (owner_rv). Open Muse web in Account Management once to complete verification."]
        )
      }
      let msg3 = try state.writeMessage3(Data())
      try await socket.send(.data(msg3))
      let pair = state.split(); return (pair.0, pair.1)
    } catch {
      if await timer.didTimeOut() {
        let snap = wsDelegate.snapshot()
        if !snap.didOpen {
          let detail = snap.httpStatus > 0 ? "（HTTP \(snap.httpStatus)）" : ""
          throw MuseError(message: "Muse WebSocket 连接超时（\(timeoutSeconds)s\(detail)），请检查网络或代理是否放行 metaaivm.com。")
        }
        throw MuseError(message: "Muse 网关 Noise 握手超时（\(timeoutSeconds)s），请检查代理或重试。")
      }
      throw error
    }
  }
}

private struct MuseNoiseState {
  var h: Data
  var ck: Data
  var cipher = MuseCipher()
  var e: Curve25519.KeyAgreement.PrivateKey?
  var re: Data?
  var rs: Data?
  var phase = 1
  static let protocolName = "Noise_XX_25519_AESGCM_SHA256"
  init() {
    let padded = Data((MuseNoiseState.protocolName + String(repeating: "\0", count: 32 - MuseNoiseState.protocolName.count)).utf8)
    h = padded
    ck = padded
    mixHash(Data())
  }
  mutating func mixHash(_ data: Data) { h = Data(SHA256.hash(data: h + data)) }
  mutating func mixKey(_ data: Data) { let pair = MuseCrypto.hkdf2(ck: ck, ikm: data); ck = pair.0; cipher = MuseCipher(key: pair.1) }
  mutating func encrypt(_ data: Data) throws -> Data { let out = try cipher.encrypt(data, aad: h); mixHash(out); return out }
  mutating func decrypt(_ data: Data) throws -> Data { let out = try cipher.decrypt(data, aad: h); mixHash(data); return out }
  mutating func writeMessage1(_ publicKey: Data, payload: Data) throws -> Data {
    mixHash(publicKey)
    return publicKey + (try encrypt(payload))
  }
  mutating func readMessage2(_ data: Data) throws -> Data {
    guard data.count >= 96, let e else { throw MuseError(message: "Muse handshake message 2 is invalid") }
    let remoteEphemeral = data.subdata(in: 0..<32)
    re = remoteEphemeral
    mixHash(remoteEphemeral)
    mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: remoteEphemeral))))
    let decryptedStatic = try decrypt(data.subdata(in: 32..<80))
    guard decryptedStatic.count == 32 else { throw MuseError(message: "Muse static key is invalid") }
    rs = decryptedStatic
    mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: decryptedStatic))))
    phase = 2
    return try decrypt(data.subdata(in: 80..<data.count))
  }
  mutating func writeMessage3(_ payload: Data) throws -> Data {
    guard phase == 2, e != nil, let re else { throw MuseError(message: "Muse handshake phase error") }
    let s = Curve25519.KeyAgreement.PrivateKey(); let c1 = try encrypt(s.publicKey.rawRepresentation)
    mixKey(MuseCrypto.secret(try s.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: re))))
    phase = 3; return c1 + (try encrypt(payload))
  }
  mutating func split() -> (MuseCipher, MuseCipher) { let pair = MuseCrypto.hkdf2(ck: ck, ikm: Data()); return (MuseCipher(key: pair.0), MuseCipher(key: pair.1)) }
}

private struct MuseCipher: Sendable {
  var key: Data?; var nonce: UInt64 = 0
  init(key: Data? = nil) { self.key = key }
  mutating func encrypt(_ data: Data, aad: Data) throws -> Data {
    guard let key else { return data }
    let box = try AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: MuseCrypto.nonce(nonce)), authenticating: aad)
    nonce += 1
    return box.ciphertext + box.tag
  }
  mutating func decrypt(_ data: Data, aad: Data) throws -> Data {
    guard let key else { return data }; guard data.count >= 16 else { throw MuseError(message: "Muse ciphertext is truncated") }; let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: MuseCrypto.nonce(nonce)), ciphertext: data.dropLast(16), tag: data.suffix(16)); nonce += 1; return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad)
  }
}

private enum MuseCrypto {
  static func secret(_ value: SharedSecret) -> Data { value.withUnsafeBytes { Data($0) } }
  static func nonce(_ value: UInt64) -> Data { var data = Data(repeating: 0, count: 12); var n = value.bigEndian; withUnsafeBytes(of: &n) { data.replaceSubrange(4..<12, with: $0) }; return data }
  static func hkdf2(ck: Data, ikm: Data) -> (Data, Data) { let temp = Data(HMAC<SHA256>.authenticationCode(for: ikm, using: SymmetricKey(data: ck))); let one = Data(HMAC<SHA256>.authenticationCode(for: Data([1]), using: SymmetricKey(data: temp))); let two = Data(HMAC<SHA256>.authenticationCode(for: one + Data([2]), using: SymmetricKey(data: temp))); return (one, two) }
}

private struct MuseError: LocalizedError, Sendable { let message: String; var errorDescription: String? { message } }

private enum MuseProto {
  static func varint(_ value: UInt64) -> Data { var v = value; var out = Data(); repeat { out.append(UInt8(v & 0x7f) | (v > 0x7f ? 0x80 : 0)); v >>= 7 } while v > 0; return out }
  static func uint(_ field: UInt64, _ value: UInt64) -> Data { var out = varint(field << 3); out.append(varint(value)); return out }
  static func bool(_ field: UInt64, _ value: Bool) -> Data { uint(field, value ? 1 : 0) }
  static func bytes(_ field: UInt64, _ value: Data) -> Data { var out = varint((field << 3) | 2); out.append(varint(UInt64(value.count))); out.append(value); return out }
  static func fields(_ data: Data) -> [Int: Data] {
    var index = 0
    var out: [Int: Data] = [:]
    while index < data.count {
      guard let key = readVarint(data, &index), key >> 3 <= UInt64(Int.max) else { break }
      let field = Int(key >> 3)
      switch key & 7 {
      case 0:
        guard let value = readVarint(data, &index) else { return out }
        out[field] = varint(value)
      case 1:
        guard index + 8 <= data.count else { return out }
        out[field] = data.subdata(in: index..<(index + 8))
        index += 8
      case 2:
        guard let rawLength = readVarint(data, &index), rawLength <= UInt64(data.count - index) else { return out }
        let length = Int(rawLength)
        out[field] = data.subdata(in: index..<(index + length))
        index += length
      case 5:
        guard index + 4 <= data.count else { return out }
        out[field] = data.subdata(in: index..<(index + 4))
        index += 4
      default:
        return out
      }
    }
    return out
  }
  static func integer(_ data: Data) -> UInt64 { var index = 0; return readVarint(data, &index) ?? 0 }
  private static func readVarint(_ data: Data, _ index: inout Int) -> UInt64? {
    var value: UInt64 = 0
    for byteIndex in 0..<10 {
      guard index < data.count else { return nil }
      let byte = data[index]
      index += 1
      if byteIndex == 9 && byte > 1 { return nil }
      value |= UInt64(byte & 0x7f) << UInt64(byteIndex * 7)
      if byte & 0x80 == 0 { return value }
    }
    return nil
  }
}
