import CoreLocation
import HealthKit
import RouteCore

struct HealthWorkout: Identifiable, Hashable {
    let workout: HKWorkout
    let sport: Sport

    init?(_ workout: HKWorkout) {
        switch workout.workoutActivityType {
        case .running: sport = .run
        case .cycling: sport = .ride
        default: return nil
        }
        self.workout = workout
    }

    var id: UUID { workout.uuid }

    /// The zone saved with the workout, or nil when the app that wrote it left it out.
    var timeZone: String? {
        (workout.metadata?[HKMetadataKeyTimeZone] as? String).flatMap { RouteExport.isIANA($0) ? $0 : nil }
    }
}

/// Reads Apple Health when asked. Shares nothing with it and keeps nothing from it.
struct HealthRoutes {
    static let listLimit = 100
    private let store = HKHealthStore()

    enum Failure: LocalizedError {
        case unavailable
        var errorDescription: String? { "Apple Health is not available on this device." }
    }

    /// The newest runs and rides. Apple Health never says that reading was refused: the list is empty.
    func workouts() async throws -> [HealthWorkout] {
        guard HKHealthStore.isHealthDataAvailable() else { throw Failure.unavailable }
        try await store.requestAuthorization(toShare: [], read: [.workoutType(), HKSeriesType.workoutRoute()])
        let sports = NSCompoundPredicate(orPredicateWithSubpredicates: [
            HKQuery.predicateForWorkouts(with: .running), HKQuery.predicateForWorkouts(with: .cycling),
        ])
        let query = HKSampleQueryDescriptor(
            predicates: [.workout(sports)], sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)],
            limit: Self.listLimit)
        return try await query.result(for: store).compactMap(HealthWorkout.init)
    }

    func prepare(_ item: HealthWorkout) async throws -> PreparedRoute {
        let workout = item.workout
        let query = HKSampleQueryDescriptor(
            predicates: [.sample(type: HKSeriesType.workoutRoute(), predicate: HKQuery.predicateForObjects(from: workout))],
            sortDescriptors: [SortDescriptor(\.startDate)])
        var routes: [[RoutePoint]] = []
        for case let route as HKWorkoutRoute in try await query.result(for: store) {
            routes.append(try await points(of: route))
        }
        let end = Instant(workout.endDate)
        return try RouteBuilder.prepare(
            source: .healthkit, id: workout.uuid, sport: item.sport, start: Instant(workout.startDate), end: end,
            tz: item.timeZone ?? "UTC",
            segments: WorkoutRoute.segments(routes: routes, marks: marks(of: workout), end: end))
    }

    /// Collects every batch of one route. An error or a cancel part way gives no route, not half of one.
    private func points(of route: HKWorkoutRoute) async throws -> [RoutePoint] {
        let store = store
        let batches = AsyncThrowingStream<[RoutePoint], any Error> { stream in
            let query = HKWorkoutRouteQuery(route: route) { @Sendable _, locations, done, error in
                if let error { return stream.finish(throwing: error) }
                stream.yield((locations ?? []).filter { $0.horizontalAccuracy >= 0 }.map {
                    RoutePoint(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude, at: Instant($0.timestamp))
                })
                if done { stream.finish() }
            }
            stream.onTermination = { _ in store.stop(query) }
            store.execute(query)
        }
        var points: [RoutePoint] = []
        for try await batch in batches { points += batch }
        try Task.checkCancellation()
        return points
    }

    private func marks(of workout: HKWorkout) -> [PauseMark] {
        (workout.workoutEvents ?? []).compactMap { event in
            let at = Instant(event.dateInterval.start)
            return switch event.type {
            case .pause: PauseMark(.tapped, pauses: true, at: at)
            case .resume: PauseMark(.tapped, pauses: false, at: at)
            case .motionPaused: PauseMark(.motion, pauses: true, at: at)
            case .motionResumed: PauseMark(.motion, pauses: false, at: at)
            default: nil
            }
        }
    }
}
