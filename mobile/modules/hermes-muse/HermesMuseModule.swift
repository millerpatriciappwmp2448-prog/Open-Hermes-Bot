import ExpoModulesCore
import Foundation
import Security
import WebKit
import CryptoKit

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

public final class HermesMuseModule: Module {
  private let cookieMutationGate = MuseCookieMutationGate()
  private var subscriptionTasks: [String: Task<Void, Never>] = [:]
  private var subscriptionAccounts: [String: String] = [:]
  private var subscriptionGenerations: [String: Int] = [:]
  private var activeAccountId: String?
  private lazy var accountSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    return URLSession(configuration: configuration)
  }()

  public func definition() -> ModuleDefinition {
    Name("HermesMuse")
    Events("onMuseGatewayEvent")

    AsyncFunction("request") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.http(accountId: accountId, path: path, method: method, body: body)
    }

    AsyncFunction("currentRequest") { (path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.currentHttp(path: path, method: method, body: body)
    }

    AsyncFunction("clearLoginSession") { () async -> Void in
      await self.cookieMutationGate.acquire()
      self.activeAccountId = nil
      await self.clearCurrentCookies()
      await self.cookieMutationGate.release()
    }

    AsyncFunction("quotaAction") { (accountId: String) async throws -> [String: Any] in
      return try await self.quotaAction(accountId: accountId)
    }

    AsyncFunction("gatewayRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: nil)
    }

    AsyncFunction("gatewayStream") { (accountId: String, path: String, method: String, body: String?, requestId: String) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: requestId)
    }

    AsyncFunction("startChatSubscription") { (accountId: String, subscriptionId: String) async throws -> Void in
      guard !accountId.isEmpty, !subscriptionId.isEmpty else { throw self.error("Missing Muse subscription identity", 400) }
      if self.subscriptionTasks[subscriptionId] != nil { return }
      let generation = (self.subscriptionGenerations[subscriptionId] ?? 0) + 1
      self.subscriptionGenerations[subscriptionId] = generation
      self.subscriptionAccounts[subscriptionId] = accountId
      let task = Task {
        var retry = 0
        while !Task.isCancelled {
          do {
            _ = try await self.gateway(accountId: accountId, path: "/chat/subscribe", method: "POST", body: "{\"capabilities\":[\"hotel_results\",\"chat_cancel\",\"delta_stream\",\"custom_reactions\",\"custom_reactions_facebook_thumbs_up_v1\"]}", requestId: subscriptionId)
            retry = 0
          } catch {
            if Task.isCancelled { break }
            retry += 1
            let seconds = min(30, max(1, 1 << min(retry, 5)))
            let payload = try? JSONSerialization.data(withJSONObject: ["type": "subscription.error", "error": String(describing: error)])
            let line = payload.flatMap { String(data: $0, encoding: .utf8) } ?? "{\"type\":\"subscription.error\"}"
            self.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": subscriptionId, "line": line])
            try? await Task.sleep(nanoseconds: UInt64(seconds) * 1_000_000_000)
          }
        }
        if self.subscriptionGenerations[subscriptionId] == generation {
          self.subscriptionTasks.removeValue(forKey: subscriptionId)
          self.subscriptionAccounts.removeValue(forKey: subscriptionId)
        }
      }
      self.subscriptionTasks[subscriptionId] = task
    }

    AsyncFunction("stopChatSubscription") { (subscriptionId: String) async -> Void in
      self.subscriptionTasks.removeValue(forKey: subscriptionId)?.cancel()
      self.subscriptionAccounts.removeValue(forKey: subscriptionId)
      self.subscriptionGenerations[subscriptionId] = (self.subscriptionGenerations[subscriptionId] ?? 0) + 1
    }

    AsyncFunction("captureAccount") { (accountId: String) async throws -> Void in
      await self.cookieMutationGate.acquire()
      do {
        let cookies = await self.cookies()
        guard !cookies.isEmpty else { throw self.error("No Muse website session found. Sign in first.", 401) }
        try self.save(accountId, cookies)
        self.activeAccountId = accountId
        await self.cookieMutationGate.release()
      } catch {
        await self.cookieMutationGate.release()
        throw error
      }
    }

    AsyncFunction("activateAccount") { (accountId: String) async throws -> Void in
      guard let header = self.loadCookieData(accountId) else { throw self.error("Saved Muse account session not found. Sign in again.", 404) }
      await self.cookieMutationGate.acquire()
      await self.restore(header)
      self.activeAccountId = accountId
      await self.cookieMutationGate.release()
    }

    AsyncFunction("signOut") { (accountId: String) async -> Void in
      let ids = self.subscriptionAccounts.filter { $0.value == accountId }.map { $0.key }
      for id in ids {
        self.subscriptionTasks.removeValue(forKey: id)?.cancel()
        self.subscriptionAccounts.removeValue(forKey: id)
        self.subscriptionGenerations[id] = (self.subscriptionGenerations[id] ?? 0) + 1
      }
      await self.cookieMutationGate.acquire()
      self.delete(accountId)
      if self.activeAccountId == accountId {
        self.activeAccountId = nil
        await self.clearCurrentCookies()
      }
      await self.cookieMutationGate.release()
    }
  }

  private func error(_ message: String, _ code: Int) -> NSError { NSError(domain: "HermesMuse", code: code, userInfo: [NSLocalizedDescriptionKey: message]) }
  private func stopAllSubscriptions() {
    for task in subscriptionTasks.values { task.cancel() }
    subscriptionTasks.removeAll()
    subscriptionAccounts.removeAll()
    subscriptionGenerations.removeAll()
  }
  private func http(accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] {
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse API path", 400) }
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    let cookieHeader: String
    let requestPath = URLComponents(string: path)?.path ?? "/"
    guard let saved = loadCookieHeader(accountId, host: "muse.ai", path: requestPath), !saved.isEmpty else { throw error("Saved Muse account session not found. Sign in again.", 401) }
    cookieHeader = saved
    var request = URLRequest(url: URL(string: "https://muse.ai\(path)")!); request.httpMethod = method == "GET" ? "GET" : "POST"; request.timeoutInterval = 30
    request.setValue("application/json", forHTTPHeaderField: "Accept"); request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("https://muse.ai", forHTTPHeaderField: "Origin"); request.setValue("https://muse.ai/", forHTTPHeaderField: "Referer")
    request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let (data, response) = try await accountSession.data(for: request)
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }
  private func currentHttp(path: String, method: String, body: String?) async throws -> [String: Any] {
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse API path", 400) }
    let requestPath = URLComponents(string: path)?.path ?? "/"
    guard let cookieHeader = Self.cookieHeader(await cookies(), host: "muse.ai", path: requestPath) else { throw error("No active Muse login session found. Sign in first.", 401) }
    var request = URLRequest(url: URL(string: "https://muse.ai\(path)")!); request.httpMethod = method == "GET" ? "GET" : "POST"; request.timeoutInterval = 30
    request.setValue("application/json", forHTTPHeaderField: "Accept"); request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("https://muse.ai", forHTTPHeaderField: "Origin"); request.setValue("https://muse.ai/", forHTTPHeaderField: "Referer")
    request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let (data, response) = try await accountSession.data(for: request)
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }
  private func quotaAction(accountId: String) async throws -> [String: Any] {
    let cookie: String
    guard let saved = loadCookieHeader(accountId), !saved.isEmpty else { throw error("Saved Muse account session not found. Sign in again.", 401) }
    cookie = saved
    let base = URL(string: "https://muse.ai")!
    let scriptRegex = try NSRegularExpression(pattern: #"<script[^>]+src=[\"']([^\"']+\.js[^\"']*)[\"']"#, options: [.caseInsensitive])
    let actionPatterns = [
      #"(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"'][\s\S]{0,200}?[\"']fetchSubscriptionAction[\"']"#,
      #"[\"']fetchSubscriptionAction[\"'][\s\S]{0,200}?(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"']"#,
      #"fetchSubscriptionAction[\s\S]{0,140}?([a-f0-9]{40,44})|([a-f0-9]{40,44})[\s\S]{0,140}?fetchSubscriptionAction"#
    ].map { try! NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }
    var sourceUrls: [URL] = []
    var seenSources = Set<String>()
    var directActionId: String?
    for pagePath in ["/settings", "/chat", "/"] {
      var pageRequest = URLRequest(url: URL(string: pagePath, relativeTo: base)!); pageRequest.setValue(cookie, forHTTPHeaderField: "Cookie")
      pageRequest.setValue("text/html", forHTTPHeaderField: "Accept"); pageRequest.timeoutInterval = 20
      guard let (page, response) = try? await accountSession.data(for: pageRequest), (response as? HTTPURLResponse)?.statusCode == 200 else { continue }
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
    let sourcesToCheck = Array(sourceUrls.prefix(32))
    for start in stride(from: 0, to: sourcesToCheck.count, by: 8) where actionId == nil {
      let batch = Array(sourcesToCheck[start..<min(start + 8, sourcesToCheck.count)])
      actionId = await withTaskGroup(of: String?.self, returning: String?.self) { group in
        for source in batch {
          group.addTask {
            var scriptRequest = URLRequest(url: source)
            scriptRequest.setValue(cookie, forHTTPHeaderField: "Cookie")
            scriptRequest.timeoutInterval = 12
            guard let (data, _) = try? await self.accountSession.data(for: scriptRequest) else { return nil }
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
    let id = directActionId ?? actionId ?? "409b972cbb33d3e372f4ca9d3c8332677217064f62"
    for actionPath in ["/settings", "/"] {
      var request = URLRequest(url: URL(string: actionPath, relativeTo: base)!); request.httpMethod = "POST"; request.timeoutInterval = 25
      request.setValue(cookie, forHTTPHeaderField: "Cookie"); request.setValue(id, forHTTPHeaderField: "Next-Action")
      request.setValue("text/x-component", forHTTPHeaderField: "Accept"); request.setValue("text/plain;charset=UTF-8", forHTTPHeaderField: "Content-Type")
      request.setValue("https://muse.ai", forHTTPHeaderField: "Origin"); request.setValue("https://muse.ai\(actionPath)", forHTTPHeaderField: "Referer")
      request.httpBody = try JSONSerialization.data(withJSONObject: [["includeAgreement": false]])
      let (data, response) = try await accountSession.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status != 404 && status != 409 { return ["status": status, "body": String(decoding: data, as: UTF8.self)] }
    }
    throw error("Muse quota Server Action is unavailable on this page", 404)
  }
  private func gateway(accountId: String, path: String, method: String, body: String?, requestId: String?) async throws -> [String: Any] {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse gateway path", 400) }
    var leaseObj: [String: Any] = [:]
    var leaseStatus = ""
    var leaseError: Error?
    for vmType in ["standard", "hatch_vm"] {
      do {
        let lease = try await http(accountId: accountId, path: "/api/hatch/lease-vm", method: "POST", body: "{\"vmType\":\"\(vmType)\"}")
        guard (lease["status"] as? Int ?? 0) >= 200, (lease["status"] as? Int ?? 0) < 300 else {
          leaseError = error("Muse VM lease request failed", lease["status"] as? Int ?? 503); continue
        }
        leaseObj = try json(lease["body"] as? String ?? "{}")
        leaseStatus = String(leaseObj["status"] as? String ?? "")
        let candidate = String(leaseObj["gatewayUrl"] as? String ?? "")
        if leaseStatus == "assigned" && !candidate.isEmpty { break }
        leaseError = error("Muse VM lease status: \(leaseStatus.isEmpty ? "unknown" : leaseStatus)", 503)
      } catch { leaseError = error }
    }
    let vmName = String(leaseObj["vmName"] as? String ?? "")
    let gatewayUrl = String(leaseObj["gatewayUrl"] as? String ?? "")
    let vmId = String(leaseObj["vmId"] as? String ?? Self.vmId(gatewayUrl) ?? vmName)
    guard leaseStatus == "assigned", !gatewayUrl.isEmpty, !vmId.isEmpty else {
      if !vmId.isEmpty {
        _ = try? await http(accountId: accountId, path: "/api/hatch/vm/wake", method: "POST", body: "{\"vm_id\":\"\(vmId)\",\"retry_count\":0}")
      }
      throw leaseError ?? error("Muse VM is unavailable", 503)
    }
    let token = try await http(accountId: accountId, path: "/api/hatch/token", method: "POST", body: "{\"vmAddress\":\"\(gatewayUrl)\",\"vmName\":\"\(vmName)\"}")
    let tokenObj = try json(token["body"] as? String ?? "{}"); let auth = String(tokenObj["token"] as? String ?? ""); guard !auth.isEmpty else { throw error("Muse gateway token unavailable", 502) }
    guard (token["status"] as? Int ?? 0) >= 200, (token["status"] as? Int ?? 0) < 300 else { throw error("Muse gateway token request failed", token["status"] as? Int ?? 502) }
    var notary = String(tokenObj["notary_token"] as? String ?? tokenObj["notaryToken"] as? String ?? "")
    if notary.isEmpty, let fallback = try? await http(accountId: accountId, path: "/api/hatch/noise-notary-token", method: "POST", body: "{\"vmName\":\"\(vmName)\"}") {
      if (fallback["status"] as? Int ?? 0) >= 200 && (fallback["status"] as? Int ?? 0) < 300 {
        let fallbackObj = (try? json(fallback["body"] as? String ?? "{}")) ?? [:]
        notary = String(fallbackObj["notary_token"] as? String ?? fallbackObj["notaryToken"] as? String ?? "")
      }
    }
    if notary.hasPrefix("delegation.") { notary = "" }
    let result = try await MuseNoiseGateway(url: URL(string: "wss://hatch.metaaivm.com/v1/noise")!, vmId: vmId, authToken: auth, notaryToken: notary).request(path: path, method: method, body: body ?? "{}") { line in
      guard let requestId else { return }
      self.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": requestId, "line": line])
    }
    return ["status": result.status, "body": result.body]
  }
  private func json(_ value: String) throws -> [String: Any] { guard let data = value.data(using: .utf8), let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw error("Muse returned invalid JSON", 502) }; return object }
  private static func vmId(_ url: String) -> String? { URL(string: url)?.host?.split(separator: ".").first.map(String.init) }
  private func cookies() async -> [HTTPCookie] {
    await withCheckedContinuation { continuation in
      WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
        continuation.resume(returning: cookies.filter { $0.domain.lowercased().contains("muse.ai") })
      }
    }
  }
  private func clearCurrentCookies() async {
    let store = WKWebsiteDataStore.default()
    for cookie in await cookies() {
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        store.httpCookieStore.delete(cookie) { continuation.resume() }
      }
    }
  }
  private func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId) else { return }
    await restore(header)
  }
  private func service(_ id: String) -> String { "hermes.muse.cookies.\(id)" }
  private func save(_ id: String, _ cookies: [HTTPCookie]) throws {
    let rows: [[String: Any]] = cookies.map { cookie in
      var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure]
      if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
      return row
    }
    let data = try JSONSerialization.data(withJSONObject: rows)
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id), kSecAttrAccount as String: id]
    SecItemDelete(base as CFDictionary)
    var item = base; item[kSecValueData as String] = data
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw error("Unable to save Muse account session", 500) }
  }
  private func loadCookieHeader(_ id: String, host: String = "muse.ai", path: String = "/") -> String? {
    guard let stored = loadCookieData(id) else { return nil }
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
  private func loadCookieData(_ id: String) -> String? {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id), kSecAttrAccount as String: id, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess, let data = value as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }
  private func delete(_ id: String) { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id), kSecAttrAccount as String: id] as CFDictionary) }
  private func restore(_ header: String) async {
    let store = WKWebsiteDataStore.default()
    for cookie in await cookies() { await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in store.httpCookieStore.delete(cookie) { c.resume() } } }
    if let data = header.data(using: .utf8), let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      for row in rows {
        guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { continue }
        var properties: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: row["path"] as? String ?? "/", .name: name, .value: value]
        if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
        if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
        if let cookie = HTTPCookie(properties: properties) { await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in store.httpCookieStore.setCookie(cookie) { c.resume() } } }
      }
      return
    }
    for item in header.split(separator: ";") {
      let pair = item.split(separator: "=", maxSplits: 1).map(String.init); guard pair.count == 2 else { continue }
      let props: [HTTPCookiePropertyKey: Any] = [.domain: ".muse.ai", .path: "/", .name: pair[0].trimmingCharacters(in: .whitespaces), .value: pair[1].trimmingCharacters(in: .whitespaces)]
      if let cookie = HTTPCookie(properties: props) { await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in store.httpCookieStore.setCookie(cookie) { c.resume() } } }
    }
  }
}

