import CryptoKit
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

  public static func normalizedCookieDomain(_ domain: String) -> String {
    domain
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .lowercased()
      .trimmingCharacters(in: CharacterSet(charactersIn: "."))
  }

  public static func deduplicatedCookies(_ cookies: [HTTPCookie]) -> [HTTPCookie] {
    var orderedKeys: [String] = []
    var byKey: [String: HTTPCookie] = [:]
    for cookie in cookies {
      let path = cookie.path.isEmpty ? "/" : cookie.path
      let key = "\(cookie.name)|\(normalizedCookieDomain(cookie.domain))|\(path)"
      guard let existing = byKey[key] else {
        orderedKeys.append(key)
        byKey[key] = cookie
        continue
      }
      let existingVal = existing.value.trimmingCharacters(in: .whitespacesAndNewlines)
      let incomingVal = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
      if existingVal.isEmpty && !incomingVal.isEmpty {
        byKey[key] = cookie
        continue
      }
      if !incomingVal.isEmpty {
        let existingExp = existing.expiresDate?.timeIntervalSince1970 ?? 0
        let incomingExp = cookie.expiresDate?.timeIntervalSince1970 ?? 0
        if incomingExp > existingExp {
          byKey[key] = cookie
        } else if incomingExp == existingExp {
          let existingHasDot = existing.domain.hasPrefix(".")
          let incomingHasDot = cookie.domain.hasPrefix(".")
          if !incomingHasDot || existingHasDot {
            byKey[key] = cookie
          }
        }
      }
    }
    return orderedKeys.compactMap { byKey[$0] }
  }

  public static func tokenFingerprint(_ value: String) -> String {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "" }
    return SHA256.hash(data: Data(trimmed.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  public static func recordSupersededToken(defaultsKey: String, oldValue: String?, currentValue: String?) {
    let currentHash = tokenFingerprint(currentValue ?? "")
    let oldHash = tokenFingerprint(oldValue ?? "")
    var list = UserDefaults.standard.stringArray(forKey: defaultsKey) ?? []
    let originalCount = list.count
    if !currentHash.isEmpty {
      list.removeAll { $0 == currentHash }
    }
    if !oldHash.isEmpty && oldHash != currentHash && !list.contains(oldHash) {
      list.append(oldHash)
    }
    if list.count > 8 {
      list = Array(list.suffix(8))
    }
    if list.count != originalCount || !oldHash.isEmpty || !currentHash.isEmpty {
      UserDefaults.standard.set(list, forKey: defaultsKey)
    }
  }

  public static func isSupersededToken(defaultsKey: String, value: String) -> Bool {
    let hash = tokenFingerprint(value)
    guard !hash.isEmpty else { return false }
    guard let list = UserDefaults.standard.stringArray(forKey: defaultsKey) else { return false }
    return list.contains(hash)
  }

  public static func clearSupersededTokens(defaultsKey: String) {
    UserDefaults.standard.removeObject(forKey: defaultsKey)
  }

  public static func encodeCookies(_ cookies: [HTTPCookie]) throws -> Data {
    let unique = deduplicatedCookies(cookies)
    let rows: [[String: Any]] = unique.map { cookie in
      var row: [String: Any] = [
        "name": cookie.name,
        "value": cookie.value,
        "domain": cookie.domain,
        "path": cookie.path,
        "secure": cookie.isSecure,
        "httpOnly": cookie.isHTTPOnly,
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
    let matched = cookies.filter { cookie in
      let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
      let domainMatches = normalizedHost == domain
        || (cookie.domain.hasPrefix(".") && normalizedHost.hasSuffix(".\(domain)"))
        || (aliasDomainMatch?(normalizedHost, domain) == true)
      let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
      let pathMatches = normalizedPath == cookiePath
        || (normalizedPath.hasPrefix(cookiePath) && (cookiePath.hasSuffix("/") || normalizedPath.dropFirst(cookiePath.count).first == "/"))
      let isUnexpired = cookie.expiresDate.map { $0 > now } ?? true
      return domainMatches && pathMatches && isUnexpired
    }.sorted { $0.path.count > $1.path.count }
    var orderedNames: [String] = []
    var selectedByName: [String: HTTPCookie] = [:]
    for cookie in matched {
      guard let existing = selectedByName[cookie.name] else {
        orderedNames.append(cookie.name)
        selectedByName[cookie.name] = cookie
        continue
      }
      if existing.path.count != cookie.path.count { continue }
      let existingVal = existing.value.trimmingCharacters(in: .whitespacesAndNewlines)
      let incomingVal = cookie.value.trimmingCharacters(in: .whitespacesAndNewlines)
      if existingVal.isEmpty && !incomingVal.isEmpty {
        selectedByName[cookie.name] = cookie
        continue
      }
      guard !incomingVal.isEmpty else { continue }
      let existingExp = existing.expiresDate?.timeIntervalSince1970 ?? 0
      let incomingExp = cookie.expiresDate?.timeIntervalSince1970 ?? 0
      if incomingExp > existingExp {
        selectedByName[cookie.name] = cookie
      } else if incomingExp == existingExp {
        let existingExact = normalizedCookieDomain(existing.domain) == normalizedHost && !existing.domain.hasPrefix(".")
        let incomingExact = normalizedCookieDomain(cookie.domain) == normalizedHost && !cookie.domain.hasPrefix(".")
        if incomingExact || !existingExact {
          selectedByName[cookie.name] = cookie
        }
      }
    }
    let pairs = orderedNames.compactMap { name -> String? in
      guard let cookie = selectedByName[name] else { return nil }
      return "\(cookie.name)=\(cookie.value)"
    }
    return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
  }
}
