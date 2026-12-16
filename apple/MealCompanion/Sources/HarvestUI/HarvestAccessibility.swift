import SwiftUI
import MealCore

/// Shared Apple Accessibility helpers for JADOS native SwiftUI views:
/// - Natural VoiceOver summaries (calories, macros, water, meals, workouts, social cards)
/// - Dynamic Type scaling factors and adaptive stacking threshold (`>= .accessibility1`)
/// - Apple HIG 44x44 pt minimum touch-target helper
/// - Reduce Motion animation helper
public enum HarvestAccessibility: Sendable {
    /// Apple HIG minimum touch target dimension (44x44 pt).
    public static let minimumTouchTarget: CGFloat = HarvestTokens.Spacing.touchTarget

    /// Returns whether dense horizontal rows should stack vertically for large Dynamic Type sizes.
    public static func prefersVerticalLayout(for size: DynamicTypeSize) -> Bool {
        size.isAccessibilitySize
    }

    /// Approximate Dynamic Type multiplier for fallback system fonts (which otherwise use fixed point sizes).
    public static func fontScaleFactor(for size: DynamicTypeSize) -> CGFloat {
        switch size {
        case .xSmall: 0.85
        case .small: 0.90
        case .medium: 0.95
        case .large: 1.00
        case .xLarge: 1.08
        case .xxLarge: 1.16
        case .xxxLarge: 1.24
        case .accessibility1: 1.38
        case .accessibility2: 1.54
        case .accessibility3: 1.72
        case .accessibility4: 1.90
        case .accessibility5: 2.08
        @unknown default: 1.00
        }
    }

    /// Natural VoiceOver description for a calorie balance hero.
    public static func caloriesValue(left: Double, target: Double) -> String {
        let leftInt = max(0, Int(left.rounded()))
        let targetInt = max(0, Int(target.rounded()))
        return "\(leftInt) of \(targetInt) calories"
    }

    /// Natural VoiceOver value for a macro progress bar.
    public static func macroValue(eaten: Double, target: Double, unit: String = "g") -> String {
        let eatenInt = max(0, Int(eaten.rounded()))
        let targetInt = max(0, Int(target.rounded()))
        let spokenUnit = spokenUnitName(unit)
        if target > 0 {
            let pct = max(0, Int(((eaten / target) * 100).rounded()))
            return "\(eatenInt) of \(targetInt) \(spokenUnit), \(pct) percent"
        }
        return "\(eatenInt) \(spokenUnit)"
    }

    /// Natural VoiceOver description for a water intake card.
    public static func waterValue(waterMl: Double, goalMl: Double?) -> String {
        let waterInt = max(0, Int(waterMl.rounded()))
        if let goalMl, goalMl > 0 {
            let goalInt = Int(goalMl.rounded())
            let pct = max(0, Int(((waterMl / goalMl) * 100).rounded()))
            return "\(waterInt) of \(goalInt) milliliters, \(pct) percent"
        }
        return "\(waterInt) milliliters"
    }

    /// Natural VoiceOver description for a meal card on TodayView.
    public static func mealCardSummary(
        title: String,
        time: String?,
        eaten: Bool,
        macros: MacroTargets,
        itemNames: [String]
    ) -> String {
        var parts: [String] = [title]
        if let time, !time.isEmpty {
            parts.append(time)
        }
        if eaten {
            parts.append("Eaten")
        }
        parts.append(
            "\(Int(macros.kcal.rounded())) calories, \(Int(macros.protein.rounded())) grams protein, \(Int(macros.carbs.rounded())) grams carbs, \(Int(macros.fat.rounded())) grams fat"
        )
        if !itemNames.isEmpty {
            parts.append(itemNames.joined(separator: ", "))
        }
        return parts.joined(separator: ". ")
    }

    /// Natural VoiceOver description for a workout history row.
    public static func workoutRowSummary(
        modalityTitle: String,
        dateText: String,
        minutes: Int,
        activeKcal: Int?
    ) -> String {
        var parts: [String] = ["\(modalityTitle) workout", dateText, "\(minutes) minutes"]
        if let activeKcal {
            parts.append("\(activeKcal) active calories")
        }
        return parts.joined(separator: ", ")
    }

    /// Natural VoiceOver description for a macro line (`P · C · F`) on Coach cards.
    public static func coachMacrosSummary(_ macros: MacroTargets) -> String {
        "\(Int(macros.kcal.rounded())) calories, \(Int(macros.protein.rounded())) grams protein, \(Int(macros.carbs.rounded())) grams carbs, \(Int(macros.fat.rounded())) grams fat"
    }

    /// Full spoken weekday name for onboarding training-day buttons (`0` = Sunday ... `6` = Saturday).
    public static func weekdayFullName(_ day: Int) -> String {
        let names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        return names[max(0, min(6, day))]
    }

