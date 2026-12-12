import Foundation
import MealCore

/// Every server route the native client calls, in one place.
public enum MealEndpoint: Sendable, Hashable, CaseIterable {
    case targets              // GET/POST /api/targets              (cookie session)
    case today                // GET  /api/today?date=            (cookie session)
    case todayWater           // POST /api/today/water            (cookie session)
    case healthIngest         // POST /api/health/ingest          (Bearer health source token)
    case healthTokens         // POST /api/health/tokens          (cookie session)
    case connectorTokens      // POST /api/connectors/tokens      (cookie session)
    case shoppingPeriods      // GET  /api/shopping/periods        (cookie session, recipe access)
    case shoppingPeriod       // GET  /api/shopping/periods/{id}?partial=1
    case shoppingLines        // POST /api/shopping/periods/{id}/lines
    case shoppingLine         // PATCH/DELETE /api/shopping/periods/{id}/lines/{lineId}
    case mcp                  // POST /api/mcp                     (Bearer MCP token)
    case dynamicNutrition     // GET  /api/nutrition/dynamic?date= (cookie session)
    case workouts             // POST /api/health/workouts         (cookie session)
    case sleep                // POST /api/health/sleep            (cookie session)
    case agUI                 // POST /api/ag-ui                   (cookie session OR Bearer MCP token)
    case socialProfile        // GET/PUT /api/social/profile       (cookie session)
    case socialProfileByHandle // GET /api/social/profiles/{handle} (cookie session)
    case socialFeed           // GET  /api/social/feed             (cookie session)
    case socialPosts          // GET/POST /api/social/posts        (cookie session)
    case socialMediaUploadURL // POST /api/social/media/upload-url (cookie session)
    case socialPostInteract   // POST /api/social/posts/{id}/interact (cookie session)
    case socialPostComments   // GET/POST /api/social/posts/{id}/comments (cookie session)
    case socialMessages       // GET/POST /api/social/messages     (cookie session)
    case socialCircles        // GET/POST /api/social/circles      (cookie session)

    public var path: String {
        switch self {
        case .targets: "/api/targets"
        case .today: "/api/today"
        case .todayWater: "/api/today/water"
        case .healthIngest: "/api/health/ingest"
        case .healthTokens: "/api/health/tokens"
        case .connectorTokens: "/api/connectors/tokens"
        case .shoppingPeriods: "/api/shopping/periods"
        case .shoppingPeriod: "/api/shopping/periods/{id}"
        case .shoppingLines: "/api/shopping/periods/{id}/lines"
        case .shoppingLine: "/api/shopping/periods/{id}/lines/{lineId}"
        case .mcp: "/api/mcp"
        case .dynamicNutrition: "/api/nutrition/dynamic"
        case .workouts: "/api/health/workouts"
        case .sleep: "/api/health/sleep"
        case .agUI: "/api/ag-ui"
        case .socialProfile: "/api/social/profile"
        case .socialProfileByHandle: "/api/social/profiles/{handle}"
        case .socialFeed: "/api/social/feed"
        case .socialPosts: "/api/social/posts"
        case .socialMediaUploadURL: "/api/social/media/upload-url"
        case .socialPostInteract: "/api/social/posts/{id}/interact"
        case .socialPostComments: "/api/social/posts/{id}/comments"
        case .socialMessages: "/api/social/messages"
        case .socialCircles: "/api/social/circles"
        }
    }

    public var verified: Bool {
        true
    }

    /// Primary credential the route takes.
    public var credential: SecretKind {
        switch self {
        case .healthIngest: .healthIngest
        case .mcp: .mcp
        default: .session
        }
    }

    /// All credentials accepted by the route in preference order.
    /// `POST /api/ag-ui` accepts either a signed-in `.session` cookie or a Bearer `.mcp` token.
    public var acceptedCredentials: [SecretKind] {
        switch self {
        case .agUI: [.session, .mcp]
        default: [credential]
        }
    }
}

/// MCP tools the client calls.
public enum MealMCPTool: String, Sendable, CaseIterable {
    case getTargets = "get_targets"
    case getBodyData = "get_body_data"
    case getExpenditureStatus = "get_expenditure_status"
    case getToday = "get_today"
    case logWater = "log_water"
    case getDynamicNutrition = "get_dynamic_nutrition"
    case getWorkouts = "get_workouts"
    case getSleep = "get_sleep"
    case logWorkout = "log_workout"
    case logSleep = "log_sleep"

    public var verified: Bool {
        true
    }
}

/// Server path and query builders (`/api/auth/*`, `/api/today*`, `/api/social/*`).
public enum Endpoints {
    public static let authOTP = "/api/auth/otp"
    public static let authVerify = "/api/auth/verify"
    public static let authPassword = "/api/auth/password"
    public static let authGoogle = "/api/auth/google"
    public static let authExchange = "/api/auth/exchange"

    public static let targets = "/api/targets"
    public static let todayPath = "/api/today"
    public static let todayWater = "/api/today/water"

    public static let socialProfile = "/api/social/profile"
    public static let socialFeed = "/api/social/feed"
    public static let socialPosts = "/api/social/posts"
    public static let socialMediaUploadURL = "/api/social/media/upload-url"
    public static let socialMessages = "/api/social/messages"
    public static let socialCircles = "/api/social/circles"

    /// Relative path + query for `GET /api/today?date=YYYY-MM-DD`.
    public static func today(date: String) -> String {
        var components = URLComponents()
        components.path = todayPath
        components.queryItems = [URLQueryItem(name: "date", value: date)]
        return components.string ?? "\(todayPath)?date=\(date)"
    }

    public static func today(date: CalendarDay) -> String {
        today(date: date.description)
    }

    public static func socialProfile(handle: String) -> String {
        let safe = handle.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? handle
        return "/api/social/profiles/\(safe)"
    }

    public static func socialPostInteract(postId: String) -> String {
        let safe = postId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? postId
        return "/api/social/posts/\(safe)/interact"
    }

    public static func socialPostComments(postId: String) -> String {
        let safe = postId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? postId
        return "/api/social/posts/\(safe)/comments"
    }

    /// Relative path + query for starting native Google OAuth with PKCE S256.
    public static func authGoogleStart(codeChallenge: String) -> String {
        var components = URLComponents()
        components.path = authGoogle
        components.queryItems = [
            URLQueryItem(name: "native", value: "1"),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
        ]
        return components.string ?? "\(authGoogle)?native=1&code_challenge=\(codeChallenge)"
    }
}
