import SwiftUI
import MealCore
import MealAPI
#if canImport(AppKit)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

extension TokenColor {
    public var swiftUI: Color { .init(.sRGB, red: red, green: green, blue: blue, opacity: opacity) }
}
extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

public enum HarvestTheme {
    public typealias P = HarvestTokens.Palette
    public typealias S = HarvestTokens.Spacing
    public typealias R = HarvestTokens.Radius
    public typealias T = HarvestTokens.Typography
    public static let ground = P.ground.swiftUI, groundDark = P.groundDark.swiftUI, ink = P.ink.swiftUI
    public static let recess = P.secondary.swiftUI, hairline = P.hairline.swiftUI, field = P.field.swiftUI
    public static let textSecondary = P.textSecondary.swiftUI, textMuted = P.textMuted.swiftUI
    public static let textFaint = P.textFaint.swiftUI, bone = P.bone.swiftUI, ash = P.ash.swiftUI
    public static let kcalOnBlack = P.kcalOnBlack.swiftUI, teal = P.teal.swiftUI, tealLink = P.tealLink.swiftUI
    public static let clay = P.clay.swiftUI, clayWash = P.clay100.swiftUI
    public static let yellowInk = P.yellowInk.swiftUI, yellowWash = P.yellowWash.swiftUI
    public static let redInk = P.redInk.swiftUI, redWash = P.redWash.swiftUI
    public static let basalt = LinearGradient(colors: [P.basaltTop.swiftUI, P.basaltBottom.swiftUI], startPoint: .top, endPoint: .bottom)
    public static func macroFill(_ m: HarvestTokens.Macro) -> LinearGradient {
        LinearGradient(colors: [m.fill.swiftUI, m.fillEnd.swiftUI], startPoint: .leading, endPoint: .trailing)
    }
    public static func font(_ style: HarvestTokens.TypeStyle, dynamicTypeSize: DynamicTypeSize = .large) -> Font {
        let rel: Font.TextStyle = style.size >= 32 ? .largeTitle : style.size >= 20 ? .title3 : style.size >= 14 ? .body : .caption
        let scaled = style.size * HarvestAccessibility.fontScaleFactor(for: dynamicTypeSize)
        var f = installedFamilies.contains(style.family.rawValue)
            ? Font.custom(style.family.rawValue, size: style.size, relativeTo: rel).weight(weight(style.weight))
            : Font.system(size: scaled, weight: weight(style.weight), design: style.family == .accent ? .serif : .default)
        if style.tabular { f = f.monospacedDigit() }
        return style.italic ? f.italic() : f
    }
    static let installedFamilies = Set(HarvestTokens.TypeStyle.Family.allCases.map(\.rawValue).filter { name in
        #if canImport(AppKit) && !targetEnvironment(macCatalyst)
        NSFont(name: name, size: 12) != nil
        #elseif canImport(UIKit)
        UIFont(name: name, size: 12) != nil
        #else
        false
        #endif
    })
    static func weight(_ v: Int) -> Font.Weight { v < 450 ? .regular : v < 550 ? .medium : v < 650 ? .semibold : .bold }
}
public struct TypeStyleModifier: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let style: HarvestTokens.TypeStyle
    public func body(content: Content) -> some View {
        let scale = HarvestAccessibility.fontScaleFactor(for: dynamicTypeSize)
        content.font(HarvestTheme.font(style, dynamicTypeSize: dynamicTypeSize))
            .tracking(style.tracking * style.size).lineSpacing(max(0, (style.lineHeight - style.size * 1.2) * scale))
            .textCase(style.uppercase ? .uppercase : nil)
    }
}
extension View {
    public func typeStyle(_ style: HarvestTokens.TypeStyle) -> some View { modifier(TypeStyleModifier(style: style)) }
    public func harvestCard() -> some View {
        let s = RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
        return padding(HarvestTheme.S.cardPadding).frame(maxWidth: .infinity, alignment: .leading)
            .background(HarvestTheme.ground, in: s).overlay(s.strokeBorder(HarvestTheme.hairline, lineWidth: 1))
    }
    public func heroCard() -> some View {
        padding(HarvestTheme.S.cardPadding).frame(maxWidth: .infinity, alignment: .leading).foregroundStyle(HarvestTheme.bone)
            .background(HarvestTheme.basalt, in: RoundedRectangle(cornerRadius: HarvestTheme.R.xl, style: .continuous))
    }
    func harvestNav(_ title: String, settings model: CompanionModel? = nil) -> some View {
        let v = navigationTitle(title).toolbar {
            if let model { ToolbarItem(placement: .primaryAction) { SettingsToolbarButton(model: model) } }
        }
        #if os(iOS)
        return v.toolbarTitleDisplayMode(.inline)
        #else
        return v
        #endif
    }
    func harvestCloseToolbar(_ title: String = "Cancel", dismiss: DismissAction) -> some View {
        toolbar { ToolbarItem(placement: .cancellationAction) { Button(title) { dismiss() } } }
    }
    func signInSheet(_ isPresented: Binding<Bool>, model: CompanionModel) -> some View {
        sheet(isPresented: isPresented) {
            SignInView(model: model, dismissLabel: "Cancel",
                       onDismiss: { isPresented.wrappedValue = false }, onSignedIn: { isPresented.wrappedValue = false })
        }
    }
    func harvestField() -> some View {
        let s = RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
        return foregroundStyle(HarvestTheme.ink).tint(HarvestTheme.ink)
            .padding(HarvestTheme.S.md).frame(minHeight: HarvestTheme.S.touchTarget)
            .background(HarvestTheme.field, in: s).overlay(s.strokeBorder(HarvestTheme.hairline, lineWidth: 1))
    }
    func noAutocap() -> some View {
        #if os(iOS)
        autocorrectionDisabled().textInputAutocapitalization(.never)
        #else
        autocorrectionDisabled()
        #endif
    }
    func decimalKeyboard() -> some View {
        #if os(iOS)
        keyboardType(.decimalPad)
        #else
        self
        #endif
    }
    func urlField() -> some View {
        #if os(iOS)
        textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        textContentType(.URL).autocorrectionDisabled()
        #endif
    }
    func a11ySelected(_ selected: Bool, on: String = "Selected", off: String = "Not selected") -> some View {
        accessibilityValue(selected ? on : off).accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
    }
}

