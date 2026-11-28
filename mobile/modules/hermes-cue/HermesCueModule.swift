import ExpoModulesCore
import Foundation
import Security
import WebKit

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
  private var sockets: [String: URLSessionWebSocketTask] = [:]
  private var socketSessions: [ObjectIdentifier: String] = [:]
  private var socketTokens: [ObjectIdentifier: String] = [:]
  private var socketReady: Set<String> = []
  private lazy var socketDelegate: CueWebSocketDelegate = {
    let delegate = CueWebSocketDelegate()
    delegate.onOpen = { [weak self] task in self?.handleSocketDidOpen(task) }
    delegate.onClose = { [weak self] task, closeCode in self?.handleSocketDidClose(task, closeCode: closeCode) }
    return delegate
  }()
  private lazy var accountSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    return URLSession(configuration: configuration)
  }()
  private lazy var socketSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    return URLSession(configuration: configuration, delegate: socketDelegate, delegateQueue: nil)
  }()

  public func definition() -> ModuleDefinition {
    Name("HermesCue")
    Events("onCueSocketEvent")

    AsyncFunction("captureAccount") { (accountId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      await self.cookieMutationGate.acquire()
      do {
        let cookies = await self.cookies()
        guard !cookies.isEmpty else { throw self.error("No Cue website session found. Sign in first.", code: 401) }
        try self.saveCookieHeader(accountId: accountId, cookies: cookies)
        self.lock.lock()
        self.activeAccountId = accountId
        self.lock.unlock()
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("activateAccount") { (accountId: String) async throws -> Void in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard let header = self.loadCookieData(accountId: accountId) else { throw self.error("Saved Cue account session not found. Sign in again.", code: 404) }
      await self.cookieMutationGate.acquire()
      await self.restoreCookieHeader(header)
      self.lock.lock()
      self.activeAccountId = accountId
      self.lock.unlock()
      await self.cookieMutationGate.release()
    }

    AsyncFunction("clearLoginSession") { () async -> Void in
      await self.cookieMutationGate.acquire()
      self.lock.lock()
      self.activeAccountId = nil
      self.lock.unlock()
      await self.clearCurrentCookies()
      await self.cookieMutationGate.release()
    }

    AsyncFunction("request") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      guard !accountId.isEmpty else { throw self.error("Missing Cue account id", code: 400) }
      guard path.hasPrefix("/") && !path.hasPrefix("//") else {
        throw NSError(domain: "HermesCue", code: 400, userInfo: [NSLocalizedDescriptionKey: "Invalid Cue API path"])
      }
      let requestPath = URLComponents(string: path)?.path ?? "/"
      guard let cookieHeader = self.loadCookieHeader(accountId: accountId, host: "api.manus.im", path: requestPath), !cookieHeader.isEmpty else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue website session found. Sign in first."])
      }
      let url = URL(string: "https://api.manus.im\(path)")!
      var request = URLRequest(url: url)
      request.httpMethod = method == "GET" ? "GET" : "POST"
      request.timeoutInterval = 30
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.6", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = self.sessionToken(accountId: accountId) {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
      }
      if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
      let (data, response) = try await self.accountSession.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      let text = String(data: data, encoding: .utf8) ?? "{}"
      return ["status": status, "body": text]
    }

    AsyncFunction("currentRequest") { (path: String, method: String, body: String?) async throws -> [String: Any] in
      guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw self.error("Invalid Cue API path", code: 400) }
      let requestPath = URLComponents(string: path)?.path ?? "/"
      guard let credentials = await self.currentCredentials(host: "api.manus.im", path: requestPath), !credentials.cookieHeader.isEmpty else { throw self.error("No Cue website session found. Sign in first.", code: 401) }
      var request = URLRequest(url: URL(string: "https://api.manus.im\(path)")!)
      request.httpMethod = method == "GET" ? "GET" : "POST"
      request.timeoutInterval = 30
      request.setValue("application/json", forHTTPHeaderField: "Accept")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("1", forHTTPHeaderField: "Connect-Protocol-Version")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.6", forHTTPHeaderField: "x-client-version")
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue(credentials.cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = credentials.sessionToken { request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization") }
      if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
      let (data, response) = try await self.accountSession.data(for: request)
      return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
    }

    AsyncFunction("startSocket") { (accountId: String, sessionId: String) async throws -> Void in
      guard !accountId.isEmpty, !sessionId.isEmpty else { throw self.error("Missing Cue account or session id", code: 400) }
      let socketKey = self.key(accountId, sessionId)
      self.lock.lock()
      let existing = self.sockets[socketKey]
      self.lock.unlock()
      if let existing, existing.state == .running { return }
      guard let cookieHeader = self.loadCookieHeader(accountId: accountId, host: "api.manus.im", path: "/socket.io/"), !cookieHeader.isEmpty else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue website session found. Sign in first."])
      }
      let defaults = UserDefaults.standard
      let deviceKey = "hermes.cue.device-id.\(accountId)"
      let deviceId = defaults.string(forKey: deviceKey) ?? "hermes-ios-\(UUID().uuidString.lowercased())"
      defaults.set(deviceId, forKey: deviceKey)
      var components = URLComponents(string: "wss://api.manus.im/socket.io/")!
      components.queryItems = [
        URLQueryItem(name: "EIO", value: "4"), URLQueryItem(name: "transport", value: "websocket"),
        URLQueryItem(name: "locale", value: "zh-CN"), URLQueryItem(name: "tz", value: TimeZone.current.identifier),
        URLQueryItem(name: "clientType", value: "ios"), URLQueryItem(name: "clientVersion", value: "1.0.6"),
        URLQueryItem(name: "x-product-name", value: "manus-agents"), URLQueryItem(name: "deviceId", value: deviceId)
      ]
      var request = URLRequest(url: components.url!)
      request.setValue("https://cue.im", forHTTPHeaderField: "Origin")
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      if let sessionCookie = self.sessionToken(accountId: accountId) {
        request.setValue("Bearer \(sessionCookie)", forHTTPHeaderField: "Authorization")
      }
      request.setValue("manus-agents", forHTTPHeaderField: "x-product-name")
      request.setValue("ios", forHTTPHeaderField: "x-client-type")
      request.setValue("1.0.6", forHTTPHeaderField: "x-client-version")
      request.setValue(deviceId, forHTTPHeaderField: "x-client-id")
      let task = self.socketSession.webSocketTask(with: request)
      guard let token = self.sessionToken(accountId: accountId) else {
        throw NSError(domain: "HermesCue", code: 401, userInfo: [NSLocalizedDescriptionKey: "No Cue session credential found in website cookies."])
      }
      self.lock.lock()
      self.sockets[socketKey]?.cancel(with: .goingAway, reason: nil)
      self.sockets[socketKey] = task
      self.socketSessions[ObjectIdentifier(task)] = socketKey
      self.socketTokens[ObjectIdentifier(task)] = token
      self.socketReady.remove(socketKey)
      self.lock.unlock()
      task.resume()
      self.receive(task)
    }

    AsyncFunction("sendMessage") { (accountId: String, sessionId: String, text: String) async throws -> Void in
      let socketKey = self.key(accountId, sessionId)
      self.lock.lock()
      let task = self.sockets[socketKey]
      let isReady = self.socketReady.contains(socketKey)
      self.lock.unlock()
      guard let task else { throw self.error("Cue socket is not connected", code: 404) }
      if !isReady {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
          try await Task.sleep(nanoseconds: 100_000_000)
          self.lock.lock()
          let stillConnected = self.sockets[socketKey] === task
          let ready = self.socketReady.contains(socketKey)
          self.lock.unlock()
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
      self.lock.lock()
      let task = self.sockets[socketKey]
      self.lock.unlock()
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
      self.lock.lock()
      let task = self.sockets.removeValue(forKey: socketKey)
      if let task { self.socketSessions.removeValue(forKey: ObjectIdentifier(task)) }
      self.lock.unlock()
      task?.cancel(with: .normalClosure, reason: nil)
    }

    AsyncFunction("signOut") { (accountId: String) async -> Void in
      self.stopSockets(for: accountId)
      await self.cookieMutationGate.acquire()
      self.lock.lock()
      let isActive = self.activeAccountId == accountId
      if isActive { self.activeAccountId = nil }
      self.lock.unlock()
      if isActive { await self.clearCurrentCookies() }
      await self.cookieMutationGate.release()
      self.deleteCookieHeader(accountId: accountId)
    }

    OnDestroy {
      self.lock.lock()
      let tasks = Array(self.sockets.values)
      self.sockets.removeAll()
      self.socketSessions.removeAll()
      self.socketTokens.removeAll()
      self.socketReady.removeAll()
      self.lock.unlock()
      tasks.forEach { $0.cancel(with: .goingAway, reason: nil) }
      self.socketSession.invalidateAndCancel()
    }
  }

  private func cookies(accountId: String? = nil) async -> [HTTPCookie] {
    await withCheckedContinuation { continuation in
      WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
        let filtered = cookies.filter { cookie in
          let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
          return domain == "cue.im" || domain.hasSuffix(".cue.im") || domain == "manus.im" || domain.hasSuffix(".manus.im")
        }
        if let accountId, let saved = self.loadCookieHeader(accountId: accountId), !saved.isEmpty {
          let wanted = Set(saved.split(separator: ";").compactMap { $0.split(separator: "=", maxSplits: 1).first.map(String.init) })
          continuation.resume(returning: filtered.filter { wanted.contains($0.name) })
        } else {
          if let accountId, !filtered.isEmpty { try? self.saveCookieHeader(accountId: accountId, cookies: filtered) }
          continuation.resume(returning: filtered)
        }
      }
    }
  }

  private func currentCredentials(host: String, path: String) async -> (cookieHeader: String, sessionToken: String?)? {
    await cookieMutationGate.acquire()
    let values = await cookies()
    let accountId = currentAccount()
    let header = Self.cookieHeader(values, host: host, path: path)
    let token = sessionToken(accountId: accountId)
    await cookieMutationGate.release()
    guard let header else { return nil }
    return (header, token)
  }

  private func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId: accountId) else { return }
    await restoreCookieHeader(header)
  }

  private func restoreCookieHeader(_ header: String) async {
    let store = WKWebsiteDataStore.default()
    await clearCurrentCookies()
    if let data = header.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      for row in rows {
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { continue }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        if let cookie = HTTPCookie(properties: properties) {
          await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in store.httpCookieStore.setCookie(cookie) { continuation.resume() } }
        }
      }
      return
    }
    for item in header.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init)
      guard pair.count == 2 else { continue }
      let properties: [HTTPCookiePropertyKey: Any] = [.domain: ".cue.im", .path: "/", .name: pair[0].trimmingCharacters(in: .whitespaces), .value: pair[1].trimmingCharacters(in: .whitespaces)]
      if let cookie = HTTPCookie(properties: properties) {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in store.httpCookieStore.setCookie(cookie) { continuation.resume() } }
      }
    }
  }

  private func clearCurrentCookies() async {
    let store = WKWebsiteDataStore.default()
    let current = await cookies()
    for cookie in current {
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in store.httpCookieStore.delete(cookie) { continuation.resume() } }
    }
  }

  private func keychainKey(_ accountId: String) -> String { "hermes.cue.cookies.\(accountId)" }
  private func currentAccount() -> String {
    lock.lock(); defer { lock.unlock() }
    return activeAccountId ?? ""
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
    lock.lock()
    let keys = sockets.keys.filter { $0.hasPrefix("\(accountId)::") }
    let tasks = keys.compactMap { sockets.removeValue(forKey: $0) }
    for key in keys { socketReady.remove(key) }
    for task in tasks {
      socketSessions.removeValue(forKey: ObjectIdentifier(task))
      socketTokens.removeValue(forKey: ObjectIdentifier(task))
    }
    lock.unlock()
    tasks.forEach { $0.cancel(with: .normalClosure, reason: nil) }
  }
  private func stopAllSockets() {
    lock.lock()
    let tasks = Array(sockets.values)
    sockets.removeAll()
    socketSessions.removeAll()
    socketTokens.removeAll()
    socketReady.removeAll()
    lock.unlock()
    tasks.forEach { $0.cancel(with: .normalClosure, reason: nil) }
  }
  private static func sessionToken(in cookieHeader: String) -> String? {
    let names: Set<String> = ["cue_session_id", "session_id", "__Secure-cue.session_token", "__Secure-better-auth.session_token"]
    for item in cookieHeader.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init)
      if pair.count == 2, names.contains(pair[0].trimmingCharacters(in: .whitespaces)) { return pair[1].trimmingCharacters(in: .whitespaces) }
    }
    return nil
  }
  private func saveCookieHeader(accountId: String, cookies: [HTTPCookie]) throws {
    let rows: [[String: Any]] = cookies.map { cookie in
      var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
      if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
      return row
    }
    let data = try JSONSerialization.data(withJSONObject: rows)
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId), kSecAttrAccount as String: accountId]
    SecItemDelete(query as CFDictionary)
    var add = query; add[kSecValueData as String] = data
    guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw self.error("Unable to save Cue account session", code: 500) }
  }
  private func loadCookieHeader(accountId: String, host: String = "api.manus.im", path: String = "/") -> String? {
    guard let stored = loadCookieData(accountId: accountId) else { return nil }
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
      let domainMatches = normalizedHost == domain || (cookie.domain.hasPrefix(".") && normalizedHost.hasSuffix(".\(domain)"))
      let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
      let pathMatches = normalizedPath == cookiePath || (normalizedPath.hasPrefix(cookiePath) && (cookiePath.hasSuffix("/") || normalizedPath.dropFirst(cookiePath.count).first == "/"))
      return domainMatches && pathMatches && (cookie.expiresDate == nil || cookie.expiresDate! > Date())
    }.sorted { $0.path.count > $1.path.count }.map { "\($0.name)=\($0.value)" }
    return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
  }
  private func loadCookieData(accountId: String) -> String? {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId), kSecAttrAccount as String: accountId, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }
  private func deleteCookieHeader(accountId: String) {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainKey(accountId), kSecAttrAccount as String: accountId]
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

  private func sendUserMessage(_ task: URLSessionWebSocketTask, accountId: String, sessionId: String, text: String) {
    let packet: [Any] = ["message", ["id": eventId(), "timestamp": Int(Date().timeIntervalSince1970 * 1000), "type": "user_message", "sessionId": sessionId, "messageType": "text", "taskMode": "standard", "content": text, "attachments": [], "deliveryMode": "interrupt"]]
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
