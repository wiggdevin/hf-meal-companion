import Foundation
import SwiftUI
import Testing
@testable import MealCore
@testable import HarvestUI

@Suite("Apple Accessibility (VoiceOver, HIG Touch Targets, Dynamic Type, Reduce Motion)")
struct AppleAccessibilityTests {
    @Test("Apple HIG minimum touch target is at least 44 pt")
    func minimumTouchTargetIsAtLeast44pt() {
        #expect(HarvestAccessibility.minimumTouchTarget >= 44)
        #expect(HarvestTokens.Spacing.touchTarget >= 44)
    }

    @Test("Dynamic Type switches to vertical stacking at accessibility1 and scales fallback fonts monotonically")
    func dynamicTypeScalingAndAdaptiveLayout() {
        let standardSizes: [DynamicTypeSize] = [.xSmall, .small, .medium, .large, .xLarge, .xxLarge, .xxxLarge]
        let accessibilitySizes: [DynamicTypeSize] = [
            .accessibility1, .accessibility2, .accessibility3, .accessibility4, .accessibility5,
        ]

        for size in standardSizes {
            #expect(!HarvestAccessibility.prefersVerticalLayout(for: size))
        }
        for size in accessibilitySizes {
            #expect(HarvestAccessibility.prefersVerticalLayout(for: size))
        }

        let ordered = standardSizes + accessibilitySizes
        var previous: CGFloat = 0
        for size in ordered {
            let factor = HarvestAccessibility.fontScaleFactor(for: size)
            #expect(factor > previous)
            previous = factor
        }
        #expect(HarvestAccessibility.fontScaleFactor(for: .large) == 1.0)
        #expect(HarvestAccessibility.fontScaleFactor(for: .accessibility5) >= 2.0)
    }

    @Test("Reduce Motion suppresses SwiftUI animations when enabled")
    func reduceMotionAnimationGuard() {
        #expect(HarvestAccessibility.animation(.spring(duration: 0.35), reduceMotion: true) == nil)
        #expect(HarvestAccessibility.animation(.easeOut(duration: 0.2), reduceMotion: false) != nil)
    }

    @Test("VoiceOver summaries expand units naturally without robotic fragments")
    func voiceOverSummaries() {
        #expect(HarvestAccessibility.caloriesValue(left: 760.4, target: 2200) == "760 of 2200 calories")
        #expect(HarvestAccessibility.macroValue(eaten: 98, target: 160, unit: "g") == "98 of 160 grams, 61 percent")
        #expect(HarvestAccessibility.waterValue(waterMl: 1500, goalMl: 2500) == "1500 of 2500 milliliters, 60 percent")
        #expect(HarvestAccessibility.waterValue(waterMl: 500, goalMl: nil) == "500 milliliters")

        let mealSummary = HarvestAccessibility.mealCardSummary(
            title: "Dinner",
            time: "18:30",
            eaten: true,
            macros: MacroTargets(kcal: 620, protein: 42, carbs: 70, fat: 18),
            itemNames: ["Salmon, 150 grams", "Rice, 100 grams"]
        )
        #expect(mealSummary.contains("Dinner"))
        #expect(mealSummary.contains("18:30"))
        #expect(mealSummary.contains("Eaten"))
        #expect(mealSummary.contains("620 calories, 42 grams protein, 70 grams carbs, 18 grams fat"))
        #expect(mealSummary.contains("Salmon, 150 grams"))

        let workoutSummary = HarvestAccessibility.workoutRowSummary(
            modalityTitle: "Strength",
            dateText: "Dec 12, 8:00 AM",
            minutes: 45,
            activeKcal: 320
        )
        #expect(workoutSummary == "Strength workout, Dec 12, 8:00 AM, 45 minutes, 320 active calories")

        let socialSummary = HarvestAccessibility.socialPostSummary(
            authorHandle: "chef_a",
            tribe: .sweet,
            city: "Los Angeles",
            caption: "Protein waffles",
            formattedCost: "$4.50",
            recipeTitle: "Berry waffles"
        )
        #expect(socialSummary.contains("Post by @chef_a"))
        #expect(socialSummary.contains("Sweet tribe"))
        #expect(socialSummary.contains("Meal cost $4.50"))
        #expect(socialSummary.contains("Recipe: Berry waffles"))

        let detailsSummary = HarvestAccessibility.socialPostDetailsSummary(
            city: "Los Angeles",
            caption: "Protein waffles",
            tags: ["#highprotein", "sweet"]
        )
        #expect(detailsSummary == "Location: Los Angeles. Protein waffles. Tags: highprotein, sweet")
        #expect(!detailsSummary.contains("@chef_a"))

        #expect(HarvestAccessibility.weekdayFullName(0) == "Sunday")
        #expect(HarvestAccessibility.weekdayFullName(3) == "Wednesday")
        #expect(HarvestAccessibility.weekdayFullName(6) == "Saturday")
    }

