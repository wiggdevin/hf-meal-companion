import SwiftUI
import MealCore
#if canImport(AppKit)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

// SwiftUI face of `HarvestTokens` (values from DESIGN.md for JADAS). Views read these roles,
// never a literal colour or size.

extension TokenColor {
    public var swiftUI: SwiftUI.Color {
        SwiftUI.Color(.sRGB, red: red, green: green, blue: blue, opacity: opacity)
    }
}

public enum HarvestTheme {
    public typealias P = HarvestTokens.Palette

    // Grounds and surfaces.
    public static let ground = P.ground.swiftUI
    public static let groundDark = P.groundDark.swiftUI
    public static let ink = P.ink.swiftUI
    public static let recess = P.secondary.swiftUI
    public static let hairline = P.hairline.swiftUI
    public static let field = P.field.swiftUI
    public static let textSecondary = P.textSecondary.swiftUI
    public static let textMuted = P.textMuted.swiftUI
    public static let textFaint = P.textFaint.swiftUI

    // Black hero (basalt matte) and its content.
    public static let basalt = LinearGradient(colors: [P.basaltTop.swiftUI, P.basaltBottom.swiftUI],
                                              startPoint: .top, endPoint: .bottom)
    public static let bone = P.bone.swiftUI
    public static let ash = P.ash.swiftUI
    public static let kcalOnBlack = P.kcalOnBlack.swiftUI

    // Accents.
    public static let teal = P.teal.swiftUI
    public static let tealLink = P.tealLink.swiftUI
    public static let clay = P.clay.swiftUI
    public static let clayWash = P.clay100.swiftUI
    public static let yellowInk = P.yellowInk.swiftUI
    public static let yellowWash = P.yellowWash.swiftUI
    public static let redInk = P.redInk.swiftUI
    public static let redWash = P.redWash.swiftUI

    public static func macroFill(_ macro: HarvestTokens.Macro) -> LinearGradient {
        LinearGradient(colors: [macro.fill.swiftUI, macro.fillEnd.swiftUI], startPoint: .leading, endPoint: .trailing)
    }

    // Type. `Font.custom` falls back to the system face when Archivo or Inter is not installed.
    public static func font(_ style: HarvestTokens.TypeStyle) -> Font {
        let relative: Font.TextStyle = style.size >= 32 ? .largeTitle : style.size >= 20 ? .title3 : style.size >= 14 ? .body : .caption
        // The HF faces are not bundled yet; without them use the system face so nothing logs a
        // missing-font fallback. Bundling the fonts (OFL) switches this on with no other change.
        var font = installedFamilies.contains(style.family.rawValue)
            ? Font.custom(style.family.rawValue, size: style.size, relativeTo: relative).weight(weight(style.weight))
            : Font.system(size: style.size, weight: weight(style.weight),
                          design: style.family == .accent ? .serif : .default)
        if style.tabular { font = font.monospacedDigit() }
        if style.italic { font = font.italic() }
        return font
    }

    static let installedFamilies: Set<String> = Set(HarvestTokens.TypeStyle.Family.allCases.map(\.rawValue).filter { name in
        #if canImport(AppKit) && !targetEnvironment(macCatalyst)
        NSFont(name: name, size: 12) != nil
        #elseif canImport(UIKit)
        UIFont(name: name, size: 12) != nil
        #else
        false
        #endif
    })

    static func weight(_ value: Int) -> Font.Weight {
        switch value {
        case ..<450: .regular
        case ..<550: .medium
        case ..<650: .semibold
        default: .bold
        }
    }

    public typealias S = HarvestTokens.Spacing
    public typealias R = HarvestTokens.Radius
}

/// Applies a type style: font, tracking, line spacing and case.
public struct TypeStyleModifier: ViewModifier {
    let style: HarvestTokens.TypeStyle

    public func body(content: Content) -> some SwiftUI.View {
        content
            .font(HarvestTheme.font(style))
            .tracking(style.tracking * style.size)
            .lineSpacing(max(0, style.lineHeight - style.size * 1.2))
            .textCase(style.uppercase ? .uppercase : nil)
    }
}

