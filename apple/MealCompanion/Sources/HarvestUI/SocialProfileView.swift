import SwiftUI
import MealCore
import MealAPI

/// JADOS social profile: 18+ age gate status, Handle/Bio/City, Sweet vs Salty Tribe toggle,
/// Circles list, and granular opt-in Flex Chips switches (all default OFF).
public struct SocialProfileView: SwiftUI.View {
    @Bindable var model: CompanionModel

    @State private var handle = ""
    @State private var displayName = ""
    @State private var bio = ""
    @State private var city = ""
    @State private var tribe: JadasTribe = .sweet
    @State private var isAdult = false
    @State private var birthDate: Date = Calendar(identifier: .gregorian).date(byAdding: .year, value: -26, to: Date()) ?? Date()
    @State private var flexChips = SocialFlexChipsConfig()
    @State private var verifiedFlexChips: [VerifiedFlexChip] = []
    @State private var circles: [SocialCircle] = []

    @State private var isLoading = false
    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var infoMessage: String?

    public init(model: CompanionModel) { self.model = model }

    private var adultChecked: Bool {
        isAdult || AgeGate.isAdult(birthDate: birthDate)
    }

    public var body: some SwiftUI.View {
        Form {
            ageGateSection
            profileSection
            flexChipsSection
            saveSection
            circlesSection
            if let infoMessage {
                Section { StatusBanner(infoMessage, tone: .info) }
            }
            if let errorMessage {
                Section { StatusBanner(errorMessage, tone: .error) }
            }
        }
        .navigationTitle("JADOS Profile")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                SettingsToolbarButton(model: model)
            }
        }
        .task { await loadAll() }
        .refreshable { await loadAll() }
    }

    private var ageGateSection: some SwiftUI.View {
        Section("18+ Age Gate") {
            AdaptiveRow(spacing: HarvestTheme.S.xs) {
                SwiftUI.Text("Community eligibility")
                    .typeStyle(HarvestTokens.Typography.labelMd)
            } trailing: {
                SwiftUI.Label(
                    adultChecked ? "18+ Verified" : "Confirmation needed",
                    systemImage: adultChecked ? "checkmark.seal.fill" : "exclamationmark.triangle.fill"
                )
                .typeStyle(HarvestTokens.Typography.bodySm)
                .foregroundStyle(adultChecked ? HarvestTheme.tealLink : HarvestTheme.yellowInk)
            }
            .accessibilityElement(children: .combine)
            if !isAdult {
                DatePicker("Birth date", selection: $birthDate, in: ...Date(), displayedComponents: .date)
                if !AgeGate.isAdult(birthDate: birthDate) {
                    StatusBanner("JADOS social features require you to be 18 or older.", tone: .warning)
                }
            }
        }
    }

    private var profileSection: some SwiftUI.View {
        Section("Identity & Tribe") {
            TextField("Handle (e.g. dashofsugar)", text: $handle)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
            TextField("Display name", text: $displayName)
            TextField("City (e.g. LA)", text: $city)
            TextField("Bio", text: $bio, axis: .vertical)
                .lineLimit(2...4)

            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Eyebrow("Your JADOS Tribe")
                Picker("Tribe", selection: $tribe) {
                    ForEach(JadasTribe.allCases) { item in
                        SwiftUI.Text("\(item.title) (\(item.subtitle))").tag(item)
                    }
                }
                .pickerStyle(.segmented)
                SwiftUI.Text(tribe.subtitle)
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textMuted)
            }
        }
    }

    private var flexChipsSection: some SwiftUI.View {
        Section {
            Toggle("Weight milestone", isOn: $flexChips.showWeightMilestone)
            Toggle("Est. avg meal cost", isOn: $flexChips.showMealCost)
            Toggle("Active streak", isOn: $flexChips.showStreak)
            if !verifiedFlexChips.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: HarvestTheme.S.xs) {
                        ForEach(verifiedFlexChips) { chip in
                            HStack(spacing: 4) {
                                Image(systemName: "checkmark.seal.fill")
                                    .font(.caption2)
                                    .accessibilityHidden(true)
                                SwiftUI.Text(chip.formattedBadge)
                                    .typeStyle(HarvestTokens.Typography.eyebrowSm)
                            }
                            .foregroundStyle(HarvestTheme.bone)
                            .padding(.horizontal, HarvestTheme.S.sm)
                            .padding(.vertical, HarvestTheme.S.xs)
                            .background(HarvestTheme.ink, in: Capsule())
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Verified badge: \(chip.formattedBadge)")
                        }
                    }
                }
            }
        } header: {
            SwiftUI.Text("Opt-in Flex Chips")
        } footer: {
            SwiftUI.Text("All Flex Chips default to OFF. Only server-verified badges you opt into appear on your JADOS posts.")
        }
    }

    private var saveSection: some SwiftUI.View {
        Section {
            Button {
                Task { await saveProfile() }
            } label: {
                HStack(spacing: HarvestTheme.S.sm) {
                    if isSaving {
                        ProgressView().tint(HarvestTheme.ground).controlSize(.small)
                            .accessibilityHidden(true)
                    }
                    SwiftUI.Text(isSaving ? "Saving Profile…" : "Save JADOS Profile")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle())
            .disabled(isSaving || !adultChecked)
        }
    }

    private var circlesSection: some SwiftUI.View {
        Section {
            if isLoading && circles.isEmpty {
                ProgressView()
            } else if circles.isEmpty {
                SwiftUI.Text("No circles available yet.")
                    .foregroundStyle(HarvestTheme.textMuted)
            } else {
                ForEach(circles) { circle in
                    AdaptiveRow(spacing: HarvestTheme.S.sm) {
                        VStack(alignment: .leading, spacing: 2) {
                            SwiftUI.Text(circle.name)
                                .typeStyle(HarvestTokens.Typography.labelMd)
                                .foregroundStyle(HarvestTheme.ink)
                            let meta = [circle.tribe?.title, circle.city, "\(circle.memberCount) members"]
                                .compactMap { $0 }
                                .filter { !$0.isEmpty }
                                .joined(separator: " · ")
                            SwiftUI.Text(meta)
                                .typeStyle(HarvestTokens.Typography.bodySm)
                                .foregroundStyle(HarvestTheme.textMuted)
                        }
                        .accessibilityElement(children: .combine)
                    } trailing: {
                        Button(circle.isMember ? "Joined" : "Join") {
                            Task { await toggleCircleMembership(circle) }
                        }
                        .buttonStyle(PillButtonStyle(prominent: !circle.isMember))
                        .accessibilityLabel(circle.isMember ? "Leave \(circle.name)" : "Join \(circle.name)")
                        .accessibilityValue(circle.isMember ? "Joined" : "Not joined")
                    }
                }
            }
        } header: {
            SwiftUI.Text("Circles")
        }
    }

    // MARK: - Networking

    private func loadAll() async {
        guard model.isSignedIn else { return }
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            let api = try model.apiClient()
            let profile = try await api.fetchSocialProfile()
            apply(profile)
            model.updateCachedSocialProfile(profile)
        } catch let apiError as MealAPIError {
            if case .http(let status, _, _) = apiError, status == 404 {
                // Profile not yet created on server; keep defaults (Flex Chips OFF).
            } else {
                if apiError.isAuthFailure { model.noteAPIError(apiError) }
                errorMessage = apiError.description
            }
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't update your profile. Try again.")
        }

        do {
            let api = try model.apiClient()
            circles = try await api.fetchSocialCircles()
        } catch {
            // Keep existing circles list if route unavailable.
        }
    }

    private func apply(_ profile: SocialProfile) {
        handle = profile.handle
        displayName = profile.displayName ?? ""
        bio = profile.bio ?? ""
        city = profile.city ?? ""
        tribe = profile.tribe
        isAdult = profile.isAdult
        flexChips = profile.flexChips
        verifiedFlexChips = profile.verifiedFlexChips
        if !profile.circles.isEmpty {
            circles = profile.circles
        }
    }

    private func saveProfile() async {
        let cleanHandle = SocialProfileUpdateDTO.sanitizeHandle(handle)
        guard (3...24).contains(cleanHandle.count) else {
            errorMessage = "Enter a handle with 3–24 lowercase letters, numbers, or underscores."
            return
        }
        isSaving = true
        errorMessage = nil
        infoMessage = nil
        defer { isSaving = false }

        let birthString = isAdult ? nil : CalendarDay(birthDate, in: .current).description
        let dto = SocialProfileUpdateDTO(
            handle: cleanHandle,
            displayName: displayName.isEmpty ? cleanHandle : displayName,
            bio: bio,
            tribe: tribe,
            city: city.isEmpty ? nil : city,
            birthDate: birthString,
            consents: flexChips
        )

        do {
            let api = try model.apiClient()
            let updated = try await api.upsertSocialProfile(dto)
            apply(updated)
            model.updateCachedSocialProfile(updated)
            infoMessage = "Saved your JADOS profile."
        } catch let apiError as MealAPIError {
            if apiError.isAuthFailure { model.noteAPIError(apiError) }
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't update your profile. Try again.")
        }
    }

    private func toggleCircleMembership(_ circle: SocialCircle) async {
        errorMessage = nil
        do {
            let api = try model.apiClient()
            let updated = try await api.circleAction(
                SocialCircleActionDTO(circleId: circle.id, join: !circle.isMember)
            )
            if let idx = circles.firstIndex(where: { $0.id == circle.id }) {
                circles[idx] = updated
            }
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't update your profile. Try again.")
        }
    }
}
