import AVFoundation
import AVKit
import Compression
import CoreMedia
import CryptoKit
import Foundation
import HermesCore
import QuickLook
import UIKit
import WebKit

private final class MuseQuickLookItem: NSObject, QLPreviewItem {
  let itemUrl: URL
  let itemTitle: String?

  init(url: URL, title: String?) {
    self.itemUrl = url
    self.itemTitle = title
    super.init()
  }

  var previewItemURL: URL? { itemUrl }
  var previewItemTitle: String? { itemTitle }
}

private final class MuseQuickLookCoordinator: NSObject, QLPreviewControllerDataSource {
  static let shared = MuseQuickLookCoordinator()
  private var currentItem: MuseQuickLookItem?

  @MainActor
  func present(url: URL, title: String?) -> Bool {
    guard let presenter = HermesWebKitUtils.topViewController(),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed,
          !presenter.isBeingPresented,
          presenter.viewIfLoaded?.window != nil else {
      return false
    }
    let cleanTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines)
    currentItem = MuseQuickLookItem(url: url, title: (cleanTitle?.isEmpty == false ? cleanTitle : url.lastPathComponent))
    let controller = QLPreviewController()
    controller.dataSource = self
    controller.currentPreviewItemIndex = 0
    presenter.present(controller, animated: true)
    return true
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    return currentItem == nil ? 0 : 1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
    return currentItem ?? MuseQuickLookItem(url: URL(fileURLWithPath: "/"), title: nil)
  }
}

struct MuseClientProfile: Sendable {
  let userAgent: String
  let acceptLanguage: String
}

