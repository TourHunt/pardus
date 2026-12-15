import SwiftUI
import WebKit

/// The film camera UI and engine: the same web app as the Safari version, served from the phone itself.
struct WebContainer: UIViewRepresentable {
    let bridge: Bridge

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "pardus")

        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = UIColor(red: 9 / 255, green: 8 / 255, blue: 7 / 255, alpha: 1)
        wv.scrollView.backgroundColor = wv.backgroundColor
        wv.scrollView.contentInsetAdjustmentBehavior = .never   // the page handles safe areas with env()
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.allowsBackForwardNavigationGestures = false
        wv.uiDelegate = bridge
        wv.navigationDelegate = bridge
        bridge.webView = wv
        wv.load(URLRequest(url: LocalServer.shared.baseURL))
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
