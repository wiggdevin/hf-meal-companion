import SwiftUI
import MealCore
import MealAPI

public struct SocialProfileView: View {
    private struct Draft {
        var handle = ""; var displayName = ""; var bio = ""; var city = ""
        var tribe: JadasTribe = .sweet; var isAdult = false
        var birthDate = Calendar(identifier: .gregorian).date(byAdding: .year, value: -26, to: Date()) ?? Date()
        var flexChips = SocialFlexChipsConfig()
    }
    private struct ViewState {
        var verified: [VerifiedFlexChip] = []; var circles: [SocialCircle] = []
        var isLoading = false; var isSaving = false; var error: String?; var info: String?
    }
    @Bindable var model: CompanionModel
    @State private var d = Draft()
    @State private var st = ViewState()
    public init(model: CompanionModel) { self.model = model }
    private var adultChecked: Bool { d.isAdult || AgeGate.isAdult(birthDate: d.birthDate) }
    public var body: some View {
        Form {
            Section("18+ Age Gate") {
                AdaptiveRow(spacing: HarvestTheme.S.xs) {
                    Text("Community eligibility").typeStyle(HarvestTheme.T.labelMd)
                } trailing: {
                    Label(adultChecked ? "18+ Verified" : "Confirmation needed",
                                  systemImage: adultChecked ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                        .typeStyle(HarvestTheme.T.bodySm)
                        .foregroundStyle(adultChecked ? HarvestTheme.tealLink : HarvestTheme.yellowInk)
                }.accessibilityElement(children: .combine)
                if !d.isAdult {
                    DatePicker("Birth date", selection: $d.birthDate, in: ...Date(), displayedComponents: .date)
                    if !AgeGate.isAdult(birthDate: d.birthDate) {
                        StatusBanner("JADOS social features require you to be 18 or older.", tone: .warning)
                    }
                }
            }
            Section("Identity & Tribe") {
                TextField("Handle (e.g. dashofsugar)", text: $d.handle).noAutocap()
                TextField("Display name", text: $d.displayName)
                TextField("City (e.g. LA)", text: $d.city)
                TextField("Bio", text: $d.bio, axis: .vertical).lineLimit(2...4)
                VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                    Eyebrow("Your JADOS Tribe")
                    Picker("Tribe", selection: $d.tribe) {
                        ForEach(JadasTribe.allCases) { Text("\($0.title) (\($0.subtitle))").tag($0) }
                    }.pickerStyle(.segmented)
                    Text(d.tribe.subtitle).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                }
            }
            Section {
                FlexChipsToggles(config: $d.flexChips)
                if !st.verified.isEmpty { FlexChipRow(chips: st.verified) }
            } header: { Text("Opt-in Flex Chips") } footer: {
                Text("All Flex Chips default to OFF. Only server-verified badges you opt into appear on your JADOS posts.")
            }
            Section {
                Button { Task { await saveProfile() } } label: {
                    BusyLabel(busy: st.isSaving, title: st.isSaving ? "Saving Profile…" : "Save JADOS Profile")
                }.buttonStyle(PillButtonStyle()).disabled(st.isSaving || !adultChecked)
            }
            circlesSection
            if let info = st.info { Section { StatusBanner(info, tone: .info) } }
            if let err = st.error { Section { StatusBanner(err, tone: .error) } }
        }.harvestNav("JADOS Profile", settings: model).task { await loadAll() }.refreshable { await loadAll() }
    }
    private var circlesSection: some View {
        Section("Circles") {
            if st.isLoading && st.circles.isEmpty { ProgressView() }
            else if st.circles.isEmpty { Text("No circles available yet.").foregroundStyle(HarvestTheme.textMuted) }
            else {
                ForEach(st.circles) { c in
                    let meta = [c.tribe?.title, c.city, "\(c.memberCount) members"]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                    AdaptiveRow(spacing: HarvestTheme.S.sm) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(c.name).typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                            Text(meta).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                        }.accessibilityElement(children: .combine)
                    } trailing: {
                        Button(c.isMember ? "Joined" : "Join") { Task { await toggleCircle(c) } }
                            .buttonStyle(PillButtonStyle(prominent: !c.isMember))
                            .accessibilityLabel(c.isMember ? "Leave \(c.name)" : "Join \(c.name)")
                            .accessibilityValue(c.isMember ? "Joined" : "Not joined")
                    }
                }
            }
        }
    }
    private func profileError(_ error: Error) -> String {
        model.formatAPIError(error, subject: "Community", fallback: "Couldn't update your profile. Try again.")
    }
    private func loadAll() async {
        guard model.isSignedIn else { return }
        st.isLoading = true; st.error = nil; defer { st.isLoading = false }
        do { let p = try await model.apiClient().fetchSocialProfile(); apply(p); model.updateCachedSocialProfile(p) }
        catch let err as MealAPIError { if case .http(let s, _, _) = err, s == 404 {} else { st.error = profileError(err) } }
        catch { st.error = profileError(error) }
        if let fetched = try? await model.apiClient().fetchSocialCircles() { st.circles = fetched }
    }
    private func apply(_ p: SocialProfile) {
        d.handle = p.handle; d.displayName = p.displayName ?? ""; d.bio = p.bio ?? ""; d.city = p.city ?? ""
        d.tribe = p.tribe; d.isAdult = p.isAdult; d.flexChips = p.flexChips; st.verified = p.verifiedFlexChips
        if !p.circles.isEmpty { st.circles = p.circles }
    }
    private func saveProfile() async {
        let clean = SocialProfileUpdateDTO.sanitizeHandle(d.handle)
        guard (3...24).contains(clean.count) else {
            st.error = "Enter a handle with 3–24 lowercase letters, numbers, or underscores."; return
        }
        st.isSaving = true; st.error = nil; st.info = nil; defer { st.isSaving = false }
        let dto = SocialProfileUpdateDTO(
            handle: clean, displayName: d.displayName.isEmpty ? clean : d.displayName, bio: d.bio, tribe: d.tribe,
            city: d.city.isEmpty ? nil : d.city,
            birthDate: d.isAdult ? nil : CalendarDay(d.birthDate, in: .current).description, consents: d.flexChips)
        do {
            let p = try await model.apiClient().upsertSocialProfile(dto)
            apply(p); model.updateCachedSocialProfile(p); st.info = "Saved your JADOS profile."
        } catch { st.error = profileError(error) }
    }
    private func toggleCircle(_ c: SocialCircle) async {
        st.error = nil
        do {
            let u = try await model.apiClient().circleAction(SocialCircleActionDTO(circleId: c.id, join: !c.isMember))
            if let i = st.circles.firstIndex(where: { $0.id == c.id }) { st.circles[i] = u }
        } catch { st.error = profileError(error) }
    }
}
