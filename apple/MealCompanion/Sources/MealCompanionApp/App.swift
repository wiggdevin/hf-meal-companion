import SwiftUI
import MealCore
import HarvestUI

/// The Mac app: a sidebar of the JADOS pages and a menu bar quick-log for water.
struct CompanionMacApp: App {
    @State private var app = AppModel()

    var body: some Scene {
        WindowGroup("JADOS") {
            RootSplitView(model: app.companion)
                .task { await app.start() }
                .frame(minWidth: 760, minHeight: 520)
        }
        MenuBarExtra("JADOS", systemImage: "drop.fill") {
            QuickLogMenu(model: app.companion)
        }
    }
}

enum Page: String, CaseIterable, Identifiable, Hashable {
    case today, jadas, shopping, exercise, coach, settings
    var id: String { rawValue }

    var title: String {
        switch self {
        case .today: "Today"
        case .jadas: "JADOS"
        case .shopping: "Shopping"
        case .exercise: "Exercise & Sleep"
        case .coach: "Coach"
        case .settings: "Settings"
        }
    }

    var symbol: String {
        switch self {
        case .today: "sun.max"
        case .jadas: "sparkles"
        case .shopping: "cart"
        case .exercise: "figure.run"
        case .coach: "bubble.left.and.bubble.right"
        case .settings: "gearshape"
        }
    }
}

struct RootSplitView: View {
    @Bindable var model: CompanionModel
    @State private var page: Page? = .today

    var body: some View {
        Group {
            if model.shouldPresentOnboarding {
                NavigationStack {
                    OnboardingView(model: model)
                }
            } else {
                NavigationSplitView {
                    List(Page.allCases, selection: $page) { page in
                        Label(page.title, systemImage: page.symbol).tag(page)
                    }
                    .navigationSplitViewColumnWidth(min: 180, ideal: 210)
                } detail: {
                    NavigationStack {
                        switch page ?? .today {
                        case .today: TodayView(model: model)
                        case .jadas: SocialFeedView(model: model)
                        case .shopping: ShoppingView(model: model)
                        case .exercise: ExerciseSleepView(model: model)
                        case .coach: CoachView(model: model)
                        case .settings: SettingsView(model: model)
                        }
                    }
                }
            }
        }
    }
}

struct QuickLogMenu: View {
    @Bindable var model: CompanionModel

    var body: some View {
        Text("Water today: \(Int(model.waterMl)) ml")
        Divider()
        ForEach([250, 500, 750], id: \.self) { ml in
            Button("Log \(ml) ml") { Task { await model.logWater(Double(ml)) } }
                .accessibilityLabel("Log \(ml) milliliters of water")
        }
        if model.pendingCount > 0 {
            Text("\(model.pendingCount) waiting to sync")
        }
        Divider()
        Button("Refresh") { Task { await model.refresh() } }
        Button("Quit JADOS") { NSApplication.shared.terminate(nil) }
            .keyboardShortcut("q")
    }
}
