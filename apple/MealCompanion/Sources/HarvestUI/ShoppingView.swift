import SwiftUI
import MealCore

/// The shopping list for the period that holds the selected day, grouped by aisle.
public struct ShoppingView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var newItem = ""
    @State private var grams = ""

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        List {
            Section {
                HStack(spacing: HarvestTheme.S.sm) {
                    TextField("Add an item", text: $newItem)
                        .onSubmit(add)
                    TextField("g", text: $grams)
                        .frame(maxWidth: 64)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                    Button("Add", action: add)
                        .buttonStyle(PillButtonStyle())
                        .disabled(newItem.trimmingCharacters(in: .whitespaces).isEmpty)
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
            } else {
                SwiftUI.Text(model.isConfigured ? "No shopping list for this day." : "Add your server and sign-in in Settings.")
                    .foregroundStyle(HarvestTheme.textMuted)
            }
        }
        .refreshable { await model.refresh() }
        .navigationTitle("Shopping")
    }

    private func row(_ item: ShoppingItem) -> some SwiftUI.View {
        Button {
            Task { await model.setChecked(item, !item.checked) }
        } label: {
            HStack(spacing: HarvestTheme.S.md) {
                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(item.checked ? HarvestTheme.teal : HarvestTheme.textFaint)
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
            .frame(minHeight: HarvestTheme.S.touchTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(item.checked ? "Checked" : "Not checked")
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
