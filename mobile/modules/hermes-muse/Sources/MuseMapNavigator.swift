import CoreLocation
import CryptoKit
import ExpoModulesCore
import Foundation
import MapKit
import UIKit

enum MuseGeoMath {
  static func bearingDegrees(from start: CLLocationCoordinate2D, to end: CLLocationCoordinate2D) -> Double {
    let lat1 = start.latitude * .pi / 180.0
    let lat2 = end.latitude * .pi / 180.0
    let dLon = (end.longitude - start.longitude) * .pi / 180.0
    let y = sin(dLon) * cos(lat2)
    let x = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(dLon)
    var deg = atan2(y, x) * 180.0 / .pi
    if deg < 0 { deg += 360.0 }
    return deg
  }

  static func normalizedTurnDegrees(bearing: Double, heading: Double) -> Double {
    var diff = (bearing - heading).truncatingRemainder(dividingBy: 360.0)
    if diff > 180.0 { diff -= 360.0 }
    if diff <= -180.0 { diff += 360.0 }
    return diff
  }

  static func cardinalDirection(for degrees: Double) -> String {
    guard degrees.isFinite else { return "正北" }
    let clean = ((degrees.truncatingRemainder(dividingBy: 360.0)) + 360.0).truncatingRemainder(dividingBy: 360.0)
    let dirs = ["正北", "东北", "正东", "东南", "正南", "西南", "正西", "西北"]
    let idx = Int((clean + 22.5) / 45.0) % 8
    return dirs[idx]
  }

  static func turnGuidance(relativeDeg: Double, bearingDeg: Double) -> String {
    let safeRel = relativeDeg.isFinite ? relativeDeg : 0
    let absDeg = abs(safeRel)
    let dirName = cardinalDirection(for: bearingDeg)
    let rounded = Int(min(absDeg.rounded(), 360))
    if absDeg <= 18 {
      return "朝\(dirName)直行（目标就在正前方）"
    }
    if absDeg <= 55 {
      return safeRel > 0
        ? "向右微调 \(rounded)°（朝\(dirName)）"
        : "向左微调 \(rounded)°（朝\(dirName)）"
    }
    if absDeg <= 125 {
      return safeRel > 0
        ? "请向右转约 \(rounded)°（朝\(dirName)）"
        : "请向左转约 \(rounded)°（朝\(dirName)）"
    }
    if absDeg <= 155 {
      return relativeDeg > 0
        ? "请向右后方转（朝\(dirName)）"
        : "请向左后方转（朝\(dirName)）"
    }
    return "目标在你身后，请掉头朝\(dirName)走"
  }

  static func isValidCoordinate(_ lat: Double?, _ lng: Double?) -> Bool {
    guard let lat, let lng, lat.isFinite, lng.isFinite else { return false }
    if abs(lat) < 0.0001 && abs(lng) < 0.0001 { return false }
    return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  }
}

@MainActor
final class MuseLocationCompassManager: NSObject, CLLocationManagerDelegate {
  static let shared = MuseLocationCompassManager()
  private let manager = CLLocationManager()
  private var authWaiters: [CheckedContinuation<CLAuthorizationStatus, Never>] = []
  private var locWaiters: [CheckedContinuation<CLLocation?, Never>] = []
  private(set) var lastKnownLocation: CLLocation?
  private(set) var lastHeadingDegrees: Double?

  private override init() {
    super.init()
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyBest
    manager.headingFilter = 2
  }

  func cachedAuthorizedLocation() -> CLLocation? {
    let status = manager.authorizationStatus
    guard status == .authorizedWhenInUse || status == .authorizedAlways else { return nil }
    return manager.location ?? lastKnownLocation
  }

  func requestAuthorizationIfNeeded() async -> CLAuthorizationStatus {
    let current = manager.authorizationStatus
    if current != .notDetermined { return current }
    return await withCheckedContinuation { cont in
      authWaiters.append(cont)
      manager.requestWhenInUseAuthorization()
      Task { @MainActor [weak self] in
        try? await Task.sleep(nanoseconds: 10_000_000_000)
        guard let self, !self.authWaiters.isEmpty else { return }
        let waiters = self.authWaiters
        self.authWaiters.removeAll()
        let resolved = self.manager.authorizationStatus
        waiters.forEach { $0.resume(returning: resolved) }
      }
    }
  }