extension SwiftUI.View {
    public func typeStyle(_ style: HarvestTokens.TypeStyle) -> some SwiftUI.View { modifier(TypeStyleModifier(style: style)) }

    /// A white card on the white ground: hairline border, 24 pt radius, 20 pt padding.
    public func harvestCard() -> some SwiftUI.View {
        padding(HarvestTheme.S.cardPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(HarvestTheme.ground, in: RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
                .strokeBorder(HarvestTheme.hairline, lineWidth: 1))
    }

    /// The black hero card (basalt matte): bone content.
    public func heroCard() -> some SwiftUI.View {
        padding(HarvestTheme.S.cardPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(HarvestTheme.bone)
            .background(HarvestTheme.basalt, in: RoundedRectangle(cornerRadius: HarvestTheme.R.xl, style: .continuous))
    }
}

/// The pill button: ink fill, white label, at least 44 pt tall.
public struct PillButtonStyle: ButtonStyle {
    var prominent: Bool

    public init(prominent: Bool = true) { self.prominent = prominent }

    public func makeBody(configuration: Configuration) -> some SwiftUI.View {
        configuration.label
            .typeStyle(HarvestTokens.Typography.labelMd)
            .padding(.horizontal, HarvestTheme.S.lg)
            .frame(minHeight: HarvestTheme.S.touchTarget)
            .foregroundStyle(prominent ? HarvestTheme.ground : HarvestTheme.ink)
            .background(prominent ? HarvestTheme.ink : HarvestTheme.recess, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
            .contentShape(Capsule())
    }
}

/// An eyebrow label above a section.
public struct Eyebrow: SwiftUI.View {
    let text: String
    public init(_ text: String) { self.text = text }
    public var body: some SwiftUI.View {
        SwiftUI.Text(text).typeStyle(HarvestTokens.Typography.eyebrow).foregroundStyle(HarvestTheme.textMuted)
    }
}

/// A status banner: yellow for holds and offline, red for errors.
public struct StatusBanner: SwiftUI.View {
    public enum Tone: Sendable { case info, warning, error }
    let text: String
    let tone: Tone

    public init(_ text: String, tone: Tone) {
        self.text = text
        self.tone = tone
    }

    public var body: some SwiftUI.View {
        SwiftUI.Text(text)
            .typeStyle(HarvestTokens.Typography.bodySm)
            .foregroundStyle(tone == .error ? HarvestTheme.redInk : tone == .warning ? HarvestTheme.yellowInk : HarvestTheme.textSecondary)
            .padding(HarvestTheme.S.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(tone == .error ? HarvestTheme.redWash : tone == .warning ? HarvestTheme.yellowWash : HarvestTheme.recess,
                        in: RoundedRectangle(cornerRadius: HarvestTheme.R.sm, style: .continuous))
            .accessibilityAddTraits(.isStaticText)
    }
}

/// One macro progress row: label, figure and a filled track in the macro's hue.
public struct MacroBar: SwiftUI.View {
    let macro: HarvestTokens.Macro
    let eaten: Double
    let target: Double
    let unit: String
    let onBlack: Bool

    public init(_ macro: HarvestTokens.Macro, eaten: Double, target: Double, unit: String = "g", onBlack: Bool = false) {
        self.macro = macro
        self.eaten = eaten
        self.target = target
        self.unit = unit
        self.onBlack = onBlack
    }

    public var body: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            HStack {
                SwiftUI.Text(macro.title).typeStyle(HarvestTokens.Typography.eyebrowSm)
                Spacer()
                SwiftUI.Text("\(Int(eaten.rounded())) / \(Int(target.rounded())) \(unit)")
                    .typeStyle(HarvestTokens.Typography.bodySm).monospacedDigit()
            }
            .foregroundStyle(onBlack ? HarvestTheme.bone : HarvestTheme.textSecondary)
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(onBlack ? HarvestTheme.bone.opacity(0.12) : HarvestTheme.recess)
                    Capsule().fill(HarvestTheme.macroFill(macro))
                        .frame(width: proxy.size.width * min(1, target > 0 ? eaten / target : 0))
                }
            }
            .frame(height: 6)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(macro.title): \(Int(eaten.rounded())) of \(Int(target.rounded())) \(unit)")
    }
}

/// Top-right Settings gear button used across primary navigation tabs.
public struct SettingsToolbarButton: SwiftUI.View {
    @Bindable var model: CompanionModel

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        NavigationLink {
            SettingsView(model: model)
        } label: {
            Image(systemName: "gearshape")
                .accessibilityLabel("Settings")
        }
    }
}

