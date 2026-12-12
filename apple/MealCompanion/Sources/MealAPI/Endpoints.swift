import Foundation

/// Every server route the native client calls, in one place.
///
/// `verified` means the route exists on `main` today (2026-12-12) and the request shape was read
/// from its source. Unverified routes are the Lane 3/4 contracts (Astra plan) that are not merged
/// yet: the client calls them, and a 404 becomes `MealAPIError.notDeployed`, never a crash.
public enum MealEndpoint: Sendable, Hashable, CaseIterable {
    case targets              // GET  /api/targets?date=          (cookie session)
    case healthIngest         // POST /api/health/ingest          (Bearer health source token)
    case shoppingPeriods      // GET  /api/shopping/periods        (cookie session, recipe access)
    case shoppingPeriod       // GET  /api/shopping/periods/{id}?partial=1
    case shoppingLines        // POST /api/shopping/periods/{id}/lines
    case shoppingLine         // PATCH/DELETE /api/shopping/periods/{id}/lines/{lineId}
    case mcp                  // POST /api/mcp                     (Bearer MCP token)
    case dynamicNutrition     // GET  /api/nutrition/dynamic?date= (unverified)
    case workouts             // POST /api/health/workouts         (unverified)
    case sleep                // POST /api/health/sleep            (unverified)
    case agUI                 // POST /api/ag-ui                   (unverified, AG-UI 1.0 SSE)

    public var path: String {
        switch self {
        case .targets: "/api/targets"
        case .healthIngest: "/api/health/ingest"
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
        case .targets, .healthIngest, .shoppingPeriods, .shoppingPeriod, .shoppingLines, .shoppingLine, .mcp: true
        case .dynamicNutrition, .workouts, .sleep, .agUI: false
        }
    }

    /// Which credential the route takes.
    public var credential: SecretKind {
        switch self {
        case .healthIngest: .healthIngest
        case .mcp: .mcp
        default: .session
        }
    }
}

/// MCP tools the client calls. `get_targets` exists on main; the rest are Lane 3's plan.
public enum MealMCPTool: String, Sendable, CaseIterable {
    case getTargets = "get_targets"
    case getBodyData = "get_body_data"
    case getExpenditureStatus = "get_expenditure_status"
    case getToday = "get_today"                    // unverified
    case logWater = "log_water"                    // unverified
    case getDynamicNutrition = "get_dynamic_nutrition" // unverified

    public var verified: Bool {
        switch self {
        case .getTargets, .getBodyData, .getExpenditureStatus: true
        case .getToday, .logWater, .getDynamicNutrition: false
        }
    }
}
