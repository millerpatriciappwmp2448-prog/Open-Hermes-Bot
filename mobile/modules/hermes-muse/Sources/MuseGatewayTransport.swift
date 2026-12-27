import Foundation
import HermesCore

struct MuseGatewayTicket: Sendable {
  let vmId: String
  let vmName: String
  let gatewayUrl: String
  let authToken: String
  let notaryToken: String
  let expiresAt: Date
}

actor MuseTimeoutFlag {
  private var timedOut = false
  func markTimedOut() { timedOut = true }
  func didTimeOut() -> Bool { timedOut }
}

actor MuseSubscriptionState {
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

actor MuseSubscriptionRegistry {
  private struct Entry {
    let accountId: String
    let generation: Int
    let task: Task<Void, Never>
    let readyGate: MuseAsyncGate
  }

  private var entries: [String: Entry] = [:]
  private var generations: [String: Int] = [:]
  private var identityTasks: [String: Task<Void, Never>] = [:]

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

  func hasIdentityTask(forAccount accountId: String) -> Bool {
    guard let existing = identityTasks[accountId] else { return false }
    return !existing.isCancelled
  }

  func registerIdentityTask(forAccount accountId: String, task: Task<Void, Never>) {
    identityTasks[accountId]?.cancel()
    identityTasks[accountId] = task
  }

  func clearIdentityTaskIfSame(forAccount accountId: String, task: Task<Void, Never>) {
    if identityTasks[accountId] == task {
      identityTasks.removeValue(forKey: accountId)
    }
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
    let hasOther = entries.values.contains { $0.accountId == entry.accountId && !$0.task.isCancelled }
    if !hasOther {
      identityTasks.removeValue(forKey: entry.accountId)?.cancel()
    }
    return entry.accountId
  }

  func removeAll(forAccount accountId: String) {
    let ids = entries.filter { $0.value.accountId == accountId }.map { $0.key }
    for id in ids {
      generations[id] = (generations[id] ?? 0) + 1
      entries.removeValue(forKey: id)?.task.cancel()
    }
    identityTasks.removeValue(forKey: accountId)?.cancel()
  }

  func removeAll() {
    for (id, entry) in entries {
      generations[id] = (generations[id] ?? 0) + 1
      entry.task.cancel()
    }
    entries.removeAll()
    for (_, task) in identityTasks {
      task.cancel()
    }
    identityTasks.removeAll()
  }
}

final class MuseWebSocketDelegate: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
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

actor MuseAsyncGate {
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
        } else if Task.isCancelled {
          continuation.resume(throwing: MuseError(message: "Muse 连接等待已取消，请重试。"))
        } else {
          waiters[id] = continuation
        }
      }
    } onCancel: {
      Task { await self.resumeWaiter(id, with: MuseError(message: "Muse 连接等待已取消，请重试。")) }
    }
  }
}

