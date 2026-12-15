import SwiftUI
import WebKit

/// The camera UI and film engine: the same web app as the Safari version, served from the phone itself, drawn
/// over the native camera preview. Layers, back to front: black → live preview (placed by the page, `cam.layout`)
/// → the transparent web view. Wherever the page paints nothing, the preview shows through.
struct WebContainer: UIViewRepresentable {
    let bridge: Bridge

    func makeUIView(context: Context) -> CameraHostView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "pardus")
        // In the app a two-finger pinch zooms the camera, and the web view's own page zoom would swallow it
        // (the page never sees the second finger). The app's text follows the system size settings instead.
        let noZoom = """
        (function(){var m=document.querySelector('meta[name=viewport]');
        if(m)m.setAttribute('content','width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');})();
        """
        cfg.userContentController.addUserScript(WKUserScript(source: noZoom, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        cfg.ignoresViewportScaleLimits = false

        let wv = PardusWebView(frame: .zero, configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.underPageBackgroundColor = .clear
        wv.scrollView.contentInsetAdjustmentBehavior = .never   // the page lays itself out round the insets
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.allowsBackForwardNavigationGestures = false
        wv.scrollView.minimumZoomScale = 1
        wv.scrollView.maximumZoomScale = 1
        wv.scrollView.pinchGestureRecognizer?.isEnabled = false
        wv.uiDelegate = bridge
        wv.navigationDelegate = bridge
        bridge.webView = wv

        let host = CameraHostView(webView: wv)
        bridge.camera.attach(host.preview, backdrop: host.backdrop)
        wv.load(URLRequest(url: LocalServer.shared.baseURL))
        return host
    }

    func updateUIView(_ uiView: CameraHostView, context: Context) {}
}

/// Black, then the blurred live backdrop, then the camera preview, then the full-screen web view. The page's CSS
/// pixels are this view's points.
final class CameraHostView: UIView {
    let backdrop = CameraBackdropView(frame: .zero)
    let preview = CameraPreviewView(frame: .zero)
    let webView: PardusWebView

    init(webView: PardusWebView) {
        self.webView = webView
        super.init(frame: .zero)
        backgroundColor = .black
        backdrop.frame = bounds
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(backdrop)
        addSubview(preview)
        webView.frame = bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(webView)
    }

    required init?(coder: NSCoder) { fatalError("not used") }
}

/// Inside SwiftUI's `ignoresSafeArea()` the web view reports zero safe-area insets, so CSS `env(safe-area-inset-*)`
/// is 0 and the page would sit under the Dynamic Island. This view reads the window's real insets and hands them
/// to the page as CSS variables (`--sat`, `--sab`, `--sal`, `--sar`) whenever they change or the page loads.
final class PardusWebView: WKWebView {
    private var sent: UIEdgeInsets?

    override func didMoveToWindow() { super.didMoveToWindow(); pushInsets(force: true) }
    override func layoutSubviews() {
        super.layoutSubviews(); pushInsets()
        // WebKit re-arms its pinch recogniser after loads; keep it off so pinches reach the page
        if scrollView.pinchGestureRecognizer?.isEnabled == true { scrollView.pinchGestureRecognizer?.isEnabled = false }
    }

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
