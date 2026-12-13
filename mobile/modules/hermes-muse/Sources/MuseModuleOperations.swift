import CryptoKit
import Foundation
import HermesCore
import UIKit
import WebKit

extension HermesMuseModule {
  func error(_ message: String, _ code: Int) -> NSError { NSError(domain: "HermesMuse", code: code, userInfo: [NSLocalizedDescriptionKey: message]) }
  func stopAllSubscriptions() {
    Task { await self.subscriptionRegistry.removeAll() }
  }
  static let museUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
  func applyMuseRequestHeaders(_ request: inout URLRequest, cookieHeader: String, accept: String = "application/json", contentType: String? = "application/json", refererPath: String = "/") {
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
  func http(accountId: String, path: String, method: String, body: String?, staged: Bool = false, timeoutInterval: TimeInterval = 20) async throws -> [String: Any] {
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
  func currentHttp(path: String, method: String, body: String?) async throws -> [String: Any] {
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
  static func looksLikeSubscriptionPayload(_ text: String) -> Bool {
    return text.contains("\"subscription\"")
      || text.contains("\"percentUsed\"")
      || text.contains("\"percent_used\"")
      || text.contains("\"usageRowValueLabel\"")
      || text.contains("\"usage_row_value_label\"")
  }

  func invokeQuotaAction(actionId: String, cookie: String, base: URL, timeout: TimeInterval = 10) async throws -> [String: Any]? {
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

  func tryRestQuotaEndpoints(cookie: String, base: URL) async -> [String: Any]? {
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

  func getCachedQuotaActionId() -> String? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    return cachedQuotaActionId
  }

  func setCachedQuotaActionId(_ actionId: String) {
    ticketLock.lock()
    cachedQuotaActionId = actionId
    ticketLock.unlock()
  }

  func quotaAction(accountId: String) async throws -> [String: Any] {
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
  func cachedGatewayTicket(for accountId: String) -> MuseGatewayTicket? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    guard let ticket = gatewayTickets[accountId], ticket.expiresAt > Date() else { return nil }
    return ticket
  }
  func storeGatewayTicket(_ ticket: MuseGatewayTicket, for accountId: String) {
    ticketLock.lock()
    gatewayTickets[accountId] = ticket
    ticketLock.unlock()
  }
  func clearGatewayTicket(for accountId: String) {
    ticketLock.lock()
    gatewayTickets.removeValue(forKey: accountId)
    ticketLock.unlock()
  }
  func knownVmDefaultsKey(_ accountId: String) -> String {
    "hermes.muse.known-vm.\(accountId)"
  }
  func cachedKnownVm(for accountId: String) -> KnownMuseVm? {
    ticketLock.lock()
    let inMemory = knownVms[accountId]
    ticketLock.unlock()
    if let inMemory, !inMemory.vmId.isEmpty, !inMemory.gatewayUrl.isEmpty {
      return inMemory
    }
    if let saved = UserDefaults.standard.dictionary(forKey: knownVmDefaultsKey(accountId)) {
      let vmId = (saved["vmId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let vmName = (saved["vmName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let gatewayUrl = (saved["gatewayUrl"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let vmType = (saved["vmType"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let cvmDisabled = (saved["cvmDisabled"] as? Bool) ?? (inMemory?.cvmDisabled ?? false)
      if !vmId.isEmpty && !gatewayUrl.isEmpty {
        let hydrated = KnownMuseVm(
          vmId: vmId,
          vmName: vmName.isEmpty ? vmId : vmName,
          gatewayUrl: gatewayUrl,
          vmType: vmType,
          cvmDisabled: cvmDisabled
        )
        ticketLock.lock()
        knownVms[accountId] = hydrated
        ticketLock.unlock()
        return hydrated
      }
    }
    return inMemory
  }
  func storeKnownVm(for accountId: String, vmId: String, vmName: String, gatewayUrl: String, vmType: String, cvmDisabled: Bool? = nil) {
    let cleanId = vmId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanUrl = gatewayUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, !cleanUrl.isEmpty else { return }
    let cleanName = vmName.trimmingCharacters(in: .whitespacesAndNewlines)
    let resolvedName = cleanName.isEmpty ? cleanId : cleanName
    ticketLock.lock()
    let existing = knownVms[accountId]
    let resolvedType = vmType.isEmpty ? (existing?.vmType ?? "") : vmType
    let resolvedCvmDisabled = cvmDisabled ?? existing?.cvmDisabled ?? false
    knownVms[accountId] = KnownMuseVm(
      vmId: cleanId,
      vmName: resolvedName,
      gatewayUrl: cleanUrl,
      vmType: resolvedType,
      cvmDisabled: resolvedCvmDisabled
    )
    ticketLock.unlock()
    UserDefaults.standard.set([
      "vmId": cleanId,
      "vmName": resolvedName,
      "gatewayUrl": cleanUrl,
      "vmType": resolvedType,
      "cvmDisabled": resolvedCvmDisabled,
    ], forKey: knownVmDefaultsKey(accountId))
  }
  func markKnownVmCvmDisabled(for accountId: String) {
    ticketLock.lock()
    let updated: KnownMuseVm
    if let existing = knownVms[accountId] {
      updated = KnownMuseVm(
        vmId: existing.vmId,
        vmName: existing.vmName,
        gatewayUrl: existing.gatewayUrl,
        vmType: existing.vmType,
        cvmDisabled: true
      )
    } else {
      updated = KnownMuseVm(vmId: "", vmName: "", gatewayUrl: "", vmType: "", cvmDisabled: true)
    }
    knownVms[accountId] = updated
    ticketLock.unlock()
    if !updated.vmId.isEmpty && !updated.gatewayUrl.isEmpty {
      UserDefaults.standard.set([
        "vmId": updated.vmId,
        "vmName": updated.vmName,
        "gatewayUrl": updated.gatewayUrl,
        "vmType": updated.vmType,
        "cvmDisabled": true,
      ], forKey: knownVmDefaultsKey(accountId))
    }
  }
  func clearKnownVm(for accountId: String) {
    ticketLock.lock()
    knownVms.removeValue(forKey: accountId)
    ticketLock.unlock()
    UserDefaults.standard.removeObject(forKey: knownVmDefaultsKey(accountId))
  }
  func deleteStaleVmCookies(accountId: String) async {
    let staleNames: Set<String> = ["hatch_gw", "hatch_vml"]
    await cookieMutationGate.acquire()
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      let existing = await cookies(storeId: storeId)
      for cookie in existing where staleNames.contains(cookie.name.lowercased()) {
        await deleteCookie(cookie, storeId: storeId)
      }
    }
    if let stored = loadCookieData(accountId, staged: false),
       let data = stored.data(using: .utf8),
       var rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      let before = rows.count
      rows.removeAll { row in
        guard let name = (row["name"] as? String)?.lowercased() else { return false }
        return staleNames.contains(name)
      }
      if rows.count != before, let updated = try? JSONSerialization.data(withJSONObject: rows) {
        try? save(accountId, data: updated, staged: false)
      }
    }
    await cookieMutationGate.release()
  }
  func fetchSsrTrustedCookieBootstrap(accountId: String) async -> (vmId: String, vmName: String, gatewayUrl: String, authToken: String, notaryToken: String)? {
    guard let cookieHeader = await accountCookieHeader(accountId: accountId, host: "muse.ai", path: "/", staged: false),
          !cookieHeader.isEmpty,
          let url = URL(string: "https://muse.ai/") else {
      return nil
    }
    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.timeoutInterval = 12
    applyMuseRequestHeaders(&request, cookieHeader: cookieHeader, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", contentType: nil, refererPath: "/")
    request.setValue("navigate", forHTTPHeaderField: "Sec-Fetch-Mode")
    request.setValue("document", forHTTPHeaderField: "Sec-Fetch-Dest")
    request.setValue("none", forHTTPHeaderField: "Sec-Fetch-Site")
    guard let (data, response) = try? await accountSession.data(for: request),
          let httpRes = response as? HTTPURLResponse,
          httpRes.statusCode >= 200 && httpRes.statusCode < 300 else {
      return nil
    }
    await persistResponseCookies(httpRes, accountId: accountId, staged: false)
    let rawHtml = String(decoding: data, as: UTF8.self)
    let normalized = rawHtml
      .replacingOccurrences(of: "\\\"", with: "\"")
      .replacingOccurrences(of: "\\/", with: "/")
    guard let gwRegex = try? NSRegularExpression(pattern: "\"gatewayUrl\"\\s*:\\s*\"(wss?://[^\"\\\\]+)\""),
          let match = gwRegex.matches(in: normalized, range: NSRange(normalized.startIndex..., in: normalized)).last,
          let gwRange = Range(match.range(at: 1), in: normalized) else {
      return nil
    }
    let gwUrl = String(normalized[gwRange]).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !gwUrl.isEmpty else { return nil }
    let windowStart = normalized.index(gwRange.lowerBound, offsetBy: -220, limitedBy: normalized.startIndex) ?? normalized.startIndex
    let windowEnd = normalized.index(gwRange.upperBound, offsetBy: 1400, limitedBy: normalized.endIndex) ?? normalized.endIndex
    let window = String(normalized[windowStart..<windowEnd])
    func extractField(_ key: String) -> String {
      guard let rx = try? NSRegularExpression(pattern: "\"\(key)\"\\s*:\\s*\"([^\"\\\\]+)\""),
            let m = rx.firstMatch(in: window, range: NSRange(window.startIndex..., in: window)),
            let r = Range(m.range(at: 1), in: window) else { return "" }
      let v = String(window[r]).trimmingCharacters(in: .whitespacesAndNewlines)
      return (v == "null" || v == "$undefined") ? "" : v
    }
    let vmName = extractField("vmName")
    let parsedVmId = extractField("vmId")
    let resolvedVmId = !parsedVmId.isEmpty ? parsedVmId : (Self.vmId(gwUrl) ?? vmName)
    guard !resolvedVmId.isEmpty else { return nil }
    let authToken = extractField("authToken")
    let notaryToken = extractField("noiseNotaryToken")
    return (
      vmId: resolvedVmId,
      vmName: vmName.isEmpty ? resolvedVmId : vmName,
      gatewayUrl: gwUrl,
      authToken: authToken,
      notaryToken: notaryToken
    )
  }
  static func jsonString(_ object: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let text = String(data: data, encoding: .utf8) else { return "{}" }
    return text
  }
  static func serviceTypeCode(_ service: String) -> UInt64 {
    switch service.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "sentinel": return 1
    case "vault": return 2
    case "authd": return 3
    case "ssh_access": return 4
    case "yolk": return 5
    default: return 0 // SERVICE_DAEMON
    }
  }
  static func defaultServiceForPath(_ path: String) -> String {
    let clean = path.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if clean.hasPrefix("/v1/credentials") || clean.hasPrefix("/api_key_auth/") || clean.hasPrefix("/username_password_auth/") || clean.hasPrefix("/custom_connectors") {
      return "authd"
    }
    if clean.hasPrefix("/approvals") || clean.hasPrefix("/permissions/") {
      return "sentinel"
    }
    return "daemon"
  }
  func fetchGatewayTicket(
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
    var sessionRetryableUnavailable = false
    var bootstrapAuthToken = ""
    var bootstrapNotaryToken = ""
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
         let kind = (issue["kind"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        if kind == "explicit_unavailable" {
          let issueTitle = (issue["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
          let issueSummary = (issue["summary"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
          let msg = [issueTitle, issueSummary].filter { !$0.isEmpty }.joined(separator: " — ")
          throw error(msg.isEmpty ? "Muse VM workspace is explicitly unavailable." : msg, 503)
        }
        if kind == "retryable" {
          sessionRetryableUnavailable = true
        }
      }
      let nested = preferredVmEntries(from: root)
      // Prefer top-level `status` / `state` over `vm_state` because live `/api/session?vm_state=live`
      // returns `status: "assigned"` alongside `vm_state: "UNKNOWN"` when the VM is fully connectable.
      let explicitStatus = firstString([root, root["data"] as? [String: Any], root["lease"] as? [String: Any]].compactMap { $0 }, keys: ["status", "state"]).lowercased()
      if explicitStatus == "none" { sessionStatusNone = true }
      if explicitStatus == "unavailable" { sessionRetryableUnavailable = true }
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
      if leaseError == nil && explicitStatus != "unavailable" {
        leaseError = error("Muse VM lease status: \(status.isEmpty ? "unknown" : status)", 503)
      }
      return (false, wakingStatuses.contains(status) && !vmId.isEmpty)
    }

    func requestTokenForAddresses(addresses: [String], vmNameHint: String, attemptForceRefresh: Bool, timeoutInterval: TimeInterval = 10) async throws -> (response: [String: Any], status: Int, usedAddress: String) {
      var lastRes: [String: Any] = [:]
      var lastStatus = 0
      var used = addresses.first ?? ""
      for (idx, addr) in addresses.enumerated() {
        var tokenPayload: [String: Any] = ["vmAddress": addr, "vmName": vmNameHint]
        if attemptForceRefresh { tokenPayload["force_refresh"] = true }
        let res = try await http(accountId: accountId, path: "/api/hatch/token", method: "POST", body: Self.jsonString(tokenPayload), timeoutInterval: timeoutInterval)
        lastRes = res
        lastStatus = res["status"] as? Int ?? 0
        used = addr
        if lastStatus == 401 || lastStatus == 403 {
          let rawTokenBody = (res["body"] as? String ?? "").lowercased()
          if lastStatus == 401 && rawTokenBody.contains("hatch_vm_auth_no_match") {
            return (lastRes, lastStatus, used)
          }
          throw error("Muse 登录已过期（HTTP \(lastStatus)），请重新登录账号。", lastStatus)
        }
        if lastStatus >= 200 && lastStatus < 300 {
          return (lastRes, lastStatus, used)
        }
        if lastStatus != 400 || idx + 1 >= addresses.count { break }
      }
      return (lastRes, lastStatus, used)
    }

    func resolveNotaryToken(from tokenDicts: [[String: Any]], vmNameHint: String, timeoutInterval: TimeInterval = 2.5) async -> String {
      var notary = firstString(tokenDicts, keys: ["notary_token", "notaryToken"])
      if notary.isEmpty, let fallback = try? await http(accountId: accountId, path: "/api/hatch/noise-notary-token", method: "POST", body: Self.jsonString(["vmName": vmNameHint]), timeoutInterval: timeoutInterval) {
        if (fallback["status"] as? Int ?? 0) >= 200 && (fallback["status"] as? Int ?? 0) < 300 {
          let fallbackObj = (try? json(fallback["body"] as? String ?? "{}")) ?? [:]
          notary = firstString([fallbackObj["data"] as? [String: Any], fallbackObj].compactMap { $0 }, keys: ["notary_token", "notaryToken"])
        }
      }
      if notary.hasPrefix("delegation.") { notary = "" }
      return notary
    }

    // Fast path: reuse cachedKnownVm directly with /api/hatch/token when not force-refreshing,
    // skipping sequential /api/session control-plane roundtrips on cold-start/reconnect.
    if !forceRefresh,
       let cachedVm = cachedKnownVm(for: accountId),
       !cachedVm.vmId.isEmpty,
       !cachedVm.gatewayUrl.isEmpty {
      await onStage?("申请网关令牌")
      var fastAddresses = [cachedVm.gatewayUrl]
      let fastAlt = cachedVm.gatewayUrl.hasSuffix("/") ? String(cachedVm.gatewayUrl.dropLast()) : "\(cachedVm.gatewayUrl)/"
      if !fastAlt.isEmpty && fastAlt != cachedVm.gatewayUrl { fastAddresses.append(fastAlt) }
      do {
        let fastResult = try await requestTokenForAddresses(addresses: fastAddresses, vmNameHint: cachedVm.vmName, attemptForceRefresh: false, timeoutInterval: 8)
        let fastStatus = fastResult.status
        let fastBody = fastResult.response["body"] as? String ?? "{}"
        if fastStatus == 401 && fastBody.lowercased().contains("hatch_vm_auth_no_match") {
          clearKnownVm(for: accountId)
          await deleteStaleVmCookies(accountId: accountId)
        } else if fastStatus >= 200 && fastStatus < 300,
                  let tokenRoot = try? json(fastBody) {
          let tokenDicts = [tokenRoot["data"] as? [String: Any], tokenRoot].compactMap { $0 }
          let auth = firstString(tokenDicts, keys: ["token", "accessToken", "access_token", "gatewayToken", "gateway_token"])
          if !auth.isEmpty {
            let assignedVmId = cachedVm.vmId
            Task { [weak self] in
              await self?.wakeVm(accountId: accountId, vmId: assignedVmId, retryCount: 0)
            }
            let notary = await resolveNotaryToken(from: tokenDicts, vmNameHint: cachedVm.vmName, timeoutInterval: 2.5)
            let fastTicket = MuseGatewayTicket(
              vmId: cachedVm.vmId,
              vmName: cachedVm.vmName,
              gatewayUrl: fastResult.usedAddress,
              authToken: auth,
              notaryToken: notary,
              expiresAt: Date().addingTimeInterval(240)
            )
            storeGatewayTicket(fastTicket, for: accountId)
            return fastTicket
          }
        }
      } catch {
        let ns = error as NSError
        if ns.code == 401 || ns.code == 403 { throw error }
      }
    }

    // Step 1 (Official live muse.ai control plane): query GET /api/session first (fastest), then /api/session?vm_state=live
    // to obtain the user's already-assigned VM (endpoint_url / vm_id / vm_name).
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
    } else if vmId.isEmpty {
      // Recovery matching muse.ai web (`trusted_cookie` SSR bootstrap + persisted known VM):
      // when `/api/session` returns `unavailable / retryable`, NEVER call `lease-vm`; recover via SSR bootstrap / persisted VM first.
      if sessionRetryableUnavailable || !sessionStatusNone {
        await onStage?("读取云端引导配置")
        if let bs = await fetchSsrTrustedCookieBootstrap(accountId: accountId) {
          vmId = bs.vmId
          vmName = bs.vmName
          gatewayUrl = bs.gatewayUrl
          bootstrapAuthToken = bs.authToken
          bootstrapNotaryToken = bs.notaryToken
          storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
          ready = false
        }
      }
      if vmId.isEmpty, let cachedVm = cachedKnownVm(for: accountId), !cachedVm.vmId.isEmpty, !cachedVm.gatewayUrl.isEmpty {
        vmId = cachedVm.vmId
        vmName = cachedVm.vmName
        gatewayUrl = cachedVm.gatewayUrl
        if discoveredVmType.isEmpty { discoveredVmType = cachedVm.vmType }
        ready = false
      }
      if vmId.isEmpty && sessionRetryableUnavailable {
        if let authRes = try? await http(accountId: accountId, path: "/api/auth/check", method: "POST", body: "{}", timeoutInterval: 8) {
          let authStatus = authRes["status"] as? Int ?? 0
          if authStatus == 401 || authStatus == 403 {
            throw error("Muse 登录已过期（HTTP \(authStatus)），请重新登录账号。", authStatus)
          }
        }
        try? await Task.sleep(nanoseconds: 900_000_000)
        if !Task.isCancelled,
           let retrySess = try? await http(accountId: accountId, path: "/api/session?vm_state=live", method: "GET", body: nil, timeoutInterval: 10),
           (retrySess["status"] as? Int ?? 0) >= 200 && (retrySess["status"] as? Int ?? 0) < 300,
           let retryBody = retrySess["body"] as? String {
          if let outcome = try? applyVmDiscoveryPayload(retryBody, sourceLabel: "/api/session?retry"), !vmId.isEmpty && !gatewayUrl.isEmpty {
            storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
            ready = outcome.isReady
          }
        }
      }
    }

    // If /api/session (or SSR bootstrap / persisted cache) returned an assigned vmId + gatewayUrl,
    // wakeVm asynchronously when ready or wait once before requesting /api/hatch/token.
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
    } else if sessionStatusNone {
      await onStage?("唤醒并申请云端 VM")
    }

    // Step 2: POST /api/hatch/lease-vm ONLY when `/api/session` explicitly reported `status === "none"`.
    // Calling `/api/hatch/lease-vm` when `/api/session` returned `unavailable / retryable` always triggers HTTP 503 `lease_rejected`.
    if !ready && vmId.isEmpty && sessionStatusNone {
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
      if vmId.isEmpty && sessionRetryableUnavailable && leaseError == nil {
        throw error("Muse 云端工作区暂时不可用（服务正忙），请稍后重试或切换代理节点。", 503)
      }
      if let leaseError { throw leaseError }
      let detail = leaseAttempts.prefix(3).joined(separator: "; ")
      throw error(detail.isEmpty ? "Muse VM is unavailable" : "Muse VM is unavailable (\(detail))", 503)
    }
    // Step 3: POST /api/hatch/token — handle stale hatch_gw/hatch_vml (`hatch_vm_auth_no_match`) cleanly.
    await onStage?("申请网关令牌")

    var tokenAddresses = [gatewayUrl]
    let altAddress = gatewayUrl.hasSuffix("/") ? String(gatewayUrl.dropLast()) : "\(gatewayUrl)/"
    if !altAddress.isEmpty && altAddress != gatewayUrl { tokenAddresses.append(altAddress) }
    var tokenResult = try await requestTokenForAddresses(addresses: tokenAddresses, vmNameHint: vmName, attemptForceRefresh: forceRefresh)
    var token = tokenResult.response
    var tokenStatus = tokenResult.status
    if tokenStatus >= 200 && tokenStatus < 300 {
      gatewayUrl = tokenResult.usedAddress
    } else if tokenStatus == 401 && ((token["body"] as? String ?? "").lowercased().contains("hatch_vm_auth_no_match")) {
      // Stale `hatch_gw` / `hatch_vml` cookie points to an older VM than `/api/session`; clear only stale VM cookies and retry once.
      clearKnownVm(for: accountId)
      await deleteStaleVmCookies(accountId: accountId)
      if let freshSess = try? await http(accountId: accountId, path: "/api/session?vm_state=live", method: "GET", body: nil, timeoutInterval: 10) {
        let freshCode = freshSess["status"] as? Int ?? 0
        if freshCode == 401 || freshCode == 403 {
          throw error("Muse 登录已过期（HTTP \(freshCode)），请重新登录账号。", freshCode)
        }
        if freshCode >= 200 && freshCode < 300,
           let freshBody = freshSess["body"] as? String {
          _ = try? applyVmDiscoveryPayload(freshBody, sourceLabel: "/api/session?auth_no_match")
          if !vmId.isEmpty && !gatewayUrl.isEmpty {
            storeKnownVm(for: accountId, vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, vmType: discoveredVmType)
            await wakeVm(accountId: accountId, vmId: vmId, retryCount: 0)
            var nextAddresses = [gatewayUrl]
            let nextAlt = gatewayUrl.hasSuffix("/") ? String(gatewayUrl.dropLast()) : "\(gatewayUrl)/"
            if !nextAlt.isEmpty && nextAlt != gatewayUrl { nextAddresses.append(nextAlt) }
            tokenResult = try await requestTokenForAddresses(addresses: nextAddresses, vmNameHint: vmName, attemptForceRefresh: true)
            token = tokenResult.response
            tokenStatus = tokenResult.status
            if tokenStatus >= 200 && tokenStatus < 300 {
              gatewayUrl = tokenResult.usedAddress
            }
          }
        }
      }
      if !(tokenStatus >= 200 && tokenStatus < 300) {
        throw error("Muse 云端工作区令牌暂未同步，请稍后重试或前往账号管理重新验证 Muse 登录态。", 503)
      }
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
              expiresAt: Date().addingTimeInterval(240)
            )
            storeGatewayTicket(ticket, for: accountId)
            return ticket
          }
        }
        await wakeVm(accountId: accountId, vmId: vmId, retryCount: 1)
        let retryResult = try await requestTokenForAddresses(addresses: [gatewayUrl], vmNameHint: vmName, attemptForceRefresh: forceRefresh)
        if retryResult.status >= 200 && retryResult.status < 300 {
          token = retryResult.response
          tokenStatus = retryResult.status
        }
      }
    }
    if !(tokenStatus >= 200 && tokenStatus < 300), !forceRefresh, !bootstrapAuthToken.isEmpty {
      let cleanNotary = bootstrapNotaryToken.hasPrefix("delegation.") ? "" : bootstrapNotaryToken
      let fallbackTicket = MuseGatewayTicket(
        vmId: vmId,
        vmName: vmName,
        gatewayUrl: gatewayUrl,
        authToken: bootstrapAuthToken,
        notaryToken: cleanNotary,
        expiresAt: Date().addingTimeInterval(45)
      )
      storeGatewayTicket(fallbackTicket, for: accountId)
      return fallbackTicket
    }
    guard tokenStatus >= 200, tokenStatus < 300 else { throw error("Muse gateway token request failed (HTTP \(tokenStatus))", tokenStatus > 0 ? tokenStatus : 502) }
    let tokenRoot = try json(token["body"] as? String ?? "{}")
    let tokenDicts = [tokenRoot["data"] as? [String: Any], tokenRoot].compactMap { $0 }
    let auth = firstString(tokenDicts, keys: ["token", "accessToken", "access_token", "gatewayToken", "gateway_token"])
    guard !auth.isEmpty else { throw error("Muse gateway token unavailable", 502) }
    let notary = await resolveNotaryToken(from: tokenDicts, vmNameHint: vmName, timeoutInterval: 2.5)
    let ticket = MuseGatewayTicket(vmId: vmId, vmName: vmName, gatewayUrl: gatewayUrl, authToken: auth, notaryToken: notary, expiresAt: Date().addingTimeInterval(240))
    storeGatewayTicket(ticket, for: accountId)
    return ticket
  }
  func wakeVm(accountId: String, vmId: String?, retryCount: Int) async {
    guard let vmId, !vmId.isEmpty else { return }
    let payload: [String: Any] = ["retry_count": retryCount, "vm_id": vmId, "vmId": vmId]
    _ = try? await http(accountId: accountId, path: "/api/hatch/vm/wake", method: "POST", body: Self.jsonString(payload), timeoutInterval: 4)
  }
  func resolveTicket(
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
  func runPersistentSubscription(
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
  func streamGateway(accountId: String, path: String, method: String, body: String?, requestId: String, timeoutSeconds: UInt64 = 30) async throws -> [String: Any] {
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
  func startIdentitySubscriptionIfNeeded(accountId: String, subscriptionId: String) async {
    guard !(await subscriptionRegistry.hasIdentityTask(forAccount: accountId)),
          let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { return }
    let identitySubId = "identity:\(accountId)"
    let gw = await gatewayPool.gateway(for: accountId)
    let task = Task<Void, Never> { [weak self] in
      guard let self else { return }
      while !Task.isCancelled {
        do {
          try await gw.subscribe(
            id: identitySubId,
            socketUrl: gatewaySocketUrl,
            userAgent: Self.museUserAgent,
            path: "/identity/subscribe",
            body: "{}",
            fetchTicket: { [weak self] force in
              guard let self else { throw MuseError(message: "Muse module released") }
              return try await self.resolveTicket(accountId: accountId, forceRefresh: force)
            },
            onWake: { _ in },
            onSubscribed: {},
            onLine: { [weak self] line in
              self?.sendEvent("onMuseGatewayEvent", ["accountId": accountId, "requestId": subscriptionId, "line": line])
            }
          )
          if Task.isCancelled { break }
          try? await Task.sleep(nanoseconds: 2_000_000_000)
        } catch {
          if Task.isCancelled { break }
          let code = (error as NSError).code
          if code == 401 || code == 403 || code == 404 || code == 405 || code == 412 {
            break
          }
          try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
      }
      await gw.cancelSubscription(id: identitySubId)
    }
    await subscriptionRegistry.registerIdentityTask(forAccount: accountId, task: task)
  }
  func accountAvatarOverrideKey(_ accountId: String) -> String {
    "hermes.muse.avatar-override.\(accountId)"
  }
  struct ParsedAvatarManifest {
    let activeId: String
    let displayId: String
    let switchingTo: String
    let waitingFor: [String]
    let lightImagePath: String?
    let darkImagePath: String?
    let lightIdlePath: String?
    let darkIdlePath: String?
    let lightWorkingPath: String?
    let darkWorkingPath: String?
  }
  static func parseAvatarAssetsManifest(_ data: Data) -> ParsedAvatarManifest? {
    guard let raw = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    let obj = (raw["result"] as? [String: Any]) ?? (raw["data"] as? [String: Any]) ?? raw
    guard let avatar = obj["avatar"] as? [String: Any],
          let assets = obj["assets"] as? [[String: Any]] else { return nil }
    let activeId = (avatar["active_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let displayId = (avatar["display_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let switching = avatar["switching"] as? [String: Any]
    let switchingTo = (switching?["to"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let waitingFor = (switching?["waiting_for"] as? [Any])?.compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty } ?? []
    func assetPath(id: String, mediaKey: String, appearance: String) -> String? {
      guard let entry = assets.first(where: { ($0["id"] as? String) == id }),
            let media = entry[mediaKey] as? [String: Any],
            let appearances = media["appearances"] as? [String: Any],
            let app = appearances[appearance] as? [String: Any],
            (app["status"] as? String) == "ready",
            let files = app["files"] as? [[String: Any]],
            let firstPath = (files.first?["path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            !firstPath.isEmpty else {
        return nil
      }
      return firstPath
    }
    return ParsedAvatarManifest(
      activeId: activeId,
      displayId: displayId,
      switchingTo: switchingTo,
      waitingFor: waitingFor,
      lightImagePath: assetPath(id: "portrait.base", mediaKey: "still", appearance: "light"),
      darkImagePath: assetPath(id: "portrait.base", mediaKey: "still", appearance: "dark"),
      lightIdlePath: assetPath(id: "status.idle", mediaKey: "video", appearance: "light"),
      darkIdlePath: assetPath(id: "status.idle", mediaKey: "video", appearance: "dark"),
      lightWorkingPath: assetPath(id: "status.working", mediaKey: "video", appearance: "light"),
      darkWorkingPath: assetPath(id: "status.working", mediaKey: "video", appearance: "dark")
    )
  }
  func resolveAccountAvatar(accountId: String, forceRefresh: Bool = false) async throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { return ["accountId": cleanId, "hasCustomAvatar": false, "resolved": false] }
    async let identityRawTask = gatewayRaw(accountId: cleanId, path: "/identity", method: "GET", body: nil, timeoutSeconds: 12, maxBodyBytes: 2 * 1024 * 1024)
    async let manifestRawTask = gatewayRaw(accountId: cleanId, path: "/avatar/assets", method: "GET", body: nil, timeoutSeconds: 12, maxBodyBytes: 2 * 1024 * 1024)
    let identityRaw = try? await identityRawTask
    let manifestRaw = try? await manifestRawTask
    let manifest: ParsedAvatarManifest? = (manifestRaw != nil && manifestRaw!.status >= 200 && manifestRaw!.status < 300)
      ? Self.parseAvatarAssetsManifest(manifestRaw!.data)
      : nil
    let obj: [String: Any]? = (identityRaw != nil && identityRaw!.status >= 200 && identityRaw!.status < 300)
      ? (try? JSONSerialization.jsonObject(with: identityRaw!.data) as? [String: Any])
      : nil
    let overrideStem = (UserDefaults.standard.string(forKey: accountAvatarOverrideKey(cleanId)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if obj == nil && manifest == nil && overrideStem.isEmpty {
      return ["accountId": cleanId, "hasCustomAvatar": false, "resolved": false]
    }
    let root = (obj?["result"] as? [String: Any]) ?? (obj?["data"] as? [String: Any]) ?? obj ?? [:]
    let rawName = (root["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let name = (!rawName.isEmpty && rawName != "Assistant") ? rawName : "Muse"
    let emoji = (root["emoji"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let avatar = root["avatar"] as? [String: Any]
    let accentColor = (avatar?["chat_theme_color"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let canonical = (avatar?["canonical_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let activeId = (manifest?.activeId.isEmpty == false ? manifest?.activeId : canonical) ?? ""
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

    let imagePath: String?
    let videoPath: String?
    let darkImagePath: String?
    let darkVideoPath: String?
    let workingVideoPath: String?
    let darkWorkingVideoPath: String?
    if !overrideStem.isEmpty && !overrideStem.contains("..") && !overrideStem.contains("/") {
      imagePath = "workspace/avatars/\(overrideStem).webp"
      videoPath = "workspace/avatars/\(overrideStem).mp4"
      darkImagePath = nil
      darkVideoPath = nil
      workingVideoPath = "workspace/avatars/\(overrideStem)-working.mp4"
      darkWorkingVideoPath = nil
    } else {
      let useManifest = manifest != nil && (canonical == nil || canonical?.isEmpty == true || manifest?.activeId == canonical)
      imagePath = !imageExists ? nil : ((useManifest ? manifest?.lightImagePath : nil) ?? (explicitImage?.isEmpty == false ? explicitImage : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0).webp" })
      videoPath = !videoExists ? nil : ((useManifest ? manifest?.lightIdlePath : nil) ?? (explicitVideo?.isEmpty == false ? explicitVideo : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0).mp4" })
      darkImagePath = !imageExists ? nil : ((useManifest ? manifest?.darkImagePath : nil) ?? (explicitDarkImage?.isEmpty == false ? explicitDarkImage : nil))
      darkVideoPath = !videoExists ? nil : ((useManifest ? manifest?.darkIdlePath : nil) ?? (explicitDarkVideo?.isEmpty == false ? explicitDarkVideo : nil))
      workingVideoPath = !videoExists ? nil : ((useManifest ? manifest?.lightWorkingPath : nil) ?? (explicitWorkingVideo?.isEmpty == false ? explicitWorkingVideo : nil) ?? canonical.flatMap { $0.isEmpty ? nil : "workspace/avatars/\($0)-working.mp4" })
      darkWorkingVideoPath = !videoExists ? nil : ((useManifest ? manifest?.darkWorkingPath : nil) ?? (explicitDarkWorkingVideo?.isEmpty == false ? explicitDarkWorkingVideo : nil))
    }

    var out: [String: Any] = [
      "accountId": cleanId,
      "name": name,
      "hasCustomAvatar": false,
      "resolved": true,
      "updatedAt": Int(Date().timeIntervalSince1970 * 1000),
    ]
    if !emoji.isEmpty { out["emoji"] = emoji }
    if !accentColor.isEmpty { out["accentColor"] = accentColor }
    if !activeId.isEmpty { out["activeAvatarId"] = activeId }
    if !overrideStem.isEmpty { out["selectedAvatarStem"] = overrideStem }
    if let switchingTo = manifest?.switchingTo, !switchingTo.isEmpty { out["switchingTo"] = switchingTo }
    if let waitingFor = manifest?.waitingFor, !waitingFor.isEmpty { out["waitingFor"] = waitingFor }

    async let cachedImageUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: imagePath, fallbackExt: "webp", maxBytes: 4 * 1024 * 1024, forceRefresh: forceRefresh)
    async let cachedVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: videoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024, forceRefresh: forceRefresh)
    async let cachedDarkImageUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkImagePath, fallbackExt: "webp", maxBytes: 4 * 1024 * 1024, forceRefresh: forceRefresh)
    async let cachedDarkVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024, forceRefresh: forceRefresh)
    async let cachedWorkingVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: workingVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024, forceRefresh: forceRefresh)
    async let cachedDarkWorkingVideoUri = fetchCachedAvatarMedia(accountId: cleanId, remotePath: darkWorkingVideoPath, fallbackExt: "mp4", maxBytes: 15 * 1024 * 1024, forceRefresh: forceRefresh)
    let (initialImgUri, vidUri, darkImgUri, darkVidUri, workVidUri, darkWorkVidUri) = await (
      cachedImageUri,
      cachedVideoUri,
      cachedDarkImageUri,
      cachedDarkVideoUri,
      cachedWorkingVideoUri,
      cachedDarkWorkingVideoUri
    )
    var imgUri = initialImgUri
    if imgUri == nil && !overrideStem.isEmpty && !overrideStem.contains("..") && !overrideStem.contains("/") {
      for altExt in ["png", "jpg", "jpeg"] {
        if let fallbackUri = await fetchCachedAvatarMedia(accountId: cleanId, remotePath: "workspace/avatars/\(overrideStem).\(altExt)", fallbackExt: altExt, maxBytes: 4 * 1024 * 1024, forceRefresh: forceRefresh) {
          imgUri = fallbackUri
          break
        }
      }
    }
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

  private static func avatarStemFromFilename(_ name: String) -> (stem: String, isImage: Bool, isVideo: Bool, isWorking: Bool, isPrimaryIdle: Bool)? {
    let lower = name.lowercased()
    let isImage = lower.hasSuffix(".webp") || lower.hasSuffix(".png") || lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg")
    let isVideo = lower.hasSuffix(".mp4") || lower.hasSuffix(".mov")
    guard isImage || isVideo else { return nil }
    let ns = name as NSString
    let withoutExt = ns.deletingPathExtension
    guard !withoutExt.isEmpty, !withoutExt.hasPrefix(".") else { return nil }
    let suffixes = [
      "-waiting_for_subagents", "_waiting_for_subagents",
      "-milestone_achievement", "_milestone_achievement",
      "-milestone_level_up", "_milestone_level_up",
      "-making_something", "_making_something",
      "-milestone", "_milestone",
      "-connecting", "_connecting",
      "-darkmode", "_darkmode",
      "-working", "_working",
      "-dark", "_dark",
      "-idle", "_idle",
      "-call", "_call",
    ]
    var stem = withoutExt
    var stripped = true
    while stripped {
      stripped = false
      let sLower = stem.lowercased()
      for suffix in suffixes where sLower.hasSuffix(suffix) && stem.count > suffix.count {
        stem = String(stem.dropLast(suffix.count))
        stripped = true
        break
      }
    }
    let cleanStem = stem.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanStem.isEmpty else { return nil }
    let noExtLower = withoutExt.lowercased()
    let isWorking = noExtLower.hasSuffix("-working") || noExtLower.hasSuffix("_working")
    let isPrimaryIdle = isVideo && (noExtLower == cleanStem.lowercased() || noExtLower.hasSuffix("-idle") || noExtLower.hasSuffix("_idle"))
    return (cleanStem, isImage, isVideo, isWorking, isPrimaryIdle)
  }

  func listAccountAvatars(accountId: String) async throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    async let fsResTask = gateway(accountId: cleanId, path: "/fs/list", method: "POST", body: "{\"path\":\"workspace/avatars\"}", requestId: nil, timeoutSeconds: 12)
    async let identityRawTask = gatewayRaw(accountId: cleanId, path: "/identity", method: "GET", body: nil, timeoutSeconds: 10, maxBodyBytes: 2 * 1024 * 1024)
    async let manifestRawTask = gatewayRaw(accountId: cleanId, path: "/avatar/assets", method: "GET", body: nil, timeoutSeconds: 10, maxBodyBytes: 2 * 1024 * 1024)
    let fsRes = try? await fsResTask
    let identityRaw = try? await identityRawTask
    let manifestRaw = try? await manifestRawTask

    var canonical = ""
    if let identityRaw, identityRaw.status >= 200, identityRaw.status < 300,
       let obj = try? JSONSerialization.jsonObject(with: identityRaw.data) as? [String: Any] {
      let root = (obj["result"] as? [String: Any]) ?? (obj["data"] as? [String: Any]) ?? obj
      let avatar = root["avatar"] as? [String: Any]
      canonical = (avatar?["canonical_path"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
    let manifest = (manifestRaw != nil && manifestRaw!.status >= 200 && manifestRaw!.status < 300)
      ? Self.parseAvatarAssetsManifest(manifestRaw!.data)
      : nil
    let activeId = (manifest?.activeId.isEmpty == false ? manifest?.activeId : nil) ?? canonical
    let overrideStem = (UserDefaults.standard.string(forKey: accountAvatarOverrideKey(cleanId)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

    struct StemBucket {
      var stem: String
      var imagePath: String?
      var videoPath: String?
      var hasVideo: Bool = false
      var modifiedAt: Double = 0
    }
    var buckets: [String: StemBucket] = [:]
    if let fsRes, (fsRes["status"] as? Int ?? 0) >= 200, (fsRes["status"] as? Int ?? 0) < 300,
       let fsBody = fsRes["body"] as? String,
       let fsData = fsBody.data(using: .utf8),
       let fsJson = try? JSONSerialization.jsonObject(with: fsData) {
      let rows: [[String: Any]]
      if let arr = fsJson as? [[String: Any]] {
        rows = arr
      } else if let dict = fsJson as? [String: Any] {
        let inner = (dict["result"] as? [String: Any]) ?? (dict["data"] as? [String: Any]) ?? dict
        rows = (inner["entries"] as? [[String: Any]])
          ?? (inner["files"] as? [[String: Any]])
          ?? (inner["items"] as? [[String: Any]])
          ?? []
      } else {
        rows = []
      }
      for row in rows {
        if (row["is_dir"] as? Bool) == true || (row["isDir"] as? Bool) == true || (row["type"] as? String)?.lowercased() == "dir" {
          continue
        }
        let rawName = ((row["name"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawPath = ((row["path"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let filename = rawName.isEmpty ? (rawPath as NSString).lastPathComponent : rawName
        guard let parsed = Self.avatarStemFromFilename(filename) else { continue }
        let fullPath = rawPath.isEmpty ? "workspace/avatars/\(filename)" : rawPath
        let mtime = (row["mtime"] as? Double)
          ?? (row["modified_at"] as? Double)
          ?? (row["updated_at"] as? Double)
          ?? 0
        var bucket = buckets[parsed.stem] ?? StemBucket(stem: parsed.stem)
        if mtime > bucket.modifiedAt { bucket.modifiedAt = mtime }
        if parsed.isImage {
          if bucket.imagePath == nil || (!filename.lowercased().contains("-dark") && !filename.lowercased().contains("_dark")) {
            bucket.imagePath = fullPath
          }
        }
        if parsed.isVideo {
          bucket.hasVideo = true
          if parsed.isPrimaryIdle || bucket.videoPath == nil {
            bucket.videoPath = fullPath
          }
        }
        buckets[parsed.stem] = bucket
      }
    }
    if !activeId.isEmpty && buckets[activeId] == nil {
      buckets[activeId] = StemBucket(
        stem: activeId,
        imagePath: manifest?.lightImagePath ?? "workspace/avatars/\(activeId).webp",
        videoPath: manifest?.lightIdlePath ?? "workspace/avatars/\(activeId).mp4",
        hasVideo: manifest?.lightIdlePath != nil,
        modifiedAt: Date().timeIntervalSince1970
      )
    }

    let sorted = buckets.values.sorted { lhs, rhs in
      let lhsSel = !overrideStem.isEmpty ? (lhs.stem == overrideStem) : (lhs.stem == activeId)
      let rhsSel = !overrideStem.isEmpty ? (rhs.stem == overrideStem) : (rhs.stem == activeId)
      if lhsSel != rhsSel { return lhsSel }
      let lhsAct = lhs.stem == activeId
      let rhsAct = rhs.stem == activeId
      if lhsAct != rhsAct { return lhsAct }
      if lhs.hasVideo != rhs.hasVideo { return lhs.hasVideo }
      if lhs.modifiedAt != rhs.modifiedAt { return lhs.modifiedAt > rhs.modifiedAt }
      return lhs.stem < rhs.stem
    }
    let topBuckets = Array(sorted.prefix(12))
    let thumbMap = await withTaskGroup(of: (String, String?).self, returning: [String: String].self) { group in
      for bucket in topBuckets {
        group.addTask {
          let uri = await self.fetchCachedAvatarMedia(
            accountId: cleanId,
            remotePath: bucket.imagePath ?? "workspace/avatars/\(bucket.stem).webp",
            fallbackExt: "webp",
            maxBytes: 4 * 1024 * 1024,
            forceRefresh: false
          )
          return (bucket.stem, uri)
        }
      }
      var collected: [String: String] = [:]
      for await (stem, uri) in group {
        if let uri { collected[stem] = uri }
      }
      return collected
    }

    let items: [[String: Any]] = topBuckets.map { bucket in
      let isActive = !activeId.isEmpty && bucket.stem == activeId
      let isSelected = !overrideStem.isEmpty ? (bucket.stem == overrideStem) : isActive
      var entry: [String: Any] = [
        "stem": bucket.stem,
        "label": bucket.stem.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " "),
        "hasVideo": bucket.hasVideo,
        "isActive": isActive,
        "isSelected": isSelected,
        "modifiedAt": bucket.modifiedAt,
      ]
      if let thumb = thumbMap[bucket.stem] { entry["imageUri"] = thumb }
      if let vPath = bucket.videoPath { entry["videoPath"] = vPath }
      return entry
    }
    var result: [String: Any] = [
      "accountId": cleanId,
      "activeAvatarId": activeId,
      "selectedAvatarStem": overrideStem,
      "items": items,
    ]
    if let switchingTo = manifest?.switchingTo, !switchingTo.isEmpty { result["switchingTo"] = switchingTo }
    if let waitingFor = manifest?.waitingFor, !waitingFor.isEmpty { result["waitingFor"] = waitingFor }
    return result
  }

  func setAccountAvatarOverride(accountId: String, stem: String) async throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    let cleanStem = stem.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleanStem.isEmpty {
      UserDefaults.standard.removeObject(forKey: accountAvatarOverrideKey(cleanId))
    } else {
      UserDefaults.standard.set(cleanStem, forKey: accountAvatarOverrideKey(cleanId))
    }
    return try await resolveAccountAvatar(accountId: cleanId, forceRefresh: true)
  }

  static func isValidAvatarMedia(_ data: Data, ext: String) -> Bool {
    guard !data.isEmpty else { return false }
    switch ext.lowercased() {
    case "mp4", "mov", "m4v":
      guard data.count >= 1024 else { return false }
      return data.prefix(64).range(of: Data("ftyp".utf8)) != nil
    default:
      return UIImage(data: data) != nil
    }
  }

  static func avatarCacheDirectory() -> URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("hermes-muse-avatars", isDirectory: true)
  }

  static func accountAvatarCacheDirectory(accountId: String) -> URL? {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, let root = avatarCacheDirectory() else { return nil }
    let accountHash = SHA256.hash(data: Data(cleanId.utf8)).map { String(format: "%02x", $0) }.joined()
    return root.appendingPathComponent(accountHash, isDirectory: true)
  }

  static func clearAccountAvatarCache(accountId: String) {
    if let accountDir = accountAvatarCacheDirectory(accountId: accountId) {
      try? FileManager.default.removeItem(at: accountDir)
    }
  }

  static func mediaCacheBytes() -> Int {
    var total = URLCache.shared.currentDiskUsage
    if let dir = avatarCacheDirectory(),
       let enumerator = FileManager.default.enumerator(
         at: dir,
         includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey],
         options: [.skipsHiddenFiles]
       ) {
      for case let url as URL in enumerator {
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        if values?.isRegularFile == true, let size = values?.fileSize {
          total += max(0, size)
        }
      }
    }
    return total
  }

  static func clearMediaCache() -> Int {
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

  func fetchCachedAvatarMedia(accountId: String, remotePath: String?, fallbackExt: String, maxBytes: Int, forceRefresh: Bool = false) async -> String? {
    guard let raw = remotePath?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
    let normalized = raw.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard !normalized.isEmpty, !normalized.contains("..") else { return nil }
    guard let dir = Self.accountAvatarCacheDirectory(accountId: accountId) else { return nil }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let ext = (normalized as NSString).pathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
    let safeExt = ext.isEmpty ? fallbackExt : ext.lowercased()
    let digest = SHA256.hash(data: Data("\(accountId):\(normalized)".utf8)).map { String(format: "%02x", $0) }.joined()

    let matchingFiles: [URL] = (try? FileManager.default.contentsOfDirectory(
      at: dir,
      includingPropertiesForKeys: [.contentModificationDateKey],
      options: .skipsHiddenFiles
    ))?.filter { url in
      let name = url.lastPathComponent
      return name.hasPrefix(digest) && url.pathExtension.lowercased() == safeExt
    }.sorted { lhs, rhs in
      let lDate = (try? lhs.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
      let rDate = (try? rhs.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
      return lDate > rDate
    } ?? []

    var existingValidUrl: URL?
    for fileUrl in matchingFiles {
      if existingValidUrl == nil,
         let existing = try? Data(contentsOf: fileUrl),
         Self.isValidAvatarMedia(existing, ext: safeExt) {
        existingValidUrl = fileUrl
      } else {
        try? FileManager.default.removeItem(at: fileUrl)
      }
    }
    if !forceRefresh, let valid = existingValidUrl {
      return valid.absoluteString
    }

    let encodedSegments = normalized.split(separator: "/").compactMap { seg in
      String(seg).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    }.joined(separator: "/")
    guard !encodedSegments.isEmpty else { return existingValidUrl?.absoluteString }
    let gatewayPath = "/fs/raw/\(encodedSegments)"
    guard let res = try? await gatewayRaw(accountId: accountId, path: gatewayPath, method: "GET", body: nil, timeoutSeconds: 18, maxBodyBytes: maxBytes),
          res.status >= 200,
          res.status < 300,
          res.data.count <= maxBytes,
          Self.isValidAvatarMedia(res.data, ext: safeExt) else {
      return existingValidUrl?.absoluteString
    }
    for oldUrl in matchingFiles {
      try? FileManager.default.removeItem(at: oldUrl)
    }
    let filename = forceRefresh
      ? "\(digest)-\(Int(Date().timeIntervalSince1970 * 1000)).\(safeExt)"
      : "\(digest).\(safeExt)"
    let dest = dir.appendingPathComponent(filename)
    do {
      try res.data.write(to: dest, options: .atomic)
      return dest.absoluteString
    } catch {
      return existingValidUrl?.absoluteString
    }
  }

  func gatewayRaw(accountId: String, path: String, method: String, body: String?, timeoutSeconds: UInt64 = 20, maxBodyBytes: Int = 4 * 1024 * 1024) async throws -> (status: Int, data: Data) {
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

  func gateway(accountId: String, path: String, method: String, body: String?, requestId: String?, timeoutSeconds: UInt64 = 20, service: String? = nil) async throws -> [String: Any] {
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
  static func inferImageMimeType(from data: Data) -> String {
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

  func openBrowserVncStream(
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

  func json(_ value: String) throws -> [String: Any] { guard let data = value.data(using: .utf8), let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw error("Muse returned invalid JSON", 502) }; return object }
  static func vmId(_ url: String) -> String? {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let host = URL(string: trimmed)?.host ?? (trimmed.contains("://") ? nil : trimmed.split(separator: "/").first.map(String.init))
    let first = host?.split(separator: ".").first.map(String.init)
    guard let first, !first.isEmpty, first.lowercased() != "hatch" else { return nil }
    return first
  }
  func accountStoreKey(_ accountId: String) -> String { "hermes.muse.account-store.\(accountId)" }
  func verifyAccountIdentity(accountId: String, storeId: String) async -> HermesAccountIdentityCheck {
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
  func invalidateCookieCache(storeId: String? = nil, accountId: String? = nil) {
    ticketLock.lock()
    if let storeId, !storeId.isEmpty {
      cookieCache.removeValue(forKey: storeId)
    } else if storeId == nil {
      cookieCache.removeAll()
    }
    if let accountId, !accountId.isEmpty {
      lastSavedCookieSignature.removeValue(forKey: accountId)
    }
    ticketLock.unlock()
  }

  static func cookieSnapshotSignature(_ cookies: [HTTPCookie]) -> String {
    cookies
      .map { "\($0.name)|\($0.domain)|\($0.path)|\($0.value)" }
      .sorted()
      .joined(separator: "\n")
  }

  func accountCookieHeader(accountId: String, host: String, path: String, staged: Bool = false) async -> String? {
    if staged { return loadCookieHeader(accountId, host: host, path: path, staged: true) }
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
      let now = Date()
      ticketLock.lock()
      let cached = cookieCache[storeId]
      ticketLock.unlock()
      if let cached, now.timeIntervalSince(cached.fetchedAt) < 8,
         Self.hasValidSessionCookie(cached.cookies),
         let header = Self.cookieHeader(cached.cookies, host: host, path: path) {
        return header
      }
      let values = await cookies(storeId: storeId)
      if Self.hasValidSessionCookie(values), let header = Self.cookieHeader(values, host: host, path: path) {
        let sig = Self.cookieSnapshotSignature(values)
        ticketLock.lock()
        cookieCache[storeId] = (cookies: values, fetchedAt: Date())
        let shouldSave = lastSavedCookieSignature[accountId] != sig
        if shouldSave { lastSavedCookieSignature[accountId] = sig }
        ticketLock.unlock()
        if shouldSave {
          try? self.save(accountId, values, staged: false)
        }
        return header
      }
    }
    return loadCookieHeader(accountId, host: host, path: path, staged: false)
  }
  func persistResponseCookies(_ response: HTTPURLResponse, accountId: String, staged: Bool = false) async {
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
    invalidateCookieCache(storeId: UserDefaults.standard.string(forKey: accountStoreKey(accountId)), accountId: accountId)
    await cookieMutationGate.release()
  }
  func cookies(storeId: String? = nil) async -> [HTTPCookie] {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return [] }
    return await cookiesOnMainActor(storeId: selectedStoreId)
  }

  @MainActor
  func cookiesOnMainActor(storeId: String) async -> [HTTPCookie] {
    let store = websiteDataStore(storeId)
    return await withCheckedContinuation { continuation in
      store.httpCookieStore.getAllCookies { cookies in
        continuation.resume(returning: cookies.filter { $0.domain.lowercased().contains("muse.ai") })
      }
    }
  }

  func setCookie(_ cookie: HTTPCookie, storeId: String) async {
    invalidateCookieCache(storeId: storeId)
    await setCookieOnMainActor(cookie, storeId: storeId)
  }

  @MainActor
  func setCookieOnMainActor(_ cookie: HTTPCookie, storeId: String) async {
    let store = websiteDataStore(storeId)
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      store.httpCookieStore.setCookie(cookie) { continuation.resume() }
    }
  }

  func deleteCookie(_ cookie: HTTPCookie, storeId: String) async {
    invalidateCookieCache(storeId: storeId)
    await deleteCookieOnMainActor(cookie, storeId: storeId)
  }

  @MainActor
  func deleteCookieOnMainActor(_ cookie: HTTPCookie, storeId: String) async {
    let store = websiteDataStore(storeId)
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      store.httpCookieStore.delete(cookie) { continuation.resume() }
    }
  }

  func clearCurrentCookies(storeId: String? = nil) async {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return }
    invalidateCookieCache(storeId: selectedStoreId)
    for cookie in await cookies(storeId: selectedStoreId) {
      await deleteCookie(cookie, storeId: selectedStoreId)
    }
  }
  func restoreAccount(_ accountId: String) async {
    guard let header = loadCookieData(accountId) else { return }
    await restore(header)
  }
  func service(_ id: String, staged: Bool = false) -> String { "hermes.muse.cookies.\(id)\(staged ? ".staged" : "")" }
  func save(_ id: String, _ cookies: [HTTPCookie], staged: Bool = false) throws {
    let data = try HermesKeychainVault.encodeCookies(cookies)
    try save(id, data: data, staged: staged)
  }
  func save(_ id: String, data: Data, staged: Bool) throws {
    guard HermesKeychainVault.save(service: service(id, staged: staged), account: id, data: data) else {
      throw error("Unable to save Muse account session", 500)
    }
  }
  func loadCookieHeader(_ id: String, host: String = "muse.ai", path: String = "/", staged: Bool = false) -> String? {
    guard let stored = loadCookieData(id, staged: staged) else { return nil }
    if let cookies = HermesKeychainVault.decodeCookies(from: stored) {
      return Self.cookieHeader(cookies, host: host, path: path)
    }
    return stored
  }
  static func cookieHeader(_ cookies: [HTTPCookie], host: String, path: String) -> String? {
    HermesKeychainVault.cookieHeader(cookies, host: host, path: path) { normalizedHost, domain in
      normalizedHost == "muse.ai" && domain == "www.muse.ai"
    }
  }
  func loadCookieData(_ id: String, staged: Bool = false) -> String? {
    HermesKeychainVault.loadString(service: service(id, staged: staged), account: id)
  }
  func delete(_ id: String) {
    invalidateCookieCache(storeId: UserDefaults.standard.string(forKey: accountStoreKey(id)), accountId: id)
    HermesKeychainVault.delete(service: service(id), account: id)
  }
  func deleteStaged(_ id: String) { HermesKeychainVault.delete(service: service(id, staged: true), account: id) }
  func restore(_ header: String, storeId: String? = nil, clearExisting: Bool = true) async {
    guard let selectedStoreId = storeId ?? activeLoginStoreId else { return }
    invalidateCookieCache(storeId: selectedStoreId)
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
  func websiteDataStore(_ storeId: String) -> WKWebsiteDataStore {
    if #available(iOS 17.0, *), let identifier = UUID(uuidString: storeId) {
      return HermesWebsiteDataStoreRegistry.store(for: identifier)
    }
    return .default()
  }

  @MainActor
  func removeWebsiteDataStore(_ identifier: UUID) async {
    await HermesWebsiteDataStoreRegistry.remove(for: identifier)
  }
}
