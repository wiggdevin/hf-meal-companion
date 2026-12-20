import Foundation
import MealAPI
#if canImport(AuthenticationServices)
import AuthenticationServices
#endif
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

public enum GoogleAuthError: Error, LocalizedError, Sendable, Equatable {
    case cancelled, invalidCallback, failedToStart, unsupportedPlatform
    case serverError(code: String, message: String)
    public var errorDescription: String? {
        switch self {
        case .cancelled: "Google sign-in was cancelled."
        case .invalidCallback: "Google sign-in returned an incomplete response. Please try again."
        case .serverError(_, let message): message
        case .failedToStart: "Couldn't open Google sign-in. Please try again."
        case .unsupportedPlatform: "Google sign-in is not available on this platform."
        }
    }
}

#if canImport(AuthenticationServices)
@MainActor
public final class GoogleWebAuthSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    public nonisolated static let callbackScheme = "mealcompanion"
    private var activeSession: ASWebAuthenticationSession?
    public override init() { super.init() }
    public func authenticate(startURL: URL) async throws -> String {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<String, Error>) in
                var done = false
                let finish: @MainActor (Result<String, Error>) -> Void = { [weak self] res in
                    guard !done else { return }; done = true; self?.activeSession = nil; cont.resume(with: res)
                }
                let s = ASWebAuthenticationSession(url: startURL, callbackURLScheme: Self.callbackScheme) { url, err in
                    Task { @MainActor in
                        if let err {
                            let ns = err as NSError
                            if ns.domain == ASWebAuthenticationSessionErrorDomain,
                               ns.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                                return finish(.failure(GoogleAuthError.cancelled))
                            }
                            let msg = UserErrorFormatter.format( err, subject: "Google sign-in",
                                fallback: "Couldn't complete Google sign-in. Try again or use email sign-in.")
                            return finish(.failure(GoogleAuthError.serverError(code: "auth_session", message: msg)))
                        }
                        guard let url else { return finish(.failure(GoogleAuthError.invalidCallback)) }
                        finish(Result { try Self.parseCallbackURL(url) })
                    }
                }
                s.presentationContextProvider = self; s.prefersEphemeralWebBrowserSession = false; activeSession = s
                if !s.start() { finish(.failure(GoogleAuthError.failedToStart)) }
            }
        } onCancel: { Task { @MainActor [weak self] in self?.activeSession?.cancel(); self?.activeSession = nil } }
    }
    public nonisolated static func parseCallbackURL(_ url: URL) throws -> String {
        guard url.scheme?.lowercased() == callbackScheme, url.host?.lowercased() == "auth",
              url.path == "/callback" || url.path == "/callback/" else { throw GoogleAuthError.invalidCallback }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let param: (String) -> String? = { n in items.first(where: { $0.name == n })?.value?.trimmed }
        if let err = param("error"), !err.isEmpty {
            throw GoogleAuthError.serverError(code: err, message: friendlyErrorMessage(for: err))
        }
        guard let code = param("code"), !code.isEmpty else { throw GoogleAuthError.invalidCallback }
        return code
    }
    public nonisolated static func friendlyErrorMessage(for code: String) -> String {
        switch code.lowercased() {
        case "oauth_denied", "access_denied": "Google sign-in was cancelled or denied. Please try again or use email sign-in."
        case "oauth_unavailable": "Google sign-in isn't enabled on this server yet. Please sign in with email instead."
        case "rate_limited": "Too many sign-in attempts. Please wait a moment and try again."
        case "service_unavailable": "The sign-in service is temporarily unavailable. Please try again shortly."
        case "invalid_request", "invalid_state", "missing_code": "Sign-in couldn't be completed. Please try again."
        default: "Google sign-in didn't finish. Please try again or use email sign-in."
        }
    }
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let active = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        return active?.windows.first(where: \.isKeyWindow) ?? active?.windows.first
            ?? active.map(UIWindow.init(windowScene:)) ?? ASPresentationAnchor()
        #elseif os(macOS)
        return NSApplication.shared.keyWindow ?? NSApplication.shared.windows.first(where: \.isVisible)
            ?? NSApplication.shared.windows.first ?? NSWindow()
        #else
        return ASPresentationAnchor()
        #endif
    }
}
#endif
