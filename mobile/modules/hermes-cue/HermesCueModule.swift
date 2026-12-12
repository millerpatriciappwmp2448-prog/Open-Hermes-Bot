import AuthenticationServices
import ExpoModulesCore
import Foundation
import Network
import Security
import UIKit
import WebKit

enum CueProxySettings {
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
    var proxy = scheme == "socks5" ? ProxyConfiguration(socksv5Proxy: endpoint) : ProxyConfiguration(httpCONNECTProxy: endpoint)
    let username = defaults.string(forKey: usernameKey) ?? ""
    let password = defaults.string(forKey: passwordKey) ?? ""
    if !username.isEmpty {
      proxy.applyCredential(username: username, password: password)
    }
    return [proxy]
  }
}

@MainActor
enum CueWebsiteDataStoreRegistry {
  private static var cache: [UUID: WKWebsiteDataStore] = [:]

  static func store(for identifier: UUID) -> WKWebsiteDataStore {
    if let existing = cache[identifier] {
      if #available(iOS 17.0, *) {
        existing.proxyConfigurations = CueProxySettings.configurations()
      }
      return existing
    }
    let created = WKWebsiteDataStore(forIdentifier: identifier)
    if #available(iOS 17.0, *) {
      created.proxyConfigurations = CueProxySettings.configurations()
    }
    cache[identifier] = created
    return created
  }

  static func applyProxyToCachedStores() {
    guard #available(iOS 17.0, *) else { return }
    let configs = CueProxySettings.configurations()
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

private final class CueAccountWebView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  let onNavigation = EventDispatcher()
  let onOpenWindow = EventDispatcher()
  let onProgress = EventDispatcher()
  let onError = EventDispatcher()
  let onLoadEnd = EventDispatcher()
  var storeId = ""
  var sourceUrl = ""
  var allowedHosts: [String] = []
  var backSignal = 0
  var forwardSignal = 0
  var reloadSignal = 0
  var closePopupSignal = 0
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

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
    popupViews.values.forEach { $0.frame = bounds }
  }

  @MainActor
  private static func safariUserAgent() -> String {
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
    guard !storeId.isEmpty, UUID(uuidString: storeId) != nil, !sourceUrl.isEmpty else { return }
    if webView == nil || loadedStoreId != storeId {
      for popup in popupViews.values {
        popup.stopLoading()
        popup.removeFromSuperview()
      }
      popupViews.removeAll()
      progressObservation?.invalidate()
      loadingObservation?.invalidate()
      urlObservation?.invalidate()
      webView?.stopLoading()
      webView?.removeFromSuperview()
      let configuration = WKWebViewConfiguration()
      guard let identifier = UUID(uuidString: storeId) else { return }
      configuration.websiteDataStore = CueWebsiteDataStoreRegistry.store(for: identifier)
      configuration.limitsNavigationsToAppBoundDomains = false
      configuration.defaultWebpagePreferences.allowsContentJavaScript = true
      configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
      configuration.allowsInlineMediaPlayback = true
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
      lastBackSignal = backSignal
      lastForwardSignal = forwardSignal
      lastReloadSignal = reloadSignal
      lastClosePopupSignal = closePopupSignal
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
    guard requestedSourceUrl != sourceUrl, let url = URL(string: sourceUrl) else { return }
    requestedSourceUrl = sourceUrl
    webView?.load(URLRequest(url: url))
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if navigationAction.targetFrame?.isMainFrame == false {
      decisionHandler(.allow)
      return
    }
    if let url = navigationAction.request.url, url.scheme?.lowercased() == "cuedev" {
      captureCueCallbackUrl(url, in: webView)
      decisionHandler(.cancel)
      return
    }
    guard let url = navigationAction.request.url, isAllowedMainFrame(url) else {
      decisionHandler(.cancel)
      return
    }
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView, pendingUrl: url)
    decisionHandler(.allow)
  }

  private func captureCueCallbackUrl(_ url: URL, in webView: WKWebView) {
    guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
    let route = "\(components.host ?? "")\(components.path)".trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
    guard route == "oauth/desktop-callback",
          let token = components.queryItems?.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines),
          !token.isEmpty,
          token.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else { return }
    let expiry = Date().addingTimeInterval(60 * 60 * 24 * 30)
    let entries: [(String, String)] = [("cue_session_id", ".cue.im"), ("session_id", ".manus.im")]
    for (name, domain) in entries {
      if let cookie = HTTPCookie(properties: [.domain: domain, .path: "/", .name: name, .value: token, .secure: "TRUE", .expires: expiry]) {
        webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie, completionHandler: nil)
      }
    }
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard navigationAction.targetFrame?.isMainFrame != true else { return nil }
    guard let url = navigationAction.request.url ?? URL(string: "about:blank") else { return nil }
    guard isAllowedMainFrame(url) else { return nil }
    onOpenWindow(["url": url.absoluteString])
    guard let identifier = UUID(uuidString: storeId),
          configuration.websiteDataStore.identifier == identifier else { return nil }
    let popup = WKWebView(frame: bounds, configuration: configuration)
    if #available(iOS 16.4, *) { popup.isInspectable = true }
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

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
    onLoadEnd([:])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    report(error)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    report(error)
  }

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

@MainActor
private final class CueWebAuthPresentationContext: NSObject, ASWebAuthenticationPresentationContextProviding {
  static var activeSession: ASWebAuthenticationSession?
  static var activeContext: CueWebAuthPresentationContext?

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    if let window = activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first {
      return window
    }
    return ASPresentationAnchor()
  }
}

private actor CueCookieMutationGate {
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

private enum CueAccountIdentityCheck {
  case matching
  case mismatched
  case rejected
  case inconclusive
}

private final class CueWebSocketDelegate: NSObject, URLSessionWebSocketDelegate {
  var onOpen: ((URLSessionWebSocketTask) -> Void)?
  var onClose: ((URLSessionWebSocketTask, URLSessionWebSocketTask.CloseCode) -> Void)?

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
    onOpen?(webSocketTask)
  }

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
    onClose?(webSocketTask, closeCode)
  }
}

