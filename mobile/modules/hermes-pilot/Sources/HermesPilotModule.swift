import ExpoModulesCore
import Foundation
import HermesCore

public final class HermesPilotModule: Module {
  private func captureRawFrame(rawConfig: [String: Any]) -> [String: Any] {
    let mode = (rawConfig["engineMode"] as? String ?? "auto").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let maxLongEdge = (rawConfig["maxLongEdge"] as? NSNumber)?.intValue ?? 960
    let quality = (rawConfig["jpegQuality"] as? NSNumber)?.doubleValue ?? 0.72
    let config = VncServerConfig(from: rawConfig)

    if mode == "native" {
      do {
        return try NativeTouchCaptureEngine.shared.captureFrame(maxLongEdge: maxLongEdge, quality: quality)
      } catch {
        return ["ok": false, "engine": "native", "error": error.localizedDescription]
      }
    }

    if mode == "trollvnc" {
      do {
        return try TrollVncClient.shared.captureFrame(config: config, maxLongEdge: maxLongEdge, quality: quality)
      } catch {
        return ["ok": false, "engine": "trollvnc", "error": error.localizedDescription]
      }
    }

    // Auto mode: prefer battle-tested TrollVNC first, fall back to built-in native engine.
    do {
      return try TrollVncClient.shared.captureFrame(config: config, maxLongEdge: maxLongEdge, quality: quality)
    } catch let vncError {
      do {
        return try NativeTouchCaptureEngine.shared.captureFrame(maxLongEdge: maxLongEdge, quality: quality)
      } catch let nativeError {
        return [
          "ok": false,
          "engine": "auto",
          "error": "TrollVNC: \(vncError.localizedDescription) | Native: \(nativeError.localizedDescription)",
        ]
      }
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HermesPilot")

    Events("onPilotPiPStopRequested", "onCallReminderEvent")

    OnCreate {
      HermesCallReminderEngine.shared.setEventHandler { [weak self] payload in
        self?.sendEvent("onCallReminderEvent", payload)
      }
    }

    OnDestroy {
      HermesCallReminderEngine.shared.setEventHandler(nil)
    }

    AsyncFunction("probeEngines") { (rawConfig: [String: Any]) -> [String: Any] in
      let config = VncServerConfig(from: rawConfig)
      let vncResult = TrollVncClient.shared.probe(config: config)
      let nativeResult = NativeTouchCaptureEngine.shared.probeCapabilities()
      let vncOk = (vncResult["ok"] as? Bool) == true
      let nativeFull = ((nativeResult["captureReady"] as? Bool) == true) && ((nativeResult["hidReady"] as? Bool) == true)
      let recommended = vncOk ? "trollvnc" : (nativeFull ? "native" : "trollvnc")
      return [
        "recommendedEngine": recommended,
        "trollvnc": vncResult,
        "native": nativeResult,
      ]
    }

    AsyncFunction("captureScreen") { (rawConfig: [String: Any]) -> [String: Any] in
      let includeOcr = (rawConfig["enableOcr"] as? Bool) ?? true
      let raw = self.captureRawFrame(rawConfig: rawConfig)
      return PhonePilotVisionAnalyzer.shared.enrichCaptureResult(raw, includeOcr: includeOcr)
    }

    AsyncFunction("waitForScreenSettle") { (rawConfig: [String: Any], baselineGrid: String, timeoutMs: Int, quietMs: Int) -> [String: Any] in
      let includeOcr = (rawConfig["enableOcr"] as? Bool) ?? true
      return PhonePilotVisionAnalyzer.shared.waitForSettle(
        captureRawFrame: { self.captureRawFrame(rawConfig: rawConfig) },
        baselineGridBase64: baselineGrid,
        timeoutMs: timeoutMs,
        quietMs: quietMs,
        includeOcr: includeOcr
      )
    }

    AsyncFunction("executeAction") { (rawConfig: [String: Any], action: [String: Any]) -> [String: Any] in
      let started = Date()
      let mode = (rawConfig["engineMode"] as? String ?? "auto").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let type = (action["type"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let config = VncServerConfig(from: rawConfig)

      if type == "wait" {
        let durMs = max(100, min(10000, (action["durationMs"] as? NSNumber)?.intValue ?? 1000))
        Thread.sleep(forTimeInterval: Double(durMs) / 1000.0)
        return [
          "ok": true,
          "engine": mode,
          "detail": "waited \(durMs)ms",
          "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
        ]
      }

      if type == "open_app" {
        do {
          let detail = try NativeTouchCaptureEngine.shared.executeAction(action)
          return [
            "ok": true,
            "engine": "native",
            "detail": detail,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        } catch {
          return [
            "ok": false,
            "engine": "native",
            "error": error.localizedDescription,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        }
      }

      if mode == "native" {
        do {
          let detail = try NativeTouchCaptureEngine.shared.executeAction(action)
          return [
            "ok": true,
            "engine": "native",
            "detail": detail,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        } catch {
          return [
            "ok": false,
            "engine": "native",
            "error": error.localizedDescription,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        }
      }

      if mode == "trollvnc" {
        do {
          let detail = try TrollVncClient.shared.executeAction(config: config, action: action)
          return [
            "ok": true,
            "engine": "trollvnc",
            "detail": detail,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        } catch {
          return [
            "ok": false,
            "engine": "trollvnc",
            "error": error.localizedDescription,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        }
      }

      // Auto mode: prefer TrollVNC, fall back to built-in native HID engine.
      do {
        let detail = try TrollVncClient.shared.executeAction(config: config, action: action)
        return [
          "ok": true,
          "engine": "trollvnc",
          "detail": detail,
          "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
        ]
      } catch let vncError {
        do {
          let detail = try NativeTouchCaptureEngine.shared.executeAction(action)
          return [
            "ok": true,
            "engine": "native",
            "detail": detail,
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        } catch let nativeError {
          return [
            "ok": false,
            "engine": "auto",
            "error": "TrollVNC: \(vncError.localizedDescription) | Native: \(nativeError.localizedDescription)",
            "latencyMs": Int(Date().timeIntervalSince(started) * 1000),
          ]
        }
      }
    }

    AsyncFunction("startBackgroundKeepAlive") { () async -> Bool in
      await MainActor.run {
        PhonePilotBackgroundKeeper.shared.start()
      }
      return true
    }

    AsyncFunction("stopBackgroundKeepAlive") { () async -> Bool in
      await MainActor.run {
        PhonePilotBackgroundKeeper.shared.stop()
      }
      return true
    }

    AsyncFunction("notifyPilotEvent") { (title: String, body: String, requiresUserAction: Bool) async -> Bool in
      await MainActor.run {
        PhonePilotBackgroundKeeper.shared.notifyEvent(title: title, body: body, requiresUserAction: requiresUserAction)
      }
      return true
    }

    AsyncFunction("startFloatingBubble") { (title: String, detail: String, state: String) async -> Bool in
      await MainActor.run {
        PhonePilotPiPBubble.shared.onStopRequested = { [weak self] in
          self?.sendEvent("onPilotPiPStopRequested", ["reason": "pip_pause"])
        }
        return PhonePilotPiPBubble.shared.start(title: title, detail: detail, state: state)
      }
    }

    AsyncFunction("updateFloatingBubble") { (title: String, detail: String, state: String) async -> Bool in
      await MainActor.run {
        return PhonePilotPiPBubble.shared.update(title: title, detail: detail, state: state)
      }
    }

    AsyncFunction("stopFloatingBubble") { () async -> Bool in
      await MainActor.run {
        PhonePilotPiPBubble.shared.onStopRequested = nil
        PhonePilotPiPBubble.shared.stop()
      }
      return true
    }

    AsyncFunction("triggerIncomingCallReminder") { (callId: String, callerName: String, message: String, repeatCount: Int, timeoutSeconds: Double) -> [String: Any] in
      return HermesCallReminderEngine.shared.triggerIncomingCall(
        callId: callId,
        callerName: callerName,
        message: message,
        repeatCount: repeatCount,
        timeoutSeconds: timeoutSeconds
      )
    }

    AsyncFunction("endIncomingCallReminder") { (reason: String) -> Bool in
      return HermesCallReminderEngine.shared.endActiveCall(reason: reason)
    }

    AsyncFunction("startInAppCallRingtone") { () -> Bool in
      return HermesCallReminderEngine.shared.startInAppRingtone()
    }

    AsyncFunction("stopInAppCallRingtone") { () -> Bool in
      return HermesCallReminderEngine.shared.stopInAppRingtone()
    }

    AsyncFunction("scheduleCallReminderNotification") { (callId: String, callerName: String, message: String, triggerAtMs: Double, threadId: String, botId: String) -> Bool in
      return HermesCallReminderEngine.shared.scheduleCallNotification(
        callId: callId,
        callerName: callerName,
        message: message,
        triggerAtMs: triggerAtMs,
        threadId: threadId,
        botId: botId
      )
    }

    AsyncFunction("cancelCallReminderNotification") { (callId: String) -> Bool in
      return HermesCallReminderEngine.shared.cancelCallNotification(callId: callId)
    }

    AsyncFunction("evaluateVoiceVad") { (level: Double, timestampMs: Double, isBotSpeaking: Bool) -> [String: Any] in
      return HermesAdaptiveVad.shared.evaluateLevel(level, timestampMs: timestampMs, isBotSpeaking: isBotSpeaking)
    }

    AsyncFunction("resetVoiceVad") { () -> Bool in
      HermesAdaptiveVad.shared.reset()
      return true
    }

    AsyncFunction("indexSearchMessages") { (threadId: String, botName: String, threadTitle: String, items: [[String: Any]]) -> Int in
      return HermesSearchIndex.shared.indexMessages(
        threadId: threadId,
        botName: botName,
        threadTitle: threadTitle,
        items: items
      )
    }

    AsyncFunction("searchIndexedMessages") { (query: String, limit: Int) -> [[String: Any]] in
      return HermesSearchIndex.shared.search(query: query, limit: limit)
    }

    AsyncFunction("removeSearchThread") { (threadId: String) -> Bool in
      return HermesSearchIndex.shared.removeThread(threadId)
    }

    AsyncFunction("getSearchIndexStats") { () -> [String: Any] in
      return HermesSearchIndex.shared.stats()
    }

    AsyncFunction("shareLocalFile") { (fileUri: String, promise: Promise) in
      DispatchQueue.main.async {
        HermesFileExporter.shared.shareLocalFile(fileUri: fileUri) { result in
          promise.resolve(result)
        }
      }
    }

    AsyncFunction("previewLocalFile") { (fileUri: String, title: String?, promise: Promise) in
      DispatchQueue.main.async {
        HermesFileExporter.shared.previewLocalFile(fileUri: fileUri, title: title) { result in
          promise.resolve(result)
        }
      }
    }

    View(HermesNebulaOrbExpoView.self) {
      ViewName("HermesNebulaOrbView")
      Prop("active") { (view: HermesNebulaOrbExpoView, active: Bool) in
        view.setActive(active)
      }
      Prop("audioLevel") { (view: HermesNebulaOrbExpoView, level: Double) in
        view.setAudioLevel(level)
      }
      Prop("phase") { (view: HermesNebulaOrbExpoView, phase: String) in
        view.setPhase(phase)
      }
      Prop("accentHex") { (view: HermesNebulaOrbExpoView, hex: String) in
        view.setAccentHex(hex)
      }
      Prop("visualStyle") { (view: HermesNebulaOrbExpoView, style: String) in
        view.setVisualStyle(style)
      }
      Prop("burstNonce") { (view: HermesNebulaOrbExpoView, nonce: Int) in
        view.setBurstNonce(nonce)
      }
      Prop("hubX") { (view: HermesNebulaOrbExpoView, value: Double) in
        view.setHubX(value)
      }
      Prop("hubY") { (view: HermesNebulaOrbExpoView, value: Double) in
        view.setHubY(value)
      }
      Prop("avatarRadius") { (view: HermesNebulaOrbExpoView, value: Double) in
        view.setAvatarRadius(value)
      }
    }
  }
}