public struct PillButtonStyle: ButtonStyle {
    var prominent: Bool
    public init(prominent: Bool = true) { self.prominent = prominent }
    public func makeBody(configuration: Configuration) -> some View {
        configuration.label.typeStyle(HarvestTheme.T.labelMd)
            .padding(.horizontal, HarvestTheme.S.lg).padding(.vertical, HarvestTheme.S.xs)
            .frame(minWidth: HarvestTheme.S.touchTarget, minHeight: HarvestTheme.S.touchTarget)
            .foregroundStyle(prominent ? HarvestTheme.ground : HarvestTheme.ink)
            .background(prominent ? HarvestTheme.ink : HarvestTheme.recess, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1).contentShape(Rectangle())
    }
}

public struct Eyebrow: View {
    let text: String; let isHeader: Bool
    public init(_ text: String, isHeader: Bool = true) { self.text = text; self.isHeader = isHeader }
    public var body: some View {
        Text(text).typeStyle(HarvestTheme.T.eyebrow).foregroundStyle(HarvestTheme.textMuted)
            .accessibilityAddTraits(isHeader ? .isHeader : [])
    }
}
public struct StatusBanner: View {
    public enum Tone: Sendable { case info, warning, error }
    let text: String; let tone: Tone
    public init(_ text: String, tone: Tone) { self.text = text; self.tone = tone }
    public var body: some View {
        let fg = tone == .error ? HarvestTheme.redInk : tone == .warning ? HarvestTheme.yellowInk : HarvestTheme.textSecondary
        let bg = tone == .error ? HarvestTheme.redWash : tone == .warning ? HarvestTheme.yellowWash : HarvestTheme.recess
        let pfx = tone == .error ? "Error: " : tone == .warning ? "Warning: " : ""
        return Text(text).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(fg)
            .padding(HarvestTheme.S.md).frame(maxWidth: .infinity, alignment: .leading)
            .background(bg, in: RoundedRectangle(cornerRadius: HarvestTheme.R.sm, style: .continuous))
            .accessibilityElement(children: .ignore).accessibilityLabel("\(pfx)\(text)").accessibilityAddTraits(.isStaticText)
    }
}
public struct MacroBar: View {
    let macro: HarvestTokens.Macro; let eaten, target: Double; let unit: String; let onBlack: Bool
    public init(_ macro: HarvestTokens.Macro, eaten: Double, target: Double, unit: String = "g", onBlack: Bool = false) {
        self.macro = macro; self.eaten = eaten; self.target = target; self.unit = unit; self.onBlack = onBlack
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            AdaptiveRow(spacing: HarvestTheme.S.xs) { Text(macro.title).typeStyle(HarvestTheme.T.eyebrowSm) } trailing: {
                Text("\(Int(eaten.rounded())) / \(Int(target.rounded())) \(unit)")
                    .typeStyle(HarvestTheme.T.bodySm).monospacedDigit()
            }.foregroundStyle(onBlack ? HarvestTheme.bone : HarvestTheme.textSecondary)
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(onBlack ? HarvestTheme.bone.opacity(0.12) : HarvestTheme.recess)
                    Capsule().fill(HarvestTheme.macroFill(macro))
                        .frame(width: proxy.size.width * min(1, target > 0 ? eaten / target : 0))
                }
            }.frame(height: 6).accessibilityHidden(true)
        }.accessibilityElement(children: .ignore).accessibilityLabel(macro.title)
        .accessibilityValue(HarvestAccessibility.macroValue(eaten: eaten, target: target, unit: unit))
    }
}
public struct SettingsToolbarButton: View {
    @Bindable var model: CompanionModel
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        NavigationLink { SettingsView(model: model) } label: {
            Image(systemName: "gearshape").accessibleTouchTarget()
                .accessibilityLabel("Settings").accessibilityHint("Opens account, Apple Health, and offline settings")
        }
    }
}
public struct ReauthPromptBanner: View {
    public let pendingCount: Int; public let onSignInAgain: () -> Void
    public init(pendingCount: Int, onSignInAgain: @escaping () -> Void) {
        self.pendingCount = pendingCount; self.onSignInAgain = onSignInAgain
    }
    public var body: some View {
        let msg = pendingCount > 0
            ? "Session expired. Sign in again to keep and sync \(pendingCount) pending change\(pendingCount == 1 ? "" : "s")."
            : "Your session expired. Sign in again to continue syncing."
        return VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            StatusBanner(msg, tone: .warning)
            Button("Sign in again", action: onSignInAgain).buttonStyle(PillButtonStyle())
        }.harvestCard()
    }
}
public struct ConflictPromptBanner: View {
    @Bindable var model: CompanionModel
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        if !model.conflictMutations.isEmpty {
            let n = model.conflictMutations.count
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                Eyebrow("Sync conflict")
                Text("\(n) queued change\(n == 1 ? "" : "s") conflicted with newer server data and was kept for review.")
                    .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary)
                ForEach(model.conflictMutations) { item in
                    let title = item.kind.rawValue.replacingOccurrences(of: "_", with: " ").capitalized
                    AdaptiveRow(spacing: HarvestTheme.S.sm) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title).typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                            if let d = item.conflictDetail {
                                Text(d).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.yellowInk)
                            }
                        }.accessibilityElement(children: .combine)
                    } trailing: { ConflictDiscardButton(model: model, id: item.id, label: title) }
                }
                Button("Refresh from server") { Task { await model.refresh() } }.buttonStyle(PillButtonStyle(prominent: false))
            }.harvestCard()
        }
    }
}
public struct JadasTribeBadge: View {
    public let tribe: JadasTribe
    public init(_ tribe: JadasTribe) { self.tribe = tribe }
    public var body: some View {
        HarvestPill(text: tribe.badgeLabel, icon: tribe == .sweet ? "sparkles" : "flame.fill",
                    fg: tribe == .sweet ? HarvestTheme.clay : HarvestTheme.tealLink,
                    bg: tribe == .sweet ? HarvestTheme.clayWash : HarvestTheme.recess)
            .accessibilityElement(children: .ignore).accessibilityLabel("\(tribe.title) tribe")
    }
}
struct HarvestPill: View {
    let text: String; var icon: String? = nil; let fg, bg: Color
    var body: some View {
        HStack(spacing: 4) {
            if let icon { Image(systemName: icon).font(.caption2).accessibilityHidden(true) }
            Text(text).typeStyle(HarvestTheme.T.eyebrowSm)
        }.foregroundStyle(fg).padding(.horizontal, HarvestTheme.S.sm).padding(.vertical, HarvestTheme.S.xs).background(bg, in: Capsule())
    }
}
struct BusyLabel: View {
    let busy: Bool; let title: String; var icon: String? = nil; var tint: Color = HarvestTheme.ground
    var body: some View {
        HStack(spacing: HarvestTheme.S.sm) {
            if busy { ProgressView().tint(tint).controlSize(.small).accessibilityHidden(true) }
            if let icon { Image(systemName: icon).accessibilityHidden(true) }
            Text(title)
        }.frame(maxWidth: .infinity)
    }
}
struct SignedOutCard: View {
    let eyebrow: String; var title: String? = nil; let bodyText, buttonTitle: String; let onSignIn: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            Eyebrow(eyebrow)
            if let title { Text(title).typeStyle(HarvestTheme.T.headingSm).foregroundStyle(HarvestTheme.ink) }
            Text(bodyText).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
            Button(action: onSignIn) { Text(buttonTitle).frame(maxWidth: .infinity) }.buttonStyle(PillButtonStyle())
        }.harvestCard()
    }
}
struct SyncPromptSections: View {
    @Bindable var model: CompanionModel; let onSignIn: () -> Void
    var body: some View {
        if model.sessionNeedsReauth {
            Section { ReauthPromptBanner(pendingCount: model.pendingCount, onSignInAgain: onSignIn)
                .listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
        }
        if !model.conflictMutations.isEmpty {
            Section { ConflictPromptBanner(model: model).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
        }
    }
}
struct ConflictDiscardButton: View {
    @Bindable var model: CompanionModel; let id, label: String
    var body: some View {
        Button { Task { await model.discardConflict(id: id) } } label: {
            Text("Discard").typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.redInk).accessibleTouchTarget()
        }.buttonStyle(.plain)
        .accessibilityLabel("Discard \(label) conflict").accessibilityHint("Removes this conflicted offline change")
    }
}
struct HarvestMessageBubble<Content: View>: View {
    let mine: Bool; @ViewBuilder let content: Content
    var body: some View {
        HStack {
            if mine { Spacer(minLength: 48) }
            content.padding(HarvestTheme.S.md).background(mine ? HarvestTheme.ink : HarvestTheme.recess,
                in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
            if !mine { Spacer(minLength: 48) }
        }
    }
}
struct FlexChipsToggles: View {
    @Binding var config: SocialFlexChipsConfig
    var body: some View {
        Toggle("Weight milestone", isOn: $config.showWeightMilestone)
        Toggle("Est. avg meal cost", isOn: $config.showMealCost)
        Toggle("Active streak", isOn: $config.showStreak)
    }
}
struct FlexChipRow: View {
    let chips: [VerifiedFlexChip]; var bg: Color = HarvestTheme.ink
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: HarvestTheme.S.xs) {
                ForEach(chips) { chip in
                    HarvestPill(text: chip.formattedBadge, icon: chip.verified ? "checkmark.seal.fill" : "sparkles",
                                fg: HarvestTheme.bone, bg: bg).accessibilityElement(children: .ignore)
                        .accessibilityLabel(chip.verified ? "Verified badge: \(chip.formattedBadge)" : chip.formattedBadge)
                }
            }
        }
    }
}
struct HarvestChipButton: View {
    let title: String; let selected: Bool; var style: HarvestTokens.TypeStyle = HarvestTheme.T.labelMd
    var selectedBg: Color = HarvestTheme.ink; let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).typeStyle(style).padding(.horizontal, HarvestTheme.S.md).accessibleTouchTarget()
                .foregroundStyle(selected ? HarvestTheme.ground : HarvestTheme.ink)
                .background(selected ? selectedBg : HarvestTheme.recess, in: Capsule())
        }.buttonStyle(.plain).a11ySelected(selected, off: "")
    }
}
struct DMComposerSheet: View {
    private struct Draft { var handle = ""; var body = ""; var sending = false; var error: String? }
    @Bindable var model: CompanionModel; var sharedPost: SocialPost? = nil; let onSent: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var d = Draft()
    var body: some View {
        let canSend = !d.sending && !d.handle.trimmed.isEmpty && (sharedPost != nil || !d.body.trimmed.isEmpty)
        return Form {
            Section(sharedPost == nil ? "New Message" : "Share Post") {
                if let p = sharedPost {
                    Text("Sharing @\(p.authorHandle)'s post: “\(p.caption)”")
                        .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary)
                }
                TextField("Recipient @handle", text: $d.handle).noAutocap()
                TextField(sharedPost == nil ? "Message" : "Message (optional)", text: $d.body, axis: .vertical).lineLimit(2...5)
            }
            if let err = d.error { Section { StatusBanner(err, tone: .error) } }
            Section {
                Button { Task { await send() } } label: {
                    Text(d.sending ? "Sending…" : (sharedPost == nil ? "Send Message" : "Send Direct Message"))
                        .frame(maxWidth: .infinity)
                }.buttonStyle(PillButtonStyle()).disabled(!canSend)
            }
        }.harvestNav(sharedPost == nil ? "New Direct Message" : "Share to DM").harvestCloseToolbar("Cancel", dismiss: dismiss)
    }
    private func send() async {
        d.sending = true; d.error = nil; defer { d.sending = false }
        let handle = d.handle.trimmed.replacingOccurrences(of: "@", with: ""), text = d.body.trimmed
        do {
            _ = try await model.apiClient().sendSocialMessage(SocialMessageSendDTO(
                recipientHandle: handle, body: text.isEmpty ? "Check out this JADOS meal!" : text, sharedPostId: sharedPost?.id))
            onSent()
        } catch {
            d.error = model.formatAPIError(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
        }
    }
}
