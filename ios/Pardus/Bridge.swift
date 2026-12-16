import CoreMotion
import Foundation
import Photos
import UIKit
import WebKit

enum SkyMode: String, Identifiable {
    case moon, stars
    var id: String { rawValue }
}

enum PardusError: LocalizedError {
    case noCamera, cameraDenied, cannotConfigure, noPhotoData, photosDenied, badMessage, nightFailed
    var errorDescription: String? {
        switch self {
        case .noCamera: return "No camera is available."
        case .cameraDenied: return "Pardus isn’t allowed to use the camera. Turn it on in Settings › Pardus › Camera."
        case .nightFailed: return "The night shot didn’t come through. Hold steady and try again."
        case .cannotConfigure: return "The camera couldn’t be set up."
        case .noPhotoData: return "The camera returned no photo."
        case .photosDenied: return "Pardus isn’t allowed to add photos. Turn it on in Settings › Pardus › Photos."
        case .badMessage: return "Unknown request."
        }
    }
}

/// Messages from the page (`webkit.messageHandlers.pardus.postMessage({cmd, ...})` returns a Promise):
///   info        → `{native: true, version, camera: 2}` (camera 2: the native preview below exists)
///   cam.start   → `{facing}`; starts the native camera → `{facing, zooms, minZoom, maxZoom, flash, z, ev, evMin, evMax, running}`
///   cam.stop    → stops it (and hides the preview)
///   cam.layout  → `{x, y, w, h, radius, visible, duration}` places the preview under the page (CSS px)
///   cam.zoom    → `{z, animated}` → `{z}`;  cam.ev → `{ev}` → `{ev}`;  cam.focus → `{x, y, lock}` (0…1 in the preview)
///   cam.frames  → `{on, long}` JPEG frames for the film renderer at GET /native/frame.jpg
///   capture     → `{flash, save, aspect, mirror}` a still from the running camera → `{url, saved, w, h, thumb}`
///                 (`thumb`: base64 JPEG, long edge ~360 px, to show at once; `saved` is true as soon as a save was
///                 started, the library write finishes in the background)
///   night       → `{frames, aspect}` handheld low-light burst, merged → `{url, w, h, frames, thumb}`
///   pick        → `{limit}` the system photo picker → `{items: [{url, name, w, h}]}`
///   saveVideo   → `{data: base64, ext: mp4|mov}` added to the photo library
///   motion.start / motion.stop → gravity for the level, as `motion` events `{x, y, z}` (in g, device axes) at 30 Hz
///   haptic      → `{style}`: select, tick, detent, edge, soft, light, medium, heavy, rigid, success, warning,
///                 error, or prepare (warm the engine before a gesture)
///   save        → `{data: base64 JPEG}` added to the photo library
///   moon / stars → opens the native sky screens; resolves `{url}` if the user chose to develop the result
/// Behind the page: while the preview is visible (cam.layout visible: true) a full-screen backdrop shows the live
/// scene tiny, blurred and darkened (about 8 fps), so transparent camera chrome reads like the Camera app's bars.
/// Events back to the page: `window` CustomEvent `pardus-camera`, `detail.type` one of shutter, zoom, state,
/// focusReset, night, pick.
final class Bridge: NSObject, ObservableObject, WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate {
    weak var webView: WKWebView?
    @Published var sky: SkyMode?
    private var skyReply: ((Any?, String?) -> Void)?
    let camera = CameraEngine()
    private let motion = CMMotionManager()
    // haptics: one generator per feel, kept alive and re-prepared after each use so the Taptic Engine is warm
    // (a new generator per call adds latency that makes slider detents feel late)
    private lazy var hSelect = UISelectionFeedbackGenerator()
    private lazy var hNotify = UINotificationFeedbackGenerator()
    private lazy var hImpact: [UIImpactFeedbackGenerator.FeedbackStyle: UIImpactFeedbackGenerator] = [:]
    private func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle, _ intensity: CGFloat = 1) {
        let g = hImpact[style] ?? { let n = UIImpactFeedbackGenerator(style: style); hImpact[style] = n; return n }()
        g.impactOccurred(intensity: intensity); g.prepare()
    }

    override init() {
        super.init()
        camera.onEvent = { [weak self] e in self?.emit(e) }
    }

    /// Sends `detail` to the page as a `pardus-camera` event.
    func emit(_ detail: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(detail),
              let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('pardus-camera',{detail:\(json)}))", completionHandler: nil)
        }
    }

    private static func num(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler rawReply: @escaping (Any?, String?) -> Void) {
        // replies always go back on main, whichever queue finished the work
        let replyHandler: (Any?, String?) -> Void = { value, error in
            if Thread.isMainThread { rawReply(value, error) } else { DispatchQueue.main.async { rawReply(value, error) } }
        }
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            return replyHandler(nil, PardusError.badMessage.localizedDescription)
        }
        let num = Self.num
        switch cmd {
        case "info":
            let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
            let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
            replyHandler(["native": true, "version": v, "build": b, "camera": 2], nil)
        case "cam.start":
            let facing: CameraEngine.Facing = (body["facing"] as? String) == "front" ? .front : .back
            Task {
                do { let r = try await self.camera.start(facing: facing); replyHandler(r, nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "cam.stop":
            camera.stop()
            camera.layout(x: 0, y: 0, w: 0, h: 0, radius: 0, visible: false, duration: 0)
            replyHandler(["ok": true], nil)
        case "cam.layout":
            camera.layout(x: num(body["x"]) ?? 0, y: num(body["y"]) ?? 0, w: num(body["w"]) ?? 0, h: num(body["h"]) ?? 0,
                          radius: num(body["radius"]) ?? 0, visible: body["visible"] as? Bool ?? true,
                          duration: num(body["duration"]) ?? 0)
            replyHandler(["ok": true], nil)
        case "cam.zoom":
            guard let z = num(body["z"]) else { return replyHandler(nil, PardusError.badMessage.localizedDescription) }
            replyHandler(["z": camera.setZoom(z, animated: body["animated"] as? Bool ?? false)], nil)
        case "cam.ev":
            replyHandler(["ev": camera.setEV(num(body["ev"]) ?? 0)], nil)
        case "cam.focus":
            camera.focus(x: num(body["x"]) ?? 0.5, y: num(body["y"]) ?? 0.5, lock: body["lock"] as? Bool ?? false)
            replyHandler(["ok": true], nil)
        case "cam.frames":
            let on = body["on"] as? Bool ?? true
            let long = Int(num(body["long"]) ?? 720)
            camera.setFrames(on: on, long: long)
            replyHandler(["on": on, "long": long], nil)
        case "capture":
            // flash "off" | "on" | "auto"; save adds the photo to the library; aspect "3:4" | "1:1" | "9:16";
            // mirror flips selfies like the preview. zoom/ev (old pages) only apply if the camera had to be started.
            let flash = body["flash"] as? String ?? "off"
            let save = body["save"] as? Bool ?? false
            let aspect = body["aspect"] as? String ?? "3:4"
            let mirror = body["mirror"] as? Bool ?? false
            let zoom = num(body["zoom"]), ev = num(body["ev"])
            Task {
                do {
                    let r = try await self.camera.capture(flash: flash, save: save, aspect: aspect, mirror: mirror, zoom: zoom, ev: ev)
                    replyHandler(r, nil)
                }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "read":
            // fallback for the page when fetching a published capture fails: the bytes as base64
            LocalServer.shared.ensureRunning()
            guard let path = body["url"] as? String, let data = LocalServer.shared.readPublished(path) else {
                return replyHandler(nil, "That photo is no longer available.")
            }
            replyHandler(["data": data.base64EncodedString()], nil)
        case "night":
            let frames = Int(num(body["frames"]) ?? 10)
            let aspect = body["aspect"] as? String
            Task {
                do { let r = try await self.camera.night(frames: frames, aspect: aspect); replyHandler(r, nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "pick":
            let limit = Int(num(body["limit"]) ?? 0)
            Task { @MainActor in
                let results = await PhotoPicker.pick(limit: limit)
                var items: [[String: Any]] = []
                for (i, r) in results.enumerated() {
                    if let item = await PickedImage.load(r, index: i) { items.append(item) }
                    self.emit(["type": "pick", "p": Double(i + 1) / Double(results.count)])
                }
                replyHandler(["items": items], nil)
            }
        case "save":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                return replyHandler(nil, PardusError.badMessage.localizedDescription)
            }
            Task { @MainActor in
                do { try await PhotoLibrary.save(photo: data); replyHandler(["saved": true], nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "saveVideo":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                return replyHandler(nil, PardusError.badMessage.localizedDescription)
            }
            let ext = (body["ext"] as? String) == "mov" ? "mov" : "mp4"
            Task { @MainActor in
                do { try await PhotoLibrary.save(video: data, ext: ext); replyHandler(["saved": true], nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "motion.start":
            if motion.isDeviceMotionAvailable, !motion.isDeviceMotionActive {
                motion.deviceMotionUpdateInterval = 1.0 / 30
                motion.startDeviceMotionUpdates(to: .main) { [weak self] m, _ in
                    guard let g = m?.gravity else { return }
                    self?.emit(["type": "motion", "x": g.x, "y": g.y, "z": g.z])
                }
            }
            replyHandler(["ok": motion.isDeviceMotionAvailable], nil)
        case "motion.stop":
            motion.stopDeviceMotionUpdates()
            replyHandler(["ok": true], nil)
        case "haptic":
            // select | tick | detent | edge | soft | light | medium | heavy | rigid | success | warning | error | prepare
            let style = body["style"] as? String ?? "light"
            DispatchQueue.main.async { [self] in
                switch style {
                case "prepare": hSelect.prepare(); hImpact.values.forEach { $0.prepare() }
                case "select": hSelect.selectionChanged(); hSelect.prepare()
                // Everything is kept faint: a notch should be felt, never heard. The Camera app's wheel is the reference.
                case "tick": impact(.rigid, 0.22)                 // a fine detent: zoom steps, slider notches
                case "detent": impact(.rigid, 0.42)               // a landmark: a lens stop, zero on a slider
                case "edge": impact(.light, 0.5)                  // the end of travel
                case "soft": impact(.soft, 0.38)
                case "success": hNotify.notificationOccurred(.success); hNotify.prepare()
                case "warning": hNotify.notificationOccurred(.warning); hNotify.prepare()
                case "error": hNotify.notificationOccurred(.error); hNotify.prepare()
                case "medium": impact(.medium, 0.55)
                case "heavy": impact(.heavy, 0.6)
                case "rigid": impact(.rigid, 0.5)
                default: impact(.light, 0.5)
                }
            }
            replyHandler(["ok": true], nil)
        case "moon", "stars":
            skyReply?(nil, "replaced")
            skyReply = replyHandler
            // the sky screens run their own capture session; free the camera first (the page restarts it after)
            camera.stop {
                self.camera.layout(x: 0, y: 0, w: 0, h: 0, radius: 0, visible: false, duration: 0)
                self.sky = SkyMode(rawValue: cmd)
            }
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

    // The level and horizon guides read DeviceOrientation/DeviceMotion; grant them without a web prompt.
    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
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

    /// A video (MP4 or MOV from the page's MediaRecorder) goes through a temporary file, as Photos wants.
    static func save(video: Data, ext: String) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw PardusError.photosDenied }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        try video.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetCreationRequest.forAsset().addResource(with: .video, fileURL: url, options: nil)
        }
    }
}
