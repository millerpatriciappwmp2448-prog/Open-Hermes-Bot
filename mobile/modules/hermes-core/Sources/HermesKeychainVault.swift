import Foundation
import Security

public enum HermesKeychainVault {
  public static func save(service: String, account: String, data: Data) -> Bool {
    let base: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    let updateAttrs: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
    ]
    let updated = SecItemUpdate(base as CFDictionary, updateAttrs as CFDictionary)
    if updated == errSecSuccess { return true }
    if updated == errSecInteractionNotAllowed { return false }
    if updated != errSecItemNotFound {
      SecItemDelete(base as CFDictionary)
    }
    var item = base
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
  }

  public static func loadData(service: String, account: String) -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
      return nil
    }
    return data
  }

  public static func loadString(service: String, account: String) -> String? {
    guard let data = loadData(service: service, account: account) else { return nil }
    return String(data: data, encoding: .utf8)
  }

  public static func delete(service: String, account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)
  }

  public static func encodeCookies(_ cookies: [HTTPCookie]) throws -> Data {
    let rows: [[String: Any]] = cookies.map { cookie in
      var row: [String: Any] = [
        "name": cookie.name,
        "value": cookie.value,
        "domain": cookie.domain,
        "path": cookie.path,
        "secure": cookie.isSecure,
      ]
      if let expires = cookie.expiresDate { row["expires"] = expires.timeIntervalSince1970 }
      return row
    }
    return try JSONSerialization.data(withJSONObject: rows)
  }

  public static func decodeCookies(from stored: String) -> [HTTPCookie]? {
    guard let data = stored.data(using: .utf8),
          let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
      return nil
    }
    return rows.compactMap { row -> HTTPCookie? in
      guard let name = row["name"] as? String,
            let value = row["value"] as? String,
            let domain = row["domain"] as? String else { return nil }
      var properties: [HTTPCookiePropertyKey: Any] = [
        .domain: domain,
        .path: row["path"] as? String ?? "/",
        .name: name,
        .value: value,
      ]
      if let secure = row["secure"] as? Bool, secure { properties[.secure] = "TRUE" }
      if let expires = row["expires"] as? Double { properties[.expires] = Date(timeIntervalSince1970: expires) }
      return HTTPCookie(properties: properties)
    }
  }

  public static func cookieHeader(
    _ cookies: [HTTPCookie],
    host: String,
    path: String,
    aliasDomainMatch: ((_ normalizedHost: String, _ cookieDomain: String) -> Bool)? = nil
  ) -> String? {
    let normalizedHost = host.lowercased()
    let normalizedPath = path.isEmpty ? "/" : path
    let now = Date()
    let pairs = cookies.filter { cookie in
      let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      let domainMatches = normalizedHost == domain
        || (cookie.domain.hasPrefix(".") && normalizedHost.hasSuffix(".\(domain)"))
        || (aliasDomainMatch?(normalizedHost, domain) == true)
      let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
      let pathMatches = normalizedPath == cookiePath
        || (normalizedPath.hasPrefix(cookiePath) && (cookiePath.hasSuffix("/") || normalizedPath.dropFirst(cookiePath.count).first == "/"))
      let isUnexpired = cookie.expiresDate.map { $0 > now } ?? true
      return domainMatches && pathMatches && isUnexpired
    }.sorted { $0.path.count > $1.path.count }.map { "\($0.name)=\($0.value)" }
    return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
  }
}
