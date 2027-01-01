import ExpoModulesCore
import Foundation
import HermesCore
import SafariServices
import UIKit

@MainActor
private final class MuseSafariAuthPresenter: NSObject, SFSafariViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  static var active: MuseSafariAuthPresenter?
  private var continuation: CheckedContinuation<[String: Any], Never>?

  private func finish(_ dismissed: Bool) {
    let cont = continuation; continuation = nil
    if Self.active === self { Self.active = nil }
    cont?.resume(returning: ["dismissed": dismissed])
  }

  func present(url: URL) async -> [String: Any] {
    if let previous = Self.active, previous !== self { previous.finish(false) }
    return await withCheckedContinuation { cont in
      self.continuation = cont
      guard let root = Self.topViewController(),
            root.presentedViewController == nil,
            !root.isBeingDismissed,
            !root.isBeingPresented,
            root.viewIfLoaded?.window != nil else {
        self.finish(false); return
      }
      let config = SFSafariViewController.Configuration()
      config.entersReaderIfAvailable = false
      config.barCollapsingEnabled = true
      let safari = SFSafariViewController(url: url, configuration: config)
      safari.dismissButtonStyle = .done
      safari.modalPresentationStyle = .pageSheet
      safari.delegate = self
      safari.presentationController?.delegate = self
      Self.active = self
      root.present(safari, animated: true)
    }
  }

  func safariViewControllerDidFinish(_ controller: SFSafariViewController) { finish(true) }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(true) }

  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? scenes.flatMap { $0.windows }.first
    var top = window?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}

public final class HermesMuseModule: Module {
  struct KnownMuseVm {
    let vmId: String
    let vmName: String
    let gatewayUrl: String
    let vmType: String
    let cvmDisabled: Bool
  }
  let cookieMutationGate = HermesAsyncMutex()
  let ticketLock = NSLock()
  var gatewayTickets: [String: MuseGatewayTicket] = [:]
  var knownVms: [String: KnownMuseVm] = [:]
  var activeVoiceCache: [String: (voiceId: String, fetchedAt: Date)] = [:]
  var cookieCache: [String: (cookies: [HTTPCookie], fetchedAt: Date)] = [:]
  var lastSavedCookieSignature: [String: String] = [:]
  var cachedQuotaActionId: String?
  let quotaDiscoveryGate = HermesAsyncMutex()
  var lastQuotaDiscoveryFailureAt: Date?
  var accountSessions: [String: HermesManagedSession] = [:]
  var quotaSessions: [String: HermesManagedSession] = [:]
  var clientProfileIndices: [String: Int] = [:]
  let gatewayPool = MuseGatewayPool()
  let subscriptionRegistry = MuseSubscriptionRegistry()
  var activeAccountId: String?
  var activeLoginStoreId: String?
  var foregroundObserver: NSObjectProtocol?
  private let networkWatcher = HermesNetworkPathWatcher(label: "hermes.muse.network.path")
  deinit {
    if let observer = foregroundObserver {
      NotificationCenter.default.removeObserver(observer)
      foregroundObserver = nil
    }
    networkWatcher.stop()
    ticketLock.lock()
    let drainedAccountSessions = Array(accountSessions.values)
    let drainedQuotaSessions = Array(quotaSessions.values)
    accountSessions.removeAll()
    quotaSessions.removeAll()
    ticketLock.unlock()
    for session in drainedAccountSessions {
      session.retire()
    }
    for session in drainedQuotaSessions {
      session.retire()
    }
  }
  private func startNetworkPathMonitor() {
    networkWatcher.start { [weak self] in
      guard let self else { return }
      self.resetAllAccountSessions()
      Task {
        let voiceAcc = await MainActor.run {
          MuseOfficialVoiceEngine.shared.invalidateWarmView()
          MuseOfficialVoiceEngine.shared.resetAutoTcpFallback()
          return MuseOfficialVoiceEngine.shared.currentAccountId()
        }
        var protectedIds = Set<String>()
        if let voiceAcc, !voiceAcc.isEmpty { protectedIds.insert(voiceAcc) }
        await self.gatewayPool.probeAllOnForeground(protectedIds: protectedIds)
      }
    }
  }
  private func stopNetworkPathMonitor() {
    networkWatcher.stop()
  }
  static func isIdempotentMusePath(method: String, path: String) -> Bool {
    if method.uppercased() == "GET" { return true }
    let cleanPath = URLComponents(string: path)?.path ?? path
    return cleanPath.hasPrefix("/api/session")
      || cleanPath.hasPrefix("/api/hatch/token")
      || cleanPath.hasPrefix("/api/hatch/vm/wake")
      || cleanPath.hasPrefix("/api/auth/check")
  }
  static func isTransientHttpError(_ error: Error) -> Bool {
    HermesNetworkTransport.isTransientHttpError(error)
  }
  static func makeEphemeralSession(maxConnectionsPerHost: Int? = nil) -> URLSession {
    HermesNetworkTransport.makeEphemeralSession(timeout: 30, maxConnectionsPerHost: maxConnectionsPerHost)
  }