  func fetchCurrentSnapshot(resolveAddress: Bool) async -> [String: Any] {
    let status = await requestAuthorizationIfNeeded()
    guard status == .authorizedWhenInUse || status == .authorizedAlways else {
      return [
        "ok": false,
        "permissionDenied": true,
        "error": "请在 iPhone 系统设置中允许 Hermes Bot 获取位置与罗盘方向，才能帮你辨别当前朝向并规划路线。",
      ]
    }
    if CLLocationManager.headingAvailable() {
      manager.startUpdatingHeading()
    }
    var loc = manager.location ?? lastKnownLocation
    let stale = loc.map { Date().timeIntervalSince($0.timestamp) > 18 || $0.horizontalAccuracy > 80 } ?? true
    if stale {
      loc = await withCheckedContinuation { cont in
        locWaiters.append(cont)
        manager.requestLocation()
        Task { @MainActor [weak self] in
          try? await Task.sleep(nanoseconds: 3_000_000_000)
          guard let self, !self.locWaiters.isEmpty else { return }
          let waiters = self.locWaiters
          self.locWaiters.removeAll()
          let fallback = self.manager.location ?? self.lastKnownLocation
          waiters.forEach { $0.resume(returning: fallback) }
        }
      }
    }
    let headingDeg = resolveHeadingDegrees()
    if CLLocationManager.headingAvailable() {
      manager.stopUpdatingHeading()
    }
    guard let resolved = loc else {
      return [
        "ok": false,
        "error": "暂时无法获取当前 GPS 定位，请移步开阔处或开启定位服务后重试。",
      ]
    }
    var out: [String: Any] = [
      "ok": true,
      "latitude": resolved.coordinate.latitude,
      "longitude": resolved.coordinate.longitude,
      "accuracy": resolved.horizontalAccuracy,
    ]
    if let headingDeg {
      out["headingDeg"] = headingDeg
      out["cardinalDirection"] = MuseGeoMath.cardinalDirection(for: headingDeg)
    }
    if resolveAddress {
      if let addr = await Self.reverseGeocode(resolved) {
        out["address"] = addr
      }
    }
    return out
  }

  private func resolveHeadingDegrees() -> Double? {
    if let h = manager.heading {
      let deg = h.trueHeading >= 0 ? h.trueHeading : h.magneticHeading
      if deg >= 0 { return deg }
    }
    return lastHeadingDegrees
  }