public final class HermesCueModule: Module {
  private let cookieMutationGate = CueCookieMutationGate()
  private let lock = NSLock()
  private var activeAccountId: String?
  private var activeLoginStoreId: String?
  private var directSessionTokens: [String: String] = [:]
  private var sockets: [String: URLSessionWebSocketTask] = [:]
  private var socketSessions: [ObjectIdentifier: String] = [:]
  private var socketTokens: [ObjectIdentifier: String] = [:]
  private var socketReady: Set<String> = []
  private var foregroundObserver: NSObjectProtocol?
  private var pathMonitor: NWPathMonitor?
  private let pathMonitorQueue = DispatchQueue(label: "hermes.cue.network.path")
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
  private lazy var socketDelegate: CueWebSocketDelegate = {
    let delegate = CueWebSocketDelegate()
    delegate.onOpen = { [weak self] task in self?.handleSocketDidOpen(task) }
    delegate.onClose = { [weak self] task, closeCode in self?.handleSocketDidClose(task, closeCode: closeCode) }
    return delegate
  }()
  private static func configureEphemeralTransport(_ configuration: URLSessionConfiguration) {
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 30
    configuration.multipathServiceType = .handover
    if #available(iOS 17.0, *) {
      configuration.proxyConfigurations = CueProxySettings.configurations()
    }
  }
  private lazy var accountSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    Self.configureEphemeralTransport(configuration)
    return URLSession(configuration: configuration)
  }()
  private lazy var socketSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    Self.configureEphemeralTransport(configuration)
    return URLSession(configuration: configuration, delegate: socketDelegate, delegateQueue: nil)
  }()

  private func rebuildNetworkSessions() {
    stopAllSockets()
    let accountConfig = URLSessionConfiguration.ephemeral
    accountConfig.httpCookieStorage = nil
    accountConfig.httpShouldSetCookies = false
    Self.configureEphemeralTransport(accountConfig)
    let oldAccount = accountSession
    accountSession = URLSession(configuration: accountConfig)
    oldAccount.finishTasksAndInvalidate()

    let socketConfig = URLSessionConfiguration.ephemeral
    socketConfig.httpCookieStorage = nil
    socketConfig.httpShouldSetCookies = false
    Self.configureEphemeralTransport(socketConfig)
    let oldSocket = socketSession
    socketSession = URLSession(configuration: socketConfig, delegate: socketDelegate, delegateQueue: nil)
    oldSocket.finishTasksAndInvalidate()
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
        self?.probeActiveSockets()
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

  private func probeActiveSockets() {
    let snapshot: [(sessionKey: String, task: URLSessionWebSocketTask)] = lock.withLock {
      sockets.map { ($0.key, $0.value) }
    }
    for (sessionKey, task) in snapshot {
      task.sendPing { [weak self] error in
        guard let self, error != nil else { return }
        let removed = self.lock.withLock { () -> URLSessionWebSocketTask? in
          guard self.sockets[sessionKey] === task else { return nil }
          self.sockets.removeValue(forKey: sessionKey)
          self.socketTokens.removeValue(forKey: ObjectIdentifier(task))
          self.socketReady.remove(sessionKey)
          return task
        }
        guard let removed else { return }
        removed.cancel(with: .abnormalClosure, reason: nil)
        self.handleSocketDidClose(removed, closeCode: .abnormalClosure)
        self.lock.withLock {
          self.socketSessions.removeValue(forKey: ObjectIdentifier(removed))
        }
      }
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HermesCue")
    Events("onCueSocketEvent", "onCueOfficialVoiceEvent")

    OnCreate {
      if self.foregroundObserver == nil {
        self.foregroundObserver = NotificationCenter.default.addObserver(
          forName: UIApplication.willEnterForegroundNotification,
          object: nil,
          queue: nil
        ) { [weak self] _ in
          self?.probeActiveSockets()
        }
      }
      self.startNetworkPathMonitor()
    }

    View(CueAccountWebView.self) {
      ViewName("AccountWebView")
      Events("onNavigation", "onOpenWindow", "onProgress", "onError", "onLoadEnd")
      Prop("storeId") { (view, value: String) in view.storeId = value }
      Prop("sourceUrl") { (view, value: String) in view.sourceUrl = value }
      Prop("allowedHosts") { (view, value: [String]) in view.allowedHosts = value }
      Prop("backSignal") { (view, value: Int) in view.backSignal = value }
      Prop("forwardSignal") { (view, value: Int) in view.forwardSignal = value }
      Prop("reloadSignal") { (view, value: Int) in view.reloadSignal = value }
      Prop("closePopupSignal") { (view, value: Int) in view.closePopupSignal = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    AsyncFunction("selectLoginSession") { (storeId: String, accountId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        self.activeLoginStoreId = storeId
        self.activeAccountId = accountId.isEmpty ? nil : accountId
      }
      if !accountId.isEmpty, let saved = self.loadCookieData(accountId: accountId), UserDefaults.standard.string(forKey: self.accountStoreKey(accountId)) != storeId {
        let existing = await self.cookies(storeId: storeId)
        let identity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
        if existing.isEmpty || identity == .rejected {
          await self.restoreCookieHeader(saved, storeId: storeId, clearExisting: true)
          let restoredIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
          guard restoredIdentity == .matching else {
            self.lock.withLock {
              self.activeLoginStoreId = nil
              self.activeAccountId = nil
            }
            await self.cookieMutationGate.release()
            throw self.error("Unable to verify the saved Cue session. Please retry or sign in again.", code: restoredIdentity == .mismatched ? 409 : 503)
          }
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.saveCookieHeader(accountId: accountId, cookies: await self.cookies(storeId: storeId))
        } else if identity == .matching {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.saveCookieHeader(accountId: accountId, cookies: existing)
        } else if identity == .mismatched {
          self.lock.withLock {
            self.activeLoginStoreId = nil
            self.activeAccountId = nil
          }
          await self.cookieMutationGate.release()
          throw self.error("This Cue login store belongs to a different account.", code: 409)
        } else {
          self.lock.withLock {
            self.activeLoginStoreId = nil
            self.activeAccountId = nil
          }
          await self.cookieMutationGate.release()
          throw self.error("Unable to verify this Cue login store. Existing cookies were preserved; retry when the service is available.", code: 503)
        }
      } else if !accountId.isEmpty {
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("captureAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      await self.cookieMutationGate.acquire()
      do {
        var cookies: [HTTPCookie] = []
        for attempt in 0..<6 {
          cookies = await self.cookies(storeId: storeId)
          if !cookies.isEmpty { break }
          if attempt < 5 { try? await Task.sleep(nanoseconds: 350_000_000) }
        }
        guard !cookies.isEmpty else { throw self.error("No Cue website session found. Sign in first.", code: 401) }
        try self.saveCookieHeader(accountId: accountId, cookies: cookies, staged: true)
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("stagedRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.stagedHttp(accountId: accountId, path: path, method: method, body: body)
    }

    AsyncFunction("commitStagedAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      await self.cookieMutationGate.acquire()
      guard let staged = self.loadCookieData(accountId: accountId, staged: true) else {
        await self.cookieMutationGate.release()
        throw self.error("Staged Cue account session not found. Sign in again.", code: 404)
      }
      do {
        let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
        try self.saveCookieData(accountId: accountId, value: staged, staged: false)
        self.deleteCookieHeader(accountId: accountId, staged: true)
        self.lock.withLock {
          self.activeLoginStoreId = storeId
          self.activeAccountId = accountId
        }
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        let liveCookies = await self.cookies(storeId: storeId)
        if liveCookies.isEmpty || previousStoreId != storeId && Self.sessionToken(in: liveCookies) == nil {
          await self.restoreCookieHeader(staged, storeId: storeId, clearExisting: true)
        }
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("discardStagedAccount") { (accountId: String) async -> Void in
      await self.cookieMutationGate.acquire()
      self.deleteCookieHeader(accountId: accountId, staged: true)
      await self.cookieMutationGate.release()
    }

    AsyncFunction("activateAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      guard let header = self.loadCookieData(accountId: accountId) else { throw self.error("Saved Cue account session not found. Sign in again.", code: 404) }
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        self.activeLoginStoreId = storeId
        self.activeAccountId = accountId
      }
      let existingCookies = await self.cookies(storeId: storeId)
      if !existingCookies.isEmpty {
        let identity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
        if identity == .matching {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
          try? self.saveCookieHeader(accountId: accountId, cookies: existingCookies)
          await self.cookieMutationGate.release()
          return
        }
        if identity != .rejected {
          self.lock.withLock {
            self.activeLoginStoreId = nil
            self.activeAccountId = nil
          }
          await self.cookieMutationGate.release()
          throw self.error(identity == .mismatched ? "This login store belongs to a different Cue account." : "Unable to verify the Cue account in this login store. Existing cookies were preserved; retry when the service is available.", code: identity == .mismatched ? 409 : 503)
        }
      }
      await self.restoreCookieHeader(header, storeId: storeId, clearExisting: true)
      let restoredIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
      guard restoredIdentity == .matching else {
        self.lock.withLock {
          self.activeLoginStoreId = nil
          self.activeAccountId = nil
        }
        await self.cookieMutationGate.release()
        throw self.error(restoredIdentity == .mismatched ? "The saved Cue session belongs to a different account." : "Unable to verify the restored Cue account session.", code: restoredIdentity == .mismatched ? 409 : 503)
      }
      UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
      try? self.saveCookieHeader(accountId: accountId, cookies: await self.cookies(storeId: storeId))
      await self.cookieMutationGate.release()
    }

    AsyncFunction("clearLoginSession") { (storeId: String) async -> Void in
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        self.directSessionTokens.removeValue(forKey: storeId)
        if self.activeLoginStoreId == storeId {
          self.activeAccountId = nil
          self.activeLoginStoreId = nil
        }
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("removeLoginStore") { (storeId: String) async -> Void in
      self.lock.withLock {
        self.directSessionTokens.removeValue(forKey: storeId)
      }
      guard let identifier = UUID(uuidString: storeId) else { return }
      if #available(iOS 17.0, *) { await self.removeWebsiteDataStore(identifier) }
    }

    AsyncFunction("request") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard path.hasPrefix("/") && !path.hasPrefix("//") else {
        throw NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Invalid Cue API path"])
      }
      let requestPath = URLComponents(string: path)?.path ?? "/"
      guard let cookieHeader = await self.accountCookieHeader(accountId: accountId, host: "api.manus.im", path: requestPath), !cookieHeader.isEmpty else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue website session found. Sign in first."])
      }
      guard let url = URL(string: "https://api.manus.im\(path)") else { throw self.error("Invalid Cue request URL", code: 400) }
      var request = URLRequest(url: url)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.httpMethod = method == "GET" ? "GET" : "POST"
      request.timeoutInterval = 30
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = Self.sessionToken(in: cookieHeader) {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
        request.setValue(sessionCookie, forHTTPHeaderField: "X-Api-Key")
      }
      if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
      let (data, response) = try await self.accountSession.data(for: request)
      if let response = response as? HTTPURLResponse { await self.persistResponseCookies(response, accountId: accountId) }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      let text = String(data: data, encoding: .utf8) ?? "{}"
      return ["status": status, "body": text]
    }

    AsyncFunction("currentRequest") { (path: String, method: String, body: String?) async throws -> [String: Any] in
      guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw self.error("Invalid Cue API path", code: 400) }
      let requestPath = URLComponents(string: path)?.path ?? "/"
      guard let credentials = await self.currentCredentials(host: "api.manus.im", path: requestPath), !credentials.cookieHeader.isEmpty else { throw self.error("No Cue website session found. Sign in first.", code: 401) }
      guard let url = URL(string: "https://api.manus.im\(path)") else { throw self.error("Invalid Cue request URL", code: 400) }
      var request = URLRequest(url: url)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.httpMethod = method == "GET" ? "GET" : "POST"
      request.timeoutInterval = 30
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(credentials.cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = credentials.sessionToken {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
        request.setValue(sessionCookie, forHTTPHeaderField: "X-Api-Key")
      }
      if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
      let (data, response) = try await self.accountSession.data(for: request)
      if !credentials.accountId.isEmpty, let response = response as? HTTPURLResponse { await self.persistResponseCookies(response, accountId: credentials.accountId) }
      return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
    }

    AsyncFunction("hasLoginSession") { (storeId: String) async -> Bool in
      guard UUID(uuidString: storeId) != nil else { return false }
      return !(await self.cookies(storeId: storeId)).isEmpty
    }

    AsyncFunction("hasAuthCookie") { (storeId: String) async -> Bool in
      guard UUID(uuidString: storeId) != nil else { return false }
      return Self.sessionToken(in: await self.cookies(storeId: storeId)) != nil
    }

    AsyncFunction("startSystemBrowserLogin") { (storeId: String, preferEphemeral: Bool) async throws -> [String: Any] in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      let token = try await Self.runSystemBrowserLogin(preferEphemeral: preferEphemeral)
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        self.activeLoginStoreId = storeId
        self.directSessionTokens[storeId] = token
      }
      let cookieExpiry = Date().addingTimeInterval(60 * 60 * 24 * 30)
      let sessionCookies: [(name: String, domain: String)] = [
        ("cue_session_id", ".cue.im"),
        ("session_id", ".manus.im")
      ]
      for entry in sessionCookies {
        let props: [HTTPCookiePropertyKey: Any] = [
          .domain: entry.domain,
          .path: "/",
          .name: entry.name,
          .value: token,
          .secure: "TRUE",
          .expires: cookieExpiry
        ]
        if let cookie = HTTPCookie(properties: props) {
          await self.setCookie(cookie, storeId: storeId)
        }
      }
      await self.cookieMutationGate.release()
      return ["ok": true]
    }

    AsyncFunction("importSessionCookies") { (storeId: String, entries: [[String: Any]]) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      let defaultExpiry = Date().addingTimeInterval(60 * 60 * 24 * 30)
      var cookiesToSet: [HTTPCookie] = []
      var primaryToken: String?
      for row in entries {
        guard let name = (row["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
              let value = (row["value"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { continue }
        let rawDomain = (row["domain"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ".cue.im"
        let cleanDomain = rawDomain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard cleanDomain == "cue.im" || cleanDomain.hasSuffix(".cue.im") || cleanDomain == "manus.im" || cleanDomain.hasSuffix(".manus.im") else { continue }
        let domain = rawDomain.isEmpty ? ".cue.im" : rawDomain
        let path = (row["path"] as? String)?.isEmpty == false ? (row["path"] as? String ?? "/") : "/"
        let expiry = (row["expires"] as? Double).flatMap { $0 > Date().timeIntervalSince1970 ? Date(timeIntervalSince1970: $0) : nil } ?? defaultExpiry
        let props: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: path, .name: name, .value: value, .secure: "TRUE", .expires: expiry]
        if let cookie = HTTPCookie(properties: props) {
          cookiesToSet.append(cookie)
          if primaryToken == nil, Self.isCueSessionCookieName(name) { primaryToken = value }
        }
      }
      guard !cookiesToSet.isEmpty else { throw self.error("No valid Cue session cookie or token found.", code: 400) }
      if let token = primaryToken {
        if !cookiesToSet.contains(where: { $0.domain.lowercased().contains("cue.im") && $0.name == "cue_session_id" }),
           let cookie = HTTPCookie(properties: [.domain: ".cue.im", .path: "/", .name: "cue_session_id", .value: token, .secure: "TRUE", .expires: defaultExpiry]) {
          cookiesToSet.append(cookie)
        }
        if !cookiesToSet.contains(where: { $0.domain.lowercased().contains("manus.im") && $0.name == "session_id" }),
           let cookie = HTTPCookie(properties: [.domain: ".manus.im", .path: "/", .name: "session_id", .value: token, .secure: "TRUE", .expires: defaultExpiry]) {
          cookiesToSet.append(cookie)
        }
      }
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        self.activeLoginStoreId = storeId
        if let token = primaryToken {
          self.directSessionTokens[storeId] = token
        }
      }
      for cookie in cookiesToSet {
        await self.setCookie(cookie, storeId: storeId)
      }
      await self.cookieMutationGate.release()
    }

    AsyncFunction("setProxyConfig") { (config: [String: Any]) async -> Void in
      CueProxySettings.save(config)
      await MainActor.run {
        CueWebsiteDataStoreRegistry.applyProxyToCachedStores()
      }
      self.rebuildNetworkSessions()
    }

    AsyncFunction("startSocket") { (accountId: String, sessionId: String) async throws -> Void in
      guard !accountId.isEmpty, !sessionId.isEmpty else { throw self.error("Missing Cue account or session id", code: 400) }
      let socketKey = self.key(accountId, sessionId)
      let existing = self.lock.withLock { self.sockets[socketKey] }
      if let existing, existing.state == .running { return }
      guard let cookieHeader = await self.accountCookieHeader(accountId: accountId, host: "api.manus.im", path: "/socket.io/"), !cookieHeader.isEmpty else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue website session found. Sign in first."])
      }
      let defaults = UserDefaults.standard
      let deviceKey = "hermes.cue.device-id.\(accountId)"
      let deviceId = defaults.string(forKey: deviceKey) ?? "hermes-ios-\(UUID().uuidString.lowercased())"
      defaults.set(deviceId, forKey: deviceKey)
      guard var components = URLComponents(string: "wss://api.manus.im/socket.io/") else {
        throw self.error("Invalid Cue WebSocket URL", code: 500)
      }
      components.queryItems = [
        URLQueryItem(name: "EIO", value: "4"), URLQueryItem(name: "transport", value: "websocket"),
        URLQueryItem(name: "locale", value: "zh-CN"), URLQueryItem(name: "tz", value: TimeZone.current.identifier),
        URLQueryItem(name: "clientType", value: "ios"), URLQueryItem(name: "clientVersion", value: "1.0.7"),
        URLQueryItem(name: "x-product-name", value: "manus-agents"), URLQueryItem(name: "deviceId", value: deviceId)
      ]
      guard let socketUrl = components.url else { throw self.error("Invalid Cue WebSocket URL", code: 500) }
      var request = URLRequest(url: socketUrl)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = Self.sessionToken(in: cookieHeader) {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
      }
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
      request.setValue(deviceId, forHTTPHeaderField: "x-client-id")
      let task = self.socketSession.webSocketTask(with: request)
      task.maximumMessageSize = 16 * 1024 * 1024
      guard let token = Self.sessionToken(in: cookieHeader) else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue session credential found in website cookies."])
      }
      self.lock.withLock {
        self.sockets[socketKey]?.cancel(with: .goingAway, reason: nil)
        self.sockets[socketKey] = task
        self.socketSessions[ObjectIdentifier(task)] = socketKey
        self.socketTokens[ObjectIdentifier(task)] = token
        self.socketReady.remove(socketKey)
      }
      task.resume()
      self.receive(task)
    }

    AsyncFunction("sendMessage") { (accountId: String, sessionId: String, text: String) async throws -> Void in
      let socketKey = self.key(accountId, sessionId)
      let (task, isReady) = self.lock.withLock { (self.sockets[socketKey], self.socketReady.contains(socketKey)) }
      guard let task else { throw self.error("Cue socket is not connected", code: 404) }
      if !isReady {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
          try await Task.sleep(nanoseconds: 25_000_000)
          let (stillConnected, ready) = self.lock.withLock { (self.sockets[socketKey] === task, self.socketReady.contains(socketKey)) }
          guard stillConnected else { throw self.error("Cue socket closed before it became ready", code: 503) }
          if ready {
            self.sendUserMessage(task, accountId: accountId, sessionId: sessionId, text: text)
            return
          }
        }
        throw self.error("Cue socket did not become ready in time", code: 408)
      }
      self.sendUserMessage(task, accountId: accountId, sessionId: sessionId, text: text)
    }

    AsyncFunction("sendSocket") { (accountId: String, sessionId: String, packet: String) throws -> Void in
      let socketKey = self.key(accountId, sessionId)
      let task = self.lock.withLock { self.sockets[socketKey] }
      guard let task else { throw NSError(domain: "HermesCue", code: 404, userInfo: [NSLocalizedDescriptionKey: "Cue socket is not connected"]) }
      task.send(.string(packet)) { error in
        if let error { self.sendEvent("onCueSocketEvent", ["accountId": accountId, "sessionId": sessionId, "type": "error", "error": error.localizedDescription]) }
      }
    }

    AsyncFunction("queueMessage") { (accountId: String, sessionId: String, text: String) throws -> Void in
      throw self.error("Deprecated: use sendMessage to wait until Cue socket is ready", code: 410)
    }

    AsyncFunction("stopSocket") { (accountId: String, sessionId: String) -> Void in
      let socketKey = self.key(accountId, sessionId)
      let task = self.lock.withLock {
        let task = self.sockets.removeValue(forKey: socketKey)
        if let task { self.socketSessions.removeValue(forKey: ObjectIdentifier(task)) }
        return task
      }
      task?.cancel(with: .normalClosure, reason: nil)
    }

    AsyncFunction("signOut") { (accountId: String, storeId: String?) async -> Void in
      self.stopSockets(for: accountId)
      await self.cookieMutationGate.acquire()
      self.lock.withLock {
        if let storeId { self.directSessionTokens.removeValue(forKey: storeId) }
        let isActive = self.activeAccountId == accountId
        if isActive {
          self.activeAccountId = nil
          if self.activeLoginStoreId == storeId { self.activeLoginStoreId = nil }
        }
      }
      UserDefaults.standard.removeObject(forKey: self.accountStoreKey(accountId))
      await self.cookieMutationGate.release()
      self.deleteCookieHeader(accountId: accountId)
    }

    AsyncFunction("startOfficialVoiceCall") { (accountId: String, sessionId: String, agentDisplayName: String?, language: String?) async throws -> Void in
      let cleanAccountId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      let cleanSessionId = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanAccountId.isEmpty, !cleanSessionId.isEmpty else {
        throw self.error("Missing Cue account or session id", code: 400)
      }
      guard let cookieHeader = await self.accountCookieHeader(accountId: cleanAccountId, host: "api.manus.im", path: "/api/chat/voiceCall/start"),
            !cookieHeader.isEmpty else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue website session found. Sign in first."])
      }
      guard let startUrl = URL(string: "https://api.manus.im/api/chat/voiceCall/start") else {
        throw self.error("Invalid Cue voice call URL", code: 400)
      }
      var request = URLRequest(url: startUrl)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.httpMethod = "POST"
      request.timeoutInterval = 20
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = Self.sessionToken(in: cookieHeader) {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
        request.setValue(sessionCookie, forHTTPHeaderField: "X-Api-Key")
      }
      var payload: [String: Any] = [
        "sessionId": cleanSessionId,
        "language": (language?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false) ? (language ?? "zh-CN") : "zh-CN",
      ]
      if let displayName = agentDisplayName?.trimmingCharacters(in: .whitespacesAndNewlines), !displayName.isEmpty {
        payload["agentDisplayName"] = displayName
      }
      request.httpBody = try JSONSerialization.data(withJSONObject: payload)
      let (data, response) = try await self.accountSession.data(for: request)
      if let http = response as? HTTPURLResponse {
        await self.persistResponseCookies(http, accountId: cleanAccountId)
      }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard status >= 200 && status < 300 else {
        let rawBody = String(data: data, encoding: .utf8) ?? ""
        let parsedErr = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let nested = (parsedErr?["error"] as? [String: Any])?["message"] as? String ?? parsedErr?["message"] as? String
        throw self.error(nested ?? (rawBody.isEmpty ? "Cue voice call start failed (HTTP \(status))" : rawBody), code: status > 0 ? status : 500)
      }
      guard let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            let livekitUrl = json["livekitUrl"] as? String, !livekitUrl.isEmpty,
            let participantToken = json["participantToken"] as? String, !participantToken.isEmpty else {
        throw self.error("Cue server did not return LiveKit call credentials.", code: 502)
      }
      let callId = (json["callId"] as? String) ?? ""
      let storeId = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanAccountId))
      await MainActor.run {
        Task { @MainActor in
          await CueOfficialVoiceEngine.shared.start(
            accountId: cleanAccountId,
            sessionId: cleanSessionId,
            callId: callId,
            livekitUrl: livekitUrl,
            participantToken: participantToken,
            storeId: storeId,
            onEvent: { [weak self] eventPayload in
              self?.sendEvent("onCueOfficialVoiceEvent", eventPayload)
            },
            onEndCall: { [weak self] endedSessionId, endedCallId in
              guard let self else { return }
              Task {
                await self.endOfficialVoiceCallRequest(accountId: cleanAccountId, sessionId: endedSessionId, callId: endedCallId)
              }
            }
          )
        }
      }
    }

    AsyncFunction("setOfficialVoiceMuted") { (muted: Bool) async -> Void in
      await MainActor.run {
        CueOfficialVoiceEngine.shared.setMuted(muted)
      }
    }

    AsyncFunction("setOfficialVoiceSpeaker") { (enabled: Bool) async -> Void in
      await MainActor.run {
        CueOfficialVoiceEngine.shared.setSpeaker(enabled)
      }
    }

    AsyncFunction("stopOfficialVoiceCall") { () async -> Void in
      await MainActor.run {
        CueOfficialVoiceEngine.shared.stop()
      }
    }

    AsyncFunction("uploadPresignedFile") { (uploadUrl: String, fileUri: String, contentType: String) async throws -> [String: Any] in
      let cleanUrl = uploadUrl.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let url = URL(string: cleanUrl), let scheme = url.scheme?.lowercased(), scheme == "https" else {
        throw self.error("Invalid Cue upload URL", code: 400)
      }
      let resolvedFileUrl: URL
      if let parsed = URL(string: fileUri), parsed.isFileURL {
        resolvedFileUrl = parsed
      } else {
        resolvedFileUrl = URL(fileURLWithPath: fileUri)
      }
      let fileData = try Data(contentsOf: resolvedFileUrl)
      guard !fileData.isEmpty else { throw self.error("Selected file is empty", code: 400) }
      guard fileData.count <= 25 * 1024 * 1024 else { throw self.error("File exceeds 25 MB limit", code: 413) }
      var request = URLRequest(url: url)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.httpMethod = "PUT"
      request.timeoutInterval = 60
      let cleanMime = contentType.trimmingCharacters(in: .whitespacesAndNewlines)
      request.setValue(cleanMime.isEmpty ? "application/octet-stream" : cleanMime, forHTTPHeaderField: "Content-Type")
      request.httpBody = fileData
      let (_, response) = try await self.accountSession.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      return ["status": status, "ok": status >= 200 && status < 300]
    }

    AsyncFunction("sendMessageWithAttachments") { (accountId: String, sessionId: String, text: String, attachments: [[String: Any]]) async throws -> Void in
      let socketKey = self.key(accountId, sessionId)
      let (task, isReady) = self.lock.withLock { (self.sockets[socketKey], self.socketReady.contains(socketKey)) }
      guard let task else { throw self.error("Cue socket is not connected", code: 404) }
      if !isReady {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
          try await Task.sleep(nanoseconds: 25_000_000)
          let (stillConnected, ready) = self.lock.withLock { (self.sockets[socketKey] === task, self.socketReady.contains(socketKey)) }
          guard stillConnected else { throw self.error("Cue socket closed before it became ready", code: 503) }
          if ready {
            self.sendUserMessage(task, accountId: accountId, sessionId: sessionId, text: text, attachments: attachments)
            return
          }
        }
        throw self.error("Cue socket did not become ready in time", code: 408)
      }
      self.sendUserMessage(task, accountId: accountId, sessionId: sessionId, text: text, attachments: attachments)
    }

    OnDestroy {
      Task { @MainActor in
        CueOfficialVoiceEngine.shared.stop()
      }
      if let observer = self.foregroundObserver {
        NotificationCenter.default.removeObserver(observer)
        self.foregroundObserver = nil
      }
      self.stopNetworkPathMonitor()
      let tasks = self.lock.withLock {
        let tasks = Array(self.sockets.values)
        self.sockets.removeAll()
        self.socketSessions.removeAll()
        self.socketTokens.removeAll()
        self.socketReady.removeAll()
        return tasks
      }
      tasks.forEach { $0.cancel(with: .goingAway, reason: nil) }
      self.socketSession.invalidateAndCancel()
    }
  }

  private func cookies(storeId: String? = nil) async -> [HTTPCookie] {
    guard let selectedStoreId = storeId ?? currentLoginStore() else { return [] }
    return await cookiesOnMainActor(storeId: selectedStoreId)
  }

  @MainActor
  private func cookiesOnMainActor(storeId: String) async -> [HTTPCookie] {
    let store = websiteDataStore(storeId)
    let fallbackToken = lock.withLock { directSessionTokens[storeId] }
    return await withCheckedContinuation { continuation in
      store.httpCookieStore.getAllCookies { cookies in
        var filtered = cookies.filter { cookie in
          let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
          return domain == "cue.im" || domain.hasSuffix(".cue.im") || domain == "manus.im" || domain.hasSuffix(".manus.im")
        }
        if let fallbackToken, !fallbackToken.isEmpty, Self.sessionToken(in: filtered) == nil {
          let expiry = Date().addingTimeInterval(60 * 60 * 24 * 30)
          let pairs: [(String, String)] = [("cue_session_id", ".cue.im"), ("session_id", ".manus.im")]
          for (name, domain) in pairs {
            if let cookie = HTTPCookie(properties: [.domain: domain, .path: "/", .name: name, .value: fallbackToken, .secure: "TRUE", .expires: expiry]) {
              filtered.append(cookie)
            }
          }
        }
        continuation.resume(returning: filtered)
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

  @MainActor
  private static func runSystemBrowserLogin(preferEphemeral: Bool) async throws -> String {
    var nonceBytes = [UInt8](repeating: 0, count: 16)
    let status = SecRandomCopyBytes(kSecRandomDefault, nonceBytes.count, &nonceBytes)
    if status != errSecSuccess {
      var generator = SystemRandomNumberGenerator()
      nonceBytes = nonceBytes.map { _ in UInt8.random(in: 0...UInt8.max, using: &generator) }
    }
    let nonce = nonceBytes.map { String(format: "%02x", $0) }.joined()
    var redirectComponents = URLComponents(string: "https://cue.im/login-success")
    redirectComponents?.queryItems = [
      URLQueryItem(name: "desktopAgents", value: "1"),
      URLQueryItem(name: "agentsScheme", value: "cuedev"),
      URLQueryItem(name: "nonce", value: nonce)
    ]
    var loginComponents = URLComponents(string: "https://cue.im/login")
    loginComponents?.queryItems = [
      URLQueryItem(name: "from", value: "desktop"),
      URLQueryItem(name: "desktopAgents", value: "1"),
      URLQueryItem(name: "agentsScheme", value: "cuedev"),
      URLQueryItem(name: "nonce", value: nonce),
      URLQueryItem(name: "redirectUrl", value: redirectComponents?.url?.absoluteString ?? "https://cue.im/login-success")
    ]
    guard let loginUrl = loginComponents?.url else {
      throw NSError(domain: "HermesCue", code: 500, userInfo: [NSLocalizedDescriptionKey: "Invalid Cue browser login URL"])
    }
    CueWebAuthPresentationContext.activeSession?.cancel()
    CueWebAuthPresentationContext.activeSession = nil
    CueWebAuthPresentationContext.activeContext = nil
    return try await withCheckedThrowingContinuation { continuation in
      let context = CueWebAuthPresentationContext()
      let session = ASWebAuthenticationSession(url: loginUrl, callbackURLScheme: "cuedev") { callbackUrl, authError in
        Task { @MainActor in
          CueWebAuthPresentationContext.activeSession = nil
          CueWebAuthPresentationContext.activeContext = nil
        }
        if let authError {
          continuation.resume(throwing: authError)
          return
        }
        guard let callbackUrl,
              let components = URLComponents(url: callbackUrl, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "cuedev" else {
          continuation.resume(throwing: NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Cue Safari login did not return a valid callback."]))
          return
        }
        let route = "\(components.host ?? "")\(components.path)".trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        guard route == "oauth/desktop-callback" else {
          continuation.resume(throwing: NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Unexpected Cue callback route."]))
          return
        }
        let items = components.queryItems ?? []
        let returnedNonce = items.first(where: { $0.name == "nonce" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let token = items.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard returnedNonce == nonce, !token.isEmpty, token.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
          continuation.resume(throwing: NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "Cue Safari callback token verification failed."]))
          return
        }
        continuation.resume(returning: token)
      }
      session.presentationContextProvider = context
      session.prefersEphemeralWebBrowserSession = preferEphemeral
      CueWebAuthPresentationContext.activeSession = session
      CueWebAuthPresentationContext.activeContext = context
      if !session.start() {
        CueWebAuthPresentationContext.activeSession = nil
        CueWebAuthPresentationContext.activeContext = nil
        continuation.resume(throwing: NSError(domain: "HermesCue", code: 500, userInfo: [NSLocalizedDescriptionKey: "Unable to start Safari authentication session."]))
      }
    }
  }

  private func currentCredentials(host: String, path: String) async -> (cookieHeader: String, sessionToken: String?, accountId: String)? {
    await cookieMutationGate.acquire()
    let values = await cookies()
    let accountId = currentAccount()
    if !accountId.isEmpty, !values.isEmpty { try? saveCookieHeader(accountId: accountId, cookies: values) }
    let header = Self.apiCookieHeader(values, host: host, path: path)
    let token = Self.sessionToken(in: values) ?? Self.sessionToken(in: header ?? "")
    await cookieMutationGate.release()
    guard let header else { return nil }
    return (header, token, accountId)
  }

  private func accountStoreKey(_ accountId: String) -> String { "hermes.cue.account-store.\(accountId)" }

  private func verifyAccountIdentity(accountId: String, storeId: String) async -> CueAccountIdentityCheck {
    let initialCookies = await cookies(storeId: storeId)
    guard let cookieHeader = Self.apiCookieHeader(initialCookies, host: "api.manus.im", path: "/") else { return .inconclusive }
    let token = Self.sessionToken(in: initialCookies) ?? Self.sessionToken(in: cookieHeader)
    func identity(_ value: [String: Any]) -> String? {
      for key in ["id", "userId", "user_id", "uid", "viewerId", "viewer_id", "email"] {
        if let candidate = value[key], !(candidate is NSNull) {
          let text = String(describing: candidate).trimmingCharacters(in: .whitespacesAndNewlines)
          if !text.isEmpty { return text }
        }
      }
      if let team = value["teamInfo"] as? [String: Any] ?? value["team_info"] as? [String: Any] {
        for key in ["originalUserId", "original_user_id"] {
          if let candidate = team[key], !(candidate is NSNull) {
            let text = String(describing: candidate).trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { return text }
          }
        }
      }
      return nil
    }
    let endpoints: [(path: String, method: String)] = [
      ("/user.v1.UserService/UserInfo", "POST"),
      ("/user.v1.UserService/GetUser", "POST"),
      ("/user.v1.UserService/GetMe", "POST"),
      ("/api/user/self", "GET")
    ]
    for endpoint in endpoints {
      guard let url = URL(string: "https://api.manus.im\(endpoint.path)") else { continue }
      var request = URLRequest(url: url)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.httpMethod = endpoint.method
      request.timeoutInterval = 20
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let token {
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(token, forHTTPHeaderField: "X-Api-Key")
      }
      if endpoint.method == "POST" { request.httpBody = Data("{}".utf8) }
      guard let (data, response) = try? await accountSession.data(for: request), let http = response as? HTTPURLResponse else { continue }
      if http.statusCode == 401 || http.statusCode == 403 { return .rejected }
      guard http.statusCode == 200,
            Self.apiCookieHeader(await cookies(storeId: storeId), host: "api.manus.im", path: "/") != nil,
            let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
      for key in ["user", "viewer", "data"] {
        if let nested = payload[key] as? [String: Any], let result = identity(nested) {
          return result == accountId ? .matching : .mismatched
        }
      }
      if let result = identity(payload) {
        return result == accountId ? .matching : .mismatched
      }
    }
    return .inconclusive
  }

  private func accountCookieHeader(accountId: String, host: String, path: String) async -> String? {
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      let values = await cookies(storeId: storeId)
      if !values.isEmpty, let header = Self.apiCookieHeader(values, host: host, path: path) {
        try? saveCookieHeader(accountId: accountId, cookies: values)
        return header
      }
    }
    return loadCookieHeader(accountId: accountId, host: host, path: path)
  }

  private func persistResponseCookies(_ response: HTTPURLResponse, accountId: String, staged: Bool = false) async {
    guard !accountId.isEmpty else { return }
    await cookieMutationGate.acquire()
    let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId))
    if staged {
      guard loadCookieData(accountId: accountId, staged: true) != nil else {
        await cookieMutationGate.release()
        return
      }
    } else {
      guard storeId != nil else {
        await cookieMutationGate.release()
        return
      }
    }
    guard let url = response.url, let host = url.host?.lowercased(), host == "api.manus.im" || host == "manus.im" || host.hasSuffix(".manus.im") else {
      await cookieMutationGate.release()
      return
    }
    let accountHost = host == "api.manus.im" ? "cue.im" : host
    let accountPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.path ?? "/"
    var fields: [String: String] = [:]
    for (key, value) in response.allHeaderFields {
      fields[String(describing: key)] = String(describing: value)
    }
    let updates = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url).filter { cookie in
      let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      return domain == "manus.im" || domain.hasSuffix(".manus.im") || domain == "cue.im" || domain.hasSuffix(".cue.im")
    }
    guard !updates.isEmpty else {
      await cookieMutationGate.release()
      return
    }
    if staged {
      guard loadCookieData(accountId: accountId, staged: true) != nil else {
        await cookieMutationGate.release()
        return
      }
    } else {
      guard UserDefaults.standard.string(forKey: accountStoreKey(accountId)) == storeId else {
        await cookieMutationGate.release()
        return
      }
    }
    if !staged, let storeId {
      let currentCookies = await cookies(storeId: storeId)
      for cookie in updates {
        let existing = currentCookies.first { $0.name == cookie.name && $0.domain == cookie.domain && $0.path == cookie.path }
        if cookie.expiresDate.map({ $0 <= Date() }) != true && existing?.value != cookie.value {
          await setCookie(cookie, storeId: storeId)
        } else if cookie.expiresDate.map({ $0 <= Date() }) == true && existing != nil {
          await deleteCookie(cookie, storeId: storeId)
        }
      }
    }
    let currentRows = loadCookieData(accountId: accountId, staged: staged)
    let rowHost = staged ? "api.manus.im" : accountHost
    let path = staged ? "/" : accountPath
    let currentHeader = currentRows.flatMap { stored -> String? in
      if let data = stored.data(using: .utf8), let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
        return Self.cookieHeader(saved.compactMap { row -> HTTPCookie? in
          guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { return nil }
          var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
          if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
          if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
          return HTTPCookie(properties: properties)
        }, host: rowHost, path: path)
      }
      return stored
    }
    guard staged || UserDefaults.standard.string(forKey: accountStoreKey(accountId)) == storeId,
          loadCookieData(accountId: accountId, staged: staged) != nil else {
      await cookieMutationGate.release()
      return
    }
    var rows: [[String: Any]] = []
    if let stored = currentRows, let data = stored.data(using: .utf8), let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      rows = saved
    }
    for cookie in updates {
      rows.removeAll { ($0["name"] as? String) == cookie.name && ($0["domain"] as? String) == cookie.domain && ($0["path"] as? String ?? "/") == cookie.path }
      if cookie.expiresDate.map({ $0 > Date() }) ?? true, cookie.domain.lowercased().contains("manus.im") || cookie.domain.lowercased().contains("cue.im") {
        var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
        if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
        rows.append(row)
      }
    }
    let headerBefore = currentHeader
    let encoded = try? JSONSerialization.data(withJSONObject: rows)
    let nextHeader = encoded.flatMap { data -> String? in
      guard let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return nil }
      let cookies = saved.compactMap { row -> HTTPCookie? in
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { return nil }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        return HTTPCookie(properties: properties)
      }
      return Self.cookieHeader(cookies, host: rowHost, path: path)
    }
    if let data = encoded, let value = String(data: data, encoding: .utf8), staged || nextHeader != nil || headerBefore == nil {
      try? saveCookieData(accountId: accountId, value: value, staged: staged)
    }
    await cookieMutationGate.release()
  }

  private func stagedHttp(accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] {
    guard path.hasPrefix("/"), !path.hasPrefix("//") else { throw error("Invalid Cue API path", code: 400) }
    let requestPath = URLComponents(string: path)?.path ?? "/"
    guard let cookieHeader = loadCookieHeader(accountId: accountId, host: "api.manus.im", path: requestPath, staged: true), !cookieHeader.isEmpty else {
      throw error("No staged Cue session found. Sign in again.", code: 401)
    }
    guard let url = URL(string: "https://api.manus.im\(path)") else { throw error("Invalid Cue request URL", code: 400) }
    var request = URLRequest(url: url)
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    request.httpMethod = method == "GET" ? "GET" : "POST"
    request.timeoutInterval = 30
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
    request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
    request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
    request.setValue("ios", forHTTPHeaderField: "x-client-type")
    request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
    request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
    request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
    if let token = Self.sessionToken(in: cookieHeader) {
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
      request.setValue(token, forHTTPHeaderField: "X-Api-Key")
    }
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let (data, response) = try await accountSession.data(for: request)
    if let response = response as? HTTPURLResponse { await self.persistResponseCookies(response, accountId: accountId, staged: true) }
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }

  private func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId: accountId) else { return }
    await restoreCookieHeader(header)
  }

  private func restoreCookieHeader(_ header: String, storeId: String? = nil, clearExisting: Bool = true) async {
    guard let selectedStoreId = storeId ?? currentLoginStore() else { return }
    if clearExisting {
      for cookie in await cookies(storeId: selectedStoreId) {
        await deleteCookie(cookie, storeId: selectedStoreId)
      }
    }
    if let data = header.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      for row in rows {
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { continue }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        if let cookie = HTTPCookie(properties: properties) {
          await setCookie(cookie, storeId: selectedStoreId)
        }
      }
      return
    }
    for item in header.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init)
      guard pair.count == 2 else { continue }
      let properties: [HTTPCookiePropertyKey: Any] = [.domain: ".cue.im", .path: "/", .name: pair[0].trimmingCharacters(in: .whitespaces), .value: pair[1].trimmingCharacters(in: .whitespaces)]
      if let cookie = HTTPCookie(properties: properties) {
        await setCookie(cookie, storeId: selectedStoreId)
      }
    }
  }

  private func clearCurrentCookies(storeId: String? = nil) async {
    let selectedId = storeId ?? currentLoginStore()
    guard selectedId != nil else { return }
    guard let selectedId else { return }
    for cookie in await cookies(storeId: selectedId) {
      await deleteCookie(cookie, storeId: selectedId)
    }
  }

  private func currentLoginStore() -> String? {
    lock.withLock { activeLoginStoreId }
  }

  @MainActor
  private func websiteDataStore(_ storeId: String) -> WKWebsiteDataStore {
    if #available(iOS 17.0, *), let identifier = UUID(uuidString: storeId) {
      return CueWebsiteDataStoreRegistry.store(for: identifier)
    }
    return .default()
  }

  @MainActor
  private func removeWebsiteDataStore(_ identifier: UUID) async {
    await CueWebsiteDataStoreRegistry.remove(for: identifier)
  }

  private func keychainKey(_ accountId: String, staged: Bool = false) -> String { "hermes.cue.cookies.\(accountId)\(staged ? ".staged" : "")" }
  private func currentAccount() -> String {
    lock.withLock { activeAccountId ?? "" }
  }
  private func sessionToken(accountId: String) -> String? {
    guard !accountId.isEmpty, let stored = loadCookieData(accountId: accountId) else { return nil }
    if let data = stored.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      let pairs = rows.compactMap { row -> String? in
        guard let name = row["name"] as? String, let value = row["value"] as? String,
              !((row["expires"] as? Double).map { Date(timeIntervalSince1970: $0) <= Date() } ?? false) else { return nil }
        return "\(name)=\(value)"
      }
      return Self.sessionToken(in: pairs.joined(separator: "; "))
    }
    return Self.sessionToken(in: stored)
  }
  private func stopSockets(for accountId: String) {
    let tasks = lock.withLock {
      let keys = sockets.keys.filter { $0.hasPrefix("\(accountId)::") }
      let tasks = keys.compactMap { sockets.removeValue(forKey: $0) }
      for key in keys { socketReady.remove(key) }
      for task in tasks {
        socketSessions.removeValue(forKey: ObjectIdentifier(task))
        socketTokens.removeValue(forKey: ObjectIdentifier(task))
      }
      return tasks
    }
    tasks.forEach { $0.cancel(with: .normalClosure, reason: nil) }
  }
  private func stopAllSockets() {
    let tasks = lock.withLock {
      let tasks = Array(sockets.values)
      sockets.removeAll()
      socketSessions.removeAll()
      socketTokens.removeAll()
      socketReady.removeAll()
      return tasks
    }
    tasks.forEach { $0.cancel(with: .normalClosure, reason: nil) }
  }
  private static func isCueSessionCookieName(_ name: String) -> Bool {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return false }
    if ["cue_session_id", "session_id", "cue_session", "__Secure-cue.session_token", "__Secure-better-auth.session_token"].contains(trimmed) {
      return true
    }
    let lower = trimmed.lowercased()
    return (lower.hasPrefix("cue") || lower.hasPrefix("manus")) && (lower.contains("session") || lower.contains("token") || lower.contains("auth"))
  }

  private static func sessionToken(in cookies: [HTTPCookie]) -> String? {
    func originRank(_ domain: String) -> Int {
      let clean = domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      if clean == "cue.im" { return 4 }
      if clean.hasSuffix(".cue.im") { return 3 }
      if clean == "manus.im" || clean.hasSuffix(".manus.im") { return 2 }
      return 0
    }
    func nameRank(_ name: String) -> Int {
      switch name {
      case "cue_session_id": return 4
      case "session_id": return 3
      case "__Secure-cue.session_token": return 2
      case "__Secure-better-auth.session_token": return 1
      default: return 0
      }
    }
    let candidates = cookies.filter { cookie in
      !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
      isCueSessionCookieName(cookie.name) &&
      originRank(cookie.domain) > 0 &&
      (cookie.expiresDate.map { $0 > Date() } ?? true)
    }.sorted { lhs, rhs in
      let lo = originRank(lhs.domain), ro = originRank(rhs.domain)
      if lo != ro { return lo > ro }
      let ln = nameRank(lhs.name), rn = nameRank(rhs.name)
      if ln != rn { return ln > rn }
      return lhs.path.count < rhs.path.count
    }
    return candidates.first?.value.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func sessionToken(in cookieHeader: String) -> String? {
    let names: [String] = ["cue_session_id", "session_id", "cue_session", "__Secure-cue.session_token", "__Secure-better-auth.session_token"]
    var found: [String: String] = [:]
    for item in cookieHeader.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init)
      if pair.count == 2 {
        let key = pair[0].trimmingCharacters(in: .whitespaces)
        let val = pair[1].trimmingCharacters(in: .whitespaces)
        if !val.isEmpty, isCueSessionCookieName(key) { found[key] = val }
      }
    }
    for name in names {
      if let value = found[name] { return value }
    }
    return found.values.first
  }

  private static func apiCookieHeader(_ cookies: [HTTPCookie], host: String, path: String) -> String? {
    let baseHeader = Self.cookieHeader(cookies, host: host, path: path)
    let normalizedHost = host.lowercased()
    guard normalizedHost == "api.manus.im" || normalizedHost.hasSuffix(".manus.im") else {
      return baseHeader
    }
    guard let token = Self.sessionToken(in: cookies), !token.isEmpty else {
      return baseHeader
    }
    if let baseHeader, !baseHeader.isEmpty {
      let existingNames = Set(baseHeader.split(separator: ";").compactMap { $0.split(separator: "=", maxSplits: 1).first?.trimmingCharacters(in: .whitespaces) })
      if existingNames.contains("session_id") { return baseHeader }
      return "session_id=\(token); \(baseHeader)"
    }
    return "session_id=\(token)"
  }
  private func saveCookieHeader(accountId: String, cookies: [HTTPCookie], staged: Bool = false) throws {
    let rows: [[String: Any]] = cookies.map { cookie in
      var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
      if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
      return row
    }
    let data = try JSONSerialization.data(withJSONObject: rows)
    try saveCookieData(accountId: accountId, value: String(data: data, encoding: .utf8) ?? "", staged: staged)
  }
  private func saveCookieData(accountId: String, value: String, staged: Bool) throws {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId, staged: staged), kSecAttrAccount as String: accountId]
    let data = value.data(using: .utf8) ?? Data()
    let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if updated == errSecSuccess { return }
    var add = query
    add[kSecValueData as String] = data
    guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw self.error("Unable to save Cue account session", code: 500) }
  }
  private func loadCookieHeader(accountId: String, host: String = "api.manus.im", path: String = "/", staged: Bool = false) -> String? {
    guard let stored = loadCookieData(accountId: accountId, staged: staged) else { return nil }
    if let data = stored.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      let cookies = rows.compactMap { row -> HTTPCookie? in
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { return nil }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        return HTTPCookie(properties: properties)
      }
      return Self.apiCookieHeader(cookies, host: host, path: path)
    }
    return stored
  }
  private static func cookieHeader(_ cookies: [HTTPCookie], host: String, path: String) -> String? {
    let normalizedHost = host.lowercased()
    let normalizedPath = path.isEmpty ? "/" : path
    let pairs = cookies.filter { cookie in
      let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      let domainMatches = normalizedHost == domain || (cookie.domain.hasPrefix(".") && normalizedHost.hasSuffix(".\(domain)"))
      let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
      let pathMatches = normalizedPath == cookiePath || (normalizedPath.hasPrefix(cookiePath) && (cookiePath.hasSuffix("/") || normalizedPath.dropFirst(cookiePath.count).first == "/"))
      let isUnexpired = cookie.expiresDate.map { $0 > Date() } ?? true
      return domainMatches && pathMatches && isUnexpired
    }.sorted { $0.path.count > $1.path.count }.map { "\($0.name)=\($0.value)" }
    return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
  }
  private func loadCookieData(accountId: String, staged: Bool = false) -> String? {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId, staged: staged), kSecAttrAccount as String: accountId, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }
  private func deleteCookieHeader(accountId: String, staged: Bool = false) {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId, staged: staged), kSecAttrAccount as String: accountId]
    SecItemDelete(query as CFDictionary)
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self, weak task] result in
      guard let self, let task else { return }
      let sessionId = self.sessionId(for: task)
      switch result {
      case .success(let message):
        let value: String
        switch message {
        case .string(let string): value = string
        case .data(let data): value = String(data: data, encoding: .utf8) ?? ""
        @unknown default: value = ""
        }
        if value == "2" || value.hasPrefix("2") {
          task.send(.string("3")) { _ in }
        } else if value.hasPrefix("0") {
          let token = self.token(for: task)
          let payload = try? JSONSerialization.data(withJSONObject: ["token": token])
          let json = payload.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
          task.send(.string("40\(json)")) { error in
            let parts = sessionId.split(separator: "::", maxSplits: 1).map(String.init)
            if let error { self.sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : sessionId, "type": "error", "error": error.localizedDescription]) }
          }
        } else if value.hasPrefix("40") {
          let parts = sessionId.split(separator: "::", maxSplits: 1).map(String.init)
          let accountId = parts.first ?? ""
          let rawSessionId = parts.count > 1 ? parts[1] : sessionId
          let join = ["message", ["id": self.eventId(), "timestamp": Int(Date().timeIntervalSince1970 * 1000), "type": "join_session", "sessionId": rawSessionId, "lastMessageId": "new_session", "version": 2]] as [Any]
          if let data = try? JSONSerialization.data(withJSONObject: join), let json = String(data: data, encoding: .utf8) { task.send(.string("42\(json)")) { _ in } }
          self.lock.lock()
          self.socketReady.insert(sessionId)
          self.lock.unlock()
          self.sendEvent("onCueSocketEvent", ["accountId": accountId, "sessionId": rawSessionId, "type": "ready"])
        } else {
          let parts = sessionId.split(separator: "::", maxSplits: 1).map(String.init)
          self.sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : sessionId, "type": "packet", "data": value])
        }
        self.receive(task)
      case .failure(let error):
        let parts = sessionId.split(separator: "::", maxSplits: 1).map(String.init)
        self.sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : sessionId, "type": "error", "error": error.localizedDescription])
        self.lock.lock()
        self.sockets.removeValue(forKey: sessionId)
        self.socketSessions.removeValue(forKey: ObjectIdentifier(task))
        self.socketTokens.removeValue(forKey: ObjectIdentifier(task))
        self.socketReady.remove(sessionId)
        self.lock.unlock()
      }
    }
  }

  private func sessionId(for task: URLSessionWebSocketTask) -> String {
    lock.lock()
    defer { lock.unlock() }
    return socketSessions[ObjectIdentifier(task)] ?? ""
  }

  private func token(for task: URLSessionWebSocketTask) -> String {
    lock.lock()
    defer { lock.unlock() }
    return socketTokens[ObjectIdentifier(task)] ?? ""
  }

  private func endOfficialVoiceCallRequest(accountId: String, sessionId: String, callId: String) async {
    guard !accountId.isEmpty, !sessionId.isEmpty, !callId.isEmpty,
          let cookieHeader = await self.accountCookieHeader(accountId: accountId, host: "api.manus.im", path: "/api/chat/voiceCall/end"),
          !cookieHeader.isEmpty,
          let endUrl = URL(string: "https://api.manus.im/api/chat/voiceCall/end") else {
      return
    }
    var request = URLRequest(url: endUrl)
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    request.httpMethod = "POST"
    request.timeoutInterval = 10
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
    request.setValue("https://cue.im/", forHTTPHeaderField: "Referer")
    request.setValue("ios", forHTTPHeaderField: "x-client-type")
    request.setValue("1.0.7", forHTTPHeaderField: "x-client-version")
    request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
    request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
    if let sessionCookie = Self.sessionToken(in: cookieHeader) {
      request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
      request.setValue(sessionCookie, forHTTPHeaderField: "X-Api-Key")
    }
    request.httpBody = try? JSONSerialization.data(withJSONObject: ["sessionId": sessionId, "callId": callId])
    _ = try? await self.accountSession.data(for: request)
  }

  private func sendUserMessage(_ task: URLSessionWebSocketTask, accountId: String, sessionId: String, text: String, attachments: [[String: Any]] = []) {
    let packet: [Any] = ["message", ["id": eventId(), "timestamp": Int(Date().timeIntervalSince1970 * 1000), "type": "user_message", "sessionId": sessionId, "messageType": "text", "taskMode": "standard", "content": text, "attachments": attachments, "deliveryMode": "interrupt"]]
    guard let data = try? JSONSerialization.data(withJSONObject: packet), let json = String(data: data, encoding: .utf8) else { return }
    task.send(.string("42\(json)")) { [weak self] error in
      if let error { self?.sendEvent("onCueSocketEvent", ["accountId": accountId, "sessionId": sessionId, "type": "error", "error": error.localizedDescription]) }
      else { self?.sendEvent("onCueSocketEvent", ["accountId": accountId, "sessionId": sessionId, "type": "sent", "text": text]) }
    }
  }

  private func key(_ accountId: String, _ sessionId: String) -> String { "\(accountId)::\(sessionId)" }
  private func error(_ message: String, code: Int) -> NSError { NSError(domain: "HermesCue", code: code, userInfo: [NSLocalizedDescriptionKey: message]) }

  private func eventId() -> String {
    let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
    var bytes = [UInt8](repeating: 0, count: 22)
    let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    if status != errSecSuccess {
      var generator = SystemRandomNumberGenerator()
      bytes = bytes.map { _ in UInt8.random(in: 0...UInt8.max, using: &generator) }
    }
    return String(bytes.map { alphabet[Int($0) % alphabet.count] })
  }

  private func handleSocketDidOpen(_ webSocketTask: URLSessionWebSocketTask) {
    let value = sessionId(for: webSocketTask)
    let parts = value.split(separator: "::", maxSplits: 1).map(String.init)
    sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : value, "type": "open"])
  }

  private func handleSocketDidClose(_ webSocketTask: URLSessionWebSocketTask, closeCode: URLSessionWebSocketTask.CloseCode) {
    let value = sessionId(for: webSocketTask)
    let parts = value.split(separator: "::", maxSplits: 1).map(String.init)
    sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : value, "type": "close", "code": closeCode.rawValue])
  }
}
