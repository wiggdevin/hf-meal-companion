import Foundation
import ActivityKit

/// Keep names of meals, health readings and account information off the Lock Screen.
nonisolated struct CookAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let start: Date
        let end: Date
    }
    let step: Int
    let total: Int
}
