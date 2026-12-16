import Foundation

/// Pure VoiceOver and Apple HIG accessibility helpers for CraftRoutes.
/// Kept in RouteCore (no SwiftUI/HealthKit) so `swift test` verifies every spoken summary on macOS.
public enum RouteAccessibility: Sendable {
    /// Apple HIG minimum touch target dimension (44x44 pt).
    public static let minimumTouchTarget: Double = 44

    /// Natural VoiceOver summary for an active recording banner.
    public static func activeRecordingSummary(
        sportName: String,
        paused: Bool,
        pointCount: Int,
        statusText: String
    ) -> String {
        let state = paused ? "Paused \(sportName)" : "Recording \(sportName)"
        let pointWord = pointCount == 1 ? "point" : "points"
        return "\(state), \(pointCount) \(pointWord). \(statusText)"
    }

    /// Natural VoiceOver summary for a saved local recording row.
    public static func savedRecordingSummary(
        sportTitle: String,
        dateText: String,
        pointCount: Int,
        ended: Bool
    ) -> String {
        let pointWord = pointCount == 1 ? "point" : "points"
        let suffix = ended ? "" : ", interrupted"
        return "\(sportTitle), \(dateText), \(pointCount) \(pointWord)\(suffix)"
    }

    /// Natural VoiceOver summary for an Apple Health workout row.
    public static func healthWorkoutSummary(
        sportTitle: String,
        dateText: String,
        durationText: String,
        sourceName: String
    ) -> String {
        "\(sportTitle), \(dateText), \(durationText), from \(sourceName)"
    }

    /// Natural VoiceOver summary for a prepared route card.
    public static func routeSummaryText(
        distanceText: String,
        keptPoints: Int,
        segmentCount: Int,
        timeZoneId: String
    ) -> String {
        let pointWord = keptPoints == 1 ? "point" : "points"
        let partWord = segmentCount == 1 ? "part" : "parts"
        return "Distance \(distanceText), \(keptPoints) \(pointWord), \(segmentCount) \(partWord), time zone \(timeZoneId)"
    }
}
