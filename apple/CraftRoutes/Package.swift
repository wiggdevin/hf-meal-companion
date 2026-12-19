// swift-tools-version: 6.2
import PackageDescription
let package = Package(
    name: "CraftRoutes",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "RouteCore", targets: ["RouteCore"])],
    targets: [.target(name: "RouteCore"), .testTarget(name: "RouteCoreTests", dependencies: ["RouteCore"])]
)