    @Test("All MealCompanion SwiftUI view files satisfy Apple HIG touch-target and accessibility contracts")
    func swiftUIViewAccessibilityAudit() throws {
        let packageRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // MealCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // MealCompanion

        let viewRelativePaths = [
            "Sources/HarvestUI/HarvestTheme.swift",
            "Sources/HarvestUI/TodayView.swift",
            "Sources/HarvestUI/CoachView.swift",
            "Sources/HarvestUI/ShoppingView.swift",
            "Sources/HarvestUI/ExerciseSleepView.swift",
            "Sources/HarvestUI/SettingsView.swift",
            "Sources/HarvestUI/SignInView.swift",
            "Sources/HarvestUI/OnboardingView.swift",
            "Sources/HarvestUI/SocialFeedView.swift",
            "Sources/HarvestUI/SocialComposerView.swift",
            "Sources/HarvestUI/SocialMessagesView.swift",
            "Sources/HarvestUI/SocialProfileView.swift",
            "Apps/iOS/JADASWebShellView.swift",
            "Apps/iOS/JadosLaunch.swift",
            "Apps/watchOS/MealCompanionWatchApp.swift",
            "Apps/CookActivity/JadosCookWidget.swift",
        ]

        // Reject any sub-44pt minHeight literal on interactive controls across audited SwiftUI views,
        // and reject `.accessibleTouchTarget()` placed outside a `Button("...") { ... }` closure.
        let sub44Regex = try NSRegularExpression(pattern: #"minHeight:\s*(\d+)"#)
        let outsideButtonRegex = try NSRegularExpression(
            pattern: #"Button\("[^"]*"[^)]*\)\s*\{[^}]*\}\s*(?:\n\s*\.[a-zA-Z0-9_]+\([^)]*\))*\s*\n\s*\.accessibleTouchTarget\("#
        )
        for relPath in viewRelativePaths {
            let fileURL = packageRoot.appending(path: relPath)
            let source = try String(contentsOf: fileURL, encoding: .utf8)
            let nsSource = source as NSString
            let matches = sub44Regex.matches(in: source, range: NSRange(location: 0, length: nsSource.length))
            for match in matches {
                let value = Int(nsSource.substring(with: match.range(at: 1))) ?? 0
                #expect(value >= 44, "Found sub-44pt minHeight:\(value) in \(relPath)")
            }
            let outsideMatches = outsideButtonRegex.matches(in: source, range: NSRange(location: 0, length: nsSource.length))
            #expect(outsideMatches.isEmpty, "Found .accessibleTouchTarget() placed outside Button label in \(relPath)")
        }

        let socialFeedSrc = try String(contentsOf: packageRoot.appending(path: "Sources/HarvestUI/SocialFeedView.swift"), encoding: .utf8)
        #expect(socialFeedSrc.contains("HarvestAccessibility.socialPostDetailsSummary"))
        #expect(!socialFeedSrc.contains(".clipped()\n            .accessibilityHidden(true)"))

        // Verify key reduce-motion, Dynamic Type, and VoiceOver hooks are wired in core views.
        let themeSrc = try String(contentsOf: packageRoot.appending(path: "Sources/HarvestUI/HarvestTheme.swift"), encoding: .utf8)
        #expect(themeSrc.contains("@Environment(\\.dynamicTypeSize)"))
        #expect(themeSrc.contains(".accessibilityAddTraits(isHeader ? .isHeader : [])"))

        let webShellSrc = try String(contentsOf: packageRoot.appending(path: "Apps/iOS/JADASWebShellView.swift"), encoding: .utf8)
        #expect(webShellSrc.contains("reduceMotion ? nil : .easeOut"))
        #expect(webShellSrc.contains(".accessibilityAddTraits(.isHeader)"))

        let watchSrc = try String(contentsOf: packageRoot.appending(path: "Apps/watchOS/MealCompanionWatchApp.swift"), encoding: .utf8)
        #expect(watchSrc.contains("milliliters of water"))
        #expect(watchSrc.contains("minHeight: 44"))

        let cookWidgetSrc = try String(contentsOf: packageRoot.appending(path: "Apps/CookActivity/JadosCookWidget.swift"), encoding: .utf8)
        #expect(cookWidgetSrc.contains(".accessibilityElement(children: .combine)"))
        #expect(cookWidgetSrc.contains(".accessibilityHidden(true)"))
    }
}
