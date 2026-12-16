import SwiftUI

/// A single reveal over the same wordmark as the system launch screen.
/// An already loaded page never waits for the animation.
struct JadosLaunch: View {
    let tint: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var arrived = false
    @State private var slow = false

    var body: some View {
        ZStack {
            Color("LaunchGround")
                .accessibilityHidden(true)
            RadialGradient(colors: [tint.opacity(0.22), tint.opacity(0)],
                           center: .center, startRadius: 0, endRadius: 250)
                .opacity(arrived ? 1 : 0)
                .accessibilityHidden(true)
            Image("Wordmark")
                .resizable().scaledToFit()
                .frame(maxWidth: 264)
                .scaleEffect(reduceMotion || arrived ? 1 : 0.95)
                .accessibilityLabel("JADOS")
                .accessibilityAddTraits(.isHeader)
            if slow {
                ProgressView("Opening JADOS…")
                    .font(.footnote).foregroundStyle(.secondary)
                    .tint(tint).offset(y: 118)
            }
        }
        .ignoresSafeArea()
        .task {
            withAnimation(reduceMotion ? nil : .spring(duration: 0.42, bounce: 0.16)) {
                arrived = true
            }
            do { try await Task.sleep(for: .milliseconds(900)) } catch { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { slow = true }
        }
    }
}
