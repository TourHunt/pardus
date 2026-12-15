import Foundation
import Photos
import UIKit
import WebKit

enum SkyMode: String, Identifiable {
    case moon, stars
    var id: String { rawValue }
}

enum PardusError: LocalizedError {
    case noCamera, cannotConfigure, noPhotoData, photosDenied, badMessage
    var errorDescription: String? {
        switch self {
        case .noCamera: return "No camera is available."
        case .cannotConfigure: return "The camera couldn’t be set up."
        case .noPhotoData: return "The camera returned no photo."
        case .photosDenied: return "Pardus isn’t allowed to add photos. Turn it on in Settings › Pardus › Photos."
        case .badMessage: return "Unknown request."
        }
    }
}

/// Messages from the page (`webkit.messageHandlers.pardus.postMessage({cmd, ...})` returns a Promise):
///   capture → full-resolution photo from the native camera, `{url, saved}`; options `flash`, `save`, `zoom`, `ev`
///   haptic  → `{style}`: light, medium, rigid, select or success
///   save    → `{data: base64 JPEG}` added to the photo library
///   moon / stars → opens the native sky screens; resolves `{url}` if the user chose to develop the result
///   info    → `{native: true, version}`
final class Bridge: NSObject, ObservableObject, WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate {
    weak var webView: WKWebView?
    @Published var sky: SkyMode?
    private var skyReply: ((Any?, String?) -> Void)?
    private let camera = PhotoCamera()

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            return replyHandler(nil, PardusError.badMessage.localizedDescription)
        }
        switch cmd {
        case "info":
            let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
            replyHandler(["native": true, "version": v], nil)
        case "capture":
            // options: flash "off" | "on" | "auto"; save true adds the unedited photo straight to the library
            let flash = body["flash"] as? String ?? "off"
            let saveOriginal = body["save"] as? Bool ?? false
            let zoom = (body["zoom"] as? NSNumber)?.doubleValue ?? 1
            let ev = (body["ev"] as? NSNumber)?.doubleValue ?? 0
            Task { @MainActor in
                do {
                    let shot = try await self.camera.capture(flash: flash, zoom: zoom, ev: ev)
                    var saved = false
                    if saveOriginal { saved = (try? await PhotoLibrary.save(photo: shot.data)) != nil }
                    replyHandler(["url": shot.url, "saved": saved], nil)
                }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "save":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                return replyHandler(nil, PardusError.badMessage.localizedDescription)
            }
            Task { @MainActor in
                do { try await PhotoLibrary.save(photo: data); replyHandler(["saved": true], nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "haptic":
            // "light" | "medium" | "rigid" | "select" | "success"
            let style = body["style"] as? String ?? "light"
            DispatchQueue.main.async {
                switch style {
                case "select": UISelectionFeedbackGenerator().selectionChanged()
                case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
                case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                case "rigid": UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
                default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }
            }
            replyHandler(["ok": true], nil)
        case "moon", "stars":
            skyReply?(nil, "replaced")
            skyReply = replyHandler
            DispatchQueue.main.async { self.sky = SkyMode(rawValue: cmd) }
        default:
            replyHandler(nil, PardusError.badMessage.localizedDescription)
        }
    }

    /// Called when a sky screen closes. `developURL` is set when the user asked to develop the shot on film.
    func skyFinished(developURL: String?) {
        sky = nil
        skyReply?(developURL.map { ["url": $0] } ?? [String: String](), nil)
        skyReply = nil
    }

    // The page's own camera preview (getUserMedia) is the app's camera: grant it without a second web prompt.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "127.0.0.1" ? .grant : .deny)
    }

    // Keep navigation inside the app's own page.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let host = navigationAction.request.url?.host
        decisionHandler(host == "127.0.0.1" || navigationAction.request.url?.scheme == "blob" ? .allow : .cancel)
    }

    // A killed web content process (memory pressure during a big render) reloads instead of leaving a blank screen.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // Each load starts with fresh CSS, so the safe-area insets are sent again.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        (webView as? PardusWebView)?.pushInsets(force: true)
    }
}

enum PhotoLibrary {
    /// Adds a photo, optionally with its RAW (DNG) original kept alongside it as one library item.
    static func save(photo: Data, raw: Data? = nil) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw PardusError.photosDenied }
        try await PHPhotoLibrary.shared().performChanges {
            let req = PHAssetCreationRequest.forAsset()
            req.addResource(with: .photo, data: photo, options: nil)
            if let raw { req.addResource(with: .alternatePhoto, data: raw, options: nil) }
        }
    }
}
