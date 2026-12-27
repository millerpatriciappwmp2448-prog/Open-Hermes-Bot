import AuthenticationServices
import ExpoModulesCore
import Foundation
import HermesCore
import UIKit
import WebKit

final class CueAccountWebView: ExpoView, WKNavigationDelegate, WKUIDelegate {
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
  private var processTerminateCount = 0
  private var lastProcessTerminateAt: Date = .distantPast

  deinit {
    progressObservation?.invalidate()
    loadingObservation?.invalidate()
    urlObservation?.invalidate()
    let wv = webView
    let popups = Array(popupViews.values)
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
          wv.stopLoading()
          wv.removeFromSuperview()
        }
      }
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
    } else if let fg = foregroundWebView {
      observe(fg)
    }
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
    guard !storeId.isEmpty, UUID(uuidString: storeId) != nil, !sourceUrl.isEmpty else { return }
    if webView == nil || loadedStoreId != storeId {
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
      webView?.navigationDelegate = nil
      webView?.uiDelegate = nil
      webView?.stopLoading()
      webView?.removeFromSuperview()
      let configuration = WKWebViewConfiguration()
      guard let identifier = UUID(uuidString: storeId) else { return }
      configuration.websiteDataStore = HermesWebsiteDataStoreRegistry.store(for: identifier)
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

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    processTerminateCount = 0
    if popupViews[ObjectIdentifier(webView)] != nil { activePopup = webView }
    emitNavigation(for: webView)
    onLoadEnd([:])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let now = Date()
    if now.timeIntervalSince(lastProcessTerminateAt) > 30 {
      processTerminateCount = 0
    }
    lastProcessTerminateAt = now
    processTerminateCount += 1
    if processTerminateCount <= 2 {
      webView.reload()
    } else {
      onError(["message": "Web content process terminated repeatedly. Please retry or use Safari login."])
    }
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
final class CueWebAuthPresentationContext: NSObject, ASWebAuthenticationPresentationContextProviding {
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
