import AuthenticationServices
import ExpoModulesCore
import Foundation
import HermesCore
import Network
import Security
import UIKit
import WebKit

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
  private let cookieMutationGate = HermesAsyncMutex()
  private let lock = NSLock()
  private var activeAccountId: String?
  private var activeLoginStoreId: String?
  private var directSessionTokens: [String: String] = [:]
  private var sockets: [String: URLSessionWebSocketTask] = [:]
  private var socketSessions: [ObjectIdentifier: String] = [:]
  private var socketTokens: [ObjectIdentifier: String] = [:]
  private var socketReady: Set<String> = []
  private var cookieCache: [String: (cookies: [HTTPCookie], fetchedAt: Date)] = [:]
  private var lastSavedCookieSignature: [String: String] = [:]
  private var foregroundObserver: NSObjectProtocol?
  private let networkWatcher = HermesNetworkPathWatcher(label: "hermes.cue.network.path")
  deinit {
    if let observer = foregroundObserver {
      NotificationCenter.default.removeObserver(observer)
      foregroundObserver = nil
    }
    networkWatcher.stop()
    let tasks = lock.withLock { () -> [URLSessionWebSocketTask] in
      let all = Array(sockets.values)
      sockets.removeAll()
      socketSessions.removeAll()
      socketTokens.removeAll()
      socketReady.removeAll()
      return all
    }
    tasks.forEach { $0.cancel(with: .goingAway, reason: nil) }
  }
  private var _socketDelegate: CueWebSocketDelegate?
  private var _accountSession: HermesManagedSession?
  private var _socketSession: HermesManagedSession?

  private static func configureEphemeralTransport(_ configuration: URLSessionConfiguration) {
    HermesNetworkTransport.configureEphemeral(configuration)
  }

  private func makeEphemeralAccountSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    Self.configureEphemeralTransport(configuration)
    return URLSession(configuration: configuration)
  }

  private func currentSocketDelegateLocked() -> CueWebSocketDelegate {
    if let existing = _socketDelegate { return existing }
    let delegate = CueWebSocketDelegate()
    delegate.onOpen = { [weak self] task in self?.handleSocketDidOpen(task) }
    delegate.onClose = { [weak self] task, closeCode in self?.handleSocketDidClose(task, closeCode: closeCode) }
    _socketDelegate = delegate
    return delegate
  }

  private var accountSession: HermesManagedSession {
    lock.withLock {
      if let existing = _accountSession { return existing }
      let created = HermesManagedSession(session: makeEphemeralAccountSession())
      _accountSession = created
      return created
    }
  }

  private var socketSession: HermesManagedSession {
    lock.withLock {
      if let existing = _socketSession { return existing }
      let configuration = URLSessionConfiguration.ephemeral
      configuration.httpCookieStorage = nil
      configuration.httpShouldSetCookies = false
      Self.configureEphemeralTransport(configuration)
      let created = HermesManagedSession(session: URLSession(configuration: configuration, delegate: currentSocketDelegateLocked(), delegateQueue: nil))
      _socketSession = created
      return created
    }
  }

  private func performAccountData(for request: URLRequest) async throws -> (Data, URLResponse) {
    for _ in 0..<3 {
      if let result = try await self.accountSession.data(for: request) {
        return result
      }
    }
    let fallback = makeEphemeralAccountSession()
    defer { fallback.finishTasksAndInvalidate() }
    return try await fallback.data(for: request)
  }

  private func makeCueWebSocketTask(with request: URLRequest) -> URLSessionWebSocketTask {
    for _ in 0..<3 {
      if let task = self.socketSession.makeWebSocketTask(with: request) {
        return task
      }
    }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    Self.configureEphemeralTransport(configuration)
    let delegate = lock.withLock { currentSocketDelegateLocked() }
    let fallback = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    let task = fallback.webSocketTask(with: request)
    fallback.finishTasksAndInvalidate()
    return task
  }

  private func rebuildNetworkSessions() {
    stopAllSockets()
    let newAccount = HermesManagedSession(session: makeEphemeralAccountSession())

    let socketConfig = URLSessionConfiguration.ephemeral
    socketConfig.httpCookieStorage = nil
    socketConfig.httpShouldSetCookies = false
    Self.configureEphemeralTransport(socketConfig)

    let (oldAccount, oldSocket) = lock.withLock { () -> (HermesManagedSession?, HermesManagedSession?) in
      let prevAccount = _accountSession
      let prevSocket = _socketSession
      _accountSession = newAccount
      _socketSession = HermesManagedSession(session: URLSession(configuration: socketConfig, delegate: currentSocketDelegateLocked(), delegateQueue: nil))
      return (prevAccount, prevSocket)
    }
    oldAccount?.retire()
    oldSocket?.retire()
  }

  private func startNetworkPathMonitor() {
    networkWatcher.start { [weak self] in
      self?.probeActiveSockets()
    }
  }

  private func stopNetworkPathMonitor() {
    networkWatcher.stop()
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
        _ = self.lock.withLock {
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
      try await self.cookieMutationGate.withLock {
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
            throw self.error("This Cue login store belongs to a different account.", code: 409)
          } else {
            self.lock.withLock {
              self.activeLoginStoreId = nil
              self.activeAccountId = nil
            }
            throw self.error("Unable to verify this Cue login store. Existing cookies were preserved; retry when the service is available.", code: 503)
          }
        } else if !accountId.isEmpty {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        }
      }
    }

    AsyncFunction("captureAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      try await self.cookieMutationGate.withLock {
        var cookies: [HTTPCookie] = []
        for attempt in 0..<6 {
          cookies = await self.cookies(storeId: storeId)
          if !cookies.isEmpty { break }
          if attempt < 5 { try? await Task.sleep(nanoseconds: 350_000_000) }
        }
        guard !cookies.isEmpty else { throw self.error("No Cue website session found. Sign in first.", code: 401) }
        try self.saveCookieHeader(accountId: accountId, cookies: cookies, staged: true)
        self.invalidateCookieCache(storeId: storeId, accountId: accountId)
      }
    }

    AsyncFunction("stagedRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.stagedHttp(accountId: accountId, path: path, method: method, body: body)
    }

    AsyncFunction("commitStagedAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      try await self.cookieMutationGate.withLock {
        guard let staged = self.loadCookieData(accountId: accountId, staged: true) else {
          throw self.error("Staged Cue account session not found. Sign in again.", code: 404)
        }
        let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
        let oldTok = self.loadCookieData(accountId: accountId, staged: false)
          .flatMap { HermesKeychainVault.decodeCookies(from: $0) }
          .flatMap { Self.sessionToken(in: $0) }
        let newTok = HermesKeychainVault.decodeCookies(from: staged)
          .flatMap { Self.sessionToken(in: $0) }
        if oldTok != newTok || (newTok?.isEmpty == false) {
          HermesKeychainVault.recordSupersededToken(defaultsKey: self.supersededSessionKey(accountId), oldValue: oldTok, currentValue: newTok)
        }
        try self.saveCookieData(accountId: accountId, value: staged, staged: false)
        self.deleteCookieHeader(accountId: accountId, staged: true)
        self.invalidateCookieCache(storeId: storeId, accountId: accountId)
        self.lock.withLock {
          self.activeLoginStoreId = storeId
          self.activeAccountId = accountId
        }
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        let liveCookies = await self.cookies(storeId: storeId)
        if liveCookies.isEmpty || previousStoreId != storeId && Self.sessionToken(in: liveCookies) == nil {
          await self.restoreCookieHeader(staged, storeId: storeId, clearExisting: true)
        }
      }
    }

    AsyncFunction("discardStagedAccount") { (accountId: String) async -> Void in
      await self.cookieMutationGate.withLock {
        self.deleteCookieHeader(accountId: accountId, staged: true)
      }
    }

    AsyncFunction("activateAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Cue login store", code: 400) }
      guard let header = self.loadCookieData(accountId: accountId) else { throw self.error("Saved Cue account session not found. Sign in again.", code: 404) }
      try await self.cookieMutationGate.withLock {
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
            return
          }
          if identity != .rejected {
            self.lock.withLock {
              self.activeLoginStoreId = nil
              self.activeAccountId = nil
            }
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
          throw self.error(restoredIdentity == .mismatched ? "The saved Cue session belongs to a different account." : "Unable to verify the restored Cue account session.", code: restoredIdentity == .mismatched ? 409 : 503)
        }
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        try? self.saveCookieHeader(accountId: accountId, cookies: await self.cookies(storeId: storeId))
      }
    }

    AsyncFunction("clearLoginSession") { (storeId: String) async -> Void in
      await self.cookieMutationGate.withLock {
        self.lock.withLock {
          self.directSessionTokens.removeValue(forKey: storeId)
          if self.activeLoginStoreId == storeId {
            self.activeAccountId = nil
            self.activeLoginStoreId = nil
          }
        }
      }
    }

    AsyncFunction("removeLoginStore") { (storeId: String) async -> Void in
      _ = self.lock.withLock {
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
      let (data, response) = try await self.performAccountData(for: request)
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
      let (data, response) = try await self.performAccountData(for: request)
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
      await self.cookieMutationGate.withLock {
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
      }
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
        let isSecure = (row["secure"] as? Bool) ?? true
        var props: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: path, .name: name, .value: value, .expires: expiry]
        if isSecure { props[.secure] = "TRUE" }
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
      await self.cookieMutationGate.withLock {
        self.lock.withLock {
          self.activeLoginStoreId = storeId
          if let token = primaryToken {
            self.directSessionTokens[storeId] = token
          }
        }
        let existing = await self.cookies(storeId: storeId)
        for cookie in cookiesToSet {
          await self.setCookieReplacingDomainDuplicates(cookie, storeId: storeId, existingCookies: existing)
        }
        self.invalidateCookieCache(storeId: storeId)
      }
    }

    AsyncFunction("exportSessionCookies") { (accountId: String) async throws -> [[String: Any]] in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      var collected: [HTTPCookie] = []
      if let storeId = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanId)), UUID(uuidString: storeId) != nil {
        collected = await self.cookies(storeId: storeId)
      }
      if !collected.contains(where: { Self.isCueSessionCookieName($0.name) && !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
         let stored = self.loadCookieData(accountId: cleanId),
         let decoded = HermesKeychainVault.decodeCookies(from: stored) {
        collected = decoded
      }
      let filtered = collected.filter { cookie in
        let cleanDomain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        let domainOk = cleanDomain == "cue.im" || cleanDomain.hasSuffix(".cue.im") || cleanDomain == "manus.im" || cleanDomain.hasSuffix(".manus.im")
        return domainOk && !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      }
      guard !filtered.isEmpty else {
        throw self.error("未找到可导出的 Cue 会话 Cookie，请先登录账号。", code: 404)
      }
      return filtered.map { cookie in
        var row: [String: Any] = [
          "name": cookie.name,
          "value": cookie.value,
          "domain": cookie.domain,
          "path": cookie.path,
          "secure": cookie.isSecure,
          "httpOnly": cookie.isHTTPOnly,
        ]
        if let expires = cookie.expiresDate {
          row["expires"] = expires.timeIntervalSince1970
        }
        return row
      }
    }

    AsyncFunction("setProxyConfig") { (config: [String: Any]) async -> Void in
      HermesProxySettings.save(config)
      await MainActor.run {
        HermesWebsiteDataStoreRegistry.applyProxyToCachedStores()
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
      let task = self.makeCueWebSocketTask(with: request)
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
      task.send(.string(packet)) { [weak self] error in
        if let error { self?.sendEvent("onCueSocketEvent", ["accountId": accountId, "sessionId": sessionId, "type": "error", "error": error.localizedDescription]) }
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
      self.invalidateCookieCache(storeId: storeId, accountId: accountId)
      await self.cookieMutationGate.withLock {
        self.lock.withLock {
          if let storeId { self.directSessionTokens.removeValue(forKey: storeId) }
          let isActive = self.activeAccountId == accountId
          if isActive {
            self.activeAccountId = nil
            if self.activeLoginStoreId == storeId { self.activeLoginStoreId = nil }
          }
        }
        UserDefaults.standard.removeObject(forKey: self.accountStoreKey(accountId))
        HermesKeychainVault.clearSupersededTokens(defaultsKey: self.supersededSessionKey(accountId))
      }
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
      let (data, response) = try await self.performAccountData(for: request)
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
      guard let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        throw self.error("Cue server did not return LiveKit call credentials.", code: 502)
      }
      let dicts = [json, json["data"] as? [String: Any], json["result"] as? [String: Any]].compactMap { $0 }
      func pickString(_ keys: [String]) -> String {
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
      let livekitUrl = pickString(["livekitUrl", "livekit_url", "wsUrl", "ws_url", "url"])
      let participantToken = pickString(["participantToken", "participant_token", "token", "accessToken", "access_token", "roomToken", "room_token"])
      guard !livekitUrl.isEmpty, !participantToken.isEmpty else {
        throw self.error("Cue server did not return LiveKit call credentials.", code: 502)
      }
      let callId = pickString(["callId", "call_id", "id"])
      let storeId = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanAccountId))
      _ = await MainActor.run {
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
      let (_, response) = try await self.performAccountData(for: request)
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
      let (tasks, oldAccount, oldSocket) = self.lock.withLock { () -> ([URLSessionWebSocketTask], HermesManagedSession?, HermesManagedSession?) in
        let tasks = Array(self.sockets.values)
        self.sockets.removeAll()
        self.socketSessions.removeAll()
        self.socketTokens.removeAll()
        self.socketReady.removeAll()
        let prevAccount = self._accountSession
        let prevSocket = self._socketSession
        self._accountSession = nil
        self._socketSession = nil
        return (tasks, prevAccount, prevSocket)
      }
      tasks.forEach { $0.cancel(with: .goingAway, reason: nil) }
      oldAccount?.retire()
      oldSocket?.retire(cancelExisting: true)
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
    invalidateCookieCache(storeId: storeId)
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
    invalidateCookieCache(storeId: storeId)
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
      let resumeLock = NSLock()
      var resumed = false
      let finishLogin: (Result<String, Error>) -> Void = { result in
        resumeLock.lock()
        guard !resumed else {
          resumeLock.unlock()
          return
        }
        resumed = true
        resumeLock.unlock()
        switch result {
        case .success(let value): continuation.resume(returning: value)
        case .failure(let error): continuation.resume(throwing: error)
        }
      }
      let context = CueWebAuthPresentationContext()
      let session = ASWebAuthenticationSession(url: loginUrl, callbackURLScheme: "cuedev") { callbackUrl, authError in
        Task { @MainActor in
          CueWebAuthPresentationContext.activeSession = nil
          CueWebAuthPresentationContext.activeContext = nil
        }
        if let authError {
          finishLogin(.failure(authError))
          return
        }
        guard let callbackUrl,
              let components = URLComponents(url: callbackUrl, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "cuedev" else {
          finishLogin(.failure(NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Cue Safari login did not return a valid callback."])))
          return
        }
        let route = "\(components.host ?? "")\(components.path)".trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        guard route == "oauth/desktop-callback" else {
          finishLogin(.failure(NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Unexpected Cue callback route."])))
          return
        }
        let items = components.queryItems ?? []
        let returnedNonce = items.first(where: { $0.name == "nonce" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let token = items.first(where: { $0.name == "token" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard returnedNonce == nonce, !token.isEmpty, token.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
          finishLogin(.failure(NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "Cue Safari callback token verification failed."])))
          return
        }
        finishLogin(.success(token))
      }
      session.presentationContextProvider = context
      session.prefersEphemeralWebBrowserSession = preferEphemeral
      CueWebAuthPresentationContext.activeSession = session
      CueWebAuthPresentationContext.activeContext = context
      if !session.start() {
        CueWebAuthPresentationContext.activeSession = nil
        CueWebAuthPresentationContext.activeContext = nil
        finishLogin(.failure(NSError(domain: "HermesCue", code: 500, userInfo: [NSLocalizedDescriptionKey: "Unable to start Safari authentication session."])))
      }
    }
  }

  private func currentCredentials(host: String, path: String) async -> (cookieHeader: String, sessionToken: String?, accountId: String)? {
    let result = await cookieMutationGate.withLock { () -> (String, String?, String)? in
      let values = await cookies()
      let accountId = currentAccount()
      if !accountId.isEmpty, !values.isEmpty { try? saveCookieHeader(accountId: accountId, cookies: values) }
      let header = Self.apiCookieHeader(values, host: host, path: path)
      let token = Self.sessionToken(in: values) ?? Self.sessionToken(in: header ?? "")
      guard let header else { return nil }
      return (header, token, accountId)
    }
    return result
  }

  private func accountStoreKey(_ accountId: String) -> String { "hermes.cue.account-store.\(accountId)" }

  private func verifyAccountIdentity(accountId: String, storeId: String) async -> HermesAccountIdentityCheck {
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
      guard let (data, response) = try? await performAccountData(for: request), let http = response as? HTTPURLResponse else { continue }
      if http.statusCode == 401 { return .rejected }
      if http.statusCode == 403 {
        let lower = String(decoding: data, as: UTF8.self).lowercased()
        if lower.contains("unauthenticated") || lower.contains("session_expired") || lower.contains("invalid_session") {
          return .rejected
        }
        return .inconclusive
      }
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

  private func invalidateCookieCache(storeId: String? = nil, accountId: String? = nil) {
    lock.withLock {
      if let storeId, !storeId.isEmpty {
        cookieCache.removeValue(forKey: storeId)
      } else if storeId == nil {
        cookieCache.removeAll()
      }
      if let accountId, !accountId.isEmpty {
        lastSavedCookieSignature.removeValue(forKey: accountId)
      }
    }
  }

  private static func cookieSnapshotSignature(_ cookies: [HTTPCookie]) -> String {
    cookies
      .map { "\($0.name)|\($0.domain)|\($0.path)|\($0.value)" }
      .sorted()
      .joined(separator: "\n")
  }

  private static let cueAuthCookieNames: Set<String> = ["session_id", "cue_session_id", "manus_session", "auth_token", "access_token"]

  private func supersededSessionKey(_ accountId: String) -> String { "hermes.cue.superseded-sess.\(accountId)" }

  private func setCookieReplacingDomainDuplicates(_ cookie: HTTPCookie, storeId: String, existingCookies: [HTTPCookie]? = nil) async {
    let current: [HTTPCookie]
    if let existingCookies {
      current = existingCookies
    } else {
      current = await cookies(storeId: storeId)
    }
    let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
    let targetPath = cookie.path.isEmpty ? "/" : cookie.path
    for old in current {
      let oldPath = old.path.isEmpty ? "/" : old.path
      if old.name == cookie.name
        && HermesKeychainVault.normalizedCookieDomain(old.domain) == normDomain
        && oldPath == targetPath
        && old.domain != cookie.domain {
        await deleteCookie(old, storeId: storeId)
      }
    }
    await setCookie(cookie, storeId: storeId)
  }

  private func accountCookieHeader(accountId: String, host: String, path: String) async -> String? {
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      let now = Date()
      let cached = lock.withLock { cookieCache[storeId] }
      if let cached, now.timeIntervalSince(cached.fetchedAt) < 8,
         !cached.cookies.isEmpty,
         let header = Self.apiCookieHeader(cached.cookies, host: host, path: path) {
        return header
      }
      let values = await cookies(storeId: storeId)
      if !values.isEmpty, let header = Self.apiCookieHeader(values, host: host, path: path) {
        let kcCookies = loadCookieData(accountId: accountId).flatMap { HermesKeychainVault.decodeCookies(from: $0) }
        let webTok = Self.sessionToken(in: values)
        let kcTok = kcCookies.flatMap { Self.sessionToken(in: $0) }
        if let kcTok, !kcTok.isEmpty {
          let webIsStale = (webTok == nil)
            || HermesKeychainVault.isSupersededToken(defaultsKey: supersededSessionKey(accountId), value: webTok ?? "")
          if webIsStale {
            if let kcCookies {
              let dedupedKc = HermesKeychainVault.deduplicatedCookies(kcCookies)
              lock.withLock {
                cookieCache[storeId] = (cookies: dedupedKc, fetchedAt: Date())
              }
              let authToRestore = dedupedKc.filter { Self.cueAuthCookieNames.contains($0.name.lowercased()) }
              Task { [weak self] in
                for cookie in authToRestore {
                  await self?.setCookieReplacingDomainDuplicates(cookie, storeId: storeId)
                }
              }
            }
            if let kcHeader = loadCookieHeader(accountId: accountId, host: host, path: path) {
              return kcHeader
            }
          } else if let webTok, webTok != kcTok {
            HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(accountId), oldValue: kcTok, currentValue: webTok)
          }
        }
        let sig = Self.cookieSnapshotSignature(values)
        let shouldSave = lock.withLock {
          cookieCache[storeId] = (cookies: values, fetchedAt: Date())
          let changed = lastSavedCookieSignature[accountId] != sig
          if changed { lastSavedCookieSignature[accountId] = sig }
          return changed
        }
        if shouldSave {
          try? saveCookieHeader(accountId: accountId, cookies: values)
        }
        return header
      }
    }
    return loadCookieHeader(accountId: accountId, host: host, path: path)
  }

  private func persistResponseCookies(_ response: HTTPURLResponse, accountId: String, staged: Bool = false) async {
    guard !accountId.isEmpty else { return }
    guard response.statusCode >= 200 && response.statusCode < 400 else { return }
    await cookieMutationGate.withLock {
      let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId))
      guard let currentRows = loadCookieData(accountId: accountId, staged: staged) else { return }
      guard let url = response.url, let host = url.host?.lowercased(), host == "api.manus.im" || host == "manus.im" || host.hasSuffix(".manus.im") else {
        return
      }
      let accountHost = host == "api.manus.im" ? "cue.im" : host
      let accountPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.path ?? "/"
      var fields: [String: String] = [:]
      for (key, value) in response.allHeaderFields {
        fields[String(describing: key)] = String(describing: value)
      }
      let now = Date()
      let updates = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url).filter { cookie in
        let domain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
        guard domain == "manus.im" || domain.hasSuffix(".manus.im") || domain == "cue.im" || domain.hasSuffix(".cue.im") else {
          return false
        }
        if Self.cueAuthCookieNames.contains(cookie.name.lowercased()) {
          let val = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
          if val.isEmpty { return false }
          if cookie.expiresDate.map({ $0 <= now }) == true { return false }
        }
        return true
      }
      guard !updates.isEmpty else { return }
      if !staged, let storeId {
        guard UserDefaults.standard.string(forKey: accountStoreKey(accountId)) == storeId else { return }
        let currentCookies = await cookies(storeId: storeId)
        for cookie in updates {
          let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
          let targetPath = cookie.path.isEmpty ? "/" : cookie.path
          let existing = currentCookies.first {
            $0.name == cookie.name
              && HermesKeychainVault.normalizedCookieDomain($0.domain) == normDomain
              && ($0.path.isEmpty ? "/" : $0.path) == targetPath
          }
          if cookie.expiresDate.map({ $0 <= now }) != true && (existing?.value != cookie.value || existing?.domain != cookie.domain) {
            for old in currentCookies where old.name == cookie.name
              && HermesKeychainVault.normalizedCookieDomain(old.domain) == normDomain
              && (old.path.isEmpty ? "/" : old.path) == targetPath
              && old.domain != cookie.domain {
              await deleteCookie(old, storeId: storeId)
            }
            await setCookie(cookie, storeId: storeId)
          } else if cookie.expiresDate.map({ $0 <= now }) == true && existing != nil {
            await deleteCookie(cookie, storeId: storeId)
          }
        }
      }
      let rowHost = staged ? "api.manus.im" : accountHost
      let path = staged ? "/" : accountPath
      let currentHeader = Optional(currentRows).flatMap { stored -> String? in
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
      guard staged || storeId == nil || UserDefaults.standard.string(forKey: accountStoreKey(accountId)) == storeId,
            loadCookieData(accountId: accountId, staged: staged) != nil else {
        return
      }
      var rows: [[String: Any]] = []
      if let data = currentRows.data(using: .utf8), let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
        rows = saved
      }
      let previousToken = HermesKeychainVault.decodeCookies(from: currentRows).flatMap { Self.sessionToken(in: $0) }
      for cookie in updates {
        let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
        let targetPath = cookie.path.isEmpty ? "/" : cookie.path
        rows.removeAll {
          ($0["name"] as? String) == cookie.name
            && HermesKeychainVault.normalizedCookieDomain($0["domain"] as? String ?? "") == normDomain
            && ($0["path"] as? String ?? "/") == targetPath
        }
        if cookie.expiresDate.map({ $0 > now }) ?? true, cookie.domain.lowercased().contains("manus.im") || cookie.domain.lowercased().contains("cue.im") {
          var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure, "httpOnly": cookie.isHTTPOnly]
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
        if !staged, let nextTok = HermesKeychainVault.decodeCookies(from: value).flatMap({ Self.sessionToken(in: $0) }), nextTok != previousToken {
          HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(accountId), oldValue: previousToken, currentValue: nextTok)
        }
        try? saveCookieData(accountId: accountId, value: value, staged: staged)
      }
      invalidateCookieCache(storeId: storeId, accountId: accountId)
    }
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
    let (data, response) = try await performAccountData(for: request)
    if let response = response as? HTTPURLResponse { await self.persistResponseCookies(response, accountId: accountId, staged: true) }
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }

  private func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId: accountId) else { return }
    await restoreCookieHeader(header)
  }

  private func restoreCookieHeader(_ header: String, storeId: String? = nil, clearExisting: Bool = true) async {
    guard let selectedStoreId = storeId ?? currentLoginStore() else { return }
    invalidateCookieCache(storeId: selectedStoreId)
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
    invalidateCookieCache(storeId: selectedId)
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
      return HermesWebsiteDataStoreRegistry.store(for: identifier)
    }
    return .default()
  }

  @MainActor
  private func removeWebsiteDataStore(_ identifier: UUID) async {
    await HermesWebsiteDataStoreRegistry.remove(for: identifier)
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
    let data = try HermesKeychainVault.encodeCookies(cookies)
    guard HermesKeychainVault.save(service: keychainKey(accountId, staged: staged), account: accountId, data: data) else {
      throw self.error("Unable to save Cue account session", code: 500)
    }
  }
  private func saveCookieData(accountId: String, value: String, staged: Bool) throws {
    let data = value.data(using: .utf8) ?? Data()
    guard HermesKeychainVault.save(service: keychainKey(accountId, staged: staged), account: accountId, data: data) else {
      throw self.error("Unable to save Cue account session", code: 500)
    }
  }
  private func loadCookieHeader(accountId: String, host: String = "api.manus.im", path: String = "/", staged: Bool = false) -> String? {
    guard let stored = loadCookieData(accountId: accountId, staged: staged) else { return nil }
    if let cookies = HermesKeychainVault.decodeCookies(from: stored) {
      return Self.apiCookieHeader(cookies, host: host, path: path)
    }
    return stored
  }
  private static func cookieHeader(_ cookies: [HTTPCookie], host: String, path: String) -> String? {
    HermesKeychainVault.cookieHeader(cookies, host: host, path: path)
  }
  private func loadCookieData(accountId: String, staged: Bool = false) -> String? {
    HermesKeychainVault.loadString(service: keychainKey(accountId, staged: staged), account: accountId)
  }
  private func deleteCookieHeader(accountId: String, staged: Bool = false) {
    if !staged {
      invalidateCookieCache(storeId: UserDefaults.standard.string(forKey: accountStoreKey(accountId)), accountId: accountId)
    }
    HermesKeychainVault.delete(service: keychainKey(accountId, staged: staged), account: accountId)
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
          task.send(.string("40\(json)")) { [weak self] error in
            let parts = sessionId.split(separator: "::", maxSplits: 1).map(String.init)
            if let error { self?.sendEvent("onCueSocketEvent", ["accountId": parts.first ?? "", "sessionId": parts.count > 1 ? parts[1] : sessionId, "type": "error", "error": error.localizedDescription]) }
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
        if self.sockets[sessionId] === task {
          self.sockets.removeValue(forKey: sessionId)
          self.socketReady.remove(sessionId)
        }
        self.socketSessions.removeValue(forKey: ObjectIdentifier(task))
        self.socketTokens.removeValue(forKey: ObjectIdentifier(task))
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
    _ = try? await self.performAccountData(for: request)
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