  static func hasValidSessionCookie(_ cookies: [HTTPCookie]) -> Bool {
    let now = Date()
    return cookies.contains { cookie in
      cookie.name == "hatch_sess"
        && !cookie.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        && (cookie.expiresDate.map { $0 > now } ?? true)
    }
  }

  static func isGatewayHandshakeRejection(_ error: Error) -> Bool {
    ((error as NSError).userInfo["museHandshakeRejected"] as? Bool) == true
  }

  private func normalizedSessionKey(_ accountId: String) -> String {
    let clean = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? "_anonymous" : clean
  }

  func accountSession(for accountId: String) -> HermesManagedSession {
    let key = normalizedSessionKey(accountId)
    ticketLock.lock()
    defer { ticketLock.unlock() }
    if let existing = accountSessions[key] { return existing }
    let created = HermesManagedSession(session: Self.makeEphemeralSession())
    accountSessions[key] = created
    return created
  }

  func quotaSession(for accountId: String) -> HermesManagedSession {
    let key = normalizedSessionKey(accountId)
    ticketLock.lock()
    defer { ticketLock.unlock() }
    if let existing = quotaSessions[key] { return existing }
    let created = HermesManagedSession(session: Self.makeEphemeralSession(maxConnectionsPerHost: 4))
    quotaSessions[key] = created
    return created
  }

  func resetAccountSessions(for accountId: String) {
    let key = normalizedSessionKey(accountId)
    ticketLock.lock()
    let oldAccount = accountSessions.removeValue(forKey: key)
    let oldQuota = quotaSessions.removeValue(forKey: key)
    ticketLock.unlock()
    oldAccount?.retire()
    oldQuota?.retire()
  }

  func resetAllAccountSessions() {
    ticketLock.lock()
    let oldAccounts = Array(accountSessions.values)
    let oldQuotas = Array(quotaSessions.values)
    accountSessions.removeAll()
    quotaSessions.removeAll()
    ticketLock.unlock()
    for session in oldAccounts {
      session.retire()
    }
    for session in oldQuotas {
      session.retire()
    }
  }

  private func resolveOfficialVoiceStoreAndCookies(for cleanId: String) -> (storeId: String, cookies: [HTTPCookie]) {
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
    return (storeId, storedCookies)
  }

