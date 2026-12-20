import CoreLocation
import HealthKit
import RouteCore
struct HealthWorkout: Identifiable, Hashable {
    let workout: HKWorkout, sport: Sport
    init?(_ workout: HKWorkout) {
        guard let sport = workout.workoutActivityType == .running ? Sport.run
            : (workout.workoutActivityType == .cycling ? .ride : nil) else { return nil }
        (self.workout, self.sport) = (workout, sport) }
    var id: UUID { workout.uuid }
    var timeZone: String? { (workout.metadata?[HKMetadataKeyTimeZone] as? String).flatMap { RouteExport.isIANA($0) ? $0 : nil } }
}
struct HealthRoutes {
    static let listLimit = 100
    private let store = HKHealthStore()
    enum Failure: LocalizedError {
        case unavailable
        var errorDescription: String? { "Apple Health is not available on this device." } }
    func workouts() async throws -> [HealthWorkout] {
        guard HKHealthStore.isHealthDataAvailable() else { throw Failure.unavailable }
        try await store.requestAuthorization(toShare: [], read: [.workoutType(), HKSeriesType.workoutRoute()])
        let sports = NSCompoundPredicate(orPredicateWithSubpredicates: [
            HKQuery.predicateForWorkouts(with: .running), HKQuery.predicateForWorkouts(with: .cycling),
        ])
        let q = HKSampleQueryDescriptor(predicates: [.workout(sports)],
                                      sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)], limit: Self.listLimit)
        return try await q.result(for: store).compactMap(HealthWorkout.init) }
    func prepare(_ item: HealthWorkout) async throws -> PreparedRoute {
        let w = item.workout
        let q = HKSampleQueryDescriptor(
            predicates: [.sample(type: HKSeriesType.workoutRoute(), predicate: HKQuery.predicateForObjects(from: w))],
            sortDescriptors: [SortDescriptor(\.startDate)])
        var routes: [[RoutePoint]] = []
        for case let r as HKWorkoutRoute in try await q.result(for: store) { routes.append(try await points(of: r)) }
        let end = Instant(w.endDate)
        return try RouteBuilder.prepare(
            source: .healthkit, id: w.uuid, sport: item.sport, start: Instant(w.startDate), end: end,
            tz: item.timeZone ?? "UTC", segments: WorkoutRoute.segments(routes: routes, marks: marks(of: w), end: end)) }
    private func points(of route: HKWorkoutRoute) async throws -> [RoutePoint] {
        let store = store
        let batches = AsyncThrowingStream<[RoutePoint], any Error> { stream in
            let q = HKWorkoutRouteQuery(route: route) { @Sendable _, locs, done, err in
                if let err { return stream.finish(throwing: err) }
                stream.yield((locs ?? []).filter { $0.horizontalAccuracy >= 0 }.map {
                    RoutePoint(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude, at: Instant($0.timestamp))
                })
                if done { stream.finish() } }
            stream.onTermination = { _ in store.stop(q) }; store.execute(q) }
        var pts: [RoutePoint] = []
        for try await b in batches { pts += b }
        try Task.checkCancellation()
        return pts }
    private func marks(of w: HKWorkout) -> [PauseMark] {
        (w.workoutEvents ?? []).compactMap { e in
            let at = Instant(e.dateInterval.start)
            return switch e.type {
            case .pause: PauseMark(.tapped, pauses: true, at: at)
            case .resume: PauseMark(.tapped, pauses: false, at: at)
            case .motionPaused: PauseMark(.motion, pauses: true, at: at)
            case .motionResumed: PauseMark(.motion, pauses: false, at: at)
            default: nil } }
    } }
