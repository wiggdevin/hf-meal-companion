import SwiftUI
import WebKit

@main struct CraftPreview: App {
    var body: some Scene { WindowGroup { Preview().ignoresSafeArea() } }
}

/// The Studio holds the synthetic accounts. This app has no access to Health or GPS.
private struct Preview: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> PreviewController { PreviewController() }
    func updateUIViewController(_ controller: PreviewController, context: Context) {}
}

final class PreviewController: UIViewController, WKNavigationDelegate {
    private let web = WKWebView()
    private var links: [StudioLink] = []
    private var connected = 0
    private var showingError = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view = web
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        connect()
    }

    private func connect() {
        let old = links
        links.removeAll()
        let stopped = DispatchGroup()
        for link in old {
            stopped.enter()
            link.stop { stopped.leave() }
        }
        stopped.notify(queue: .main) { [weak self] in self?.listen() }
    }

    private func listen() {
        connected = 0
        showingError = false
        do {
            for (local, remote) in [(3524, 33524), (57321, 37321)] {
                let link = try StudioLink(local: UInt16(local), remote: UInt16(remote))
                links.append(link)
                link.start { [weak self, weak link] ready in
                    guard let self, let link, self.links.contains(where: { $0 === link }) else { return }
                    guard ready else { self.connected = 0; self.unavailable(); return }
                    self.connected += 1
                    if self.connected == 2 {
                        let url = URL(string: "http://127.0.0.1:3524/sign-in")!
                        self.web.load(URLRequest(url: url, timeoutInterval: 30))
                    }
                }
            }
        } catch { unavailable() }
    }

    private func unavailable() {
        guard !showingError else { return }
        showingError = true
        let alert = UIAlertController(title: "Can’t reach Craft Preview",
            message: "Check Tailscale and the Studio preview, then retry.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self] _ in
            guard let self else { return }
            self.showingError = false
            if self.connected == 2 {
                self.web.load(URLRequest(url: URL(string: "http://127.0.0.1:3524/sign-in")!, timeoutInterval: 30))
            } else { self.connect() }
        })
        DispatchQueue.main.async { self.present(alert, animated: true) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let local = url?.scheme == "http" && url?.host == "127.0.0.1" && url?.port == 3524
        decisionHandler(local || url?.absoluteString == "about:blank" ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unavailable() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { web.reload() }
}
