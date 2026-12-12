import Foundation

// Design tokens for the native app, as plain values (no SwiftUI here, so this module stays headless).
//
// The type keeps the brief's name, but every value comes from the repo's current design contract:
// `DESIGN.md` "High Frequency" (2026-11-18), exported as `app/design-tokens.css`. That contract
// supersedes the earlier Harvest palette (olive #4F5343, matte charcoal #1D1D1C, cream #E2DCD0),
// which is NOT used: "Pure white and black grounds only … no green, no purple, no brown, oat or beige."
// A theme change edits these values only; views read roles, never a literal.

public struct TokenColor: Sendable, Hashable {
    public let hex: UInt32
    public let opacity: Double

    public init(_ hex: UInt32, opacity: Double = 1) {
        self.hex = hex
        self.opacity = opacity
    }

    public var red: Double { Double((hex >> 16) & 0xFF) / 255 }
    public var green: Double { Double((hex >> 8) & 0xFF) / 255 }
    public var blue: Double { Double(hex & 0xFF) / 255 }

    public func withOpacity(_ value: Double) -> TokenColor { TokenColor(hex, opacity: value) }

    /// WCAG relative luminance, for contrast checks in tests.
    public var luminance: Double {
        func channel(_ c: Double) -> Double { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
    }

    public static func contrast(_ a: TokenColor, _ b: TokenColor) -> Double {
        let (hi, lo) = (max(a.luminance, b.luminance), min(a.luminance, b.luminance))
        return (hi + 0.05) / (lo + 0.05)
    }
}

public enum HarvestTokens {
    // MARK: Colors (DESIGN.md `colors`)
    public enum Palette {
        public static let ground = TokenColor(0xFFFFFF)          // surface / ground: pure white
        public static let groundDark = TokenColor(0x000000)      // the black ground
        public static let ink = TokenColor(0x141A19)             // primary / on-surface
        public static let secondary = TokenColor(0xF2F2F0)       // recess, secondary buttons
        public static let hairline = TokenColor(0xE6E6E3)        // border
        public static let field = TokenColor(0xF6F6F4)           // inputs
        public static let textSecondary = TokenColor(0x3A403E)
        public static let textMuted = TokenColor(0x5B5F5B)
        public static let textFaint = TokenColor(0x6A6E6A)

        // Black hero surfaces (basalt matte) and the content colours that sit on them.
        public static let basaltTop = TokenColor(0x1C2220)
        public static let basaltBottom = TokenColor(0x141917)
        public static let oliveDeep = TokenColor(0x0B0F0E)
        public static let charcoalDeep = TokenColor(0x0F1413)
        public static let bone = TokenColor(0xF2EDE4)            // light content on black
        public static let ash = TokenColor(0x9AA19C)             // muted content on black

        // Teal: logo, protein, links.
        public static let teal = TokenColor(0x3DB8B4)
        public static let tealEnd = TokenColor(0x72CCC7)
        public static let tealLink = TokenColor(0x1C716E)
        public static let tealOnBlack = TokenColor(0x52C0BC)

        // Clay accent.
        public static let clay = TokenColor(0xB5562F)
        public static let clay300 = TokenColor(0xE3A383)
        public static let clay100 = TokenColor(0xF4E1D5)
        public static let kcalInk = TokenColor(0x8E3F1F)
        public static let kcalOnBlack = TokenColor(0xE3A383)

        // Status: base, ink, wash.
        public static let yellow = TokenColor(0xD9A23A)
        public static let yellowInk = TokenColor(0x8A5A0B)
        public static let yellowWash = TokenColor(0xFBF0D9)
        public static let red = TokenColor(0xC4342B)
        public static let redInk = TokenColor(0xB3261E)
        public static let redWash = TokenColor(0xFBE9E7)
    }

    /// Macro data hues (fill start, fill end).
    public enum Macro: String, Sendable, CaseIterable {
        case calories, protein, carbs, fat, water

