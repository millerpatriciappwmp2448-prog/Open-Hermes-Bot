import Foundation
import Network

public enum HermesProxySettings {
  public static let enabledKey = "hermes.native.proxy.enabled"
  public static let schemeKey = "hermes.native.proxy.scheme"
  public static let hostKey = "hermes.native.proxy.host"
  public static let portKey = "hermes.native.proxy.port"
  public static let usernameKey = "hermes.native.proxy.username"
  public static let passwordKey = "hermes.native.proxy.password"

  public static func save(_ config: [String: Any]) {
    let defaults = UserDefaults.standard
    let enabled = (config["enabled"] as? Bool) ?? false
    let scheme = ((config["scheme"] as? String) ?? "http").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let host = ((config["host"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port: Int = {
      if let intVal = config["port"] as? Int { return intVal }
      if let dblVal = config["port"] as? Double, dblVal.isFinite, dblVal >= 0, dblVal <= 65535 {
        return Int(dblVal)
      }
      return 0
    }()
    let username = (config["username"] as? String) ?? ""
    let password = (config["password"] as? String) ?? ""
    defaults.set(enabled && !host.isEmpty && port >= 1 && port <= 65535, forKey: enabledKey)
    defaults.set(scheme == "socks5" ? "socks5" : "http", forKey: schemeKey)
    defaults.set(host, forKey: hostKey)
    defaults.set(port, forKey: portKey)
    defaults.set(username, forKey: usernameKey)
    defaults.set(password, forKey: passwordKey)
  }

  public static func signature() -> String {
    let defaults = UserDefaults.standard
    guard defaults.bool(forKey: enabledKey) else { return "" }
    let host = (defaults.string(forKey: hostKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port = defaults.integer(forKey: portKey)
    guard !host.isEmpty, port >= 1, port <= 65535 else { return "" }
    let scheme = (defaults.string(forKey: schemeKey) ?? "http").lowercased()
    let username = defaults.string(forKey: usernameKey) ?? ""
    let password = defaults.string(forKey: passwordKey) ?? ""
    return "\(scheme)|\(host)|\(port)|\(username)|\(password)"
  }

  @available(iOS 17.0, *)
  public static func configurations() -> [ProxyConfiguration] {
    let defaults = UserDefaults.standard
    guard defaults.bool(forKey: enabledKey) else { return [] }
    let host = (defaults.string(forKey: hostKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let port = defaults.integer(forKey: portKey)
    guard !host.isEmpty, port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else { return [] }
    let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: nwPort)
    let scheme = (defaults.string(forKey: schemeKey) ?? "http").lowercased()
    var proxy = scheme == "socks5" ? ProxyConfiguration(socksv5Proxy: endpoint) : ProxyConfiguration(httpCONNECTProxy: endpoint)
    let username = defaults.string(forKey: usernameKey) ?? ""
    let password = defaults.string(forKey: passwordKey) ?? ""
    if !username.isEmpty {
      proxy.applyCredential(username: username, password: password)
    }
    return [proxy]
  }
}