private final class MuseNoiseGateway {
  private let url: URL
  private let vmId: String
  private let authToken: String
  private let notaryToken: String
  init(url: URL, vmId: String, authToken: String, notaryToken: String) { self.url = url; self.vmId = vmId; self.authToken = authToken; self.notaryToken = notaryToken }
  func request(path: String, method: String, body: String, onLine: @escaping (String) -> Void) async throws -> (status: Int, body: String) {
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw NSError(domain: "HermesMuse", code: 400, userInfo: [NSLocalizedDescriptionKey: "Invalid Muse gateway path"]) }
    var items = [URLQueryItem(name: "vm_id", value: vmId), URLQueryItem(name: "auth_token", value: authToken), URLQueryItem(name: "app_id", value: "hatch-web"), URLQueryItem(name: "request_id", value: UUID().uuidString)]
    if !notaryToken.isEmpty { items.insert(URLQueryItem(name: "notary_token", value: notaryToken), at: 2) }
    var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!; components.queryItems = items
    var request = URLRequest(url: components.url!); request.setValue("https://muse.ai", forHTTPHeaderField: "Origin")
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    let session = URLSession(configuration: configuration)
    let socket = session.webSocketTask(with: request); socket.resume()
    return try await withTaskCancellationHandler {
      do {
        let noise = try await MuseNoiseHandshake(socket: socket).run()
        let transport = MuseNoiseTransport(socket: socket, send: noise.send, recv: noise.recv)
        let result = try await transport.request(path: path, method: method, body: body, onLine: onLine)
        socket.cancel(with: .normalClosure, reason: nil)
        session.invalidateAndCancel()
        return result
      } catch {
        socket.cancel(with: .goingAway, reason: nil)
        session.invalidateAndCancel()
        throw error
      }
    } onCancel: {
      socket.cancel(with: .goingAway, reason: nil)
      session.invalidateAndCancel()
    }
  }
}

