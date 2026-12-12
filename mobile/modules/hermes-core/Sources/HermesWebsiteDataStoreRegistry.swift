import Foundation
import WebKit

@MainActor
public enum HermesWebsiteDataStoreRegistry {
  private static var cache: [UUID: WKWebsiteDataStore] = [:]

  public static func store(for identifier: UUID) -> WKWebsiteDataStore {
    if let existing = cache[identifier] {
      if #available(iOS 17.0, *) {
        existing.proxyConfigurations = HermesProxySettings.configurations()
      }
      return existing
    }
    let created = WKWebsiteDataStore(forIdentifier: identifier)
    if #available(iOS 17.0, *) {
      created.proxyConfigurations = HermesProxySettings.configurations()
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
    let configs = HermesProxySettings.configurations()
    for store in cache.values {
      store.proxyConfigurations = configs
    }
  }

  public static func remove(for identifier: UUID) async {
    cache.removeValue(forKey: identifier)
    if #available(iOS 17.0, *) {
      try? await WKWebsiteDataStore.remove(forIdentifier: identifier)
    }
  }
}
