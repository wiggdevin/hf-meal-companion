import Foundation
import ActivityKit
/// Keep meal names, health readings, and account info off the Lock Screen.
nonisolated struct CookAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable { let start: Date; let end: Date }
    let step: Int, total: Int }
