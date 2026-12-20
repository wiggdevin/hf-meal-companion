import Foundation
public enum RouteAccessibility: Sendable {
    public static let minimumTouchTarget: Double = 44
    public static func activeRecordingSummary(sportName: String, paused: Bool, pointCount: Int, statusText: String) -> String {
        "\(paused ? "Paused" : "Recording") \(sportName), \(plural(pointCount, "point")). \(statusText)" }
    public static func savedRecordingSummary(sportTitle: String, dateText: String, pointCount: Int, ended: Bool) -> String {
        "\(sportTitle), \(dateText), \(plural(pointCount, "point"))\(ended ? "" : ", interrupted")" }
    public static func healthWorkoutSummary(sportTitle: String, dateText: String, durationText: String,
                                            sourceName: String) -> String {
        "\(sportTitle), \(dateText), \(durationText), from \(sourceName)" }
    public static func routeSummaryText(distanceText: String, keptPoints: Int, segmentCount: Int, timeZoneId: String) -> String {
        "Distance \(distanceText), \(plural(keptPoints, "point")), \(plural(segmentCount, "part")), time zone \(timeZoneId)" }
    private static func plural(_ n: Int, _ unit: String) -> String { "\(n) \(unit)\(n == 1 ? "" : "s")" }
}
