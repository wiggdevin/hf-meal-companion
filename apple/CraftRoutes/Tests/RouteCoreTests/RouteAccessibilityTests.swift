import Foundation
import Testing
@testable import RouteCore

@Suite("CraftRoutes Apple Accessibility")
struct RouteAccessibilityTests {
    @Test("Apple HIG minimum touch target is at least 44 pt")
    func minimumTouchTargetIsAtLeast44pt() {
        #expect(RouteAccessibility.minimumTouchTarget >= 44)
    }

    @Test("VoiceOver summaries read naturally with singular and plural grammar")
    func voiceOverRouteSummaries() {
        #expect(
            RouteAccessibility.activeRecordingSummary(
                sportName: "run",
                paused: false,
                pointCount: 1,
                statusText: "Started 8:00 AM"
            ) == "Recording run, 1 point. Started 8:00 AM"
        )
        #expect(
            RouteAccessibility.activeRecordingSummary(
                sportName: "ride",
                paused: true,
                pointCount: 42,
                statusText: "Started 8:00 AM"
            ) == "Paused ride, 42 points. Started 8:00 AM"
        )
        #expect(
            RouteAccessibility.savedRecordingSummary(
                sportTitle: "Run",
                dateText: "Dec 12, 8:00 AM",
                pointCount: 120,
                ended: true
            ) == "Run, Dec 12, 8:00 AM, 120 points"
        )
        #expect(
            RouteAccessibility.savedRecordingSummary(
                sportTitle: "Ride",
                dateText: "Dec 12, 8:00 AM",
                pointCount: 15,
                ended: false
            ) == "Ride, Dec 12, 8:00 AM, 15 points, interrupted"
        )
        #expect(
            RouteAccessibility.healthWorkoutSummary(
                sportTitle: "Run",
                dateText: "Dec 12, 8:00 AM",
                durationText: "32 min",
                sourceName: "Apple Watch"
            ) == "Run, Dec 12, 8:00 AM, 32 min, from Apple Watch"
        )
        #expect(
            RouteAccessibility.routeSummaryText(
                distanceText: "5.2 km",
                keptPoints: 340,
                segmentCount: 1,
                timeZoneId: "America/Los_Angeles"
            ) == "Distance 5.2 km, 340 points, 1 part, time zone America/Los_Angeles"
        )
    }

    @Test("All CraftRoutes App SwiftUI views enforce >= 44 pt touch targets, VoiceOver semantics, Dynamic Type, and Reduce Motion")
    func craftRoutesAppAccessibilityAudit() throws {
        let packageRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // RouteCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // CraftRoutes

        let files = [
            "App/CraftRoutesApp.swift",
            "App/RecordSection.swift",
            "App/HealthSection.swift",
            "App/Export.swift",
        ]

        let sub44Regex = try NSRegularExpression(pattern: #"minHeight:\s*(\d+)"#)
        let outsideButtonFrameRegex = try NSRegularExpression(
            pattern: #"Button\("[^"]*"[^)]*\)\s*\{[^}]*\}\s*\n?\s*\.frame\("#
        )
        for relPath in files {
            let source = try String(contentsOf: packageRoot.appending(path: relPath), encoding: .utf8)
            let nsSource = source as NSString
            let matches = sub44Regex.matches(in: source, range: NSRange(location: 0, length: nsSource.length))
            for match in matches {
                let value = Int(nsSource.substring(with: match.range(at: 1))) ?? 0
                #expect(value >= 44, "Found sub-44pt minHeight:\(value) in \(relPath)")
            }
            let outsideMatches = outsideButtonFrameRegex.matches(in: source, range: NSRange(location: 0, length: nsSource.length))
            #expect(outsideMatches.isEmpty, "Found .frame(...) placed outside Button label in \(relPath)")
        }

        let recordSrc = try String(contentsOf: packageRoot.appending(path: "App/RecordSection.swift"), encoding: .utf8)
        #expect(recordSrc.contains("@Environment(\\.accessibilityReduceMotion)"))
        #expect(recordSrc.contains("@Environment(\\.dynamicTypeSize)"))
        #expect(recordSrc.contains("RouteAccessibility.activeRecordingSummary"))
        #expect(recordSrc.contains("RouteAccessibility.savedRecordingSummary"))
        #expect(recordSrc.contains(".contentShape(Rectangle())"))
        #expect(recordSrc.contains(".accessibilityAddTraits(.isButton)"))

        let healthSrc = try String(contentsOf: packageRoot.appending(path: "App/HealthSection.swift"), encoding: .utf8)
        #expect(healthSrc.contains("RouteAccessibility.healthWorkoutSummary"))
        #expect(healthSrc.contains(".accessibilityAddTraits(.isHeader)"))
        #expect(healthSrc.contains(".accessibilityAddTraits(.isButton)"))

        let exportSrc = try String(contentsOf: packageRoot.appending(path: "App/Export.swift"), encoding: .utf8)
        #expect(exportSrc.contains("@Environment(\\.dynamicTypeSize)"))
        #expect(exportSrc.contains(".accessibilityHint("))
    }
}
