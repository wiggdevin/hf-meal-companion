import ActivityKit
import Foundation
@MainActor
enum CookLiveActivity {
    typealias TimerActivity = Activity<CookAttributes>
    private static var finish: Task<Void, Never>?
    static func clear(expiredOnly: Bool = false) async {
        if !expiredOnly { finish?.cancel(); finish = nil }
        for a in TimerActivity.activities where !expiredOnly || a.content.state.end <= Date() {
            await a.end(nil, dismissalPolicy: .immediate)
        }
    }
    static func show(end: Double, step: Int, total: Int) async -> Bool {
        let start = Date(), deadline = Date(timeIntervalSince1970: end / 1000)
        let seconds = deadline.timeIntervalSince(start)
        guard ActivityAuthorizationInfo().areActivitiesEnabled, (1...500).contains(total),
              (1...total).contains(step), seconds.isFinite, seconds > 0, seconds <= 8 * 3600 else { return false }
        await clear()
        do {
            _ = try TimerActivity.request(
                attributes: CookAttributes(step: step, total: total),
                content: ActivityContent(state: .init(start: start, end: deadline), staleDate: deadline), pushType: nil
            )
            finish = Task {
                do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
                await clear(expiredOnly: true)
            }
            return true
        } catch { return false }
    }
}