extension HermesMuseModule {
  func error(_ message: String, _ code: Int) -> NSError { NSError(domain: "HermesMuse", code: code, userInfo: [NSLocalizedDescriptionKey: message]) }
  func getActiveAccountId() -> String? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    return activeAccountId
  }
  func getActiveLoginStoreId() -> String? {
    ticketLock.lock()
    defer { ticketLock.unlock() }
    return activeLoginStoreId
  }
  func setActiveLoginState(accountId: String?, storeId: String?) {
    ticketLock.lock()
    activeAccountId = accountId
    activeLoginStoreId = storeId
    ticketLock.unlock()
  }
  func setActiveLoginStoreId(_ storeId: String?) {
    ticketLock.lock()
    activeLoginStoreId = storeId
    ticketLock.unlock()
  }
  func clearActiveLoginIfStoreMatches(_ storeId: String) {
    ticketLock.lock()
    if activeLoginStoreId == storeId {
      activeLoginStoreId = nil
      activeAccountId = nil
    }
    ticketLock.unlock()
  }
  func clearActiveLoginIfAccountMatches(_ accountId: String, storeId: String?) {
    ticketLock.lock()
    if activeAccountId == accountId {
      activeAccountId = nil
      if activeLoginStoreId == storeId { activeLoginStoreId = nil }
    }
    ticketLock.unlock()
  }
  func stopAllSubscriptions() {
    Task { await self.subscriptionRegistry.removeAll() }
  }
  static let museSafariUserAgent: String = {
    let v = ProcessInfo.processInfo.operatingSystemVersion
    let major = v.majorVersion > 0 ? v.majorVersion : 18
    let minor = max(0, v.minorVersion)
    return "Mozilla/5.0 (iPhone; CPU iPhone OS \(major)_\(minor) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/\(major).\(minor) Mobile/15E148 Safari/604.1"
  }()
  static let museClientProfiles: [MuseClientProfile] = [
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "en-US,en;q=0.9"),
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "zh-CN,zh-Hans;q=0.9,en;q=0.8"),
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "en-US,en;q=0.9,zh-Hans;q=0.8"),
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "en-GB,en;q=0.9,en-US;q=0.8"),
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "zh-Hans-CN,zh-Hans;q=0.9,en;q=0.8"),
    MuseClientProfile(userAgent: museSafariUserAgent, acceptLanguage: "en-US,en;q=0.8"),
  ]
  static let museUserAgent = museSafariUserAgent
  func clientProfileKey(_ accountId: String) -> String { "hermes.muse.client-profile.\(accountId)" }
  func clearClientProfile(for accountId: String) {
    let clean = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    ticketLock.lock()
    clientProfileIndices.removeValue(forKey: clean)
    ticketLock.unlock()
    UserDefaults.standard.removeObject(forKey: clientProfileKey(clean))
  }
  func clientProfile(for accountId: String) -> MuseClientProfile {
    let profiles = Self.museClientProfiles
    let clean = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return profiles[2] }
    ticketLock.lock()
    if let cached = clientProfileIndices[clean], profiles.indices.contains(cached) {
      ticketLock.unlock()
      return profiles[cached]
    }
    ticketLock.unlock()
    let storageKey = clientProfileKey(clean)
    if let stored = UserDefaults.standard.object(forKey: storageKey) as? Int, profiles.indices.contains(stored) {
      ticketLock.lock()
      clientProfileIndices[clean] = stored
      ticketLock.unlock()
      return profiles[stored]
    }
    let digest = Array(SHA256.hash(data: Data("hermes.muse.profile.v1:\(clean)".utf8)))
    let startIndex = Int(digest.first ?? 0) % profiles.count
    var usedIndices = Set<Int>()
    for (key, value) in UserDefaults.standard.dictionaryRepresentation()
      where key.hasPrefix("hermes.muse.client-profile.") && key != storageKey {
      if let idx = value as? Int, profiles.indices.contains(idx) {
        usedIndices.insert(idx)
      }
    }
    var chosen = startIndex
    for offset in 0..<profiles.count {
      let candidate = (startIndex + offset) % profiles.count
      if !usedIndices.contains(candidate) {
        chosen = candidate
        break
      }
    }
    UserDefaults.standard.set(chosen, forKey: storageKey)
    ticketLock.lock()
    clientProfileIndices[clean] = chosen
    ticketLock.unlock()
    return profiles[chosen]
  }
  func applyMuseRequestHeaders(_ request: inout URLRequest, accountId: String = "", cookieHeader: String, accept: String = "application/json", contentType: String? = "application/json", refererPath: String = "/") {
    let profile = clientProfile(for: accountId)
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    request.setValue(accept, forHTTPHeaderField: "Accept")
    request.setValue(profile.acceptLanguage, forHTTPHeaderField: "Accept-Language")
    if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
    request.setValue("https://muse.ai", forHTTPHeaderField: "Origin")
    request.setValue("https://muse.ai\(refererPath)", forHTTPHeaderField: "Referer")
    request.setValue("same-origin", forHTTPHeaderField: "Sec-Fetch-Site")
    request.setValue("cors", forHTTPHeaderField: "Sec-Fetch-Mode")
    request.setValue("empty", forHTTPHeaderField: "Sec-Fetch-Dest")
    request.setValue(profile.userAgent, forHTTPHeaderField: "User-Agent")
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
    applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: cookieHeader, contentType: request.httpMethod == "GET" ? nil : "application/json")
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let maxAttempts = Self.isIdempotentMusePath(method: request.httpMethod ?? "GET", path: path) ? 3 : 1
    for attempt in 1...maxAttempts {
      do {
        let (data, response) = try await performAccountData(for: accountId, request: request)
        if let response = response as? HTTPURLResponse { await persistResponseCookies(response, accountId: accountId, staged: staged) }
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        if attempt < maxAttempts && (statusCode == 502 || statusCode == 503 || statusCode == 504) {
          let delayNs: UInt64 = attempt == 1 ? 350_000_000 : 900_000_000
          try? await Task.sleep(nanoseconds: delayNs)
          continue
        }
        return ["status": statusCode, "body": String(data: data, encoding: .utf8) ?? "{}"]
      } catch {
        if attempt < maxAttempts && Self.isTransientHttpError(error) {
          // Purge potentially poisoned TLS connection pool (e.g. after proxy/node change) before retrying.
          resetAccountSessions(for: accountId)
          let delayNs: UInt64 = attempt == 1 ? 350_000_000 : 900_000_000
          try? await Task.sleep(nanoseconds: delayNs)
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
    let sessionScope = getActiveLoginStoreId() ?? getActiveAccountId() ?? "_login"
    var request = URLRequest(url: url); request.httpMethod = method == "GET" ? "GET" : "POST"; request.timeoutInterval = 30
    applyMuseRequestHeaders(&request, accountId: sessionScope, cookieHeader: cookieHeader)
    if request.httpMethod == "POST" { request.httpBody = (body ?? "{}").data(using: .utf8) }
    let (data, response) = try await performAccountData(for: sessionScope, request: request)
    return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(data: data, encoding: .utf8) ?? "{}"]
  }

  func performAccountData(for accountId: String, request: URLRequest) async throws -> (Data, URLResponse) {
    for _ in 0..<3 {
      if let result = try await accountSession(for: accountId).data(for: request) {
        return result
      }
    }
    let fallback = Self.makeEphemeralSession()
    defer { fallback.finishTasksAndInvalidate() }
    return try await fallback.data(for: request)
  }

  func performQuotaData(for accountId: String, request: URLRequest) async throws -> (Data, URLResponse) {
    for _ in 0..<3 {
      if let result = try await quotaSession(for: accountId).data(for: request) {
        return result
      }
    }
    let fallback = Self.makeEphemeralSession(maxConnectionsPerHost: 4)
    defer { fallback.finishTasksAndInvalidate() }
    return try await fallback.data(for: request)
  }
  private static let quotaActionIdDefaultsKey = "hermes.muse.quota-action-id.v1"
  private static let knownQuotaActionIds = [
    "40b8543b16fd341fb0eabb78dda06647b09e0e8472",
    "409b972cbb33d3e372f4ca9d3c8332677217064f62",
  ]
  private static let quotaRouterStateTree = "%5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D"

  static func looksLikeSubscriptionPayload(_ text: String) -> Bool {
    return text.contains("\"subscription\"")
      || text.contains("\"percentUsed\"")
      || text.contains("\"percent_used\"")
      || text.contains("\"usageRowValueLabel\"")
      || text.contains("\"usage_row_value_label\"")
      || text.contains("\"topupRowValueLabel\"")
      || text.contains("\"topup_row_value_label\"")
      || text.contains("\"quotaStatus\"")
  }

  static func extractMuseChunkUrls(from text: String, base: URL) -> [URL] {
    guard let regex = try? NSRegularExpression(
      pattern: #"(?:https?:\/\/(?:www\.)?muse\.ai)?\/?((?:_next\/)?static\/(?:immutable\/)?chunks\/[A-Za-z0-9._-]+\.js)"#,
      options: [.caseInsensitive]
    ) else { return [] }
    let range = NSRange(text.startIndex..., in: text)
    var urls: [URL] = []
    var seen = Set<String>()
    for match in regex.matches(in: text, range: range) {
      guard match.numberOfRanges > 1,
            let r = Range(match.range(at: 1), in: text) else { continue }
      let rawPath = String(text[r])
      let normalizedPath = rawPath.hasPrefix("_next/") ? "/\(rawPath)" : "/_next/\(rawPath)"
      guard let url = URL(string: normalizedPath, relativeTo: base)?.absoluteURL,
            url.host == "muse.ai" || url.host == "www.muse.ai",
            seen.insert(url.absoluteString).inserted else { continue }
      urls.append(url)
    }
    return urls
  }

  func invokeQuotaAction(accountId: String, actionId: String, cookie: String, base: URL, deploymentId: String? = nil, timeout: TimeInterval = 10) async throws -> [String: Any]? {
    for actionPath in ["/", "/settings"] {
      guard let actionUrl = URL(string: actionPath, relativeTo: base) else { continue }
      var request = URLRequest(url: actionUrl); request.httpMethod = "POST"; request.timeoutInterval = timeout
      applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: cookie, accept: "text/x-component", contentType: "text/plain;charset=UTF-8", refererPath: actionPath)
      request.setValue(actionId, forHTTPHeaderField: "Next-Action")
      request.setValue(Self.quotaRouterStateTree, forHTTPHeaderField: "Next-Router-State-Tree")
      if let deploymentId, !deploymentId.isEmpty {
        request.setValue(deploymentId, forHTTPHeaderField: "x-deployment-id")
      }
      request.httpBody = try JSONSerialization.data(withJSONObject: [["includeAgreement": false]])
      let (data, response) = try await performQuotaData(for: accountId, request: request)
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

  func tryRestQuotaEndpoints(accountId: String, cookie: String, base: URL) async -> [String: Any]? {
    for endpoint in ["/api/subscription", "/api/hatch/subscription", "/api/billing/subscription"] {
      guard let url = URL(string: endpoint, relativeTo: base) else { continue }
      var request = URLRequest(url: url); request.httpMethod = "GET"; request.timeoutInterval = 8
      applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: cookie, accept: "application/json", contentType: nil, refererPath: "/")
      guard let (data, response) = try? await performQuotaData(for: accountId, request: request),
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
    let memCached = cachedQuotaActionId
    ticketLock.unlock()
    if let memCached, !memCached.isEmpty { return memCached }
    let stored = UserDefaults.standard.string(forKey: Self.quotaActionIdDefaultsKey)?.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let stored, !stored.isEmpty else { return nil }
    ticketLock.lock()
    cachedQuotaActionId = stored
    ticketLock.unlock()
    return stored
  }

  func setCachedQuotaActionId(_ actionId: String) {
    let clean = actionId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    ticketLock.lock()
    cachedQuotaActionId = clean
    ticketLock.unlock()
    UserDefaults.standard.set(clean, forKey: Self.quotaActionIdDefaultsKey)
  }

  private static func extractQuotaActionId(from text: String, patterns: [NSRegularExpression]) -> String? {
    let range = NSRange(text.startIndex..., in: text)
    for actionRegex in patterns {
      guard let match = actionRegex.firstMatch(in: text, range: range) else { continue }
      for index in 1..<match.numberOfRanges where match.range(at: index).location != NSNotFound {
        if let r = Range(match.range(at: index), in: text) { return String(text[r]) }
      }
    }
    return nil
  }

  func quotaAction(accountId: String) async throws -> [String: Any] {
    let cookie: String
    guard let saved = await accountCookieHeader(accountId: accountId, host: "muse.ai", path: "/settings"), !saved.isEmpty else { throw error("Saved Muse account session not found. Sign in again.", 401) }
    cookie = saved
    guard let base = URL(string: "https://muse.ai") else { throw error("Muse service URL is invalid", 500) }
    let profile = clientProfile(for: accountId)
    // Fast path: try persisted/cached and known Next-Action hashes first (~0.4s) before scanning HTML/JS bundles.
    // Only accept responses that actually contain subscription data so a stale hash returning HTML/empty 200 triggers rediscovery.
    var fastCandidates: [String] = []
    if let cached = getCachedQuotaActionId() {
      fastCandidates.append(cached)
    }
    for known in Self.knownQuotaActionIds where !fastCandidates.contains(known) {
      fastCandidates.append(known)
    }
    for candidateId in fastCandidates {
      if let fast = try? await invokeQuotaAction(accountId: accountId, actionId: candidateId, cookie: cookie, base: base, timeout: 10) {
        let status = (fast["status"] as? Int) ?? 0
        if status == 401 || status == 403 { return fast }
        setCachedQuotaActionId(candidateId)
        return fast
      }
    }
    // Try lightweight REST endpoints before downloading any HTML/JS bundles.
    if let rest = await tryRestQuotaEndpoints(accountId: accountId, cookie: cookie, base: base) {
      return rest
    }
    return try await quotaDiscoveryGate.withLock {
      // Re-check cached action ID inside global discovery gate (another account may have just found it).
      if let newlyCached = getCachedQuotaActionId(),
         let fast = try? await invokeQuotaAction(accountId: accountId, actionId: newlyCached, cookie: cookie, base: base, timeout: 10) {
        let status = (fast["status"] as? Int) ?? 0
        if status == 401 || status == 403 { return fast }
        return fast
      }
      ticketLock.lock()
      let lastFailure = lastQuotaDiscoveryFailureAt
      ticketLock.unlock()
      if let lastFailure, Date().timeIntervalSince(lastFailure) < 300 {
        throw error("Muse quota Server Action is temporarily unavailable", 404)
      }
      let scriptRegex = try NSRegularExpression(pattern: #"<script[^>]+src=[\"']([^\"']+\.js[^\"']*)[\"']"#, options: [.caseInsensitive])
      let deploymentRegex = try NSRegularExpression(pattern: #"dpl_[A-Za-z0-9]+"#, options: [])
      let actionPatterns = try [
        #"(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"'][\s\S]{0,280}?[\"']fetchSubscriptionAction[\"']"#,
        #"[\"']fetchSubscriptionAction[\"'][\s\S]{0,280}?(?:createServerReference|\.\w+)\(\s*[\"']([a-f0-9]{40,44})[\"']"#,
        #"fetchSubscriptionAction[\s\S]{0,220}?([a-f0-9]{40,44})|([a-f0-9]{40,44})[\s\S]{0,220}?fetchSubscriptionAction"#
      ].map { try NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }
      var sourceUrls: [URL] = []
      var seenSources = Set<String>()
      var directActionId: String?
      var deploymentId: String?
      for pagePath in ["/settings", "/chat", "/"] {
        guard let pageUrl = URL(string: pagePath, relativeTo: base) else { continue }
        var pageRequest = URLRequest(url: pageUrl); pageRequest.setValue(cookie, forHTTPHeaderField: "Cookie")
        if #available(iOS 14.5, *) { pageRequest.assumesHTTP3Capable = false }
        pageRequest.setValue("text/html", forHTTPHeaderField: "Accept")
        pageRequest.setValue(profile.acceptLanguage, forHTTPHeaderField: "Accept-Language")
        pageRequest.setValue(profile.userAgent, forHTTPHeaderField: "User-Agent")
        pageRequest.timeoutInterval = 12
        guard let (page, response) = try? await performQuotaData(for: accountId, request: pageRequest),
              (response as? HTTPURLResponse)?.statusCode == 200,
              page.count <= 2_500_000 else { continue }
        let matched: (String?, String?, [URL]) = autoreleasepool {
          let html = String(decoding: page, as: UTF8.self); let range = NSRange(html.startIndex..., in: html)
          var foundDeployment: String?
          if deploymentId == nil, let dplMatch = deploymentRegex.firstMatch(in: html, range: range), let r = Range(dplMatch.range, in: html) {
            foundDeployment = String(html[r])
          }
          if html.contains("fetchSubscriptionAction"), let matchedId = Self.extractQuotaActionId(from: html, patterns: actionPatterns) {
            return (foundDeployment, matchedId, [])
          }
          var urls: [URL] = []
          for match in scriptRegex.matches(in: html, range: range) {
            guard let r = Range(match.range(at: 1), in: html), let url = URL(string: String(html[r]), relativeTo: base)?.absoluteURL else { continue }
            if url.host == "muse.ai" || url.host == "www.muse.ai" { urls.append(url) }
          }
          urls.append(contentsOf: Self.extractMuseChunkUrls(from: html, base: base))
          return (foundDeployment, nil, urls)
        }
        if deploymentId == nil { deploymentId = matched.0 }
        if let foundDirect = matched.1 {
          directActionId = foundDirect
          break
        }
        for url in matched.2 where seenSources.insert(url.absoluteString).inserted {
          sourceUrls.append(url)
        }
      }
      var actionId: String?
      var priorityLazyChunks: [URL] = []
      var secondaryLazyChunks: [URL] = []
      var seenLazy = Set<String>()
      let sourcesToCheck = Array(sourceUrls.prefix(24))
      for start in stride(from: 0, to: sourcesToCheck.count, by: 2) where directActionId == nil && actionId == nil {
        let batch = Array(sourcesToCheck[start..<min(start + 2, sourcesToCheck.count)])
        let batchResults = await withTaskGroup(of: (String?, [(URL, Bool)]).self, returning: [(String?, [(URL, Bool)])].self) { group in
          for source in batch {
            group.addTask {
              var scriptRequest = URLRequest(url: source)
              if #available(iOS 14.5, *) { scriptRequest.assumesHTTP3Capable = false }
              scriptRequest.setValue(profile.acceptLanguage, forHTTPHeaderField: "Accept-Language")
              scriptRequest.setValue(profile.userAgent, forHTTPHeaderField: "User-Agent")
              scriptRequest.timeoutInterval = 8
              guard let (data, _) = try? await self.performQuotaData(for: accountId, request: scriptRequest),
                    data.count <= 1_500_000 else { return (nil, []) }
              return autoreleasepool {
                let script = String(decoding: data, as: UTF8.self)
                if script.contains("fetchSubscriptionAction"),
                   let found = Self.extractQuotaActionId(from: script, patterns: actionPatterns) {
                  return (found, [])
                }
                let isPriority = script.contains("subscription")
                  || script.contains("useSubscription")
                  || script.contains("settings_subscription_status")
                  || script.contains("usageRowValueLabel")
                  || script.contains("Settings")
                let refs = Self.extractMuseChunkUrls(from: script, base: base).map { ($0, isPriority) }
                return (nil, refs)
              }
            }
          }
          var collected: [(String?, [(URL, Bool)])] = []
          for await item in group {
            if let found = item.0 {
              group.cancelAll()
              return [(found, [])]
            }
            collected.append(item)
          }
          return collected
        }
        for (found, refs) in batchResults {
          if let found {
            actionId = found
            break
          }
          for (url, isPriority) in refs where !seenSources.contains(url.absoluteString) && seenLazy.insert(url.absoluteString).inserted {
            if isPriority {
              priorityLazyChunks.append(url)
            } else {
              secondaryLazyChunks.append(url)
            }
          }
        }
      }
      if directActionId == nil && actionId == nil {
        let lazyTargets = Array((priorityLazyChunks + secondaryLazyChunks).prefix(12))
        for start in stride(from: 0, to: lazyTargets.count, by: 2) where actionId == nil {
          let batch = Array(lazyTargets[start..<min(start + 2, lazyTargets.count)])
          actionId = await withTaskGroup(of: String?.self, returning: String?.self) { group in
            for source in batch {
              group.addTask {
                var scriptRequest = URLRequest(url: source)
                if #available(iOS 14.5, *) { scriptRequest.assumesHTTP3Capable = false }
                scriptRequest.setValue(profile.acceptLanguage, forHTTPHeaderField: "Accept-Language")
                scriptRequest.setValue(profile.userAgent, forHTTPHeaderField: "User-Agent")
                scriptRequest.timeoutInterval = 8
                guard let (data, _) = try? await self.performQuotaData(for: accountId, request: scriptRequest),
                      data.count <= 1_500_000 else { return nil }
                return autoreleasepool {
                  let script = String(decoding: data, as: UTF8.self)
                  guard script.contains("fetchSubscriptionAction") else { return nil }
                  return Self.extractQuotaActionId(from: script, patterns: actionPatterns)
                }
              }
            }
            for await found in group {
              if let found { group.cancelAll(); return found }
            }
            return nil
          }
        }
      }
      if let resolvedId = directActionId ?? actionId,
         let res = try await invokeQuotaAction(accountId: accountId, actionId: resolvedId, cookie: cookie, base: base, deploymentId: deploymentId, timeout: 12) {
        let status = (res["status"] as? Int) ?? 0
        if status >= 200 && status < 300 {
          ticketLock.lock()
          lastQuotaDiscoveryFailureAt = nil
          ticketLock.unlock()
          setCachedQuotaActionId(resolvedId)
        }
        return res
      }
      ticketLock.lock()
      lastQuotaDiscoveryFailureAt = Date()
      ticketLock.unlock()
      throw error("Muse quota Server Action is unavailable on this page", 404)
    }
  }
  func inviteAction(accountId: String, generate: Bool = false) async throws -> [String: Any] {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard let saved = await accountCookieHeader(accountId: accountId, host: "muse.ai", path: "/api/hatch/invite"), !saved.isEmpty else {
      throw error("Saved Muse account session not found. Sign in again.", 401)
    }
    guard let url = URL(string: "https://muse.ai/api/hatch/invite") else {
      throw error("Invalid Muse invite URL", 400)
    }
    var request = URLRequest(url: url)
    request.httpMethod = generate ? "POST" : "GET"
    request.timeoutInterval = 20
    applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: saved, accept: "application/json", contentType: nil, refererPath: "/invite")
    let (data, response) = try await performAccountData(for: accountId, request: request)
    if let http = response as? HTTPURLResponse {
      await persistResponseCookies(http, accountId: accountId, staged: false)
    }
    let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
    return ["status": statusCode, "body": String(data: data, encoding: .utf8) ?? "{}"]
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
    await cookieMutationGate.withLock {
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
    }
  }
  func spaceStoreKey(_ accountId: String) -> String {
    "hermes.muse.space-store.\(accountId)"
  }

  func evictSpaceStore(for accountId: String, clearCookies: Bool = false) async {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { return }
    let spaceStoreId = UserDefaults.standard.string(forKey: spaceStoreKey(cleanId))
    await MainActor.run {
      if let spaceStoreId, !spaceStoreId.isEmpty {
        MuseSpaceWebPool.shared.evict(storeId: spaceStoreId)
      }
    }
    if clearCookies, let spaceStoreId, UUID(uuidString: spaceStoreId) != nil {
      await clearCurrentCookies(storeId: spaceStoreId)
    }
  }

  func supersededSessionKey(_ accountId: String) -> String {
    "hermes.muse.superseded-sess.\(accountId)"
  }

  static func sessionCookie(in cookies: [HTTPCookie]) -> HTTPCookie? {
    let now = Date()
    return HermesKeychainVault.deduplicatedCookies(cookies).first { cookie in
      cookie.name == "hatch_sess"
        && !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        && (cookie.expiresDate.map { $0 > now } ?? true)
    }
  }

  func setCookieReplacingDomainDuplicates(_ cookie: HTTPCookie, storeId: String, existingCookies: [HTTPCookie]? = nil) async {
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

  func recordCommittedSessionCookies(accountId: String, rawCookieJson: String) {
    let oldSess = loadCookieData(accountId, staged: false)
      .flatMap { HermesKeychainVault.decodeCookies(from: $0) }
      .flatMap { Self.sessionCookie(in: $0)?.value }
    let newSess = HermesKeychainVault.decodeCookies(from: rawCookieJson)
      .flatMap { Self.sessionCookie(in: $0)?.value }
    if oldSess != newSess || (newSess?.isEmpty == false) {
      HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(accountId), oldValue: oldSess, currentValue: newSess)
    }
  }

  func clearSupersededSessions(for accountId: String) {
    HermesKeychainVault.clearSupersededTokens(defaultsKey: supersededSessionKey(accountId))
  }

  func syncSpaceStoreCookiesToPrimaryLocked(accountId: String) async {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty,
          let spaceStoreId = UserDefaults.standard.string(forKey: spaceStoreKey(cleanId)),
          UUID(uuidString: spaceStoreId) != nil else { return }
    let spaceCookies = await cookies(storeId: spaceStoreId)
    guard let spaceSess = Self.sessionCookie(in: spaceCookies),
          !HermesKeychainVault.isSupersededToken(defaultsKey: supersededSessionKey(cleanId), value: spaceSess.value) else {
      return
    }
    let kcCookies = loadCookieData(cleanId, staged: false).flatMap { HermesKeychainVault.decodeCookies(from: $0) } ?? []
    let primaryStoreId = UserDefaults.standard.string(forKey: accountStoreKey(cleanId))
    let currentSess = Self.sessionCookie(in: kcCookies)
    if let currentSess, currentSess.value == spaceSess.value {
      return
    }
    let currentExp = currentSess?.expiresDate?.timeIntervalSince1970 ?? 0
    let spaceExp = spaceSess.expiresDate?.timeIntervalSince1970 ?? 0
    guard spaceExp >= currentExp else { return }
    let merged = HermesKeychainVault.deduplicatedCookies(kcCookies + [spaceSess])
    if let currentSess {
      HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(cleanId), oldValue: currentSess.value, currentValue: spaceSess.value)
    }
    try? save(cleanId, merged, staged: false)
    if let primaryStoreId, UUID(uuidString: primaryStoreId) != nil {
      await setCookieReplacingDomainDuplicates(spaceSess, storeId: primaryStoreId)
      invalidateCookieCache(storeId: primaryStoreId, accountId: cleanId)
    } else {
      invalidateCookieCache(accountId: cleanId)
    }
  }

  func syncSpaceStoreCookiesToPrimary(accountId: String) async {
    await cookieMutationGate.withLock {
      await self.syncSpaceStoreCookiesToPrimaryLocked(accountId: accountId)
    }
  }

  func prepareSpaceAccountStore(accountId: String) async throws -> String {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw self.error("Missing Muse account id", 400) }
    let volatileVmCookies: Set<String> = ["hatch_gw", "hatch_vml"]
    return await self.cookieMutationGate.withLock {
      await self.syncSpaceStoreCookiesToPrimaryLocked(accountId: cleanId)
      let primaryStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(cleanId))
      let storedSpace = UserDefaults.standard.string(forKey: self.spaceStoreKey(cleanId))
      let spaceStoreId: String
      if let storedSpace, UUID(uuidString: storedSpace) != nil, storedSpace != primaryStoreId {
        spaceStoreId = storedSpace
      } else {
        spaceStoreId = UUID().uuidString.lowercased()
        UserDefaults.standard.set(spaceStoreId, forKey: self.spaceStoreKey(cleanId))
      }

      var primaryCookies: [HTTPCookie] = []
      if let primaryStoreId, UUID(uuidString: primaryStoreId) != nil {
        primaryCookies = await self.cookies(storeId: primaryStoreId)
      }
      let kcCookies = self.loadCookieData(cleanId).flatMap { HermesKeychainVault.decodeCookies(from: $0) } ?? []
      let primarySess = Self.sessionCookie(in: primaryCookies)
      let kcSess = Self.sessionCookie(in: kcCookies)
      var sourceCookies: [HTTPCookie]
      if let kcSess {
        let primaryIsStale: Bool
        if let primarySess {
          let primarySuperseded = HermesKeychainVault.isSupersededToken(defaultsKey: self.supersededSessionKey(cleanId), value: primarySess.value)
          let primaryExp = primarySess.expiresDate?.timeIntervalSince1970 ?? 0
          let kcExp = kcSess.expiresDate?.timeIntervalSince1970 ?? 0
          primaryIsStale = primarySuperseded || (primarySess.value != kcSess.value && kcExp > primaryExp)
        } else {
          primaryIsStale = true
        }
        sourceCookies = primaryIsStale ? kcCookies : primaryCookies
      } else {
        sourceCookies = Self.hasValidSessionCookie(primaryCookies) ? primaryCookies : kcCookies
      }
      sourceCookies = HermesKeychainVault.deduplicatedCookies(sourceCookies)

      let filteredSource = sourceCookies.filter { !volatileVmCookies.contains($0.name.lowercased()) }
      let spaceExisting = await self.cookies(storeId: spaceStoreId)
      let existingSess = Self.sessionCookie(in: spaceExisting)?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      let sourceSess = Self.sessionCookie(in: filteredSource)?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      let spaceHasVolatile = spaceExisting.contains { volatileVmCookies.contains($0.name.lowercased()) }

      if !sourceSess.isEmpty && (existingSess.isEmpty || existingSess != sourceSess || spaceHasVolatile) {
        await self.clearCurrentCookies(storeId: spaceStoreId)
        for cookie in filteredSource {
          await self.setCookie(cookie, storeId: spaceStoreId)
        }
        await MainActor.run { MuseSpaceWebPool.shared.evict(storeId: spaceStoreId) }
      }
      return spaceStoreId
    }
  }

  func recoverAfterSpaceExit(accountId: String) async {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    if !cleanId.isEmpty {
      await syncSpaceStoreCookiesToPrimary(accountId: cleanId)
    }
    await MainActor.run {
      MuseSpaceWebPool.shared.evictAll()
    }
    guard !cleanId.isEmpty else { return }
    let hasWarm = await gatewayPool.hasWarmGateway(for: cleanId)
    guard hasWarm else { return }
    let gw = await gatewayPool.gateway(for: cleanId)
    let healthy = await gw.probeHealth(timeoutSeconds: 4)
    if !healthy {
      await recoverAccountConnectionState(for: cleanId)
      await gw.disconnect(reason: "space-exit-recover")
    }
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
    applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: cookieHeader, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", contentType: nil, refererPath: "/")
    request.setValue("navigate", forHTTPHeaderField: "Sec-Fetch-Mode")
    request.setValue("document", forHTTPHeaderField: "Sec-Fetch-Dest")
    request.setValue("none", forHTTPHeaderField: "Sec-Fetch-Site")
    guard let (data, response) = try? await performAccountData(for: accountId, request: request),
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
    if clean.hasPrefix("/v1/credentials")
      || clean.hasPrefix("/api_key_auth/")
      || clean.hasPrefix("/v1/api-key-auth/")
      || clean.hasPrefix("/api/api_key_auth/")
      || clean.hasPrefix("/username_password_auth/")
      || clean.hasPrefix("/v1/username-password-auth/")
      || clean.hasPrefix("/api/username_password_auth/")
      || clean.hasPrefix("/oauth/callback")
      || clean.hasPrefix("/v1/oauth/")
      || clean.hasPrefix("/api/hatch/oauth/")
      || clean.hasPrefix("/api/hatch/ac_oauth")
      || clean.hasPrefix("/api/foa_auth/callback")
      || clean.hasPrefix("/v1/foa-auth/")
      || clean.hasPrefix("/v1/custom-connectors")
      || clean.hasPrefix("/custom_connectors")
      || clean.hasPrefix("/v1/credentials")
      || clean == "/credentials"
      || clean.hasPrefix("/credentials/") {
      return "authd"
    }
    if clean.hasPrefix("/approvals")
      || clean.hasPrefix("/api/approvals")
      || clean == "/permissions"
      || clean.hasPrefix("/permissions/")
      || clean == "/api/permissions"
      || clean.hasPrefix("/api/permissions/") {
      return "sentinel"
    }
    if clean.hasPrefix("/v1/ssh/") || clean.hasPrefix("/ssh/") {
      return "ssh_access"
    }
    if clean.hasPrefix("/luks/") || clean.hasPrefix("/rv-migration/") {
      return "vault"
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
    var explicitUnavailableMessage = ""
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
          explicitUnavailableMessage = msg.isEmpty ? "Muse VM workspace is explicitly unavailable." : msg
          throw error(explicitUnavailableMessage, 503)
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

    func authOrWafError(status: Int, body: String) -> NSError? {
      if Self.isProxyOrWafBlock(status: status, body: body) {
        return NSError(
          domain: "HermesMuse",
          code: 503,
          userInfo: [
            NSLocalizedDescriptionKey: "当前代理节点或网络被拦截（HTTP 403），已保留登录 Cookie，请切换节点后重试。",
            "museWafBlocked": true,
          ]
        )
      }
      if Self.isExplicitAuthRejection(status: status, body: body) {
        return error("Muse 登录已过期（HTTP \(status)），请重新登录账号。", 401)
      }
      return nil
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
          let rawTokenBody = res["body"] as? String ?? ""
          if lastStatus == 401 && rawTokenBody.lowercased().contains("hatch_vm_auth_no_match") {
            return (lastRes, lastStatus, used)
          }
          if let err = authOrWafError(status: lastStatus, body: rawTokenBody) { throw err }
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
        if ns.code == 401 || ns.code == 403 || (ns.userInfo["museWafBlocked"] as? Bool) == true { throw error }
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
          if let err = authOrWafError(status: statusCode, body: rawBody) { throw err }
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
        if ns.code == 401 || ns.code == 403 || (ns.userInfo["museWafBlocked"] as? Bool) == true || !explicitUnavailableMessage.isEmpty || (ns.domain == "HermesMuse" && ns.code == 503 && ns.localizedDescription.contains("explicitly")) { throw error }
        if ns.domain == "HermesMuse", !ns.localizedDescription.isEmpty, leaseError == nil {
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
          let authBody = authRes["body"] as? String ?? "{}"
          if authStatus == 401 || authStatus == 403 {
            if let err = authOrWafError(status: authStatus, body: authBody) { throw err }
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
              if let err = authOrWafError(status: statusCode, body: rawBody) { throw err }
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
            if ns.code == 401 || ns.code == 403 || (ns.userInfo["museWafBlocked"] as? Bool) == true { throw error }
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
        let freshBody = freshSess["body"] as? String ?? "{}"
        if freshCode == 401 || freshCode == 403 {
          if let err = authOrWafError(status: freshCode, body: freshBody) { throw err }
        }
        if freshCode >= 200 && freshCode < 300 {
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

  func enforceWarmPool(protecting accountId: String? = nil) async {
    var protectedIds = Set<String>()
    if let clean = accountId?.trimmingCharacters(in: .whitespacesAndNewlines), !clean.isEmpty {
      protectedIds.insert(clean)
    }
    if let voiceAccountId = await MainActor.run { MuseOfficialVoiceEngine.shared.currentAccountId() }, !voiceAccountId.isEmpty {
      protectedIds.insert(voiceAccountId)
    }
    let evicted = await gatewayPool.evictExcessIdleGateways(protecting: protectedIds)
    for evictedId in evicted {
      await subscriptionRegistry.removeAll(forAccount: evictedId)
    }
  }

  static func isExplicitAuthRejection(status: Int, body: String) -> Bool {
    let lower = body.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if status == 401 {
      return !lower.contains("hatch_vm_auth_no_match")
    }
    if status == 403 {
      if let data = body.data(using: .utf8),
         let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        if (obj["authenticated"] as? Bool) == false { return true }
        let code = String(describing: obj["code"] ?? obj["error"] ?? obj["reason"] ?? "").lowercased()
        if code.contains("unauthenticated")
          || code.contains("invalid_session")
          || code.contains("session_expired")
          || code.contains("token_expired")
          || code.contains("auth_required") {
          return true
        }
      }
      return false
    }
    if status >= 200 && status < 300,
       let data = body.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      if (obj["authenticated"] as? Bool) == false || (obj["ok"] as? Bool) == false {
        return true
      }
    }
    return false
  }

  static func isProxyOrWafBlock(status: Int, body: String) -> Bool {
    return status == 403 && !isExplicitAuthRejection(status: status, body: body)
  }

  func diagnoseAccount(accountId: String) async -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else {
      return [
        "ok": false,
        "overallStatus": "auth_expired",
        "cookieStatus": "missing",
        "vmStatus": "unknown",
        "gatewayOk": false,
        "isWarm": false,
        "errorMessage": "Missing Muse account id",
      ]
    }
    guard let savedCookie = await accountCookieHeader(accountId: cleanId, host: "muse.ai", path: "/"), !savedCookie.isEmpty else {
      return [
        "ok": false,
        "overallStatus": "auth_expired",
        "cookieStatus": "missing",
        "vmStatus": "unknown",
        "gatewayOk": false,
        "isWarm": false,
        "errorMessage": "未找到已保存的 Muse 登录 Cookie",
      ]
    }

    let authStart = Date()
    var authHttpStatus = 0
    var authLatencyMs = 0
    var cookieStatus = "valid"
    do {
      let authRes = try await http(accountId: cleanId, path: "/api/auth/check", method: "POST", body: "{}", timeoutInterval: 10)
      authLatencyMs = max(1, Int(Date().timeIntervalSince(authStart) * 1000))
      authHttpStatus = authRes["status"] as? Int ?? 0
      let authBody = authRes["body"] as? String ?? "{}"
      if Self.isProxyOrWafBlock(status: authHttpStatus, body: authBody) {
        return [
          "ok": false,
          "overallStatus": "network_error",
          "cookieStatus": "blocked",
          "authHttpStatus": authHttpStatus,
          "authLatencyMs": authLatencyMs,
          "vmStatus": "unknown",
          "gatewayOk": false,
          "isWarm": false,
          "errorMessage": "当前代理节点被拦截或受限（HTTP 403），已保留登录 Cookie，请切换节点后重试。",
        ]
      }
      if Self.isExplicitAuthRejection(status: authHttpStatus, body: authBody) {
        cookieStatus = "expired"
        return [
          "ok": false,
          "overallStatus": "auth_expired",
          "cookieStatus": cookieStatus,
          "authHttpStatus": authHttpStatus,
          "authLatencyMs": authLatencyMs,
          "vmStatus": "unknown",
          "gatewayOk": false,
          "isWarm": false,
          "errorMessage": "Muse Cookie 已失效（HTTP \(authHttpStatus)），请重新登录或导入新 Cookie。",
        ]
      }
      if authHttpStatus < 200 || authHttpStatus >= 300 {
        cookieStatus = "error"
      }
    } catch {
      authLatencyMs = max(1, Int(Date().timeIntervalSince(authStart) * 1000))
      return [
        "ok": false,
        "overallStatus": "network_error",
        "cookieStatus": "network_error",
        "authLatencyMs": authLatencyMs,
        "vmStatus": "unknown",
        "gatewayOk": false,
        "isWarm": false,
        "errorMessage": error.localizedDescription,
      ]
    }

    var vmStatus = "unknown"
    var discoveredVmId = cachedGatewayTicket(for: cleanId)?.vmId ?? cachedKnownVm(for: cleanId)?.vmId ?? ""
    let sessionStart = Date()
    var sessionLatencyMs = 0
    if let sessRes = try? await http(accountId: cleanId, path: "/api/session?vm_state=live", method: "GET", body: nil, timeoutInterval: 10) {
      sessionLatencyMs = max(1, Int(Date().timeIntervalSince(sessionStart) * 1000))
      let sessCode = sessRes["status"] as? Int ?? 0
      if sessCode >= 200 && sessCode < 300,
         let sessRoot = try? json(sessRes["body"] as? String ?? "{}") {
        let dicts = [
          sessRoot["vmSession"] as? [String: Any],
          sessRoot["vm_session"] as? [String: Any],
          sessRoot["session"] as? [String: Any],
          sessRoot["vm"] as? [String: Any],
          (sessRoot["data"] as? [String: Any])?["vmSession"] as? [String: Any],
          (sessRoot["data"] as? [String: Any])?["vm_session"] as? [String: Any],
          sessRoot["data"] as? [String: Any],
          sessRoot,
        ].compactMap { $0 }
        for dict in dicts {
          let rawStatus = (dict["status"] as? String ?? dict["state"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
          if vmStatus == "unknown", !rawStatus.isEmpty {
            vmStatus = rawStatus
          }
          let parsedVmId = (dict["vmId"] as? String ?? dict["vm_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
          if !parsedVmId.isEmpty, discoveredVmId.isEmpty {
            discoveredVmId = parsedVmId
          }
        }
      }
    }

    let gwStart = Date()
    var gatewayOk = false
    var gatewayLatencyMs = 0
    var gatewayError = ""
    do {
      var pingRes = try await gateway(accountId: cleanId, path: "/api/ping", method: "POST", body: "{\"presence\":\"visible\"}", requestId: nil, timeoutSeconds: 10)
      var pingStatus = pingRes["status"] as? Int ?? 0
      if pingStatus == 404 || pingStatus == 405 || pingStatus == 501 {
        pingRes = try await gateway(accountId: cleanId, path: "/connection/ping", method: "POST", body: "{}", requestId: nil, timeoutSeconds: 10)
        pingStatus = pingRes["status"] as? Int ?? 0
      }
      gatewayLatencyMs = max(1, Int(Date().timeIntervalSince(gwStart) * 1000))
      gatewayOk = pingStatus >= 200 && pingStatus < 300
      if !gatewayOk {
        gatewayError = "HTTP \(pingStatus)"
      }
    } catch {
      gatewayLatencyMs = max(1, Int(Date().timeIntervalSince(gwStart) * 1000))
      gatewayError = error.localizedDescription
    }

    let warmIds = await gatewayPool.warmAccountIds()
    let isWarm = warmIds.contains(cleanId)
    let overallStatus: String
    if gatewayOk {
      overallStatus = "healthy"
    } else if vmStatus == "waking" || vmStatus == "none" || vmStatus == "unavailable" || vmStatus == "sleeping" {
      overallStatus = "vm_sleeping"
    } else {
      overallStatus = "degraded"
    }
    var out: [String: Any] = [
      "ok": gatewayOk,
      "overallStatus": overallStatus,
      "cookieStatus": cookieStatus,
      "authHttpStatus": authHttpStatus,
      "authLatencyMs": authLatencyMs,
      "sessionLatencyMs": sessionLatencyMs,
      "vmStatus": vmStatus,
      "gatewayOk": gatewayOk,
      "gatewayLatencyMs": gatewayLatencyMs,
      "isWarm": isWarm,
    ]
    if !discoveredVmId.isEmpty { out["vmId"] = discoveredVmId }
    if !gatewayError.isEmpty { out["errorMessage"] = gatewayError }
    return out
  }

  func recoverAccountSession(accountId: String) async -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else {
      return [
        "ok": false,
        "requiresReauth": true,
        "reason": "missing_account",
        "message": "缺少 Muse 账号信息，请重新授权登录。",
      ]
    }
    await recoverAccountConnectionState(for: cleanId)
    await gatewayPool.reset(accountId: cleanId)
    var webIdentityRejected = false
    await cookieMutationGate.withLock {
      if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(cleanId)),
         UUID(uuidString: storeId) != nil {
        invalidateCookieCache(storeId: storeId, accountId: cleanId)
        let storeCookies = await cookies(storeId: storeId)
        if Self.hasValidSessionCookie(storeCookies) {
          let identity = await verifyAccountIdentity(accountId: cleanId, storeId: storeId)
          if identity == .matching {
            try? self.save(cleanId, storeCookies, staged: false)
            invalidateCookieCache(storeId: storeId, accountId: cleanId)
          } else if identity == .rejected {
            webIdentityRejected = true
          }
        }
      } else {
        invalidateCookieCache(accountId: cleanId)
      }
    }
    if webIdentityRejected {
      return [
        "ok": false,
        "requiresReauth": true,
        "reason": "auth_expired",
        "message": "Muse 登录态已失效，正在打开重新授权登录页。",
      ]
    }

    do {
      let authRes = try await http(accountId: cleanId, path: "/api/auth/check", method: "POST", body: "{}", timeoutInterval: 10)
      let authStatus = authRes["status"] as? Int ?? 0
      let authBody = authRes["body"] as? String ?? "{}"
      if Self.isProxyOrWafBlock(status: authStatus, body: authBody) {
        return [
          "ok": false,
          "requiresReauth": false,
          "reason": "waf_blocked",
          "message": "当前代理节点被拦截或受限（HTTP 403），已保留登录 Cookie，请切换节点后重试。",
        ]
      }
      if Self.isExplicitAuthRejection(status: authStatus, body: authBody) {
        return [
          "ok": false,
          "requiresReauth": true,
          "reason": "auth_expired",
          "message": "Muse 登录凭证已失效（HTTP \(authStatus)），正在打开重新授权登录页。",
        ]
      }
      if authStatus < 200 || authStatus >= 300 {
        return [
          "ok": false,
          "requiresReauth": false,
          "reason": "network_error",
          "message": "Muse 暂时无法验证登录状态（HTTP \(authStatus)），请稍后重试。",
        ]
      }
    } catch {
      let ns = error as NSError
      if ns.code == 401 {
        return [
          "ok": false,
          "requiresReauth": true,
          "reason": "auth_expired",
          "message": error.localizedDescription,
        ]
      }
      return [
        "ok": false,
        "requiresReauth": false,
        "reason": ns.code == 403 ? "waf_blocked" : "network_error",
        "message": error.localizedDescription,
      ]
    }

    do {
      _ = try await resolveTicket(accountId: cleanId, forceRefresh: true)
      var pingRes = try await gateway(accountId: cleanId, path: "/api/ping", method: "POST", body: "{\"presence\":\"visible\"}", requestId: nil, timeoutSeconds: 10)
      var pingStatus = pingRes["status"] as? Int ?? 0
      if pingStatus == 404 || pingStatus == 405 || pingStatus == 501 {
        pingRes = try await gateway(accountId: cleanId, path: "/connection/ping", method: "POST", body: "{}", requestId: nil, timeoutSeconds: 10)
        pingStatus = pingRes["status"] as? Int ?? 0
      }
      if pingStatus >= 200 && pingStatus < 300 {
        return [
          "ok": true,
          "recovered": true,
          "reason": "healthy",
          "overallStatus": "healthy",
          "message": "已在后台重新同步 Muse 凭证并恢复工作区连接。",
        ]
      }
      return [
        "ok": false,
        "requiresReauth": pingStatus == 401,
        "reason": pingStatus == 401 ? "auth_expired" : (pingStatus == 403 ? "vm_unavailable" : "gateway_error"),
        "message": "Muse 网关握手失败（HTTP \(pingStatus)）",
      ]
    } catch {
      let ns = error as NSError
      let msg = error.localizedDescription
      if (ns.userInfo["museWafBlocked"] as? Bool) == true {
        return [
          "ok": false,
          "requiresReauth": false,
          "reason": "waf_blocked",
          "message": msg,
        ]
      }
      let lower = msg.lowercased()
      let isAccessOrAuth = ns.code == 401 || ns.code == 403 || ns.code == 412
        || lower.contains("don't have access")
        || lower.contains("access is currently limited")
        || lower.contains("explicit_unavailable")
        || lower.contains("cvm_")
      return [
        "ok": false,
        "requiresReauth": (ns.code == 401 || isAccessOrAuth),
        "reason": ns.code == 401 ? "auth_expired" : (isAccessOrAuth ? "vm_unavailable" : "vm_error"),
        "message": msg,
      ]
    }
  }

  func exportCookiesForAccount(_ accountId: String) async throws -> [[String: Any]] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    var collected: [HTTPCookie] = []
    if let storeId = UserDefaults.standard.string(forKey: accountStoreKey(cleanId)), UUID(uuidString: storeId) != nil {
      collected = await cookies(storeId: storeId)
    }
    if !Self.hasValidSessionCookie(collected),
       let stored = loadCookieData(cleanId),
       let decoded = HermesKeychainVault.decodeCookies(from: stored) {
      collected = decoded
    }
    let filtered = collected.filter { cookie in
      let cleanDomain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      return (cleanDomain == "muse.ai" || cleanDomain.hasSuffix(".muse.ai"))
        && !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    guard !filtered.isEmpty else {
      throw error("未找到可导出的 Muse 会话 Cookie，请先登录账号。", 404)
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
    await enforceWarmPool(protecting: accountId)
    let gw = await gatewayPool.gateway(for: accountId)
    let profile = clientProfile(for: accountId)
    try await gw.subscribe(
      id: subscriptionId,
      socketUrl: gatewaySocketUrl,
      userAgent: profile.userAgent,
      acceptLanguage: profile.acceptLanguage,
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
    await enforceWarmPool(protecting: accountId)
    let gw = await gatewayPool.gateway(for: accountId)
    let profile = clientProfile(for: accountId)
    let result = try await gw.streamRequest(
      socketUrl: gatewaySocketUrl,
      userAgent: profile.userAgent,
      acceptLanguage: profile.acceptLanguage,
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
    let profile = clientProfile(for: accountId)
    let task = Task<Void, Never> { [weak self] in
      guard let self else { return }
      while !Task.isCancelled {
        do {
          try await gw.subscribe(
            id: identitySubId,
            socketUrl: gatewaySocketUrl,
            userAgent: profile.userAgent,
            acceptLanguage: profile.acceptLanguage,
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
    async let identityRawTask = gatewayRaw(accountId: cleanId, path: "/identity", method: "GET", body: nil, timeoutSeconds: 20, maxBodyBytes: 2 * 1024 * 1024)
    async let manifestRawTask = gatewayRaw(accountId: cleanId, path: "/avatar/assets", method: "GET", body: nil, timeoutSeconds: 20, maxBodyBytes: 2 * 1024 * 1024)
    let identityRaw = try? await identityRawTask
    let manifestRaw = try? await manifestRawTask
    let manifest: ParsedAvatarManifest?
    if let manifestRaw, manifestRaw.status >= 200, manifestRaw.status < 300 {
      manifest = Self.parseAvatarAssetsManifest(manifestRaw.data)
    } else {
      manifest = nil
    }
    let obj: [String: Any]?
    if let identityRaw, identityRaw.status >= 200, identityRaw.status < 300 {
      obj = try? JSONSerialization.jsonObject(with: identityRaw.data) as? [String: Any]
    } else {
      obj = nil
    }
    let overrideStem = (UserDefaults.standard.string(forKey: accountAvatarOverrideKey(cleanId)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let cloudResponded = (obj != nil || manifest != nil)
    if !cloudResponded {
      if let cached = loadCachedAvatarSnapshot(accountId: cleanId) {
        return cached
      }
      if overrideStem.isEmpty {
        return ["accountId": cleanId, "hasCustomAvatar": false, "resolved": false]
      }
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
      let manifestHasMedia = manifest != nil && (manifest?.lightImagePath != nil || manifest?.lightIdlePath != nil || manifest?.darkImagePath != nil || manifest?.darkIdlePath != nil)
      let useManifest = manifestHasMedia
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
    let expectedCustomMedia = (imagePath != nil || videoPath != nil || darkImagePath != nil || darkVideoPath != nil || workingVideoPath != nil || darkWorkingVideoPath != nil)
    let resolvedHasCustom = (out["hasCustomAvatar"] as? Bool) == true
    if resolvedHasCustom {
      if cloudResponded {
        saveAvatarSnapshot(accountId: cleanId, payload: out)
      } else {
        out["resolved"] = false
        out["fromCache"] = true
      }
      return out
    }
    if expectedCustomMedia {
      if let cached = loadCachedAvatarSnapshot(accountId: cleanId) {
        return cached
      }
      out["resolved"] = false
      return out
    }
    if cloudResponded && overrideStem.isEmpty {
      removeAvatarSnapshot(accountId: cleanId)
      return out
    }
    out["resolved"] = false
    return loadCachedAvatarSnapshot(accountId: cleanId) ?? out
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
    let manifest: ParsedAvatarManifest?
    if let manifestRaw, manifestRaw.status >= 200, manifestRaw.status < 300 {
      manifest = Self.parseAvatarAssetsManifest(manifestRaw.data)
    } else {
      manifest = nil
    }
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

  private static let avatarSnapshotFilename = "resolved-avatar.json"

  static func avatarCacheDirectory() -> URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
      .appendingPathComponent("hermes-muse-avatars", isDirectory: true)
  }

  static func legacyAvatarCacheDirectory() -> URL? {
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
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { return }
    let accountHash = SHA256.hash(data: Data(cleanId.utf8)).map { String(format: "%02x", $0) }.joined()
    if let accountDir = accountAvatarCacheDirectory(accountId: cleanId) {
      try? FileManager.default.removeItem(at: accountDir)
    }
    if let legacyRoot = legacyAvatarCacheDirectory() {
      try? FileManager.default.removeItem(at: legacyRoot.appendingPathComponent(accountHash, isDirectory: true))
    }
    if let chatMediaDir = accountChatMediaCacheDirectory(accountId: cleanId) {
      try? FileManager.default.removeItem(at: chatMediaDir)
    }
  }

  static func chatMediaCacheDirectory() -> URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("hermes-muse-chat-media", isDirectory: true)
  }

  static func accountChatMediaCacheDirectory(accountId: String) -> URL? {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, let root = chatMediaCacheDirectory() else { return nil }
    let accountHash = SHA256.hash(data: Data(cleanId.utf8)).map { String(format: "%02x", $0) }.joined()
    return root.appendingPathComponent(accountHash, isDirectory: true)
  }

  private static func relativeAvatarFilename(from uriString: Any?) -> String? {
    guard let raw = (uriString as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
          !raw.isEmpty,
          let url = URL(string: raw) else { return nil }
    let name = url.lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !name.contains(".."), !name.contains("/") else { return nil }
    return name
  }

  func saveAvatarSnapshot(accountId: String, payload: [String: Any]) {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, let dir = Self.accountAvatarCacheDirectory(accountId: cleanId) else { return }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var snapshot: [String: Any] = [
      "accountId": cleanId,
      "hasCustomAvatar": true,
      "updatedAt": (payload["updatedAt"] as? Int) ?? Int(Date().timeIntervalSince1970 * 1000),
    ]
    for strKey in ["name", "emoji", "accentColor", "activeAvatarId", "selectedAvatarStem"] {
      if let val = payload[strKey] as? String, !val.isEmpty {
        snapshot[strKey] = val
      }
    }
    let mediaPairs: [(uriKey: String, fileKey: String)] = [
      ("imageUri", "imageFile"),
      ("videoUri", "videoFile"),
      ("darkImageUri", "darkImageFile"),
      ("darkVideoUri", "darkVideoFile"),
      ("workingVideoUri", "workingVideoFile"),
      ("darkWorkingVideoUri", "darkWorkingVideoFile"),
    ]
    var hasFile = false
    for pair in mediaPairs {
      if let filename = Self.relativeAvatarFilename(from: payload[pair.uriKey]) {
        snapshot[pair.fileKey] = filename
        hasFile = true
      }
    }
    guard hasFile, let jsonData = try? JSONSerialization.data(withJSONObject: snapshot) else { return }
    let snapshotUrl = dir.appendingPathComponent(Self.avatarSnapshotFilename)
    try? jsonData.write(to: snapshotUrl, options: .atomic)
  }

  func removeAvatarSnapshot(accountId: String) {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, let dir = Self.accountAvatarCacheDirectory(accountId: cleanId) else { return }
    let snapshotUrl = dir.appendingPathComponent(Self.avatarSnapshotFilename)
    try? FileManager.default.removeItem(at: snapshotUrl)
  }

  func loadCachedAvatarSnapshot(accountId: String) -> [String: Any]? {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, let dir = Self.accountAvatarCacheDirectory(accountId: cleanId) else { return nil }
    let snapshotUrl = dir.appendingPathComponent(Self.avatarSnapshotFilename)
    guard let data = try? Data(contentsOf: snapshotUrl),
          let raw = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    let savedStem = (raw["selectedAvatarStem"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let currentOverride = (UserDefaults.standard.string(forKey: accountAvatarOverrideKey(cleanId)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if savedStem != currentOverride {
      return nil
    }
    var out: [String: Any] = [
      "accountId": cleanId,
      "hasCustomAvatar": true,
      "resolved": false,
      "fromCache": true,
      "updatedAt": (raw["updatedAt"] as? Int) ?? Int(Date().timeIntervalSince1970 * 1000),
    ]
    for strKey in ["name", "emoji", "accentColor", "activeAvatarId", "selectedAvatarStem"] {
      if let val = raw[strKey] as? String, !val.isEmpty {
        out[strKey] = val
      }
    }
    let mediaPairs: [(fileKey: String, uriKey: String)] = [
      ("imageFile", "imageUri"),
      ("videoFile", "videoUri"),
      ("darkImageFile", "darkImageUri"),
      ("darkVideoFile", "darkVideoUri"),
      ("workingVideoFile", "workingVideoUri"),
      ("darkWorkingVideoFile", "darkWorkingVideoUri"),
    ]
    var hasMedia = false
    for pair in mediaPairs {
      guard let filename = (raw[pair.fileKey] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            !filename.isEmpty,
            !filename.contains(".."),
            !filename.contains("/") else { continue }
      let fileUrl = dir.appendingPathComponent(filename)
      let fileSize = (try? fileUrl.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
      if FileManager.default.fileExists(atPath: fileUrl.path), fileSize > 0 {
        out[pair.uriKey] = fileUrl.absoluteString
        hasMedia = true
      }
    }
    return hasMedia ? out : nil
  }

  static func mediaCacheBytes() -> Int {
    var total = URLCache.shared.currentDiskUsage
    for dir in [avatarCacheDirectory(), legacyAvatarCacheDirectory(), chatMediaCacheDirectory()].compactMap({ $0 }) {
      if let enumerator = FileManager.default.enumerator(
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
    }
    return total
  }

  static func clearMediaCache() -> Int {
    let before = mediaCacheBytes()
    URLCache.shared.removeAllCachedResponses()
    for dir in [avatarCacheDirectory(), legacyAvatarCacheDirectory(), chatMediaCacheDirectory()].compactMap({ $0 }) {
      if let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: .skipsHiddenFiles) {
        for url in files {
          try? FileManager.default.removeItem(at: url)
        }
      }
    }
    let after = mediaCacheBytes()
    return max(0, before - after)
  }

  static func normalizeMuseChatMediaSource(_ raw: String) -> (gatewayPath: String?, remoteUrl: URL?, ext: String) {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !trimmed.contains("..") else { return (nil, nil, "") }

    func encodeRelativePath(_ rel: String) -> String {
      rel.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        .split(separator: "/")
        .compactMap { seg in String(seg).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) }
        .joined(separator: "/")
    }

    var working = trimmed
    if working.lowercased().hasPrefix("sandbox://") {
      working = String(working.dropFirst("sandbox://".count))
      if !working.hasPrefix("/") { working = "/\(working)" }
    }

    if working.hasPrefix("/api/session/fileserver-read"),
       let comps = URLComponents(string: "https://muse.ai\(working)"),
       let qPath = comps.queryItems?.first(where: { $0.name == "path" })?.value,
       !qPath.isEmpty {
      working = qPath.hasPrefix("/") ? qPath : "/\(qPath)"
    }

    if working.hasPrefix("https://") || working.hasPrefix("http://"),
       let url = URL(string: working),
       let host = url.host?.lowercased() {
      if (host == "muse.ai" || host.hasSuffix(".muse.ai") || host.hasSuffix(".metaaivm.com")) {
        if url.path.hasPrefix("/api/session/fileserver-read"),
           let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let qPath = comps.queryItems?.first(where: { $0.name == "path" })?.value,
           !qPath.isEmpty {
          let encoded = encodeRelativePath(qPath)
          let ext = ((qPath as NSString).pathExtension).lowercased()
          return encoded.isEmpty ? (nil, nil, "") : ("/fs/raw/\(encoded)", nil, ext)
        }
        if url.path.hasPrefix("/fs/raw/") || url.path.hasPrefix("/media/raw/") || url.path.hasPrefix("/api/") || url.path.hasPrefix("/artifacts/") {
          let fullPath = url.query.map { "\(url.path)?\($0)" } ?? url.path
          let ext = ((url.path as NSString).pathExtension).lowercased()
          return (fullPath, nil, ext)
        }
      }
      let ext = ((url.path as NSString).pathExtension).lowercased()
      return (nil, url, ext)
    }

    if working.hasPrefix("/fs/raw/") || working.hasPrefix("/media/raw/") {
      let cleanPath = (URLComponents(string: "https://muse.ai\(working)")?.path ?? working)
      let ext = ((cleanPath as NSString).pathExtension).lowercased()
      return (working, nil, ext)
    }

    if working.hasPrefix("/api/") || working.hasPrefix("/artifacts/") {
      let cleanPath = (URLComponents(string: "https://muse.ai\(working)")?.path ?? working)
      let ext = ((cleanPath as NSString).pathExtension).lowercased()
      return (working, nil, ext)
    }

    let cleanRelative = working.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard !cleanRelative.isEmpty else { return (nil, nil, "") }
    let encoded = encodeRelativePath(cleanRelative)
    guard !encoded.isEmpty else { return (nil, nil, "") }
    let ext = ((cleanRelative as NSString).pathExtension).lowercased()
    return ("/fs/raw/\(encoded)", nil, ext)
  }

  static func mimeTypeForExtension(_ ext: String, kindHint: String?) -> String {
    switch ext.lowercased() {
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "webp": return "image/webp"
    case "gif": return "image/gif"
    case "svg": return "image/svg+xml"
    case "heic": return "image/heic"
    case "heif": return "image/heif"
    case "mp3": return "audio/mpeg"
    case "m4a": return "audio/mp4"
    case "wav": return "audio/wav"
    case "ogg": return "audio/ogg"
    case "flac": return "audio/flac"
    case "aac": return "audio/aac"
    case "opus": return "audio/opus"
    case "mp4": return "video/mp4"
    case "m4v": return "video/x-m4v"
    case "mov": return "video/quicktime"
    case "webm": return "video/webm"
    case "mkv": return "video/x-matroska"
    case "pdf": return "application/pdf"
    case "ppt": return "application/vnd.ms-powerpoint"
    case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    case "doc": return "application/msword"
    case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    case "xls": return "application/vnd.ms-excel"
    case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    case "txt", "log", "yaml", "yml", "mdx": return "text/plain"
    case "md", "markdown": return "text/markdown"
    case "csv": return "text/csv"
    case "tsv": return "text/tab-separated-values"
    case "rtf": return "application/rtf"
    case "json", "jsonl": return "application/json"
    case "html", "htm": return "text/html"
    case "xml": return "application/xml"
    default:
      let lowerHint = (kindHint ?? "").lowercased()
      if lowerHint == "video" { return "video/mp4" }
      if lowerHint == "audio" { return "audio/mpeg" }
      if lowerHint == "document" || lowerHint == "file" || lowerHint == "artifact" { return "application/octet-stream" }
      return "image/png"
    }
  }

  private static func isVideoMedia(mime: String, ext: String, kindHint: String) -> Bool {
    if kindHint == "video" || mime.lowercased().hasPrefix("video/") { return true }
    return ["mp4", "m4v", "mov", "webm", "mkv"].contains(ext.lowercased())
  }

  private static func extractVideoMetadataAndPoster(videoUrl: URL, posterUrl: URL) async -> (posterUri: String?, durationSec: Double?, width: Int?, height: Int?) {
    let asset = AVURLAsset(url: videoUrl)
    var durationSec: Double?
    if let durationTime = try? await asset.load(.duration) {
      let secs = CMTimeGetSeconds(durationTime)
      if secs.isFinite && secs > 0 {
        durationSec = secs
      }
    }
    var width: Int?
    var height: Int?
    if let tracks = try? await asset.loadTracks(withMediaType: .video), let track = tracks.first {
      if let natural = try? await track.load(.naturalSize),
         let transform = try? await track.load(.preferredTransform) {
        let transformed = natural.applying(transform)
        if transformed.width.isFinite && transformed.height.isFinite {
          let w = Int(abs(transformed.width).rounded())
          let h = Int(abs(transformed.height).rounded())
          if w > 0 && h > 0 {
            width = w
            height = h
          }
        }
      }
    }

    var posterUri: String?
    if FileManager.default.fileExists(atPath: posterUrl.path),
       let attrs = try? posterUrl.resourceValues(forKeys: [.fileSizeKey]),
       (attrs.fileSize ?? 0) > 0 {
      posterUri = posterUrl.absoluteString
    } else {
      let generated: URL? = await Task.detached(priority: .userInitiated) { () -> URL? in
        let localAsset = AVURLAsset(url: videoUrl)
        let generator = AVAssetImageGenerator(asset: localAsset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 720, height: 720)
        let targetTime = CMTime(seconds: 0.1, preferredTimescale: 600)
        guard let cgImage = (try? generator.copyCGImage(at: targetTime, actualTime: nil))
          ?? (try? generator.copyCGImage(at: .zero, actualTime: nil)) else {
          return nil
        }
        guard let jpegData = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.82) else {
          return nil
        }
        try? jpegData.write(to: posterUrl, options: .atomic)
        return FileManager.default.fileExists(atPath: posterUrl.path) ? posterUrl : nil
      }.value
      posterUri = generated?.absoluteString
    }
    return (posterUri, durationSec, width, height)
  }

  @MainActor
  func presentVideoPlayer(fileUri: String) -> Bool {
    let clean = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return false }
    let targetUrl: URL?
    if let parsed = URL(string: clean), parsed.scheme != nil {
      targetUrl = parsed
    } else if clean.hasPrefix("/") {
      targetUrl = URL(fileURLWithPath: clean)
    } else {
      targetUrl = nil
    }
    guard let url = targetUrl else { return false }
    if url.isFileURL && !FileManager.default.fileExists(atPath: url.path) {
      return false
    }
    guard let presenter = HermesWebKitUtils.topViewController(),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed,
          !presenter.isBeingPresented,
          presenter.viewIfLoaded?.window != nil else {
      return false
    }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .moviePlayback, options: [])
    try? session.setActive(true)
    let player = AVPlayer(url: url)
    let controller = AVPlayerViewController()
    controller.player = player
    controller.entersFullScreenWhenPlaybackBegins = false
    controller.exitsFullScreenWhenPlaybackEnds = true
    controller.modalPresentationStyle = .fullScreen
    presenter.present(controller, animated: true) {
      player.play()
    }
    return true
  }

  @MainActor
  func presentFilePreview(fileUri: String, title: String? = nil) -> Bool {
    let clean = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return false }
    let targetUrl: URL?
    if let parsed = URL(string: clean), parsed.scheme != nil {
      targetUrl = parsed
    } else if clean.hasPrefix("/") {
      targetUrl = URL(fileURLWithPath: clean)
    } else {
      targetUrl = nil
    }
    guard let url = targetUrl else { return false }
    if url.isFileURL && !FileManager.default.fileExists(atPath: url.path) {
      return false
    }
    guard url.isFileURL, QLPreviewController.canPreview(url as NSURL) else {
      return false
    }
    return MuseQuickLookCoordinator.shared.present(url: url, title: title)
  }

  func cacheChatDocument(accountId: String, fileName: String, dataBase64: String? = nil, text: String? = nil) throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard let dir = Self.accountChatMediaCacheDirectory(accountId: cleanId) else {
      throw error("Chat media cache directory unavailable", 500)
    }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let rawName = fileName.trimmingCharacters(in: .whitespacesAndNewlines)
    let ext = ((rawName as NSString).pathExtension).lowercased()
    let safeExt = ext.isEmpty ? "txt" : ext
    let digest = SHA256.hash(data: Data("\(cleanId)::doc::\(rawName)".utf8)).map { String(format: "%02x", $0) }.joined()
    let dest = dir.appendingPathComponent("doc-\(digest.prefix(24)).\(safeExt)")
    let bytes: Data
    if let b64 = dataBase64, !b64.isEmpty, let decoded = Data(base64Encoded: b64) {
      bytes = decoded
    } else if let txt = text {
      bytes = Data(txt.utf8)
    } else {
      throw error("Missing document content to cache", 400)
    }
    try bytes.write(to: dest, options: .atomic)
    return [
      "localUri": dest.absoluteString,
      "mimeType": Self.mimeTypeForExtension(safeExt, kindHint: "document"),
      "sizeBytes": bytes.count,
    ]
  }

  func fetchChatMedia(
    accountId: String,
    rawPathOrUrl: String,
    kindHint: String? = nil,
    fileNameHint: String? = nil,
    mimeTypeHint: String? = nil
  ) async throws -> [String: Any] {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty else { throw error("Missing Muse account id", 400) }
    let resolved = Self.normalizeMuseChatMediaSource(rawPathOrUrl)
    guard resolved.gatewayPath != nil || resolved.remoteUrl != nil else {
      throw error("Invalid Muse chat media source", 400)
    }
    guard let dir = Self.accountChatMediaCacheDirectory(accountId: cleanId) else {
      throw error("Chat media cache directory unavailable", 500)
    }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

    let normalizedKind = (kindHint ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let isDocRequest = normalizedKind == "document" || normalizedKind == "file" || normalizedKind == "artifact"
    let hintedFileExt = ((fileNameHint ?? "").trimmingCharacters(in: .whitespacesAndNewlines) as NSString)
      .pathExtension
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased()
    let hintedMimeExt = Self.extensionForMimeType(mimeTypeHint)
    let fallbackExt = normalizedKind == "video"
      ? "mp4"
      : (normalizedKind == "audio" ? "mp3" : (isDocRequest ? (hintedMimeExt.isEmpty ? "bin" : hintedMimeExt) : "png"))
    let initialExt = !resolved.ext.isEmpty
      ? resolved.ext
      : (!hintedFileExt.isEmpty ? hintedFileExt : fallbackExt)
    let cacheKey = SHA256.hash(data: Data("\(cleanId)::\(rawPathOrUrl)".utf8)).map { String(format: "%02x", $0) }.joined()
    let knownDocExts = ["pptx", "ppt", "pdf", "docx", "doc", "xlsx", "xls", "md", "csv", "txt", "html", "json", "rtf", "odp", "ods", "odt", "key"]
    let cachedUrl: URL? = {
      if initialExt != "bin" {
        let candidate = dir.appendingPathComponent("\(cacheKey).\(initialExt)")
        if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
      }
      if isDocRequest {
        for candExt in knownDocExts {
          let candidate = dir.appendingPathComponent("\(cacheKey).\(candExt)")
          if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
        }
      }
      return nil
    }()
    let posterDest = dir.appendingPathComponent("\(cacheKey).poster.jpg")
    if let dest = cachedUrl,
       let attrs = try? dest.resourceValues(forKeys: [.fileSizeKey]),
       let size = attrs.fileSize,
       size > 0 {
      let cachedExt = dest.pathExtension.lowercased()
      let resolvedCachedMime = Self.mimeTypeForExtension(cachedExt, kindHint: normalizedKind)
      var out: [String: Any] = [
        "localUri": dest.absoluteString,
        "mimeType": resolvedCachedMime,
        "sizeBytes": size,
        "cached": true,
      ]
      if Self.isVideoMedia(mime: resolvedCachedMime, ext: cachedExt, kindHint: normalizedKind) {
        let meta = await Self.extractVideoMetadataAndPoster(videoUrl: dest, posterUrl: posterDest)
        if let posterUri = meta.posterUri { out["posterUri"] = posterUri }
        if let durationSec = meta.durationSec { out["durationSec"] = durationSec }
        if let width = meta.width { out["width"] = width }
        if let height = meta.height { out["height"] = height }
      }
      return out
    }

    let isVideoRequest = Self.isVideoMedia(mime: "", ext: initialExt, kindHint: normalizedKind)
    let maxBytes = isVideoRequest ? 60 * 1024 * 1024 : (isDocRequest ? 40 * 1024 * 1024 : 15 * 1024 * 1024)
    let timeoutSec: TimeInterval = isVideoRequest ? 45 : (isDocRequest ? 35 : 25)
    var downloaded: Data?
    var responseMime = ""

    if let gatewayPath = resolved.gatewayPath {
      var candidates: [String] = [gatewayPath]
      if gatewayPath.hasPrefix("/fs/raw/") {
        let rel = String(gatewayPath.dropFirst("/fs/raw/".count))
        if !rel.hasPrefix("workspace/") {
          candidates.append("/fs/raw/workspace/\(rel)")
          if !rel.hasPrefix("artifacts/") {
            candidates.append("/fs/raw/workspace/artifacts/\(rel)")
          }
          candidates.append("/api/artifacts/\(rel)")
        } else {
          let stripped = String(rel.dropFirst("workspace/".count))
          if !stripped.isEmpty {
            candidates.append("/fs/raw/\(stripped)")
            if !stripped.hasPrefix("artifacts/") {
              candidates.append("/fs/raw/workspace/artifacts/\(stripped)")
            }
          }
        }
        candidates.append("/media/raw/\(rel)")
      }
      var res = try await gatewayRaw(accountId: cleanId, path: candidates[0], method: "GET", body: nil, timeoutSeconds: UInt64(timeoutSec), maxBodyBytes: maxBytes)
      for altPath in candidates.dropFirst() {
        if res.status >= 200 && res.status < 300 && !res.data.isEmpty { break }
        if res.status == 401 || res.status == 403 { break }
        if let altRes = try? await gatewayRaw(accountId: cleanId, path: altPath, method: "GET", body: nil, timeoutSeconds: UInt64(timeoutSec), maxBodyBytes: maxBytes),
           altRes.status >= 200 && altRes.status < 300 && !altRes.data.isEmpty {
          res = altRes
          break
        }
      }
      guard res.status >= 200 && res.status < 300, !res.data.isEmpty, res.data.count <= maxBytes else {
        throw error("Muse chat media fetch failed (HTTP \(res.status))", res.status > 0 ? res.status : 502)
      }
      downloaded = res.data
    } else if let remoteUrl = resolved.remoteUrl {
      var request = URLRequest(url: remoteUrl)
      request.httpMethod = "GET"
      request.timeoutInterval = timeoutSec
      let profile = clientProfile(for: cleanId)
      if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
      request.setValue(profile.userAgent, forHTTPHeaderField: "User-Agent")
      request.setValue(profile.acceptLanguage, forHTTPHeaderField: "Accept-Language")
      let acceptHeader = isVideoRequest ? "video/*,*/*" : (normalizedKind == "audio" ? "audio/*,*/*" : (isDocRequest ? "*/*" : "image/*,*/*"))
      request.setValue(acceptHeader, forHTTPHeaderField: "Accept")
      if let host = remoteUrl.host?.lowercased(),
         (host == "muse.ai" || host.hasSuffix(".muse.ai") || host.hasSuffix(".metaaiusercontent.com") || host.hasSuffix(".metaaivm.com")),
         let cookieHeader = await accountCookieHeader(accountId: cleanId, host: host, path: remoteUrl.path.isEmpty ? "/" : remoteUrl.path),
         !cookieHeader.isEmpty {
        request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
      }
      let (data, response) = try await performAccountData(for: cleanId, request: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      responseMime = ((response as? HTTPURLResponse)?.mimeType ?? "").lowercased()
      guard status >= 200 && status < 300, !data.isEmpty, data.count <= maxBytes else {
        throw error("Muse remote media fetch failed (HTTP \(status))", status > 0 ? status : 502)
      }
      downloaded = data
    }

    guard let bytes = downloaded, !bytes.isEmpty else {
      throw error("Muse chat media response was empty", 502)
    }
    let finalExt: String = {
      if initialExt != "bin" { return initialExt }
      if let sniffed = Self.sniffDocumentExtension(bytes, mimeHint: responseMime.isEmpty ? mimeTypeHint : responseMime), !sniffed.isEmpty {
        return sniffed
      }
      return initialExt
    }()
    let dest = dir.appendingPathComponent("\(cacheKey).\(finalExt)")
    if responseMime.contains("text/html") && finalExt != "html" && finalExt != "htm" {
      throw error("Muse chat media returned HTML instead of binary media", 502)
    }
    if normalizedKind == "image" && (finalExt == "png" || finalExt == "jpg" || finalExt == "jpeg" || finalExt == "webp" || finalExt == "gif") {
      guard Self.isValidAvatarMedia(bytes, ext: finalExt) else {
        throw error("Downloaded Muse chat image data is invalid", 502)
      }
    }

    try bytes.write(to: dest, options: .atomic)
    let resolvedMime = !responseMime.isEmpty && !responseMime.contains("octet-stream")
      ? responseMime
      : Self.mimeTypeForExtension(finalExt, kindHint: normalizedKind)
    var out: [String: Any] = [
      "localUri": dest.absoluteString,
      "mimeType": resolvedMime,
      "sizeBytes": bytes.count,
      "cached": false,
    ]
    if Self.isVideoMedia(mime: resolvedMime, ext: finalExt, kindHint: normalizedKind) {
      let meta = await Self.extractVideoMetadataAndPoster(videoUrl: dest, posterUrl: posterDest)
      if let posterUri = meta.posterUri { out["posterUri"] = posterUri }
      if let durationSec = meta.durationSec { out["durationSec"] = durationSec }
      if let width = meta.width { out["width"] = width }
      if let height = meta.height { out["height"] = height }
    }
    return out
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

  private func recoverAccountConnectionState(for accountId: String) async {
    clearGatewayTicket(for: accountId)
    clearKnownVm(for: accountId)
    resetAccountSessions(for: accountId)
    await deleteStaleVmCookies(accountId: accountId)
  }

  func gatewayRaw(accountId: String, path: String, method: String, body: String?, timeoutSeconds: UInt64 = 20, maxBodyBytes: Int = 4 * 1024 * 1024, service: String? = nil) async throws -> (status: Int, data: Data) {
    guard !accountId.isEmpty else { throw error("Missing Muse account id", 400) }
    guard path.hasPrefix("/") && !path.hasPrefix("//") else { throw error("Invalid Muse gateway path", 400) }
    guard let gatewaySocketUrl = URL(string: "wss://hatch.metaaivm.com/v1/noise") else { throw error("Muse gateway URL is invalid", 500) }
    let serviceType = Self.serviceTypeCode(service ?? Self.defaultServiceForPath(path))
    await enforceWarmPool(protecting: accountId)
    let gw = await gatewayPool.gateway(for: accountId)
    let profile = clientProfile(for: accountId)
    var lastError: Error?
    for attempt in 0..<2 {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      do {
        let result = try await gw.unaryRequestRaw(
          socketUrl: gatewaySocketUrl,
          userAgent: profile.userAgent,
          acceptLanguage: profile.acceptLanguage,
          path: path,
          method: method,
          body: body ?? "{}",
          timeoutSeconds: timeoutSeconds,
          maxBodyBytes: maxBodyBytes,
          serviceType: serviceType,
          forceRefresh: attempt > 0,
          fetchTicket: { [weak self] force in
            guard let self else { throw MuseError(message: "Muse module released") }
            return try await self.resolveTicket(accountId: accountId, forceRefresh: force, onStage: { stage in
              await gw.updateConnectStage(stage)
            })
          }
        )
        let isNonAuthForbiddenPath = path.hasPrefix("/fs/") || path.hasPrefix("/api/fs/") || path.hasPrefix("/spaces/") || path.hasPrefix("/peer-spaces/")
        if attempt == 0 && (result.status == 401 || (result.status == 403 && !isNonAuthForbiddenPath)) {
          await recoverAccountConnectionState(for: accountId)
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
    await enforceWarmPool(protecting: accountId)
    let gw = await gatewayPool.gateway(for: accountId)
    let profile = clientProfile(for: accountId)
    var lastError: Error?
    for attempt in 0..<2 {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      do {
        let result = try await gw.unaryRequest(
          socketUrl: gatewaySocketUrl,
          userAgent: profile.userAgent,
          acceptLanguage: profile.acceptLanguage,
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
        let isNonAuthForbiddenPath = path.hasPrefix("/fs/") || path.hasPrefix("/api/fs/") || path.hasPrefix("/spaces/") || path.hasPrefix("/peer-spaces/")
        if attempt == 0 && (result.status == 401 || (result.status == 403 && !isNonAuthForbiddenPath)) {
          await recoverAccountConnectionState(for: accountId)
          await gw.disconnect(reason: "unauthorized")
          continue
        }
        return ["status": result.status, "body": result.body]
      } catch {
        lastError = error
        let nsError = error as NSError
        // Do not retry explicit auth failures, CVM owner verification failures, or outer caller cancellation.
        if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !Self.isGatewayHandshakeRejection(error)) { throw error }
        // Never tear down a healthy active subscription socket on a single unary stream timeout —
        // EXCEPT when a lightweight health probe (/api/ping) itself times out (strong half-open zombie signal).
        let isStreamTimeout = error.localizedDescription.contains("response timed out")
        let isPingProbe = path == "/api/ping" || path == "/connection/ping"
        let knownVmId = cachedGatewayTicket(for: accountId)?.vmId ?? cachedKnownVm(for: accountId)?.vmId
        let socketAlive = await gw.isSocketAlive()
        let hasOtherWork = await gw.hasInFlightActivity()
        let inboundAge = await gw.secondsSinceLastInbound()
        if isStreamTimeout && socketAlive && !isPingProbe && hasOtherWork && inboundAge < 10 {
          throw error
        }
        if !socketAlive || isPingProbe || (isStreamTimeout && !hasOtherWork) {
          await recoverAccountConnectionState(for: accountId)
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
    if let prefix = String(data: data.prefix(256), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
      if prefix.hasPrefix("<svg") || (prefix.hasPrefix("<?xml") && prefix.contains("<svg")) {
        return "image/svg+xml"
      }
      if prefix.hasPrefix("<!doctype html") || prefix.hasPrefix("<html") || prefix.hasPrefix("<head") || prefix.hasPrefix("<body") {
        return "text/html; charset=utf-8"
      }
    }
    return "application/octet-stream"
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
    let streamCandidates: [(path: String, method: String)] = [
      ("/api/browser-task/\(encodedTask)/websockify?mode=attach", "POST"),
      ("/api/browser-task/\(encodedTask)/websockify?mode=attach", "GET"),
      ("/browser-task/\(encodedTask)/websockify?mode=attach", "GET"),
    ]
    let gw = await gatewayPool.gateway(for: cleanId)
    let profile = clientProfile(for: cleanId)

    var lastError: Error?
    for attempt in 0..<streamCandidates.count {
      if Task.isCancelled { throw MuseError(message: "Muse 请求已取消。") }
      let candidate = streamCandidates[attempt]
      do {
        let streamId = try await gw.openBidirectionalStream(
          socketUrl: gatewaySocketUrl,
          userAgent: profile.userAgent,
          acceptLanguage: profile.acceptLanguage,
          path: candidate.path,
          method: candidate.method,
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
        if attempt + 1 < streamCandidates.count {
          if attempt == 0 {
            await wakeVm(accountId: cleanId, vmId: knownVmId, retryCount: 1)
          }
          try? await Task.sleep(nanoseconds: 500_000_000)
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
    applyMuseRequestHeaders(&request, accountId: accountId, cookieHeader: cookieHeader)
    request.httpBody = Data("{}".utf8)
    guard let (data, response) = try? await performAccountData(for: accountId, request: request), let http = response as? HTTPURLResponse else { return .inconclusive }
    let bodyText = String(decoding: data, as: UTF8.self)
    if Self.isExplicitAuthRejection(status: http.statusCode, body: bodyText) { return .rejected }
    if http.statusCode == 401 || http.statusCode == 403 { return .inconclusive }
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
      let kcCookies = loadCookieData(accountId, staged: false).flatMap { HermesKeychainVault.decodeCookies(from: $0) }
      let webSess = Self.sessionCookie(in: values)
      let kcSess = kcCookies.flatMap { Self.sessionCookie(in: $0) }
      if let kcCookies, let kcSess {
        let webIsStale: Bool
        if let webSess {
          let webSuperseded = HermesKeychainVault.isSupersededToken(defaultsKey: supersededSessionKey(accountId), value: webSess.value)
          let kcExp = kcSess.expiresDate?.timeIntervalSince1970 ?? 0
          let webExp = webSess.expiresDate?.timeIntervalSince1970 ?? 0
          webIsStale = webSuperseded || (webSess.value != kcSess.value && kcExp > webExp)
        } else {
          webIsStale = true
        }
        if webIsStale {
          let dedupedKc = HermesKeychainVault.deduplicatedCookies(kcCookies)
          ticketLock.lock()
          cookieCache[storeId] = (cookies: dedupedKc, fetchedAt: Date())
          ticketLock.unlock()
          Task { [weak self] in
            await self?.setCookieReplacingDomainDuplicates(kcSess, storeId: storeId)
          }
          if let kcHeader = Self.cookieHeader(dedupedKc, host: host, path: path) {
            return kcHeader
          }
        } else if let webSess, webSess.value != kcSess.value {
          HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(accountId), oldValue: kcSess.value, currentValue: webSess.value)
        }
      }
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
    guard response.statusCode >= 200 && response.statusCode < 400 else { return }
    guard let url = response.url else { return }
    var fields: [String: String] = [:]
    for (key, value) in response.allHeaderFields {
      fields[String(describing: key)] = String(describing: value)
    }
    let now = Date()
    let updates = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url).filter { cookie in
      if cookie.name.lowercased() == "hatch_sess" {
        let val = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
        if val.isEmpty { return false }
        if cookie.expiresDate.map({ $0 <= now }) == true { return false }
      }
      return true
    }
    guard !updates.isEmpty else { return }
    await cookieMutationGate.withLock {
      guard let storedBefore = loadCookieData(accountId, staged: staged) else { return }
      if !staged, let storeId = UserDefaults.standard.string(forKey: accountStoreKey(accountId)) {
        let existing = await cookies(storeId: storeId)
        for cookie in updates {
          if cookie.expiresDate.map({ $0 <= now }) == true {
            await deleteCookie(cookie, storeId: storeId)
          } else {
            let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
            let targetPath = cookie.path.isEmpty ? "/" : cookie.path
            for old in existing {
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
        }
      }
      var rows: [[String: Any]] = []
      if let data = storedBefore.data(using: .utf8), let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
        rows = saved
      }
      let previousSess = rows
        .first { ($0["name"] as? String) == "hatch_sess" }
        .flatMap { ($0["value"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
      var nextSess: String?
      for cookie in updates {
        let normDomain = HermesKeychainVault.normalizedCookieDomain(cookie.domain)
        let targetPath = cookie.path.isEmpty ? "/" : cookie.path
        rows.removeAll {
          ($0["name"] as? String) == cookie.name
            && HermesKeychainVault.normalizedCookieDomain($0["domain"] as? String ?? "") == normDomain
            && ($0["path"] as? String ?? "/") == targetPath
        }
        if cookie.expiresDate.map({ $0 > now }) ?? true {
          var row: [String: Any] = ["name": cookie.name, "value": cookie.value, "domain": cookie.domain, "path": cookie.path, "secure": cookie.isSecure, "httpOnly": cookie.isHTTPOnly]
          if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
          rows.append(row)
          if cookie.name == "hatch_sess" {
            let trimmed = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { nextSess = trimmed }
          }
        }
      }
      if !staged, let newSess = nextSess, newSess != previousSess {
        HermesKeychainVault.recordSupersededToken(defaultsKey: supersededSessionKey(accountId), oldValue: previousSess, currentValue: newSess)
      }
      if let data = try? JSONSerialization.data(withJSONObject: rows) {
        try? save(accountId, data: data, staged: staged)
      }
      invalidateCookieCache(storeId: UserDefaults.standard.string(forKey: accountStoreKey(accountId)), accountId: accountId)
    }
  }
  func cookies(storeId: String? = nil) async -> [HTTPCookie] {
    guard let selectedStoreId = storeId ?? getActiveLoginStoreId() else { return [] }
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
    guard let selectedStoreId = storeId ?? getActiveLoginStoreId() else { return }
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
    guard let selectedStoreId = storeId ?? getActiveLoginStoreId() else { return }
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

  static func extensionForMimeType(_ rawMime: String?) -> String {
    let mime = (rawMime ?? "").split(separator: ";").first.map { String($0).trimmingCharacters(in: .whitespacesAndNewlines).lowercased() } ?? ""
    guard !mime.isEmpty else { return "" }
    if mime.contains("presentationml") || mime == "application/vnd.openxmlformats-officedocument.presentationml.presentation" { return "pptx" }
    if mime == "application/vnd.ms-powerpoint" || mime.contains("powerpoint") { return "ppt" }
    if mime == "application/vnd.oasis.opendocument.presentation" { return "odp" }
    if mime == "application/pdf" { return "pdf" }
    if mime.contains("wordprocessingml") { return "docx" }
    if mime == "application/msword" { return "doc" }
    if mime.contains("spreadsheetml") { return "xlsx" }
    if mime == "application/vnd.ms-excel" { return "xls" }
    if mime == "text/markdown" || mime == "text/x-markdown" { return "md" }
    if mime == "text/csv" { return "csv" }
    if mime == "text/html" { return "html" }
    if mime == "application/json" { return "json" }
    if mime == "text/plain" { return "txt" }
    return ""
  }

  static func sniffDocumentExtension(_ data: Data, mimeHint: String?) -> String? {
    let bytes = [UInt8](data.prefix(8))
    if bytes.count >= 5 && bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D {
      return "pdf"
    }
    if bytes.count >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4B && bytes[2] == 0x03 && bytes[3] == 0x04 {
      let sample = String(data: data.prefix(min(data.count, 8192)), encoding: .isoLatin1) ?? ""
      if sample.contains("ppt/") { return "pptx" }
      if sample.contains("word/") { return "docx" }
      if sample.contains("xl/") { return "xlsx" }
    }
    let fromMime = Self.extensionForMimeType(mimeHint)
    return fromMime.isEmpty ? nil : fromMime
  }

  func fetchChatMediaThumbnail(accountId: String, rawPathOrUrl: String) async -> String? {
    let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmed = rawPathOrUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanId.isEmpty, !trimmed.isEmpty,
          let dir = Self.chatMediaCacheDirectory() else { return nil }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let cacheKey = SHA256.hash(data: Data("\(cleanId)::thumb::\(trimmed)".utf8)).map { String(format: "%02x", $0) }.joined()
    let thumbUrl = dir.appendingPathComponent("\(cacheKey).thumb.png")
    if FileManager.default.fileExists(atPath: thumbUrl.path),
       let attrs = try? thumbUrl.resourceValues(forKeys: [.fileSizeKey]),
       (attrs.fileSize ?? 0) > 64 {
      return thumbUrl.absoluteString
    }
    let resolved = Self.normalizeMuseChatMediaSource(trimmed)
    guard let gatewayPath = resolved.gatewayPath, gatewayPath.hasPrefix("/fs/raw/") else {
      return nil
    }
    let thumbPath = "/fs/thumbnail/" + String(gatewayPath.dropFirst("/fs/raw/".count)) + "?p=sm"
    guard let res = try? await gatewayRaw(accountId: cleanId, path: thumbPath, method: "GET", body: nil, timeoutSeconds: 12, maxBodyBytes: 2 * 1024 * 1024),
          res.status == 200,
          !res.data.isEmpty,
          Self.isValidImagePayload(res.data) else {
      return nil
    }
    do {
      try res.data.write(to: thumbUrl, options: Data.WritingOptions.atomic)
      return thumbUrl.absoluteString
    } catch {
      return nil
    }
  }

  private static func isValidImagePayload(_ data: Data) -> Bool {
    guard data.count >= 12 else { return false }
    let head = [UInt8](data.prefix(12))
    let isPng = head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47
    let isJpg = head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF
    let isWebp = head[0] == 0x52 && head[1] == 0x49 && head[2] == 0x46 && head[3] == 0x46
      && head[8] == 0x57 && head[9] == 0x45 && head[10] == 0x42 && head[11] == 0x50
    let isGif = head[0] == 0x47 && head[1] == 0x49 && head[2] == 0x46
    return isPng || isJpg || isWebp || isGif
  }

  func extractPptxSlides(fileUri: String) -> [String: Any] {
    let trimmed = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: trimmed), url.isFileURL,
          let zipData = try? Data(contentsOf: url, options: .mappedIfSafe),
          zipData.count > 22,
          zipData.count <= 40 * 1024 * 1024 else {
      return ["slideCount": 0, "slides": []]
    }
    let entries = Self.readZipXmlEntries(from: zipData)
    var slideFiles: [(index: Int, data: Data)] = []
    var notesByName: [String: Data] = [:]
    var mediaByName: [String: Data] = [:]
    var relNotesTargetBySlideIdx: [Int: String] = [:]
    var relImageTargetsBySlideIdx: [Int: [String]] = [:]

    for (name, data) in entries {
      if name.hasPrefix("ppt/slides/slide"), name.hasSuffix(".xml"), !name.contains("_rels") {
        let numStr = name.replacingOccurrences(of: "ppt/slides/slide", with: "").replacingOccurrences(of: ".xml", with: "")
        if let num = Int(numStr) {
          slideFiles.append((num, data))
        }
      } else if name.hasPrefix("ppt/notesSlides/notesSlide"), name.hasSuffix(".xml") {
        notesByName[name] = data
      } else if name.hasPrefix("ppt/media/") {
        mediaByName[name] = data
      } else if name.hasPrefix("ppt/slides/_rels/slide"), name.hasSuffix(".xml.rels") {
        let numStr = name.replacingOccurrences(of: "ppt/slides/_rels/slide", with: "").replacingOccurrences(of: ".xml.rels", with: "")
        if let num = Int(numStr),
           let relStr = String(data: data, encoding: .utf8) {
          if let range = relStr.range(of: "notesSlides/notesSlide[0-9]+\\.xml", options: .regularExpression) {
            relNotesTargetBySlideIdx[num] = "ppt/" + String(relStr[range])
          }
          if let regex = try? NSRegularExpression(pattern: "media/[A-Za-z0-9_.-]+\\.(?:png|jpg|jpeg|webp|gif)", options: [.caseInsensitive]) {
            let fullRange = NSRange(relStr.startIndex..<relStr.endIndex, in: relStr)
            let matches = regex.matches(in: relStr, options: [], range: fullRange)
            var targets: [String] = []
            for m in matches {
              if let r = Range(m.range, in: relStr) {
                targets.append("ppt/" + String(relStr[r]))
              }
            }
            if !targets.isEmpty {
              relImageTargetsBySlideIdx[num] = targets
            }
          }
        }
      }
    }

    let slideCacheDir: URL? = {
      guard let baseDir = Self.chatMediaCacheDirectory() else { return nil }
      let digest = SHA256.hash(data: Data(trimmed.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
      let dir = baseDir.appendingPathComponent("pptx_slides", isDirectory: true).appendingPathComponent(digest, isDirectory: true)
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      return dir
    }()

    slideFiles.sort { $0.index < $1.index }
    var renderedSlides: [[String: Any]] = []
    for item in slideFiles {
      let paragraphs = Self.extractOpenXmlParagraphs(from: item.data)
      let title = paragraphs.first ?? ""
      let body = paragraphs.dropFirst().joined(separator: "\n")
      var notesText = ""
      let noteKey = relNotesTargetBySlideIdx[item.index] ?? "ppt/notesSlides/notesSlide\(item.index).xml"
      if let noteData = notesByName[noteKey] {
        let noteLines = Self.extractOpenXmlParagraphs(from: noteData).filter { $0 != String(item.index) }
        notesText = noteLines.joined(separator: "\n")
      }
      var imageUri = ""
      if let slideDir = slideCacheDir,
         let mediaCandidates = relImageTargetsBySlideIdx[item.index] {
        let bestMedia = mediaCandidates
          .compactMap { name -> (name: String, data: Data)? in
            guard let bytes = mediaByName[name], Self.isValidImagePayload(bytes) else { return nil }
            return (name, bytes)
          }
          .max { $0.data.count < $1.data.count }
        if let best = bestMedia {
          let ext = (best.name as NSString).pathExtension.lowercased()
          let safeExt = ext.isEmpty ? "png" : ext
          let outUrl = slideDir.appendingPathComponent("slide-\(item.index).\(safeExt)")
          if FileManager.default.fileExists(atPath: outUrl.path) {
            imageUri = outUrl.absoluteString
          } else if (try? best.data.write(to: outUrl, options: .atomic)) != nil {
            imageUri = outUrl.absoluteString
          }
        }
      }
      var slideDict: [String: Any] = [
        "index": item.index,
        "title": title,
        "body": body,
        "notes": notesText,
      ]
      if !imageUri.isEmpty {
        slideDict["imageUri"] = imageUri
      }
      renderedSlides.append(slideDict)
    }
    return [
      "slideCount": renderedSlides.count,
      "slides": renderedSlides,
    ]
  }

  private static func readUInt16LE(_ data: Data, at offset: Int) -> Int {
    guard offset >= 0, offset + 2 <= data.count else { return 0 }
    return Int(data[offset]) | (Int(data[offset + 1]) << 8)
  }

  private static func readUInt32LE(_ data: Data, at offset: Int) -> Int {
    guard offset >= 0, offset + 4 <= data.count else { return 0 }
    return Int(data[offset])
      | (Int(data[offset + 1]) << 8)
      | (Int(data[offset + 2]) << 16)
      | (Int(data[offset + 3]) << 24)
  }

  private static func readZipXmlEntries(from data: Data) -> [String: Data] {
    var result: [String: Data] = [:]
    let count = data.count
    let minSearch = max(0, count - 65557)
    var eocdOffset = -1
    var cursor = count - 22
    while cursor >= minSearch {
      if data[cursor] == 0x50 && data[cursor + 1] == 0x4B && data[cursor + 2] == 0x05 && data[cursor + 3] == 0x06 {
        eocdOffset = cursor
        break
      }
      cursor -= 1
    }
    guard eocdOffset >= 0 else { return result }
    let cdSize = readUInt32LE(data, at: eocdOffset + 12)
    let cdOffset = readUInt32LE(data, at: eocdOffset + 16)
    guard cdOffset >= 0, cdSize > 0, cdOffset + cdSize <= count else { return result }

    var pos = cdOffset
    let cdEnd = cdOffset + cdSize
    let maxEntries = 250
    let maxTotalExtractedBytes = 40 * 1024 * 1024
    var totalExtractedBytes = 0
    while pos + 46 <= cdEnd {
      if result.count >= maxEntries || totalExtractedBytes >= maxTotalExtractedBytes { break }
      guard data[pos] == 0x50 && data[pos + 1] == 0x4B && data[pos + 2] == 0x01 && data[pos + 3] == 0x02 else { break }
      let method = readUInt16LE(data, at: pos + 10)
      let compSize = readUInt32LE(data, at: pos + 20)
      let uncompSize = readUInt32LE(data, at: pos + 24)
      let nameLen = readUInt16LE(data, at: pos + 28)
      let extraLen = readUInt16LE(data, at: pos + 30)
      let commentLen = readUInt16LE(data, at: pos + 32)
      let localOffset = readUInt32LE(data, at: pos + 42)
      let nameStart = pos + 46
      let nextPos = nameStart + nameLen + extraLen + commentLen
      guard nameStart + nameLen <= cdEnd, nextPos > pos else { break }
      let name = String(data: data[nameStart..<(nameStart + nameLen)], encoding: .utf8) ?? ""
      pos = nextPos

      let isRelevant = (name.hasPrefix("ppt/slides/slide") && name.hasSuffix(".xml"))
        || (name.hasPrefix("ppt/notesSlides/notesSlide") && name.hasSuffix(".xml"))
        || (name.hasPrefix("ppt/slides/_rels/slide") && name.hasSuffix(".xml.rels"))
        || (name.hasPrefix("ppt/media/") && (name.lowercased().hasSuffix(".png") || name.lowercased().hasSuffix(".jpg") || name.lowercased().hasSuffix(".jpeg") || name.lowercased().hasSuffix(".webp") || name.lowercased().hasSuffix(".gif")))
      guard isRelevant, localOffset >= 0, localOffset + 30 <= count,
            data[localOffset] == 0x50 && data[localOffset + 1] == 0x4B && data[localOffset + 2] == 0x03 && data[localOffset + 3] == 0x04 else {
        continue
      }
      let localNameLen = readUInt16LE(data, at: localOffset + 26)
      let localExtraLen = readUInt16LE(data, at: localOffset + 28)
      let payloadStart = localOffset + 30 + localNameLen + localExtraLen
      guard compSize >= 0, compSize <= 12 * 1024 * 1024, payloadStart + compSize <= count else { continue }
      let payload = Data(data[payloadStart..<(payloadStart + compSize)])
      if method == 0 {
        guard totalExtractedBytes + payload.count <= maxTotalExtractedBytes else { break }
        totalExtractedBytes += payload.count
        result[name] = payload
      } else if method == 8, let inflated = inflateDeflate(payload, expectedSize: uncompSize) {
        guard totalExtractedBytes + inflated.count <= maxTotalExtractedBytes else { break }
        totalExtractedBytes += inflated.count
        result[name] = inflated
      }
    }
    return result
  }

  private static func inflateDeflate(_ compressed: Data, expectedSize: Int) -> Data? {
    guard !compressed.isEmpty else { return Data() }
    let maxCap = 8 * 1024 * 1024
    var cap = min(maxCap, max(expectedSize > 0 ? expectedSize + 512 : 16384, compressed.count * 6))
    for _ in 0..<3 {
      var dst = Data(count: cap)
      let written = compressed.withUnsafeBytes { srcRaw -> Int in
        guard let src = srcRaw.bindMemory(to: UInt8.self).baseAddress else { return 0 }
        return dst.withUnsafeMutableBytes { dstRaw -> Int in
          guard let out = dstRaw.bindMemory(to: UInt8.self).baseAddress else { return 0 }
          return compression_decode_buffer(out, cap, src, compressed.count, nil, COMPRESSION_ZLIB)
        }
      }
      if written > 0 && written < cap {
        dst.count = written
        return dst
      }
      if written == 0 { return nil }
      if cap >= maxCap {
        dst.count = written
        return dst
      }
      cap = min(maxCap, cap * 2)
    }
    return nil
  }

  private static func extractOpenXmlParagraphs(from xmlData: Data) -> [String] {
    final class SlideXmlDelegate: NSObject, XMLParserDelegate {
      var paragraphs: [String] = []
      var currentParagraph = ""
      var inTextRun = false

      func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let local = elementName.split(separator: ":").last.map(String.init) ?? elementName
        if local == "p" {
          currentParagraph = ""
        } else if local == "t" {
          inTextRun = true
        } else if local == "br" && !currentParagraph.isEmpty && !currentParagraph.hasSuffix(" ") {
          currentParagraph += " "
        }
      }

      func parser(_ parser: XMLParser, foundCharacters string: String) {
        if inTextRun {
          currentParagraph += string
        }
      }

      func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let local = elementName.split(separator: ":").last.map(String.init) ?? elementName
        if local == "t" {
          inTextRun = false
        } else if local == "p" {
          let cleaned = currentParagraph.trimmingCharacters(in: .whitespacesAndNewlines)
          if !cleaned.isEmpty {
            paragraphs.append(cleaned)
          }
          currentParagraph = ""
        }
      }
    }
    let delegate = SlideXmlDelegate()
    let parser = XMLParser(data: xmlData)
    parser.delegate = delegate
    guard parser.parse() else { return [] }
    return delegate.paragraphs
  }

  /// Read base64 bytes of a locally cached Muse chat document within Caches/.
  func readCachedDocumentBase64(fileUri: String) -> String? {
    let clean = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return nil }
    let url: URL?
    if let parsed = URL(string: clean), parsed.scheme != nil {
      url = parsed
    } else if clean.hasPrefix("/") {
      url = URL(fileURLWithPath: clean)
    } else {
      url = nil
    }
    guard let fileUrl = url, fileUrl.isFileURL else { return nil }
    guard let cachesRoot = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      return nil
    }
    let resolvedRoot = cachesRoot.resolvingSymlinksInPath().path
    let resolvedTarget = fileUrl.resolvingSymlinksInPath().path
    let rootPrefix = resolvedRoot.hasSuffix("/") ? resolvedRoot : resolvedRoot + "/"
    guard resolvedTarget.hasPrefix(rootPrefix), FileManager.default.fileExists(atPath: resolvedTarget) else {
      return nil
    }
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: resolvedTarget),
          let size = attrs[.size] as? NSNumber,
          size.intValue > 0,
          size.intValue <= 10 * 1024 * 1024,
          let data = try? Data(contentsOf: URL(fileURLWithPath: resolvedTarget), options: .mappedIfSafe),
          !data.isEmpty else {
      return nil
    }
    return data.base64EncodedString()
  }
}
