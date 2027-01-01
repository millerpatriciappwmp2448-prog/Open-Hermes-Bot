import Foundation
import Network
import Security
import UIKit

/// Loopback-only HTTP/1.1 proxy backed by the app's existing native Muse Noise
/// gateway connection. Serves Space HTML, JS/CSS/ESM modules, images, and
/// seekable audio/video (HTTP Range / 206) directly from `http://127.0.0.1:<port>/s/<token>/`
/// without booting the heavy `muse.ai` Next.js shell or opening a competing
/// Noise WebSocket.
final class MuseSpaceLocalServer: @unchecked Sendable {
  static let shared = MuseSpaceLocalServer()

  typealias GatewayFetcher = @Sendable (
    _ accountId: String,
    _ path: String,
    _ method: String,
    _ body: String?
  ) async throws -> (status: Int, data: Data)

  struct SpaceSession: Sendable {
    let token: String
    let accountId: String
    let slug: String
    let hostMuse: String
    let spaceId: String
    let dark: Bool
    let resolvedRootPrefix: String
    let entryHtml: Data
    let entrySource: String
    let createdAt: Date
  }

  private struct CacheEntry {
    let data: Data
    let contentType: String
    var lastUsedAt: Date
  }

  private let lock = NSLock()
  private let queue = DispatchQueue(label: "hermes.muse.space.loopback", qos: .userInitiated)
  private var listener: NWListener?
  private var listenerReady = false
  private var startingListenerTask: Task<UInt16, Error>?
  private var port: UInt16 = 0
  private var sessions: [String: SpaceSession] = [:]
  private var sessionOrder: [String] = []
  private var fetchers: [String: GatewayFetcher] = [:]
  private var assetCache: [String: CacheEntry] = [:]
  private var assetCacheBytes: Int = 0
  private let maxSessions = 4
  private let maxAssetCacheBytes = 24 * 1024 * 1024
  private let maxSingleCacheItemBytes = 6 * 1024 * 1024
  private let maxRequestBodyBytes = 8 * 1024 * 1024
  private var memWarningObserver: NSObjectProtocol?