actor MuseGatewayPool {
  private static let warmCapDefaultsKey = "hermes.muse.warm-pool-cap.v1"
  private var gateways: [String: MusePersistentGateway] = [:]
  private var lastUsedAt: [String: Date] = [:]
  private var lastUsedAccountId: String?
  private var maxWarmAccounts: Int

  init() {
    let saved = UserDefaults.standard.integer(forKey: Self.warmCapDefaultsKey)
    self.maxWarmAccounts = saved > 0 ? min(6, max(1, saved)) : 2
  }

  func setMaxWarmAccounts(_ limit: Int) -> Int {
    let clamped = min(6, max(1, limit))
    maxWarmAccounts = clamped
    UserDefaults.standard.set(clamped, forKey: Self.warmCapDefaultsKey)
    return clamped
  }

  func warmCap() -> Int {
    maxWarmAccounts
  }

  func warmAccountIds() async -> [String] {
    var warm: [(id: String, usedAt: Date)] = []
    for (id, gw) in gateways {
      if await gw.isWarm() {
        warm.append((id, lastUsedAt[id] ?? .distantPast))
      }
    }
    return warm.sorted { $0.usedAt > $1.usedAt }.map(\.id)
  }

  func hasWarmGateway(for accountId: String) async -> Bool {
    guard let gw = gateways[accountId] else { return false }
    return await gw.isWarm()
  }

  func gateway(for accountId: String) -> MusePersistentGateway {
    lastUsedAccountId = accountId
    lastUsedAt[accountId] = Date()
    if let existing = gateways[accountId] { return existing }
    let created = MusePersistentGateway()
    gateways[accountId] = created
    return created
  }

  func reset(accountId: String) async {
    if lastUsedAccountId == accountId {
      lastUsedAccountId = nil
    }
    lastUsedAt.removeValue(forKey: accountId)
    if let gw = gateways.removeValue(forKey: accountId) {
      await gw.disconnect(reason: "reset")
    }
  }

  func resetAll() async {
    lastUsedAccountId = nil
    lastUsedAt.removeAll()
    let all = Array(gateways.values)
    gateways.removeAll()
    for gw in all {
      await gw.disconnect(reason: "proxy-updated")
    }
  }

  func evictExcessIdleGateways(protecting protectedIds: Set<String> = []) async -> [String] {
    var warmIds: [String] = []
    for (id, gw) in gateways {
      if await gw.isWarm() {
        warmIds.append(id)
      }
    }
    guard warmIds.count > maxWarmAccounts else { return [] }
    let evictable = warmIds
      .filter { !protectedIds.contains($0) && $0 != lastUsedAccountId }
      .sorted { (lastUsedAt[$0] ?? .distantPast) < (lastUsedAt[$1] ?? .distantPast) }
    var remainingWarm = warmIds.count
    var evicted: [String] = []
    for id in evictable {
      guard remainingWarm > maxWarmAccounts else { break }
      guard let gw = gateways[id] else { continue }
      if await gw.isBusyForEviction() { continue }
      gateways.removeValue(forKey: id)
      lastUsedAt.removeValue(forKey: id)
      await gw.disconnect(reason: "pool-hibernate")
      evicted.append(id)
      remainingWarm -= 1
    }
    if remainingWarm > maxWarmAccounts,
       let tailId = lastUsedAccountId,
       !protectedIds.contains(tailId),
       let gw = gateways[tailId] {
      if !(await gw.isBusyForEviction()) {
        gateways.removeValue(forKey: tailId)
        lastUsedAt.removeValue(forKey: tailId)
        lastUsedAccountId = nil
        await gw.disconnect(reason: "pool-hibernate")
        evicted.append(tailId)
      }
    }
    return evicted
  }

  func probeAllOnForeground() async {
    await probeAllOnForeground(protectedIds: [])
  }

  func probeAllOnForeground(protectedIds: Set<String>) async {
    _ = await evictExcessIdleGateways(protecting: protectedIds)
    var ordered: [MusePersistentGateway] = []
    if let priorityId = lastUsedAccountId, let priorityGw = gateways[priorityId] {
      ordered.append(priorityGw)
      let rest = gateways.filter { $0.key != priorityId }.map(\.value).shuffled()
      ordered.append(contentsOf: rest)
    } else {
      ordered = Array(gateways.values).shuffled()
    }
    guard !ordered.isEmpty else { return }
    await withTaskGroup(of: Void.self) { group in
      for (index, gw) in ordered.enumerated() {
        group.addTask {
          if index > 0 {
            let jitterNs = UInt64.random(in: 120_000_000...480_000_000)
            let delayNs = UInt64(index) * 550_000_000 + jitterNs
            try? await Task.sleep(nanoseconds: delayNs)
          }
          guard !Task.isCancelled else { return }
          await gw.probeOnForeground()
        }
      }
    }
  }
}