  func rebuildNetworkSessions() {
    ticketLock.lock()
    gatewayTickets.removeAll()
    let oldAccountSessions = Array(accountSessions.values)
    let oldQuotaSessions = Array(quotaSessions.values)
    accountSessions.removeAll()
    quotaSessions.removeAll()
    ticketLock.unlock()
    Task { await self.gatewayPool.resetAll() }
    for session in oldAccountSessions {
      session.retire()
    }
    for session in oldQuotaSessions {
      session.retire()
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HermesMuse")
    Events("onMuseGatewayEvent", "onMuseVoiceSpeech", "onMuseOfficialVoiceEvent", "onMuseAudioPlayback")

    OnCreate {
      if self.foregroundObserver == nil {
        self.foregroundObserver = NotificationCenter.default.addObserver(
          forName: UIApplication.willEnterForegroundNotification,
          object: nil,
          queue: nil
        ) { [weak self] _ in
          guard let self else { return }
          Task {
            let voiceAcc = await MainActor.run { MuseOfficialVoiceEngine.shared.currentAccountId() }
            var protectedIds = Set<String>()
            if let voiceAcc, !voiceAcc.isEmpty { protectedIds.insert(voiceAcc) }
            await self.gatewayPool.probeAllOnForeground(protectedIds: protectedIds)
          }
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
      Prop("spaceMode") { (view, value: Bool) in view.spaceMode = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    View(MuseAvatarVideoView.self) {
      ViewName("MuseAvatarView")
      Events("onVideoError")
      Prop("videoUri") { (view, value: String) in view.videoUri = value }
      Prop("posterUri") { (view, value: String) in view.posterUri = value }
      Prop("playing") { (view, value: Bool) in view.playing = value }
      Prop("cornerRadius") { (view, value: Double) in view.cornerRadius = value }
      Prop("allowDefaultVideo") { (view, value: Bool) in view.allowDefaultVideo = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    View(MuseCloudBrowserView.self) {
      ViewName("MuseCloudBrowserView")
      Events("onBrowserState")
      Prop("accountId") { (view, value: String) in view.accountId = value }
      Prop("taskId") { (view, value: String) in view.taskId = value }
      Prop("viewOnly") { (view, value: Bool) in view.viewOnly = value }
      Prop("interactionMode") { (view, value: String) in view.interactionMode = value }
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

    View(MuseLiveMapView.self) {
      ViewName("MuseLiveMapView")
      Events("onNavigationUpdate")
      Prop("latitude") { (view, value: Double) in view.latitude = value }
      Prop("longitude") { (view, value: Double) in view.longitude = value }
      Prop("destinationName") { (view, value: String) in view.destinationName = value }
      Prop("destinationQuery") { (view, value: String) in view.destinationQuery = value }
      Prop("transportMode") { (view, value: String) in view.transportMode = value }
      Prop("recenterSignal") { (view, value: Int) in view.recenterSignal = value }
      OnViewDidUpdateProps { view in view.update() }
    }

    AsyncFunction("getCachedAccountAvatar") { (accountId: String) async -> [String: Any]? in
      return self.loadCachedAvatarSnapshot(accountId: accountId)
    }

    AsyncFunction("resolveAccountAvatar") { (accountId: String, forceRefresh: Bool?) async throws -> [String: Any] in
      return try await self.resolveAccountAvatar(accountId: accountId, forceRefresh: forceRefresh ?? false)
    }

    AsyncFunction("listAccountAvatars") { (accountId: String) async throws -> [String: Any] in
      return try await self.listAccountAvatars(accountId: accountId)
    }

    AsyncFunction("setAccountAvatarOverride") { (accountId: String, stem: String) async throws -> [String: Any] in
      return try await self.setAccountAvatarOverride(accountId: accountId, stem: stem)
    }

    AsyncFunction("prepareAccountStore") { (accountId: String) async throws -> String in
      return try await self.prepareSpaceAccountStore(accountId: accountId)
    }

    AsyncFunction("recoverAfterSpaceExit") { (accountId: String) async -> Void in
      await self.recoverAfterSpaceExit(accountId: accountId)
    }

    AsyncFunction("openLocalSpaceSession") { (accountId: String, slug: String?, hostMuse: String?, spaceId: String?, dark: Bool?) async -> [String: Any] in
      return await MuseSpaceLocalServer.shared.openSession(
        accountId: accountId, slug: slug ?? "", hostMuse: hostMuse ?? "", spaceId: spaceId ?? "", dark: dark ?? false,
        fetcher: { [weak self] acc, path, method, body in
          guard let self else { throw MuseError(message: "Muse module released") }
          return try await self.gatewayRaw(accountId: acc, path: path, method: method, body: body, timeoutSeconds: 20, maxBodyBytes: 15 * 1024 * 1024, service: "daemon")
        }
      )
    }

    AsyncFunction("closeLocalSpaceSession") { (token: String) -> Void in
      MuseSpaceLocalServer.shared.closeSession(token: token)
    }

    AsyncFunction("selectLoginSession") { (storeId: String, accountId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      try await self.cookieMutationGate.withLock {
        self.setActiveLoginState(accountId: accountId.isEmpty ? nil : accountId, storeId: storeId)
        if !accountId.isEmpty, let saved = self.loadCookieData(accountId), UserDefaults.standard.string(forKey: self.accountStoreKey(accountId)) != storeId {
          let existing = await self.cookies(storeId: storeId)
          let identity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
          if existing.isEmpty || identity == .rejected {
            await self.restore(saved, storeId: storeId, clearExisting: true)
            let restoredIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
            guard restoredIdentity == .matching else {
              self.setActiveLoginState(accountId: nil, storeId: nil)
              throw self.error("Unable to verify the saved Muse session. Please retry or sign in again.", restoredIdentity == .mismatched ? 409 : 503)
            }
            UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
            try? self.save(accountId, await self.cookies(storeId: storeId), staged: false)
          } else if identity == .matching {
            UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
            try? self.save(accountId, existing, staged: false)
          } else if identity == .mismatched {
            self.setActiveLoginState(accountId: nil, storeId: nil)
            throw self.error("This Muse login store belongs to a different account.", 409)
          } else {
            self.setActiveLoginState(accountId: nil, storeId: nil)
            throw self.error("Unable to verify this Muse login store. Existing cookies were preserved; retry when the service is available.", 503)
          }
        } else if !accountId.isEmpty {
          UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        }
      }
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
        let isSecure = (row["secure"] as? Bool) ?? true
        var props: [HTTPCookiePropertyKey: Any] = [.domain: domain, .path: path, .name: name, .value: value, .expires: expiry]
        if isSecure { props[.secure] = "TRUE" }
        if let cookie = HTTPCookie(properties: props) {
          cookiesToSet.append(cookie)
        }
      }
      guard !cookiesToSet.isEmpty else { throw self.error("No valid Muse session cookie found.", 400) }
      await self.cookieMutationGate.withLock {
        self.setActiveLoginStoreId(storeId)
        let existing = await self.cookies(storeId: storeId)
        for cookie in cookiesToSet {
          await self.setCookieReplacingDomainDuplicates(cookie, storeId: storeId, existingCookies: existing)
        }
        self.invalidateCookieCache(storeId: storeId)
      }
    }

    AsyncFunction("exportSessionCookies") { (accountId: String) async throws -> [[String: Any]] in
      return try await self.exportCookiesForAccount(accountId)
    }

    AsyncFunction("diagnoseAccount") { (accountId: String) async -> [String: Any] in
      return await self.diagnoseAccount(accountId: accountId)
    }

    AsyncFunction("recoverAccountSession") { (accountId: String) async -> [String: Any] in
      return await self.recoverAccountSession(accountId: accountId)
    }

    AsyncFunction("setWarmPoolLimit") { (limit: Int) async -> [String: Any] in
      let nextLimit = await self.gatewayPool.setMaxWarmAccounts(limit)
      await self.enforceWarmPool()
      let warmIds = await self.gatewayPool.warmAccountIds()
      return ["limit": nextLimit, "warmAccountIds": warmIds, "warmCount": warmIds.count]
    }

    AsyncFunction("getWarmPoolStatus") { () async -> [String: Any] in
      let limit = await self.gatewayPool.warmCap()
      let warmIds = await self.gatewayPool.warmAccountIds()
      return ["limit": limit, "warmAccountIds": warmIds, "warmCount": warmIds.count]
    }

    AsyncFunction("setProxyConfig") { (config: [String: Any]) async -> Void in
      HermesProxySettings.save(config)
      await MainActor.run {
        HermesWebsiteDataStoreRegistry.applyProxyToCachedStores()
        MuseOfficialVoiceEngine.shared.invalidateWarmView()
        MuseSpaceWebPool.shared.evictAll()
      }
      self.rebuildNetworkSessions()
    }

    AsyncFunction("quotaAction") { (accountId: String) async throws -> [String: Any] in
      return try await self.quotaAction(accountId: accountId)
    }

    AsyncFunction("inviteAction") { (accountId: String, generate: Bool?) async throws -> [String: Any] in
      return try await self.inviteAction(accountId: accountId, generate: generate ?? false)
    }

    AsyncFunction("gatewayRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: nil, timeoutSeconds: 20)
    }

    AsyncFunction("gatewayServiceRequest") { (accountId: String, service: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.gateway(accountId: accountId, path: path, method: method, body: body, requestId: nil, timeoutSeconds: 20, service: service)
    }

    AsyncFunction("gatewayStream") { (accountId: String, path: String, method: String, body: String?, requestId: String) async throws -> [String: Any] in
      return try await self.streamGateway(accountId: accountId, path: path, method: method, body: body, requestId: requestId, timeoutSeconds: 18)
    }

    AsyncFunction("startChatSubscription") { (accountId: String, subscriptionId: String) async throws -> Void in
      guard !accountId.isEmpty, !subscriptionId.isEmpty else { throw self.error("Missing Muse subscription identity", 400) }
      await self.enforceWarmPool(protecting: accountId)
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
                  let wasAlreadySubscribed = await subState.didSubscribe()
                  await subState.markSubscribed()
                  await readyGate.succeed()
                  if wasAlreadySubscribed {
                    self.sendEvent(
                      "onMuseGatewayEvent",
                      ["accountId": accountId, "requestId": subscriptionId, "line": "{\"type\":\"event\",\"event\":\"subscription.reconnected\"}"]
                    )
                  }
                  await self.startIdentitySubscriptionIfNeeded(accountId: accountId, subscriptionId: subscriptionId)
                }
              }
            )
            await subState.resetRetries()
            if Task.isCancelled { break }
            try? await Task.sleep(nanoseconds: 400_000_000)
          } catch {
            if Task.isCancelled { break }
            if error.localizedDescription.contains("(pool-hibernate)") { break }
            let nsError = error as NSError
            let hadSubscribed = await subState.didSubscribe()
            let retry = await subState.incrementRetries()
            let handshakeRejected = Self.isGatewayHandshakeRejection(error)
            if handshakeRejected {
              consecutiveHandshakeRejections += 1
              self.clearGatewayTicket(for: accountId)
              if consecutiveHandshakeRejections >= 2 {
                self.clearKnownVm(for: accountId)
              }
            } else {
              consecutiveHandshakeRejections = 0
            }
            let isWafBlocked = (nsError.userInfo["museWafBlocked"] as? Bool) == true
            let fatalAuthFailure = nsError.code == 412
              || (!isWafBlocked && nsError.code == 401 && (!handshakeRejected || consecutiveHandshakeRejections >= 2))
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

    AsyncFunction("fetchChatMedia") { (accountId: String, rawPathOrUrl: String, kindHint: String?) async throws -> [String: Any] in
      return try await self.fetchChatMedia(accountId: accountId, rawPathOrUrl: rawPathOrUrl, kindHint: kindHint)
    }

    AsyncFunction("fetchChatDocument") { (accountId: String, rawPathOrUrl: String, fileNameHint: String?, mimeTypeHint: String?) async throws -> [String: Any] in
      return try await self.fetchChatMedia(
        accountId: accountId,
        rawPathOrUrl: rawPathOrUrl,
        kindHint: "document",
        fileNameHint: fileNameHint,
        mimeTypeHint: mimeTypeHint
      )
    }

    AsyncFunction("fetchChatThumbnail") { (accountId: String, rawPathOrUrl: String) async -> String? in
      return await self.fetchChatMediaThumbnail(accountId: accountId, rawPathOrUrl: rawPathOrUrl)
    }

    AsyncFunction("extractPptxSlides") { (fileUri: String) async -> [String: Any] in
      return self.extractPptxSlides(fileUri: fileUri)
    }

    AsyncFunction("readChatDocumentBase64") { (fileUri: String) async -> String? in
      return self.readCachedDocumentBase64(fileUri: fileUri)
    }

    AsyncFunction("getCurrentLocationSnapshot") { (resolveAddress: Bool?) async -> [String: Any] in
      return await MuseLocationCompassManager.shared.fetchCurrentSnapshot(resolveAddress: resolveAddress ?? true)
    }

    AsyncFunction("renderMapSnapshot") { (title: String, query: String, latitude: Double?, longitude: Double?, includeUserLocation: Bool?) async -> [String: Any] in
      return await MuseMapSnapshotService.renderSnapshot(
        title: title,
        query: query,
        latitude: latitude,
        longitude: longitude,
        includeUserLocation: includeUserLocation ?? true
      )
    }

    AsyncFunction("presentVideoPlayer") { (fileUri: String) async -> Bool in
      await MainActor.run {
        self.presentVideoPlayer(fileUri: fileUri)
      }
    }

    AsyncFunction("presentFilePreview") { (fileUri: String, title: String?) async -> Bool in
      await MainActor.run {
        self.presentFilePreview(fileUri: fileUri, title: title)
      }
    }

    AsyncFunction("cacheChatDocument") { (accountId: String, fileName: String, dataBase64: String?, text: String?) async throws -> [String: Any] in
      return try self.cacheChatDocument(accountId: accountId, fileName: fileName, dataBase64: dataBase64, text: text)
    }

    AsyncFunction("togglePlayAudioFile") { (clipId: String, fileUri: String, loudspeaker: Bool) async -> [String: Any] in
      await MainActor.run {
        let speaker = MuseVoiceSpeaker.shared
        speaker.onAudioPlaybackEvent = { [weak self] payload in
          self?.sendEvent("onMuseAudioPlayback", payload)
        }
        return speaker.togglePlayAudioFile(clipId: clipId, fileUri: fileUri, loudspeaker: loudspeaker)
      }
    }

    AsyncFunction("pauseAudioFile") { (clipId: String?) async -> Bool in
      await MainActor.run {
        MuseVoiceSpeaker.shared.pauseAudioFile(clipId: clipId)
      }
    }

    AsyncFunction("stopAudioFile") { (clipId: String?) async -> Void in
      await MainActor.run {
        MuseVoiceSpeaker.shared.stopAudioFile(clipId: clipId)
      }
    }

    AsyncFunction("controlAudioFile") { (clipId: String?, positionMs: Double?, deltaMs: Double?, rate: Double?) async -> [String: Any] in
      await MainActor.run { MuseVoiceSpeaker.shared.controlAudioFile(clipId: clipId, positionMs: positionMs, deltaMs: deltaMs, rate: rate) }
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

    AsyncFunction("prewarmOfficialVoiceCall") { (accountId: String, sessionId: String?) async -> Void in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty else { return }
      let (storeId, storedCookies) = self.resolveOfficialVoiceStoreAndCookies(for: cleanId)
      await MainActor.run {
        Task { @MainActor in
          await MuseOfficialVoiceEngine.shared.prewarm(
            accountId: cleanId,
            sessionId: sessionId,
            storeId: storeId,
            cookies: storedCookies
          )
        }
      }
    }

    AsyncFunction("startOfficialVoiceCall") { (accountId: String, sessionId: String?) async throws -> Void in
      let cleanId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !cleanId.isEmpty else { throw self.error("Missing Muse account id", 400) }
      // Warm up / wake the VM in parallel without delaying WebRTC launch.
      Task { [weak self] in
        guard let self else { return }
        if let ticket = try? await self.resolveTicket(accountId: cleanId, forceRefresh: false) {
          await self.wakeVm(accountId: cleanId, vmId: ticket.vmId, retryCount: 0)
        }
        _ = try? await self.gateway(accountId: cleanId, path: "/connection/ping", method: "POST", body: "{\"presence\":\"visible\"}", requestId: nil, timeoutSeconds: 8)
        let cleanSid = (sessionId ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var warmupBody = "{}"
        if !cleanSid.isEmpty,
           !cleanSid.hasPrefix("muse:"),
           !cleanSid.contains("/"),
           let data = try? JSONSerialization.data(withJSONObject: ["session_id": cleanSid]),
           let json = String(data: data, encoding: .utf8) {
          warmupBody = json
        }
        let warmRes = try? await self.gateway(accountId: cleanId, path: "/chats/warmup", method: "POST", body: warmupBody, requestId: nil, timeoutSeconds: 8)
        let warmStatus = warmRes?["status"] as? Int ?? 0
        if warmStatus < 200 || warmStatus >= 300 {
          _ = try? await self.gateway(accountId: cleanId, path: "/api/chats/warmup", method: "POST", body: warmupBody, requestId: nil, timeoutSeconds: 8)
        }
      }
      let (storeId, storedCookies) = self.resolveOfficialVoiceStoreAndCookies(for: cleanId)
      await MainActor.run {
        Task { @MainActor in
          await MuseOfficialVoiceEngine.shared.start(
            accountId: cleanId,
            sessionId: sessionId,
            storeId: storeId,
            cookies: storedCookies,
            onClearStaleVmCookies: { [weak self] in
              guard let self else { return }
              await self.deleteStaleVmCookies(accountId: cleanId)
            },
            onEvent: { [weak self] payload in
              self?.sendEvent("onMuseOfficialVoiceEvent", payload)
            }
          )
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
        maxBodyBytes: 15 * 1024 * 1024,
        service: service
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
        guard let view = MuseCloudBrowserRegistry.shared.view(for: taskId), keysym > 0, keysym <= Int(UInt32.max) else { return false }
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

    AsyncFunction("setOfficialVoicePreferTcp") { (enabled: Bool) async -> Bool in
      await MainActor.run {
        MuseOfficialVoiceEngine.shared.setPreferTcpTransport(enabled)
        return MuseOfficialVoiceEngine.shared.getPreferTcpTransport()
      }
    }

    AsyncFunction("getOfficialVoicePreferTcp") { () async -> Bool in
      await MainActor.run {
        MuseOfficialVoiceEngine.shared.getPreferTcpTransport()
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
      try await self.cookieMutationGate.withLock {
        var cookies: [HTTPCookie] = []
        for attempt in 0..<6 {
          cookies = await self.cookies(storeId: storeId)
          if !cookies.isEmpty { break }
          if attempt < 5 { try? await Task.sleep(nanoseconds: 350_000_000) }
        }
        guard !cookies.isEmpty else { throw self.error("No Muse website session found. Sign in first.", 401) }
        try self.save(accountId, cookies, staged: true)
        self.invalidateCookieCache(storeId: storeId, accountId: accountId)
      }
    }

    AsyncFunction("stagedRequest") { (accountId: String, path: String, method: String, body: String?) async throws -> [String: Any] in
      return try await self.http(accountId: accountId, path: path, method: method, body: body, staged: true)
    }

    AsyncFunction("commitStagedAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      try await self.cookieMutationGate.withLock {
        guard let staged = self.loadCookieData(accountId, staged: true) else {
          throw self.error("Staged Muse account session not found. Sign in again.", 404)
        }
        guard let stagedData = staged.data(using: .utf8) else { throw self.error("Invalid staged Muse session", 500) }
        let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
        self.recordCommittedSessionCookies(accountId: accountId, rawCookieJson: staged)
        try self.save(accountId, data: stagedData, staged: false)
        self.deleteStaged(accountId)
        self.clearGatewayTicket(for: accountId)
        self.clearKnownVm(for: accountId)
        self.invalidateCookieCache(storeId: storeId, accountId: accountId)
        self.resetAccountSessions(for: accountId)
        await MainActor.run {
          MuseOfficialVoiceEngine.shared.invalidateWarmView(accountId: accountId)
          MuseSpaceWebPool.shared.evict(storeId: storeId)
          if let previousStoreId, previousStoreId != storeId { MuseSpaceWebPool.shared.evict(storeId: previousStoreId) }
          if let spaceStoreId = UserDefaults.standard.string(forKey: self.spaceStoreKey(accountId)) { MuseSpaceWebPool.shared.evict(storeId: spaceStoreId) }
        }
        await self.gatewayPool.reset(accountId: accountId)
        self.setActiveLoginState(accountId: accountId, storeId: storeId)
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
      }
    }

    AsyncFunction("discardStagedAccount") { (accountId: String) async -> Void in
      await self.cookieMutationGate.withLock { self.deleteStaged(accountId) }
    }

    AsyncFunction("activateAccount") { (accountId: String, storeId: String) async throws -> Void in
      guard UUID(uuidString: storeId) != nil else { throw self.error("Invalid Muse login store", 400) }
      guard let header = self.loadCookieData(accountId) else { throw self.error("Saved Muse account session not found. Sign in again.", 404) }
      try await self.cookieMutationGate.withLock {
        self.setActiveLoginState(accountId: accountId, storeId: storeId)
        let previousStoreId = UserDefaults.standard.string(forKey: self.accountStoreKey(accountId))
        let existingCookies = await self.cookies(storeId: storeId)
        if !existingCookies.isEmpty {
          let currentIdentity = await self.verifyAccountIdentity(accountId: accountId, storeId: storeId)
          if currentIdentity == .matching {
            UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
            try? self.save(accountId, existingCookies, staged: false)
            return
          }
          if currentIdentity != .rejected {
            self.setActiveLoginState(accountId: nil, storeId: nil)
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
          self.setActiveLoginState(accountId: nil, storeId: nil)
          throw self.error(identity == .mismatched ? "The saved Muse session belongs to a different account." : "Unable to verify the restored Muse account session.", identity == .mismatched ? 409 : 503)
        }
        UserDefaults.standard.set(storeId, forKey: self.accountStoreKey(accountId))
        try? self.save(accountId, await self.cookies(storeId: storeId), staged: false)
      }
    }

    AsyncFunction("clearLoginSession") { (storeId: String) async -> Void in
      await self.cookieMutationGate.withLock {
        self.clearActiveLoginIfStoreMatches(storeId)
      }
    }

    AsyncFunction("removeLoginStore") { (storeId: String) async -> Void in
      self.invalidateCookieCache(storeId: storeId)
      guard let identifier = UUID(uuidString: storeId) else { return }
      if #available(iOS 17.0, *) { await self.removeWebsiteDataStore(identifier) }
    }

    AsyncFunction("signOut") { (accountId: String, storeId: String?) async -> Void in
      await self.subscriptionRegistry.removeAll(forAccount: accountId)
      await self.cookieMutationGate.withLock {
        self.clearGatewayTicket(for: accountId)
        self.clearKnownVm(for: accountId)
        self.invalidateCookieCache(storeId: storeId, accountId: accountId)
        Self.clearAccountAvatarCache(accountId: accountId)
        UserDefaults.standard.removeObject(forKey: self.accountAvatarOverrideKey(accountId))
        self.clearSupersededSessions(for: accountId)
        self.clearClientProfile(for: accountId)
        self.resetAccountSessions(for: accountId)
        await self.evictSpaceStore(for: accountId, clearCookies: true)
        await MainActor.run {
          MuseOfficialVoiceEngine.shared.invalidateWarmView(accountId: accountId)
          if let storeId { MuseSpaceWebPool.shared.evict(storeId: storeId) }
        }
        await self.gatewayPool.reset(accountId: accountId)
        self.delete(accountId)
        UserDefaults.standard.removeObject(forKey: self.accountStoreKey(accountId))
        self.clearActiveLoginIfAccountMatches(accountId, storeId: storeId)
        if let storeId, UUID(uuidString: storeId) != nil {
          await self.clearCurrentCookies(storeId: storeId)
        }
      }
    }

    AsyncFunction("presentCommunicationNotification") { (payload: [String: Any]) async -> Bool in
      let str: (String) -> String = { key in
        (payload[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      }
      let identifier = str("identifier")
      let title = payload["title"] as? String ?? ""
      let body = payload["body"] as? String ?? ""
      let senderId = str("senderId")
      let senderName = payload["senderName"] as? String ?? ""
      let threadId = str("threadId")
      let rawGroup = str("groupName")
      let groupName: String? = rawGroup.isEmpty ? nil : rawGroup
      let avatarStyle = str("avatarStyle").isEmpty ? "bloub" : str("avatarStyle")
      let provider = str("provider")
      let accountId = str("accountId")
      let shape = str("shape").isEmpty ? "cercle" : str("shape")
      let color = str("color").isEmpty ? "#8b5cf6" : str("color")
      var imageUri = str("imageUri")
      var videoUri = str("videoUri")
      if (avatarStyle == "muse-live" || provider == "muse"),
         imageUri.isEmpty,
         !accountId.isEmpty,
         let cached = self.loadCachedAvatarSnapshot(accountId: accountId) {
        if let cachedImg = cached["imageUri"] as? String, !cachedImg.isEmpty {
          imageUri = cachedImg
        }
        if videoUri.isEmpty, let cachedVid = cached["videoUri"] as? String, !cachedVid.isEmpty {
          videoUri = cachedVid
        }
      }
      var routingData: [String: String] = [:]
      if let rawRouting = payload["routingData"] as? [String: Any] {
        for (key, value) in rawRouting {
          if let text = value as? String {
            routingData[key] = text
          } else {
            routingData[key] = String(describing: value)
          }
        }
      }
      let spec = HermesNotificationAvatarSpec(
        style: avatarStyle,
        provider: provider,
        shape: shape,
        colorHex: color,
        imageUri: imageUri,
        videoUri: videoUri
      )
      do {
        return try await HermesCommunicationNotifier.present(
          identifier: identifier,
          title: title,
          body: body,
          senderId: senderId,
          senderName: senderName,
          threadId: threadId,
          groupName: groupName,
          routingData: routingData,
          avatar: spec,
          fallbackMuseImage: MuseAvatarResourceLoader.defaultPosterImage()
        )
      } catch {
        return false
      }
    }

    AsyncFunction("beginBackgroundReplyTask") { () async -> Bool in
      await HermesCommunicationNotifier.beginBackgroundReplyTask()
    }
    AsyncFunction("endBackgroundReplyTask") { () async -> Void in
      await HermesCommunicationNotifier.endBackgroundReplyTask()
    }

    AsyncFunction("presentSafariAuth") { (rawUrl: String) async throws -> [String: Any] in
      let clean = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let target = URL(string: clean),
            let scheme = target.scheme?.lowercased(),
            scheme == "https" || scheme == "http" else {
        throw self.error("Invalid authorization URL for Safari.", 400)
      }
      return await MainActor.run {
        MuseSafariAuthPresenter()
      }.present(url: target)
    }
  }
}