/// Prompt shown whenever a 401 session expiry paused queued mutations or failed a request.
public struct ReauthPromptBanner: SwiftUI.View {
    public let pendingCount: Int
    public let onSignInAgain: () -> Void

    public init(pendingCount: Int, onSignInAgain: @escaping () -> Void) {
        self.pendingCount = pendingCount
        self.onSignInAgain = onSignInAgain
    }

    public var body: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            StatusBanner(
                pendingCount > 0
                    ? "Session expired. Sign in again to keep and sync \(pendingCount) pending change\(pendingCount == 1 ? "" : "s")."
                    : "Your session expired. Sign in again to continue syncing.",
                tone: .warning
            )
            Button("Sign in again", action: onSignInAgain)
                .buttonStyle(PillButtonStyle())
        }
        .harvestCard()
    }
}

/// Banner shown when HTTP 409 conflicts were preserved in the offline queue for reconciliation.
public struct ConflictPromptBanner: SwiftUI.View {
    @Bindable var model: CompanionModel

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        if !model.conflictMutations.isEmpty {
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                Eyebrow("Sync conflict")
                SwiftUI.Text("\(model.conflictMutations.count) queued change\(model.conflictMutations.count == 1 ? "" : "s") conflicted with newer server data and was kept for review.")
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textSecondary)
                ForEach(model.conflictMutations) { item in
                    HStack(spacing: HarvestTheme.S.sm) {
                        VStack(alignment: .leading, spacing: 2) {
                            SwiftUI.Text(item.kind.rawValue.replacingOccurrences(of: "_", with: " ").capitalized)
                                .typeStyle(HarvestTokens.Typography.labelMd)
                                .foregroundStyle(HarvestTheme.ink)
                            if let detail = item.conflictDetail {
                                SwiftUI.Text(detail)
                                    .typeStyle(HarvestTokens.Typography.bodySm)
                                    .foregroundStyle(HarvestTheme.yellowInk)
                            }
                        }
                        Spacer()
                        Button("Discard") {
                            Task { await model.discardConflict(id: item.id) }
                        }
                        .typeStyle(HarvestTokens.Typography.bodySm)
                        .foregroundStyle(HarvestTheme.redInk)
                    }
                }
                HStack(spacing: HarvestTheme.S.sm) {
                    Button("Refresh from server") {
                        Task { await model.refresh() }
                    }
                    .buttonStyle(PillButtonStyle(prominent: false))
                }
            }
            .harvestCard()
        }
    }
}

/// Tribe badge pill (`Sweet · Sugar` vs `Salty · Salt`).
public struct JadasTribeBadge: SwiftUI.View {
    public let tribe: JadasTribe

    public init(_ tribe: JadasTribe) { self.tribe = tribe }

    public var body: some SwiftUI.View {
        HStack(spacing: HarvestTheme.S.xs) {
            Image(systemName: tribe == .sweet ? "sparkles" : "flame.fill")
                .font(.caption2)
            SwiftUI.Text(tribe.badgeLabel)
                .typeStyle(HarvestTokens.Typography.eyebrowSm)
        }
        .foregroundStyle(tribe == .sweet ? HarvestTheme.clay : HarvestTheme.tealLink)
        .padding(.horizontal, HarvestTheme.S.sm)
        .padding(.vertical, HarvestTheme.S.xs)
        .background(
            tribe == .sweet ? HarvestTheme.clayWash : HarvestTheme.recess,
            in: Capsule()
        )
    }
}