actor MusePersistentGateway {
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
  private var lastAttemptedVmId: String?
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
  private var lastInboundAt: Date = Date()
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

  func isWarm() -> Bool {
    socket != nil && sendCipher != nil && recvCipher != nil
  }

  func hasInFlightActivity() -> Bool {
    streams.values.contains { !$0.isSubscription || $0.isBidirectional }
  }

  func isBusyForEviction() -> Bool {
    connectTask != nil || hasInFlightActivity() || Date().timeIntervalSince(lastActivityAt) < 6
  }

  func isSocketAlive() -> Bool {
    guard socket != nil, sendCipher != nil, recvCipher != nil else { return false }
    return Date().timeIntervalSince(lastActivityAt) <= 45
  }

  func secondsSinceLastInbound() -> TimeInterval {
    Date().timeIntervalSince(lastInboundAt)
  }

  func probeHealth(timeoutSeconds: UInt64 = 4) async -> Bool {
    guard isWarm() else { return false }
    do {
      _ = try await executeStreamOnActiveSocket(
        path: "/api/ping",
        method: "POST",
        body: "{\"presence\":\"visible\"}",
        timeoutSeconds: timeoutSeconds,
        isSubscription: false,
        resolveOnFirstAck: false,
        subscriptionId: nil,
        onAck: nil,
        onLine: nil
      )
      return true
    } catch {
      return false
    }
  }

  func hasActiveSubscription(id: String) -> Bool {
    guard let streamId = subscriptionStreams[id] else { return false }
    guard socket != nil, streams[streamId] != nil else { return false }
    return Date().timeIntervalSince(lastActivityAt) <= 45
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
    acceptLanguage: String = "en-US,en;q=0.9",
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws {
    if !forceRefresh, socket != nil, sendCipher != nil, recvCipher != nil {
      if Date().timeIntervalSince(lastActivityAt) <= 45 {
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
      try await self.performConnect(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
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
    acceptLanguage: String = "en-US,en;q=0.9",
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws {
    connectStage = "唤醒并申请云端 VM"
    let ticket = try await fetchTicket(forceRefresh)
    self.lastAttemptedVmId = ticket.vmId
    var queryPairs = [
      "vm_id=\(Self.encodeQueryValue(ticket.vmId))",
      "auth_token=\(Self.encodeQueryValue(ticket.authToken))",
    ]
    if !ticket.notaryToken.isEmpty {
      queryPairs.append("notary_token=\(Self.encodeQueryValue(ticket.notaryToken))")
    }
    queryPairs.append("app_id=hatch-web")
    queryPairs.append("app_version=2")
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
    request.setValue(acceptLanguage, forHTTPHeaderField: "Accept-Language")
    if #available(iOS 14.5, *) { request.assumesHTTP3Capable = false }
    connectStage = "建立 WebSocket 连接"
    let configuration = URLSessionConfiguration.ephemeral
    HermesNetworkTransport.configureEphemeral(configuration)
    let session = URLSession(configuration: configuration)
    let socket = session.webSocketTask(with: request)
    socket.maximumMessageSize = 16 * 1024 * 1024
    let wsDelegate = MuseWebSocketDelegate(onOpen: { [weak self] in
      Task { await self?.setConnectStage("Noise 加密握手") }
    })
    socket.delegate = wsDelegate
    socket.resume()
    do {
      let pair = try await MuseNoiseHandshake(socket: socket, wsDelegate: wsDelegate).run(timeoutSeconds: 18)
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
      self.lastInboundAt = Date()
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
        self.lastInboundAt = Date()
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
    if Date().timeIntervalSince(lastActivityAt) < 10 { return }
    do {
      _ = try await executeStreamOnActiveSocket(
        path: "/api/ping",
        method: "POST",
        body: "{\"presence\":\"visible\"}",
        timeoutSeconds: 8,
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
      let intervalNs: UInt64 = consecutiveFailures == 0 ? 15_000_000_000 : 4_000_000_000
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
        let idleTime = Date().timeIntervalSince(lastActivityAt)
        if idleTime < 15 {
          consecutiveFailures = 0
          continue
        }
        consecutiveFailures += 1
        // Require consecutive ping failures so a single slow upload / background hiccup never kills an active channel.
        let requiredFailures = hasInFlightActivity() ? 3 : 2
        if consecutiveFailures >= requiredFailures && idleTime >= 24 {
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
      let rawStatus = MuseProto.integer(responseFields[1] ?? Data())
      let status = rawStatus <= UInt64(Int.max) ? Int(rawStatus) : 500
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
    let stalledSocket = Date().timeIntervalSince(lastActivityAt) >= 10
    let currentGen = generation
    sendReset(streamId: streamId)
    let cont = pending.finish
    pending.finish = nil
    let err = MuseError(message: message)
    cont?.resume(throwing: err)
    if stalledSocket {
      // Tear down half-open proxy sockets so the next retry dials a fresh WebSocket instead of reusing a zombie connection.
      failConnection(generation: currentGen, error: err)
    }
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
    acceptLanguage: String = "en-US,en;q=0.9",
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
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: true, fetchTicket: fetchTicket)
    } else {
      try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, fetchTicket: fetchTicket, onWake: onWake)
    }
    final class StreamIdBox: @unchecked Sendable {
      var value: UInt64 = 0
    }
    let capturedId = StreamIdBox()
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
      assignedStreamId: { capturedId.value = $0 }
    )
    return capturedId.value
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

  private static func isCryptoKitError(_ error: Error) -> Bool {
    let nsError = error as NSError
    if nsError.domain.localizedCaseInsensitiveContains("CryptoKit") { return true }
    let reflected = String(reflecting: type(of: error))
    return reflected.localizedCaseInsensitiveContains("CryptoKit")
  }

  private static func isRecoverableCipherOrTransportError(_ error: Error) -> Bool {
    if Task.isCancelled { return false }
    if isCryptoKitError(error) { return true }
    if error is URLError { return true }
    if let museErr = error as? MuseError {
      let msg = museErr.message.lowercased()
      if msg.contains("cipher") || msg.contains("not connected") || msg.contains("ended without response headers") || msg.contains("reset the request stream") {
        return true
      }
    }
    return false
  }

  private static func friendlyTransportError(_ error: Error) -> Error {
    if isCryptoKitError(error) {
      return MuseError(message: "Muse 加密通道同步异常，已自动尝试重连但仍失败，请稍后重试。")
    }
    return error
  }

  func unaryRequestRaw(
    socketUrl: URL,
    userAgent: String,
    acceptLanguage: String = "en-US,en;q=0.9",
    path: String,
    method: String,
    body: String,
    timeoutSeconds: UInt64,
    maxBodyBytes: Int = 15 * 1024 * 1024,
    serviceType: UInt64 = 0,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket
  ) async throws -> (status: Int, data: Data) {
    try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
    do {
      return try await executeStreamOnActiveSocket(
        path: path,
        method: method,
        body: body,
        timeoutSeconds: timeoutSeconds,
        serviceType: serviceType,
        maxBodyBytes: maxBodyBytes,
        isSubscription: false,
        resolveOnFirstAck: false,
        subscriptionId: nil,
        onAck: nil,
        onLine: nil
      )
    } catch {
      guard Self.isRecoverableCipherOrTransportError(error) else { throw Self.friendlyTransportError(error) }
      failConnection(generation: generation, error: error)
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: true, fetchTicket: fetchTicket)
      do {
        return try await executeStreamOnActiveSocket(
          path: path,
          method: method,
          body: body,
          timeoutSeconds: timeoutSeconds,
          serviceType: serviceType,
          maxBodyBytes: maxBodyBytes,
          isSubscription: false,
          resolveOnFirstAck: false,
          subscriptionId: nil,
          onAck: nil,
          onLine: nil
        )
      } catch {
        throw Self.friendlyTransportError(error)
      }
    }
  }

  func unaryRequest(
    socketUrl: URL,
    userAgent: String,
    acceptLanguage: String = "en-US,en;q=0.9",
    path: String,
    method: String,
    body: String,
    timeoutSeconds: UInt64,
    serviceType: UInt64 = 0,
    forceRefresh: Bool,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onLine: (@Sendable (String) -> Void)?
  ) async throws -> (status: Int, body: String) {
    try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: forceRefresh, fetchTicket: fetchTicket)
    do {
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
    } catch {
      guard Self.isRecoverableCipherOrTransportError(error) else { throw Self.friendlyTransportError(error) }
      failConnection(generation: generation, error: error)
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: true, fetchTicket: fetchTicket)
      do {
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
      } catch {
        throw Self.friendlyTransportError(error)
      }
    }
  }

  private func connectWithAutoRefresh(
    socketUrl: URL,
    userAgent: String,
    acceptLanguage: String = "en-US,en;q=0.9",
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void
  ) async throws {
    do {
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: false, fetchTicket: fetchTicket)
    } catch {
      let nsError = error as NSError
      let handshakeRejected = (nsError.userInfo["museHandshakeRejected"] as? Bool) == true
      if Task.isCancelled || nsError.code == 412 || ((nsError.code == 401 || nsError.code == 403) && !handshakeRejected) {
        throw error
      }
      let wakeVmId = activeVmId ?? lastAttemptedVmId
      let shouldWakeFirst = !handshakeRejected || nsError.code == 502 || nsError.code == 503 || nsError.code == 504
      if shouldWakeFirst {
        connectStage = "唤醒云端 VM"
        await onWake(wakeVmId)
        try? await Task.sleep(nanoseconds: 900_000_000)
      }
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: true, fetchTicket: fetchTicket)
    }
  }

  func streamRequest(
    socketUrl: URL,
    userAgent: String,
    acceptLanguage: String = "en-US,en;q=0.9",
    path: String,
    method: String,
    body: String,
    ackTimeoutSeconds: UInt64,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void,
    onLine: @escaping @Sendable (String) -> Void
  ) async throws -> (status: Int, body: String) {
    try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, fetchTicket: fetchTicket, onWake: onWake)
    do {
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
    } catch {
      guard Self.isRecoverableCipherOrTransportError(error) else { throw Self.friendlyTransportError(error) }
      // Cipher state desynced (e.g. CryptoKitError.authenticationFailure code 3) before ack:
      // force a clean Noise XX re-handshake and retry the stream once automatically.
      failConnection(generation: generation, error: error)
      try await ensureConnected(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, forceRefresh: true, fetchTicket: fetchTicket)
      do {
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
      } catch {
        throw Self.friendlyTransportError(error)
      }
    }
  }

  func subscribe(
    id: String,
    socketUrl: URL,
    userAgent: String,
    acceptLanguage: String = "en-US,en;q=0.9",
    path: String,
    body: String,
    fetchTicket: @escaping @Sendable (Bool) async throws -> MuseGatewayTicket,
    onWake: @escaping @Sendable (String?) async -> Void,
    onSubscribed: @escaping @Sendable () -> Void,
    onLine: @escaping @Sendable (String) -> Void
  ) async throws {
    try await connectWithAutoRefresh(socketUrl: socketUrl, userAgent: userAgent, acceptLanguage: acceptLanguage, fetchTicket: fetchTicket, onWake: onWake)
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
