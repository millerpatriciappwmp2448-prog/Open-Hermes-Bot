import Foundation
import Network
import WebKit

@MainActor
public enum HermesWebsiteDataStoreRegistry {
  private static var cache: [UUID: WKWebsiteDataStore] = [:]
  private static var appliedProxySignature: [UUID: String] = [:]

  public static func store(for identifier: UUID) -> WKWebsiteDataStore {
    if let existing = cache[identifier] {
      return existing
    }
    let created = WKWebsiteDataStore(forIdentifier: identifier)
    if #available(iOS 17.0, *) {
      let sig = HermesProxySettings.signature()
      if !sig.isEmpty {
        created.proxyConfigurations = HermesProxySettings.configurations()
      }
      appliedProxySignature[identifier] = sig
    }
    cache[identifier] = created
    return created
  }

  public static func resolveStore(for storeId: String) -> WKWebsiteDataStore {
    if #available(iOS 17.0, *), let identifier = UUID(uuidString: storeId) {
      return store(for: identifier)
    }
    return .default()
  }

  public static func applyProxyToCachedStores() {
    guard #available(iOS 17.0, *) else { return }
    let sig = HermesProxySettings.signature()
    let configs = HermesProxySettings.configurations()
    for (identifier, store) in cache where appliedProxySignature[identifier] != sig {
      store.proxyConfigurations = configs
      appliedProxySignature[identifier] = sig
    }
  }

  public static func remove(for identifier: UUID) async {
    cache.removeValue(forKey: identifier)
    appliedProxySignature.removeValue(forKey: identifier)
    if #available(iOS 17.0, *) {
      try? await WKWebsiteDataStore.remove(forIdentifier: identifier)
    }
  }
}
