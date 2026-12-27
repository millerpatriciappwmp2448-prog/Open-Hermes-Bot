import Foundation
import Network

public enum HermesNetworkTransport {
  public static func configureEphemeral(
    _ configuration: URLSessionConfiguration,
    timeout: TimeInterval = 30,
    maxConnectionsPerHost: Int? = nil
  ) {
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = timeout
    configuration.multipathServiceType = .handover
    if let maxConnectionsPerHost {
      configuration.httpMaximumConnectionsPerHost = maxConnectionsPerHost
    }
    if #available(iOS 17.0, *) {
      configuration.proxyConfigurations = HermesProxySettings.configurations()
    }
  }

  public static func makeEphemeralSession(
    timeout: TimeInterval = 30,
    maxConnectionsPerHost: Int? = nil,
    delegate: URLSessionDelegate? = nil,
    delegateQueue: OperationQueue? = nil
  ) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configureEphemeral(configuration, timeout: timeout, maxConnectionsPerHost: maxConnectionsPerHost)
    return URLSession(configuration: configuration, delegate: delegate, delegateQueue: delegateQueue)
  }

  public static func isTransientHttpError(_ error: Error) -> Bool {
    let ns = error as NSError
    guard ns.domain == NSURLErrorDomain else { return false }
    switch ns.code {
    case NSURLErrorTimedOut,
         NSURLErrorNetworkConnectionLost,
         NSURLErrorCannotConnectToHost,
         NSURLErrorSecureConnectionFailed,
         NSURLErrorCannotFindHost,
         NSURLErrorDNSLookupFailed:
      return true
    default:
      return false
    }
  }
}

public final class HermesNetworkPathWatcher: @unchecked Sendable {
  private let lock = NSLock()
  private let queue: DispatchQueue
  private var pathMonitor: NWPathMonitor?
  private var lastNetworkSignature: String?
  private var networkProbeWorkItem: DispatchWorkItem?

  public init(label: String) {
    self.queue = DispatchQueue(label: label)
  }

  public static func signature(for path: NWPath) -> String {
    var iface: [String] = []
    if path.usesInterfaceType(.wifi) { iface.append("wifi") }
    if path.usesInterfaceType(.cellular) { iface.append("cell") }
    if path.usesInterfaceType(.wiredEthernet) { iface.append("eth") }
    if path.usesInterfaceType(.other) { iface.append("other") }
    return "\(path.status):\(iface.joined(separator: "+")):exp=\(path.isExpensive):con=\(path.isConstrained)"
  }

  public func start(debounceSeconds: TimeInterval = 0.35, onSatisfiedChange: @escaping @Sendable () -> Void) {
    lock.lock()
    if pathMonitor != nil {
      lock.unlock()
      return
    }
    let monitor = NWPathMonitor()
    pathMonitor = monitor
    lock.unlock()

    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let sig = Self.signature(for: path)
      self.lock.lock()
      let prev = self.lastNetworkSignature
      self.lastNetworkSignature = sig
      guard prev != nil, sig != prev, path.status == .satisfied else {
        self.lock.unlock()
        return
      }
      self.networkProbeWorkItem?.cancel()
      let item = DispatchWorkItem {
        onSatisfiedChange()
      }
      self.networkProbeWorkItem = item
      self.lock.unlock()
      self.queue.asyncAfter(deadline: .now() + debounceSeconds, execute: item)
    }
    monitor.start(queue: queue)
  }

  public func stop() {
    lock.lock()
    networkProbeWorkItem?.cancel()
    networkProbeWorkItem = nil
    pathMonitor?.cancel()
    pathMonitor = nil
    lastNetworkSignature = nil
    lock.unlock()
  }
}

public final class HermesManagedSession: @unchecked Sendable {
  private let lock = NSLock()
  private let session: URLSession
  private var activeTasks = 0
  private var retired = false
  private var invalidated = false

  public init(session: URLSession) {
    self.session = session
  }

  deinit {
    if !invalidated {
      session.finishTasksAndInvalidate()
    }
  }

  public func data(for request: URLRequest) async throws -> (Data, URLResponse)? {
    let acquired = lock.withLock { () -> Bool in
      if retired { return false }
      activeTasks += 1
      return true
    }
    guard acquired else { return nil }
    defer {
      let shouldInvalidate = lock.withLock { () -> Bool in
        activeTasks -= 1
        if retired && activeTasks == 0 && !invalidated {
          invalidated = true
          return true
        }
        return false
      }
      if shouldInvalidate {
        session.finishTasksAndInvalidate()
      }
    }
    return try await session.data(for: request)
  }

  public func makeWebSocketTask(with request: URLRequest) -> URLSessionWebSocketTask? {
    lock.withLock {
      guard !retired else { return nil }
      return session.webSocketTask(with: request)
    }
  }

  public func retire(cancelExisting: Bool = false) {
    let shouldInvalidate = lock.withLock { () -> Bool in
      retired = true
      if activeTasks == 0 && !invalidated {
        invalidated = true
        return true
      }
      return false
    }
    if shouldInvalidate {
      if cancelExisting {
        session.invalidateAndCancel()
      } else {
        session.finishTasksAndInvalidate()
      }
    }
  }
}
