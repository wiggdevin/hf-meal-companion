import SwiftUI
import MealCore

public enum HarvestAccessibility: Sendable {
    public static let minimumTouchTarget: CGFloat = HarvestTokens.Spacing.touchTarget
    private static let scales: [DynamicTypeSize: CGFloat] = [
        .xSmall: 0.85, .small: 0.90, .medium: 0.95, .large: 1.00, .xLarge: 1.08, .xxLarge: 1.16,
        .xxxLarge: 1.24, .accessibility1: 1.38, .accessibility2: 1.54, .accessibility3: 1.72,
        .accessibility4: 1.90, .accessibility5: 2.08, ]
    private static let units: [String: String] = [
        "g": "grams", "mg": "milligrams", "ml": "milliliters", "kcal": "calories", "bpm": "beats per minute", "ms": "milliseconds",
    ]
    private static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    public static func prefersVerticalLayout(for size: DynamicTypeSize) -> Bool { size.isAccessibilitySize }
    public static func fontScaleFactor(for size: DynamicTypeSize) -> CGFloat { scales[size] ?? 1.00 }
    public static func weekdayFullName(_ day: Int) -> String { weekdays[max(0, min(6, day))] }
    public static func animation(_ preferred: Animation, reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : preferred
    }
    public static func spokenUnitName(_ unit: String) -> String {
        units[unit.trimmed.lowercased()] ?? unit
    }
    public static func caloriesValue(left: Double, target: Double) -> String {
        "\(max(0, Int(left.rounded()))) of \(max(0, Int(target.rounded()))) calories"
    }
    public static func macroValue(eaten: Double, target: Double, unit: String = "g") -> String {
        let base = "\(max(0, Int(eaten.rounded())))", spoken = spokenUnitName(unit)
        guard target > 0 else { return "\(base) \(spoken)" }
        let pct = max(0, Int(((eaten / target) * 100).rounded()))
        return "\(base) of \(max(0, Int(target.rounded()))) \(spoken), \(pct) percent"
    }
    public static func waterValue(waterMl: Double, goalMl: Double?) -> String {
        let amount = max(0, Int(waterMl.rounded()))
        guard let goalMl, goalMl > 0 else { return "\(amount) milliliters" }
        let pct = max(0, Int(((waterMl / goalMl) * 100).rounded()))
        return "\(amount) of \(Int(goalMl.rounded())) milliliters, \(pct) percent"
    }
    public static func coachMacrosSummary(_ m: MacroTargets) -> String {
        "\(Int(m.kcal.rounded())) calories, \(Int(m.protein.rounded())) grams protein, "
            + "\(Int(m.carbs.rounded())) grams carbs, \(Int(m.fat.rounded())) grams fat"
    }
    public static func mealCardSummary( title: String, time: String?, eaten: Bool, macros: MacroTargets, itemNames: [String]
    ) -> String {
        var parts = [title]
        if let time, !time.isEmpty { parts.append(time) }
        if eaten { parts.append("Eaten") }
        parts.append(coachMacrosSummary(macros))
        if !itemNames.isEmpty { parts.append(itemNames.joined(separator: ", ")) }
        return parts.joined(separator: ". ")
    }
    public static func workoutRowSummary( modalityTitle: String, dateText: String, minutes: Int, activeKcal: Int?) -> String {
        var parts = ["\(modalityTitle) workout", dateText, "\(minutes) minutes"]
        if let activeKcal { parts.append("\(activeKcal) active calories") }
        return parts.joined(separator: ", ")
    }
    public static func socialPostSummary( authorHandle: String, tribe: JadasTribe, city: String?,
        caption: String, formattedCost: String?, recipeTitle: String?) -> String {
        var parts = ["Post by @\(authorHandle)", "\(tribe.title) tribe"]
        if let city, !city.isEmpty { parts.append(city) }
        if !caption.isEmpty { parts.append(caption) }
        if let formattedCost, !formattedCost.isEmpty { parts.append("Meal cost \(formattedCost)") }
        if let recipeTitle, !recipeTitle.isEmpty { parts.append("Recipe: \(recipeTitle)") }
        return parts.joined(separator: ". ")
    }
    public static func socialPostDetailsSummary(city: String?, caption: String, tags: [String]) -> String {
        var parts: [String] = []
        if let city, !city.isEmpty { parts.append("Location: \(city)") }
        if !caption.isEmpty { parts.append(caption) }
        let clean = tags.map { $0.trimmed.replacingOccurrences(of: "#", with: "") }.filter { !$0.isEmpty }
        if !clean.isEmpty { parts.append("Tags: \(clean.joined(separator: ", "))") }
        return parts.joined(separator: ". ")
    }
}

public struct AdaptiveStack<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let hAlign: HorizontalAlignment
    let vAlign: VerticalAlignment
    let spacing: CGFloat
    let content: Content
    public init(horizontalAlignment: HorizontalAlignment = .leading, verticalAlignment: VerticalAlignment = .center,
                spacing: CGFloat = HarvestTheme.S.sm, @ViewBuilder content: () -> Content) {
        hAlign = horizontalAlignment; vAlign = verticalAlignment; self.spacing = spacing; self.content = content()
    }
    public var body: some View {
        if HarvestAccessibility.prefersVerticalLayout(for: dynamicTypeSize) {
            VStack(alignment: hAlign, spacing: spacing) { content }
        } else {
            HStack(alignment: vAlign, spacing: spacing) { content }
        }
    }
}

public struct AdaptiveRow<Leading: View, Trailing: View>: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let vAlign: VerticalAlignment
    let spacing: CGFloat
    let leading: Leading
    let trailing: Trailing
    public init(verticalAlignment: VerticalAlignment = .center, spacing: CGFloat = HarvestTheme.S.sm,
                @ViewBuilder leading: () -> Leading, @ViewBuilder trailing: () -> Trailing) {
        vAlign = verticalAlignment; self.spacing = spacing; self.leading = leading(); self.trailing = trailing()
    }
    public var body: some View {
        if HarvestAccessibility.prefersVerticalLayout(for: dynamicTypeSize) {
            VStack(alignment: .leading, spacing: spacing) { leading; trailing }.frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(alignment: vAlign, spacing: spacing) { leading; Spacer(minLength: spacing); trailing }
        }
    }
}

extension View {
    public func accessibleTouchTarget(
        minWidth: CGFloat = HarvestAccessibility.minimumTouchTarget, minHeight: CGFloat = HarvestAccessibility.minimumTouchTarget
    ) -> some View {
        frame(minWidth: minWidth, minHeight: minHeight).contentShape(Rectangle())
    }
}