        public var fill: TokenColor {
            switch self {
            case .calories: Palette.bone
            case .protein: Palette.teal
            case .carbs: Palette.clay300
            case .fat: Palette.ash
            case .water: TokenColor(0x5F86A3)
            }
        }

        public var fillEnd: TokenColor {
            switch self {
            case .calories: Palette.bone
            case .protein: Palette.tealEnd
            case .carbs: TokenColor(0xF0C7B0)
            case .fat: TokenColor(0xC9CCC6)
            case .water: TokenColor(0xA9C2D3)
            }
        }

        /// The ink for the figure on a white ground.
        public var ink: TokenColor {
            switch self {
            case .calories: Palette.kcalInk
            case .protein: Palette.tealLink
            case .carbs: Palette.clay
            case .fat: Palette.textMuted
            case .water: TokenColor(0x5F86A3)
            }
        }

        public var title: String {
            switch self {
            case .calories: "Calories"
            case .protein: "Protein"
            case .carbs: "Carbs"
            case .fat: "Fat"
            case .water: "Water"
            }
        }
    }

    // MARK: Typography (DESIGN.md `typography`)
    public struct TypeStyle: Sendable, Hashable {
        public enum Family: String, Sendable, CaseIterable { case display = "Archivo", body = "Inter", accent = "Instrument Serif" }
        public let family: Family
        public let size: Double
        public let lineHeight: Double
        public let weight: Int
        /// Tracking in em.
        public let tracking: Double
        public let uppercase: Bool
        public let tabular: Bool
        public let italic: Bool

        public init(_ family: Family, _ size: Double, _ lineHeight: Double, weight: Int = 400, tracking: Double = 0,
                    uppercase: Bool = false, tabular: Bool = false, italic: Bool = false) {
            self.family = family
            self.size = size
            self.lineHeight = lineHeight
            self.weight = weight
            self.tracking = tracking
            self.uppercase = uppercase
            self.tabular = tabular
            self.italic = italic
        }
    }

    public enum Typography {
        public static let displayLg = TypeStyle(.display, 64, 64, weight: 600, tracking: -0.03)
        public static let displayMd = TypeStyle(.display, 40, 44, weight: 600, tracking: -0.02)
        public static let headingSm = TypeStyle(.display, 20, 26, weight: 600)
        public static let numeralXl = TypeStyle(.display, 48, 48, weight: 600, tracking: -0.02, tabular: true)
        public static let numeralLg = TypeStyle(.display, 32, 36, weight: 600, tracking: -0.01, tabular: true)
        public static let numeralMd = TypeStyle(.display, 24, 28, weight: 600, tabular: true)
        public static let bodyMd = TypeStyle(.body, 14, 22)
        public static let bodySm = TypeStyle(.body, 12, 18)
        public static let labelMd = TypeStyle(.body, 14, 20, weight: 500)
        public static let eyebrow = TypeStyle(.body, 12, 16, weight: 600, tracking: 0.12, uppercase: true)
        public static let eyebrowSm = TypeStyle(.body, 10, 14, weight: 600, tracking: 0.08, uppercase: true)
        public static let accent = TypeStyle(.accent, 20, 26, italic: true)
    }

    // MARK: Shape and rhythm
    public enum Radius {
        public static let sm: Double = 12
        public static let md: Double = 16
        public static let lg: Double = 24
        public static let xl: Double = 32
        public static let full: Double = 9999
    }

    public enum Spacing {
        public static let xs: Double = 4
        public static let sm: Double = 8
        public static let md: Double = 12
        public static let lg: Double = 16
        public static let xl: Double = 20
        public static let gap: Double = 16
        public static let cardPadding: Double = 20
        public static let sectionPadding: Double = 16
        /// Minimum touch target (DESIGN.md: ≥ 44).
        public static let touchTarget: Double = 44
    }
}
