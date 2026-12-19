import Foundation
import MealCore
public enum MealEndpoint: String, Sendable, Hashable, CaseIterable {
    case targets = "/api/targets", today = "/api/today", todayWater = "/api/today/water"
    case healthIngest = "/api/health/ingest", healthTokens = "/api/health/tokens"
    case connectorTokens = "/api/connectors/tokens", shoppingPeriods = "/api/shopping/periods"
    case shoppingPeriod = "/api/shopping/periods/{id}", shoppingLines = "/api/shopping/periods/{id}/lines"
    case shoppingLine = "/api/shopping/periods/{id}/lines/{lineId}", mcp = "/api/mcp"
    case dynamicNutrition = "/api/nutrition/dynamic", workouts = "/api/health/workouts"
    case sleep = "/api/health/sleep", agUI = "/api/ag-ui", socialProfile = "/api/social/profile"
    case socialProfileByHandle = "/api/social/profiles/{handle}", socialFeed = "/api/social/feed"
    case socialPosts = "/api/social/posts", socialMediaUploadURL = "/api/social/media/upload-url"
    case socialPostInteract = "/api/social/posts/{id}/interact", socialPostComments = "/api/social/posts/{id}/comments"
    case socialMessages = "/api/social/messages", socialCircles = "/api/social/circles"
    public var path: String { rawValue }
    public var verified: Bool { true }
    public var credential: SecretKind { self == .healthIngest ? .healthIngest : (self == .mcp ? .mcp : .session) }
    public var acceptedCredentials: [SecretKind] { self == .agUI ? [.session, .mcp] : [credential] }
}
public enum MealMCPTool: String, Sendable, CaseIterable {
    case getTargets = "get_targets", getBodyData = "get_body_data", getExpenditureStatus = "get_expenditure_status"
    case getToday = "get_today", logWater = "log_water", getDynamicNutrition = "get_dynamic_nutrition"
    case getWorkouts = "get_workouts", getSleep = "get_sleep", logWorkout = "log_workout", logSleep = "log_sleep"
    public var verified: Bool { true }
}
public enum Endpoints {
    public static let authOTP = "/api/auth/otp", authVerify = "/api/auth/verify", authPassword = "/api/auth/password"
    public static let authGoogle = "/api/auth/google", authExchange = "/api/auth/exchange"
    public static let targets = MealEndpoint.targets.rawValue, todayPath = MealEndpoint.today.rawValue
    public static let todayWater = MealEndpoint.todayWater.rawValue, socialProfile = MealEndpoint.socialProfile.rawValue
    public static let socialFeed = MealEndpoint.socialFeed.rawValue, socialPosts = MealEndpoint.socialPosts.rawValue
    public static let socialMediaUploadURL = MealEndpoint.socialMediaUploadURL.rawValue
    public static let socialMessages = MealEndpoint.socialMessages.rawValue, socialCircles = MealEndpoint.socialCircles.rawValue
    public static func today(date: String) -> String { withQuery(todayPath, [("date", date)]) }
    public static func today(date: CalendarDay) -> String { today(date: date.description) }
    public static func socialProfile(handle: String) -> String { "/api/social/profiles/\(encodeSegment(handle))" }
    public static func socialPostInteract(postId: String) -> String { "/api/social/posts/\(encodeSegment(postId))/interact" }
    public static func socialPostComments(postId: String) -> String { "/api/social/posts/\(encodeSegment(postId))/comments" }
    public static func authGoogleStart(codeChallenge: String) -> String {
        withQuery(authGoogle, [("native", "1"), ("code_challenge", codeChallenge)])
    }
    static func encodeSegment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? raw }
    private static func withQuery(_ path: String, _ items: [(String, String)]) -> String {
        var c = URLComponents(); c.path = path; c.queryItems = items.map { URLQueryItem(name: $0.0, value: $0.1) }
        return c.string ?? "\(path)?\(items.map { "\($0.0)=\($0.1)" }.joined(separator: "&"))" }
}
