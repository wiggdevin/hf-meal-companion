import Foundation

/// Every server route the native client calls, in one place.
public enum MealEndpoint: Sendable, Hashable, CaseIterable {
    case targets              // GET  /api/targets?date=          (cookie session)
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

    public var path: String {
        switch self {
        case .targets: "/api/targets"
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
        }
    }

    public var verified: Bool {
        switch self {
        case .targets, .healthIngest, .healthTokens, .connectorTokens,
             .shoppingPeriods, .shoppingPeriod, .shoppingLines, .shoppingLine, .mcp,
             .dynamicNutrition, .workouts, .sleep, .agUI:
            true
        }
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
        switch self {
        case .getTargets, .getBodyData, .getExpenditureStatus, .getToday, .logWater, .getDynamicNutrition,
             .getWorkouts, .getSleep, .logWorkout, .logSleep:
            true
        }
    }
}

/// Unauthenticated native sign-in routes (`/api/auth/*`).
public enum Endpoints {
    public static let authOTP = "/api/auth/otp"
    public static let authVerify = "/api/auth/verify"
    public static let authPassword = "/api/auth/password"
    public static let authGoogle = "/api/auth/google"
    public static let authExchange = "/api/auth/exchange"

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
