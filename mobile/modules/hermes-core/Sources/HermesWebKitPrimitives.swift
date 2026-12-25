import Foundation
import UIKit
import WebKit

public actor HermesAsyncMutex {
  private var isLocked = false
  private var waiters: [CheckedContinuation<Void, Never>] = []

  public init() {}

  public func acquire() async {
    if !isLocked {
      isLocked = true
      return
    }
    await withCheckedContinuation { continuation in waiters.append(continuation) }
  }

  public func release() {
    if waiters.isEmpty {
      isLocked = false
    } else {
      waiters.removeFirst().resume()
    }
  }

  public nonisolated func withLock<T>(_ body: () async throws -> T) async rethrows -> T {
    await acquire()
    do {
      let result = try await body()
      await release()
      return result
    } catch {
      await release()
      throw error
    }
  }
}

public enum HermesAccountIdentityCheck: Sendable {
  case matching
  case mismatched
  case rejected
  case inconclusive
}

public final class HermesWeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
  private let onMessage: (Any) -> Void

  public init(_ onMessage: @escaping (Any) -> Void) {
    self.onMessage = onMessage
    super.init()
  }

  public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    onMessage(message.body)
  }
}

public enum HermesWebKitUtils {
  @MainActor
  public static func safariUserAgent() -> String {
    let parts = UIDevice.current.systemVersion.split(separator: ".")
    let major = parts.first.map(String.init) ?? "18"
    let minor = parts.count > 1 ? String(parts[1]) : "0"
    return "Mozilla/5.0 (iPhone; CPU iPhone OS \(major)_\(minor) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/\(major).\(minor) Mobile/15E148 Safari/604.1"
  }

  @MainActor
  public static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    return active?.windows.first(where: \.isKeyWindow) ?? active?.windows.first
  }

  @MainActor
  public static func topViewController(from view: UIView? = nil) -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = view?.window?.windowScene
      ?? scenes.first(where: { $0.activationState == .foregroundActive })
      ?? scenes.first
    var current = scene?.windows.first(where: \.isKeyWindow)?.rootViewController ?? scene?.windows.first?.rootViewController
    while let presented = current?.presentedViewController { current = presented }
    return current
  }

  @MainActor
  public static func makeHeadlessVoiceWebView(
    configuration: WKWebViewConfiguration,
    navigationDelegate: WKNavigationDelegate?,
    uiDelegate: WKUIDelegate?
  ) -> WKWebView {
    let window = keyWindow()
    let frame = window?.bounds ?? CGRect(x: 0, y: 0, width: 390, height: 844)
    let view = WKWebView(frame: frame, configuration: configuration)
    view.customUserAgent = safariUserAgent()
    view.alpha = 0.01
    view.isHidden = false
    view.isUserInteractionEnabled = false
    view.isOpaque = false
    view.backgroundColor = .clear
    view.accessibilityElementsHidden = true
    view.navigationDelegate = navigationDelegate
    view.uiDelegate = uiDelegate
    window?.insertSubview(view, at: 0)
    return view
  }
}
