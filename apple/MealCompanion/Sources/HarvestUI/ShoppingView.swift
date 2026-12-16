import SwiftUI
import MealCore

/// The shopping list for the period that holds the selected day, grouped by aisle.
public struct ShoppingView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var newItem = ""
    @State private var grams = ""
    @State private var showSignIn = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        List {
            if model.sessionNeedsReauth {
                Section {
                    ReauthPromptBanner(pendingCount: model.pendingCount) {
                        showSignIn = true
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            if !model.conflictMutations.isEmpty {
                Section {
                    ConflictPromptBanner(model: model)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            Section {
                AdaptiveStack(spacing: HarvestTheme.S.sm) {
                    TextField("Add an item", text: $newItem)
                        .accessibilityLabel("New shopping item")
                        .onSubmit(add)
                    TextField("g", text: $grams)
                        .frame(minWidth: 56, maxWidth: 88)
                        .accessibilityLabel("Quantity in grams")
                        .accessibilityHint("Optional weight in grams")
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                    Button("Add", action: add)
                        .buttonStyle(PillButtonStyle())
                        .disabled(newItem.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityHint("Adds the item to your shopping list")
                }
            } header: {
                SwiftUI.Text(model.snapshot.shopping?.displayTitle ?? "Shopping")
            }
            if let list = model.snapshot.shopping {
                if !list.readComplete {
                    Section {
                        StatusBanner("Only part of this shopping list loaded. Pull to refresh to retry.", tone: .warning)
                    }
                }
                ForEach(Self.grouped(list.items), id: \.0) { aisle, items in
                    Section(aisle.title) {
                        ForEach(items) { item in row(item) }
                    }
                }
            } else if !model.isSignedIn {
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    SwiftUI.Text("Sign in to sync your shopping list.")
                        .foregroundStyle(HarvestTheme.textSecondary)
                    Button("Sign in") { showSignIn = true }
                        .buttonStyle(PillButtonStyle())
                }
                .padding(.vertical, HarvestTheme.S.xs)
            } else {
                SwiftUI.Text("No shopping list for this day.")
                    .foregroundStyle(HarvestTheme.textMuted)
            }
        }
        .refreshable {
            if model.isSignedIn {
                await model.refresh()
            }
        }
        .navigationTitle("Shopping")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                SettingsToolbarButton(model: model)
            }
        }
        .sheet(isPresented: $showSignIn) {
            SignInView(
                model: model,
                dismissLabel: "Cancel",
                onDismiss: { showSignIn = false },
                onSignedIn: { showSignIn = false }
            )
        }
    }

    private func row(_ item: ShoppingItem) -> some SwiftUI.View {
        let spokenLabel = item.buyGrams.map { "\(item.name), \(Int($0.rounded())) grams" } ?? item.name
        return Button {
            Task { await model.setChecked(item, !item.checked) }
        } label: {
            HStack(spacing: HarvestTheme.S.md) {
                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(item.checked ? HarvestTheme.teal : HarvestTheme.textFaint)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    SwiftUI.Text(item.name)
                        .typeStyle(HarvestTokens.Typography.labelMd)
                        .strikethrough(item.checked)
                        .foregroundStyle(item.checked ? HarvestTheme.textMuted : HarvestTheme.ink)
                    if let grams = item.buyGrams {
                        SwiftUI.Text("\(Int(grams)) g").typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(HarvestTheme.textMuted)
                    }
                }
                Spacer()
            }
            .accessibleTouchTarget()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenLabel)
        .accessibilityValue(item.checked ? "Checked" : "Not checked")
        .accessibilityHint(item.checked ? "Double tap to uncheck" : "Double tap to mark as bought")
        .accessibilityAddTraits(item.checked ? [.isButton, .isSelected] : [.isButton])
    }

    private func add() {
        let name = newItem
        let amount = Double(grams)
        newItem = ""
        grams = ""
        Task { await model.addShoppingItem(name: name, grams: amount) }
    }

    static func grouped(_ items: [ShoppingItem]) -> [(Aisle, [ShoppingItem])] {
        Dictionary(grouping: items, by: \.aisle)
            .map { ($0.key, $0.value.sorted { ($0.checked ? 1 : 0, $0.name) < ($1.checked ? 1 : 0, $1.name) }) }
            .sorted { $0.0 < $1.0 }
    }
}
