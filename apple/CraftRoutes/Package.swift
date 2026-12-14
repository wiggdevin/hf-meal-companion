// swift-tools-version: 6.2
import PackageDescription

// Everything that decides what reaches an exported file lives in RouteCore, without CoreLocation,
// HealthKit or SwiftUI, so `swift test` covers it on a Mac with no permissions.
let package = Package(
    name: "CraftRoutes",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "RouteCore", targets: ["RouteCore"])],
    targets: [
        .target(name: "RouteCore"),
        .testTarget(name: "RouteCoreTests", dependencies: ["RouteCore"]),
    ]
)