private struct MuseNoiseHandshake {
  let socket: URLSessionWebSocketTask
  func run() async throws -> (send: MuseCipher, recv: MuseCipher) {
    var state = MuseNoiseState()
    let ephemeral = Curve25519.KeyAgreement.PrivateKey(); state.e = ephemeral
    let freshness = MuseProto.bytes(1, Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
    let msg1 = state.writeMessage1(ephemeral.publicKey.rawRepresentation, payload: freshness)
    try await socket.send(.data(msg1))
    guard case .data(let data2) = try await socket.receive() else { throw MuseError(message: "Muse handshake returned text") }
    let payload2 = try state.readMessage2(data2)
    if payload2.count >= 3 && payload2[0] == 0x0a { /* attestation payload, accepted for standard hatch VM */ }
    let msg3 = try state.writeMessage3(Data())
    try await socket.send(.data(msg3))
    let pair = state.split(); return (pair.0, pair.1)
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
  mutating func encrypt(_ data: Data) -> Data { let out = cipher.encrypt(data, aad: h); mixHash(out); return out }
  mutating func decrypt(_ data: Data) throws -> Data { let out = try cipher.decrypt(data, aad: h); mixHash(data); return out }
  mutating func writeMessage1(_ publicKey: Data, payload: Data) -> Data {
    mixHash(publicKey)
    return publicKey + encrypt(payload)
  }
  mutating func readMessage2(_ data: Data) throws -> Data {
    guard data.count >= 96, let e else { throw MuseError(message: "Muse handshake message 2 is invalid") }
    re = data.subdata(in: 0..<32); mixHash(re!); mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: re!))))
    rs = try decrypt(data.subdata(in: 32..<80)); guard rs?.count == 32 else { throw MuseError(message: "Muse static key is invalid") }
    mixKey(MuseCrypto.secret(try e.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: rs!))))
    phase = 2
    return try decrypt(data.subdata(in: 80..<data.count))
  }
  mutating func writeMessage3(_ payload: Data) throws -> Data {
    guard phase == 2, let e, let re else { throw MuseError(message: "Muse handshake phase error") }
    let s = Curve25519.KeyAgreement.PrivateKey(); let c1 = encrypt(s.publicKey.rawRepresentation)
    mixKey(MuseCrypto.secret(try s.sharedSecretFromKeyAgreement(with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: re))))
    phase = 3; return c1 + encrypt(payload)
  }
  mutating func split() -> (MuseCipher, MuseCipher) { let pair = MuseCrypto.hkdf2(ck: ck, ikm: Data()); return (MuseCipher(key: pair.0), MuseCipher(key: pair.1)) }
}

