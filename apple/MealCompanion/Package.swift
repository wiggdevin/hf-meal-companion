// swift-tools-version: 6.2
import PackageDescription

// Meal Companion's native Apple package (BAMA layout).
// The four library targets below the UI are plain Swift 6 with no SwiftUI, so `swift test`
// runs headless. Only the executable target defaults to the main actor.
let package = Package(
    name: "MealCompanion",
    platforms: [.macOS(.v15), .iOS(.v18), .watchOS(.v11)],
    products: [
        .library(name: "MealCore", targets: ["MealCore"]),
        .library(name: "MealAPI", targets: ["MealAPI"]),
        .library(name: "MealPersistence", targets: ["MealPersistence"]),
        .library(name: "HealthKitBridge", targets: ["HealthKitBridge"]),
        .library(name: "HarvestUI", targets: ["HarvestUI"]),
        // The macOS app binary is also the agent CLI and the stdio MCP server.
        .executable(name: "MealCompanion", targets: ["MealCompanionApp"]),
    ],
    targets: [
        .target(name: "MealCore"),
        .target(name: "MealAPI", dependencies: ["MealCore"]),
        .target(name: "MealPersistence", dependencies: ["MealCore"]),
        .target(name: "HealthKitBridge", dependencies: ["MealCore", "MealPersistence"]),
        .target(
            name: "HarvestUI",
            dependencies: ["MealCore", "MealAPI", "MealPersistence", "HealthKitBridge"]
        ),
        .executableTarget(
            name: "MealCompanionApp",
            dependencies: ["MealCore", "MealAPI", "MealPersistence", "HealthKitBridge", "HarvestUI"],
            // App code runs on the main actor unless it says otherwise (BAMA rule).
            swiftSettings: [.defaultIsolation(MainActor.self)]
        ),
        .testTarget(
            name: "MealCoreTests",
            dependencies: ["MealCore", "MealAPI", "MealPersistence", "HealthKitBridge", "HarvestUI"]
        ),
    ]
)