  private init() {
    memWarningObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      self?.handleMemoryWarning()
    }
  }

  deinit {
    if let observer = memWarningObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    listener?.cancel()
  }

  private func handleMemoryWarning() {
    lock.lock()
    assetCache.removeAll()
    assetCacheBytes = 0
    let shouldStop = sessions.isEmpty
    let oldListener = shouldStop ? listener : nil
    if shouldStop {
      listener = nil
      listenerReady = false
      port = 0
    }
    lock.unlock()
    oldListener?.cancel()
  }

  // MARK: - Session Lifecycle

  func openSession(
    accountId: String,
    slug: String,
    hostMuse: String,
    spaceId: String,
    dark: Bool,
    fetcher: @escaping GatewayFetcher
  ) async -> [String: Any] {
    let cleanAcc = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanSlug = slug.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanHost = hostMuse.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanSpaceId = spaceId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanAcc.isEmpty, (!cleanSlug.isEmpty || !cleanSpaceId.isEmpty) else {
      return ["ok": false, "fallbackReason": "invalid_target"]
    }

    let candidates = Self.entryCandidates(slug: cleanSlug, hostMuse: cleanHost, spaceId: cleanSpaceId)
    guard !candidates.isEmpty else {
      return ["ok": false, "fallbackReason": "invalid_target"]
    }

    var matchedHtml: String?
    var matchedSource = ""
    var matchedPrefix = ""

    for cand in candidates {
      guard let res = try? await fetcher(cleanAcc, cand.path, "GET", nil),
            res.status >= 200, res.status < 300,
            !res.data.isEmpty else {
        continue
      }
      let text = String(decoding: res.data, as: UTF8.self)
      guard Self.looksLikeHtmlDocument(text) else { continue }
      if Self.isUncompiledSourceHtml(text) {
        continue
      }
      if Self.requiresHostBridge(text) {
        return ["ok": false, "fallbackReason": "requires_host_bridge"]
      }
      if Self.isShellOrCvmWrapper(text) {
        continue
      }
      matchedHtml = text
      matchedSource = cand.path
      matchedPrefix = cand.rootPrefix
      break
    }

    guard let rawHtml = matchedHtml else {
      return ["ok": false, "fallbackReason": "not_found"]
    }

    let assignedPort: UInt16
    do {
      assignedPort = try await ensureListenerStarted()
    } catch {
      return ["ok": false, "fallbackReason": "listener_failed"]
    }

    let token = Self.generateToken()
    let enhanced = Self.prepareEntryHtml(rawHtml, token: token, dark: dark)
    let session = SpaceSession(
      token: token,
      accountId: cleanAcc,
      slug: cleanSlug,
      hostMuse: cleanHost,
      spaceId: cleanSpaceId,
      dark: dark,
      resolvedRootPrefix: matchedPrefix,
      entryHtml: Data(enhanced.utf8),
      entrySource: matchedSource,
      createdAt: Date()
    )

    lock.lock()
    sessions[token] = session
    fetchers[token] = fetcher
    sessionOrder.removeAll { $0 == token }
    sessionOrder.append(token)
    while sessionOrder.count > maxSessions {
      let oldest = sessionOrder.removeFirst()
      sessions.removeValue(forKey: oldest)
      fetchers.removeValue(forKey: oldest)
      purgeCacheLocked(tokenPrefix: "\(oldest)|")
    }
    lock.unlock()

    let localUrl = "http://127.0.0.1:\(assignedPort)/s/\(token)/"
    return [
      "ok": true,
      "localUrl": localUrl,
      "token": token,
      "source": matchedSource,
      "port": Int(assignedPort),
    ]
  }

  func closeSession(token: String) {
    let clean = token.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    lock.lock()
    sessions.removeValue(forKey: clean)
    fetchers.removeValue(forKey: clean)
    sessionOrder.removeAll { $0 == clean }
    purgeCacheLocked(tokenPrefix: "\(clean)|")
    lock.unlock()
  }

  // MARK: - Loopback NWListener

  private func ensureListenerStarted() async throws -> UInt16 {
    lock.lock()
    if listener != nil, port > 0, listenerReady {
      let currentPort = port
      lock.unlock()
      return currentPort
    }
    if let inFlight = startingListenerTask {
      lock.unlock()
      return try await inFlight.value
    }
    let staleListener: NWListener?
    if let existing = listener, !listenerReady {
      staleListener = existing
      listener = nil
      listenerReady = false
      port = 0
    } else {
      staleListener = nil
    }
    let startup = Task<UInt16, Error> { [weak self] in
      guard let self else {
        throw NSError(domain: "MuseSpaceLocalServer", code: 500, userInfo: [NSLocalizedDescriptionKey: "Server released"])
      }
      let params = NWParameters.tcp
      params.allowLocalEndpointReuse = true
      params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
      let nwListener = try NWListener(using: params)

      return try await withCheckedThrowingContinuation { continuation in
        let stateLock = NSLock()
        var resumed = false
        let finish: (Result<UInt16, Error>) -> Void = { result in
          stateLock.lock()
          guard !resumed else {
            stateLock.unlock()
            return
          }
          resumed = true
          stateLock.unlock()
          switch result {
          case .success(let value): continuation.resume(returning: value)
          case .failure(let err): continuation.resume(throwing: err)
          }
        }

        nwListener.stateUpdateHandler = { [weak self, weak nwListener] state in
          guard let self else { return }
          switch state {
          case .ready:
            if let assigned = nwListener?.port?.rawValue, assigned > 0 {
              self.lock.lock()
              self.listener = nwListener
              self.listenerReady = true
              self.port = assigned
              self.lock.unlock()
              finish(.success(assigned))
            } else {
              nwListener?.cancel()
              finish(.failure(NSError(domain: "MuseSpaceLocalServer", code: 500, userInfo: [NSLocalizedDescriptionKey: "Loopback port unavailable"])))
            }
          case .waiting(_):
            self.lock.lock()
            if self.listener === nwListener {
              self.listenerReady = false
            }
            self.lock.unlock()
          case .failed(let err):
            self.lock.lock()
            if self.listener === nwListener {
              self.listener = nil
              self.listenerReady = false
              self.port = 0
            }
            self.lock.unlock()
            nwListener?.cancel()
            finish(.failure(err))
          case .cancelled:
            self.lock.lock()
            if self.listener === nwListener {
              self.listener = nil
              self.listenerReady = false
              self.port = 0
            }
            self.lock.unlock()
            finish(.failure(NSError(domain: "MuseSpaceLocalServer", code: 499, userInfo: [NSLocalizedDescriptionKey: "Loopback listener cancelled"])))
          default:
            break
          }
        }

        nwListener.newConnectionHandler = { [weak self] connection in
          self?.handleConnection(connection)
        }

        nwListener.start(queue: self.queue)

        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 5.0) {
          stateLock.lock()
          let timedOut = !resumed
          stateLock.unlock()
          guard timedOut else { return }
          nwListener.cancel()
          finish(.failure(NSError(domain: "MuseSpaceLocalServer", code: 504, userInfo: [NSLocalizedDescriptionKey: "Loopback listener timed out"])))
        }
      }
    }
    startingListenerTask = startup
    lock.unlock()
    staleListener?.cancel()

    do {
      let readyPort = try await startup.value
      lock.lock()
      startingListenerTask = nil
      lock.unlock()
      return readyPort
    } catch {
      lock.lock()
      startingListenerTask = nil
      lock.unlock()
      throw error
    }
  }

  // MARK: - HTTP/1.1 Connection Handling

  private func handleConnection(_ connection: NWConnection) {
    connection.start(queue: queue)
    let doneLock = NSLock()
    var finished = false
    let watchdog = DispatchWorkItem { [weak connection] in
      doneLock.lock()
      let shouldCancel = !finished
      finished = true
      doneLock.unlock()
      if shouldCancel { connection?.cancel() }
    }
    queue.asyncAfter(deadline: .now() + 15.0, execute: watchdog)

    readHttpRequest(on: connection, buffer: Data()) { [weak self] request in
      watchdog.cancel()
      doneLock.lock()
      guard !finished else {
        doneLock.unlock()
        return
      }
      finished = true
      doneLock.unlock()

      guard let self else {
        connection.cancel()
        return
      }
      guard let request else {
        self.sendResponse(
          on: connection,
          status: 400,
          statusText: "Bad Request",
          contentType: "text/plain; charset=utf-8",
          body: Data("Bad Request".utf8),
          headOnly: false
        )
        return
      }
      Task {
        await self.routeRequest(request, on: connection)
      }
    }
  }

  private struct ParsedHttpRequest {
    let method: String
    let target: String
    let headers: [String: String]
    let body: Data
  }

  private func readHttpRequest(
    on connection: NWConnection,
    buffer: Data,
    completion: @escaping (ParsedHttpRequest?) -> Void
  ) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
      guard let self else { completion(nil); return }
      if error != nil { completion(nil); return }
      var next = buffer
      if let data, !data.isEmpty {
        next.append(data)
      }
      let separator = Data("\r\n\r\n".utf8)
      if let headerRange = next.range(of: separator) {
        let headerData = next.subdata(in: 0..<headerRange.lowerBound)
        let headerStr = String(decoding: headerData, as: UTF8.self)
        let lines = headerStr.components(separatedBy: "\r\n")
        guard let requestLine = lines.first else { completion(nil); return }
        let parts = requestLine.split(separator: " ", omittingEmptySubsequences: true)
        guard parts.count >= 2 else { completion(nil); return }
        let method = String(parts[0]).uppercased()
        let target = String(parts[1])
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
          guard let colon = line.firstIndex(of: ":") else { continue }
          let key = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
          let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
          headers[key] = value
        }
        let contentLength = Int(headers["content-length"] ?? "0") ?? 0
        if contentLength < 0 || contentLength > self.maxRequestBodyBytes {
          completion(nil)
          return
        }
        let bodyStart = headerRange.upperBound
        let availableBody = next.count - bodyStart
        if availableBody >= contentLength || isComplete {
          let end = min(next.count, bodyStart + contentLength)
          let body = contentLength > 0 && end > bodyStart ? next.subdata(in: bodyStart..<end) : Data()
          completion(ParsedHttpRequest(method: method, target: target, headers: headers, body: body))
          return
        }
      } else if next.count > 65536 || isComplete {
        completion(nil)
        return
      }
      self.readHttpRequest(on: connection, buffer: next, completion: completion)
    }
  }

  private func routeRequest(_ req: ParsedHttpRequest, on connection: NWConnection) async {
    if req.method == "OPTIONS" {
      sendResponse(
        on: connection,
        status: 204,
        statusText: "No Content",
        contentType: "text/plain",
        body: Data(),
        headOnly: false
      )
      return
    }

    let rawTarget = req.target
    if rawTarget.contains("\0") {
      sendResponse(on: connection, status: 400, statusText: "Bad Request", contentType: "text/plain", body: Data("Invalid path".utf8), headOnly: req.method == "HEAD")
      return
    }

    let pathPart: String
    let queryPart: String
    if let qIdx = rawTarget.firstIndex(of: "?") {
      pathPart = String(rawTarget[..<qIdx])
      queryPart = String(rawTarget[qIdx...])
    } else {
      pathPart = rawTarget
      queryPart = ""
    }

    // Authenticate via `/s/<token>/...` path prefix, `Referer` containing `/s/<token>/`, OR cookie `hermes_space_tok`.
    var token = ""
    var subpath = ""
    if let match = Self.extractTokenAndSubpath(fromPath: pathPart) {
      token = match.token
      subpath = match.subpath
    } else if let ref = req.headers["referer"], let refToken = Self.extractTokenFromReferer(ref) {
      token = refToken
      subpath = pathPart.hasPrefix("/") ? String(pathPart.dropFirst()) : pathPart
    } else if let cookieHeader = req.headers["cookie"], let cookieToken = Self.extractTokenFromCookie(cookieHeader) {
      token = cookieToken
      subpath = pathPart.hasPrefix("/") ? String(pathPart.dropFirst()) : pathPart
    }

    lock.lock()
    let session = sessions[token]
    let fetcher = fetchers[token]
    lock.unlock()

    guard let session, let fetcher else {
      sendResponse(on: connection, status: 403, statusText: "Forbidden", contentType: "text/plain; charset=utf-8", body: Data("Forbidden".utf8), headOnly: req.method == "HEAD")
      return
    }

    // Decode check for path traversal.
    let decodedCheck = subpath.removingPercentEncoding ?? subpath
    if decodedCheck.contains("\0") || decodedCheck.split(separator: "/").contains("..") {
      sendResponse(on: connection, status: 400, statusText: "Bad Request", contentType: "text/plain; charset=utf-8", body: Data("Bad path".utf8), headOnly: req.method == "HEAD")
      return
    }

    let headOnly = (req.method == "HEAD")
    let isRead = (req.method == "GET" || headOnly)
    let normalizedSub = Self.normalizeSubpath(subpath, slug: session.slug)

    let sessionCookieHeader = "Set-Cookie: hermes_space_tok=\(token); Path=/; HttpOnly; SameSite=Lax"
    if isRead && (normalizedSub.isEmpty || normalizedSub == "index.html") && queryPart.isEmpty {
      sendWithOptionalRange(
        on: connection,
        contentType: "text/html; charset=utf-8",
        data: session.entryHtml,
        rangeHeader: req.headers["range"],
        extraHeaders: [sessionCookieHeader],
        headOnly: headOnly
      )
      return
    }

    let fullSub = "\(normalizedSub)\(queryPart)"
    let cacheable = isRead && queryPart.isEmpty && Self.isCacheableExtension(normalizedSub)
    let cacheKey = "\(token)|\(normalizedSub)"

    if cacheable {
      lock.lock()
      if var hit = assetCache[cacheKey] {
        hit.lastUsedAt = Date()
        assetCache[cacheKey] = hit
        lock.unlock()
        sendWithOptionalRange(
          on: connection,
          contentType: hit.contentType,
          data: hit.data,
          rangeHeader: req.headers["range"],
          headOnly: headOnly
        )
        return
      }
      lock.unlock()
    }

    let candidates = Self.subresourceCandidates(session: session, subpath: fullSub, isRead: isRead)
    let bodyStr = req.body.isEmpty ? nil : String(data: req.body, encoding: .utf8)
    var lastStatus = 404
    var lastData = Data("Not Found".utf8)
    var lastContentType = "text/plain; charset=utf-8"

    for daemonPath in candidates {
      do {
        let res = try await fetcher(session.accountId, daemonPath, isRead ? "GET" : req.method, isRead ? nil : bodyStr)
        if res.status >= 200 && res.status < 300 {
          let mime = Self.inferContentType(path: normalizedSub, data: res.data)
          if cacheable && res.data.count <= maxSingleCacheItemBytes {
            storeCache(key: cacheKey, data: res.data, contentType: mime)
          }
          sendWithOptionalRange(
            on: connection,
            contentType: mime,
            data: res.data,
            rangeHeader: isRead ? req.headers["range"] : nil,
            headOnly: headOnly
          )
          return
        }
        lastStatus = res.status > 0 ? res.status : 502
        lastData = res.data
        lastContentType = Self.inferContentType(path: normalizedSub, data: res.data)
        if ![400, 404, 405].contains(lastStatus) {
          break
        }
      } catch {
        lastStatus = 502
        lastData = Data(error.localizedDescription.utf8)
        lastContentType = "text/plain; charset=utf-8"
      }
    }

    let acceptHeader = (req.headers["accept"] ?? "").lowercased()
    let lastSegment = normalizedSub.split(separator: "/").last.map(String.init) ?? ""
    if isRead && lastStatus == 404 && acceptHeader.contains("text/html") && !lastSegment.contains(".") {
      sendWithOptionalRange(
        on: connection,
        contentType: "text/html; charset=utf-8",
        data: session.entryHtml,
        rangeHeader: req.headers["range"],
        extraHeaders: [sessionCookieHeader],
        headOnly: headOnly
      )
      return
    }

    sendResponse(
      on: connection,
      status: lastStatus,
      statusText: Self.reasonPhrase(for: lastStatus),
      contentType: lastContentType,
      body: lastData,
      headOnly: headOnly
    )
  }

  private func sendWithOptionalRange(
    on connection: NWConnection,
    contentType: String,
    data: Data,
    rangeHeader: String?,
    extraHeaders: [String] = [],
    headOnly: Bool
  ) {
    let total = data.count
    if let rangeHeader, let range = Self.parseByteRange(rangeHeader, total: total) {
      let slice = range.lowerBound <= range.upperBound ? data.subdata(in: range.lowerBound..<(range.upperBound + 1)) : Data()
      var extra = [
        "Accept-Ranges: bytes",
        "Content-Range: bytes \(range.lowerBound)-\(range.upperBound)/\(total)",
      ]
      extra.append(contentsOf: extraHeaders)
      sendResponse(
        on: connection,
        status: 206,
        statusText: "Partial Content",
        contentType: contentType,
        body: slice,
        extraHeaders: extra,
        headOnly: headOnly
      )
      return
    }
    var extra = ["Accept-Ranges: bytes"]
    extra.append(contentsOf: extraHeaders)
    sendResponse(
      on: connection,
      status: 200,
      statusText: "OK",
      contentType: contentType,
      body: data,
      extraHeaders: extra,
      headOnly: headOnly
    )
  }

  private func sendResponse(
    on connection: NWConnection,
    status: Int,
    statusText: String,
    contentType: String,
    body: Data,
    extraHeaders: [String] = [],
    headOnly: Bool
  ) {
    var lines = [
      "HTTP/1.1 \(status) \(statusText)",
      "Content-Type: \(contentType)",
      "Content-Length: \(body.count)",
      "Access-Control-Allow-Origin: *",
      "Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers: *",
      "Cache-Control: no-cache",
      "Connection: close",
    ]
    lines.append(contentsOf: extraHeaders)
    var payload = Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8)
    if !headOnly && !body.isEmpty {
      payload.append(body)
    }
    let q = self.queue
    connection.send(
      content: payload,
      contentContext: .finalMessage,
      isComplete: true,
      completion: .contentProcessed { sendError in
        if sendError != nil {
          connection.cancel()
          return
        }
        let cleanup = DispatchWorkItem {
          connection.cancel()
        }
        q.asyncAfter(deadline: .now() + 1.5, execute: cleanup)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64) { _, _, _, _ in
          cleanup.cancel()
          connection.cancel()
        }
      }
    )
  }

  // MARK: - Cache Helpers

  private func storeCache(key: String, data: Data, contentType: String) {
    lock.lock()
    defer { lock.unlock() }
    if let old = assetCache.removeValue(forKey: key) {
      assetCacheBytes -= old.data.count
    }
    assetCache[key] = CacheEntry(data: data, contentType: contentType, lastUsedAt: Date())
    assetCacheBytes += data.count
    while assetCacheBytes > maxAssetCacheBytes, let oldest = assetCache.min(by: { $0.value.lastUsedAt < $1.value.lastUsedAt }) {
      assetCacheBytes -= oldest.value.data.count
      assetCache.removeValue(forKey: oldest.key)
    }
  }

  private func purgeCacheLocked(tokenPrefix: String) {
    let keys = assetCache.keys.filter { $0.hasPrefix(tokenPrefix) }
    for key in keys {
      if let removed = assetCache.removeValue(forKey: key) {
        assetCacheBytes -= removed.data.count
      }
    }
    if assetCacheBytes < 0 { assetCacheBytes = 0 }
  }

  // MARK: - Routing & HTML Helpers

  static func entryCandidates(slug: String, hostMuse: String, spaceId: String) -> [(path: String, rootPrefix: String)] {
    var list: [(path: String, rootPrefix: String)] = []
    if !hostMuse.isEmpty {
      let encHost = encodeSegment(hostMuse)
      if !spaceId.isEmpty {
        let encSpace = encodeSegment(spaceId)
        let bundlePrefix = "/peer-spaces/by-id/\(encHost)/\(encSpace)/_bundle/"
        let rootPrefix = "/peer-spaces/by-id/\(encHost)/\(encSpace)/"
        list.append(("/peer-spaces/by-id/\(encHost)/\(encSpace)/_bundle", bundlePrefix))
        list.append(("/peer-spaces/by-id/\(encHost)/\(encSpace)/_bundle/index.html", bundlePrefix))
        list.append(("/peer-spaces/by-id/\(encHost)/\(encSpace)/export.html", rootPrefix))
        list.append(("/peer-spaces/by-id/\(encHost)/\(encSpace)/", rootPrefix))
      }
      if !slug.isEmpty {
        let encSlug = encodeSegment(slug)
        let prefix = "/peer-spaces/\(encHost)/\(encSlug)/"
        list.append((prefix, prefix))
      }
    } else if !slug.isEmpty {
      let encSlug = encodeSegment(slug)
      let buildPrefix = "/fs/raw/workspace/ts-spaces/\(encSlug)/.space-build/"
      let distPrefix = "/fs/raw/workspace/ts-spaces/\(encSlug)/dist/"
      let tsPrefix = "/fs/raw/workspace/ts-spaces/\(encSlug)/"
      let cvmPrefix = "/spaces/cvm/\(encSlug)/"
      let legacyPrefix = "/fs/raw/workspace/spaces/\(encSlug)/"
      list.append(("\(buildPrefix)index.html", buildPrefix))
      list.append(("\(distPrefix)index.html", distPrefix))
      list.append(("\(tsPrefix)index.html", tsPrefix))
      list.append(("/spaces/\(encSlug)/export.html", cvmPrefix))
      list.append(("\(legacyPrefix)index.html", legacyPrefix))
      list.append((cvmPrefix, cvmPrefix))
    }
    return list
  }

  static func subresourceCandidates(session: SpaceSession, subpath: String, isRead: Bool) -> [String] {
    let clean = subpath.hasPrefix("/") ? String(subpath.dropFirst()) : subpath
    guard !clean.isEmpty else { return [] }
    if clean.hasPrefix("peer-spaces/") || clean.hasPrefix("spaces/cvm/") || clean.hasPrefix("fs/raw/") {
      return ["/\(clean)"]
    }
    var out: [String] = []
    func pushUnique(_ value: String) {
      if !out.contains(value) { out.append(value) }
    }
    if !session.hostMuse.isEmpty {
      let encHost = encodeSegment(session.hostMuse)
      if !session.spaceId.isEmpty {
        let encSpace = encodeSegment(session.spaceId)
        if isRead {
          pushUnique("/peer-spaces/by-id/\(encHost)/\(encSpace)/_bundle/\(clean)")
          pushUnique("/peer-spaces/by-id/\(encHost)/\(encSpace)/\(clean)")
        } else {
          pushUnique("/peer-spaces/by-id/\(encHost)/\(encSpace)/\(clean)")
        }
      }
      if !session.slug.isEmpty {
        pushUnique("/peer-spaces/\(encHost)/\(encodeSegment(session.slug))/\(clean)")
      }
    } else if !session.slug.isEmpty {
      let encSlug = encodeSegment(session.slug)
      if isRead {
        if !session.resolvedRootPrefix.isEmpty {
          pushUnique("\(session.resolvedRootPrefix)\(clean)")
        }
        pushUnique("/fs/raw/workspace/ts-spaces/\(encSlug)/.space-build/\(clean)")
        pushUnique("/fs/raw/workspace/ts-spaces/\(encSlug)/dist/\(clean)")
        pushUnique("/fs/raw/workspace/ts-spaces/\(encSlug)/\(clean)")
        pushUnique("/fs/raw/workspace/spaces/\(encSlug)/\(clean)")
      }
      pushUnique("/spaces/cvm/\(encSlug)/\(clean)")
    }
    return out
  }

  private static func encodeSegment(_ raw: String) -> String {
    raw.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? raw
  }

  private static func normalizeSubpath(_ raw: String, slug: String) -> String {
    var s = raw.hasPrefix("/") ? String(raw.dropFirst()) : raw
    if s.hasPrefix("./") { s = String(s.dropFirst(2)) }
    if !slug.isEmpty {
      let cvmPrefix = "spaces/cvm/\(slug)/"
      if s.hasPrefix(cvmPrefix) {
        s = String(s.dropFirst(cvmPrefix.count))
      }
      let encCvmPrefix = "spaces/cvm/\(encodeSegment(slug))/"
      if s.hasPrefix(encCvmPrefix) {
        s = String(s.dropFirst(encCvmPrefix.count))
      }
    }
    return s
  }

  private static func extractTokenAndSubpath(fromPath path: String) -> (token: String, subpath: String)? {
    guard path.hasPrefix("/s/") else { return nil }
    let rest = path.dropFirst(3)
    if let slash = rest.firstIndex(of: "/") {
      let tok = String(rest[..<slash])
      let sub = String(rest[rest.index(after: slash)...])
      return tok.isEmpty ? nil : (tok, sub)
    }
    let tok = String(rest)
    return tok.isEmpty ? nil : (tok, "")
  }

  private static func extractTokenFromReferer(_ referer: String) -> String? {
    guard let url = URL(string: referer),
          url.host == "127.0.0.1",
          let parsed = extractTokenAndSubpath(fromPath: url.path) else {
      return nil
    }
    return parsed.token
  }

  private static func extractTokenFromCookie(_ cookieHeader: String) -> String? {
    let parts = cookieHeader.split(separator: ";")
    for part in parts {
      let trimmed = part.trimmingCharacters(in: .whitespacesAndNewlines)
      if trimmed.hasPrefix("hermes_space_tok=") {
        let value = String(trimmed.dropFirst("hermes_space_tok=".count)).trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? nil : value
      }
    }
    return nil
  }

  private static func isUncompiledSourceHtml(_ text: String) -> Bool {
    if text.lowercased().contains("/@vite/client") {
      return true
    }
    return text.range(
      of: "<script[^>]+src=[\"'][^\"']*\\.(?:tsx|ts|jsx)(?:[?#][^\"']*)?[\"']",
      options: [.regularExpression, .caseInsensitive]
    ) != nil
  }

  private static func looksLikeHtmlDocument(_ text: String) -> Bool {
    let sample = text.prefix(2048).lowercased()
    return sample.contains("<!doctype html")
      || sample.contains("<html")
      || sample.contains("<head")
      || sample.contains("<body")
      || sample.contains("<div")
      || sample.contains("<script")
  }

  private static func isShellOrCvmWrapper(_ text: String) -> Bool {
    let lower = text.lowercased()
    return lower.contains("data-hatch-cvm-bundle")
      || lower.contains("cvm-bootstrap:install-bundle")
      || lower.contains("cvm-inner:document-ready")
      || lower.contains("/api/hatch/cvm-frame")
      || lower.contains("/_next/static/")
      || lower.contains("__next_f")
  }

  private static func requiresHostBridge(_ text: String) -> Bool {
    let lower = text.lowercased()
    return lower.contains("window.parent.postmessage")
      || lower.contains("parent.postmessage")
      || lower.contains("cvm-bridge:init-port")
      || lower.contains("/_actions/")
  }

  private static func prepareEntryHtml(_ rawHtml: String, token: String, dark: Bool) -> String {
    let bg = dark ? "#0b101b" : "#ffffff"
    let fg = dark ? "#f3f4f6" : "#111827"
    let hasColorSchemeMeta = rawHtml.range(
      of: "<meta[^>]+name=[\"']color-scheme[\"']",
      options: [.regularExpression, .caseInsensitive]
    ) != nil
    let colorSchemeCss = hasColorSchemeMeta ? "" : ":root{color-scheme:\(dark ? "dark" : "light");}"
    let baseTag = "<base href=\"/s/\(token)/\" />"
    let viewport = "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=3,viewport-fit=cover,user-scalable=yes\" />"
    let css = "<style id=\"__hermes_local_space_css\">\(colorSchemeCss)*,*::before,*::after{box-sizing:border-box;}html{min-height:100%;height:auto;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;}body{margin:0;min-height:100%;overflow-x:hidden;--bottom-padding:env(safe-area-inset-bottom,0px);padding-bottom:max(16px,env(safe-area-inset-bottom));background:\(bg);color:\(fg);}img,video,svg,canvas{max-width:100%;}img,video{height:auto;}table,pre{max-width:100%;overflow-x:auto;}</style>"
    let script = """
    <script>(function(){
      function post(obj){try{if(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.museBrowserBridge){window.webkit.messageHandlers.museBrowserBridge.postMessage(obj);}}catch(_){}}
      var sentReady=false;
      var readyObserver=null;
      function hasContent(){
        try{
          if(!document.body)return false;
          var txt=(document.body.innerText||'').trim();
          if(txt.length>0)return true;
          return Boolean(document.body.querySelector('canvas,svg,img,video,audio,iframe,input,button,table,main,section'));
        }catch(_){return false;}
      }
      function notifyReady(){
        if(!sentReady&&hasContent()){
          sentReady=true;
          if(readyObserver){try{readyObserver.disconnect();}catch(_){}readyObserver=null;}
          post({type:'space_content_ready',localProxy:true});
        }
      }
      if(document.readyState!=='loading')notifyReady();
      document.addEventListener('DOMContentLoaded',notifyReady,{once:true});
      try{
        var obsTarget=document.body||document.documentElement;
        if(obsTarget&&typeof MutationObserver==='function'&&!sentReady){
          readyObserver=new MutationObserver(notifyReady);
          readyObserver.observe(obsTarget,{childList:true,subtree:true});
        }
      }catch(_){}
      window.addEventListener('load',function(){
        notifyReady();
        setTimeout(function(){
          if(!sentReady&&!hasContent()){
            post({type:'space_local_needs_compat'});
          }else{
            notifyReady();
          }
        },2200);
      },{once:true});
      setTimeout(notifyReady,350);
      setTimeout(notifyReady,950);
      window.open=function(u){if(u&&typeof u==='string'&&/^https?:/i.test(u)){post({type:'space_open_url',url:u});}return null;};
      document.addEventListener('click',function(ev){
        try{
          var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;
          if(!a)return;
          var href=(a.getAttribute('href')||'').trim();
          if(/^https?:\\/\\//i.test(href)&&href.indexOf('http://127.0.0.1:')!==0){
            ev.preventDefault();
            post({type:'space_open_url',url:href});
          }
        }catch(_){}
      },false);
    })();</script>
    """

    let cleaned = rawHtml.replacingOccurrences(
      of: "<meta[^>]+name=[\"']viewport[\"'][^>]*>",
      with: "",
      options: [.regularExpression, .caseInsensitive]
    )
    let injectedHead = "\(baseTag)\(viewport)\(css)"
    if let headRange = cleaned.range(of: "<head[^>]*>", options: [.regularExpression, .caseInsensitive]) {
      var out = cleaned
      out.insert(contentsOf: injectedHead, at: headRange.upperBound)
      if let bodyClose = out.range(of: "</body>", options: [.backwards, .caseInsensitive]) {
        out.insert(contentsOf: script, at: bodyClose.lowerBound)
      } else {
        out.append(script)
      }
      return out
    }
    return "<!doctype html><html><head><meta charset=\"utf-8\" />\(injectedHead)</head><body>\(cleaned)\(script)</body></html>"
  }

  private static func parseByteRange(_ header: String, total: Int) -> ClosedRange<Int>? {
    guard total > 0 else { return nil }
    let trimmed = header.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard trimmed.hasPrefix("bytes=") else { return nil }
    let spec = trimmed.dropFirst(6).split(separator: ",", maxSplits: 1).first.map(String.init) ?? ""
    let bounds = spec.split(separator: "-", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    guard bounds.count == 2 else { return nil }
    if bounds[0].isEmpty {
      guard let suffix = Int(bounds[1]), suffix > 0 else { return nil }
      let start = max(0, total - suffix)
      return start...(total - 1)
    }
    guard let start = Int(bounds[0]), start >= 0, start < total else { return nil }
    if bounds[1].isEmpty {
      return start...(total - 1)
    }
    guard let endRaw = Int(bounds[1]), endRaw >= start else { return nil }
    return start...min(endRaw, total - 1)
  }

  private static func isCacheableExtension(_ path: String) -> Bool {
    let lower = path.lowercased()
    let exts = [".js", ".mjs", ".css", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico", ".woff", ".woff2", ".ttf", ".mp3", ".m4a", ".wav", ".ogg", ".mp4", ".webm", ".wasm", ".map"]
    return exts.contains { lower.hasSuffix($0) }
  }

  private static func inferContentType(path: String, data: Data) -> String {
    let lower = path.lowercased()
    if lower.hasSuffix(".html") || lower.hasSuffix(".htm") { return "text/html; charset=utf-8" }
    if lower.hasSuffix(".js") || lower.hasSuffix(".mjs") { return "application/javascript; charset=utf-8" }
    if lower.hasSuffix(".css") { return "text/css; charset=utf-8" }
    if lower.hasSuffix(".json") { return "application/json; charset=utf-8" }
    if lower.hasSuffix(".svg") { return "image/svg+xml" }
    if lower.hasSuffix(".png") { return "image/png" }
    if lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") { return "image/jpeg" }
    if lower.hasSuffix(".webp") { return "image/webp" }
    if lower.hasSuffix(".gif") { return "image/gif" }
    if lower.hasSuffix(".ico") { return "image/x-icon" }
    if lower.hasSuffix(".woff2") { return "font/woff2" }
    if lower.hasSuffix(".woff") { return "font/woff" }
    if lower.hasSuffix(".ttf") { return "font/ttf" }
    if lower.hasSuffix(".mp3") { return "audio/mpeg" }
    if lower.hasSuffix(".m4a") { return "audio/mp4" }
    if lower.hasSuffix(".wav") { return "audio/wav" }
    if lower.hasSuffix(".ogg") { return "audio/ogg" }
    if lower.hasSuffix(".mp4") { return "video/mp4" }
    if lower.hasSuffix(".webm") { return "video/webm" }
    if lower.hasSuffix(".wasm") { return "application/wasm" }
    if lower.hasSuffix(".txt") || lower.hasSuffix(".md") { return "text/plain; charset=utf-8" }

    let b = [UInt8](data.prefix(16))
    if b.count >= 4, b[0] == 0x89, b[1] == 0x50, b[2] == 0x4E, b[3] == 0x47 { return "image/png" }
    if b.count >= 3, b[0] == 0xFF, b[1] == 0xD8, b[2] == 0xFF { return "image/jpeg" }
    if b.count >= 12, b[0] == 0x52, b[1] == 0x49, b[2] == 0x46, b[3] == 0x46, b[8] == 0x57, b[9] == 0x45, b[10] == 0x42, b[11] == 0x50 { return "image/webp" }
    if b.count >= 3, b[0] == 0x49, b[1] == 0x44, b[2] == 0x33 { return "audio/mpeg" }
    if b.count >= 8, b[4] == 0x66, b[5] == 0x74, b[6] == 0x79, b[7] == 0x70 { return "video/mp4" }
    if b.count >= 4, b[0] == 0x00, b[1] == 0x61, b[2] == 0x73, b[3] == 0x6D { return "application/wasm" }
    if let head = String(data: data.prefix(256), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
      if head.hasPrefix("<!doctype html") || head.hasPrefix("<html") { return "text/html; charset=utf-8" }
      if head.hasPrefix("{") || head.hasPrefix("[") { return "application/json; charset=utf-8" }
      if head.hasPrefix("<svg") { return "image/svg+xml" }
    }
    return "application/octet-stream"
  }

  private static func reasonPhrase(for status: Int) -> String {
    switch status {
    case 200: return "OK"
    case 204: return "No Content"
    case 206: return "Partial Content"
    case 400: return "Bad Request"
    case 403: return "Forbidden"
    case 404: return "Not Found"
    case 502: return "Bad Gateway"
    case 503: return "Service Unavailable"
    default: return "OK"
    }
  }

  private static func generateToken() -> String {
    var bytes = [UInt8](repeating: 0, count: 16)
    let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    if status != errSecSuccess {
      return UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }
    return bytes.map { String(format: "%02x", $0) }.joined()
  }
}