    /// Natural VoiceOver description for a social feed post metadata block.
    public static func socialPostSummary(
        authorHandle: String,
        tribe: JadasTribe,
        city: String?,
        caption: String,
        formattedCost: String?,
        recipeTitle: String?
    ) -> String {
        var parts: [String] = ["Post by @\(authorHandle)", "\(tribe.title) tribe"]
        if let city, !city.isEmpty { parts.append(city) }
        if !caption.isEmpty { parts.append(caption) }
        if let formattedCost, !formattedCost.isEmpty { parts.append("Meal cost \(formattedCost)") }
        if let recipeTitle, !recipeTitle.isEmpty { parts.append("Recipe: \(recipeTitle)") }
        return parts.joined(separator: ". ")
    }

    /// Natural VoiceOver description for the post body (`city`, `caption`, and `tags`) without repeating
    /// adjacent author, tribe, cost, or recipe controls that are already exposed separately.
    public static func socialPostDetailsSummary(
        city: String?,
        caption: String,
        tags: [String]
    ) -> String {
        var parts: [String] = []
        if let city, !city.isEmpty { parts.append("Location: \(city)") }
        if !caption.isEmpty { parts.append(caption) }
        let cleanTags = tags
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "") }
            .filter { !$0.isEmpty }
        if !cleanTags.isEmpty {
            parts.append("Tags: \(cleanTags.joined(separator: ", "))")
        }
        return parts.joined(separator: ". ")
    }

    /// Returns `nil` when Reduce Motion is active so SwiftUI skips spring/slide motion cleanly.
    public static func animation(_ preferred: Animation, reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : preferred
    }

    /// Expands abbreviated nutrition units for clearer VoiceOver speech.
    public static func spokenUnitName(_ unit: String) -> String {
        switch unit.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "g": "grams"
        case "mg": "milligrams"
        case "ml": "milliliters"
        case "kcal": "calories"
        case "bpm": "beats per minute"
        case "ms": "milliseconds"
        default: unit
        }
    }
}

/// Switches a dense horizontal layout to a vertical stack when Dynamic Type reaches accessibility sizes,
/// preventing truncation or clipping of primary metric values.
public struct AdaptiveStack<Content: SwiftUI.View>: SwiftUI.View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let horizontalAlignment: HorizontalAlignment
    let verticalAlignment: VerticalAlignment
    let spacing: CGFloat
    let content: Content

    public init(
        horizontalAlignment: HorizontalAlignment = .leading,
        verticalAlignment: VerticalAlignment = .center,
        spacing: CGFloat = HarvestTheme.S.sm,
        @ViewBuilder content: () -> Content
    ) {
        self.horizontalAlignment = horizontalAlignment
        self.verticalAlignment = verticalAlignment
        self.spacing = spacing
        self.content = content()
    }

    public var body: some SwiftUI.View {
        if HarvestAccessibility.prefersVerticalLayout(for: dynamicTypeSize) {
            VStack(alignment: horizontalAlignment, spacing: spacing) {
                content
            }
        } else {
            HStack(alignment: verticalAlignment, spacing: spacing) {
                content
            }
        }
    }
}

/// Renders leading and trailing views side-by-side at standard Dynamic Type sizes (with a `Spacer`),
/// and stacks them vertically without an extra vertical `Spacer` at accessibility Dynamic Type sizes.
public struct AdaptiveRow<Leading: SwiftUI.View, Trailing: SwiftUI.View>: SwiftUI.View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let verticalAlignment: VerticalAlignment
    let spacing: CGFloat
    let leading: Leading
    let trailing: Trailing

    public init(
        verticalAlignment: VerticalAlignment = .center,
        spacing: CGFloat = HarvestTheme.S.sm,
        @ViewBuilder leading: () -> Leading,
        @ViewBuilder trailing: () -> Trailing
    ) {
        self.verticalAlignment = verticalAlignment
        self.spacing = spacing
        self.leading = leading()
        self.trailing = trailing()
    }

    public var body: some SwiftUI.View {
        if HarvestAccessibility.prefersVerticalLayout(for: dynamicTypeSize) {
            VStack(alignment: .leading, spacing: spacing) {
                leading
                trailing
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(alignment: verticalAlignment, spacing: spacing) {
                leading
                Spacer(minLength: spacing)
                trailing
            }
        }
    }
}

extension SwiftUI.View {
    /// Enforces Apple HIG's >= 44x44 pt hit target with a full rectangular hit shape.
    public func accessibleTouchTarget(
        minWidth: CGFloat = HarvestAccessibility.minimumTouchTarget,
        minHeight: CGFloat = HarvestAccessibility.minimumTouchTarget
    ) -> some SwiftUI.View {
        frame(minWidth: minWidth, minHeight: minHeight)
            .contentShape(Rectangle())
    }
}
