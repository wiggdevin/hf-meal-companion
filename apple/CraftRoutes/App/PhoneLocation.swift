import CoreLocation
import RouteCore

/// `CLLocationManager` behind the recorder's small protocol. Made at the first start, on the main
/// thread, so its callbacks arrive there too.
final class PhoneLocation: NSObject, LocationSource {
    var onEvent: ((LocationEvent) -> Void)?
    private let manager = CLLocationManager()
    private var askingForPrecision = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 3
        manager.activityType = .fitness
        // The person pauses. An automatic pause would leave a hole that looks like a straight line.
        manager.pausesLocationUpdatesAutomatically = false
    }

    var access: LocationAccess {
        switch manager.authorizationStatus {
        case .notDetermined: .notAsked
        case .restricted: .restricted
        case .authorizedAlways, .authorizedWhenInUse:
            manager.accuracyAuthorization == .fullAccuracy ? .precise : .approximate
        default: .denied
        }
    }

    func askForAccess() { manager.requestWhenInUseAuthorization() }

    func askForPrecision() {
        guard !askingForPrecision else { return }
        askingForPrecision = true
        manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: "RecordRoute") { @Sendable [weak self] _ in
            Task { @MainActor in
                self?.askingForPrecision = false
                self?.onEvent?(.precisionAnswered)
            }
        }
    }

    func start() {
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
        manager.startUpdatingLocation()
    }

    func stop() {
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }
}

extension PhoneLocation: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { onEvent?(.accessChanged) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fixes = locations.map {
            Fix(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude, accuracy: $0.horizontalAccuracy,
                at: Instant($0.timestamp))
        }
        MainActor.assumeIsolated { onEvent?(.fixes(fixes)) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        // "No position yet" passes by itself: the manager keeps trying.
        if (error as? CLError)?.code == .locationUnknown { return }
        MainActor.assumeIsolated { onEvent?(.failed) }
    }
}