  static func reverseGeocode(_ location: CLLocation) async -> String? {
    let geocoder = CLGeocoder()
    guard let placemarks = try? await geocoder.reverseGeocodeLocation(location),
          let pm = placemarks.first else {
      return nil
    }
    let parts = [pm.administrativeArea, pm.locality, pm.subLocality, pm.thoroughfare, pm.subThoroughfare]
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    var unique: [String] = []
    for p in parts where unique.last != p {
      unique.append(p)
    }
    let joined = unique.joined()
    if !joined.isEmpty { return joined }
    return pm.name?.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let status = manager.authorizationStatus
    Task { @MainActor [weak self] in
      guard let self, status != .notDetermined, !self.authWaiters.isEmpty else { return }
      let waiters = self.authWaiters
      self.authWaiters.removeAll()
      waiters.forEach { $0.resume(returning: status) }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let last = locations.last else { return }
    Task { @MainActor [weak self] in
      guard let self else { return }
      self.lastKnownLocation = last
      if !self.locWaiters.isEmpty {
        let waiters = self.locWaiters
        self.locWaiters.removeAll()
        waiters.forEach { $0.resume(returning: last) }
      }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    Task { @MainActor [weak self] in
      guard let self, !self.locWaiters.isEmpty else { return }
      let waiters = self.locWaiters
      self.locWaiters.removeAll()
      let fallback = self.lastKnownLocation
      waiters.forEach { $0.resume(returning: fallback) }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
    let deg = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
    guard deg >= 0 else { return }
    Task { @MainActor [weak self] in
      self?.lastHeadingDegrees = deg
    }
  }
}

enum MuseMapSnapshotService {
  static func resolvePlace(
    title: String,
    query: String,
    latitude: Double?,
    longitude: Double?,
    biasLocation: CLLocationCoordinate2D?
  ) async -> (coord: CLLocationCoordinate2D, title: String, subtitle: String?)? {
    if MuseGeoMath.isValidCoordinate(latitude, longitude), let lat = latitude, let lng = longitude {
      return (CLLocationCoordinate2D(latitude: lat, longitude: lng), title, nil)
    }
    let cleanQuery = query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? title.trimmingCharacters(in: .whitespacesAndNewlines)
      : query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanQuery.isEmpty else { return nil }
    let req = MKLocalSearch.Request()
    req.naturalLanguageQuery = cleanQuery
    if let bias = biasLocation {
      req.region = MKCoordinateRegion(
        center: bias,
        span: MKCoordinateSpan(latitudeDelta: 0.35, longitudeDelta: 0.35)
      )
    }
    if let resp = try? await MKLocalSearch(request: req).start(),
          let item = resp.mapItems.first {
      let coord = item.placemark.coordinate
      if MuseGeoMath.isValidCoordinate(coord.latitude, coord.longitude) {
        let resolvedTitle = item.name?.trimmingCharacters(in: .whitespacesAndNewlines)
        let displayTitle = (resolvedTitle?.isEmpty == false ? resolvedTitle : nil) ?? title
        return (coord, displayTitle, item.placemark.title)
      }
    }
    if let placemarks = try? await CLGeocoder().geocodeAddressString(cleanQuery),
       let pm = placemarks.first,
       let loc = pm.location,
       MuseGeoMath.isValidCoordinate(loc.coordinate.latitude, loc.coordinate.longitude) {
      let resolvedTitle = pm.name?.trimmingCharacters(in: .whitespacesAndNewlines)
      let displayTitle = (resolvedTitle?.isEmpty == false ? resolvedTitle : nil) ?? title
      let subtitle = [pm.administrativeArea, pm.locality, pm.thoroughfare, pm.subThoroughfare]
        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
        .joined()
      return (loc.coordinate, displayTitle, subtitle.isEmpty ? nil : subtitle)
    }
    return nil
  }

  static func renderSnapshot(
    title: String,
    query: String,
    latitude: Double?,
    longitude: Double?,
    includeUserLocation: Bool
  ) async -> [String: Any] {
    let userLoc = includeUserLocation
      ? await MainActor.run { MuseLocationCompassManager.shared.cachedAuthorizedLocation() }
      : nil
    guard let place = await resolvePlace(
      title: title,
      query: query,
      latitude: latitude,
      longitude: longitude,
      biasLocation: userLoc?.coordinate
    ) else {
      return ["ok": false, "error": "暂未定位到该地点的有效坐标"]
    }

    let dest = place.coord
    var distanceMeters: Double?
    var bearingDeg: Double?
    var showUserOnMap = false
    if let userCoord = userLoc?.coordinate, MuseGeoMath.isValidCoordinate(userCoord.latitude, userCoord.longitude) {
      let d = CLLocation(latitude: userCoord.latitude, longitude: userCoord.longitude)
        .distance(from: CLLocation(latitude: dest.latitude, longitude: dest.longitude))
      if d.isFinite {
        distanceMeters = d
        bearingDeg = MuseGeoMath.bearingDegrees(from: userCoord, to: dest)
        showUserOnMap = d <= 45_000
      }
    }

    let userKey: String
    if let userLoc, showUserOnMap {
      userKey = String(format: "%.3f,%.3f", userLoc.coordinate.latitude, userLoc.coordinate.longitude)
    } else {
      userKey = "nouser"
    }
    let keyStr = String(format: "%.4f,%.4f|%@", dest.latitude, dest.longitude, userKey)
    let digest = SHA256.hash(data: Data(keyStr.utf8)).map { String(format: "%02x", $0) }.joined()
    guard let cachesDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
      return ["ok": false, "error": "Cache directory unavailable"]
    }
    let dir = cachesDir.appendingPathComponent("muse-map-snapshots", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let fileUrl = dir.appendingPathComponent("map-\(digest.prefix(20)).png")

    if FileManager.default.fileExists(atPath: fileUrl.path) {
      return buildResult(
        localUri: fileUrl.absoluteString,
        place: place,
        distanceMeters: distanceMeters,
        bearingDeg: bearingDeg
      )
    }

    let options = MKMapSnapshotter.Options()
    options.size = CGSize(width: 660, height: 300)
    options.scale = 2.0
    options.mapType = .standard
    options.showsBuildings = true

    if showUserOnMap, let userCoord = userLoc?.coordinate {
      let p1 = MKMapPoint(userCoord)
      let p2 = MKMapPoint(dest)
      let rawRect = MKMapRect(
        x: min(p1.x, p2.x),
        y: min(p1.y, p2.y),
        width: max(abs(p1.x - p2.x), 800),
        height: max(abs(p1.y - p2.y), 800)
      )
      options.mapRect = rawRect.insetBy(dx: -rawRect.width * 0.45, dy: -rawRect.height * 0.5)
    } else {
      options.region = MKCoordinateRegion(
        center: dest,
        span: MKCoordinateSpan(latitudeDelta: 0.011, longitudeDelta: 0.011)
      )
    }

    let snapshotter = await MainActor.run { MKMapSnapshotter(options: options) }
    guard let snapshot = try? await snapshotter.start() else {
      return ["ok": false, "error": "地图渲染失败"]
    }

    let image = await MainActor.run { () -> UIImage in
      let renderer = UIGraphicsImageRenderer(size: options.size)
      return renderer.image { ctx in
        snapshot.image.draw(at: .zero)
        let cg = ctx.cgContext
        let destPt = snapshot.point(for: dest)
        if showUserOnMap, let userCoord = userLoc?.coordinate {
          let userPt = snapshot.point(for: userCoord)
          cg.saveGState()
          cg.setStrokeColor(UIColor.systemBlue.withAlphaComponent(0.85).cgColor)
          cg.setLineWidth(3.0)
          cg.setLineDash(phase: 0, lengths: [6, 5])
          cg.move(to: userPt)
          cg.addLine(to: destPt)
          cg.strokePath()
          cg.restoreGState()

          let userOuter = CGRect(x: userPt.x - 8, y: userPt.y - 8, width: 16, height: 16)
          cg.setFillColor(UIColor.white.cgColor)
          cg.fillEllipse(in: userOuter)
          cg.setFillColor(UIColor.systemBlue.cgColor)
          cg.fillEllipse(in: userOuter.insetBy(dx: 3, dy: 3))
        }

        // Destination pin badge
        let pinCenter = CGPoint(x: destPt.x, y: destPt.y - 12)
        cg.setFillColor(UIColor.black.withAlphaComponent(0.22).cgColor)
        cg.fillEllipse(in: CGRect(x: destPt.x - 6, y: destPt.y - 3, width: 12, height: 6))

        let outerCircle = CGRect(x: pinCenter.x - 11, y: pinCenter.y - 11, width: 22, height: 22)
        cg.setFillColor(UIColor.white.cgColor)
        cg.fillEllipse(in: outerCircle)
        cg.setFillColor(UIColor.systemRed.cgColor)
        cg.fillEllipse(in: outerCircle.insetBy(dx: 2.5, dy: 2.5))
        cg.setFillColor(UIColor.white.cgColor)
        cg.fillEllipse(in: CGRect(x: pinCenter.x - 3, y: pinCenter.y - 3, width: 6, height: 6))
      }
    }

    if let png = image.pngData() {
      try? png.write(to: fileUrl, options: .atomic)
    }
    return buildResult(
      localUri: FileManager.default.fileExists(atPath: fileUrl.path) ? fileUrl.absoluteString : nil,
      place: place,
      distanceMeters: distanceMeters,
      bearingDeg: bearingDeg
    )
  }

  private static func buildResult(
    localUri: String?,
    place: (coord: CLLocationCoordinate2D, title: String, subtitle: String?),
    distanceMeters: Double?,
    bearingDeg: Double?
  ) -> [String: Any] {
    var out: [String: Any] = [
      "ok": localUri != nil,
      "latitude": place.coord.latitude,
      "longitude": place.coord.longitude,
      "title": place.title,
    ]
    if let localUri { out["localUri"] = localUri }
    if let sub = place.subtitle, !sub.isEmpty { out["subtitle"] = sub }
    if let d = distanceMeters { out["distanceMeters"] = d }
    if let b = bearingDeg {
      out["bearingDeg"] = b
      out["cardinalDirection"] = MuseGeoMath.cardinalDirection(for: b)
    }
    return out
  }
}

final class MuseLiveMapView: ExpoView, MKMapViewDelegate, CLLocationManagerDelegate {
  var latitude: Double = 0
  var longitude: Double = 0
  var destinationName: String = ""
  var destinationQuery: String = ""
  var transportMode: String = "walking"
  var recenterSignal: Int = 0

  let onNavigationUpdate = EventDispatcher()

  private let mapView = MKMapView()
  private let locationManager = CLLocationManager()
  private var resolvedDest: CLLocationCoordinate2D?
  private var lastAppliedQueryKey = ""
  private var lastAppliedMode = ""
  private var lastRecenterSignal = 0
  private var currentUserLocation: CLLocation?
  private var currentUserAddress: String?
  private var lastGeocodeLoc: CLLocation?
  private var currentHeadingDeg: Double?
  private var activeRoute: MKRoute?
  private var lastRouteOrigin: CLLocation?
  private var lastEmitAt: Date = .distantPast
  private var searchTask: Task<Void, Never>?
  private var routeTask: Task<Void, Never>?
  private var isTrackingActive = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    mapView.delegate = self
    mapView.showsUserLocation = true
    mapView.showsCompass = true
    mapView.showsScale = true
    mapView.userTrackingMode = .follow
    addSubview(mapView)

    locationManager.delegate = self
    locationManager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
    locationManager.distanceFilter = 5
    locationManager.headingFilter = 3
  }

  deinit {
    searchTask?.cancel()
    routeTask?.cancel()
    mapView.delegate = nil
    locationManager.delegate = nil
    locationManager.stopUpdatingLocation()
    locationManager.stopUpdatingHeading()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    mapView.frame = bounds
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      stopTracking()
    } else {
      startTrackingIfAuthorized()
    }
  }

  private func startTrackingIfAuthorized() {
    guard !isTrackingActive else { return }
    isTrackingActive = true
    let status = locationManager.authorizationStatus
    if status == .notDetermined {
      locationManager.requestWhenInUseAuthorization()
    } else if status == .authorizedWhenInUse || status == .authorizedAlways {
      locationManager.startUpdatingLocation()
      if CLLocationManager.headingAvailable() {
        locationManager.startUpdatingHeading()
      }
      if let initial = locationManager.location {
        currentUserLocation = initial
      }
    }
  }

  private func stopTracking() {
    isTrackingActive = false
    searchTask?.cancel()
    routeTask?.cancel()
    locationManager.stopUpdatingLocation()
    locationManager.stopUpdatingHeading()
  }

  func update() {
    startTrackingIfAuthorized()
    let cleanName = destinationName.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanQuery = destinationQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    let key = String(format: "%.5f,%.5f|%@|%@", latitude, longitude, cleanName, cleanQuery)

    if recenterSignal != lastRecenterSignal {
      lastRecenterSignal = recenterSignal
      fitRegion(animated: true)
    }

    if key != lastAppliedQueryKey {
      lastAppliedQueryKey = key
      activeRoute = nil
      lastRouteOrigin = nil
      mapView.removeOverlays(mapView.overlays)
      if MuseGeoMath.isValidCoordinate(latitude, longitude) {
        resolvedDest = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        applyDestinationAnnotation(title: cleanName.isEmpty ? "目的地" : cleanName)
        fitRegion(animated: false)
        requestRouteIfReady(force: true)
        emitUpdate(force: true)
      } else if !cleanQuery.isEmpty || !cleanName.isEmpty {
        searchTask?.cancel()
        searchTask = Task { @MainActor [weak self] in
          guard let self else { return }
          if let found = await MuseMapSnapshotService.resolvePlace(
            title: cleanName.isEmpty ? cleanQuery : cleanName,
            query: cleanQuery,
            latitude: nil,
            longitude: nil,
            biasLocation: self.currentUserLocation?.coordinate
          ) {
            self.resolvedDest = found.coord
            self.applyDestinationAnnotation(title: found.title)
            self.fitRegion(animated: true)
            self.requestRouteIfReady(force: true)
            self.emitUpdate(force: true)
          }
        }
      }
    } else if transportMode != lastAppliedMode {
      lastAppliedMode = transportMode
      requestRouteIfReady(force: true)
    }
  }

  private func applyDestinationAnnotation(title: String) {
    guard let dest = resolvedDest else { return }
    mapView.removeAnnotations(mapView.annotations.filter { !($0 is MKUserLocation) })
    let pin = MKPointAnnotation()
    pin.coordinate = dest
    pin.title = title
    mapView.addAnnotation(pin)
  }

  private func fitRegion(animated: Bool) {
    if let dest = resolvedDest, let user = currentUserLocation?.coordinate,
       MuseGeoMath.isValidCoordinate(user.latitude, user.longitude) {
      let dist = CLLocation(latitude: user.latitude, longitude: user.longitude)
        .distance(from: CLLocation(latitude: dest.latitude, longitude: dest.longitude))
      if dist <= 120_000 {
        let p1 = MKMapPoint(user)
        let p2 = MKMapPoint(dest)
        let rect = MKMapRect(
          x: min(p1.x, p2.x),
          y: min(p1.y, p2.y),
          width: max(abs(p1.x - p2.x), 600),
          height: max(abs(p1.y - p2.y), 600)
        )
        mapView.setVisibleMapRect(rect, edgePadding: UIEdgeInsets(top: 64, left: 48, bottom: 80, right: 48), animated: animated)
        return
      }
    }
    if let dest = resolvedDest {
      let region = MKCoordinateRegion(
        center: dest,
        span: MKCoordinateSpan(latitudeDelta: 0.012, longitudeDelta: 0.012)
      )
      mapView.setRegion(region, animated: animated)
    }
  }

  private func requestRouteIfReady(force: Bool) {
    guard let dest = resolvedDest, let originLoc = currentUserLocation else { return }
    if !force, let prev = lastRouteOrigin, originLoc.distance(from: prev) < 30 {
      return
    }
    let dist = originLoc.distance(from: CLLocation(latitude: dest.latitude, longitude: dest.longitude))
    guard dist > 15, dist <= 250_000 else { return }
    lastRouteOrigin = originLoc
    lastAppliedMode = transportMode

    routeTask?.cancel()
    routeTask = Task { @MainActor [weak self] in
      guard let self else { return }
      let req = MKDirections.Request()
      req.source = MKMapItem(placemark: MKPlacemark(coordinate: originLoc.coordinate))
      req.destination = MKMapItem(placemark: MKPlacemark(coordinate: dest))
      req.transportType = self.transportMode == "driving" ? .automobile : .walking
      guard let resp = try? await MKDirections(request: req).calculate(),
            let route = resp.routes.first else {
        self.emitUpdate(force: true)
        return
      }
      self.activeRoute = route
      self.mapView.removeOverlays(self.mapView.overlays)
      self.mapView.addOverlay(route.polyline)
      self.emitUpdate(force: true)
    }
  }

  private func emitUpdate(force: Bool) {
    let now = Date()
    if !force && now.timeIntervalSince(lastEmitAt) < 0.25 { return }
    lastEmitAt = now

    var payload: [String: Any] = [
      "transportMode": transportMode,
      "permissionDenied": locationManager.authorizationStatus == .denied || locationManager.authorizationStatus == .restricted,
    ]
    if let dest = resolvedDest {
      payload["destLat"] = dest.latitude
      payload["destLng"] = dest.longitude
    }
    if let user = currentUserLocation?.coordinate {
      payload["userLat"] = user.latitude
      payload["userLng"] = user.longitude
    }
    if let addr = currentUserAddress, !addr.isEmpty {
      payload["userAddress"] = addr
    }
    if let headingDeg = currentHeadingDeg {
      payload["headingDeg"] = headingDeg
      payload["cardinalDirection"] = MuseGeoMath.cardinalDirection(for: headingDeg)
    }

    if let dest = resolvedDest, let user = currentUserLocation {
      let straightDist = user.distance(from: CLLocation(latitude: dest.latitude, longitude: dest.longitude))
      let dist = activeRoute?.distance ?? straightDist
      payload["distanceMeters"] = dist
      if let route = activeRoute, route.expectedTravelTime > 0 {
        payload["expectedTravelTimeSec"] = route.expectedTravelTime
      } else {
        payload["expectedTravelTimeSec"] = dist / (transportMode == "driving" ? 10.0 : 1.25)
      }

      let targetStepCoord: CLLocationCoordinate2D = {
        if let steps = activeRoute?.steps.filter({ !$0.instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
           let nextStep = steps.first,
           nextStep.polyline.pointCount > 0 {
          return nextStep.polyline.coordinate
        }
        return dest
      }()
      let bearing = MuseGeoMath.bearingDegrees(from: user.coordinate, to: targetStepCoord)
      payload["bearingDeg"] = bearing
      payload["targetCardinal"] = MuseGeoMath.cardinalDirection(for: bearing)

      if let heading = currentHeadingDeg {
        let rel = MuseGeoMath.normalizedTurnDegrees(bearing: bearing, heading: heading)
        payload["relativeTurnDeg"] = rel
        payload["directionHint"] = MuseGeoMath.turnGuidance(relativeDeg: rel, bearingDeg: bearing)
      } else {
        let safeDist = dist.isFinite && dist >= 0 ? Int(min(dist.rounded(), Double(Int32.max))) : 0
        payload["directionHint"] = "目标在你的\(MuseGeoMath.cardinalDirection(for: bearing))方向（距离约 \(safeDist) 米）"
      }

      if let steps = activeRoute?.steps {
        let nonEmpty = steps
          .map { ($0.instructions.trimmingCharacters(in: .whitespacesAndNewlines), $0.distance) }
          .filter { !$0.0.isEmpty }
        if let first = nonEmpty.first {
          payload["nextStepInstruction"] = first.0
          payload["nextStepDistanceMeters"] = first.1
        }
        payload["steps"] = nonEmpty.prefix(5).map { ["instruction": $0.0, "distanceMeters": $0.1] }
      }
    }
    onNavigationUpdate(payload)
  }

  func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
    if let polyline = overlay as? MKPolyline {
      let renderer = MKPolylineRenderer(polyline: polyline)
      renderer.strokeColor = transportMode == "driving" ? UIColor.systemBlue : UIColor.systemTeal
      renderer.lineWidth = 5.5
      renderer.lineCap = .round
      renderer.lineJoin = .round
      return renderer
    }
    return MKOverlayRenderer(overlay: overlay)
  }

  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let status = manager.authorizationStatus
    Task { @MainActor [weak self] in
      guard let self else { return }
      if status == .authorizedWhenInUse || status == .authorizedAlways {
        self.locationManager.startUpdatingLocation()
        if CLLocationManager.headingAvailable() {
          self.locationManager.startUpdatingHeading()
        }
      }
      self.emitUpdate(force: true)
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let last = locations.last else { return }
    Task { @MainActor [weak self] in
      guard let self else { return }
      let firstFix = self.currentUserLocation == nil
      self.currentUserLocation = last
      let shouldGeocode = self.lastGeocodeLoc.map { last.distance(from: $0) > 80 } ?? true
      if shouldGeocode {
        self.lastGeocodeLoc = last
        Task { @MainActor [weak self] in
          if let addr = await MuseLocationCompassManager.reverseGeocode(last) {
            self?.currentUserAddress = addr
            self?.emitUpdate(force: true)
          }
        }
      }
      if firstFix { self.fitRegion(animated: true) }
      self.requestRouteIfReady(force: false)
      self.emitUpdate(force: false)
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
    let deg = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
    guard deg >= 0 else { return }
    Task { @MainActor [weak self] in
      self?.currentHeadingDeg = deg
      self?.emitUpdate(force: false)
    }
  }
}