private struct MuseCipher {
  var key: Data?; var nonce: UInt64 = 0
  init(key: Data? = nil) { self.key = key }
  mutating func encrypt(_ data: Data, aad: Data) -> Data {
    guard let key else { return data }; let box = try! AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: MuseCrypto.nonce(nonce)), authenticating: aad); nonce += 1; return box.ciphertext + box.tag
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

private struct MuseError: LocalizedError { let message: String; var errorDescription: String? { message } }

private final class MuseNoiseTransport {
  let socket: URLSessionWebSocketTask; var send: MuseCipher; var recv: MuseCipher; var stream: UInt64 = 1
  var assemblies: [UInt64: (total: Int, parts: [Int: Data])] = [:]
  init(socket: URLSessionWebSocketTask, send: MuseCipher, recv: MuseCipher) { self.socket = socket; self.send = send; self.recv = recv }
  func request(path: String, method: String, body: String, onLine: @escaping (String) -> Void) async throws -> (status: Int, body: String) {
    let headers = [
      method.uppercased() == "GET" ? Data() : MuseProto.bytes(3, MuseProto.bytes(1, Data("Content-Type".utf8)) + MuseProto.bytes(2, Data("application/json".utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("x-request-id".utf8)) + MuseProto.bytes(2, Data(UUID().uuidString.utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("x-app-id".utf8)) + MuseProto.bytes(2, Data("hatch-web".utf8))),
      MuseProto.bytes(3, MuseProto.bytes(1, Data("Accept-Language".utf8)) + MuseProto.bytes(2, Data("en-US".utf8)))
    ].reduce(Data(), +)
    let request = MuseProto.bytes(1, Data(method.uppercased().utf8)) + MuseProto.bytes(2, Data(path.utf8)) + headers + (method.uppercased() == "GET" ? Data() : MuseProto.bytes(4, Data(body.utf8))) + MuseProto.bool(5, true)
    let service = MuseProto.uint(1, stream) + MuseProto.bytes(2, request); stream += 1
    let chunk = MuseProto.uint(1, UInt64.random(in: 1...UInt64.max)) + MuseProto.uint(2, 0) + MuseProto.uint(3, 1) + MuseProto.bytes(4, MuseProto.bytes(2, service))
    try await socket.send(.data(send.encrypt(chunk, aad: Data())))
    var responseStatus: Int?
    var responseBody = Data()
    var lineBuffer = Data()
    let expectedStream = stream - 1
    while true {
      guard case .data(let data) = try await Self.receive(socket, timeoutSeconds: 120) else { continue }
      let plain = try recv.decrypt(data, aad: Data())
      let chunkFields = MuseProto.fields(plain)
      let chunkId = MuseProto.integer(chunkFields[1] ?? Data())
      let chunkIndex = Int(MuseProto.integer(chunkFields[2] ?? Data()))
      let chunkTotal = Int(MuseProto.integer(chunkFields[3] ?? Data()))
      guard chunkTotal > 0, chunkTotal <= 256, chunkIndex >= 0, chunkIndex < chunkTotal, let chunkPayload = chunkFields[4] else { throw MuseError(message: "Muse gateway returned invalid chunk framing") }
      var wrapped = chunkPayload
      if chunkTotal > 1 {
        guard assemblies.count < 16 || assemblies[chunkId] != nil else { throw MuseError(message: "Muse gateway exceeded pending chunk limit") }
        var assembly = assemblies[chunkId] ?? (chunkTotal, [:])
        guard assembly.total == chunkTotal, assembly.parts[chunkIndex] == nil else { throw MuseError(message: "Muse gateway sent inconsistent chunks") }
        assembly.parts[chunkIndex] = chunkPayload
        assemblies[chunkId] = assembly
        guard assembly.parts.count == chunkTotal else { continue }
        wrapped = (0..<chunkTotal).reduce(into: Data()) { result, index in result.append(assembly.parts[index] ?? Data()) }
        assemblies.removeValue(forKey: chunkId)
        guard wrapped.count <= 16 * 1024 * 1024 else { throw MuseError(message: "Muse gateway chunk assembly exceeded 16 MiB") }
      }
      let envelope = MuseProto.fields(wrapped)
      guard let responsePayload = envelope[1] else { continue }
      let serviceResponse = MuseProto.fields(responsePayload)
      guard let serviceFrameData = serviceResponse[1] else { continue }
      let serviceFrame = MuseProto.fields(serviceFrameData)
      guard MuseProto.integer(serviceFrame[1] ?? Data()) == expectedStream else { continue }
      if let responseData = serviceFrame[3] {
        let responseFields = MuseProto.fields(responseData)
        responseStatus = Int(MuseProto.integer(responseFields[1] ?? Data()))
        if let raw = responseFields[3] { responseBody.append(raw); Self.feedLines(raw, buffer: &lineBuffer, onLine: onLine) }
        if MuseProto.integer(responseFields[4] ?? Data()) != 0 { break }
      } else if let bodyChunk = serviceFrame[4] {
        let chunkFields = MuseProto.fields(bodyChunk)
        if let bytes = chunkFields[1] { responseBody.append(bytes); Self.feedLines(bytes, buffer: &lineBuffer, onLine: onLine) }
        if MuseProto.integer(chunkFields[2] ?? Data()) != 0 { break }
      } else if serviceFrame[5] != nil {
        throw MuseError(message: "Muse gateway reset the request stream")
      }
      guard responseBody.count <= 4 * 1024 * 1024 else { throw MuseError(message: "Muse gateway response exceeded 4 MiB") }
    }
    guard let responseStatus else { throw MuseError(message: "Muse gateway ended without response headers") }
    let tail = String(decoding: lineBuffer, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    if !tail.isEmpty { onLine(tail) }
    return (responseStatus, String(data: responseBody, encoding: .utf8) ?? "{}")
  }

  private static func receive(_ socket: URLSessionWebSocketTask, timeoutSeconds: UInt64) async throws -> URLSessionWebSocketTask.Message {
    try await withThrowingTaskGroup(of: URLSessionWebSocketTask.Message.self) { group in
      group.addTask { try await socket.receive() }
      group.addTask {
        try await Task.sleep(nanoseconds: timeoutSeconds * 1_000_000_000)
        throw MuseError(message: "Muse gateway response timed out")
      }
      guard let message = try await group.next() else { throw MuseError(message: "Muse gateway receive ended unexpectedly") }
      group.cancelAll()
      return message
    }
  }

  private static func feedLines(_ data: Data, buffer: inout Data, onLine: (String) -> Void) {
    buffer.append(data)
    while let newline = buffer.firstIndex(of: 0x0a) {
      let line = String(decoding: buffer[..<newline], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      buffer.removeSubrange(buffer.startIndex..<buffer.index(after: newline))
      if !line.isEmpty { onLine(line) }
    }
  }
}

private enum MuseProto {
  static func varint(_ value: UInt64) -> Data { var v = value; var out = Data(); repeat { out.append(UInt8(v & 0x7f) | (v > 0x7f ? 0x80 : 0)); v >>= 7 } while v > 0; return out }
  static func uint(_ field: UInt64, _ value: UInt64) -> Data { var out = varint(field << 3); out.append(varint(value)); return out }
  static func bool(_ field: UInt64, _ value: Bool) -> Data { uint(field, value ? 1 : 0) }
  static func bytes(_ field: UInt64, _ value: Data) -> Data { var out = varint((field << 3) | 2); out.append(varint(UInt64(value.count))); out.append(value); return out }
  static func fields(_ data: Data) -> [Int: Data] { var index = 0; var out: [Int: Data] = [:]; while index < data.count { let key = read(data, &index); let field = Int(key >> 3); let wire = key & 7; if wire == 0 { out[field] = varint(read(data, &index)) } else if wire == 2 { let len = Int(read(data, &index)); guard len >= 0, index + len <= data.count else { break }; out[field] = data.subdata(in: index..<(index + len)); index += len } else { break } }; return out }
  static func integer(_ data: Data) -> UInt64 { var index = 0; return read(data, &index) }
  static func read(_ data: Data, _ index: inout Int) -> UInt64 { var value: UInt64 = 0; var shift: UInt64 = 0; while index < data.count { let byte = UInt64(data[index]); index += 1; value |= (byte & 0x7f) << shift; if byte & 0x80 == 0 { return value }; shift += 7 }; return value }
}
