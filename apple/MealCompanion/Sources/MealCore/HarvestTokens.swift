import Foundation

// Headless JADOS design tokens (`DESIGN.md`, exported as `app/design-tokens.css`).
public struct TokenColor: Sendable, Hashable {
    public let hex: UInt32
    public let opacity: Double
    public init(_ hex: UInt32, opacity: Double = 1) { (self.hex, self.opacity) = (hex, opacity) }
    public var red: Double { Double((hex >> 16) & 0xFF) / 255 }
    public var green: Double { Double((hex >> 8) & 0xFF) / 255 }
    public var blue: Double { Double(hex & 0xFF) / 255 }
    public func withOpacity(_ value: Double) -> TokenColor { TokenColor(hex, opacity: value) }
    public var luminance: Double {
        func ch(_ c: Double) -> Double { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * ch(red) + 0.7152 * ch(green) + 0.0722 * ch(blue)
    }
    public static func contrast(_ a: TokenColor, _ b: TokenColor) -> Double {
        (max(a.luminance, b.luminance) + 0.05) / (min(a.luminance, b.luminance) + 0.05)
    }
}
public enum HarvestTokens {
    public enum Palette {
        public static let ground = TokenColor(0xFFFFFF), groundDark = TokenColor(0x000000)
        public static let ink = TokenColor(0x141A19), secondary = TokenColor(0xF2F2F0)
        public static let hairline = TokenColor(0xE6E6E3), field = TokenColor(0xF6F6F4)
        public static let textSecondary = TokenColor(0x3A403E), textMuted = TokenColor(0x5B5F5B), textFaint = TokenColor(0x6A6E6A)
        public static let basaltTop = TokenColor(0x1C2220), basaltBottom = TokenColor(0x141917)
        public static let oliveDeep = TokenColor(0x0B0F0E), charcoalDeep = TokenColor(0x0F1413)
        public static let bone = TokenColor(0xF2EDE4), ash = TokenColor(0x9AA19C)
        public static let teal = TokenColor(0x3DB8B4), tealEnd = TokenColor(0x72CCC7)
        public static let tealLink = TokenColor(0x1C716E), tealOnBlack = TokenColor(0x52C0BC)
        public static let clay = TokenColor(0xB5562F), clay300 = TokenColor(0xE3A383), clay100 = TokenColor(0xF4E1D5)
        public static let kcalInk = TokenColor(0x8E3F1F), kcalOnBlack = TokenColor(0xE3A383)
        public static let yellow = TokenColor(0xD9A23A), yellowInk = TokenColor(0x8A5A0B), yellowWash = TokenColor(0xFBF0D9)
        public static let red = TokenColor(0xC4342B), redInk = TokenColor(0xB3261E), redWash = TokenColor(0xFBE9E7)
    }
    public enum Macro: String, Sendable, CaseIterable {
        case calories, protein, carbs, fat, water
        private var spec: (fill: TokenColor, fillEnd: TokenColor, ink: TokenColor, title: String) {
            switch self {
            case .calories: (Palette.bone, Palette.bone, Palette.kcalInk, "Calories")
            case .protein: (Palette.teal, Palette.tealEnd, Palette.tealLink, "Protein")
            case .carbs: (Palette.clay300, TokenColor(0xF0C7B0), Palette.clay, "Carbs")
            case .fat: (Palette.ash, TokenColor(0xC9CCC6), Palette.textMuted, "Fat")
            case .water: (TokenColor(0x5F86A3), TokenColor(0xA9C2D3), TokenColor(0x5F86A3), "Water")
            }
        }
        public var fill: TokenColor { spec.fill }
        public var fillEnd: TokenColor { spec.fillEnd }
        public var ink: TokenColor { spec.ink }
        public var title: String { spec.title }
    }
    public struct TypeStyle: Sendable, Hashable {
        public enum Family: String, Sendable, CaseIterable { case display = "Archivo", body = "Inter", accent = "Instrument Serif" }
        public let family: Family
        public let size, lineHeight, tracking: Double
        public let weight: Int
        public let uppercase, tabular, italic: Bool
        public init(_ family: Family, _ size: Double, _ lineHeight: Double, weight: Int = 400, tracking: Double = 0,
                    uppercase: Bool = false, tabular: Bool = false, italic: Bool = false) {
            (self.family, self.size, self.lineHeight, self.weight) = (family, size, lineHeight, weight)
            (self.tracking, self.uppercase, self.tabular, self.italic) = (tracking, uppercase, tabular, italic)
        }
    }
    public enum Typography {
        public static let displayLg = TypeStyle(.display, 64, 64, weight: 600, tracking: -0.03)
        public static let displayMd = TypeStyle(.display, 40, 44, weight: 600, tracking: -0.02)
        public static let headingSm = TypeStyle(.display, 20, 26, weight: 600)
        public static let numeralXl = TypeStyle(.display, 48, 48, weight: 600, tracking: -0.02, tabular: true)
        public static let numeralLg = TypeStyle(.display, 32, 36, weight: 600, tracking: -0.01, tabular: true)
        public static let numeralMd = TypeStyle(.display, 24, 28, weight: 600, tabular: true)
        public static let bodyMd = TypeStyle(.body, 14, 22), bodySm = TypeStyle(.body, 12, 18)
        public static let labelMd = TypeStyle(.body, 14, 20, weight: 500)
        public static let eyebrow = TypeStyle(.body, 12, 16, weight: 600, tracking: 0.12, uppercase: true)
        public static let eyebrowSm = TypeStyle(.body, 10, 14, weight: 600, tracking: 0.08, uppercase: true)
        public static let accent = TypeStyle(.accent, 20, 26, italic: true)
    }
    public enum Radius {
        public static let sm: Double = 12, md: Double = 16, lg: Double = 24, xl: Double = 32, full: Double = 9999
    }
    public enum Spacing {
        public static let xs: Double = 4, sm: Double = 8, md: Double = 12, lg: Double = 16, xl: Double = 20
        public static let gap: Double = 16, cardPadding: Double = 20, sectionPadding: Double = 16, touchTarget: Double = 44
    }
}
