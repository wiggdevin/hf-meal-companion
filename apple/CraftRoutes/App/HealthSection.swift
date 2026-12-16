import RouteCore
import SwiftUI

struct HealthSection: View {
    private enum Phase { case idle, loading, loaded([HealthWorkout]), failed(String) }
    @State private var phase = Phase.idle

    var body: some View {
        Section {
            switch phase {
            case .idle: load("Choose from Apple Health")
            case .loading: ProgressView().frame(maxWidth: .infinity, minHeight: 44)
            case let .loaded(workouts):
                ForEach(workouts) { item in
                    NavigationLink(value: item) {
                        Label {
                            VStack(alignment: .leading) {
                                Text("\(item.sport.title), \(Format.day(item.workout.startDate))")
                                Text("\(Format.duration(item.workout.duration)) · \(item.workout.sourceRevision.source.name)").note()
                            }
                        } icon: {
                            Image(systemName: item.sport.symbol)
                        }
                    }
                }
                if workouts.isEmpty {
                    Text("No runs or rides to show. If you expected some, allow Workouts and Workout Routes for Craft Routes in the Health app, under your profile, Apps.")
                }
                load("Read again")
            case let .failed(message):
                Text(message)
                load("Try again")
            }
        } header: {
            Text("Apple Health")
        } footer: {
            Text("Read only, and only when you ask. Shows the newest \(HealthRoutes.listLimit) runs and rides.")
        }
    }

    private func load(_ title: String) -> some View {
        Button(title, systemImage: "heart") {
            phase = .loading
            Task {
                do { phase = .loaded(try await HealthRoutes().workouts()) } catch { phase = .failed(error.localizedDescription) }
            }
        }
        .frame(minHeight: 44)
    }
}

struct HealthDetail: View {
    let item: HealthWorkout
    @State private var result: Result<PreparedRoute, any Error>?

    var body: some View {
        List {
            switch result {
            case nil: ProgressView("Reading the route").frame(maxWidth: .infinity, minHeight: 44)
            case let .success(route):
                Section { RouteSummary(route: route) } footer: {
                    if item.timeZone == nil { Text("The workout has no time zone. The file uses UTC so it stays the same when you travel.") }
                }
                Section { ExportButton(route: route) }
            case let .failure(error):
                Text(error.localizedDescription)
                if error as? RouteError == .noRoute {
                    Text("Indoor workouts have no route. If this one was outdoors, allow Workout Routes for Craft Routes in the Health app.").note()
                }
            }
        }
        .navigationTitle(item.sport.title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard result == nil else { return }
            do { result = .success(try await HealthRoutes().prepare(item)) } catch {
                if !Task.isCancelled { result = .failure(error) }
            }
        }
    }
}
