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

/// Errors surfaced by the native Google OAuth `ASWebAuthenticationSession` flow.
public enum GoogleAuthError: Error, LocalizedError, Sendable, Equatable {
    case cancelled
    case invalidCallback
    case serverError(code: String, message: String)
    case failedToStart
    case unsupportedPlatform

    public var errorDescription: String? {
        switch self {
        case .cancelled:
            return "Google sign-in was cancelled."
        case .invalidCallback:
            return "Google sign-in returned an incomplete response. Please try again."
        case .serverError(_, let message):
            return message
        case .failedToStart:
            return "Couldn't open Google sign-in. Please try again."
        case .unsupportedPlatform:
            return "Google sign-in is not available on this platform."
        }
    }
}

#if canImport(AuthenticationServices)
/// Runs 1-tap Google sign-in in-app via `ASWebAuthenticationSession` and `mealcompanion://auth/callback`.
@MainActor
public final class GoogleWebAuthSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    public nonisolated static let callbackScheme = "mealcompanion"

    private var activeSession: ASWebAuthenticationSession?

    public override init() {
        super.init()
    }

    /// Presents the system authentication sheet for `startURL` and resolves with the PKCE auth `code`.
    public func authenticate(startURL: URL) async throws -> String {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<String, Error>) in
                var finished = false
                let finish: @MainActor (Result<String, Error>) -> Void = { [weak self] result in
                    guard !finished else { return }
                    finished = true
                    self?.activeSession = nil
                    continuation.resume(with: result)
                }

                let session = ASWebAuthenticationSession(
                    url: startURL,
                    callbackURLScheme: Self.callbackScheme
                ) { callbackURL, error in
                    Task { @MainActor in
                        if let error {
                            let nsError = error as NSError
                            if nsError.domain == ASWebAuthenticationSessionErrorDomain,
                               nsError.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                                finish(.failure(GoogleAuthError.cancelled))
                                return
                            }
                            finish(.failure(GoogleAuthError.serverError(
                                code: "auth_session",
                                message: UserErrorFormatter.format(
                                    error,
                                    subject: "Google sign-in",
                                    fallback: "Couldn't complete Google sign-in. Try again or use email sign-in."
                                )
                            )))
                            return
                        }
                        guard let callbackURL else {
                            finish(.failure(GoogleAuthError.invalidCallback))
                            return
                        }
                        do {
                            let code = try Self.parseCallbackURL(callbackURL)
                            finish(.success(code))
                        } catch {
                            finish(.failure(error))
                        }
                    }
                }

                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = false
                self.activeSession = session

                if !session.start() {
                    finish(.failure(GoogleAuthError.failedToStart))
                }
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.activeSession?.cancel()
                self?.activeSession = nil
            }
        }
    }

    /// Pure parser for `mealcompanion://auth/callback?code=...` (or `?error=...`).
    public nonisolated static func parseCallbackURL(_ url: URL) throws -> String {
        guard url.scheme?.lowercased() == callbackScheme else {
            throw GoogleAuthError.invalidCallback
        }
        let host = url.host?.lowercased()
        let path = url.path
        let isExpectedCallback = (host == "auth" && (path == "/callback" || path == "/callback/"))
        guard isExpectedCallback else {
            throw GoogleAuthError.invalidCallback
        }
        let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []

        if let rawError = queryItems.first(where: { $0.name == "error" })?.value?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !rawError.isEmpty {
            throw GoogleAuthError.serverError(code: rawError, message: friendlyErrorMessage(for: rawError))
        }

        guard let code = queryItems.first(where: { $0.name == "code" })?.value?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty else {
            throw GoogleAuthError.invalidCallback
        }
        return code
    }

    public nonisolated static func friendlyErrorMessage(for code: String) -> String {
        switch code.lowercased() {
        case "oauth_denied", "access_denied":
            return "Google sign-in was cancelled or denied. Please try again or use email sign-in."
        case "oauth_unavailable":
            return "Google sign-in isn't enabled on this server yet. Please sign in with email instead."
        case "rate_limited":
            return "Too many sign-in attempts. Please wait a moment and try again."
        case "service_unavailable":
            return "The sign-in service is temporarily unavailable. Please try again shortly."
        case "invalid_request", "invalid_state", "missing_code":
            return "Sign-in couldn't be completed. Please try again."
        default:
            return "Google sign-in didn't finish. Please try again or use email sign-in."
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let activeScene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        if let keyWindow = activeScene?.windows.first(where: \.isKeyWindow) {
            return keyWindow
        }
        if let firstWindow = activeScene?.windows.first {
            return firstWindow
        }
        if let activeScene {
            return UIWindow(windowScene: activeScene)
        }
        return ASPresentationAnchor()
        #elseif os(macOS)
        return NSApplication.shared.keyWindow
            ?? NSApplication.shared.windows.first(where: \.isVisible)
            ?? NSApplication.shared.windows.first
            ?? NSWindow()
        #else
        return ASPresentationAnchor()
        #endif
    }
}
#endif
