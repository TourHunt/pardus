import SwiftUI
import WebKit

/// The camera UI and film engine: the same web app as the Safari version, served from the phone itself.
struct WebContainer: UIViewRepresentable {
    let bridge: Bridge

    func makeUIView(context: Context) -> PardusWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "pardus")

        let wv = PardusWebView(frame: .zero, configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = UIColor(red: 11 / 255, green: 10 / 255, blue: 9 / 255, alpha: 1)
        wv.scrollView.backgroundColor = wv.backgroundColor
        wv.scrollView.contentInsetAdjustmentBehavior = .never   // the page lays itself out round the insets
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.allowsBackForwardNavigationGestures = false
        wv.uiDelegate = bridge
        wv.navigationDelegate = bridge
        bridge.webView = wv
        wv.load(URLRequest(url: LocalServer.shared.baseURL))
        return wv
    }

    func updateUIView(_ uiView: PardusWebView, context: Context) {}
}

/// Inside SwiftUI's `ignoresSafeArea()` the web view reports zero safe-area insets, so CSS `env(safe-area-inset-*)`
/// is 0 and the page would sit under the Dynamic Island. This view reads the window's real insets and hands them
/// to the page as CSS variables (`--sat`, `--sab`, `--sal`, `--sar`) whenever they change or the page loads.
final class PardusWebView: WKWebView {
    private var sent: UIEdgeInsets?

    override func didMoveToWindow() { super.didMoveToWindow(); pushInsets(force: true) }
    override func layoutSubviews() { super.layoutSubviews(); pushInsets() }

    func pushInsets(force: Bool = false) {
        guard let w = window else { return }
        let i = w.safeAreaInsets
        if !force, let s = sent, s == i { return }
        sent = i
        let js = """
        (function(){var s=document.documentElement.style;
        s.setProperty('--sat','\(i.top)px');s.setProperty('--sab','\(i.bottom)px');
        s.setProperty('--sal','\(i.left)px');s.setProperty('--sar','\(i.right)px');
        window.__pardusInsets={top:\(i.top),bottom:\(i.bottom)};
        window.dispatchEvent(new Event('pardus-insets'));})();
        """
        evaluateJavaScript(js, completionHandler: nil)
    }
}
