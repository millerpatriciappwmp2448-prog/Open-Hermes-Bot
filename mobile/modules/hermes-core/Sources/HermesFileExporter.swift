import Foundation
import QuickLook
import UIKit

private final class HermesQuickLookItem: NSObject, QLPreviewItem {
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

public final class HermesFileExporter: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
  public static let shared = HermesFileExporter()

  private var previewItem: HermesQuickLookItem?
  private var previewCompletion: (([String: Any]) -> Void)?

  private func resolveLocalFileURL(_ fileUri: String) -> URL? {
    let clean = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return nil }
    let resolvedUrl: URL?
    if let parsed = URL(string: clean), parsed.isFileURL {
      resolvedUrl = parsed
    } else if clean.lowercased().hasPrefix("file://") {
      let rawPath = String(clean.dropFirst("file://".count))
      let decoded = rawPath.removingPercentEncoding ?? rawPath
      resolvedUrl = URL(fileURLWithPath: decoded)
    } else if clean.hasPrefix("/") {
      resolvedUrl = URL(fileURLWithPath: clean)
    } else {
      resolvedUrl = nil
    }
    guard let url = resolvedUrl, url.isFileURL, FileManager.default.fileExists(atPath: url.path) else {
      return nil
    }
    return url
  }

  private func finishPreviewOnce(_ payload: [String: Any]) {
    let cb = previewCompletion
    previewCompletion = nil
    previewItem = nil
    cb?(payload)
  }

  @MainActor
  public func shareLocalFile(fileUri: String, completion: @escaping ([String: Any]) -> Void) {
    let clean = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else {
      completion(["ok": false, "completed": false, "activityType": "", "error": "Missing file path."])
      return
    }
    guard let url = resolveLocalFileURL(clean) else {
      completion(["ok": false, "completed": false, "activityType": "", "error": "File does not exist on device."])
      return
    }
    guard let presenter = HermesWebKitUtils.topViewController() else {
      completion(["ok": false, "completed": false, "activityType": "", "error": "No active screen to present share sheet."])
      return
    }

    var didFinish = false
    let finishOnce: ([String: Any]) -> Void = { payload in
      guard !didFinish else { return }
      didFinish = true
      completion(payload)
    }

    let activityVC = UIActivityViewController(activityItems: [url], applicationActivities: nil)
    if let popover = activityVC.popoverPresentationController {
      popover.sourceView = presenter.view
      let bounds = presenter.view?.bounds ?? .zero
      popover.sourceRect = CGRect(x: bounds.midX, y: bounds.midY, width: 1, height: 1)
      popover.permittedArrowDirections = []
    }
    activityVC.completionWithItemsHandler = { activityType, completed, _, error in
      finishOnce([
        "ok": error == nil,
        "completed": completed,
        "activityType": activityType?.rawValue ?? "",
        "error": error?.localizedDescription ?? "",
      ])
    }
    presenter.present(activityVC, animated: true)
  }

  @MainActor
  public func previewLocalFile(fileUri: String, title: String?, completion: @escaping ([String: Any]) -> Void) {
    guard let url = resolveLocalFileURL(fileUri) else {
      completion(["ok": false, "canPreview": false, "dismissed": false, "error": "File does not exist on device."])
      return
    }
    guard QLPreviewController.canPreview(url as NSURL) else {
      completion(["ok": false, "canPreview": false, "dismissed": false, "error": "This file format cannot be previewed natively."])
      return
    }
    guard let presenter = HermesWebKitUtils.topViewController() else {
      completion(["ok": false, "canPreview": true, "dismissed": false, "error": "No active screen to present preview."])
      return
    }

    if previewCompletion != nil {
      finishPreviewOnce(["ok": false, "canPreview": true, "dismissed": true, "error": ""])
    }

    let cleanTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines)
    previewItem = HermesQuickLookItem(url: url, title: (cleanTitle?.isEmpty == false ? cleanTitle : url.lastPathComponent))
    previewCompletion = completion

    let controller = QLPreviewController()
    controller.dataSource = self
    controller.delegate = self
    controller.currentPreviewItemIndex = 0
    presenter.present(controller, animated: true)
  }

  public func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    return previewItem == nil ? 0 : 1
  }

  public func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
    return previewItem ?? HermesQuickLookItem(url: URL(fileURLWithPath: "/"), title: nil)
  }

  public func previewControllerDidDismiss(_ controller: QLPreviewController) {
    finishPreviewOnce(["ok": true, "canPreview": true, "dismissed": true, "error": ""])
  }
}
