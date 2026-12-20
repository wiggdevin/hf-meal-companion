import SwiftUI
import MealCore

public struct ShoppingView: View {
    @Bindable var model: CompanionModel
    @State private var newItem = ""
    @State private var grams = ""
    @State private var showSignIn = false
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        List {
            SyncPromptSections(model: model, onSignIn: { showSignIn = true })
            Section {
                AdaptiveStack(spacing: HarvestTheme.S.sm) {
                    TextField("Add an item", text: $newItem).accessibilityLabel("New shopping item").onSubmit(add)
                    TextField("g", text: $grams).frame(minWidth: 56, maxWidth: 88)
                        .accessibilityLabel("Quantity in grams").accessibilityHint("Optional weight in grams")
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                    Button("Add", action: add).buttonStyle(PillButtonStyle())
                        .disabled(newItem.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityHint("Adds the item to your shopping list")
                }
            } header: { Text(model.snapshot.shopping?.displayTitle ?? "Shopping") }
            if let list = model.snapshot.shopping {
                if !list.readComplete {
                    Section { StatusBanner("Only part of this shopping list loaded. Pull to refresh to retry.", tone: .warning) }
                }
                ForEach(Self.grouped(list.items), id: \.0) { aisle, items in
                    Section(aisle.title) { ForEach(items) { row($0) } }
                }
            } else if !model.isSignedIn {
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    Text("Sign in to sync your shopping list.").foregroundStyle(HarvestTheme.textSecondary)
                    Button("Sign in") { showSignIn = true }.buttonStyle(PillButtonStyle())
                }.padding(.vertical, HarvestTheme.S.xs)
            } else { Text("No shopping list for this day.").foregroundStyle(HarvestTheme.textMuted) }
        }.refreshable { if model.isSignedIn { await model.refresh() } }
        .harvestNav("Shopping", settings: model).signInSheet($showSignIn, model: model)
    }
    private func row(_ item: ShoppingItem) -> some View {
        let spoken = item.buyGrams.map { "\(item.name), \(Int($0.rounded())) grams" } ?? item.name
        return Button { Task { await model.setChecked(item, !item.checked) } } label: {
            HStack(spacing: HarvestTheme.S.md) {
                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(item.checked ? HarvestTheme.teal : HarvestTheme.textFaint).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name).typeStyle(HarvestTheme.T.labelMd).strikethrough(item.checked)
                        .foregroundStyle(item.checked ? HarvestTheme.textMuted : HarvestTheme.ink)
                    if let g = item.buyGrams {
                        Text("\(Int(g)) g").typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                    }
                }
                Spacer()
            }.accessibleTouchTarget()
        }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityLabel(spoken)
        .accessibilityHint(item.checked ? "Double tap to uncheck" : "Double tap to mark as bought")
        .a11ySelected(item.checked, on: "Checked", off: "Not checked")
    }
    private func add() {
        let name = newItem, amount = Double(grams); newItem = ""; grams = ""
        Task { await model.addShoppingItem(name: name, grams: amount) }
    }
    static func grouped(_ items: [ShoppingItem]) -> [(Aisle, [ShoppingItem])] {
        Dictionary(grouping: items, by: \.aisle)
            .map { ($0.key, $0.value.sorted { ($0.checked ? 1 : 0, $0.name) < ($1.checked ? 1 : 0, $1.name) }) }
            .sorted { $0.0 < $1.0 }
    }
}
